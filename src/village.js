// Millbrook: where every building, tower, wall and small structure stands, and the camp.
import * as THREE from 'three';
import { Building, tavernTemplate } from './buildings.js';
import {
  house, watchtower, bridge, wall, tower, gatehouse, chapelRuins, well, stall, cart, lampPost, fence,
} from './templates.js';
import { heightAt, BASE, SQUARE, FORT, CAMP, roadX } from './terrain.js';

const toSquare = (x, z) => Math.atan2(SQUARE.x - x, SQUARE.z - z);

/** Yaw that turns a template's +z front toward a point. */
export const faceToward = (x, z, tx, tz) => Math.atan2(tx - x, tz - z);

const F = { x: FORT.x, z: FORT.z }; // fortress center
const FW = 20; // half width (x)
const FN = -77; // north wall z
const FS = -47; // south wall z (gate side, faces the village)
const T = 2.5; // half size of a corner tower

/**
 * Every structure: name, template factory, position, yaw, and what it is (kind) for stats and AI.
 * `y` defaults to the ground under the center; walls use BASE so their long ends don't float.
 */
export function layout() {
  const L = [];
  const add = (name, make, x, z, rot = toSquare(x, z), o = {}) => L.push({ name, make, x, z, rot, kind: 'house', ...o });
  // the village around the square
  add('Tavern', tavernTemplate, -15, 50);
  add('Bakery', () => house({ trade: 'bakery', awning: 0xb84a3a }), 15, 50);
  add('Smithy', () => house({ trade: 'smithy', upper: null, open: true, w: 5.5, d: 4 }), -17, 66);
  add('Apothecary', () => house({ trade: 'apothecary', awning: 0x3a6a4a }), 17, 66);
  add('Armorer', () => house({ trade: 'armorer', upper: 'stone', roof: 'slate', w: 5.5 }), -11, 78);
  add('Tailor', () => house({ trade: 'tailor', awning: 0x6a3a8a }), 11, 78);
  add('Town Hall', () => house({ trade: 'townhall', upper: 'stone', w: 9, d: 6, roof: 'slate' }), -21, 34);
  add('Miller\'s house', () => house({ trade: 'house' }), -29, 62);
  add('Weaver\'s house', () => house({ trade: 'house', roof: 'slate' }), 29, 42);
  add('Cooper\'s house', () => house({ trade: 'house', upper: 'stone' }), -24, 88, faceToward(-24, 88, 0, 80));
  add('Farmhouse', () => house({ trade: 'house', w: 6 }), 26, 86, faceToward(26, 86, 0, 80));
  // the square
  add('Well', well, 5.5, 59, 0, { kind: 'prop' });
  const stalls = [[-7, 54, 0xb84a3a, ['apples', 'cabbage', 'pumpkin']], [-7, 63, 0xd8b04a, ['bread', 'apples']],
    [8, 65, 0x3a5a8a, ['pumpkin', 'cabbage']], [8.5, 52, 0x6a8a3a, ['apples', 'bread', 'cabbage']]];
  for (const [x, z, c, g] of stalls) add('Market stall', () => stall(c, g), x, z, toSquare(x, z), { kind: 'prop' });
  add('Cart', cart, -4.5, 89, 0.3, { kind: 'prop' });
  add('Cart', cart, 21, 59, 1.2, { kind: 'prop' });
  // lamps along the road
  for (const z of [100, 88, 72, 44, 30]) add('Lamp post', lampPost, roadX(z) + 3.3, z, 0, { kind: 'prop' });
  // guarding the bridge
  add('Watchtower', () => watchtower(7), -14, 18, 0, { kind: 'tower' });
  add('Watchtower', () => watchtower(7), 16, 20, 0, { kind: 'tower' });
  // deck top flush with the banks (BASE + 0.15) so walkers step straight on
  add('Bridge', () => bridge(heightAt(0, 0) - (BASE - 0.25) - 0.05), 0, 0, 0, { kind: 'bridge', y: BASE - 0.25 });
  add('Chapel ruins', chapelRuins, -60, 30, 0.4, { kind: 'ruin' });
  // the raider fortress: corner towers, walls between them, the gatehouse and the keep
  const wy = BASE - 0.05;
  for (const [x, z] of [[-FW, FS], [FW, FS], [-FW, FN], [FW, FN]]) add('Fort tower', () => tower(5, 9), x, z, 0, { kind: 'tower', y: wy });
  add('Fort wall', () => wall(2 * (FW - T)), 0, FN, Math.PI, { kind: 'wall', y: wy });
  add('Fort wall', () => wall(FS - FN - 2 * T), -FW, (FS + FN) / 2, -Math.PI / 2, { kind: 'wall', y: wy });
  add('Fort wall', () => wall(FS - FN - 2 * T), FW, (FS + FN) / 2, Math.PI / 2, { kind: 'wall', y: wy });
  const segLen = FW - T - 4.5;
  add('Fort wall', () => wall(segLen), -(4.5 + segLen / 2), FS, 0, { kind: 'wall', y: wy });
  add('Fort wall', () => wall(segLen), 4.5 + segLen / 2, FS, 0, { kind: 'wall', y: wy });
  add('Gatehouse', gatehouse, 0, FS, 0, { kind: 'wall', y: wy });
  add('Keep', () => tower(9, 12, { roof: true }), 0, -66, 0, { kind: 'keep', y: wy });
  return L;
}

/** Field fences (world polylines): the village side and the road side, with a gate gap. */
export const FENCES = [
  [[52, 50], [52, 70]],
  [[52, 75], [52, 96]],
  [[54, 48], [78, 48]],
];

/** The camp's tents and fire: plain meshes with fixed colliders, never destroyed. */
function buildCamp(scene, physics) {
  const { RAPIER, world } = physics;
  const group = new THREE.Group();
  const canvas = new THREE.MeshStandardMaterial({ color: 0xd9c9a3, roughness: 0.95, side: THREE.DoubleSide });
  const pole = new THREE.MeshStandardMaterial({ color: 0x5a4028, roughness: 0.9 });
  const tents = [[-8, 112, 0.6], [7, 118, -0.4], [-3, 124, 0.1]];
  for (const [x, z, r] of tents) {
    const y = heightAt(x, z);
    const tent = new THREE.Mesh(new THREE.ConeGeometry(2.1, 2.6, 4, 1, true), canvas);
    tent.position.set(x, y + 1.3, z);
    tent.rotation.y = r + Math.PI / 4;
    tent.castShadow = tent.receiveShadow = true;
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.9, 6), pole);
    p.position.set(x, y + 1.45, z);
    group.add(tent, p);
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(x, y + 0.9, z));
    world.createCollider(RAPIER.ColliderDesc.cylinder(0.9, 1.4), body);
  }
  // campfire: a ring of stones and crossed logs; the flames are particles (see update)
  const fire = new THREE.Vector3(1.5, heightAt(1.5, 108), 108);
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0x6d6a64, roughness: 0.9 });
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    const s = new THREE.Mesh(new THREE.DodecahedronGeometry(0.22, 0), stoneMat);
    s.position.set(fire.x + Math.cos(a) * 0.75, fire.y + 0.1, fire.z + Math.sin(a) * 0.75);
    s.castShadow = true;
    group.add(s);
  }
  for (let i = 0; i < 3; i++) {
    const log = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 1.1, 6), pole);
    log.position.set(fire.x, fire.y + 0.18, fire.z);
    log.rotation.set(Math.PI / 2 - 0.35, (i / 3) * Math.PI, 0);
    group.add(log);
  }
  const light = new THREE.PointLight(0xff9a4a, 6, 12, 1.6);
  light.position.set(fire.x, fire.y + 0.9, fire.z);
  group.add(light);
  scene.add(group);
  return { group, fire, light };
}

export class Village {
  /**
   * @param o.physics, o.scene  world
   * @param o.buildingOpts      {textures, debris, now, onActivate, shatter} handed to every Building
   */
  constructor({ physics, scene, buildingOpts = {} }) {
    this.physics = physics;
    this.scene = scene;
    this.opts = buildingOpts;
    this.buildings = []; // shared with spells: rebuild() refills this same array
    this.camp = buildCamp(scene, physics);
    this.spawn = new THREE.Vector3(CAMP.x, heightAt(CAMP.x, CAMP.z + 2), CAMP.z + 2);
    this.raiderSpawn = new THREE.Vector3(F.x, BASE, -58);
    this.gate = new THREE.Vector3(0, BASE, FS + 3);
    this.smokeTimer = 0;
    this.build();
  }

  build() {
    for (const s of layout()) {
      const tpl = s.make();
      const y = s.y ?? heightAt(s.x, s.z);
      const b = new Building(this.physics, this.scene, tpl, new THREE.Vector3(s.x, y, s.z), s.rot, this.opts);
      b.name = s.name;
      b.kind = s.kind;
      b.meta = tpl.meta || {};
      this.buildings.push(b);
    }
    for (const pts of FENCES) {
      const o = new THREE.Vector3(pts[0][0], heightAt(pts[0][0], pts[0][1]), pts[0][1]);
      const b = new Building(this.physics, this.scene, fence(pts, heightAt, o), o, 0, this.opts);
      b.name = 'Fence';
      b.kind = 'prop';
      b.meta = {};
      this.buildings.push(b);
    }
    // fracture each stone/plaster size in idle time (at start and after Rebuild); sizes already done are reused
    for (const b of this.buildings) this.opts.shatter?.cache?.prepareIdle(b);
    // chimney smoke sources: the topmost chimney piece of each house
    this.chimneys = [];
    for (const b of this.buildings) {
      let top = null;
      for (const p of b.template) if (p.kind === 'chimney' && (!top || p.max[1] > top.max[1])) top = p;
      if (top) this.chimneys.push({ b, id: top.id, local: new THREE.Vector3((top.min[0] + top.max[0]) / 2, top.max[1] + 0.2, (top.min[2] + top.max[2]) / 2) });
    }
    // perches for archers: watchtower and fort tower platforms
    this.perches = this.buildings
      .filter((b) => b.kind === 'tower' && b.meta.platform)
      .map((b) => {
        const plat = b.template.find((p) => p.platform);
        const [x, y, z] = b.meta.platform;
        const front = Math.max(...b.template.map((p) => p.max[2])) + 0.8; // in front of the ladder / wall
        return { b, pieceId: plat.id, pos: new THREE.Vector3(x, y + 0.05, z).applyMatrix4(b.matrix), base: new THREE.Vector3(x, 0, front).applyMatrix4(b.matrix), taken: null };
      });
  }

  /** Is the perch still standing (its platform never knocked loose)? */
  perchStanding(perch) {
    return !perch.b.parts.get(perch.pieceId).active;
  }

  /** Pieces knocked loose across the village so far (the "rubble" stat). */
  rubble() {
    let n = 0;
    for (const b of this.buildings) n += b.removed.size;
    return n;
  }

  /** Buildings that have lost at least 40% of their pieces. */
  destroyed() {
    let n = 0;
    for (const b of this.buildings) if (b.kind !== 'prop' && b.removed.size >= 0.4 * b.parts.size) n++;
    return n;
  }

  /** Rebuild Millbrook: every structure back as new. */
  rebuild() {
    this.opts.shatter?.clear();
    for (const b of this.buildings) b.dispose();
    this.buildings.length = 0;
    this.build();
  }

  update(dt, fx) {
    for (const b of this.buildings) b.update(dt);
    if (!fx) return;
    this.smokeTimer += dt;
    if (this.smokeTimer < 0.35) return;
    this.smokeTimer = 0;
    for (const c of this.chimneys) {
      if (c.b.parts.get(c.id).active) continue;
      const at = c.local.clone().applyMatrix4(c.b.matrix);
      fx.smoke({ pos: at, count: 1, color: ['#8d8a86', '#a19c95', '#77726c'], speed: [0.3, 0.8], upward: true,
        size: [0.9, 1.6], life: [3, 4.5], gravity: -0.7, drag: 0.5, opacity: 0.3, jitter: 0.15 });
    }
    const f = this.camp.fire;
    fx.burst({ pos: new THREE.Vector3(f.x, f.y + 0.3, f.z), count: 3, color: ['#ffd27a', '#ff8a3d', '#ff5a1f'],
      speed: [0.4, 1.2], upward: true, size: [0.3, 0.6], life: [0.4, 0.8], gravity: -2, drag: 1.5, intensity: 2.2, jitter: 0.3 });
    this.camp.light.intensity = 5 + Math.random() * 2;
  }
}
