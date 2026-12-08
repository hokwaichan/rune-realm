// Loose things lying about: barrels, crates and pots that tumble, smash, and red barrels that explode.
import * as THREE from 'three';
import { radialImpulse } from './spells.js';
import { inCone } from './rules.js';

const rand = (a, b) => a + Math.random() * (b - a);

/** What each prop is made of and how hard a hit must be to break it (m/s of blast). */
export const PROP_TYPES = {
  barrel: { size: [0.55, 0.85, 0.55], density: 350, breakAt: Infinity },
  crate: { size: [0.62, 0.62, 0.62], density: 300, breakAt: 7 },
  pot: { size: [0.42, 0.5, 0.42], density: 600, breakAt: 3 },
  red: { size: [0.55, 0.85, 0.55], density: 350, breakAt: 3, explodes: true },
};

const matCache = {};
const M = (key, o) => (matCache[key] ??= new THREE.MeshStandardMaterial({ roughness: 0.8, ...o }));

function barrelGeometry() {
  const pts = [];
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    pts.push(new THREE.Vector2(0.24 + 0.035 * Math.sin(t * Math.PI), (t - 0.5) * 0.85));
  }
  return new THREE.LatheGeometry(pts, 14);
}
const GEO = {};
function propMesh(type) {
  const g = new THREE.Group();
  if (type === 'barrel' || type === 'red') {
    GEO.barrel ??= barrelGeometry();
    GEO.lid ??= new THREE.CircleGeometry(0.24, 14).rotateX(-Math.PI / 2);
    GEO.hoop ??= new THREE.TorusGeometry(0.262, 0.012, 4, 18).rotateX(Math.PI / 2);
    const wood = type === 'red' ? M('red', { color: 0x9a1f18, roughness: 0.6 }) : M('barrel', { color: 0x7a5232 });
    g.add(new THREE.Mesh(GEO.barrel, wood));
    for (const y of [0.425, -0.425]) {
      const lid = new THREE.Mesh(GEO.lid, wood);
      lid.position.y = y;
      if (y < 0) lid.rotation.x = Math.PI;
      g.add(lid);
    }
    for (const y of [-0.28, 0.28]) {
      const h = new THREE.Mesh(GEO.hoop, M('iron', { color: 0x3a3a3c, metalness: 0.6, roughness: 0.5 }));
      h.position.y = y;
      g.add(h);
    }
    if (type === 'red') {
      // a pale band and a black flame mark: this one is full of lamp oil
      GEO.band ??= new THREE.CylinderGeometry(0.262, 0.262, 0.12, 14, 1, true);
      g.add(new THREE.Mesh(GEO.band, M('band', { color: 0xe8d8a0 })));
    }
  } else if (type === 'crate') {
    GEO.crate ??= new THREE.BoxGeometry(0.6, 0.6, 0.6);
    GEO.slat ??= new THREE.BoxGeometry(0.62, 0.08, 0.62);
    GEO.post ??= new THREE.BoxGeometry(0.08, 0.62, 0.08);
    g.add(new THREE.Mesh(GEO.crate, M('crate', { color: 0xa07a4a })));
    for (const y of [-0.27, 0.27]) {
      const s = new THREE.Mesh(GEO.slat, M('slat', { color: 0x7a5a34 }));
      s.position.y = y;
      g.add(s);
    }
    for (const x of [-0.27, 0.27]) for (const z of [-0.27, 0.27]) {
      const p = new THREE.Mesh(GEO.post, M('slat', { color: 0x7a5a34 }));
      p.position.set(x, 0, z);
      g.add(p);
    }
  } else {
    GEO.pot ??= new THREE.LatheGeometry([[0, -0.25], [0.15, -0.25], [0.2, -0.1], [0.21, 0.05], [0.13, 0.18], [0.1, 0.22], [0.13, 0.25]].map(([x, y]) => new THREE.Vector2(x, y)), 12);
    g.add(new THREE.Mesh(GEO.pot, M('pot', { color: 0xa65a36, roughness: 0.9, side: THREE.DoubleSide })));
  }
  g.traverse((o) => {
    o.castShadow = true;
    o.receiveShadow = true;
  });
  return g;
}

const FRAG = {
  crate: { color: 0xa07a4a, n: 7, geo: () => new THREE.BoxGeometry(rand(0.08, 0.5), 0.06, rand(0.06, 0.12)) },
  pot: { color: 0xa65a36, n: 8, geo: () => new THREE.TetrahedronGeometry(rand(0.05, 0.11)) },
  red: { color: 0x6a1a12, n: 9, geo: () => new THREE.BoxGeometry(rand(0.08, 0.3), 0.04, rand(0.06, 0.14)) },
};

/**
 * Where props stand: next to every house door, around the square and the fort.
 * Returns [{type, pos: Vector3 (base on the ground), rot}].
 */
export function propLayout(village, heightAt) {
  const out = [];
  const at = (type, x, z, rot = rand(0, 6.28)) => out.push({ type, pos: new THREE.Vector3(x, heightAt(x, z), z), rot });
  const local = (b, lx, lz) => new THREE.Vector3(lx, 0, lz).applyMatrix4(b.matrix);
  for (const b of village.buildings) {
    if (b.kind !== 'house') continue;
    const w = b.meta?.w ?? 5;
    const d = b.meta?.d ?? 3.5;
    const p1 = local(b, -w / 2 + 0.45, d / 2 + 0.5);
    const p2 = local(b, w / 2 - 0.45, d / 2 + 0.5);
    const p3 = local(b, w / 2 + 0.6, 0);
    at('barrel', p1.x, p1.z);
    at(b.meta?.trade === 'apothecary' ? 'pot' : 'crate', p2.x, p2.z);
    at(Math.random() < 0.5 ? 'pot' : 'crate', p3.x, p3.z);
  }
  // the square: pots by the stalls, barrels round the well
  for (const [x, z] of [[-8.5, 52.5], [-8.6, 64.5], [9.8, 66.3], [10.1, 50.8]]) at('pot', x, z);
  for (const [x, z] of [[7.3, 60.4], [3.6, 57.7]]) at('barrel', x, z);
  // red barrels: by the smithy, behind the tavern, at the fort gate and in the yard
  const red = [[-20.5, 70.5], [-18.5, 46], [-3.2, -44.5], [3.2, -44.5], [-6, -60], [7, -64], [2.8, -14]];
  for (const [x, z] of red) at('red', x, z);
  // the fort yard: supply crates
  for (const [x, z] of [[-10, -55], [-9.2, -55.8], [-10.4, -56.6], [11, -58], [10.4, -58.8], [12, -70]]) at('crate', x, z);
  // the camp
  for (const [x, z] of [[-5, 109], [4.5, 113], [-1, 120]]) at('crate', x, z);
  return out;
}

export class Props {
  /**
   * @param o.onExplode  (point) => void: a red barrel went off
   */
  constructor({ physics, scene, fx = null, sfx = null, onExplode = null }) {
    this.physics = physics;
    this.scene = scene;
    this.fx = fx;
    this.sfx = sfx;
    this.onExplode = onExplode;
    this.list = [];
    this.pending = []; // red barrels about to go off
    this.smashed = 0;
  }

  add(type, pos, rot = 0) {
    const T = PROP_TYPES[type];
    const { RAPIER, world } = this.physics;
    const hy = T.size[1] / 2;
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(pos.x, pos.y + hy + 0.01, pos.z)
        .setRotation(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rot))
        .setLinearDamping(0.1).setAngularDamping(0.3).setSleeping(true),
    );
    const desc = type === 'crate' ? RAPIER.ColliderDesc.cuboid(0.3, 0.3, 0.3) : RAPIER.ColliderDesc.cylinder(hy, T.size[0] / 2 - 0.02);
    const collider = world.createCollider(desc.setDensity(T.density).setFriction(0.7).setRestitution(0.15), body);
    const mesh = propMesh(type);
    this.scene.add(mesh);
    const p = { type, T, body, collider, mesh, alive: true };
    collider.userData = { prop: p };
    this.list.push(p);
    this.sync(p);
    return p;
  }

  populate(layout) {
    for (const s of layout) this.add(s.type, s.pos, s.rot);
  }

  sync(p) {
    const t = p.body.translation();
    const r = p.body.rotation();
    p.mesh.position.set(t.x, t.y, t.z);
    p.mesh.quaternion.set(r.x, r.y, r.z, r.w);
  }

  position(p, out = new THREE.Vector3()) {
    const t = p.body.translation();
    return out.set(t.x, t.y, t.z);
  }

  /** Give a prop a velocity kick (m/s) and a tumble. */
  kick(p, v) {
    const l = p.body.linvel();
    p.body.setLinvel({ x: l.x + v.x, y: l.y + v.y, z: l.z + v.z }, true);
    const s = Math.min(8, v.length() * 0.8);
    p.body.setAngvel({ x: rand(-s, s), y: rand(-s, s), z: rand(-s, s) }, true);
  }

  /** A blast of `power` m/s at its center. Returns how many props it touched. */
  hit(point, radius, power) {
    let n = 0;
    const c = new THREE.Vector3();
    for (const p of this.list) {
      if (!p.alive) continue;
      this.position(p, c);
      const d = Math.max(0, c.distanceTo(point) - 0.3);
      const j = radialImpulse(d, radius, power);
      if (j <= 0) continue;
      n++;
      if (j >= p.T.breakAt) {
        if (p.T.explodes) this.arm(p, rand(0.1, 0.25));
        else this.smash(p, c.clone().sub(point).normalize().multiplyScalar(j * 0.5));
        continue;
      }
      const dir = c.clone().sub(point);
      dir.y = Math.max(dir.y, 0);
      if (dir.lengthSq() < 1e-6) dir.set(0, 1, 0);
      this.kick(p, dir.normalize().multiplyScalar(j).add(new THREE.Vector3(0, j * 0.35, 0)));
    }
    return n;
  }

  /** Everything inside a cone flies along it (force push). */
  pushCone(origin, dir, length, angle, power) {
    const c = new THREE.Vector3();
    for (const p of this.list) {
      if (!p.alive) continue;
      this.position(p, c);
      if (!inCone(origin, dir, c, length, angle)) continue;
      const j = power * (1 - c.distanceTo(origin) / length);
      if (j >= p.T.breakAt * 1.4 && !p.T.explodes) this.smash(p, dir.clone().multiplyScalar(j * 0.6));
      else this.kick(p, dir.clone().multiplyScalar(j).add(new THREE.Vector3(0, j * 0.3, 0)));
    }
  }

  /** Red barrel: goes off after a short fuse, so barrels set off a chain one after another. */
  arm(p, fuse) {
    if (p.armed) return;
    p.armed = true;
    this.pending.push({ p, t: fuse });
  }

  /** Burst into pieces. */
  smash(p, vel = new THREE.Vector3()) {
    if (!p.alive) return;
    p.alive = false;
    this.smashed++;
    const at = this.position(p);
    this.physics.world.removeRigidBody(p.body);
    this.scene.remove(p.mesh);
    const f = FRAG[p.type] || FRAG.crate;
    if (this.fx) {
      const m = M(`frag${p.type}`, { color: f.color });
      for (let i = 0; i < f.n; i++) {
        const mesh = new THREE.Mesh(f.geo(), m);
        mesh.position.copy(at).add(new THREE.Vector3(rand(-0.2, 0.2), rand(-0.2, 0.3), rand(-0.2, 0.2)));
        this.scene.add(mesh);
        this.fx.addDebris(mesh, new THREE.Vector3(rand(-3, 3), rand(2, 6), rand(-3, 3)).add(vel), 10, rand(1.5, 2.5));
      }
      if (p.type === 'pot') this.fx.burst({ pos: at, count: 14, color: ['#b08a5a', '#8a6a44'], speed: [1, 3], size: [0.1, 0.2], life: [0.4, 0.8], gravity: 9, intensity: 1 });
    }
    this.sfx?.play(p.type === 'pot' ? 'pot' : 'crack', at);
  }

  update(dt) {
    for (const e of this.pending) {
      e.t -= dt;
      if (e.t <= 0 && e.p.alive) {
        const at = this.position(e.p);
        this.smash(e.p);
        this.onExplode?.(at);
      }
    }
    this.pending = this.pending.filter((e) => e.t > 0 && e.p.alive);
    for (const p of this.list) {
      if (!p.alive) continue;
      if (!p.body.isSleeping()) this.sync(p);
      if (p.body.translation().y < -30) this.smash(p);
    }
    this.list = this.list.filter((p) => p.alive);
  }

  clear() {
    for (const p of this.list) {
      this.physics.world.removeRigidBody(p.body);
      this.scene.remove(p.mesh);
    }
    this.list = [];
    this.pending = [];
  }
}
