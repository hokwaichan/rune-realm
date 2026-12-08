// The Millbrook valley around the playable ground: late-afternoon sky and light, forest, grass,
// distant mountains and boulders.
import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { fbm, plankTexture, rockTexture, triplanar } from './textures.js';
import { heightAt, riverZ, roadX, groundKind, VILLAGE, CAMP, FORT, SIZE } from './terrain.js';

/** Seeded random numbers, so the forest is the same every time. */
export function seeded(seed = 1) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

// Sun from the south-west, about 24° up: long warm shadows across the village.
export const SUN_DIR = new THREE.Vector3(-0.62, 0.41, 0.67).normalize();

/** True where a tree may stand: clear of the village, camp, fortress, road, river and fields. */
export function treeAllowed(x, z) {
  if (Math.abs(x) > SIZE.x / 2 - 3 || Math.abs(z) > SIZE.z / 2 - 3) return false;
  if (Math.hypot(x - VILLAGE.x, z - VILLAGE.z) < VILLAGE.r + 8) return false;
  if (Math.hypot(x - CAMP.x, z - CAMP.z) < CAMP.r + 4) return false;
  if (Math.hypot(x - FORT.x, z - FORT.z) < FORT.r + 12) return false;
  if (Math.abs(x - roadX(z)) < 6 && z > FORT.z && z < CAMP.z + 10) return false;
  if (Math.abs(z - riverZ(x)) < 10) return false;
  if (groundKind(x, z) === 'field') return false;
  return true;
}

export function createWorld(scene, renderer, physics, quality) {
  const rand = seeded(20261206);
  const r = (a, b) => a + rand() * (b - a);

  // ---- sky, and image-based light rendered from it
  const makeSky = () => {
    const s = new Sky();
    s.scale.setScalar(1400);
    const u = s.material.uniforms;
    u.turbidity.value = 5.5;
    u.rayleigh.value = 1.4;
    u.mieCoefficient.value = 0.004;
    u.mieDirectionalG.value = 0.82;
    u.sunPosition.value.copy(SUN_DIR).multiplyScalar(1000);
    // the physical sky is far brighter than the scene's lights; scale it to sit under bloom
    s.material.fragmentShader = s.material.fragmentShader.replace(
      'gl_FragColor = vec4( texColor, 1.0 );',
      'gl_FragColor = vec4( texColor * SKY_GAIN, 1.0 );',
    );
    s.material.defines = { ...(s.material.defines || {}), SKY_GAIN: '0.32' };
    return s;
  };
  const sky = makeSky();
  scene.add(sky);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const skyScene = new THREE.Scene();
  skyScene.add(makeSky());
  scene.environment = pmrem.fromScene(skyScene, 0, 1, 2000).texture;
  scene.environmentIntensity = 0.6;
  pmrem.dispose();

  const wind = { value: 0 };
  const forest = createForest(physics, r);
  const parts = [forest.group, createMountains(), createRocks(physics, r), createGrass(wind, quality, r)];
  for (const p of parts) for (const m of [].concat(p)) scene.add(m);

  return {
    sky,
    forest,
    rockMaterial: parts[2][0]?.material ?? null, // boulders: takes the photo rock surface once it loads
    mountains: [].concat(parts[1])[0] ?? null, // takes the rock photo too (surfaces.js upgradeMountains)
    update(dt) {
      wind.value += dt;
    },
  };
}

// ---------------------------------------------------------------- forest

function pineGeometry(r) {
  const tiers = [
    [1.6, 2.2, 1.6],
    [1.3, 2.0, 2.6],
    [1.0, 1.8, 3.5],
    [0.62, 1.5, 4.3],
  ].map(([rad, h, y]) => {
    const g = new THREE.ConeGeometry(rad, h, 9, 3).translate(0, y, 0);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const k = 1 + r(-0.14, 0.14);
      p.setX(i, p.getX(i) * k);
      p.setZ(i, p.getZ(i) * k);
      p.setY(i, p.getY(i) + r(-0.08, 0.08));
    }
    g.deleteAttribute('uv');
    return g;
  });
  const g = mergeVertices(mergeGeometries(tiers));
  g.computeVertexNormals();
  return g;
}

function broadleafGeometry(r) {
  const blobs = [];
  for (let i = 0; i < 6; i++) {
    const g = new THREE.IcosahedronGeometry(r(0.9, 1.3), 1);
    g.translate(r(-0.8, 0.8), r(2.8, 4.0), r(-0.8, 0.8));
    g.deleteAttribute('uv');
    blobs.push(g);
  }
  const g = mergeVertices(mergeGeometries(blobs));
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) * r(0.92, 1.08), p.getY(i) * r(0.92, 1.08), p.getZ(i) * r(0.92, 1.08));
  g.computeVertexNormals();
  return g;
}

export function createForest(physics, r, opts = {}) {
  const spots = [];
  // dense forest towards the edges, scattered clumps across the open valley
  for (let i = 0; i < 9000 && spots.length < 900; i++) {
    const x = r(-SIZE.x / 2, SIZE.x / 2);
    const z = r(-SIZE.z / 2, SIZE.z / 2);
    const edge = Math.max(Math.abs(x) / (SIZE.x / 2), Math.abs(z) / (SIZE.z / 2));
    const clump = fbm(x / 30 + 4, z / 30 + 8, 4096, 3, 31);
    const p = edge > 0.72 ? 0.9 : edge > 0.55 ? 0.35 : clump > 0.62 ? 0.25 : 0.02;
    if (r(0, 1) > p || !treeAllowed(x, z)) continue;
    if (spots.some(([sx, sz]) => (sx - x) ** 2 + (sz - z) ** 2 < 9)) continue;
    spots.push([x, z]);
  }
  const pines = spots.filter((_, i) => i % 3 !== 0);
  const leafy = spots.filter((_, i) => i % 3 === 0);
  const trunkGeo = new THREE.CylinderGeometry(0.12, 0.24, 2.6, 7).translate(0, 1.3, 0);
  const bark = new THREE.MeshStandardMaterial({ color: 0x5a4231, roughness: 0.95, map: opts.bark ?? plankTexture() });
  const meshes = [];
  const out = [];
  const group = new THREE.Group();
  const { RAPIER, world } = physics;
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const d = new THREE.Object3D();
  for (const [kind, list, geo, greens] of [
    ['pine', pines, pineGeometry(r), [0x2f4a2c, 0x34502f, 0x2a4233, 0x3a5233]],
    ['broad', leafy, broadleafGeometry(r), [0x4c6a2e, 0x5a7434, 0x6b7a33, 0x7d6a2c]],
  ]) {
    const foliage = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ roughness: 0.9 }), list.length);
    const trunks = new THREE.InstancedMesh(trunkGeo, bark, list.length);
    list.forEach(([x, z], i) => {
      const s = r(1.5, 3.0);
      const rot = [r(-0.05, 0.05), r(0, 6.3), r(-0.05, 0.05)];
      d.position.set(x, heightAt(x, z) - 0.1, z);
      d.rotation.set(...rot);
      d.scale.setScalar(s);
      d.updateMatrix();
      foliage.setMatrixAt(i, d.matrix);
      trunks.setMatrixAt(i, d.matrix);
      const tint = new THREE.Color(greens[i % greens.length]).multiplyScalar(r(0.85, 1.15));
      foliage.setColorAt(i, tint);
      // trunk collider: you bump into trees and spells hit them
      world.createCollider(RAPIER.ColliderDesc.cylinder(1.3 * s, 0.2 * s).setTranslation(x, heightAt(x, z) + 1.2 * s, z), body);
      out.push({ kind, x, z, s, rot, i, foliage, trunks, ez: false });
    });
    for (const m of [foliage, trunks]) {
      m.castShadow = true;
      m.receiveShadow = true;
      meshes.push(m);
      group.add(m);
    }
  }
  return { group, meshes, spots: out, ez: [] };
}

// height of a realistic tree, per legacy scale s (the old pines stood about 5·s tall)
const EZ_HEIGHT = { pine: 4.6, broad: 4.2 };
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

/**
 * Replace the `budget` trees nearest the village with realistic ones from `makeVariants()` (trees.js),
 * keeping every trunk collider. Returns how many were replaced; 0 (forest untouched) if the generator fails.
 */
export function upgradeForest(forest, makeVariants, { budget = 150 } = {}) {
  let variants;
  try {
    variants = makeVariants();
  } catch (e) {
    console.warn('Realistic trees unavailable, keeping the old ones:', e);
    return 0;
  }
  if (!variants?.length) return 0;
  const near = forest.spots
    .filter((s) => !s.ez)
    .map((s) => ({ s, d: Math.hypot(s.x - VILLAGE.x, s.z - VILLAGE.z) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, budget)
    .map((e) => e.s);
  // spread the chosen spots across the shapes of their kind
  const byVariant = variants.map(() => []);
  const counter = { pine: 0, broad: 0 };
  for (const s of near) {
    const options = variants.map((v, i) => (v.kind === s.kind ? i : -1)).filter((i) => i >= 0);
    const pick = options.length ? options[counter[s.kind]++ % options.length] : (counter[s.kind]++ % variants.length);
    byVariant[pick].push(s);
  }
  const d = new THREE.Object3D();
  const tint = new THREE.Color();
  variants.forEach((v, vi) => {
    const list = byVariant[vi];
    if (!list.length) return;
    const bark = new THREE.InstancedMesh(v.branches, v.barkMaterial, list.length);
    const leaves = new THREE.InstancedMesh(v.leaves, v.leafMaterial, list.length);
    list.forEach((s, i) => {
      d.position.set(s.x, heightAt(s.x, s.z) - 0.15, s.z);
      d.rotation.set(...s.rot);
      d.scale.setScalar(s.s * EZ_HEIGHT[s.kind]);
      d.updateMatrix();
      bark.setMatrixAt(i, d.matrix);
      leaves.setMatrixAt(i, d.matrix);
      s.foliage.getColorAt(s.i, tint);
      leaves.setColorAt(i, tint.lerp(new THREE.Color(1, 1, 1), 0.55));
      // hide the old tree on this spot
      s.foliage.setMatrixAt(s.i, ZERO);
      s.trunks.setMatrixAt(s.i, ZERO);
      s.ez = true;
    });
    for (const m of [bark, leaves]) {
      m.castShadow = true;
      m.receiveShadow = true;
      m.computeBoundingSphere();
      forest.group.add(m);
      forest.ez.push(m);
    }
  });
  for (const m of forest.meshes) {
    m.instanceMatrix.needsUpdate = true;
    m.computeBoundingSphere();
  }
  return near.length;
}

// ---------------------------------------------------------------- mountains and rocks

function createMountains() {
  // a ring of rocky peaks beyond the valley edge, hazed by the fog; tallest in the north
  const cols = 220;
  const rings = [[1, 0], [1.06, 30], [1.18, 90], [1.4, 30]];
  const pos = [];
  const col = [];
  const idx = [];
  const snow = new THREE.Color(0xe8ecf2);
  const rock = new THREE.Color(0x5d6470);
  const c = new THREE.Color();
  rings.forEach(([k, base], j) => {
    for (let i = 0; i <= cols; i++) {
      const th = (i / cols) * Math.PI * 2;
      const n1 = fbm(i / 9, j * 3, cols / 9, 3, 61);
      const n2 = fbm(i / 4, j * 3 + 1, cols / 4, 4, 67);
      const north = Math.max(0, -Math.cos(th));
      const hgt = j === 0 ? 0 : base * (0.4 + n1 * 0.9 + n2 * 0.4) * (0.6 + north * 0.9) + (j === 3 ? 0 : 14);
      pos.push(Math.sin(th) * (SIZE.x / 2 + 18) * k, hgt, -Math.cos(th) * (SIZE.z / 2 + 18) * k);
      c.copy(rock).lerp(snow, THREE.MathUtils.smoothstep(hgt, 70, 110));
      col.push(c.r, c.g, c.b);
    }
  });
  for (let j = 0; j < rings.length - 1; j++) {
    for (let i = 0; i < cols; i++) {
      const a = j * (cols + 1) + i;
      const b = a + cols + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  const flat = geo.toNonIndexed();
  flat.computeVertexNormals();
  const m = new THREE.Mesh(flat, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true }));
  m.position.y = 6;
  return m;
}

function rockGeometry(r, rad) {
  let g = new THREE.IcosahedronGeometry(rad, 2);
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  g = mergeVertices(g);
  const p = g.attributes.position;
  const s = r(0, 100);
  const sy = r(0.55, 0.9);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = 1 + (fbm(x / rad + s, z / rad + y / rad, 4096, 3, 5) - 0.5) * 0.6;
    p.setXYZ(i, x * k, y * k * sy, z * k);
  }
  g.computeVertexNormals();
  return g;
}

function createRocks(physics, r) {
  const mat = new THREE.MeshStandardMaterial({ color: 0x9a968e, roughness: 0.95, map: rockTexture() });
  triplanar(mat, { scale: 0.35, bump: 1.4 });
  const { RAPIER, world } = physics;
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const out = [];
  for (let i = 0; i < 600 && out.length < 70; i++) {
    const x = r(-SIZE.x / 2 + 6, SIZE.x / 2 - 6);
    const z = r(-SIZE.z / 2 + 6, SIZE.z / 2 - 6);
    if (!treeAllowed(x, z)) continue;
    const rad = r(0.4, 1.8);
    const y = heightAt(x, z) + rad * 0.1;
    const m = new THREE.Mesh(rockGeometry(r, rad), mat);
    m.position.set(x, y, z);
    m.rotation.y = r(0, 6.3);
    m.castShadow = true;
    m.receiveShadow = true;
    out.push(m);
    world.createCollider(RAPIER.ColliderDesc.ball(rad * 0.75).setTranslation(x, y, z), body);
  }
  return out;
}

// ---------------------------------------------------------------- grass

function createGrass(wind, quality, r) {
  const segs = 3;
  const pos = [];
  const col = [];
  const nrm = [];
  for (let i = 0; i <= segs; i++) {
    const y = i / segs;
    const w = 0.5 * Math.pow(1 - y, 0.8);
    const z = y * y * 0.18;
    const shade = 0.22 + 0.6 * y;
    if (i < segs) {
      pos.push(-w, y, z, w, y, z);
      col.push(shade, shade, shade, shade, shade, shade);
      nrm.push(0, 1, 0, 0, 1, 0);
    } else {
      pos.push(0, y, z);
      col.push(0.85, 0.85, 0.85);
      nrm.push(0, 1, 0);
    }
  }
  const idx = [];
  for (let i = 0; i < segs - 1; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const t = (segs - 1) * 2;
  idx.push(t, t + 1, t + 2);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  geo.setIndex(idx);
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.85 });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWind = wind;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uWind;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        {
          vec3 gp = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          float w = sin(uWind * 1.7 + gp.x * 0.31 + gp.z * 0.23) * 0.35 + sin(uWind * 2.9 + gp.x * 0.8 + gp.z * 0.5) * 0.15 + 0.08;
          mat3 im = mat3(instanceMatrix);
          vec3 sc2 = vec3(dot(im[0], im[0]), dot(im[1], im[1]), dot(im[2], im[2]));
          vec3 lw = (transpose(im) * vec3(w * 0.3, 0.0, w * 0.14)) / sc2;
          transformed += lw * position.y * position.y;
        }`,
      );
  };
  const COUNT = Math.round(110000 * quality.grassDensity);
  const mesh = new THREE.InstancedMesh(geo, mat, COUNT);
  const d = new THREE.Object3D();
  // meadow greens with a few dry blades (less yellow than before, to sit with the photo ground)
  const palette = [0x7fa64a, 0x6f9a42, 0x5e8a3a, 0x8fa652, 0x9aa24e, 0x6b9a44].map((h) => new THREE.Color(h));
  const cc = new THREE.Color();
  // grass where the player spends time: around the village and the camp
  const areas = [[VILLAGE, 70], [CAMP, 34]];
  let n = 0;
  for (let guard = 0; n < COUNT && guard < COUNT * 8; guard++) {
    const [a, rad] = areas[r(0, 1) < 0.78 ? 0 : 1];
    const ang = r(0, Math.PI * 2);
    const dist = Math.sqrt(r(0, 1)) * rad;
    const x = a.x + Math.cos(ang) * dist;
    const z = a.z + Math.sin(ang) * dist;
    if (groundKind(x, z) !== 'grass' || Math.abs(z - riverZ(x)) < 8) continue;
    const clump = fbm(x / 6 + 9, z / 6 + 9, 4096, 2, 4);
    if (r(0, 1) > 0.35 + clump) continue;
    d.position.set(x, heightAt(x, z) - 0.02, z);
    d.rotation.set(r(-0.25, 0.25), r(0, Math.PI * 2), r(-0.25, 0.25));
    const w = r(0.035, 0.06);
    d.scale.set(w, r(0.22, 0.42) + clump * 0.35, w);
    d.updateMatrix();
    mesh.setMatrixAt(n, d.matrix);
    cc.copy(palette[(r(0, 1) * palette.length) | 0]).multiplyScalar(r(0.8, 1.1));
    mesh.setColorAt(n, cc);
    n++;
  }
  mesh.count = n;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return mesh;
}
