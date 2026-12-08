// Enemy shots: arrows that arc and stick where they land, and frost bolts that fly straight.
// Both can be dodged: they fly at the player's position when loosed, not where the player goes.
import * as THREE from 'three';

const GRAVITY = 9.81;

/** Launch direction for speed `v` to hit `to` from `from` under gravity (the low arc), or a straight line. */
export function ballisticDir(from, to, v, g = GRAVITY) {
  const d = new THREE.Vector3().subVectors(to, from);
  const h = Math.hypot(d.x, d.z);
  const y = d.y;
  const v2 = v * v;
  const disc = v2 * v2 - g * (g * h * h + 2 * y * v2);
  if (h < 1e-3 || disc < 0) return d.normalize();
  const angle = Math.atan((v2 - Math.sqrt(disc)) / (g * h));
  const out = new THREE.Vector3(d.x / h, 0, d.z / h).multiplyScalar(Math.cos(angle));
  out.y = Math.sin(angle);
  return out;
}

/** Shortest distance between segments p1-q1 and p2-q2. */
export function segmentDistance(p1, q1, p2, q2) {
  const d1 = _a.subVectors(q1, p1);
  const d2 = _b.subVectors(q2, p2);
  const r = _c.subVectors(p1, p2);
  const a = d1.dot(d1);
  const e = d2.dot(d2);
  const f = d2.dot(r);
  let s;
  let t;
  if (a <= 1e-9 && e <= 1e-9) return r.length();
  if (a <= 1e-9) {
    s = 0;
    t = THREE.MathUtils.clamp(f / e, 0, 1);
  } else {
    const c = d1.dot(r);
    if (e <= 1e-9) {
      t = 0;
      s = THREE.MathUtils.clamp(-c / a, 0, 1);
    } else {
      const b = d1.dot(d2);
      const den = a * e - b * b;
      s = den !== 0 ? THREE.MathUtils.clamp((b * f - c * e) / den, 0, 1) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = THREE.MathUtils.clamp(-c / a, 0, 1);
      } else if (t > 1) {
        t = 1;
        s = THREE.MathUtils.clamp((b - c) / a, 0, 1);
      }
    }
  }
  const c1 = _d.copy(p1).addScaledVector(d1, s);
  const c2 = _e.copy(p2).addScaledVector(d2, t);
  return c1.distanceTo(c2);
}
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _d = new THREE.Vector3();
const _e = new THREE.Vector3();

const ARROW_GEO = new THREE.CylinderGeometry(0.012, 0.012, 0.75, 4).rotateX(Math.PI / 2);
const ARROW_MAT = new THREE.MeshStandardMaterial({ color: 0x6a4a2a, roughness: 0.8 });
const FLETCH_GEO = new THREE.BoxGeometry(0.08, 0.005, 0.14);
const FLETCH_MAT = new THREE.MeshStandardMaterial({ color: 0xd8d0c0, roughness: 0.9 });
const FROST_GEO = new THREE.IcosahedronGeometry(0.16, 1);
const FROST_MAT = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.2, 2.6, 4) });

export class Projectiles {
  /**
   * @param o.player  { segment(out0, out1) → capsule axis, radius, hurt(dmg, from, push, extra) }
   */
  constructor({ physics, scene, fx = null, player, sfx = null }) {
    this.physics = physics;
    this.scene = scene;
    this.fx = fx;
    this.player = player;
    this.sfx = sfx;
    this.list = [];
    this.stuck = [];
  }

  arrow(from, target, { speed = 30, dmg = 10, exclude = null, spread = 0.35, skip = null } = {}) {
    const aim = target.clone().add(new THREE.Vector3((Math.random() - 0.5) * spread, (Math.random() - 0.5) * spread, (Math.random() - 0.5) * spread));
    const dir = ballisticDir(from, aim, speed);
    const mesh = new THREE.Group();
    mesh.add(new THREE.Mesh(ARROW_GEO, ARROW_MAT));
    for (const r of [0, Math.PI / 2]) {
      const f = new THREE.Mesh(FLETCH_GEO, FLETCH_MAT);
      f.position.z = -0.32;
      f.rotation.z = r;
      mesh.add(f);
    }
    mesh.position.copy(from);
    this.scene.add(mesh);
    this.list.push({ kind: 'arrow', pos: from.clone(), vel: dir.multiplyScalar(speed), gravity: GRAVITY, dmg, exclude, skip, mesh, t: 0 });
    this.sfx?.play('arrow', from);
  }

  frost(from, target, { speed = 18, dmg = 8, exclude = null } = {}) {
    const dir = target.clone().sub(from).normalize();
    const mesh = new THREE.Mesh(FROST_GEO, FROST_MAT);
    mesh.position.copy(from);
    this.scene.add(mesh);
    this.list.push({ kind: 'frost', pos: from.clone(), vel: dir.multiplyScalar(speed), gravity: 0, dmg, exclude, mesh, t: 0 });
    this.sfx?.play('frost', from);
  }

  update(dt) {
    const { RAPIER, world } = this.physics;
    const p0 = new THREE.Vector3();
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const p1 = new THREE.Vector3();
    this.list = this.list.filter((s) => {
      s.t += dt;
      p0.copy(s.pos);
      s.vel.y -= s.gravity * dt;
      const step = s.vel.length() * dt;
      const dir = s.vel.clone().normalize();
      // the player first: a capsule test against this frame's flight
      const pl = this.player;
      if (pl.alive()) {
        pl.segment(a, b);
        if (segmentDistance(p0, p1.copy(p0).addScaledVector(dir, step), a, b) < pl.radius + 0.08) {
          pl.hurt(s.dmg, p0, dir.clone().multiplyScalar(s.kind === 'arrow' ? 1.5 : 1), { chill: s.kind === 'frost' ? 2.5 : 0, type: s.kind });
          this.end(s, p0, false);
          return false;
        }
      }
      const skip = s.skip;
      const hit = world.castRay(new RAPIER.Ray(p0, dir), step, true, undefined, undefined, s.exclude || undefined, undefined,
        skip ? (c) => c.userData?.building !== skip : undefined);
      if (hit) {
        const at = p0.clone().addScaledVector(dir, hit.timeOfImpact);
        const ch = hit.collider.userData?.character;
        if (ch && ch.team === 'village') ch.damage(s.dmg, { type: s.kind });
        this.end(s, at, !ch);
        return false;
      }
      s.pos.addScaledVector(dir, step);
      s.mesh.position.copy(s.pos);
      s.mesh.lookAt(_d.copy(s.pos).add(dir));
      if (s.kind === 'frost') {
        s.mesh.rotation.z += dt * 8;
        this.fx?.burst({ pos: s.pos, count: 2, color: ['#bfe9ff', '#7fd4ff'], speed: [0.2, 0.8], size: [0.2, 0.4], life: [0.3, 0.5], intensity: 2.2, drag: 2 });
      }
      if (s.t > 5) {
        this.end(s, s.pos, false);
        return false;
      }
      return true;
    });
    this.stuck = this.stuck.filter((s) => {
      s.life -= dt;
      if (s.life > 0) return true;
      this.scene.remove(s.mesh);
      return false;
    });
  }

  end(s, at, stick) {
    if (s.kind === 'arrow' && stick) {
      s.mesh.position.copy(at);
      this.stuck.push({ mesh: s.mesh, life: 6 });
      if (this.stuck.length > 30) this.scene.remove(this.stuck.shift().mesh);
      return;
    }
    this.scene.remove(s.mesh);
    if (s.kind === 'frost') this.fx?.burst({ pos: at, count: 26, color: ['#dff6ff', '#7fd4ff', '#ffffff'], speed: [2, 6], size: [0.15, 0.35], life: [0.3, 0.6], gravity: 6, intensity: 2.4 });
  }

  clear() {
    for (const s of this.list) this.scene.remove(s.mesh);
    for (const s of this.stuck) this.scene.remove(s.mesh);
    this.list = [];
    this.stuck = [];
  }
}
