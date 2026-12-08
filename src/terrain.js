// The valley: a deterministic height function, the rendered ground and a matching heightfield collider.
import * as THREE from 'three';
import { fbm, grassTexture } from './textures.js';

export const BASE = 4; // height of the village and camp plateaus
export const WATER = BASE - 1.6;
export const SIZE = { x: 400, z: 260, cell: 2 };
const NX = SIZE.x / SIZE.cell; // subdivisions along x
const NZ = SIZE.z / SIZE.cell; // subdivisions along z

export const VILLAGE = { x: 0, z: 60, r: 45, blend: 15 };
export const CAMP = { x: 0, z: 115, r: 20, blend: 12 };
export const FORT = { x: 0, z: -62, r: 22, blend: 10 };
export const SQUARE = { x: 0, z: 58, r: 11 };
export const FIELDS = { x0: 52, x1: 96, z0: 48, z1: 98 };

/** Center line of the dirt road from the camp, through the village and over the bridge, to the fortress gate. */
export const roadX = (z) => 2.2 * Math.sin(z / 23) * (Math.abs(z) > 12 ? 1 : Math.abs(z) / 12);

/** What the ground is at (x, z): 'road', 'square', 'field', or 'grass'. */
export function groundKind(x, z) {
  if (Math.hypot(x - SQUARE.x, z - SQUARE.z) < SQUARE.r) return 'square';
  if (z > FORT.z + 18 && z < CAMP.z + 4 && Math.abs(x - roadX(z)) < 2.3) return 'road';
  if (x > FIELDS.x0 && x < FIELDS.x1 && z > FIELDS.z0 && z < FIELDS.z1) return 'field';
  return 'grass';
}

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const smooth = (a, b, v) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const lerp = (a, b, t) => a + (b - a) * t;

/** Center line of the river at a given x. */
export const riverZ = (x) => 6 * Math.sin(x / 40);

/** Ground height in meters at world (x, z). Pure and deterministic. */
export function heightAt(x, z) {
  // gentle rolling ground, about ±1.5 m
  let h = BASE + (fbm(x / 45 + 50, z / 45 + 50, 4096, 4, 7) - 0.5) * 3;

  // north ridge and east/west forest slopes, roughened so they read as hills
  const rough = fbm(x / 18 + 9, z / 18 + 3, 4096, 4, 11);
  h += smooth(-100, -130, z) * (35 + rough * 6);
  h += smooth(160, 200, Math.abs(x)) * (12 + rough * 4);

  // flat plateaus for the village and the camp, both at BASE
  const dv = Math.hypot(x - VILLAGE.x, z - VILLAGE.z);
  const dc = Math.hypot(x - CAMP.x, z - CAMP.z);
  const df = Math.hypot(x - FORT.x, z - FORT.z);
  const flat = Math.max(
    1 - smooth(VILLAGE.r, VILLAGE.r + VILLAGE.blend, dv),
    1 - smooth(CAMP.r, CAMP.r + CAMP.blend, dc),
    1 - smooth(FORT.r, FORT.r + FORT.blend, df),
  );
  h = lerp(h, BASE, flat);

  // river channel: 2.5 m deep, 14 m wide, flat bed about 8 m wide
  const d = Math.abs(z - riverZ(x));
  const cut = 1 - smooth(4, 9, d);
  const bed = BASE - 2.6 + (rough - 0.5) * 0.3;
  h = lerp(h, Math.min(h, bed), cut);
  return h;
}

/** Heights sampled on the 2 m grid. Index = ix * (NZ + 1) + iz (column-major: rows run along z). */
function sampleHeights() {
  const heights = new Float32Array((NX + 1) * (NZ + 1));
  for (let ix = 0; ix <= NX; ix++) {
    const x = -SIZE.x / 2 + ix * SIZE.cell;
    for (let iz = 0; iz <= NZ; iz++) {
      const z = -SIZE.z / 2 + iz * SIZE.cell;
      heights[ix * (NZ + 1) + iz] = heightAt(x, z);
    }
  }
  return heights;
}

/** Fixed heightfield collider centered on the origin. Works without a DOM (used by tests). */
export function createTerrainCollider(physics, heights = sampleHeights()) {
  const { RAPIER, world } = physics;
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const desc = RAPIER.ColliderDesc.heightfield(NZ, NX, heights, { x: SIZE.x, y: 1, z: SIZE.z }).setFriction(0.9);
  return world.createCollider(desc, body);
}

function buildGeometry(heights) {
  const n = (NX + 1) * (NZ + 1);
  const pos = new Float32Array(n * 3);
  const uv = new Float32Array(n * 2);
  let k = 0;
  for (let iz = 0; iz <= NZ; iz++) {
    for (let ix = 0; ix <= NX; ix++, k++) {
      pos[k * 3] = -SIZE.x / 2 + ix * SIZE.cell;
      pos[k * 3 + 1] = heights[ix * (NZ + 1) + iz];
      pos[k * 3 + 2] = -SIZE.z / 2 + iz * SIZE.cell;
      uv[k * 2] = pos[k * 3] / 7;
      uv[k * 2 + 1] = pos[k * 3 + 2] / 7;
    }
  }
  const index = [];
  for (let iz = 0; iz < NZ; iz++) {
    for (let ix = 0; ix < NX; ix++) {
      const a = iz * (NX + 1) + ix;
      const b = a + 1;
      const c = a + NX + 1;
      const d = c + 1;
      index.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(index);
  g.computeVertexNormals();

  // tint: rock on steep ground, damp dirt near the river, grass elsewhere
  const nrm = g.getAttribute('normal');
  const col = new Float32Array(n * 3);
  const grass = new THREE.Color(1, 1, 1);
  const rock = new THREE.Color(0x8e8b85).multiplyScalar(1.6);
  const mud = new THREE.Color(0x7a6448).multiplyScalar(1.5);
  const dirt = new THREE.Color(0x9a7f5c).multiplyScalar(1.55);
  const cobble = new THREE.Color(0x9b958a).multiplyScalar(1.5);
  const soil = new THREE.Color(0x6e5236).multiplyScalar(1.5);
  const crop = new THREE.Color(0xd8c070).multiplyScalar(1.2);
  const c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const steep = smooth(0.85, 0.65, nrm.getY(i));
    const wet = smooth(BASE - 0.6, BASE - 1.6, pos[i * 3 + 1]);
    const px = pos[i * 3], pz = pos[i * 3 + 2];
    const patch = 0.78 + 0.4 * fbm(px / 24 + 3, pz / 24 + 5, 4096, 3, 21);
    c.copy(grass).multiplyScalar(patch);
    const kind = groundKind(px, pz);
    if (kind === 'road') c.lerp(dirt, 0.85);
    else if (kind === 'square') c.lerp(cobble, 0.9);
    else if (kind === 'field') c.lerp(Math.floor(pz / 4) % 2 ? soil : crop, 0.8);
    else if (Math.hypot(px - FORT.x, pz - FORT.z) < FORT.r - 2) c.lerp(dirt, 0.6);
    c.lerp(mud, wet).lerp(rock, steep);
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

export function createTerrain(scene, physics) {
  const heights = sampleHeights();
  const collider = createTerrainCollider(physics, heights);

  const map = grassTexture();
  map.repeat.set(1, 1);
  const mat = new THREE.MeshStandardMaterial({ map, vertexColors: true, roughness: 0.95, metalness: 0 });
  const mesh = new THREE.Mesh(buildGeometry(heights), mat);
  mesh.receiveShadow = true;
  mesh.name = 'terrain';
  scene.add(mesh);

  // river surface: two scrolling ripple normal maps so the water moves and catches the sky
  const ripples = rippleNormalMap();
  const ripples2 = ripples.clone();
  ripples.repeat.set(40, 4);
  ripples2.repeat.set(23, 2.6);
  const waterMat = new THREE.MeshStandardMaterial({
    color: 0x2f5560, roughness: 0.08, metalness: 0.0, transparent: true, opacity: 0.86,
    normalMap: ripples, normalScale: new THREE.Vector2(0.35, 0.35),
  });
  const water = new THREE.Mesh(new THREE.PlaneGeometry(SIZE.x, 40, 1, 1).rotateX(-Math.PI / 2), waterMat);
  water.position.set(0, WATER, 0);
  water.receiveShadow = true;
  water.name = 'water';
  scene.add(water);

  // invisible walls at the map edge, behind the hills and forest
  const { RAPIER, world } = physics;
  const edge = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const hx = SIZE.x / 2;
  const hz = SIZE.z / 2;
  for (const [x, z, sx, sz] of [[0, -hz, hx, 1], [0, hz, hx, 1], [-hx, 0, 1, hz], [hx, 0, 1, hz]]) {
    world.createCollider(RAPIER.ColliderDesc.cuboid(sx, 60, sz).setTranslation(x, 30, z), edge);
  }

  let t = 0;
  const update = (dt) => {
    t += dt;
    ripples.offset.set(t * 0.012, t * 0.05);
    ripples2.offset.set(-t * 0.02, t * 0.03);
  };
  return { mesh, water, collider, heightAt, update };
}

/** A tiling normal map of small ripples, drawn from summed sine waves. */
function rippleNormalMap(S = 256) {
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(S, S);
  const h = (x, y) => {
    const u = (x / S) * Math.PI * 2;
    const v = (y / S) * Math.PI * 2;
    return Math.sin(u * 3 + v * 2) * 0.5 + Math.sin(u * 7 - v * 5 + 1.3) * 0.3 + Math.sin(u * 11 + v * 13 + 2.1) * 0.2 +
      Math.sin(v * 9 - u * 4 + 0.5) * 0.25;
  };
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const dx = h(x + 1, y) - h(x - 1, y);
      const dy = h(x, y + 1) - h(x, y - 1);
      const k = (y * S + x) * 4;
      const nx = -dx * 2.5;
      const ny = -dy * 2.5;
      const l = Math.hypot(nx, ny, 1);
      img.data[k] = ((nx / l) * 0.5 + 0.5) * 255;
      img.data[k + 1] = ((ny / l) * 0.5 + 0.5) * 255;
      img.data[k + 2] = ((1 / l) * 0.5 + 0.5) * 255;
      img.data[k + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}
