// Game rules with no rendering or physics in them: spell numbers, the player's health and mana,
// aiming helpers, and when waves come and what is in them.
import * as THREE from 'three';

/**
 * The nine spells. Keys 1–9 or a held hand sign cast them (two signs, `orb` and `triangle`, take both hands).
 * Base numbers are the uncharged spell before `POWER`; `minMana` is what an ultimate needs before it will
 * start charging; `chargeRate` scales how fast it charges (1 = normal).
 */
export const SPELLS = {
  fire: { key: 1, pose: 'fist', label: 'Fireball', cost: 15, cooldown: 0.35, color: '#ff8a3d',
    speed: 38, life: 2.5, radius: 4.5, power: 14, damage: 55 },
  lightning: { key: 2, pose: 'gun', label: 'Chain Lightning', cost: 25, cooldown: 0.8, color: '#7fd4ff',
    range: 70, chain: 3, chainRange: 10, damage: 40, power: 6 },
  spikes: { key: 3, pose: 'claw', label: 'Earth Spikes', cost: 30, cooldown: 1.2, color: '#e0a96a',
    range: 45, radius: 3.2, lift: 13, damage: 30, power: 13 },
  push: { key: 4, pose: 'palm', label: 'Force Push', cost: 20, cooldown: 0.6, color: '#c9b8ff',
    length: 8, angle: 50, force: 15, damage: 8, power: 9 },
  water: { key: 5, pose: 'orb', label: 'Water Wave', cost: 30, cooldown: 1.2, color: '#2fd6c4',
    width: 7, height: 2.2, length: 30, speed: 16, force: 14, damage: 25 },
  wind: { key: 6, pose: 'point', label: 'Tornado', cost: 35, cooldown: 1.5, color: '#8dffb4',
    range: 50, radius: 4, height: 12, life: 4, pull: 10, lift: 9, damage: 12 },
  dark: { key: 7, pose: 'horns', label: 'Black Hole', cost: 40, cooldown: 2, color: '#ff2d55',
    range: 45, radius: 9, pull: 12, life: 3.5, damage: 30, burst: 60, power: 12 },
  nuke: { key: 8, pose: 'triangle', label: 'Nuclear Blast', cost: 80, cooldown: 10, color: '#f4ff4a', minMana: 140,
    chargeRate: 0.5, radius: 14, power: 40, damage: 300, range: 90, safe: 30, cloud: 1 },
  void: { key: 9, pose: 'cross', label: 'Void Collapse', cost: 60, cooldown: 7, color: '#b45cff', minMana: 110,
    radius: 1.6, range: 70, speed: 45, damage: 500, power: 40 },
};
export const SPELL_ORDER = ['fire', 'lightning', 'spikes', 'push', 'water', 'wind', 'dark', 'nuke', 'void'];
export const POSE_SPELL = Object.fromEntries(SPELL_ORDER.map((k) => [SPELLS[k].pose, k]));
/** Signs made with both hands. */
export const TWO_HAND_POSES = new Set(['orb', 'triangle']);
/** Every spell's damage, power and force are this many times their base numbers. */
export const POWER = 1.5;

/**
 * Charging a spell: hold its pose or key and it grows; let go and it fires. `rate` is charge per
 * second; mana drains `drainBase·(1 + c)` per second; `grace` hides tracker flicker before a lost pose
 * counts as a release; nothing arms for `rearm` s after a release; a pose must be held `armHold` s to
 * arm; size grows `sizePerC` per charge level; physics and damage stop growing at `physCap`×; a two-hand
 * sign may take over a one-hand charge younger than `takeover` s.
 */
export const CHARGE = { rate: 1, drainBase: 8, grace: 0.12, rearm: 0.4, armHold: 0.25, sizePerC: 0.6, physCap: 4, takeover: 1 };

/** Charge stage I–IV (1..4) for charge level c. */
export const stageOf = (c) => Math.min(4, Math.floor(c) + 1);

/** Mana per second while charging at level c. */
export const drainRate = (c) => CHARGE.drainBase * (1 + c);

/**
 * A spell's numbers at charge level c. `s` is the size factor (looks; keeps growing), `sp` the same
 * capped at physCap for physics and damage, and `cp` the charge level that capped size stands for.
 * c = 0 gives the base spell, made `POWER`× as strong.
 */
export function scaledSpell(name, c = 0) {
  const base = SPELLS[name];
  const s = 1 + CHARGE.sizePerC * c;
  const sp = Math.min(s, CHARGE.physCap);
  const cp = (sp - 1) / CHARGE.sizePerC;
  const stage = stageOf(c);
  const out = { ...base, c, s, sp, stage };
  if (name === 'fire') {
    Object.assign(out, {
      radius: base.radius * sp, power: base.power * sp, damage: base.damage * sp,
      speed: base.speed / Math.sqrt(sp), life: base.life * Math.sqrt(sp), ballScale: s, whirl: stage >= 3,
    });
  } else if (name === 'lightning') {
    Object.assign(out, {
      chain: base.chain + Math.floor(2 * cp + 1e-9), damage: base.damage * sp, power: base.power * sp,
      chainRange: base.chainRange * (1 + 0.3 * cp), storm: stage >= 3,
    });
  } else if (name === 'spikes') {
    Object.assign(out, {
      radius: base.radius * sp, count: Math.min(60, Math.round(11 * sp * sp)), lift: base.lift * Math.sqrt(sp),
      damage: base.damage * sp, power: base.power * sp, rings: stage >= 3 ? 3 : stage >= 2 ? 2 : 1,
    });
  } else if (name === 'push') {
    Object.assign(out, {
      length: base.length * sp, force: base.force * sp, power: base.power * sp, damage: base.damage * sp,
      angle: Math.min(90, base.angle + 10 * cp), circle: stage >= 3,
    });
  } else if (name === 'water') {
    Object.assign(out, {
      width: base.width * sp, height: base.height * Math.sqrt(sp), length: base.length * Math.sqrt(sp),
      force: base.force * sp, damage: base.damage * sp, tidal: stage >= 4,
    });
  } else if (name === 'wind') {
    Object.assign(out, {
      radius: base.radius * Math.sqrt(sp), height: base.height * Math.sqrt(sp), life: base.life * (1 + 0.35 * cp),
      pull: base.pull * sp, lift: base.lift * Math.sqrt(sp), damage: base.damage * sp, roam: stage >= 3,
    });
  } else if (name === 'dark') {
    Object.assign(out, {
      radius: base.radius * Math.sqrt(sp), pull: base.pull * sp, life: base.life * (1 + 0.3 * cp),
      damage: base.damage * sp, burst: base.burst * sp, power: base.power * sp,
    });
  } else if (name === 'nuke') {
    Object.assign(out, {
      radius: base.radius * Math.sqrt(sp), power: base.power * sp, damage: base.damage * sp,
      safe: base.safe * Math.sqrt(sp), cloud: Math.sqrt(sp),
    });
  } else if (name === 'void') {
    Object.assign(out, {
      radius: base.radius * Math.sqrt(sp), range: base.range * (1 + 0.35 * cp), damage: base.damage * sp,
      power: base.power * sp,
    });
  }
  for (const f of ['damage', 'power', 'force', 'burst']) if (typeof out[f] === 'number') out[f] *= POWER;
  return out;
}

export const PLAYER = { health: 100, mana: 300, regenDelay: 5, regenRate: 10, manaRate: 30 };

/** The player's health and mana. */
export class Vitals {
  constructor() {
    this.revive();
  }

  revive() {
    this.health = PLAYER.health;
    this.mana = PLAYER.mana;
    this.dead = false;
    this.sinceHurt = Infinity;
    this.chilled = 0;
    this.charging = false; // mana doesn't come back while a spell is charging
  }

  /** Take damage. Returns true only on the hit that kills. */
  damage(n) {
    if (this.dead || n <= 0) return false;
    this.health = Math.max(0, this.health - n);
    this.sinceHurt = 0;
    if (this.health === 0) {
      this.dead = true;
      return true;
    }
    return false;
  }

  spend(cost) {
    if (this.dead || this.mana < cost) return false;
    this.mana -= cost;
    return true;
  }

  /** Mana spent while charging. Returns false once mana is gone (or the player is dead). */
  drain(n) {
    if (this.dead) return false;
    this.mana = Math.max(0, this.mana - n);
    return this.mana > 0;
  }

  /** Frost bolts slow the player to 55% speed for a while. */
  chill(secs) {
    this.chilled = Math.max(this.chilled, secs);
  }

  get speedFactor() {
    return this.chilled > 0 ? 0.55 : 1;
  }

  update(dt) {
    if (this.dead) return;
    this.chilled = Math.max(0, this.chilled - dt);
    if (this.health >= PLAYER.health) {
      this.sinceHurt += dt; // never hurt (or fully healed): nothing to regenerate
      if (!this.charging) this.mana = Math.min(PLAYER.mana, this.mana + PLAYER.manaRate * dt);
      return;
    }
    const before = this.sinceHurt;
    this.sinceHurt += dt;
    // health returns only once 5 s have passed without a hit, counting just the time after that
    const healing = Math.min(dt, Math.max(0, this.sinceHurt - Math.max(before, PLAYER.regenDelay)));
    if (this.sinceHurt >= PLAYER.regenDelay && healing > 0) this.health = Math.min(PLAYER.health, this.health + PLAYER.regenRate * healing);
    if (!this.charging) this.mana = Math.min(PLAYER.mana, this.mana + PLAYER.manaRate * dt);
  }
}

const _d = new THREE.Vector3();

/** Is a point inside a cone `length` long and `angle` degrees wide (full width)? */
export function inCone(origin, dir, point, length, angle) {
  _d.subVectors(point, origin);
  const dist = _d.length();
  if (dist > length) return false;
  if (dist < 1e-6) return true;
  const cos = _d.dot(dir) / (dist * dir.length());
  return cos >= Math.cos(((angle / 2) * Math.PI) / 180);
}

/** Targets chain lightning jumps to after `first`: each jump goes to the nearest unhit one in range. */
export function chainTargets(first, candidates, n, range) {
  const hit = new Set([first]);
  const out = [];
  let from = first;
  for (let i = 0; i < n; i++) {
    let best = null;
    let bestD = range;
    for (const c of candidates) {
      if (hit.has(c) || !c.alive) continue;
      const d = c.aimPoint.distanceTo(from.aimPoint);
      if (d <= bestD) {
        best = c;
        bestD = d;
      }
    }
    if (!best) break;
    hit.add(best);
    out.push(best);
    from = best;
  }
  return out;
}

/** Soft aim assist: the living target nearest the crosshair within `maxAngle` degrees, or null. */
export function pickAimTarget(origin, dir, candidates, maxAngle, maxDist) {
  let best = null;
  let bestCos = Math.cos((maxAngle * Math.PI) / 180);
  for (const c of candidates) {
    if (!c.alive) continue;
    _d.subVectors(c.aimPoint, origin);
    const dist = _d.length();
    if (dist > maxDist || dist < 0.5) continue;
    const cos = _d.dot(dir) / dist;
    if (cos > bestCos) {
      best = c;
      bestCos = cos;
    }
  }
  return best;
}

// ---------------------------------------------------------------- waves

export const WAVE = { first: 20, afterClear: 30, maxLength: 120, cap: 20, spawnEvery: 0.9 };

/** How many of each enemy wave `n` brings. */
export function waveComposition(n) {
  return {
    raider: 2 + n,
    goblin: n,
    archer: n >= 3 ? Math.floor((n - 1) / 2) : 0,
    hexer: n >= 3 ? Math.floor((n - 1) / 2) : 0,
    golem: n >= 4 ? Math.floor((n - 2) / 2) : 0,
    bat: n >= 2 ? n : 0,
  };
}

/** Interleave a wave's enemies so each kind turns up throughout it, golems last. */
function spawnOrder(comp) {
  const left = { ...comp };
  const out = [];
  const kinds = ['raider', 'goblin', 'archer', 'bat', 'hexer'];
  while (kinds.some((k) => left[k] > 0)) {
    for (const k of kinds) {
      if (left[k] > 0) {
        out.push(k);
        left[k]--;
      }
    }
  }
  for (let i = 0; i < left.golem; i++) out.push('golem');
  return out;
}

/**
 * Endless waves. `update(dt, alive)` returns the enemy kinds to spawn this frame.
 * States: 'calm' (counting down to the next wave) and 'wave' (spawning and fighting).
 */
export class WaveDirector {
  constructor() {
    this.wave = 0;
    this.state = 'calm';
    this.timer = WAVE.first;
    this.queue = [];
    this.spawnTimer = 0;
    this.elapsed = 0;
    this.onWave = null; // (n) => void
  }

  startWave() {
    this.wave++;
    this.state = 'wave';
    this.elapsed = 0;
    this.spawnTimer = 0;
    this.queue.push(...spawnOrder(waveComposition(this.wave)));
    this.onWave?.(this.wave);
  }

  /** Seconds until the next wave (when calm). */
  get countdown() {
    return this.state === 'calm' ? this.timer : WAVE.maxLength - this.elapsed;
  }

  update(dt, alive) {
    const out = [];
    if (this.state === 'calm') {
      this.timer -= dt;
      if (this.timer > 0) return out;
      this.startWave();
    } else {
      this.elapsed += dt;
      if (this.elapsed >= WAVE.maxLength) this.startWave();
      else this.spawnTimer -= dt; // a long calm frame must not release the whole queue at once
    }
    let room = WAVE.cap - alive;
    while (this.queue.length && this.spawnTimer <= 0 && room > 0) {
      out.push(this.queue.shift());
      room--;
      this.spawnTimer += WAVE.spawnEvery;
    }
    if (this.spawnTimer < 0) this.spawnTimer = 0;
    if (!this.queue.length && alive + out.length === 0) {
      this.state = 'calm';
      this.timer = WAVE.afterClear;
    }
    return out;
  }
}

// ---------------------------------------------------------------- stats

const BEST_KEY = 'runeRealm.bestWave';

/** The run's numbers for the HUD and pause menu. The best wave survives reloads via `storage`. */
export class Stats {
  constructor(storage = globalThis.localStorage ?? null) {
    this.storage = storage;
    let best = 0;
    try {
      best = Number(storage?.getItem(BEST_KEY)) || 0;
    } catch {
      best = 0;
    }
    this.best = best;
    this.reset();
  }

  reset() {
    this.wave = 0;
    this.defeated = 0;
    this.villagersLost = 0;
    this.deaths = 0;
  }

  kill(kind) {
    if (kind === 'villager') this.villagersLost++;
    else this.defeated++;
  }

  reachWave(n) {
    this.wave = n;
    if (n <= this.best) return;
    this.best = n;
    try {
      this.storage?.setItem(BEST_KEY, String(n));
    } catch {
      // storage full or blocked: the best wave just isn't kept
    }
  }
}
