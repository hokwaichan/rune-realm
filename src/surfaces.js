// Photo-scanned texture sets (Poly Haven) on the game's materials. Each function changes nothing when
// its set failed to load, so that surface keeps today's painted look.
import * as THREE from 'three';
import { triplanar } from './textures.js';
import { buildingMaterials, PALETTE } from './buildings.js';

/** Grey level of a colour (linear), the way the triplanar tint reads vertex colours. */
const grey = (hex, k = 1) => {
  const c = new THREE.Color(hex).multiplyScalar(k);
  return (c.r + c.g + c.b) / 3;
};

/**
 * Put a texture set on a material, sampled triplanar. Returns false (and leaves `mat` alone) if `set` is null.
 * @param opts.tintRef  see triplanar(): vertex colours then only vary brightness around 1
 */
export function applySurface(mat, set, { scale = 0.5, bump = 1, objectSpace = false, tintRef = 0 } = {}) {
  if (!set || !set.map) return false;
  mat.map = set.map;
  triplanar(mat, {
    scale,
    bump: set.normalMap ? bump : Math.max(bump, 0.6),
    objectSpace,
    normalMap: set.normalMap || null,
    roughnessMap: set.roughnessMap || null,
    tintRef,
  });
  mat.needsUpdate = true;
  return true;
}

// material key → [slot, texture repeats per metre, normal strength, vertex-colour grey that means "normal", colour]
const BUILDING_SURFACES = {
  stone: ['wallStone', 0.55, 1, grey(0xffffff, 1.45), 1],
  plaster: ['plaster', 0.7, 0.8, grey(PALETTE.plaster), 1.15],
  timber: ['timber', 0.6, 1, 1, 1],
  wood: ['planks', 0.9, 1, 0, 1],
  tile: ['roofTiles', 0.9, 1, grey(PALETTE.roof), 1],
  slate: ['slate', 1.4, 1, grey(PALETTE.slate, 1.3), 1],
};

/** Photo surfaces on the shared building materials, in place: standing walls and loose pieces change together. */
export function upgradeBuildingMaterials(assets, tex) {
  const mats = buildingMaterials(tex);
  for (const [key, [slot, scale, bump, tintRef, k]] of Object.entries(BUILDING_SURFACES)) {
    const m = mats[key];
    if (!m) continue;
    if (applySurface(m, assets.tex(slot), { scale, bump, objectSpace: true, tintRef })) m.color.setScalar(k);
  }
  return mats;
}

/**
 * The ground: grass and mud photo textures, sampled from above in world space and blended by today's
 * vertex colours (brown roads, square and riverbanks get mud; grass stays grass); steep slopes take rock.
 * Returns false and changes nothing unless both grass and mud loaded.
 */
export function upgradeGround(mat, assets) {
  const grass = assets.tex('grass');
  const mud = assets.tex('mud');
  if (!grass || !mud) return false;
  const rock = assets.tex('rock');
  const u = {
    uMud: { value: mud.map },
    uRock: { value: rock ? rock.map : mud.map },
    uHasRock: { value: rock ? 1 : 0 },
    uGroundScale: { value: 0.25 },
  };
  mat.map = grass.map;
  mat.userData.ground = u;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGPos;\nvarying vec3 vGN;')
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vGPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vGN = normalize(mat3(modelMatrix) * objectNormal);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vGPos;
        varying vec3 vGN;
        uniform sampler2D uMud;
        uniform sampler2D uRock;
        uniform float uHasRock;
        uniform float uGroundScale;`,
      )
      .replace(
        '#include <map_fragment>',
        `vec2 gUv = vGPos.xz * uGroundScale;
        vec3 gGrass = texture2D(map, gUv).rgb;
        vec3 gMud = texture2D(uMud, gUv * 1.3).rgb;
        #if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
          vec3 gc = vColor.rgb;
        #else
          vec3 gc = vec3(1.0);
        #endif
        float gW = clamp((gc.r - gc.b) / max(gc.r, 0.001) * 2.2, 0.0, 1.0);
        vec3 gTex = mix(gGrass, gMud, gW);
        float gSteep = smoothstep(0.85, 0.62, vGN.y) * uHasRock;
        gTex = mix(gTex, texture2D(uRock, vGPos.xy * 0.3).rgb * 0.5 + texture2D(uRock, vGPos.zy * 0.3).rgb * 0.5, gSteep);
        diffuseColor.rgb *= gTex;`,
      )
      .replace(
        '#include <color_fragment>',
        `#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
          float gL = dot(vColor.rgb, vec3(0.3333));
          diffuseColor.rgb *= mix(vec3(gL), vColor.rgb / max(gL, 0.001), 0.35) * 1.15;
        #endif`,
      );
  };
  mat.customProgramCacheKey = () => `ground-${rock ? 1 : 0}`;
  mat.needsUpdate = true;
  return true;
}

/**
 * The distant mountains: the rock photo, large-scale, sampled in world space; their vertex colours
 * (snow, shade) then only change its brightness around their average grey. False when rock is missing.
 */
export function upgradeMountains(mesh, assets) {
  const c = mesh?.geometry?.getAttribute('color');
  if (!c) return false;
  let sum = 0;
  for (let i = 0; i < c.count; i++) sum += (c.getX(i) + c.getY(i) + c.getZ(i)) / 3;
  const avg = sum / c.count;
  if (!applySurface(mesh.material, assets.tex('rock'), { scale: 0.04, bump: 1.2, tintRef: avg > 0 ? avg : 1 })) return false;
  mesh.material.color.setScalar(1.1);
  return true;
}
