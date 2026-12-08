// Shader materials for the spell effects, drawn in code: a churning flame (fireballs, the fire orb, fire
// shells and whirls), rippling air (force push), and a flickering energy glow (lightning, earth and air
// orbs). Every material made here shares one clock: call tickShaders(dt) once a frame.
import * as THREE from 'three';

const live = new Set();

/** Advance the clock of every live effect material. */
export function tickShaders(dt) {
  for (const m of live) m.uniforms.uTime.value += dt;
}

/** Stop ticking a material and free it (when its effect ends). */
export function releaseShader(m) {
  live.delete(m);
  m.dispose();
}

function make(o) {
  const m = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
    ...o,
  });
  m.uniforms.uTime ??= { value: Math.random() * 100 };
  m.uniforms.uFade ??= { value: 1 };
  live.add(m);
  return m;
}

/** A flat disc whose uv.y runs from the center (0) to the rim (1), for ripples spreading out. */
export function radialDisc() {
  const g = new THREE.RingGeometry(0.001, 1, 64, 8).rotateX(-Math.PI / 2);
  const pos = g.attributes.position;
  const uv = g.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    uv.setXY(i, Math.atan2(z, x) / (2 * Math.PI) + 0.5, Math.hypot(x, z));
  }
  return g;
}

// 3D value noise and a few octaves of it
const NOISE = /* glsl */ `
  float hash3(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  float noise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x), mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x), mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y),
      f.z);
  }
  float fbm(vec3 p) {
    float a = 0.5, s = 0.0;
    for (int i = 0; i < 4; i++) { s += a * noise3(p); p *= 2.03; a *= 0.5; }
    return s;
  }`;

/**
 * A ball of churning flame: white-hot where it faces the eye, orange, then a deep red ragged rim. The
 * surface boils outward with noise. `uFade` (0..1) dissolves it from the rim in (for breaking up).
 */
export function makeFlameMaterial({ hot = '#fff6d8', mid = '#ff8a2a', rim = '#8a1405', boil = 0.22, speed = 1.6, glow = 1 } = {}) {
  return make({
    uniforms: {
      uHot: { value: new THREE.Color(hot).multiplyScalar(2.2 * glow) },
      uMid: { value: new THREE.Color(mid).multiplyScalar(1.6 * glow) },
      uRim: { value: new THREE.Color(rim).multiplyScalar(glow) },
      uBoil: { value: boil },
      uSpeed: { value: speed },
    },
    vertexShader: /* glsl */ `
      uniform float uTime, uBoil, uSpeed;
      varying vec3 vN, vV, vP;
      ${NOISE}
      void main() {
        vec3 p = position;
        float n = fbm(normalize(p) * 2.5 + vec3(0.0, -uTime * uSpeed, uTime * 0.3));
        p += normal * (n - 0.45) * uBoil * length(position);
        vP = normalize(position) * 2.0;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uFade, uSpeed;
      uniform vec3 uHot, uMid, uRim;
      varying vec3 vN, vV, vP;
      ${NOISE}
      void main() {
        float facing = clamp(dot(normalize(vN), normalize(vV)), 0.0, 1.0);
        float n = fbm(vP * 2.2 + vec3(0.0, -uTime * uSpeed * 1.4, uTime * 0.5));
        float heat = facing * 0.85 + (n - 0.5) * 0.9;
        vec3 col = mix(uRim, uMid, smoothstep(0.05, 0.5, heat));
        col = mix(col, uHot, smoothstep(0.55, 0.95, heat));
        float edge = smoothstep(0.0, 0.35, heat + 0.15);
        float dissolve = smoothstep(1.0 - uFade, 1.0 - uFade + 0.25, n * 0.6 + facing * 0.4);
        gl_FragColor = vec4(col, edge * dissolve);
      }`,
  });
}

/**
 * Rippling air: bright rings that run outward along the mesh's uv.y (cone length, disc radius), broken
 * up by noise and soft at both ends. For force push cones, discs and swirl rings.
 */
export function makeRippleMaterial(color = '#c9b8ff', { bands = 7, speed = 5 } = {}) {
  return make({
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color(color).multiplyScalar(1.4) },
      uBands: { value: bands },
      uSpeed: { value: speed },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uFade, uBands, uSpeed;
      uniform vec3 uColor;
      varying vec2 vUv;
      ${NOISE}
      void main() {
        float n = noise3(vec3(vUv.x * 12.0, vUv.y * 4.0, uTime * 2.0));
        float w = fract(vUv.y * uBands - uTime * uSpeed + n * 0.35);
        float band = smoothstep(0.0, 0.12, w) * smoothstep(0.45, 0.12, w);
        float ends = smoothstep(0.0, 0.15, vUv.y) * smoothstep(1.0, 0.7, vUv.y);
        float a = (band * 0.8 + 0.12) * ends * uFade * (0.6 + 0.4 * n);
        gl_FragColor = vec4(uColor * (0.7 + band), a);
      }`,
  });
}

/**
 * A glowing rune-circle layer: `map` holds white line art (red channel = brightness); it is tinted with
 * `color`, the brightest lines run white-hot, and a shimmer runs round it. `uFill` (0..1) lights the circle
 * clockwise from the top (the rest stays dim) as a charge stage fills; `uFlash` brightens it for a moment.
 */
export function makeRuneMaterial(map, color = '#7fd4ff', { glow = 3 } = {}) {
  return make({
    side: THREE.DoubleSide,
    uniforms: {
      uMap: { value: map },
      uColor: { value: new THREE.Color(color).multiplyScalar(glow) },
      uFill: { value: 1 },
      uFlash: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform vec3 uColor;
      uniform float uTime, uFade, uFill, uFlash;
      varying vec2 vUv;
      void main() {
        float a = texture2D(uMap, vUv).r;
        vec2 p = vUv - 0.5;
        float ang = fract(atan(p.x, p.y) / 6.28318 + 1.0);
        float lit = mix(0.3, 1.0, smoothstep(uFill + 0.01, uFill - 0.01, ang));
        float shimmer = 0.8 + 0.2 * sin(uTime * 4.0 - ang * 25.0 + length(p) * 30.0);
        vec3 col = mix(uColor, vec3(length(uColor) * 0.6), 0.3 * smoothstep(0.8, 1.0, a));
        col *= shimmer * lit * (1.0 + uFlash * 2.0);
        gl_FragColor = vec4(col, a * uFade * lit);
      }`,
  });
}

/** A flickering energy glow, brighter at the center of the mesh and toward the eye. */
export function makeArcMaterial(color = '#7fd4ff', { flicker = 1 } = {}) {
  return make({
    uniforms: {
      uColor: { value: new THREE.Color(color).multiplyScalar(2) },
      uFlicker: { value: flicker },
    },
    vertexShader: /* glsl */ `
      varying vec3 vN, vV, vP;
      void main() {
        vP = position;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uFade, uFlicker;
      uniform vec3 uColor;
      varying vec3 vN, vV, vP;
      ${NOISE}
      void main() {
        float facing = clamp(dot(normalize(vN), normalize(vV)), 0.0, 1.0);
        float n = noise3(normalize(vP) * 4.0 + vec3(uTime * 6.0));
        float f = 1.0 - uFlicker * 0.35 * step(0.7, fract(sin(floor(uTime * 24.0)) * 43758.5));
        float core = pow(facing, 2.5);
        vec3 col = mix(uColor, vec3(2.4), core * 0.7);
        gl_FragColor = vec4(col * f, (core * 0.9 + 0.25 * n) * uFade);
      }`,
  });
}
