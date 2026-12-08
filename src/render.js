// Renderer, camera and the post-processing chain shared with Rune Siege.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';

export const QUALITY = {
  laptop: { maxPixelRatio: 1.25, shadowMapSize: 2048, bodyCap: 200, grassDensity: 0.33, ao: false, texRes: '1k', treeDetail: 'low' },
  high: { maxPixelRatio: 1.75, shadowMapSize: 4096, bodyCap: 400, grassDensity: 1.6, ao: true, texRes: '2k', treeDetail: 'high' },
};

// Final look: slight lens fringing, filmic grade, vignette and grain (runs after tone mapping).
const isCutout = (m) => (Array.isArray(m) ? m.some(isCutout) : (m?.alphaTest ?? 0) > 0);

/**
 * GTAOPass draws its depth and normals with one plain material, so a leaf card would count as a solid
 * square and darken whatever is behind it. Leave cut-out (alphaTest) meshes out of that pre-pass, the
 * way the pass already leaves out points and lines; they come back for the real render.
 * (Hooks GTAOPass's own visibility step: checked against three 0.187.)
 */
export function skipCutoutsInAO(gtao) {
  const hide = gtao._overrideVisibility.bind(gtao);
  gtao._overrideVisibility = function () {
    hide();
    const cache = this._visibilityCache;
    this.scene.traverse((o) => {
      if (o.visible && (o.isMesh || o.isInstancedMesh) && isCutout(o.material)) {
        o.visible = false;
        cache.push(o);
      }
    });
  };
  return gtao;
}

export const GradeShader = {
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uRes: { value: new THREE.Vector2(1, 1) } },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform vec2 uRes;
    varying vec2 vUv;
    void main() {
      vec2 dc = vUv - 0.5;
      float r2 = dot(dc, dc);
      vec3 col;
      col.r = texture2D(tDiffuse, vUv - dc * r2 * 0.014).r;
      col.g = texture2D(tDiffuse, vUv).g;
      col.b = texture2D(tDiffuse, vUv + dc * r2 * 0.014).b;
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(col, col * vec3(0.9, 0.98, 1.1), (1.0 - l) * 0.3);   // cool shadows
      col = mix(col, col * vec3(1.06, 1.0, 0.9), l * 0.25);          // warm highlights
      col = mix(col, col * col * (3.0 - 2.0 * col), 0.22);           // gentle S-curve
      col = mix(vec3(l), col, 1.1);                                  // a touch more color
      float v = smoothstep(0.95, 0.3, length(dc * vec2(1.0, 0.85)) * 1.15);
      col *= mix(0.75, 1.0, v);
      float n = fract(sin(dot(floor(vUv * uRes) + fract(uTime) * 97.0, vec2(12.9898, 78.233))) * 43758.5453);
      col += (n - 0.5) * 0.025;
      gl_FragColor = vec4(col, 1.0);
    }`,
};

export function createRenderer(canvas, quality = 'laptop') {
  const q = QUALITY[quality] || QUALITY.laptop;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.maxPixelRatio));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(72, 1, 0.05, 1500);
  camera.rotation.order = 'YXZ';

  const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, rt);
  composer.addPass(new RenderPass(scene, camera));
  // contact shadows and corner darkening ("high" only: too costly next to webcam tracking on a laptop)
  let gtao = null;
  if (q.ao) {
    gtao = skipCutoutsInAO(new GTAOPass(scene, camera, 512, 512, undefined, { radius: 0.5, distanceExponent: 1, thickness: 1, scale: 1, samples: 12 }));
    gtao.blendIntensity = 1;
    composer.addPass(gtao);
  }
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.45, 0.5, 1.6); // only fire, runes and lamps glow; sunlit plaster does not
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  const grade = new ShaderPass(GradeShader);
  composer.addPass(grade);

  let time = 0;
  const out = {
    renderer, scene, camera, composer, quality: q,
    setAO(on) {
      if (gtao) gtao.enabled = !!on;
    },
    resize() {
      const w = window.innerWidth;
      const h = window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      composer.setSize(w, h);
      const pr = renderer.getPixelRatio();
      grade.uniforms.uRes.value.set(w * pr, h * pr);
    },
    render(dt = 1 / 60) {
      time += dt;
      grade.uniforms.uTime.value = time;
      composer.render(dt);
    },
  };
  window.addEventListener('resize', () => out.resize());
  out.resize();
  return out;
}
