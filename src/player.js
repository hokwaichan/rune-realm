// First-person body: a kinematic capsule moved by Rapier's character controller.
import * as THREE from 'three';

export const GRAVITY = 9.81;
export const WALK = 4.5;
export const SPRINT = 7;
export const JUMP_SPEED = Math.sqrt(2 * GRAVITY * 1.2);
export const EYE = 1.65;
const HALF = 0.55; // capsule half-height (cylinder part)
const RADIUS = 0.35;
const CENTER = HALF + RADIUS; // base → capsule center (0.9 m, total height 1.8 m)
const ACCEL = 45;
const DECEL = 30;
const AIR_CONTROL = 0.4;

/** World-space unit move direction from arrow keys. Yaw 0 faces -z. */
export function moveIntent(keys, yaw) {
  const f = (keys.has('ArrowUp') ? 1 : 0) - (keys.has('ArrowDown') ? 1 : 0);
  const s = (keys.has('ArrowRight') ? 1 : 0) - (keys.has('ArrowLeft') ? 1 : 0);
  if (!f && !s) return { x: 0, z: 0 };
  const sin = Math.sin(yaw);
  const cos = Math.cos(yaw);
  // forward = (-sin, -cos), right = (cos, -sin)
  let x = -sin * f + cos * s;
  let z = -cos * f - sin * s;
  const len = Math.hypot(x, z);
  x /= len;
  z /= len;
  return { x: x + 0, z: z + 0 }; // +0 turns -0 into 0
}

/** Move `current` toward `target` by at most rate*dt. */
export function approach(current, target, rate, dt) {
  const d = target - current;
  const max = rate * dt;
  return Math.abs(d) <= max ? target : current + Math.sign(d) * max;
}

export class Player {
  constructor(physics, spawn) {
    const { RAPIER, world } = physics;
    this.physics = physics;
    this.spawn = spawn.clone();
    this.body = world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(spawn.x, spawn.y + CENTER, spawn.z),
    );
    this.collider = world.createCollider(RAPIER.ColliderDesc.capsule(HALF, RADIUS).setFriction(0), this.body);
    const cc = world.createCharacterController(0.02);
    cc.enableAutostep(0.4, 0.2, false);
    cc.setMaxSlopeClimbAngle((45 * Math.PI) / 180);
    cc.setMinSlopeSlideAngle((50 * Math.PI) / 180);
    cc.enableSnapToGround(0.3);
    cc.setApplyImpulsesToDynamicBodies(true);
    cc.setCharacterMass(75);
    this.controller = cc;

    this.yaw = 0;
    this.pitch = 0;
    this.vel = new THREE.Vector3();
    this.grounded = false;
    this.jumpHeld = false;
    this.prev = new THREE.Vector3().copy(this.body.translation());
    this.cur = this.prev.clone();
    this.eye = new THREE.Vector3();
    this.speedScale = 1; // water and frost slow the player (set each step by the game)
    this.knock = 0; // seconds of reduced control after being thrown by a blast
    this.walked = 0; // metres walked on the ground, drives the head-bob
    this.updateEye(1);
  }

  /** Throw the player (explosions, spikes). `v` is a velocity change in m/s. */
  push(v) {
    this.vel.add(v);
    if (v.y > 0.5) this.grounded = false;
    this.knock = 0.6;
  }

  get radius() {
    return RADIUS;
  }

  /** The capsule's core segment, for hit tests. */
  segment(a, b) {
    a.set(this.cur.x, this.cur.y - HALF, this.cur.z);
    b.set(this.cur.x, this.cur.y + HALF, this.cur.z);
  }

  /** One fixed physics step. */
  update(dt, keys) {
    const dir = moveIntent(keys, this.yaw);
    const sprint = keys.has('ShiftLeft') || keys.has('ShiftRight');
    const speed = (sprint ? SPRINT : WALK) * this.speedScale;
    const moving = dir.x !== 0 || dir.z !== 0;
    this.knock = Math.max(0, this.knock - dt);
    const control = (this.grounded ? 1 : AIR_CONTROL) * (this.knock > 0 ? 0.15 : 1);
    const rate = (moving ? ACCEL : DECEL) * control;
    // approach the target velocity as a vector so diagonals stay smooth
    const tx = dir.x * speed - this.vel.x;
    const tz = dir.z * speed - this.vel.z;
    const dl = Math.hypot(tx, tz);
    const step = Math.min(dl, rate * dt);
    if (dl > 1e-6) {
      this.vel.x += (tx / dl) * step;
      this.vel.z += (tz / dl) * step;
    }

    const jump = keys.has('Space');
    if (jump && !this.jumpHeld && this.grounded && this.knock <= 0) {
      this.vel.y = JUMP_SPEED;
      this.grounded = false;
    }
    this.jumpHeld = jump;
    if (!this.grounded) this.vel.y -= GRAVITY * dt;

    const desired = { x: this.vel.x * dt, y: this.vel.y * dt, z: this.vel.z * dt };
    if (this.grounded && this.vel.y <= 0) desired.y = -0.05; // keep contact on slopes and steps
    this.controller.computeColliderMovement(this.collider, desired);
    const m = this.controller.computedMovement();
    this.grounded = this.controller.computedGrounded();
    if (this.grounded && this.vel.y <= 0) this.vel.y = 0;
    if (this.vel.y > 0 && m.y < desired.y * 0.5) this.vel.y = 0; // bumped head
    // walls stop horizontal speed so we don't keep pushing into them
    if (dt > 0) {
      if (Math.abs(m.x) < Math.abs(desired.x) * 0.5) this.vel.x = m.x / dt;
      if (Math.abs(m.z) < Math.abs(desired.z) * 0.5) this.vel.z = m.z / dt;
    }

    const t = this.body.translation();
    this.prev.copy(this.cur);
    this.cur.set(t.x + m.x, t.y + m.y, t.z + m.z);
    this.body.setNextKinematicTranslation(this.cur);
    if (this.grounded) this.walked += Math.hypot(m.x, m.z);
    if (this.cur.y < -30) this.respawn();
  }

  respawn() {
    this.vel.set(0, 0, 0);
    this.knock = 0;
    this.cur.set(this.spawn.x, this.spawn.y + CENTER, this.spawn.z);
    this.prev.copy(this.cur);
    this.body.setTranslation(this.cur, true);
    this.body.setNextKinematicTranslation(this.cur);
  }

  /** Interpolated eye position for rendering (alpha = leftover physics fraction). */
  updateEye(alpha) {
    this.eye.lerpVectors(this.prev, this.cur, alpha);
    this.eye.y += EYE - CENTER;
    return this.eye;
  }

  /** Feet position (capsule base). */
  get feet() {
    return new THREE.Vector3(this.cur.x, this.cur.y - CENTER, this.cur.z);
  }
}
