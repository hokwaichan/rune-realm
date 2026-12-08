// Stone and plaster that a hard hit breaks into shards (three-pinata Voronoi fracture), instead of
// the whole block flying off. Fractures are computed ahead of time, once per piece size, and reused.
import * as THREE from 'three';
import { DestructibleMesh, FractureOptions } from '@dgreenheck/three-pinata';
import { DENSITY } from './buildings.js';
import { radialImpulse } from './spells.js';
import { inCone } from './rules.js';

export const SHATTER = {
  kinds: ['stone', 'plaster', 'chimney'],
  ratio: 2.2, // a piece shatters when the hit is this many times its strength
  perSecond: 6, // at most this many pieces shatter per second; the rest come loose whole
  shards: { laptop: 6, high: 10 },
  minVolume: 0.03, // m³: smaller pieces just come loose
};

const FADE = 1.5; // seconds to sink away, like Building.fade

const pieceSize = (p) => (p.shape === 'strip' ? p.strip.size : [0, 1, 2].map((k) => p.max[k] - p.min[k]));
const round5 = (v) => (Math.round(v / 0.05) * 0.05).toFixed(2);
function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Fractured geometry per piece size, so each size is only broken up once. */
export class ShardCache {
  constructor({ count = SHATTER.shards.laptop } = {}) {
    this.count = count;
    this.map = new Map(); // key → [{ geom, offset, hull }]
    this.queue = [];
    this.scheduled = false;
    this.busy = () => true; // true while playing: then fracture only in real idle time (main.js sets it)
  }

  /** `kind:shape:sx×sy×sz`, sizes rounded to 5 cm. */
  static key(piece) {
    return `${piece.kind}:${piece.shape ?? 'box'}:${pieceSize(piece).map(round5).join('×')}`;
  }

  key(piece) {
    return ShardCache.key(piece);
  }

  get(key) {
    return this.map.get(key) ?? null;
  }

  /** Fracture `geom` (in the piece body's frame) into `count` shards and keep each one's geometry and centre. */
  prepare(key, geom, count = this.count, innerMaterial = null) {
    if (this.map.has(key)) return this.map.get(key);
    const g = geom.clone();
    g.deleteAttribute('color'); // the fracture drops it anyway; the shard gets the piece's colour back at spawn
    const mesh = new DestructibleMesh(g, new THREE.MeshBasicMaterial(), innerMaterial ?? new THREE.MeshBasicMaterial());
    let frags = [];
    try {
      frags = mesh.fracture(new FractureOptions({ fractureMethod: 'voronoi', fragmentCount: count, voronoiOptions: { mode: '3D' }, seed: hash(key) }));
    } catch (e) {
      console.warn('shards: could not fracture', key, e);
    }
    const out = frags
      .filter((f) => f.geometry.getAttribute('position')?.count >= 4)
      .map((f) => ({ geom: f.geometry, offset: f.position.clone(), hull: new Float32Array(f.geometry.getAttribute('position').array) }));
    g.dispose();
    this.map.set(key, out.length >= 2 ? out : null);
    return this.get(key);
  }

  /** The same, straight from a building part. */
  preparePart(part, count = this.count) {
    const key = ShardCache.key(part.piece);
    if (this.map.has(key)) return this.get(key);
    const geom = part.geom.clone().applyMatrix4(part.K);
    const out = this.prepare(key, geom, count);
    geom.dispose();
    return out;
  }

  /**
   * Prepare every shatterable piece of a building, one at a time, in the browser's idle time. A piece
   * cannot be split, so while playing one is only started when the idle time left is at least `pieceMs`
   * (the slowest piece so far, from `budgetMs`, capped at 45 ms), or, if no such room came for a second,
   * one anyway. With a menu up (`busy()` false) a stutter cannot be seen, so one piece per idle callback.
   * Until its fracture is ready a piece just comes loose whole.
   */
  prepareIdle(building, budgetMs = 4) {
    this.pieceMs = Math.max(this.pieceMs ?? 0, budgetMs);
    for (const part of building.parts.values()) {
      if (!shatterable(part)) continue;
      if (!this.map.has(ShardCache.key(part.piece))) this.queue.push(part);
    }
    this.schedule();
  }

  schedule() {
    if (this.scheduled || !this.queue.length) return;
    this.scheduled = true;
    const run = (deadline) => {
      this.scheduled = false;
      // one piece regardless of time left: a menu is up, the wait timed out, or there is no idle callback
      const one = !deadline || deadline.didTimeout || !this.busy();
      let done = 0;
      while (this.queue.length) {
        const part = this.queue[0];
        if (part.gone || this.map.has(ShardCache.key(part.piece))) {
          this.queue.shift(); // rebuilt away, or the same size was done meanwhile
          continue;
        }
        if (one ? done >= 1 : deadline.timeRemaining() < this.pieceMs) break;
        this.queue.shift();
        done++;
        const t0 = performance.now();
        this.preparePart(part);
        this.pieceMs = Math.min(45, Math.max(this.pieceMs, performance.now() - t0));
      }
      this.schedule();
    };
    if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 1000 });
    else setTimeout(run, 16);
  }
}

/** Big enough stone, plaster or chimney piece. */
function shatterable(part) {
  const p = part.piece;
  if (!SHATTER.kinds.includes(p.kind)) return false;
  const [sx, sy, sz] = pieceSize(p);
  return sx * sy * sz >= SHATTER.minVolume;
}

/** Average vertex colour of a piece's geometry (its base colour). */
function baseColor(geom) {
  const c = geom.getAttribute('color');
  if (!c) return new THREE.Color(1, 1, 1);
  const out = new THREE.Color(0, 0, 0);
  for (let i = 0; i < c.count; i++) out.r += c.getX(i), out.g += c.getY(i), out.b += c.getZ(i);
  return out.multiplyScalar(1 / c.count);
}

let nextShard = 1;

export class Shatter {
  /**
   * @param o.debris   DebrisBudget; each shard is registered as small debris under `s<n>`
   * @param o.now      () => seconds
   * @param o.quality  'laptop' | 'high': how many shards a piece breaks into
   */
  constructor({ physics, scene, debris = null, now = () => 0, quality = 'laptop', cache = null }) {
    this.physics = physics;
    this.scene = scene;
    this.debris = debris;
    this.now = now;
    this.cache = cache ?? new ShardCache();
    this.cache.count = SHATTER.shards[quality] ?? SHATTER.shards.laptop;
    this.shards = new Map(); // id → { body, collider, mesh, fade }
    this.window = -Infinity;
    this.used = 0;
    // the broken faces; Task 9 gives it the innerStone surface
    this.inner = new THREE.MeshStandardMaterial({ color: 0x8c857c, roughness: 0.95 });
  }

  eligible(part) {
    return shatterable(part);
  }

  get count() {
    return this.shards.size;
  }

  /**
   * Break a standing piece into shards flying away from `from`. False (and nothing changes) when the
   * hit is too weak, the piece cannot shatter, its fracture is not ready, or this second's budget is used.
   */
  tryBurst(building, part, from, j) {
    if (part.active || part.gone || !shatterable(part) || j <= part.strength * SHATTER.ratio) return false;
    const frags = this.cache.get(ShardCache.key(part.piece));
    if (!frags) return false;
    const t = this.now();
    if (t - this.window >= 1) {
      this.window = t;
      this.used = 0;
    }
    if (this.used >= SHATTER.perSecond) return false;
    this.used++;

    const { RAPIER, world } = this.physics;
    const p = part.body.translation();
    const r = part.body.rotation();
    const q = new THREE.Quaternion(r.x, r.y, r.z, r.w);
    const color = baseColor(part.geom);
    const mats = [building.materialFor(part), this.inner];
    const density = DENSITY[part.piece.kind] ?? 2000;
    const v = j * 0.8;
    for (const f of frags) {
      const pos = f.offset.clone().applyQuaternion(q).add(_v.set(p.x, p.y, p.z));
      const body = world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic().setTranslation(pos.x, pos.y, pos.z).setRotation(r).setLinearDamping(0.05).setAngularDamping(0.15),
      );
      const desc = (RAPIER.ColliderDesc.convexHull(f.hull) ?? RAPIER.ColliderDesc.ball(0.08))
        .setDensity(density).setFriction(0.85).setRestitution(0.1);
      const collider = world.createCollider(desc, body);
      // away from the blast, a little upward, never down into the ground
      const dir = pos.clone().sub(from);
      dir.y = Math.max(dir.y, 0);
      if (dir.lengthSq() < 1e-6) dir.set(0, 1, 0);
      dir.normalize().multiplyScalar(v);
      dir.y += 0.3 * v;
      body.setLinvel({ x: dir.x, y: dir.y, z: dir.z }, true);
      const s = 0.6 * v;
      body.setAngvel({ x: (Math.random() - 0.5) * s, y: (Math.random() - 0.5) * s, z: (Math.random() - 0.5) * s }, true);

      const geom = f.geom.clone();
      const cols = new Float32Array(geom.getAttribute('position').count * 3);
      for (let i = 0; i < cols.length; i += 3) cols[i] = color.r, cols[i + 1] = color.g, cols[i + 2] = color.b;
      geom.setAttribute('color', new THREE.BufferAttribute(cols, 3));
      const mesh = new THREE.Mesh(geom, mats);
      mesh.matrixAutoUpdate = false;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.shard = true;
      const shard = { body, collider, mesh, fade: -1 };
      this.sync(shard);
      this.scene.add(mesh);
      const id = `s${nextShard++}`;
      this.shards.set(id, shard);
      this.debris?.add(id, { small: true, time: t });
    }
    building.burstPart(part);
    return true;
  }

  sync(s) {
    const t = s.body.translation();
    const r = s.body.rotation();
    s.mesh.matrix.compose(_v.set(t.x, t.y, t.z), _q.set(r.x, r.y, r.z, r.w), _one);
  }

  /** Sink a shard into the ground over 1.5 s, then remove it. */
  fade(id) {
    const s = this.shards.get(id);
    if (!s || s.fade >= 0) return;
    s.fade = 0;
    s.body.setBodyType(this.physics.RAPIER.RigidBodyType.KinematicPositionBased, true);
    s.collider.setEnabled(false);
  }

  remove(id) {
    const s = this.shards.get(id);
    if (!s) return;
    this.shards.delete(id);
    this.scene.remove(s.mesh);
    s.mesh.geometry.dispose();
    this.physics.world.removeRigidBody(s.body);
    this.debris?.remove(id);
  }

  /** Calls `fn(body, position)` for every shard still flying or lying about (not sinking away). */
  forEachLive(fn) {
    for (const s of this.shards.values()) {
      if (s.fade >= 0) continue;
      const t = s.body.translation();
      fn(s.body, _p.set(t.x, t.y, t.z));
    }
  }

  /** A later blast throws loose shards away from it, the way it shoves loose building pieces. */
  blast(point, radius, power) {
    let n = 0;
    this.forEachLive((body, pos) => {
      const d = pos.distanceTo(point);
      if (d >= radius) return;
      const j = radialImpulse(d, radius, power) * 0.6;
      if (j <= 0) return;
      const dir = _d.subVectors(pos, point);
      dir.y = Math.max(dir.y, 0);
      if (dir.lengthSq() < 1e-6) dir.set(0, 1, 0);
      dir.normalize().multiplyScalar(j);
      dir.y += 0.3 * j;
      addVel(body, dir);
      n++;
    });
    return n;
  }

  /** Force push: shards in the cone are shoved along `dir`, as loose building pieces are. */
  pushCone(origin, dir, length, angle, power) {
    let n = 0;
    this.forEachLive((body, pos) => {
      if (!inCone(origin, dir, pos, length, angle)) return;
      const j = power * (1 - 0.6 * (pos.distanceTo(origin) / length));
      addVel(body, _d.set(dir.x * j, dir.y * j + 1, dir.z * j));
      n++;
    });
    return n;
  }

  /** Every shard out of the world (Rebuild Millbrook). */
  clear() {
    for (const id of [...this.shards.keys()]) this.remove(id);
  }

  update(dt) {
    for (const [id, s] of this.shards) {
      if (s.fade >= 0) {
        s.fade += dt;
        const t = s.body.translation();
        s.body.setNextKinematicTranslation({ x: t.x, y: t.y - dt * 1.2, z: t.z });
        if (s.fade >= FADE) {
          this.remove(id);
          continue;
        }
      }
      if (!s.body.isSleeping() || s.fade >= 0) this.sync(s);
    }
  }
}

const _v = new THREE.Vector3();
const _p = new THREE.Vector3();
const _d = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _one = new THREE.Vector3(1, 1, 1);

function addVel(body, v) {
  const l = body.linvel();
  body.setLinvel({ x: l.x + v.x, y: l.y + v.y, z: l.z + v.z }, true);
}
