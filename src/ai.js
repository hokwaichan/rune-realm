// What everyone wants to do. Each brain sets c.desired (horizontal m/s), c.face, c.action and
// c.attackT, and deals its own hits. `ctx` is the world as the brains see it (see makeBrains).
import * as THREE from 'three';
import { riverZ, SQUARE, CAMP } from './terrain.js';

const rand = (a, b) => a + Math.random() * (b - a);
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

/** Ground walkers cross the river on the bridge: the next point to head for on the way to `to`. */
export function routeVia(from, to) {
  const side = (p) => Math.sign(p.z - riverZ(p.x));
  const far = (p) => Math.abs(p.z - riverZ(p.x)) > 9;
  const onBridge = Math.abs(from.x) < 2.5 && Math.abs(from.z) < 12;
  const exitZ = Math.sign(to.z - riverZ(to.x)) * 13;
  if (onBridge && far(to)) return new THREE.Vector3(0, to.y, exitZ); // walk off the end, not over the rail
  if (!far(to) || side(from) === side(to)) return to;
  if (!far(from)) return to; // already in the water: wade out toward the target
  const entryZ = side(from) * 13;
  // walk to the near end of the bridge first, then across
  if (Math.hypot(from.x, from.z - entryZ) > 2.5) return new THREE.Vector3(0, to.y, entryZ);
  return new THREE.Vector3(0, to.y, exitZ);
}

/** Head for a point at `speed`, crossing on the bridge and sidestepping when stuck. */
function walkTo(c, target, speed, dt) {
  const b = c.brain;
  const wp = c.def.fly ? target : routeVia(c.pos, target);
  _v.set(wp.x - c.pos.x, 0, wp.z - c.pos.z);
  const d = _v.length();
  if (d < 0.05) {
    c.desired.set(0, 0, 0);
    return d;
  }
  _v.multiplyScalar(speed / d);
  // stuck: little progress for 0.7 s → turn aside for a second
  b.stuckT = (b.stuckT ?? 0) + dt;
  if (b.stuckT > 0.7) {
    const moved = b.lastPos ? flat(b.lastPos, c.pos) : 99;
    const nearBridge = Math.abs(c.pos.x) < 4 && Math.abs(c.pos.z) < 15;
    if (moved < speed * 0.7 * 0.25 && d > 1.5) {
      // never sidestep off the bridge; anywhere else turn aside for a moment
      if (!nearBridge) {
        b.side = (b.side ?? (Math.random() < 0.5 ? 1 : -1)) * -1;
        b.sideT = 1.1;
      }
      // hop over rubble now and then; scramble up the bank when stuck in the river
      if (c.grounded && (c.inWater || Math.random() < 0.3)) c.vel.y = c.inWater ? 6 : 4.5;
    }
    b.stuckT = 0;
    b.lastPos = (b.lastPos || new THREE.Vector3()).copy(c.pos);
  }
  if (b.sideT > 0) {
    b.sideT -= dt;
    _v.applyAxisAngle(_w.set(0, 1, 0), b.side * 1.25);
  }
  c.desired.copy(_v);
  return d;
}

function stop(c) {
  c.desired.set(0, 0, 0);
}

function faceToward(c, p) {
  c.face = Math.atan2(p.x - c.pos.x, p.z - c.pos.z);
}

/** Run an attack animation; `hit()` fires once at `at` (0..1). Returns true while busy. */
function attack(c, dt, secs, at, hit) {
  if (c.attackT < 0) return false;
  const before = c.attackT;
  c.attackT += dt / secs;
  if (before < at && c.attackT >= at) hit();
  if (c.attackT >= 1) {
    c.attackT = -1;
    c.brain.cooldown = c.brain.every;
    return false;
  }
  return true;
}

/** Houses still mostly standing (raiders and golems wreck them when nobody is around). */
function nearestHouse(ctx, p, skip = null) {
  let best = null;
  let bd = Infinity;
  for (const b of ctx.village.buildings) {
    if (b.kind !== 'house' || b.removed.size > 0.6 * b.parts.size || skip?.has(b)) continue;
    const d = flat(b.center, p);
    if (d < bd) {
      bd = d;
      best = b;
    }
  }
  return best;
}

function nearest(list, p, maxD = Infinity) {
  let best = null;
  let bd = maxD;
  for (const c of list) {
    const d = flat(c.pos, p);
    if (d < bd) {
      bd = d;
      best = c;
    }
  }
  return best;
}

/**
 * Who a melee raider goes for: the player when close, else a villager, else a house.
 * Returns { kind: 'player'|'villager'|'house', pos, ref, reach }.
 */
function pickTarget(c, ctx, playerRange) {
  const pl = ctx.player;
  if (pl.alive() && flat(pl.pos, c.pos) < playerRange) return { kind: 'player', pos: pl.pos, ref: pl, reach: 0.35 };
  const v = nearest(ctx.cast.living('village'), c.pos, 24);
  if (v) return { kind: 'villager', pos: v.pos, ref: v, reach: v.radius };
  const h = nearestHouse(ctx, c.pos, c.brain.raided);
  if (h) {
    // break in at the front door
    const door = new THREE.Vector3(0, 0, (h.meta?.d ?? 3.5) / 2 + 0.75).applyMatrix4(h.matrix);
    return { kind: 'house', pos: door, ref: h, reach: 0.4 };
  }
  if (pl.alive()) return { kind: 'player', pos: pl.pos, ref: pl, reach: 0.35 };
  return null;
}

/** A melee blow landing: on the player, a villager or a house. */
function strike(c, ctx, t, dmg) {
  const fwd = _v.set(Math.sin(c.heading), 0, Math.cos(c.heading));
  const range = c.def.melee.range + t.reach + 0.6;
  if (t.kind === 'player') {
    if (flat(t.ref.pos, c.pos) <= range) t.ref.hurt(dmg, c.aimPoint, fwd.clone().multiplyScalar(3 * (c.def.weight ?? 1) ** 0.5).setY(1.5), { type: 'melee' });
  } else if (t.kind === 'villager') {
    if (t.ref.alive && flat(t.ref.pos, c.pos) <= range) t.ref.damage(dmg, { push: fwd.clone().multiplyScalar(3).setY(1.5), type: 'melee' });
  } else if (t.kind === 'house') {
    const at = c.pos.clone().addScaledVector(fwd, 1.0 * c.scale).setY(c.pos.y + 1.1 * c.scale);
    const n = t.ref.hit(at, 1.5 * c.scale, c.kind === 'golem' ? 12 : 8);
    if (n) ctx.onBuildingHit?.(at, n);
    // three blows that break nothing more: this house is done, go find another
    const b = c.brain;
    b.idleBlows = n ? 0 : (b.idleBlows ?? 0) + 1;
    if (b.idleBlows >= 3) {
      (b.raided ??= new Set()).add(t.ref);
      b.idleBlows = 0;
      b.retarget = 0;
    }
    if (c.kind === 'raider' && Math.random() < 0.35) ctx.ignite?.(t.ref, at, 2); // raiders put houses to the torch
    ctx.fx?.smoke({ pos: at, count: 6, color: ['#9a8e7c', '#7f7464'], speed: [0.5, 2], size: [0.5, 1], life: [0.8, 1.4], gravity: -0.5, drag: 1.5, opacity: 0.5 });
  }
  ctx.sfx?.play(t.kind === 'house' ? 'thud' : 'swing', c.aimPoint);
}

// ---------------------------------------------------------------- brains

function melee(ctx, { playerRange = 30, swing = 0.75 } = {}) {
  return (c, dt) => {
    const b = c.brain;
    b.every ??= c.def.melee.every;
    b.cooldown = Math.max(0, (b.cooldown ?? rand(0, 0.6)) - dt);
    if (c.kind === 'golem' && c.inWater) c.damage(12 * dt, { type: 'water' });
    // keep the chosen target a while so they don't dither
    b.retarget = (b.retarget ?? 0) - dt;
    if (!b.target || b.retarget <= 0 || (b.target.kind !== 'house' && !(b.target.ref.alive === true || (b.target.kind === 'player' && ctx.player.alive())))) {
      b.target = pickTarget(c, ctx, playerRange);
      b.retarget = 1.0;
    }
    const t = b.target;
    if (!t) {
      stop(c);
      c.action = 'idle';
      return;
    }
    // goblins dodge in from the side, and run when hurt
    if (c.kind === 'goblin') {
      b.fleeCd = Math.max(0, (b.fleeCd ?? 0) - dt);
      if (c.hp < c.maxHp * c.def.flee && b.fleeCd <= 0 && !(b.fleeT > 0)) {
        b.fleeT = 4;
        b.fleeCd = 12;
      }
      if (b.fleeT > 0) {
        b.fleeT -= dt;
        const away = _w.subVectors(c.pos, ctx.player.pos).setY(0).normalize().multiplyScalar(12).add(c.pos);
        walkTo(c, away, c.def.speed * 1.1, dt);
        c.action = 'flee';
        c.attackT = -1;
        return;
      }
    }
    if (attack(c, dt, c.kind === 'golem' ? 1.1 : swing, 0.6, () => {
      if (c.def.melee.slam) slam(c, ctx);
      else strike(c, ctx, t, c.def.melee.dmg);
    })) {
      stop(c);
      faceToward(c, t.pos);
      return;
    }
    const d = flat(t.pos, c.pos);
    const reach = t.kind === 'house' ? 0.6 : c.def.melee.range + t.reach; // at a door: step right up to it
    if (d <= reach || (t.kind === 'house' && d <= reach + 1.5 && (c.moved ?? 1) < 0.004)) {
      stop(c);
      faceToward(c, t.pos);
      c.action = c.def.melee.slam ? 'slam' : 'swing';
      if (b.cooldown <= 0) c.attackT = 0;
      return;
    }
    let goal = t.pos;
    if (c.kind === 'goblin' && d > 7) {
      // flank: aim for a point beside the target, on this goblin's side
      const s = c.id % 2 ? 1 : -1;
      _w.subVectors(t.pos, c.pos).setY(0).normalize();
      goal = _v.set(t.pos.x - _w.z * 6 * s, t.pos.y, t.pos.z + _w.x * 6 * s);
      if (flat(goal, c.pos) < 2) goal = t.pos;
      goal = goal.clone();
    }
    walkTo(c, goal, c.def.speed, dt);
    c.action = 'walk';
    // golems shoulder through walls in their way
    if (c.kind === 'golem') {
      b.bash = (b.bash ?? 0) - dt;
      if (b.bash <= 0 && (c.moved ?? 1) < 0.01) {
        b.bash = 1.2;
        const at = c.pos.clone().add(_w.set(Math.sin(c.heading) * 1.6, 1.4, Math.cos(c.heading) * 1.6));
        for (const bld of ctx.village.buildings) {
          if (bld.center.distanceTo(at) > bld.radius + 2) continue;
          const n = bld.hit(at, 2, 10);
          if (n) ctx.onBuildingHit?.(at, n);
        }
      }
    }
  };
}

function slam(c, ctx) {
  const R = c.def.melee.slam;
  const at = c.pos.clone().add(_w.set(Math.sin(c.heading) * 1.4, 0.2, Math.cos(c.heading) * 1.4));
  const pl = ctx.player;
  if (pl.alive() && flat(pl.pos, at) < R + 0.5) {
    const away = _v.subVectors(pl.pos, at).setY(0).normalize().multiplyScalar(9).setY(5);
    pl.hurt(c.def.melee.dmg, at, away, { type: 'slam' });
  }
  for (const v of ctx.cast.near(at, R, 'village')) v.damage(c.def.melee.dmg, { push: _v.subVectors(v.pos, at).setY(0).normalize().multiplyScalar(7).setY(5), type: 'melee' });
  for (const b of ctx.village.buildings) {
    if (b.center.distanceTo(at) > b.radius + R) continue;
    const n = b.hit(at.clone().setY(at.y + 1), R, 11);
    if (n) ctx.onBuildingHit?.(at, n);
  }
  ctx.fx?.smoke({ pos: at, count: 22, color: ['#8a7d6a', '#a09380', '#6e6354'], speed: [2, 6], size: [0.8, 1.8], life: [0.8, 1.6], gravity: -0.4, drag: 2, opacity: 0.6, jitter: 0.8 });
  ctx.fx?.ring(at.clone().setY(at.y + 0.1), 0xc8a878, R * 1.2, 0.45);
  if (pl.alive() && flat(pl.pos, at) < 14) ctx.fx?.shake(0.25);
  ctx.sfx?.play('slam', at);
}

function archer(ctx) {
  return (c, dt) => {
    const b = c.brain;
    const pl = ctx.player;
    b.cooldown = Math.max(0, (b.cooldown ?? rand(0.5, 1.5)) - dt);
    b.every = c.def.ranged.every;
    // climbing the ladder
    if (c.climbing) {
      c.action = 'climb';
      stop(c);
      if (c.climbing.done) {
        c.climbing = null;
        c.grounded = false;
        b.perched = b.perch;
      }
      return;
    }
    if (b.perched && !ctx.village.perchStanding(b.perched)) {
      b.perched.taken = null;
      b.perched = null;
      b.perch = null;
    }
    // find a tower to shoot from
    if (!b.perched && !b.perch && (b.lookT = (b.lookT ?? 0) - dt) <= 0) {
      b.lookT = 2;
      let best = null;
      let bd = 70;
      for (const p of ctx.village.perches) {
        if (p.taken || !ctx.village.perchStanding(p)) continue;
        const d = flat(p.base, c.pos);
        if (d < bd) {
          bd = d;
          best = p;
        }
      }
      if (best) {
        best.taken = c;
        b.perch = best;
      }
    }
    if (b.perch && !b.perched) {
      const d = walkTo(c, b.perch.base, c.def.speed, dt);
      c.action = 'walk';
      if (d < 1.2) {
        c.climbing = { from: c.pos.clone(), to: b.perch.pos.clone(), t: 0, time: 2.4 };
        stop(c);
      }
      return;
    }
    if (!pl.alive()) {
      stop(c);
      c.action = 'idle';
      return;
    }
    const d = flat(pl.pos, c.pos);
    faceToward(c, pl.pos);
    if (attack(c, dt, 0.95, 0.95, () => {
      const from = c.aimPoint.clone().add(_v.set(Math.sin(c.heading) * 0.5, 0.15, Math.cos(c.heading) * 0.5));
      ctx.projectiles.arrow(from, pl.chest, { speed: c.def.ranged.speed, dmg: c.def.ranged.dmg, exclude: c.collider, skip: b.perched?.b });
    })) {
      stop(c);
      c.action = 'draw';
      return;
    }
    if (!b.perched) {
      // on the ground: keep 16–30 m away
      if (d > 30) walkTo(c, pl.pos, c.def.speed, dt);
      else if (d < 16) walkTo(c, _w.subVectors(c.pos, pl.pos).setY(0).normalize().multiplyScalar(6).add(c.pos), c.def.speed, dt);
      else stop(c);
    } else stop(c);
    c.action = c.desired.lengthSq() > 0.1 ? 'walk' : 'idle';
    // from a tower, shots clear its own railing (the archer leans over it)
    if (b.cooldown <= 0 && d < c.def.ranged.range && ctx.los(c.aimPoint, pl.chest, c.collider, b.perched?.b)) {
      c.attackT = 0;
      c.action = 'draw';
    }
  };
}

function hexer(ctx) {
  return (c, dt) => {
    const b = c.brain;
    const pl = ctx.player;
    const F = c.def.frost;
    b.every = F.every;
    b.cooldown = Math.max(0, (b.cooldown ?? rand(1, 2)) - dt);
    b.ward = (b.ward ?? rand(1, 3)) - dt;
    // ward the most hurt ally nearby
    if (b.ward <= 0) {
      b.ward = c.def.shield.every;
      let best = null;
      let worst = 1.01;
      for (const a of ctx.cast.near(c.aimPoint, c.def.shield.range, 'raider')) {
        if (a.shield > 0 || a.kind === 'bat') continue;
        const r = a.hp / a.maxHp;
        if (r < worst) {
          worst = r;
          best = a;
        }
      }
      if (best) {
        best.shield = c.def.shield.amount;
        best.shieldTime = c.def.shield.time;
        ctx.fx?.burst({ pos: best.aimPoint, count: 30, color: ['#9fe0ff', '#d0f4ff', '#6fb8ff'], speed: [1, 4], size: [0.2, 0.45], life: [0.4, 0.8], intensity: 2.5 });
        ctx.sfx?.play('ward', best.aimPoint);
      }
    }
    if (attack(c, dt, 0.6, 0.7, () => {
      const from = c.aimPoint.clone().add(_v.set(Math.sin(c.heading) * 0.6, 0.6, Math.cos(c.heading) * 0.6));
      ctx.projectiles.frost(from, pl.chest, { speed: F.speed, dmg: F.dmg, exclude: c.collider });
    })) {
      stop(c);
      c.action = 'cast';
      faceToward(c, pl.pos);
      return;
    }
    if (!pl.alive()) {
      walkTo(c, ctx.village.raiderSpawn, c.def.speed, dt);
      c.action = 'walk';
      return;
    }
    const d = flat(pl.pos, c.pos);
    // keep 14–20 m from the player, but close in from far away
    if (d > 20) walkTo(c, pl.pos, c.def.speed, dt);
    else if (d < 14) walkTo(c, _w.subVectors(c.pos, pl.pos).setY(0).normalize().multiplyScalar(6).add(c.pos), c.def.speed, dt);
    else stop(c);
    faceToward(c, pl.pos);
    c.action = c.desired.lengthSq() > 0.1 ? 'walk' : 'idle';
    if (b.cooldown <= 0 && d < F.range && ctx.los(c.aimPoint, pl.chest, c.collider)) c.attackT = 0;
  };
}

function bat(ctx) {
  return (c, dt) => {
    const b = c.brain;
    const pl = ctx.player;
    b.a = (b.a ?? rand(0, 6.28)) + dt * 0.9;
    b.diveIn = (b.diveIn ?? rand(2, 4)) - dt;
    const center = pl.alive() ? pl.pos : ctx.village.raiderSpawn;
    if (b.mode === 'dive' && pl.alive()) {
      _v.subVectors(pl.chest, c.pos);
      const d = _v.length();
      c.desired.copy(_v.normalize().multiplyScalar(c.def.speed * 1.35));
      if (d < c.def.melee.range) {
        pl.hurt(c.def.melee.dmg, c.pos, _v.clone().multiplyScalar(2).setY(0.5), { type: 'bat' });
        ctx.sfx?.play('screech', c.pos);
        b.mode = 'up';
        b.upT = 1.4;
      }
      if (b.diveT !== undefined && (b.diveT -= dt) <= 0) b.mode = 'up';
      return;
    }
    if (b.mode === 'up') {
      b.upT -= dt;
      c.desired.set(Math.cos(b.a) * c.def.speed, 4, Math.sin(b.a) * c.def.speed);
      if (b.upT <= 0) b.mode = 'circle';
      return;
    }
    // circle above the target, bobbing
    const goal = _w.set(center.x + Math.cos(b.a) * 7, center.y + 4.5 + Math.sin(b.a * 2.3) * 0.8, center.z + Math.sin(b.a) * 7);
    _v.subVectors(goal, c.pos);
    const len = _v.length();
    c.desired.copy(_v).multiplyScalar(Math.min(c.def.speed, len * 1.5) / Math.max(len, 0.01));
    if (b.diveIn <= 0 && pl.alive() && flat(pl.pos, c.pos) < 14) {
      b.mode = 'dive';
      b.diveT = 2.5;
      b.diveIn = rand(3, 5);
    }
  };
}

// ---------------------------------------------------------------- villagers

/** Where a villager works: just outside the front door of their building. */
export function workSpot(building) {
  const d = building.meta?.d ?? 3.5;
  return new THREE.Vector3(rand(-1, 1), 0, d / 2 + 1.4).applyMatrix4(building.matrix);
}

function villager(ctx) {
  return (c, dt) => {
    const b = c.brain;
    b.scan = (b.scan ?? 0) - dt;
    if (b.scan <= 0) {
      b.scan = 0.25;
      // danger: raiders close by, a fresh blast, or burning
      let danger = null;
      const r = nearest(ctx.cast.living('raider'), c.pos, 13);
      if (r) danger = r.pos;
      for (const bl of ctx.blasts) if (ctx.time() - bl.t < 2.5 && flat(bl.p, c.pos) < 16) danger = bl.p;
      if (c.burning > 0 || c.hurtFlash > 0) danger = danger || c.pos.clone().add(_v.set(rand(-1, 1), 0, rand(-1, 1)));
      if (danger) {
        b.fleeT = rand(5, 7);
        // away from the danger, leaning toward the camp
        const away = _v.subVectors(c.pos, danger).setY(0).normalize();
        const camp = _w.set(CAMP.x - c.pos.x, 0, CAMP.z - c.pos.z).normalize();
        b.fleeTo = c.pos.clone().addScaledVector(away.add(camp.multiplyScalar(0.6)).normalize(), 18);
      }
    }
    if (b.fleeT > 0) {
      b.fleeT -= dt;
      walkTo(c, b.fleeTo, c.def.run, dt);
      c.action = 'flee';
      return;
    }
    // daily round: work at their door, then a stroll to the square
    b.taskT = (b.taskT ?? rand(0, 20)) - dt;
    if (b.taskT <= 0 || !b.task) {
      b.task = b.task === 'work' ? 'stroll' : 'work';
      b.taskT = b.task === 'work' ? rand(18, 35) : rand(12, 22);
      const home = c.opts.home;
      if (b.task === 'work' && home && home.removed.size < 0.5 * home.parts.size) b.goal = workSpot(home);
      else {
        b.task = 'stroll';
        const a = rand(0, Math.PI * 2);
        b.goal = new THREE.Vector3(SQUARE.x + Math.cos(a) * rand(2, 8), 0, SQUARE.z + Math.sin(a) * rand(2, 8));
      }
    }
    const d = walkTo(c, b.goal, c.def.speed, dt);
    if (d < 0.8) {
      stop(c);
      if (b.task === 'work' && c.opts.home) {
        faceToward(c, c.opts.home.center);
        c.action = c.opts.trade && c.opts.trade !== 'house' ? 'work' : 'idle';
      } else {
        c.action = 'talk';
      }
    } else c.action = 'walk';
  };
}

/**
 * @param ctx.player      { pos, chest, alive(), hurt(dmg, from, push, extra) }
 * @param ctx.cast        Cast
 * @param ctx.village     Village
 * @param ctx.projectiles Projectiles
 * @param ctx.blasts      [{p, t}] recent explosions
 * @param ctx.time        () => seconds
 * @param ctx.los         (from, to, excludeCollider, skipBuilding) => clear line of sight?
 */
export function makeBrains(ctx) {
  return {
    villager: villager(ctx),
    raider: melee(ctx, { playerRange: 30 }),
    goblin: melee(ctx, { playerRange: 45, swing: 0.5 }),
    golem: melee(ctx, { playerRange: 26 }),
    archer: archer(ctx),
    hexer: hexer(ctx),
    bat: bat(ctx),
  };
}
