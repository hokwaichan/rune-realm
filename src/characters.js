// People and monsters: segmented bodies with procedural animation, a kinematic capsule each,
// health and knockback, and a Rapier ragdoll when they die.
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { WATER } from './terrain.js';
import { applySurface } from './surfaces.js';
import { fbm, triplanar } from './textures.js';
import { PEOPLE, GEAR_BONE, makePerson, clipFor, poseSegmentsFromBones, BoneFollower, findBone, disposePerson } from './humans.js';

const rand = (a, b) => a + Math.random() * (b - a);
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const GRAVITY = 9.81;

// collision groups (buildings use bit 0-2)
const G_RAG = 0x0008;
const G_CHAR = 0x0010;
const groups = (member, filter) => (member << 16) | filter;
export const CHAR_GROUPS = groups(G_CHAR, 0xffff);
const RAG_GROUPS = groups(G_RAG, 0xffff & ~G_RAG & ~G_CHAR);
const MOVE_FILTER = groups(G_CHAR, 0xffff & ~G_RAG); // characters walk through corpses

export const KINDS = {
  villager: { hp: 30, speed: 1.6, run: 5.2, scale: 1, team: 'village' },
  raider: { hp: 70, speed: 3.3, scale: 1.05, team: 'raider', melee: { dmg: 12, range: 1.7, every: 1.3 }, weight: 1.5 },
  archer: { hp: 40, speed: 3.5, scale: 1, team: 'raider', ranged: { dmg: 10, every: 2.6, speed: 30, range: 55 } },
  goblin: { hp: 30, speed: 5.6, scale: 0.72, team: 'raider', melee: { dmg: 6, range: 1.3, every: 0.8 }, flee: 0.4 },
  hexer: { hp: 50, speed: 2.9, scale: 1, team: 'raider', frost: { dmg: 8, every: 3, speed: 18, range: 34 },
    shield: { every: 6, range: 12, amount: 40, time: 8 } },
  golem: { hp: 320, speed: 2.2, scale: 1.75, team: 'raider', melee: { dmg: 25, range: 2.8, every: 2.0, slam: 2.8 },
    resist: { fire: 0.3, lightning: 0.3, spikes: 2, push: 0.35 }, weight: 5 },
  bat: { hp: 15, speed: 7.5, scale: 1, team: 'raider', fly: true, melee: { dmg: 5, range: 1.3, every: 1.0 } },
};

// ---------------------------------------------------------------- body plan

// Pivots in the parent's frame; limbs hang along -y; the body faces +z, so its left is +x.
const SEGS = {
  pelvis: { parent: null, at: [0, 0.95, 0], size: [0.32, 0.2, 0.2], center: [0, 0, 0] },
  torso: { parent: 'pelvis', at: [0, 0.08, 0], size: [0.38, 0.5, 0.22], center: [0, 0.25, 0] },
  head: { parent: 'torso', at: [0, 0.5, 0], size: [0.24, 0.27, 0.24], center: [0, 0.14, 0] },
  uArmL: { parent: 'torso', at: [0.25, 0.44, 0], size: [0.1, 0.3, 0.1], center: [0, -0.15, 0] },
  lArmL: { parent: 'uArmL', at: [0, -0.3, 0], size: [0.09, 0.32, 0.09], center: [0, -0.16, 0] },
  uArmR: { parent: 'torso', at: [-0.25, 0.44, 0], size: [0.1, 0.3, 0.1], center: [0, -0.15, 0] },
  lArmR: { parent: 'uArmR', at: [0, -0.3, 0], size: [0.09, 0.32, 0.09], center: [0, -0.16, 0] },
  uLegL: { parent: 'pelvis', at: [0.1, -0.05, 0], size: [0.13, 0.45, 0.13], center: [0, -0.225, 0] },
  lLegL: { parent: 'uLegL', at: [0, -0.45, 0], size: [0.11, 0.45, 0.13], center: [0, -0.225, 0] },
  uLegR: { parent: 'pelvis', at: [-0.1, -0.05, 0], size: [0.13, 0.45, 0.13], center: [0, -0.225, 0] },
  lLegR: { parent: 'uLegR', at: [0, -0.45, 0], size: [0.11, 0.45, 0.13], center: [0, -0.225, 0] },
};
export const SEG_NAMES = Object.keys(SEGS);

const matCache = new Map();
function mat(color, o = {}) {
  const key = `${color}|${JSON.stringify(o)}`;
  if (!matCache.has(key)) matCache.set(key, new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...o }));
  return matCache.get(key);
}
const geoCache = new Map();
function geo(key, make) {
  if (!geoCache.has(key)) geoCache.set(key, make());
  return geoCache.get(key);
}

function mesh(g, m, x = 0, y = 0, z = 0) {
  const o = new THREE.Mesh(g, m);
  o.position.set(x, y, z);
  o.castShadow = true;
  return o;
}

/** Mark a gear mesh with where a rigged model carries it (humans.js GEAR_BONE). */
function gear(o, where) {
  o.userData.gear = where;
  return o;
}

// ---------------------------------------------------------------- creature surfaces

// set by upgradeCreatureMaterials once textures are loaded; null keeps today's plain look
const creature = { rock: null, fur: null, wing: null };
const WHITE = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
WHITE.needsUpdate = true;
const surfaceCache = new Map();
const surfaced = (key, make) => surfaceCache.get(key) ?? surfaceCache.set(key, make()).get(key);

/**
 * Photo surfaces for the monsters, used by everyone spawned afterwards: golems of rough stone (the
 * `rock` set), goblin skin with fine bumps, furry bats with veined wings (`textures` paints those).
 */
export function upgradeCreatureMaterials(assets, textures = null) {
  creature.rock = assets?.tex?.('rock') ?? null;
  creature.fur = textures?.furTexture?.() ?? null;
  creature.wing = textures?.wingTexture?.() ?? null;
}

/** A golem's stone: the rock set over a lightened tint (the photo carries its own colour). */
function golemStone(color) {
  if (!creature.rock) return mat(color, { roughness: 0.95, flatShading: true });
  return surfaced(`golem|${color}|${creature.rock.map.uuid}`, () => {
    const m = new THREE.MeshStandardMaterial({ color: new THREE.Color(color).lerp(new THREE.Color(0xffffff), 0.6), roughness: 0.95 });
    applySurface(m, creature.rock, { scale: 1.2, objectSpace: true });
    return m;
  });
}

/** Goblin skin: rougher than people's, with the rock normals at a fine scale for warts and pores. */
function goblinSkin(color) {
  if (!creature.rock?.normalMap) return mat(color, { roughness: 0.7 });
  return surfaced(`goblin|${color}|${creature.rock.normalMap.uuid}`, () => {
    const m = new THREE.MeshStandardMaterial({ color, roughness: 0.6, map: WHITE });
    triplanar(m, { scale: 3, bump: 0.35, objectSpace: true, normalMap: creature.rock.normalMap });
    return m;
  });
}

/** A lumpy stone: an icosahedron pushed in and out by noise (±12%), like the rocks in world.js. */
function stoneGeometry(rad, seed) {
  let g = new THREE.IcosahedronGeometry(rad, 1);
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  g = mergeVertices(g);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = 1 + (fbm(x / rad + seed, z / rad + y / rad, 4096, 3, 5) - 0.5) * 0.24;
    p.setXYZ(i, x * k, y * k, z * k);
  }
  g.computeVertexNormals();
  return g;
}

const SKIN = [0xe8c3a0, 0xd8a77f, 0xb9825a, 0x8d5a3a, 0xf1d2b6];
const TUNIC = [0x7a4b2a, 0x4c6a3a, 0x8a3b32, 0x3f5878, 0x8b7a4a, 0x6b4a6e, 0x5b6b70];
const HAIR = [0x2a1d14, 0x4a3020, 0x7a5530, 0xb08850, 0x1a1a1a, 0x8a8a8a];

/** Colors and gear for one character. */
function outfit(kind, opts) {
  const o = { skin: pick(SKIN), tunic: pick(TUNIC), pants: pick([0x3a3028, 0x4a4036, 0x2e3038]), hair: pick(HAIR), gear: [] };
  if (kind === 'villager') {
    if (opts.trade === 'smithy' || opts.trade === 'bakery') o.gear.push('apron');
    if (Math.random() < 0.4) o.gear.push('hat');
  } else if (kind === 'raider') {
    o.tunic = pick([0x5a2a22, 0x4a3a2a, 0x3a2a24]);
    o.gear.push('helmet', 'axe', 'shield');
  } else if (kind === 'archer') {
    o.tunic = pick([0x3e5232, 0x4a4a2a]);
    o.gear.push('hood', 'bow', 'quiver');
  } else if (kind === 'goblin') {
    o.skin = pick([0x6f8f3a, 0x5d7d30, 0x7a9a48]);
    o.tunic = 0x5a4632;
    o.gear.push('ears', 'dagger');
  } else if (kind === 'hexer') {
    o.tunic = pick([0x3a2450, 0x2a1d40]);
    o.skin = 0xb9a8a0;
    o.gear.push('robe', 'tallhood', 'staff');
  } else if (kind === 'golem') {
    o.skin = 0x77736c;
    o.tunic = 0x6a665f;
    o.pants = 0x5e5a54;
  }
  return o;
}

/** A visual for one segment, in the pivot's frame. */
function dress(name, kind, o) {
  const g = new THREE.Group();
  const s = SEGS[name];
  const golem = kind === 'golem';
  const stony = golem && !!creature.rock; // rough rock stones instead of today's faceted ones
  const skin = golem ? golemStone(o.skin) : kind === 'goblin' ? goblinSkin(o.skin) : mat(o.skin, { roughness: 0.7 });
  const tunic = golem ? skin : mat(o.tunic);
  const pants = golem ? golemStone(o.pants) : mat(o.pants);
  const lump = (key, r, seed) => (stony ? geo(`s${key}`, () => stoneGeometry(r, seed)) : geo(key, () => new THREE.DodecahedronGeometry(r, 0)));
  const limb = (r, len, m, cy) => {
    const gm = golem ? lump(`gl${r}${len}`, r * 1.3, r * 37 + len * 11) : geo(`c${r}${len}`, () => new THREE.CapsuleGeometry(r, Math.max(0.01, len - 2 * r), 4, 8));
    const m1 = mesh(gm, m, 0, cy, 0);
    if (golem) m1.scale.set(1, len / (r * 2.4), 1);
    g.add(m1);
  };
  switch (name) {
    case 'pelvis': {
      g.add(mesh(geo('pelvis', () => new THREE.CylinderGeometry(0.16, 0.17, 0.22, 10)), pants));
      if (o.gear.includes('robe')) {
        const robe = mesh(geo('robe', () => new THREE.CylinderGeometry(0.18, 0.34, 0.9, 12, 1, true)), mat(o.tunic, { side: THREE.DoubleSide }), 0, -0.45, 0);
        g.add(robe);
      }
      break;
    }
    case 'torso': {
      const t = mesh(golem ? lump('gtorso', 0.3, 3) : geo('torso', () => new THREE.CylinderGeometry(0.2, 0.16, 0.52, 12)), tunic, 0, 0.25, 0);
      t.scale.z = golem ? 0.8 : 0.62;
      if (golem) t.scale.y = 1.05;
      g.add(t);
      if (golem) {
        // glowing rune cracks across the chest
        const rune = mesh(geo('grune', () => new THREE.BoxGeometry(0.22, 0.04, 0.02)), mat(0x000000, { emissive: 0xff7a2a, emissiveIntensity: 3 }), 0, 0.28, 0.2);
        rune.rotation.z = 0.5;
        g.add(rune);
      }
      if (o.gear.includes('apron')) g.add(mesh(geo('apron', () => new THREE.BoxGeometry(0.28, 0.5, 0.02)), mat(0xd8d0bc), 0, 0.12, 0.13));
      if (o.gear.includes('quiver')) {
        const q = mesh(geo('quiver', () => new THREE.CylinderGeometry(0.06, 0.06, 0.55, 8)), mat(0x5a3a22), 0.08, 0.3, -0.16);
        q.rotation.z = 0.35;
        g.add(gear(q, 'back'));
      }
      break;
    }
    case 'head': {
      if (golem) {
        g.add(mesh(lump('ghead', 0.15, 7), skin, 0, 0.13, 0));
        const eye = mat(0x000000, { emissive: 0xffa040, emissiveIntensity: 4 });
        for (const x of [-0.05, 0.05]) g.add(mesh(geo('geye', () => new THREE.SphereGeometry(0.025, 6, 4)), eye, x, 0.15, 0.12));
        break;
      }
      g.add(mesh(geo('head', () => new THREE.SphereGeometry(0.12, 14, 10)), skin, 0, 0.14, 0));
      const eyeM = mat(0x1a1410, { roughness: 0.4 });
      for (const x of [-0.042, 0.042]) g.add(mesh(geo('eye', () => new THREE.SphereGeometry(0.016, 6, 4)), eyeM, x, 0.16, 0.105));
      g.add(mesh(geo('nose', () => new THREE.BoxGeometry(0.03, 0.05, 0.04)), skin, 0, 0.13, 0.12));
      if (o.gear.includes('helmet')) {
        g.add(gear(mesh(geo('helm', () => new THREE.SphereGeometry(0.135, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2)), mat(0x6f7378, { metalness: 0.7, roughness: 0.45 }), 0, 0.16, 0), 'head'));
        g.add(gear(mesh(geo('nasal', () => new THREE.BoxGeometry(0.025, 0.09, 0.02)), mat(0x6f7378, { metalness: 0.7, roughness: 0.45 }), 0, 0.15, 0.13), 'head'));
      } else if (o.gear.includes('hood') || o.gear.includes('tallhood')) {
        const tall = o.gear.includes('tallhood');
        const h = mesh(geo(tall ? 'thood' : 'hood', () => new THREE.ConeGeometry(0.16, tall ? 0.5 : 0.32, 10)), mat(o.tunic), 0, tall ? 0.36 : 0.27, -0.02);
        g.add(gear(h, 'head'));
        g.add(gear(mesh(geo('hoodback', () => new THREE.SphereGeometry(0.14, 10, 8, 0, Math.PI * 2, 0, Math.PI / 1.7)), mat(o.tunic), 0, 0.15, -0.02), 'head'));
      } else if (o.gear.includes('hat')) {
        g.add(gear(mesh(geo('brim', () => new THREE.CylinderGeometry(0.2, 0.2, 0.02, 14)), mat(0x8a7a50), 0, 0.23, 0), 'head'));
        g.add(gear(mesh(geo('crown', () => new THREE.CylinderGeometry(0.1, 0.12, 0.12, 12)), mat(0x8a7a50), 0, 0.29, 0), 'head'));
      } else {
        g.add(mesh(geo('hair', () => new THREE.SphereGeometry(0.128, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2.2)), mat(o.hair), 0, 0.15, -0.01));
      }
      if (o.gear.includes('ears')) {
        for (const s2 of [-1, 1]) {
          const e = mesh(geo('ear', () => new THREE.ConeGeometry(0.035, 0.16, 6)), skin, s2 * 0.13, 0.16, 0);
          e.rotation.z = -s2 * 1.2;
          g.add(gear(e, 'head'));
        }
      }
      break;
    }
    case 'uArmL':
    case 'uArmR':
      limb(golem ? 0.09 : 0.055, s.size[1], tunic, -0.15);
      break;
    case 'lArmL':
    case 'lArmR': {
      limb(golem ? 0.08 : 0.048, s.size[1] - 0.05, golem ? skin : tunic, -0.13);
      g.add(mesh(golem ? lump('gfist', 0.11, 13) : geo('hand', () => new THREE.SphereGeometry(0.05, 8, 6)), skin, 0, -0.31, 0));
      const right = name === 'lArmR';
      if (right && o.gear.includes('axe')) {
        const h = mesh(geo('axeh', () => new THREE.CylinderGeometry(0.02, 0.02, 0.75, 6)), mat(0x5a3a22), 0, -0.31, 0.22);
        h.rotation.x = Math.PI / 2;
        g.add(gear(h, 'hand'));
        g.add(gear(mesh(geo('axeb', () => new THREE.BoxGeometry(0.02, 0.2, 0.16)), mat(0x9a9ea4, { metalness: 0.8, roughness: 0.35 }), 0, -0.22, 0.52), 'hand'));
      }
      if (right && o.gear.includes('dagger')) g.add(gear(mesh(geo('dagger', () => new THREE.BoxGeometry(0.02, 0.03, 0.28)), mat(0x9a9ea4, { metalness: 0.8, roughness: 0.35 }), 0, -0.32, 0.14), 'hand'));
      if (right && o.gear.includes('staff')) {
        g.add(gear(mesh(geo('staff', () => new THREE.CylinderGeometry(0.022, 0.025, 1.7, 6)), mat(0x3a2a1c), 0, -0.2, 0.05), 'hand'));
        g.add(gear(mesh(geo('orb', () => new THREE.SphereGeometry(0.07, 10, 8)), mat(0x000000, { emissive: 0x8fd8ff, emissiveIntensity: 4 }), 0, 0.68, 0.05), 'hand'));
      }
      if (!right && o.gear.includes('shield')) {
        const sh = mesh(geo('shield', () => new THREE.CylinderGeometry(0.28, 0.28, 0.04, 14)), mat(0x6a4a2a), 0.09, -0.18, 0);
        sh.rotation.z = Math.PI / 2;
        g.add(gear(sh, 'offhand'));
        const boss = mesh(geo('boss', () => new THREE.SphereGeometry(0.06, 8, 6)), mat(0x8a8e94, { metalness: 0.8, roughness: 0.4 }), 0.12, -0.18, 0);
        g.add(gear(boss, 'offhand'));
      }
      if (!right && o.gear.includes('bow')) {
        const bow = mesh(geo('bow', () => new THREE.TorusGeometry(0.45, 0.014, 4, 18, Math.PI)), mat(0x6a4a2a), 0.02, -0.31, 0.05);
        bow.rotation.set(0, Math.PI / 2, Math.PI / 2);
        g.add(gear(bow, 'offhand'));
      }
      break;
    }
    case 'uLegL':
    case 'uLegR':
      limb(golem ? 0.11 : 0.065, s.size[1], pants, -0.225);
      break;
    case 'lLegL':
    case 'lLegR':
      limb(golem ? 0.1 : 0.055, s.size[1] - 0.05, pants, -0.2);
      g.add(mesh(geo(golem ? 'gfoot' : 'foot', () => new THREE.BoxGeometry(golem ? 0.2 : 0.1, 0.07, golem ? 0.28 : 0.22)), golem ? golemStone(o.skin) : mat(0x3a2a1e), 0, -0.42, 0.04));
      break;
  }
  return g;
}

/** Build a humanoid: root Group at the feet with a pivot Group per segment, each holding its visual. */
export function buildHumanoid(kind, opts = {}) {
  const o = outfit(kind, opts);
  const root = new THREE.Group();
  const seg = {};
  for (const name of SEG_NAMES) {
    const s = SEGS[name];
    const pivot = new THREE.Group();
    pivot.position.fromArray(s.at);
    const visual = dress(name, kind, o);
    pivot.add(visual);
    (s.parent ? seg[s.parent].pivot : root).add(pivot);
    seg[name] = { pivot, visual };
  }
  return { root, seg };
}

/** A shadow bat: a body and two wings. */
export function buildBat() {
  const root = new THREE.Group();
  const furry = creature.fur ? surfaced(`bat|${creature.fur.uuid}`, () => new THREE.MeshStandardMaterial({ map: creature.fur, roughness: 0.9 })) : null;
  const body = mesh(geo('batb', () => new THREE.SphereGeometry(0.16, 10, 8)), furry ?? mat(0x2a1d30, { roughness: 0.7 }));
  body.scale.set(1, 0.9, 1.3);
  root.add(body);
  const eyes = mat(0x000000, { emissive: 0xff3050, emissiveIntensity: 4 });
  for (const x of [-0.05, 0.05]) root.add(mesh(geo('bate', () => new THREE.SphereGeometry(0.022, 6, 4)), eyes, x, 0.05, 0.18));
  const wingGeo = geo('wing', () => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.12, 0.75, 0.05, 0.0, 0.55, 0, -0.22, 0, 0, -0.12, 0.3, 0, -0.18], 3));
    g.setIndex([0, 1, 2, 0, 2, 3, 0, 1, 4]);
    // texture coordinates from the wing's outline (x along the span, z across it)
    const p = g.getAttribute('position');
    const uv = [];
    for (let i = 0; i < p.count; i++) uv.push(p.getX(i) / 0.75, (p.getZ(i) + 0.22) / 0.34);
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.computeVertexNormals();
    return g;
  });
  const wm = creature.wing
    ? surfaced(`wing|${creature.wing.uuid}`, () => new THREE.MeshStandardMaterial({ color: 0x2a1f1c, map: creature.wing, roughness: 0.55, side: THREE.DoubleSide }))
    : mat(0x1e1424, { side: THREE.DoubleSide, roughness: 0.6 });
  const wings = [];
  for (const s of [-1, 1]) {
    const w = mesh(wingGeo, wm);
    w.scale.x = s;
    root.add(w);
    wings.push(w);
  }
  return { root, wings, body };
}

// ---------------------------------------------------------------- ragdolls

const _m = new THREE.Matrix4();
const _m2 = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _v = new THREE.Vector3();
const _one = new THREE.Vector3(1, 1, 1);

/**
 * Turn a posed humanoid into jointed rigid bodies. Each segment visual moves to the scene and follows
 * its body; joints sit at each child pivot.
 */
export class Ragdoll {
  constructor(physics, scene, parts, velocity, time = 0) {
    this.physics = physics;
    this.scene = scene;
    this.time = time;
    this.age = 0;
    this.fade = -1;
    this.parts = [];
    this.joints = [];
    this.followers = []; // e.g. a rigged model's bones following the parts (humans.js BoneFollower)
    const { RAPIER, world } = physics;
    const byName = {};
    for (const p of parts) {
      p.visual.updateWorldMatrix(true, false);
      const M = p.visual.matrixWorld.clone();
      M.decompose(_p, _q, _s);
      const center = new THREE.Vector3().fromArray(p.center).applyMatrix4(M);
      const body = world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic().setTranslation(center.x, center.y, center.z).setRotation(_q)
          .setLinearDamping(0.1).setAngularDamping(0.8).setCcdEnabled(p.ccd ?? false),
      );
      const [hx, hy, hz] = p.size.map((v, i) => Math.max(0.03, (v * [_s.x, _s.y, _s.z][i]) / 2));
      const desc = p.ball ? RAPIER.ColliderDesc.ball(Math.max(hx, hy, hz)) : RAPIER.ColliderDesc.cuboid(hx, hy, hz);
      world.createCollider(desc.setDensity(p.density ?? 900).setFriction(0.9).setRestitution(0.05).setCollisionGroups(RAG_GROUPS), body);
      body.setLinvel({ x: velocity.x + rand(-0.4, 0.4), y: velocity.y + rand(-0.2, 0.4), z: velocity.z + rand(-0.4, 0.4) }, true);
      body.setAngvel({ x: rand(-2, 2), y: rand(-2, 2), z: rand(-2, 2) }, true);
      const P0 = new THREE.Matrix4().compose(center, _q.clone(), _one);
      const K = P0.clone().invert().multiply(M);
      p.visual.removeFromParent();
      p.visual.matrixAutoUpdate = false;
      p.visual.matrix.copy(M);
      scene.add(p.visual);
      const part = { name: p.name, body, visual: p.visual, K, P0 };
      this.parts.push(part);
      byName[p.name] = part;
    }
    // joints at each child's pivot, expressed in both bodies' frames
    for (const p of parts) {
      if (!p.parent || !byName[p.parent]) continue;
      const a = byName[p.parent];
      const b = byName[p.name];
      const anchor = p.anchor; // world
      const la = anchor.clone().applyMatrix4(a.P0.clone().invert());
      const lb = anchor.clone().applyMatrix4(b.P0.clone().invert());
      const j = world.createImpulseJoint(RAPIER.JointData.spherical({ x: la.x, y: la.y, z: la.z }, { x: lb.x, y: lb.y, z: lb.z }), a.body, b.body, true);
      this.joints.push(j);
    }
  }

  /** Where the ragdoll is (its first part). */
  get position() {
    if (this.bodiesGone) return _v.setFromMatrixPosition(this.parts[0].visual.matrix);
    const t = this.parts[0].body.translation();
    return _v.set(t.x, t.y, t.z);
  }

  /** Shove every part (explosions hit corpses too). */
  push(v) {
    if (this.bodiesGone) return;
    for (const p of this.parts) {
      const l = p.body.linvel();
      p.body.setLinvel({ x: l.x + v.x, y: l.y + v.y, z: l.z + v.z }, true);
    }
  }

  update(dt) {
    this.age += dt;
    for (const p of this.parts) {
      if (this.fade >= 0) {
        // bodies are gone: just sink the visuals
        p.visual.matrix.decompose(_p, _q, _s);
        _p.y -= dt * 0.6;
        p.visual.matrix.compose(_p, _q, _s);
        continue;
      }
      const t = p.body.translation();
      const r = p.body.rotation();
      _m.compose(_p.set(t.x, t.y, t.z), _q.set(r.x, r.y, r.z, r.w), _one);
      p.visual.matrix.multiplyMatrices(_m, p.K);
    }
    for (const f of this.followers) f.update();
    if (this.fade >= 0) this.fade += dt;
  }

  /** Stop simulating and sink into the ground. */
  startFade() {
    if (this.fade >= 0) return;
    this.fade = 0;
    this.removeBodies();
  }

  removeBodies() {
    if (this.bodiesGone) return;
    this.bodiesGone = true;
    const { world } = this.physics;
    for (const j of this.joints) world.removeImpulseJoint(j, true);
    for (const p of this.parts) world.removeRigidBody(p.body);
  }

  dispose() {
    this.removeBodies();
    for (const p of this.parts) this.scene.remove(p.visual);
    for (const f of this.followers) f.dispose?.();
  }
}

// ---------------------------------------------------------------- characters

const BUBBLE_MAT = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.5, 1.4, 2.2), transparent: true, opacity: 0.22,
  blending: THREE.AdditiveBlending, depthWrite: false });

let nextId = 1;

export class Character {
  constructor(cast, kind, pos, opts = {}) {
    const def = KINDS[kind];
    this.id = nextId++;
    this.cast = cast;
    this.kind = kind;
    this.def = def;
    this.team = def.team;
    this.scale = def.scale * (opts.scale ?? rand(0.94, 1.06));
    this.maxHp = def.hp;
    this.hp = def.hp;
    this.alive = true;
    this.opts = opts;
    this.pos = pos.clone(); // feet
    this.prev = pos.clone();
    this.vel = new THREE.Vector3();
    this.desired = new THREE.Vector3(); // horizontal velocity the brain wants
    this.heading = opts.heading ?? rand(0, Math.PI * 2);
    this.face = null; // heading to turn toward when standing still
    this.grounded = true;
    this.stagger = 0;
    this.shield = 0;
    this.shieldTime = 0;
    this.burning = 0;
    this.hurtFlash = 0;
    this.attackT = -1; // 0..1 while swinging/casting
    this.action = 'idle';
    this.phase = rand(0, 10);
    this.brain = {};
    this.climbing = null; // set by archers: kinematic climb with no controller
    this.aimPoint = new THREE.Vector3();
    this.inWater = false;

    const { RAPIER, world } = cast.physics;
    if (def.fly) {
      const bat = buildBat();
      this.root = bat.root;
      this.wings = bat.wings;
      this.half = 0.2;
      this.radius = 0.25;
    } else {
      const h = buildHumanoid(kind, opts);
      this.root = h.root;
      this.seg = h.seg;
      this.root.scale.setScalar(this.scale);
      this.half = 0.5 * this.scale;
      this.radius = 0.28 * this.scale;
    }
    this.root.position.copy(pos);
    // a rigged model, when one is loaded for this kind: it is what you see; the segments hide behind it
    const names = !def.fly && cast.assets ? PEOPLE[kind] : null;
    const model = names ? cast.assets.person(pick(names)) : null;
    const person = model ? makePerson(model, kind, 1, (n) => cast.assets.clip(n)) : null;
    // without idle and walk it would stand or glide in its T-pose: keep today's body instead
    if (person?.has('idle') && person.has('walk')) this.wear(person);
    cast.scene.add(this.root);

    const cy = this.def.fly ? 0 : this.half + this.radius;
    this.centerY = cy;
    this.body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(pos.x, pos.y + cy, pos.z));
    const cd = def.fly ? RAPIER.ColliderDesc.ball(this.radius) : RAPIER.ColliderDesc.capsule(this.half, this.radius);
    this.collider = world.createCollider(cd.setCollisionGroups(CHAR_GROUPS), this.body);
    this.collider.userData = { character: this };
    if (!def.fly) {
      const cc = world.createCharacterController(0.03);
      cc.enableAutostep(0.45 * this.scale, 0.15, false);
      cc.setMaxSlopeClimbAngle((58 * Math.PI) / 180);
      cc.enableSnapToGround(0.4);
      cc.setApplyImpulsesToDynamicBodies(true);
      cc.setCharacterMass(70 * (def.weight ?? 1));
      this.controller = cc;
    }
    this.updateAim();
  }

  /**
   * Put on a rigged model: the hidden rig is lined up with the model's bind pose so each piece of gear
   * moves to its bone where it was held; clothing (apron, robe) stays on the hidden rig.
   */
  wear(person) {
    this.root.rotation.y = this.heading;
    this.root.add(person.root);
    const saved = Object.values(this.seg).map(({ pivot }) => [pivot, pivot.position.clone(), pivot.quaternion.clone(), pivot.scale.clone()]);
    poseSegmentsFromBones(this.seg, person.bones);
    for (const { visual } of Object.values(this.seg)) {
      const held = [];
      visual.traverse((o) => o.userData.gear && held.push(o));
      for (const o of held) {
        const bone = findBone(person.root, GEAR_BONE[o.userData.gear]);
        if (bone) bone.attach(o);
      }
      visual.visible = false;
    }
    for (const [pivot, p, q, s] of saved) {
      pivot.position.copy(p);
      pivot.quaternion.copy(q);
      pivot.scale.copy(s);
    }
    this.person = person;
  }

  get maxSpeed() {
    return this.def.speed;
  }

  updateAim() {
    this.aimPoint.set(this.pos.x, this.pos.y + (this.def.fly ? 0 : 1.25 * this.scale), this.pos.z);
  }

  /** Fraction of incoming damage after resistances. */
  resist(type) {
    return this.def.resist?.[type] ?? 1;
  }

  /**
   * Take a hit. `push` (m/s) shoves the body; `type` is fire, lightning, spikes, push, melee or arrow.
   * Returns true on the killing blow.
   */
  damage(n, { type = 'melee', push = null, from = null } = {}) {
    if (!this.alive) return false;
    let amount = n * this.resist(type);
    if (this.shield > 0) {
      const absorbed = Math.min(this.shield, amount);
      this.shield -= absorbed;
      amount -= absorbed;
      this.cast.fx?.burst({ pos: this.aimPoint, count: 10, color: ['#9fe0ff', '#d0f4ff'], speed: [1, 3], size: [0.2, 0.4], life: [0.2, 0.4], intensity: 2.4 });
    }
    if (push) this.push(push.clone().multiplyScalar(type === 'push' ? this.resist('push') : 1 / (this.def.weight ?? 1) ** 0.5));
    this.hurtFlash = 0.15;
    this.lastHurtBy = from;
    this.hp -= amount;
    this.cast.onHurt?.(this, amount, type);
    if (this.hp <= 0) {
      this.die();
      return true;
    }
    return false;
  }

  push(v) {
    this.vel.add(v);
    if (v.y > 0.5) this.grounded = false;
    this.stagger = Math.max(this.stagger, Math.min(1.2, v.length() * 0.12));
    if (this.climbing && v.lengthSq() > 9) this.climbing = null; // knocked off the ladder
  }

  ignite(secs = 3) {
    if (this.kind === 'golem') secs *= 0.3;
    this.burning = Math.max(this.burning, secs);
  }

  die() {
    if (!this.alive) return;
    this.alive = false;
    this.cast.kill(this);
  }

  /** One fixed physics step of movement through the character controller. */
  step(dt) {
    if (!this.alive) return;
    this.prev.copy(this.pos);
    if (this.climbing) {
      // archers climb straight up the ladder; no controller
      const c = this.climbing;
      c.t = Math.min(1, c.t + dt / c.time);
      this.pos.lerpVectors(c.from, c.to, c.t);
      this.vel.set(0, 0, 0);
      this.body.setNextKinematicTranslation({ x: this.pos.x, y: this.pos.y + this.centerY, z: this.pos.z });
      if (c.t >= 1) c.done = true;
      return;
    }
    const w = this.inWater ? 0.5 : 1;
    const control = this.stagger > 0 ? 0.15 : 1;
    if (this.def.fly) {
      const k = 1 - Math.exp(-dt * 4 * control);
      this.vel.x += (this.desired.x - this.vel.x) * k;
      this.vel.y += (this.desired.y - this.vel.y) * k;
      this.vel.z += (this.desired.z - this.vel.z) * k;
      this.pos.addScaledVector(this.vel, dt);
      this.body.setNextKinematicTranslation(this.pos);
      return;
    }
    // ease toward the desired horizontal velocity; knockback decays on its own
    const rate = (this.grounded ? 22 : 3) * control;
    const tx = this.desired.x * w - this.vel.x;
    const tz = this.desired.z * w - this.vel.z;
    const dl = Math.hypot(tx, tz);
    if (dl > 1e-6) {
      const s = Math.min(dl, rate * dt);
      this.vel.x += (tx / dl) * s;
      this.vel.z += (tz / dl) * s;
    }
    if (!this.grounded) this.vel.y -= GRAVITY * dt;
    const desired = { x: this.vel.x * dt, y: this.vel.y * dt, z: this.vel.z * dt };
    if (this.grounded && this.vel.y <= 0) desired.y = -0.06;
    this.controller.computeColliderMovement(this.collider, desired, undefined, MOVE_FILTER);
    const m = this.controller.computedMovement();
    const wasAir = !this.grounded;
    this.grounded = this.controller.computedGrounded();
    if (this.grounded && this.vel.y <= 0) {
      if (wasAir && this.vel.y < -11) this.damage((-this.vel.y - 11) * 6, { type: 'fall' });
      this.vel.y = 0;
    }
    if (dt > 0) {
      if (Math.abs(m.x) < Math.abs(desired.x) * 0.5) this.vel.x = m.x / dt;
      if (Math.abs(m.z) < Math.abs(desired.z) * 0.5) this.vel.z = m.z / dt;
    }
    this.moved = Math.hypot(m.x, m.z);
    this.pos.set(this.pos.x + m.x, this.pos.y + m.y, this.pos.z + m.z);
    if (this.pos.y < -30) this.die();
    this.body.setNextKinematicTranslation({ x: this.pos.x, y: this.pos.y + this.centerY, z: this.pos.z });
  }

  /** Timers, status effects, facing and the pose for this frame. */
  update(dt, alpha = 1) {
    this.stagger = Math.max(0, this.stagger - dt);
    this.hurtFlash = Math.max(0, this.hurtFlash - dt);
    this.inWater = this.pos.y < WATER - 0.25 && !this.def.fly;
    if (this.shieldTime > 0) {
      this.shieldTime -= dt;
      if (this.shieldTime <= 0) this.shield = 0;
    }
    // a hexer's ward: a faint bubble while it lasts
    if (this.shield > 0 && !this.bubble) {
      this.bubble = new THREE.Mesh(geo('bubble', () => new THREE.SphereGeometry(1, 20, 14)), BUBBLE_MAT);
      this.bubble.scale.set(0.6, 1.05, 0.6);
      this.bubble.position.y = 0.95;
      this.root.add(this.bubble);
    } else if (this.shield <= 0 && this.bubble) {
      this.root.remove(this.bubble);
      this.bubble = null;
    }
    if (this.burning > 0) {
      this.burning -= dt;
      if (this.inWater) this.burning = 0;
      this.damage(5 * dt, { type: 'fire' });
    }
    // turn toward where we're going (or `face` when standing)
    const sp = Math.hypot(this.desired.x, this.desired.z);
    let target = this.heading;
    if (sp > 0.3 && this.stagger <= 0) target = Math.atan2(this.desired.x, this.desired.z);
    else if (this.face != null) target = this.face;
    let d = target - this.heading;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    this.heading += d * Math.min(1, dt * (this.def.fly ? 6 : 9));
    this.root.position.lerpVectors(this.prev, this.pos, alpha);
    this.root.rotation.y = this.heading;
    this.updateAim();
    if (this.def.fly) this.animateBat(dt);
    else this.animate(dt);
    if (this.person) {
      const name = this.person.play(clipFor(this, this.person.has));
      const v = Math.hypot(this.vel.x, this.vel.z);
      this.person.setRate(name === 'walk' ? THREE.MathUtils.clamp(v / 1.4, 0.6, 1.6) : name === 'run' ? THREE.MathUtils.clamp(v / 4.5, 0.7, 1.4) : 1);
      this.person.mixer.update(dt);
    }
  }

  animateBat(dt) {
    this.phase += dt * 16;
    const f = Math.sin(this.phase) * 0.9;
    this.wings[0].rotation.z = -f;
    this.wings[1].rotation.z = f;
    this.root.rotation.x = -this.vel.y * 0.05;
  }

  animate(dt) {
    const s = this.seg;
    const speed = Math.hypot(this.vel.x, this.vel.z);
    const run = Math.min(1.4, speed / 3.2);
    this.phase += dt * (2.2 + speed * 1.9);
    const sw = Math.sin(this.phase);
    const legAmp = 0.15 + 0.55 * Math.min(1, run);
    // legs: thighs swing, knees bend on the back swing
    s.uLegL.pivot.rotation.x = -sw * legAmp * Math.min(1, run * 2);
    s.uLegR.pivot.rotation.x = sw * legAmp * Math.min(1, run * 2);
    s.lLegL.pivot.rotation.x = Math.max(0, Math.sin(this.phase - 1.2)) * legAmp * 1.6 * Math.min(1, run * 2);
    s.lLegR.pivot.rotation.x = Math.max(0, -Math.sin(this.phase - 1.2)) * legAmp * 1.6 * Math.min(1, run * 2);
    s.pelvis.pivot.position.y = 0.95 + Math.abs(Math.cos(this.phase)) * 0.04 * Math.min(1, run) - (this.grounded ? 0 : 0.05);
    s.torso.pivot.rotation.x = 0.08 * run + (this.stagger > 0 ? -0.35 : 0);
    s.head.pivot.rotation.x = -0.05 * run;
    // arms swing opposite to the legs, unless busy
    let aL = sw * 0.6 * Math.min(1, run);
    let aR = -sw * 0.6 * Math.min(1, run);
    let eL = 0.25 + 0.4 * run;
    let eR = 0.25 + 0.4 * run;
    let zL = 0.08;
    let zR = -0.08;
    const t = this.attackT;
    switch (this.action) {
      case 'flee':
        aL = -sw * 0.9 - 0.3;
        aR = sw * 0.9 - 0.3;
        eL = eR = 1.4;
        break;
      case 'work': // hammering, kneading, sorting: the right arm works
        aR = -1.0 + Math.max(0, Math.sin(this.phase * 1.6)) * 0.9;
        eR = 1.2;
        aL = -0.5;
        eL = 1.0;
        break;
      case 'talk':
        aR = -0.4 + Math.sin(this.phase * 0.7) * 0.25;
        eR = 0.9;
        break;
      case 'cower':
        aL = aR = -1.9;
        eL = eR = 2.2;
        s.torso.pivot.rotation.x = 0.5;
        break;
      case 'climb':
        aL = -2.6 + Math.sin(this.phase * 2) * 0.4;
        aR = -2.6 - Math.sin(this.phase * 2) * 0.4;
        eL = eR = 0.6;
        s.uLegL.pivot.rotation.x = -0.7 - Math.sin(this.phase * 2) * 0.5;
        s.uLegR.pivot.rotation.x = -0.7 + Math.sin(this.phase * 2) * 0.5;
        s.lLegL.pivot.rotation.x = s.lLegR.pivot.rotation.x = 1.2;
        break;
      case 'swing': // raise the weapon, then chop
        if (t >= 0) {
          const up = t < 0.55 ? t / 0.55 : 1 - (t - 0.55) / 0.45;
          aR = -0.4 - 2.4 * up + (t > 0.55 ? 1.2 * (t - 0.55) / 0.45 : 0);
          eR = 0.4 + 0.6 * up;
          s.torso.pivot.rotation.y = -0.4 * up + (t > 0.55 ? 0.6 : 0);
          aL = -0.8;
          eL = 1.2;
        }
        break;
      case 'slam': // both fists up, then down
        if (t >= 0) {
          const up = t < 0.6 ? t / 0.6 : 1 - (t - 0.6) / 0.4;
          aL = aR = -0.3 - 2.6 * up;
          eL = eR = 0.3;
          s.torso.pivot.rotation.x = -0.3 * up + (t > 0.6 ? 0.5 : 0);
        }
        break;
      case 'draw': // bow up, string back
        aL = -1.55;
        eL = 0.05;
        zL = 0.25;
        aR = -1.5;
        eR = 2.2 * Math.min(1, Math.max(0, t) * 1.5);
        zR = -0.1;
        break;
      case 'cast': // staff raised
        aR = -2.2 * Math.min(1, Math.max(0, t) * 2);
        eR = 0.3;
        aL = -1.2;
        eL = 1.0;
        break;
    }
    if (this.action !== 'swing') s.torso.pivot.rotation.y *= 0.8;
    s.uArmL.pivot.rotation.set(aL, 0, zL);
    s.uArmR.pivot.rotation.set(aR, 0, zR);
    s.lArmL.pivot.rotation.x = -eL;
    s.lArmR.pivot.rotation.x = -eR;
  }

  /** Swap the posed body for a ragdoll. */
  toRagdoll(time) {
    const { physics, scene } = this.cast;
    const v = this.vel.clone();
    if (this.def.fly) {
      this.root.updateWorldMatrix(true, true);
      this.rootTaken = true; // the bat's whole body becomes the ragdoll's one part
      return new Ragdoll(physics, scene, [{ name: 'bat', visual: this.root, size: [0.36, 0.3, 0.4], center: [0, 0, 0], ball: true, density: 300 }], v, time);
    }
    this.root.updateWorldMatrix(true, true);
    if (this.person) poseSegmentsFromBones(this.seg, this.person.bones); // the ragdoll starts where the model's bones are
    const parts = SEG_NAMES.map((name) => {
      const s = SEGS[name];
      const anchor = new THREE.Vector3();
      this.seg[name].pivot.getWorldPosition(anchor);
      return { name, parent: s.parent, visual: this.seg[name].visual, size: s.size, center: s.center, anchor,
        density: this.kind === 'golem' ? 2400 : 1000, ccd: name === 'pelvis' || name === 'torso' };
    });
    const rag = new Ragdoll(physics, scene, parts, v, time);
    if (this.person) {
      scene.attach(this.person.root);
      const visuals = Object.fromEntries(SEG_NAMES.map((name) => [name, this.seg[name].visual]));
      rag.followers.push(new BoneFollower(this.person.bones, visuals, this.person.root));
    }
    scene.remove(this.root);
    return rag;
  }

  /** Remove the capsule (and the posed body, if still in the scene). */
  disposeBody() {
    const { world } = this.cast.physics;
    if (this.controller) world.removeCharacterController(this.controller);
    world.removeRigidBody(this.body);
    if (!this.rootTaken) this.cast.scene.remove(this.root);
    // a living person's model goes with them; a dead one's belongs to its ragdoll until that goes
    if (this.person && this.person.root.parent === this.root) disposePerson(this.person.root);
  }
}

export const RAGDOLL = { max: 12, life: 30, fadeTime: 2 };

/**
 * Everyone in the world. `step` runs inside each fixed physics step; `update` once per frame.
 * `brains[kind](c, dt)` decides where each character wants to go (see ai.js).
 */
export class Cast {
  /** @param assets  loaded models and clips (assets.js); read at each spawn, so it can arrive later */
  constructor({ physics, scene, fx = null, brains = {}, now = () => 0, assets = null }) {
    this.physics = physics;
    this.scene = scene;
    this.assets = assets;
    this.fx = fx;
    this.brains = brains;
    this.now = now;
    this.list = [];
    this.ragdolls = [];
    this.onDeath = null; // (character) => void
    this.onHurt = null;
  }

  spawn(kind, pos, opts = {}) {
    const c = new Character(this, kind, pos, opts);
    this.list.push(c);
    return c;
  }

  /** Called by Character.die(). */
  kill(c) {
    this.list = this.list.filter((x) => x !== c); // loops over the old array carry on safely
    const rag = c.toRagdoll(this.now());
    this.ragdolls.push(rag);
    // over the cap: the oldest corpse sinks away first
    const live = this.ragdolls.filter((r) => r.fade < 0);
    if (live.length > RAGDOLL.max) live[0].startFade();
    c.disposeBody();
    this.onDeath?.(c);
  }

  living(team = null) {
    return this.list.filter((c) => c.alive && (!team || c.team === team));
  }

  /** Living characters within `r` of a point (by chest position). */
  near(p, r, team = null) {
    const out = [];
    for (const c of this.list) {
      if (!c.alive || (team && c.team !== team)) continue;
      if (c.aimPoint.distanceTo(p) <= r + c.radius) out.push(c);
    }
    return out;
  }

  step(dt) {
    for (const c of this.list) c.step(dt);
  }

  update(dt, alpha = 1) {
    for (const c of this.list) {
      if (!c.alive) continue;
      this.brains[c.kind]?.(c, dt);
      if (c.alive) c.update(dt, alpha);
    }
    this.list = this.list.filter((c) => c.alive);
    for (const r of this.ragdolls) {
      r.update(dt);
      if (r.fade < 0 && r.age > RAGDOLL.life) r.startFade();
    }
    this.ragdolls = this.ragdolls.filter((r) => {
      if (r.fade >= RAGDOLL.fadeTime) {
        r.dispose();
        return false;
      }
      return true;
    });
  }

  /** Remove everyone (Rebuild / restart). */
  clear(team = null) {
    for (const c of this.list) {
      if (team && c.team !== team) continue;
      c.alive = false;
      c.disposeBody();
    }
    this.list = this.list.filter((c) => c.alive);
    if (!team) {
      for (const r of this.ragdolls) r.dispose();
      this.ragdolls = [];
    }
  }
}
