// Visual effects: GPU particles, flying debris, shockwave rings, light flashes, screen shake.
import * as THREE from 'three';
import { makeFlameMaterial, releaseShader } from './shaders.js';

const rand = (a, b) => a + Math.random() * (b - a);
const pick = (v) => (Array.isArray(v) ? rand(v[0], v[1]) : v);

class Particles {
  /** smoke: normal blending, particles grow and stay soft instead of shrinking. */
  constructor(scene, max = 6000, smoke = false) {
    this.smoke = smoke;
    this.max = max;
    this.count = 0;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    this.size = new Float32Array(max);
    this.alpha = new Float32Array(max);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max);
    this.grav = new Float32Array(max);
    this.drag = new Float32Array(max);
    this.peak = new Float32Array(max);

    const g = new THREE.BufferGeometry();
    this.attrs = {
      position: new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage),
      aColor: new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage),
      aSize: new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage),
      aAlpha: new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage),
    };
    for (const [k, a] of Object.entries(this.attrs)) g.setAttribute(k, a);
    g.setDrawRange(0, 0);

    this.material = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 400 }, uGrow: { value: smoke ? 1 : 0 } },
      vertexShader: /* glsl */ `
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aAlpha;
        uniform float uScale;
        uniform float uGrow;
        varying vec3 vColor;
        varying float vAlpha;
        varying float vSeed;
        void main() {
          vColor = aColor;
          vAlpha = aAlpha;
          vSeed = fract(position.x * 13.1 + position.z * 7.7);
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          float life = mix(0.35 + 0.65 * aAlpha, 0.45 + 1.4 * (1.0 - aAlpha), uGrow);
          gl_PointSize = aSize * life * uScale / -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uGrow;
        varying vec3 vColor;
        varying float vAlpha;
        varying float vSeed;
        void main() {
          vec2 q = gl_PointCoord - 0.5;
          float d = length(q);
          if (uGrow > 0.5) {
            // billowy smoke puff: soft edge broken up by a few lobes
            float ang = atan(q.y, q.x);
            float lobes = 0.06 * sin(ang * 5.0 + vSeed * 20.0) + 0.04 * sin(ang * 9.0 - vSeed * 13.0);
            float a = smoothstep(0.5 + lobes, 0.05, d);
            float shade = 0.75 + 0.25 * smoothstep(0.3, -0.3, q.y);
            gl_FragColor = vec4(vColor * shade, a * vAlpha * min(1.0, (1.0 - vAlpha) * 6.0 + 0.2));
          } else {
            float a = smoothstep(0.5, 0.0, d);
            gl_FragColor = vec4(vColor, a * a * vAlpha);
          }
        }`,
      transparent: true,
      depthWrite: false,
      blending: smoke ? THREE.NormalBlending : THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(g, this.material);
    this.points.frustumCulled = false;
    scene.add(this.points);
  }

  emit(o) {
    const color = new THREE.Color();
    const colors = Array.isArray(o.color) ? o.color : [o.color];
    for (let n = 0; n < o.count; n++) {
      if (this.count >= this.max) return;
      const i = this.count++;
      // random direction on a sphere, optionally flattened
      const u = Math.random() * 2 - 1;
      const th = Math.random() * Math.PI * 2;
      const r = Math.sqrt(1 - u * u);
      let dx = r * Math.cos(th), dy = u, dz = r * Math.sin(th);
      if (o.upward) dy = Math.abs(dy);
      if (o.flat) dy *= o.flat;
      const sp = pick(o.speed ?? [1, 4]);
      const j = o.jitter ?? 0;
      this.pos[i * 3] = o.pos.x + (Math.random() - 0.5) * j;
      this.pos[i * 3 + 1] = o.pos.y + (Math.random() - 0.5) * j;
      this.pos[i * 3 + 2] = o.pos.z + (Math.random() - 0.5) * j;
      this.vel[i * 3] = dx * sp + (o.dir?.x ?? 0);
      this.vel[i * 3 + 1] = dy * sp + (o.dir?.y ?? 0);
      this.vel[i * 3 + 2] = dz * sp + (o.dir?.z ?? 0);
      color.set(colors[(Math.random() * colors.length) | 0]);
      const boost = o.intensity ?? 1;
      this.col[i * 3] = color.r * boost;
      this.col[i * 3 + 1] = color.g * boost;
      this.col[i * 3 + 2] = color.b * boost;
      this.size[i] = pick(o.size ?? [0.3, 0.6]);
      this.life[i] = this.maxLife[i] = pick(o.life ?? [0.4, 0.8]);
      this.peak[i] = o.opacity ?? 1;
      this.alpha[i] = this.peak[i];
      this.grav[i] = o.gravity ?? 0;
      this.drag[i] = o.drag ?? 1;
    }
  }

  copy(from, to) {
    for (let k = 0; k < 3; k++) {
      this.pos[to * 3 + k] = this.pos[from * 3 + k];
      this.vel[to * 3 + k] = this.vel[from * 3 + k];
      this.col[to * 3 + k] = this.col[from * 3 + k];
    }
    this.size[to] = this.size[from];
    this.life[to] = this.life[from];
    this.maxLife[to] = this.maxLife[from];
    this.grav[to] = this.grav[from];
    this.drag[to] = this.drag[from];
    this.alpha[to] = this.alpha[from];
    this.peak[to] = this.peak[from];
  }

  update(dt) {
    let i = 0;
    while (i < this.count) {
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        this.copy(this.count - 1, i);
        this.count--;
        continue;
      }
      const damp = Math.max(0, 1 - this.drag[i] * dt);
      this.vel[i * 3] *= damp;
      this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * damp - this.grav[i] * dt;
      this.vel[i * 3 + 2] *= damp;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      this.alpha[i] = (this.life[i] / this.maxLife[i]) * this.peak[i];
      i++;
    }
    this.points.geometry.setDrawRange(0, this.count);
    for (const a of Object.values(this.attrs)) a.needsUpdate = true;
  }
}

const RING_GEO = new THREE.RingGeometry(0.85, 1, 64).rotateX(-Math.PI / 2);
const DECAL_GEO = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
const BLAST_GEO = new THREE.SphereGeometry(1, 32, 16);
const SHELL_GEO = new THREE.IcosahedronGeometry(1, 4);
// a funnel of fire, wide at the top: two of them spinning opposite ways make a fire whirl
const WHIRL_GEO = new THREE.CylinderGeometry(1, 0.28, 1, 32, 10, true).translate(0, 0.5, 0);
const easeOut = (k) => 1 - Math.pow(1 - k, 3);

export class FX {
  constructor(scene) {
    this.scene = scene;
    this.particles = new Particles(scene);
    this.smokeParticles = new Particles(scene, 2500, true);
    this.debris = [];
    this.rings = [];
    this.decals = [];
    this.blasts = [];
    this.shells = [];
    this.whirls = [];
    this.shakeAmt = 0;
    this.lights = [];
    for (let i = 0; i < 4; i++) {
      const l = new THREE.PointLight(0xffffff, 0, 24, 2);
      l.userData = { t: 0, dur: 1, peak: 0 };
      scene.add(l);
      this.lights.push(l);
    }
  }

  setScale(s) {
    this.particles.material.uniforms.uScale.value = s;
    this.smokeParticles.material.uniforms.uScale.value = s;
  }

  burst(opts) {
    this.particles.emit(opts);
  }

  /** Dark, soft puffs that grow as they rise (normal blending). Use `opacity` for thin smoke. */
  smoke(opts) {
    this.smokeParticles.emit({ intensity: 1, drag: 1, ...opts });
  }

  /** Make an existing mesh fly, tumble, bounce and shrink away. */
  addDebris(mesh, vel, spin = 8, life = rand(1.8, 2.8)) {
    mesh.castShadow = true;
    const geo = mesh.geometry;
    if (!geo.boundingSphere) geo.computeBoundingSphere();
    const s = Math.min(mesh.scale.x, mesh.scale.y, mesh.scale.z);
    this.debris.push({
      mesh,
      vel,
      spin: new THREE.Vector3(rand(-spin, spin), rand(-spin, spin), rand(-spin, spin)),
      life,
      maxLife: life,
      base: mesh.scale.clone(),
      half: Math.max(0.04, geo.boundingSphere.radius * s * 0.55),
    });
  }

  ring(pos, color, radius, dur = 0.5) {
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(color).multiplyScalar(2.5),
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      fog: false,
    });
    const m = new THREE.Mesh(RING_GEO, mat);
    m.position.set(pos.x, (pos.y || 0) + 0.1, pos.z);
    m.renderOrder = 3;
    this.scene.add(m);
    this.rings.push({ m, t: 0, dur, radius });
  }

  /**
   * A flat mark on the ground that fades away.
   * @param o.map      texture (alpha carries the shape)
   * @param o.size     width in world units
   * @param o.color    tint (multiplied with the texture)
   * @param o.glow     additive blending (for glowing cracks)
   * @param o.life     seconds until gone; fades during the last third
   * @param o.cool     glow color that fades to `color` over this many seconds
   */
  decal({ pos, map, size = 3, color = 0xffffff, glow = false, life = 6, opacity = 1, cool = 0, coolFrom = null }) {
    const mat = new THREE.MeshBasicMaterial({
      map,
      color: new THREE.Color(color),
      transparent: true,
      opacity,
      depthWrite: false,
      blending: glow ? THREE.AdditiveBlending : THREE.NormalBlending,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -4,
    });
    const m = new THREE.Mesh(DECAL_GEO, mat);
    m.position.set(pos.x, (pos.y || 0) + 0.06, pos.z);
    m.rotation.y = rand(0, Math.PI * 2);
    m.scale.setScalar(size);
    m.renderOrder = 2;
    this.scene.add(m);
    this.decals.push({ m, t: 0, life, opacity, cool, from: coolFrom && new THREE.Color(coolFrom), to: new THREE.Color(color) });
  }

  /** A fast expanding glowing sphere (explosion fireball, shockwave). */
  blast(pos, color, radius = 3, dur = 0.4) {
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(color),
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    const m = new THREE.Mesh(BLAST_GEO, mat);
    m.position.copy(pos);
    this.scene.add(m);
    this.blasts.push({ m, t: 0, dur, radius });
  }

  /**
   * An expanding ball of churning flame that breaks up as it grows: the heart of a fireball blast.
   * `radius` is how far it reaches; it dissolves from the rim inward over `dur` seconds.
   */
  shell(pos, radius, dur = 0.7) {
    const m = new THREE.Mesh(SHELL_GEO, makeFlameMaterial({ boil: 0.45, speed: 3.5 }));
    m.position.copy(pos);
    m.scale.setScalar(0.2);
    m.renderOrder = 4;
    this.scene.add(m);
    this.shells.push({ m, t: 0, dur, radius });
  }

  /** A ground shockwave: a bright ring racing out and a skirt of dust kicked up behind it. */
  shockwave(pos, radius, color = 0xffc58a, dust = ['#9a8e7c', '#7f7464', '#b0a491']) {
    this.ring(pos, color, radius, 0.45);
    this.smoke({ pos: new THREE.Vector3(pos.x, (pos.y || 0) + 0.3, pos.z), count: Math.round(10 + radius * 3), color: dust,
      speed: [radius * 1.6, radius * 2.6], flat: 0.08, size: [0.8, 1.8], life: [0.7, 1.3], gravity: -0.3, drag: 3, opacity: 0.5 });
  }

  /** Bright embers flung out that fall and burn out, leaving short glowing streaks. */
  embers(pos, n, speed = 9, color = ['#ffd27a', '#ff8a3d', '#ffefc0']) {
    this.particles.emit({ pos, count: n, color, speed: [speed * 0.4, speed], upward: true, size: [0.06, 0.14],
      life: [0.9, 1.9], gravity: 9.81, drag: 0.5, intensity: 3.4 });
  }

  /** A column of smoke rising from a blast, `height` m tall over `dur` s. */
  column(pos, height, dur = 4, n = 24) {
    this.smoke({ pos, count: n, color: ['#2b2622', '#3d342d', '#1e1a18', '#4a4038'], speed: [0.2, 0.8],
      dir: new THREE.Vector3(0, height / dur, 0), size: [1.4, 3.2], life: [dur * 0.6, dur], gravity: -0.4, drag: 0.15,
      opacity: 0.55, jitter: height * 0.12 });
  }

  /** A spinning column of fire that stands for `life` s, throwing embers up its sides. */
  whirl(pos, radius, life = 3) {
    const g = new THREE.Group();
    g.position.copy(pos);
    const layers = [];
    for (const [k, spin] of [[1, 5], [0.7, -7]]) {
      const m = new THREE.Mesh(WHIRL_GEO, makeFlameMaterial({ boil: 0.35, speed: 2.6, glow: 0.8 }));
      m.scale.set(radius * k, radius * 3.2, radius * k);
      m.renderOrder = 4;
      g.add(m);
      layers.push({ m, spin });
    }
    this.scene.add(g);
    this.whirls.push({ g, layers, t: 0, life, radius, pos: pos.clone() });
  }

  /**
   * A mushroom cloud over a huge blast, `size` 1 for the smallest: a dark stem climbing from the ground and
   * a billowing cap, lit orange from below, that rises and spreads, then fades over about six seconds.
   */
  mushroom(pos, size = 1) {
    const s = size * 1.8;
    const up = (y) => new THREE.Vector3(pos.x, pos.y + y, pos.z);
    // the stem: a column climbing from the ground
    this.smoke({ pos: up(2), count: Math.round(34 * size), color: ['#5a4a3a', '#7a6450', '#3d342d', '#8a6a4a'], speed: [0.2, 0.8],
      dir: new THREE.Vector3(0, 4 * s, 0), size: [2.5 * s, 4.5 * s], life: [4, 7], gravity: -0.2, drag: 0.25, opacity: 0.65, jitter: 2 * s });
    // the cap: a wide billow rising above it, lit orange from below
    this.smoke({ pos: up(10 * s), count: Math.round(60 * size), color: ['#6b5a48', '#8f7a62', '#a8927a', '#4a3e33'], speed: [2 * s, 5 * s],
      flat: 0.3, dir: new THREE.Vector3(0, 2.5 * s, 0), size: [5 * s, 8 * s], life: [6, 9], gravity: -0.1, drag: 0.6,
      opacity: 0.6, jitter: 3 * s });
    this.particles.emit({ pos: up(10 * s), count: Math.round(50 * size), color: ['#ffb347', '#ff6a1f', '#ffe08a'], speed: [2 * s, 6 * s],
      flat: 0.35, dir: new THREE.Vector3(0, 2.5 * s, 0), size: [1 * s, 2.2 * s], life: [1.5, 3], gravity: -0.4, drag: 0.7,
      intensity: 2.2, jitter: 2.5 * s });
  }

  flash(pos, color, intensity = 80, dur = 0.35) {
    const l = this.lights.reduce((a, b) => (a.userData.t / a.userData.dur > b.userData.t / b.userData.dur ? a : b));
    l.position.copy(pos);
    l.color.set(color);
    l.userData = { t: 0, dur, peak: intensity };
    l.intensity = intensity;
  }

  shake(a) {
    this.shakeAmt = Math.min(1.2, Math.max(this.shakeAmt, a));
  }

  clear() {
    for (const d of this.debris) this.scene.remove(d.mesh);
    for (const list of [this.rings, this.decals, this.blasts]) {
      for (const r of list) {
        this.scene.remove(r.m);
        r.m.material.dispose();
      }
    }
    for (const s of this.shells) {
      this.scene.remove(s.m);
      releaseShader(s.m.material);
    }
    for (const w of this.whirls) this.endWhirl(w);
    this.shells = [];
    this.whirls = [];
    this.debris = [];
    this.rings = [];
    this.decals = [];
    this.blasts = [];
    this.particles.count = 0;
    this.smokeParticles.count = 0;
  }

  endWhirl(w) {
    this.scene.remove(w.g);
    for (const l of w.layers) releaseShader(l.m.material);
  }

  update(dt) {
    this.particles.update(dt);
    this.smokeParticles.update(dt);

    for (const d of this.debris) {
      d.life -= dt;
      d.vel.y -= 22 * dt;
      d.mesh.position.addScaledVector(d.vel, dt);
      d.mesh.rotation.x += d.spin.x * dt;
      d.mesh.rotation.y += d.spin.y * dt;
      d.mesh.rotation.z += d.spin.z * dt;
      const floor = (this.groundAt ? this.groundAt(d.mesh.position.x, d.mesh.position.z) : 0) + d.half;
      if (d.mesh.position.y < floor) {
        d.mesh.position.y = floor;
        d.vel.y = Math.abs(d.vel.y) * 0.3;
        d.vel.x *= 0.6;
        d.vel.z *= 0.6;
        d.spin.multiplyScalar(0.6);
      }
      if (d.life < 0.6) d.mesh.scale.copy(d.base).multiplyScalar(Math.max(0.001, d.life / 0.6));
      if (d.life <= 0) this.scene.remove(d.mesh);
    }
    this.debris = this.debris.filter((d) => d.life > 0);

    for (const r of this.rings) {
      r.t += dt;
      const k = r.t / r.dur;
      const s = 0.3 + r.radius * (1 - Math.pow(1 - k, 3));
      r.m.scale.set(s, 1, s);
      r.m.material.opacity = 1 - k;
      if (k >= 1) {
        this.scene.remove(r.m);
        r.m.material.dispose();
      }
    }
    this.rings = this.rings.filter((r) => r.t < r.dur);

    for (const d of this.decals) {
      d.t += dt;
      const fade = Math.min(1, Math.max(0, (d.life - d.t) / (d.life / 3)));
      d.m.material.opacity = d.opacity * fade;
      if (d.from && d.cool > 0) d.m.material.color.copy(d.from).lerp(d.to, Math.min(1, d.t / d.cool));
      if (d.t >= d.life) {
        this.scene.remove(d.m);
        d.m.material.dispose();
      }
    }
    this.decals = this.decals.filter((d) => d.t < d.life);

    for (const b of this.blasts) {
      b.t += dt;
      const k = Math.min(1, b.t / b.dur);
      b.m.scale.setScalar(0.2 + b.radius * (1 - Math.pow(1 - k, 2.5)));
      b.m.material.opacity = Math.pow(1 - k, 1.5);
      if (k >= 1) {
        this.scene.remove(b.m);
        b.m.material.dispose();
      }
    }
    this.blasts = this.blasts.filter((b) => b.t < b.dur);

    for (const s of this.shells) {
      s.t += dt;
      const k = Math.min(1, s.t / s.dur);
      s.m.scale.setScalar(0.2 + s.radius * easeOut(Math.min(1, k * 1.6)));
      s.m.material.uniforms.uFade.value = 1 - k;
      if (k >= 1) {
        this.scene.remove(s.m);
        releaseShader(s.m.material);
      }
    }
    this.shells = this.shells.filter((s) => s.t < s.dur);

    for (const w of this.whirls) {
      w.t += dt;
      const grow = Math.min(1, w.t / 0.4);
      const fade = Math.min(1, (w.life - w.t) / 0.6);
      for (const l of w.layers) {
        l.m.rotation.y += l.spin * dt;
        l.m.material.uniforms.uFade.value = Math.max(0, Math.min(grow, fade));
      }
      w.g.scale.set(1, grow, 1);
      // embers ride up the sides of the whirl
      const a = Math.random() * Math.PI * 2;
      const r = w.radius * (0.3 + Math.random() * 0.6);
      this.particles.emit({ pos: new THREE.Vector3(w.pos.x + Math.cos(a) * r, w.pos.y + 0.3, w.pos.z + Math.sin(a) * r), count: 2,
        dir: new THREE.Vector3(-Math.sin(a) * 4, 5 + Math.random() * 4, Math.cos(a) * 4), speed: [0, 0.5], size: [0.08, 0.16],
        life: [0.6, 1.1], drag: 0.6, color: ['#ffd27a', '#ff8a3d', '#ff5a1f'], intensity: 3 });
      if (w.t >= w.life) this.endWhirl(w);
    }
    this.whirls = this.whirls.filter((w) => w.t < w.life);

    for (const l of this.lights) {
      const u = l.userData;
      if (u.t >= u.dur) {
        l.intensity = 0;
        continue;
      }
      u.t += dt;
      l.intensity = u.peak * Math.pow(Math.max(0, 1 - u.t / u.dur), 2);
    }

    this.shakeAmt = Math.max(0, this.shakeAmt - dt * 2.2);
  }
}
