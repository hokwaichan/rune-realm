// The five newer spells live a while in the world as fields: a wave rolling along the ground, a tornado,
// a black hole, a nuclear blast and the Void Collapse sphere. Each is a Field that Spells (spells.js) keeps
// in `fields`, updates every frame and disposes when it is done or the game is cleared. Fields push and
// pull raiders, corpses, props, loose building pieces and stone shards through forceAround; they never touch the player.
import * as THREE from 'three';
import { makeRippleMaterial, makeFlameMaterial, makeArcMaterial, releaseShader, radialDisc } from './shaders.js';
import { fxCount } from './chargefx.js';

/** At most this many bodies are pushed by one forceAround call (keeps a big field cheap). */
export const MAX_BODIES = 60;

const _p = new THREE.Vector3();

function addVel(body, v) {
  const l = body.linvel();
  body.setLinvel({ x: l.x + v.x, y: l.y + v.y, z: l.z + v.z }, true);
}

/**
 * For each living raider and loose corpse within `radius` of `center`, and each awake prop or loose
 * building piece within it (never the player, who is in none of these lists), calls `fn(pos, dist, thing)`;
 * a returned vector is added to that thing's velocity (m/s). `pos` is only valid during the call.
 * Returns how many were pushed (at most MAX_BODIES).
 */
export function forceAround(sp, center, radius, fn) {
  let n = 0;
  const visit = (pos, thing, apply, reach = radius) => {
    const d = pos.distanceTo(center);
    if (d > reach) return;
    const v = fn(pos, d, thing);
    if (!v) return;
    apply(v);
    n++;
  };
  if (sp.cast) {
    for (const c of sp.cast.list) {
      if (n >= MAX_BODIES) return n;
      if (c.alive && c.team === 'raider') visit(c.aimPoint, c, (v) => c.push(v), radius + c.radius);
    }
    for (const r of sp.cast.ragdolls) {
      if (n >= MAX_BODIES) return n;
      if (r.fade < 0) visit(_p.copy(r.position), r, (v) => r.push(v));
    }
  }
  if (sp.props) {
    for (const p of sp.props.list) {
      if (n >= MAX_BODIES) return n;
      if (p.alive) visit(sp.props.position(p, _p), p, (v) => addVel(p.body, v));
    }
  }
  for (const b of sp.buildings ?? []) {
    if (b.center && b.center.distanceTo(center) > b.radius + radius) continue;
    for (const part of b.parts.values()) {
      if (n >= MAX_BODIES) return n;
      if (!part.active || part.gone || part.fade >= 0 || !part.body) continue;
      visit(b.piecePosition(part.piece.id, _p), part, (v) => addVel(part.body, v));
    }
  }
  // the shards of shattered stone go with the rest of the debris
  sp.shatter?.forEachLive((body, pos) => {
    if (n < MAX_BODIES) visit(pos, body, (v) => addVel(body, v));
  });
  return n;
}

/** One spell's lasting presence in the world. Subclasses draw it and say what it does each frame. */
export class Field {
  /** @param sp Spells, @param aim { origin, dir, hand }, @param S the charged spell (scaledSpell) */
  constructor(sp, aim, S) {
    this.sp = sp;
    this.aim = aim;
    this.S = S;
    this.t = 0;
    this.objects = []; // added to the scene; removed on dispose
    this.mats = []; // shader materials; released on dispose
    this.touched = new WeakSet(); // things already hit once
  }

  /** Put a mesh in the scene, to be taken away when the field ends. */
  add(obj) {
    this.sp.scene?.add(obj);
    this.objects.push(obj);
    if (obj.material?.uniforms?.uTime) this.mats.push(obj.material);
    return obj;
  }

  groundAt(p) {
    return this.sp.heightAt ? this.sp.heightAt(p.x, p.z) : p.y;
  }

  /** Advance; false when the field is over. */
  update(dt) {
    this.t += dt;
    return false;
  }

  dispose() {
    for (const o of this.objects) this.sp.scene?.remove(o);
    for (const m of this.mats) releaseShader(m);
    this.objects = [];
    this.mats = [];
  }
}

// an upright sheet, bottom edge at y = 0, its crest curling forward (+z) and its ends trailing back
const WAVE_GEO = (() => {
  const g = new THREE.PlaneGeometry(1, 1, 20, 8).translate(0, 0.5, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    p.setZ(i, 0.45 * y * y - 0.5 * x * x);
  }
  g.computeVertexNormals();
  return g;
})();

/**
 * Water: a wall of sea-teal water starting 2 m ahead of the player and rolling along the ground at
 * S.speed for S.length. What it reaches is hit once: raiders hurt and carried along, corpses, props and
 * loose pieces swept with it; burning raiders and building fires it passes are put out.
 */
export class WaterWave extends Field {
  constructor(sp, aim, S) {
    super(sp, aim, S);
    const flat = aim.dir.clone().setY(0);
    if (flat.lengthSq() < 1e-4) flat.set(0, 0, -1);
    this.flat = flat.normalize();
    this.side = new THREE.Vector3(-this.flat.z, 0, this.flat.x);
    const o = sp.player?.cur ?? aim.origin;
    this.start = new THREE.Vector3(o.x, 0, o.z).addScaledVector(this.flat, 2);
    this.start.y = this.groundAt(this.start);
    this.dist = 0;
    this.front = this.start.clone();
    this.fade = 0;
    this.wall = this.add(new THREE.Mesh(WAVE_GEO, makeRippleMaterial('#2fd6c4', { bands: 3, speed: 1.4 })));
    this.crest = this.add(new THREE.Mesh(WAVE_GEO, makeRippleMaterial('#d8fffa', { bands: 6, speed: 3 })));
    this.place();
    sp.circles?.spawn('water', { pos: this.start, radius: Math.min(4.5, S.width * 0.5), life: 1.2, grow: 0.3, flash: 0.8, open: 0.12, speed: 3, glow: 1.2 });
    sp.sfx?.play('water', this.start, null, Math.min(2, Math.sqrt(S.s ?? 1)));
    sp.fx?.shake(S.tidal ? 0.25 : 0.1);
  }

  place() {
    const { S } = this;
    const grow = Math.min(1, this.t / 0.2);
    for (const [m, k] of [[this.wall, 1], [this.crest, 0.35]]) {
      m.position.copy(this.front);
      if (m === this.crest) m.position.y += S.height * 0.72 * grow;
      m.lookAt(m.position.clone().add(this.flat));
      m.scale.set(S.width * (0.6 + 0.4 * grow), S.height * k * grow + 0.01, S.height * k);
      m.material.uniforms.uFade.value = (1 - this.fade) * (m === this.crest ? 0.8 : 1);
    }
  }

  /** Is this point inside the rolling wall of water? */
  inWave(pos) {
    _w.subVectors(pos, this.start);
    const along = _w.dot(this.flat);
    const across = Math.abs(_w.dot(this.side));
    const up = pos.y - this.groundAt(pos);
    return along > this.dist - 2.2 && along < this.dist + 1 && across < this.S.width * 0.5 + 0.4 && up < this.S.height + 1.5;
  }

  update(dt) {
    this.t += dt;
    const { S, sp } = this;
    if (this.dist >= S.length) {
      this.fade += dt / 0.4;
      this.place();
      return this.fade < 1;
    }
    this.dist = Math.min(S.length, this.dist + S.speed * dt);
    this.front.copy(this.start).addScaledVector(this.flat, this.dist);
    this.front.y = this.groundAt(this.front);
    this.place();
    const push = (k) => this.flat.clone().multiplyScalar(S.force * k).setY(S.tidal ? 5 : 3);
    // raiders: hurt and carried along once; anyone burning in it is put out
    if (sp.cast) {
      for (const c of sp.cast.list) {
        if (!c.alive || !this.inWave(c.aimPoint)) continue;
        c.burning = 0;
        if (c.team !== 'raider' || this.touched.has(c)) continue;
        this.touched.add(c);
        c.damage(S.damage, { type: 'water', push: push(1) });
      }
    }
    // corpses, props and loose pieces swept with it
    forceAround(sp, this.front, S.width * 0.5 + 2.5, (pos, d, thing) => {
      if (this.touched.has(thing) || !this.inWave(pos)) return null;
      this.touched.add(thing);
      return push(0.8);
    });
    // building fires it passes
    const mid = this.front.clone().setY(this.front.y + S.height * 0.5);
    if (sp.fire?.extinguish(mid, S.width * 0.5 + 0.5)) sp.sfx?.play('steam', mid);
    // foam and spray along its foot
    if (sp.fx) {
      const n = fxCount(3, S.s ?? 1);
      for (let i = 0; i < n; i++) {
        const at = this.front.clone().addScaledVector(this.side, (Math.random() - 0.5) * S.width);
        at.y = this.groundAt(at) + Math.random() * S.height;
        sp.fx.burst({ pos: at, count: 1, dir: this.flat.clone().multiplyScalar(S.speed * 0.6).setY(2), speed: [0.5, 2],
          size: [0.12, 0.3], life: [0.35, 0.7], gravity: 9, drag: 0.8, color: ['#e8fffb', '#9ffff2', '#2fd6c4'], intensity: 1.4 });
      }
    }
    return true;
  }
}
const _w = new THREE.Vector3();

// ---------------------------------------------------------------- tornado (wind)

// an open funnel, narrow at the ground (y = 0) and wide at the top (y = 1)
const FUNNEL_GEO = new THREE.CylinderGeometry(1, 0.22, 1, 32, 10, true).translate(0, 0.5, 0);
const SPHERE_GEO = new THREE.IcosahedronGeometry(1, 3);
const DISC_GEO = radialDisc();

/** Where a spell aimed at the world lands: the crosshair's hit, no farther than `range`. */
function aimPoint(sp, aim, range) {
  if (sp.rayTarget && sp.physics) return sp.rayTarget(aim.origin, aim.dir, range).point;
  return aim.origin.clone().addScaledVector(aim.dir, range * 0.5);
}

function flatOf(dir) {
  const f = dir.clone().setY(0);
  if (f.lengthSq() < 1e-4) f.set(0, 0, -1);
  return f.normalize();
}

/**
 * Wind: a funnel of mint wind standing on the ground at the aim point for S.life seconds. Within its
 * reach it pulls raiders, corpses, props and loose pieces in, spins them round and lifts them; when it
 * dies it flings them out. From stage III it drifts along the aim.
 */
export class Tornado extends Field {
  constructor(sp, aim, S) {
    super(sp, aim, S);
    this.center = aimPoint(sp, aim, S.range);
    this.center.y = this.groundAt(this.center);
    this.flat = flatOf(aim.dir);
    this.tick = 0;
    this.fade = 0;
    this.funnels = [
      this.add(new THREE.Mesh(FUNNEL_GEO, makeRippleMaterial('#8dffb4', { bands: 4, speed: 2.5 }))),
      this.add(new THREE.Mesh(FUNNEL_GEO, makeRippleMaterial('#e6fff0', { bands: 7, speed: 4 }))),
    ];
    this.place(0);
    sp.circles?.spawn('wind', { pos: this.center, radius: S.radius * 1.3, life: S.life, grow: 0.2, flash: 0.6, open: 0.15, speed: 4, glow: 1.2 });
    sp.sfx?.play('wind', this.center, null, Math.min(2, Math.sqrt(S.s ?? 1)));
  }

  place(dt) {
    const { S } = this;
    const grow = Math.min(1, this.t / 0.35);
    const sway = Math.sin(this.t * 1.7) * 0.6;
    this.funnels.forEach((m, i) => {
      const k = i ? 0.7 : 1;
      m.position.copy(this.center);
      m.position.x += sway * 0.3;
      m.rotation.y += dt * (i ? -9 : 6);
      m.rotation.z = sway * 0.05;
      m.scale.set(S.radius * 0.8 * k * grow + 0.01, S.height * grow + 0.01, S.radius * 0.8 * k * grow + 0.01);
      m.material.uniforms.uFade.value = (1 - this.fade) * (i ? 0.7 : 0.9);
    });
  }

  update(dt) {
    this.t += dt;
    const { S, sp } = this;
    const reach = S.radius * 1.6;
    if (this.t >= S.life) {
      if (!this.flung) {
        // it dies: what it held is flung outward
        this.flung = true;
        forceAround(sp, this.center, reach, (pos) => {
          const out = _w.subVectors(pos, this.center).setY(0);
          if (out.lengthSq() < 1e-4) out.set(1, 0, 0);
          return out.normalize().multiplyScalar(S.pull * 1.2).setY(4);
        });
        sp.fx?.shockwave(this.center, reach, 0xb8ffd0);
      }
      this.fade += dt / 0.4;
      this.place(dt);
      return this.fade < 1;
    }
    if (S.roam) {
      this.center.addScaledVector(this.flat, 3.5 * dt);
      this.center.y = this.groundAt(this.center);
    }
    this.place(dt);
    const g = 9.81;
    forceAround(sp, this.center, reach, (pos, d, thing) => {
      const to = _w.subVectors(this.center, pos).setY(0);
      const h = to.length() || 1e-3;
      const k = Math.max(0, 1 - h / reach);
      to.divideScalar(h);
      const spin = new THREE.Vector3(-to.z, 0, to.x);
      const v = to.multiplyScalar(S.pull * k * dt * 1.5).addScaledVector(spin, S.pull * k * dt * 1.2);
      const up = pos.y - this.groundAt(pos);
      if (h < S.radius && up < S.height * 0.6) {
        v.y = (g + S.lift * 1.5) * dt * (0.4 + k);
        if (thing.grounded) v.y = 3; // a raider on its feet is plucked off the ground first
      }
      return v.clone();
    });
    this.tick -= dt;
    if (this.tick <= 0 && sp.cast) {
      this.tick = 0.5;
      for (const c of sp.cast.near(this.center, S.radius, 'raider')) {
        if (flatDist(c.aimPoint, this.center) < S.radius + c.radius) c.damage(S.damage * 0.5, { type: 'wind' });
      }
    }
    if (sp.fx && Math.random() < 0.7) {
      const a = Math.random() * Math.PI * 2;
      const r = S.radius * (0.4 + Math.random() * 0.6);
      sp.fx.smoke({ pos: this.center.clone().add(new THREE.Vector3(Math.cos(a) * r, 0.3, Math.sin(a) * r)), count: 1,
        color: ['#9a8e7c', '#b0a491', '#c8f5d8'], dir: new THREE.Vector3(-Math.sin(a) * 8, 3, Math.cos(a) * 8), speed: [0.5, 1.5],
        size: [0.8, 1.8], life: [0.6, 1.1], gravity: -2, drag: 1.2, opacity: 0.4 });
    }
    return true;
  }
}
const flatDist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

// ---------------------------------------------------------------- black hole (dark magic)

/**
 * Dark magic: a black sphere ringed in crimson with a swirling disc, hovering 2 m above the aim point for
 * S.life seconds. It drags raiders and debris in and hurts what it holds; at its end it collapses in a
 * burst that throws everything near it out.
 */
export class BlackHole extends Field {
  constructor(sp, aim, S) {
    super(sp, aim, S);
    this.center = aimPoint(sp, aim, S.range);
    this.center.y = this.groundAt(this.center) + 2;
    this.tick = 0;
    this.fade = 0;
    this.collapsed = false;
    this.core = this.add(new THREE.Mesh(SPHERE_GEO, new THREE.MeshBasicMaterial({ color: '#030005', fog: false })));
    this.rim = this.add(new THREE.Mesh(SPHERE_GEO, makeRippleMaterial('#ff2d55', { bands: 3, speed: -2 })));
    this.disc = this.add(new THREE.Mesh(DISC_GEO, makeRippleMaterial('#ff4d6d', { bands: 6, speed: -3 })));
    this.disc.rotation.set(0.35, 0, 0.2);
    this.place(0);
    const ground = this.center.clone().setY(this.center.y - 2);
    sp.circles?.spawn('dark', { pos: ground, radius: Math.min(S.radius, 9), life: S.life, grow: 0.15, flash: 0.6, open: 0.2, speed: 2, glow: 1.2 });
    sp.sfx?.play('dark', this.center, null, Math.min(2, Math.sqrt(S.s ?? 1)));
  }

  place(dt) {
    const grow = Math.min(1, this.t / 0.3) * (1 - this.fade);
    const size = 0.9 + 0.1 * Math.sin(this.t * 6);
    for (const m of this.objects) m.position.copy(this.center);
    this.core.scale.setScalar(size * grow + 0.01);
    this.rim.scale.setScalar(size * 1.25 * grow + 0.01);
    this.disc.rotation.y += dt * 2.5;
    this.disc.scale.set(this.S.radius * 0.45 * grow + 0.01, 1, this.S.radius * 0.45 * grow + 0.01);
  }

  collapse() {
    const { S, sp } = this;
    this.collapsed = true;
    const R = S.radius * 0.7;
    sp.hurtAround?.(this.center, R, S.power, S.burst, 'dark', false);
    forceAround(sp, this.center, R, (pos, d) => {
      const out = _w.subVectors(pos, this.center);
      if (out.lengthSq() < 1e-4) out.set(0, 1, 0);
      return out.normalize().multiplyScalar(S.power * (1 - d / R)).setY(S.power * 0.4);
    });
    for (const b of sp.buildings ?? []) {
      if (b.center && b.center.distanceTo(this.center) > b.radius + R) continue;
      const n = b.hit(this.center, R * 0.45, S.power * 0.5);
      if (n) sp.onBuildingHit?.(this.center, n);
    }
    sp.props?.hit(this.center, R, S.power);
    if (sp.fx) {
      sp.fx.blast(this.center, new THREE.Color(4, 0.4, 1), R * 0.6, 0.35);
      sp.fx.burst({ pos: this.center, count: 80, color: ['#ff2d55', '#ff8aa0', '#3a0010'], speed: [6, 16], size: [0.15, 0.4],
        life: [0.3, 0.7], drag: 2, intensity: 2.4 });
      sp.fx.flash(this.center, 0xff2d55, 120, 0.4);
      sp.fx.shockwave(this.center.clone().setY(this.groundAt(this.center)), R * 1.3, 0xff4d6d);
      sp.fx.shake(0.3);
    }
    sp.sfx?.play('explosion', this.center, null, 1.2);
  }

  update(dt) {
    this.t += dt;
    const { S, sp } = this;
    if (this.t >= S.life) {
      if (!this.collapsed) this.collapse();
      this.fade += dt / 0.25;
      this.place(dt);
      return this.fade < 1;
    }
    this.place(dt);
    forceAround(sp, this.center, S.radius, (pos, d) => {
      const to = _w.subVectors(this.center, pos);
      const k = 0.35 + 0.65 * (1 - d / S.radius);
      to.normalize();
      const v = to.multiplyScalar(S.pull * k * dt * 2);
      if (d < 4) v.y += 9.81 * dt * 0.9; // what it holds floats in its grip
      return v.clone();
    });
    this.tick -= dt;
    if (this.tick <= 0 && sp.cast) {
      this.tick = 0.5;
      for (const c of sp.cast.near(this.center, 2.5, 'raider')) c.damage(S.damage * 0.5, { type: 'dark' });
    }
    if (sp.fx && Math.random() < 0.8) {
      // motes spiralling in
      const off = new THREE.Vector3(Math.random() - 0.5, (Math.random() - 0.5) * 0.4, Math.random() - 0.5).normalize().multiplyScalar(S.radius * 0.6);
      const v = off.clone().multiplyScalar(-2.2).add(new THREE.Vector3(-off.z, 0, off.x).multiplyScalar(1.5));
      sp.fx.burst({ pos: this.center.clone().add(off), count: 2, dir: v, speed: [0, 0.2], size: [0.08, 0.2], life: [0.4, 0.5],
        drag: 0, color: ['#ff2d55', '#ff8aa0', '#5a0018'], intensity: 2 });
    }
    return true;
  }
}

// ---------------------------------------------------------------- nuclear blast

/**
 * Nuclear: a white-hot mote flies from the hand to the aim point (never nearer than S.safe from the
 * player, never farther than S.range), then: a blast of S.radius, a fireball, a shockwave along the ground,
 * and a mushroom cloud that rises and fades. It cannot reach the player: the safe distance is always
 * well outside the blast.
 */
export class NukeBlast extends Field {
  constructor(sp, aim, S) {
    super(sp, aim, S);
    const flat = flatOf(aim.dir);
    const me = sp.player?.cur ?? aim.origin;
    const hit = aimPoint(sp, aim, S.range);
    let h = flatDist(hit, me);
    const target = hit.clone();
    if (h < S.safe || h > S.range) {
      h = Math.min(S.range, Math.max(S.safe, h));
      target.set(me.x, 0, me.z).addScaledVector(flat, h);
    }
    target.y = this.groundAt(target);
    this.target = target;
    this.from = aim.hand.clone();
    this.flight = Math.max(0.35, this.from.distanceTo(target) / 75);
    this.mote = this.add(new THREE.Mesh(SPHERE_GEO, makeFlameMaterial({ hot: '#ffffff', mid: '#fff6a0', rim: '#ff8a10', boil: 0.4, speed: 3 })));
    this.mote.scale.setScalar(0.25);
    this.mote.position.copy(this.from);
    this.boomT = null;
    sp.circles?.spawn('nuke', { pos: target, radius: Math.min(S.radius, 18), life: this.flight + 0.4, grow: 0.2, flash: 1, open: 0.1, speed: 3, glow: 1.4 });
  }

  boom() {
    const { S, sp, target } = this;
    this.boomT = this.t;
    this.mote.visible = false;
    sp.explode?.(target.clone().setY(target.y + 0.5), { radius: S.radius, power: S.power, damage: S.damage, fire: true, hurtPlayer: 0 });
    // the bigger blast round the explosion: more fires, the shockwave, the cloud
    for (const b of sp.buildings ?? []) {
      if (b.center && b.center.distanceTo(target) < b.radius + S.radius) sp.fire?.ignite(b, b.center, S.radius * 0.5);
    }
    if (sp.fx) {
      sp.fx.shell(target.clone().setY(target.y + S.radius * 0.3), S.radius * 0.9, 1.3);
      sp.fx.shockwave(target, S.radius * 1.6, 0xfff38a);
      sp.fx.flash(target.clone().setY(target.y + 6), 0xfff6c0, 260, 0.9); // a light, not a white screen
      sp.fx.mushroom?.(target, S.cloud ?? 1);
      sp.fx.shake(0.9);
    }
    sp.sfx?.play('nuke', target, null, 2);
  }

  update(dt) {
    this.t += dt;
    if (this.boomT === null) {
      const k = Math.min(1, this.t / this.flight);
      this.mote.position.lerpVectors(this.from, this.target, k);
      this.mote.position.y += Math.sin(k * Math.PI) * 4; // a shallow arc
      this.mote.scale.setScalar(0.25 + 0.5 * k);
      this.sp.fx?.burst({ pos: this.mote.position.clone(), count: 2, speed: [0.2, 1], size: [0.1, 0.25], life: [0.2, 0.4],
        color: ['#ffffff', '#fff38a', '#ffb02e'], intensity: 3 });
      if (k >= 1) this.boom();
      return true;
    }
    return this.t - this.boomT < 0.2;
  }
}

// ---------------------------------------------------------------- void collapse

/**
 * Void Collapse: the blue and red orbs merge into a purple sphere that flies straight along the aim at
 * S.speed until S.range, through the ground and everything in its way: building pieces broken, raiders
 * inside it killed, props and corpses thrown. Nothing beside its path is touched.
 */
export class VoidSphere extends Field {
  constructor(sp, aim, S) {
    super(sp, aim, S);
    this.dir = aim.dir.clone().normalize();
    this.thrown = new WeakSet();
    // it forms 2.5 m out, so the sphere never fills the view
    this.start = aim.hand.clone().addScaledVector(this.dir, 2.5);
    this.pos = this.start.clone();
    this.dist = 0;
    this.fade = 0;
    this.core = this.add(new THREE.Mesh(SPHERE_GEO, makeArcMaterial('#c27cff', { flicker: 0 })));
    this.glow = this.add(new THREE.Mesh(SPHERE_GEO, makeRippleMaterial('#b45cff', { bands: 4, speed: -4 })));
    this.orbs = ['#4aa8ff', '#ff3b3b'].map((c) => this.add(new THREE.Mesh(SPHERE_GEO, makeArcMaterial(c, { flicker: 0 }))));
    this.place(0);
    if (sp.fx) {
      sp.fx.flash(this.pos, 0xb45cff, 90, 0.35);
      sp.fx.burst({ pos: this.pos.clone().addScaledVector(this.dir, 1), count: 40, color: ['#4aa8ff', '#ff3b3b', '#e2c2ff'], speed: [3, 9],
        size: [0.08, 0.2], life: [0.2, 0.4], drag: 3, intensity: 2.6 });
      sp.fx.shake(0.15);
    }
    sp.sfx?.play('void', this.pos, null, Math.min(2, Math.sqrt(S.s ?? 1)));
  }

  place(dt) {
    // small as it leaves the hand, full size a few metres out, so it never fills the view
    const R = this.S.radius * Math.min(1, 0.12 + this.dist / 12) * (1 - this.fade);
    this.core.position.copy(this.pos);
    this.glow.position.copy(this.pos);
    this.core.scale.setScalar(R * 0.75 + 0.01);
    this.glow.scale.setScalar(R * 1.1 + 0.01);
    const side = new THREE.Vector3(-this.dir.z, 0, this.dir.x);
    if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
    side.normalize();
    const up = new THREE.Vector3().crossVectors(side, this.dir);
    this.orbs.forEach((m, i) => {
      const a = this.t * 14 + i * Math.PI;
      m.position.copy(this.pos).addScaledVector(side, Math.cos(a) * R * 0.9).addScaledVector(up, Math.sin(a) * R * 0.9);
      m.scale.setScalar(R * 0.25 + 0.01);
    });
  }

  update(dt) {
    this.t += dt;
    const { S, sp } = this;
    if (this.dist >= S.range) {
      this.fade += dt / 0.3;
      this.place(dt);
      return this.fade < 1;
    }
    // move in short steps so nothing is skipped at speed
    const total = Math.min(S.range - this.dist, S.speed * dt);
    const steps = Math.max(1, Math.ceil(total / (S.radius * 0.8)));
    for (let i = 0; i < steps; i++) {
      this.dist += total / steps;
      this.pos.copy(this.start).addScaledVector(this.dir, this.dist);
      this.wreck();
    }
    this.place(dt);
    if (sp.fx) {
      sp.fx.burst({ pos: this.pos.clone(), count: 3, speed: [0.5, 2], size: [0.1, 0.3], life: [0.25, 0.5], jitter: S.radius * 0.6,
        color: ['#b45cff', '#4aa8ff', '#ff3b3b', '#f0dcff'], intensity: 2.4, drag: 1 });
    }
    return true;
  }

  /** Everything inside the sphere right now. */
  wreck() {
    const { S, sp, pos } = this;
    const R = S.radius;
    if (sp.cast) {
      for (const c of sp.cast.list) {
        if (!c.alive || c.team !== 'raider' || this.touched.has(c)) continue;
        if (c.aimPoint.distanceTo(pos) > R + c.radius) continue;
        this.touched.add(c);
        c.damage(S.damage, { type: 'void', push: this.dir.clone().multiplyScalar(S.power * 0.4).setY(5) });
      }
    }
    // corpses, props and loose pieces (living raiders are hit above, only once inside the sphere)
    forceAround(sp, pos, R + 0.5, (p, d, thing) => {
      if (thing.alive && thing.team || this.thrown.has(thing)) return null;
      this.thrown.add(thing);
      return this.dir.clone().multiplyScalar(S.power * 0.5).setY(4);
    });
    for (const b of sp.buildings ?? []) {
      if (b.center && b.center.distanceTo(pos) > b.radius + R) continue;
      const n = b.hit(pos, R * 1.2, S.power);
      if (n) sp.onBuildingHit?.(pos, n);
    }
    sp.props?.hit(pos, R + 0.3, S.power);
  }
}

const KINDS = { water: WaterWave, wind: Tornado, dark: BlackHole, nuke: NukeBlast, void: VoidSphere };

/** The field for a spell by name (an inert one, over at once, for a name with no field yet). */
export function makeField(sp, name, aim, S) {
  const K = KINDS[name] ?? Field;
  return new K(sp, aim, S);
}
