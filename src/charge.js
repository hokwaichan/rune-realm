// Charge and release: holding a spell's hand pose or key arms a charge that grows while mana drains;
// letting go fires it. Pure logic, no rendering: main.js feeds it the tracked pose and held key each
// frame and casts what it releases.
import { CHARGE, SPELLS, POSE_SPELL, TWO_HAND_POSES, stageOf, drainRate } from './rules.js';

const EPS = 1e-9;

export class Charger {
  constructor(cfg = CHARGE) {
    this.cfg = cfg;
    this.spell = null; // the spell charging, or null
    this.c = 0; // charge level: 0 on arming, +rate per second (×the spell's chargeRate)
    this.t = 0; // seconds since arming
    this.drained = 0; // mana drained since arming (refunded if a two-hand sign takes over)
    this.takeT = 0; // how long a two-hand sign has been held over a fresh one-hand charge
    this.via = null; // 'pose' | 'key'
    this.stageUp = false; // true on the frame c crosses into stage II, III or IV
    this.denied = null; // set on the first failed arm attempt of a hold (for a slot flash)
    this.graceT = 0; // how long the charging pose has been gone
    this.rearmT = 0; // nothing arms until this runs out
    this.holdPose = 'none'; // the pose seen, and for how long
    this.holdT = 0;
    this.lastKey = null;
    this.blockedPose = null; // the shape released into: ignored until the hand changes shape
    this.blockedKey = null; // a key held through a drop: ignored until let go
    this.deniedHold = null;
  }

  /** 0 when idle, else the stage 1..4. */
  get stage() {
    return this.spell ? stageOf(this.c) : 0;
  }

  /**
   * One frame.
   * @param src   { pose, key, frozen }: the tracked pose ('none' when the hand isn't seen), the held key's spell or
   *              null, and `frozen` while the player is dead (input is ignored and what is blocked stays blocked)
   * @param hooks { tryArm(spell) → bool (checks cooldown and pays the base cost), drain(mana) → bool (false = ran dry),
   *              refund(spell, drained) (a two-hand sign took over: give back the base cost and what was drained) }
   * @returns null, or the released spell { spell, c, overload, via }
   */
  update(dt, src, hooks) {
    const cfg = this.cfg;
    const pose = src.pose || 'none';
    const key = src.key ?? null;
    this.stageUp = false;
    this.denied = null;
    if (src.frozen) return null;

    if (pose === this.holdPose) this.holdT += dt;
    else {
      this.holdPose = pose;
      this.holdT = dt;
    }
    const keyNew = key !== null && key !== this.lastKey;
    this.lastKey = key;
    if (this.blockedKey !== null && key !== this.blockedKey) this.blockedKey = null;
    const poseSpell = POSE_SPELL[pose] ?? null;
    if (this.deniedHold && this.deniedHold !== `key:${key}` && this.deniedHold !== `pose:${poseSpell}`) this.deniedHold = null;

    if (this.spell) {
      // hands coming together: the first hand often shows a one-hand sign that arms before the second hand is
      // in place. A two-hand sign held over a charge younger than `takeover` s replaces it, mana refunded.
      const takeover = this.via === 'pose' && this.t < cfg.takeover && TWO_HAND_POSES.has(pose) && poseSpell && poseSpell !== this.spell;
      this.takeT = takeover ? this.takeT + dt : 0;
      if (takeover) {
        if (this.takeT >= cfg.armHold - EPS) {
          hooks.refund?.(this.spell, this.drained);
          this.clear();
          this.arm(poseSpell, 'pose', hooks);
        }
        return null;
      }
      let release;
      if (this.via === 'key') release = key !== this.spell;
      else if (keyNew) release = true; // a key pressed mid pose-charge lets the pose charge go
      else if (poseSpell === this.spell) {
        this.graceT = 0;
        release = false;
      } else {
        this.graceT += dt;
        release = this.graceT >= cfg.grace - EPS;
      }
      if (release) return this.fire(false, pose, key);
      const before = this.c;
      const n = drainRate(this.c) * dt;
      const ok = hooks.drain(n);
      this.drained += n;
      this.t += dt;
      this.c += cfg.rate * (SPELLS[this.spell]?.chargeRate ?? 1) * dt;
      const crossed = Math.floor(this.c + EPS);
      if (crossed > Math.floor(before + EPS) && crossed <= 3) this.stageUp = true;
      if (!ok) return this.fire(true, pose, key);
      return null;
    }

    if (this.rearmT > EPS) {
      this.rearmT -= dt;
      this.blockedPose = pose; // the shape the hand settles into is the one blocked
      return null;
    }
    if (this.blockedPose !== null && pose !== this.blockedPose) this.blockedPose = null;

    if (key !== null && key !== this.blockedKey) this.arm(key, 'key', hooks);
    else if (poseSpell && pose !== this.blockedPose && this.holdT >= cfg.armHold - EPS) this.arm(poseSpell, 'pose', hooks);
    return null;
  }

  arm(spell, via, hooks) {
    if (!hooks.tryArm(spell)) {
      const id = `${via}:${spell}`;
      if (this.deniedHold !== id) this.denied = spell;
      this.deniedHold = id;
      return;
    }
    this.deniedHold = null;
    this.spell = spell;
    this.via = via;
    this.c = 0;
    this.t = 0;
    this.drained = 0;
    this.graceT = 0;
  }

  fire(overload, pose, key) {
    const r = { spell: this.spell, c: this.c, overload, via: this.via };
    this.clear();
    this.rearmT = this.cfg.rearm;
    this.blockedPose = pose;
    if (key !== null && key === r.spell) this.blockedKey = key; // ran dry with the key still down
    return r;
  }

  /** Pause or death: drop the charge without firing; whatever is held stays ignored until let go. */
  drop() {
    this.clear();
    this.blockedPose = this.holdPose;
    this.blockedKey = this.lastKey;
  }

  clear() {
    this.spell = null;
    this.via = null;
    this.c = 0;
    this.t = 0;
    this.drained = 0;
    this.takeT = 0;
    this.graceT = 0;
  }
}
