// The four spells: fireball, chain lightning, earth spikes and force push, plus explosions
// (fireballs and red barrels) that break buildings, smash props, hurt and throw people.
import * as THREE from 'three';
import { SPELLS, pickAimTarget, chainTargets, inCone, scaledSpell, SPELL_ORDER } from './rules.js';
import { makeFlameMaterial, makeRippleMaterial, releaseShader, radialDisc } from './shaders.js';
import { RuneCircles } from './runecircle.js';
import { fxCount } from './chargefx.js';
import { makeField } from './fields.js';

export const FIRE = { speed: 38, life: 2.5, radius: 4.5, power: 14, cooldown: 0.3 };

/** Blast strength at a distance: `power` at the center, falling linearly to 0 at `radius`. */
export function radialImpulse(distance, radius, power) {
  if (distance >= radius) return 0;
  return power * (1 - Math.max(0, distance) / radius);
}

const rand = (a, b) => a + Math.random() * (b - a);
const add = (color) => ({ color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
const FIREBALL_GEO = new THREE.IcosahedronGeometry(0.22, 3);
// a churning flame core inside a ragged outer flame (shared by every fireball; ticked by tickShaders)
const FIREBALL_MAT = makeFlameMaterial({ boil: 0.28, speed: 3 });
const FIREGLOW_MAT = makeFlameMaterial({ hot: '#ffb347', mid: '#ff5a1f', rim: '#2a0600', boil: 0.55, speed: 2 });
// the flame tail streaming behind a fireball (a cone from the ball back along -z, the way it flies from)
const TAIL_GEO = new THREE.ConeGeometry(0.3, 2.6, 16, 6, true).translate(0, 1.3, 0).rotateX(-Math.PI / 2);
const TAIL_MAT = makeFlameMaterial({ hot: '#ffe2a0', mid: '#ff6a1f', rim: '#3a0800', boil: 0.4, speed: 5, glow: 0.85 });
FIREGLOW_MAT.uniforms.uFade.value = 0.6;
const _boltObj = new THREE.Object3D();
const BOLT_GEO = new THREE.CylinderGeometry(1, 1, 1, 5, 1, true).translate(0, 0.5, 0).rotateX(Math.PI / 2);
const BOLT_CORE = new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 7, 12), fog: false });
const BOLT_GLOW = new THREE.MeshBasicMaterial({ ...add(new THREE.Color(0.6, 1.4, 3)), opacity: 0.5 });
const SPIKE_MAT = new THREE.MeshStandardMaterial({ color: 0x7d705f, roughness: 0.95, flatShading: true });
const PUSH_GEO = new THREE.ConeGeometry(1, 1, 32, 6, true).translate(0, -0.5, 0).rotateX(-Math.PI / 2);
const DISC_GEO = radialDisc();

/** A small seeded random number generator (mulberry32): the same seed gives the same numbers. */
function seeded(seed) {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The path of a lightning bolt from a to b: a jagged main line (ends exactly on a and b) and a few short
 * side branches forking off it. Same seed, same bolt.
 * @returns { main: Vector3[], branches: Vector3[][] }
 */
export function boltPath(a, b, seed, { jag = 0.6, branches = 2 } = {}) {
  const r = seeded(seed);
  const dir = b.clone().sub(a);
  const len = dir.length();
  const n = Math.max(8, Math.round(len / 1.2));
  const fwd = len > 1e-6 ? dir.clone().divideScalar(len) : new THREE.Vector3(0, 0, 1);
  const side = new THREE.Vector3().crossVectors(fwd, Math.abs(fwd.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0)).normalize();
  const up = new THREE.Vector3().crossVectors(fwd, side).normalize();
  const amp = jag * Math.min(1.4, Math.max(0.15, len / 8));
  const main = [a.clone()];
  for (let i = 1; i < n; i++) {
    const taper = Math.sin((i / n) * Math.PI); // calmer near the ends
    main.push(a.clone().addScaledVector(dir, i / n)
      .addScaledVector(side, (r() * 2 - 1) * amp * (0.4 + 0.6 * taper))
      .addScaledVector(up, (r() * 2 - 1) * amp * (0.4 + 0.6 * taper)));
  }
  main.push(b.clone());
  const out = [];
  for (let k = 0; k < branches; k++) {
    const from = main[Math.max(1, Math.min(n - 2, Math.floor(n * (0.25 + r() * 0.5))))];
    const bd = fwd.clone().addScaledVector(side, (r() * 2 - 1) * 1.4).addScaledVector(up, (r() * 2 - 1) * 1.4).normalize();
    const bl = len * (0.15 + r() * 0.2);
    const steps = 3 + Math.floor(r() * 3);
    const pts = [from.clone()];
    for (let i = 1; i <= steps; i++) {
      pts.push(from.clone().addScaledVector(bd, (bl * i) / steps)
        .addScaledVector(side, (r() * 2 - 1) * amp * 0.5).addScaledVector(up, (r() * 2 - 1) * amp * 0.5));
    }
    out.push(pts);
  }
  return { main, branches: out };
}

const shards = new Map();
/**
 * A faceted rock shard `size` wide-ish and about 2·size tall, base at y = 0: a jittered, stretched
 * icosahedron, flat-shaded so every facet catches the light differently. Cached per seed and size.
 */
export function shardGeometry(seed, size = 1) {
  const key = `${seed}|${size}`;
  if (shards.has(key)) return shards.get(key);
  const r = seeded(seed * 9973 + 17);
  const g = new THREE.IcosahedronGeometry(0.5, 0);
  const pos = g.attributes.position;
  const moved = new Map(); // shared corners move together so the rock stays closed
  const lean = (r() - 0.5) * 0.25;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const k = `${x.toFixed(3)},${y.toFixed(3)},${z.toFixed(3)}`;
    if (!moved.has(k)) {
      const j = 0.75 + r() * 0.5;
      const tip = y > 0 ? 1 - 0.55 * (y / 0.5) : 1; // narrower toward the point
      moved.set(k, [x * j * 0.62 * tip * size + lean * (y + 0.5) * size, (y * 2.1 + 1.05) * (0.85 + r() * 0.3) * size, z * j * 0.62 * tip * size]);
    }
    pos.setXYZ(i, ...moved.get(k));
  }
  g.computeVertexNormals();
  shards.set(key, g);
  return g;
}
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();

export class Spells {
  /**
   * @param o.physics, o.scene, o.fx  world
   * @param o.buildings  Building[] (the village's shared array)
   * @param o.cast       Cast (characters), o.props Props, o.fire Fire
   * @param o.player     Player (push(v), cur, collider) and o.vitals Vitals (mana)
   * @param o.exclude    the player's collider: shots fly through it
   * @param o.onBlast    (point) => void: villagers hear it; o.onHurtPlayer (dmg, from) a barrel hit the player
   */
  constructor(o) {
    Object.assign(this, { buildings: [], cast: null, props: null, fire: null, player: null, vitals: null, textures: null,
      heightAt: null, exclude: null, sfx: null, shatter: null, onBlast: null, onHurtPlayer: null, onBuildingHit: null }, o);
    this.projectiles = [];
    this.bolts = [];
    this.spikes = [];
    this.waves = [];
    this.whirls = []; // stage III+ fireballs leave a fire whirl burning at the impact
    this.delayed = []; // { t, fn }: things that happen a moment later (storm-cloud bolts)
    this.fields = []; // the five newer spells, living a while in the world (fields.js)
    this.light = new THREE.PointLight(0xff8a3d, 0, 16, 2); // follows the newest fireball in flight
    this.scene?.add(this.light);
    this.circles = new RuneCircles(this.scene); // rune circles opening where spells land
    this.cooldowns = Object.fromEntries(SPELL_ORDER.map((k) => [k, 0]));
    this.cooldown = 0;
    this.assist = true;
    this.onExplode = null; // (point, piecesActivated) => void, for stats/tests
  }

  enemies() {
    return this.cast ? this.cast.list.filter((c) => c.alive && c.team === 'raider') : [];
  }

  /** Soft aim assist: the enemy nearest the crosshair inside a small cone (null when switched off). */
  aimTarget(aim, angle, range) {
    return this.assist ? pickAimTarget(aim.origin, aim.dir, this.enemies(), angle, range) : null;
  }

  /** Can this spell be cast right now (cooldown over and enough mana; an ultimate needs its `minMana`)? */
  ready(name) {
    const need = Math.max(SPELLS[name].cost, SPELLS[name].minMana ?? 0);
    return this.cooldowns[name] <= 0 && (!this.vitals || this.vitals.mana >= need);
  }

  /** What the crosshair points at: { point, collider, dist } (`range` m out if nothing). */
  rayTarget(origin, dir, range = 200) {
    const { RAPIER, world } = this.physics;
    const hit = world.castRay(new RAPIER.Ray(origin, dir), range, true, undefined, undefined, this.exclude || undefined);
    const dist = hit ? hit.timeOfImpact : range;
    return { point: origin.clone().addScaledVector(dir, dist), collider: hit?.collider ?? null, dist };
  }

  /**
   * Cast by name. `aim` = { origin: camera position, dir: camera forward (unit), hand: where the spell leaves }.
   * `c` is the charge level (0 = an uncharged spell). `paid`: the base cost was paid when the charge armed
   * (and the cooldown checked then), so cast without checking mana. Returns true if it fired.
   */
  castSpell(name, aim, c = 0, paid = false) {
    if (!paid) {
      if (!this.ready(name)) return false;
      if (this.vitals && !this.vitals.spend(SPELLS[name].cost)) return false;
    }
    this.cooldowns[name] = SPELLS[name].cooldown;
    const S = scaledSpell(name, c);
    if (name === 'fire') this.castFire(aim, S);
    else if (name === 'lightning') this.castLightning(aim, S);
    else if (name === 'spikes') this.castSpikes(aim, S);
    else if (name === 'push') this.castPush(aim, S);
    else this.castField(name, aim, S);
    return true;
  }

  /** The five newer spells live a while in the world as fields (see fields.js). */
  castField(name, aim, S) {
    this.fields.push(makeField(this, name, aim, S));
  }

  // ---------------------------------------------------------------- fireball

  castFire(aim, S = scaledSpell('fire', 0)) {
    const t = this.aimTarget(aim, 4, 90);
    const target = t ? t.aimPoint.clone() : this.rayTarget(aim.origin, aim.dir).point;
    const dir = target.sub(aim.hand);
    if (dir.lengthSq() < 0.01) dir.copy(aim.dir);
    dir.normalize();
    // a big charged ball starts its own size further out, so its glow doesn't swallow the view
    const from = aim.hand.clone().addScaledVector(dir, 0.6 * Math.max(0, (S.ballScale ?? 1) - 1));
    this.castFireball(from, dir, S);
  }

  /** Launch a fireball (no mana check: used by casting and by tests). */
  castFireball(origin, dir, S = SPELLS.fire) {
    const ball = new THREE.Group();
    const core = new THREE.Mesh(FIREBALL_GEO, FIREBALL_MAT);
    ball.add(core);
    const glow = new THREE.Mesh(FIREBALL_GEO, FIREGLOW_MAT);
    glow.scale.setScalar(2.1);
    ball.add(glow);
    const tail = new THREE.Mesh(TAIL_GEO, TAIL_MAT);
    const tailLen = 1 + 0.45 * ((S.ballScale ?? 1) - 1); // a bigger ball trails a longer flame
    tail.scale.z = 0; // it streams out as the ball flies (never back past the hand, into the eye)
    ball.add(tail);
    ball.position.copy(origin);
    ball.lookAt(origin.clone().add(dir));
    ball.scale.setScalar(S.ballScale ?? 1);
    this.scene.add(ball);
    this.projectiles.push({ pos: origin.clone(), dir: dir.clone().normalize(), t: 0, ball, core, glow, tail, tailLen, flown: 0, S });
    this.fx?.flash(origin, 0xff8a3d, 30, 0.25);
    this.sfx?.play('fireball', origin, null, Math.min(2, Math.sqrt(S.s ?? 1)));
    return true;
  }

  updateProjectiles(dt) {
    const { RAPIER, world } = this.physics;
    this.projectiles = this.projectiles.filter((p) => {
      const step = p.S.speed * dt;
      const hit = world.castRay(new RAPIER.Ray(p.pos, p.dir), step, true, undefined, undefined, this.exclude || undefined);
      if (hit) {
        const at = p.pos.clone().addScaledVector(p.dir, hit.timeOfImpact);
        this.scene.remove(p.ball);
        this.impact(at.addScaledVector(p.dir, -0.15), p.S);
        return false;
      }
      p.pos.addScaledVector(p.dir, step);
      p.flown += step;
      p.t += dt;
      if (p.t >= p.S.life) {
        this.scene.remove(p.ball);
        this.impact(p.pos, p.S);
        return false;
      }
      p.ball.position.copy(p.pos);
      p.core.rotation.x += dt * 10;
      p.glow.scale.setScalar(2.1 + Math.sin(p.t * 50) * 0.25);
      p.tail.rotation.z += dt * 6; // the flame tail twists as it streams
      p.tail.scale.z = Math.min(p.tailLen, p.flown / (2.6 * p.ball.scale.x));
      p.tail.scale.x = p.tail.scale.y = 1 + Math.sin(p.t * 37) * 0.12;
      const s = p.S.ballScale ?? 1;
      const k = Math.sqrt(s);
      this.fx?.burst({ pos: p.pos, count: fxCount(5, s), color: ['#ffd27a', '#ff8a3d', '#ff5a1f'], speed: [0.3, 1.4],
        size: [0.35 * k, 0.7 * k], life: [0.2, 0.4], drag: 2, intensity: 2.6, jitter: 0.25 * s });
      // embers shed behind it and a smoke trail
      if (Math.random() < 0.6) this.fx?.burst({ pos: p.pos, count: fxCount(1, s), color: ['#ffd27a', '#ffefc0'], speed: [0.5, 2],
        size: [0.05, 0.1], life: [0.5, 0.9], gravity: 4, drag: 1, intensity: 3.2, jitter: 0.3 * s });
      this.fx?.smoke({ pos: p.pos, count: fxCount(1, s), color: ['#2a2420', '#3a302a'], speed: [0.2, 0.6], size: [0.5 * k, 0.9 * k],
        life: [0.6, 1.1], gravity: -1.2, drag: 1.5, opacity: 0.45, jitter: 0.3 * s });
      return true;
    });
    const last = this.projectiles[this.projectiles.length - 1];
    if (last) {
      this.light.position.copy(last.pos);
      this.light.intensity = 22 * Math.sqrt(last.S.ballScale ?? 1) * (0.85 + Math.random() * 0.3);
    } else this.light.intensity = 0;
  }

  /** A fireball lands: an explosion sized by its charge, and at stage III+ a fire whirl. */
  impact(at, S) {
    this.explode(at, { radius: S.radius, power: S.power, damage: S.damage });
    if ((S.stage ?? 1) >= 2) {
      // a charged fireball burns its rune circle into the ground
      const pos = at.clone();
      if (this.heightAt) pos.y = this.heightAt(pos.x, pos.z);
      this.circles.spawn('fire', { pos, radius: S.radius * 0.8, life: 2.2, flash: 1.2, stage: S.stage, speed: 1.5 });
    }
    if (S.whirl) {
      const pos = at.clone();
      if (this.heightAt) pos.y = this.heightAt(pos.x, pos.z);
      const radius = S.radius * 0.5;
      this.whirls.push({ pos, t: 0, tick: 0, life: 3, radius, S });
      this.fx?.whirl(pos, radius * 0.7, 3);
      // a ring of fire on the ground round it
      if (this.fx) {
        for (let i = 0; i < 12; i++) {
          const a = (i / 12) * Math.PI * 2;
          const q = pos.clone().add(new THREE.Vector3(Math.cos(a) * radius, 0.2, Math.sin(a) * radius));
          this.fx.burst({ pos: q, count: 6, color: ['#ffb347', '#ff6a1f', '#ffe08a'], speed: [0.5, 2], upward: true,
            size: [0.4, 0.9], life: [0.4, 0.9], gravity: -2, drag: 2, intensity: 2.4, jitter: 0.6 });
        }
        if (this.textures) this.fx.decal({ pos, map: this.textures.scorchTexture(), size: radius * 3, life: 14, opacity: 0.9 });
      }
    }
  }

  /**
   * An explosion. Breaks buildings and sets wood alight, smashes props (red barrels go off in a chain),
   * hurts and throws characters and corpses, and shoves the player. `hurtPlayer` is the damage the
   * player takes at the center (0 for the player's own fireballs).
   */
  explode(p, { radius = FIRE.radius, power = FIRE.power, damage = SPELLS.fire.damage, fire = true, hurtPlayer = 0 } = {}) {
    const R = radius;
    const fx = this.fx;
    if (fx) {
      fx.blast(p, new THREE.Color(5, 1.8, 0.4), R * 0.8, 0.38);
      fx.blast(p, new THREE.Color(6, 5, 3), R * 0.4, 0.18);
      fx.burst({ pos: p, count: 110, color: ['#ffb347', '#ff6a1f', '#ffe08a', '#ff3d1f'], speed: [3, 11], upward: true,
        size: [0.5, 1.3], life: [0.35, 0.9], gravity: 3, drag: 2.2, intensity: 2.6 });
      fx.burst({ pos: p, count: 45, color: ['#ffd27a', '#ff8a3d'], speed: [6, 15], upward: true,
        size: [0.1, 0.2], life: [0.8, 1.6], gravity: 9.81, drag: 0.4, intensity: 3.2 });
      fx.smoke({ pos: p, count: 36, color: ['#2b2622', '#3d342d', '#1e1a18'], speed: [1, 4.5], upward: true,
        size: [1.6, 3], life: [1.6, 2.8], gravity: -1.8, drag: 1.4, opacity: 0.7, jitter: 1.4 });
      fx.flash(p, 0xff7a2a, 180, 0.5);
      if (fire) {
        // the heart of it: a churning flame ball that breaks up, embers, a shockwave and a smoke column
        const k = Math.sqrt(R / FIRE.radius);
        fx.shell(p, R * 0.75, 0.5 + 0.15 * k);
        fx.embers(p, fxCount(30, k * k), 7 + 3 * k);
        fx.column(p, 6 + 5 * k, 4 + k, fxCount(16, k * k));
        const gy = this.heightAt ? this.heightAt(p.x, p.z) : p.y;
        if (p.y - gy < 2.5) fx.shockwave(new THREE.Vector3(p.x, gy, p.z), R * 1.4, 0xffb070);
      }
      if (this.player) fx.shake(Math.max(0.08, 0.45 * (1 - p.distanceTo(this.player.cur) / 40)));
      else fx.shake(0.35);
      if (this.textures && this.heightAt) {
        const gy = this.heightAt(p.x, p.z);
        if (p.y - gy < 1.2) {
          const at = new THREE.Vector3(p.x, gy, p.z);
          fx.decal({ pos: at, map: this.textures.scorchTexture(), size: R * 1.6, life: 12, opacity: 0.85 });
          fx.decal({ pos: at, map: this.textures.crackTexture(), size: R * 1.1, glow: true, life: 3, color: 0x000000,
            coolFrom: new THREE.Color(3, 1, 0.2), cool: 2.6 });
        }
      }
    }
    this.sfx?.play('explosion', p, null, Math.min(2, Math.sqrt(R / FIRE.radius)));
    let total = 0;
    for (const b of this.buildings) {
      if (b.center && b.center.distanceTo(p) > b.radius + R) continue;
      const n = b.hit(p, R, power);
      total += n;
      if (fire) this.fire?.ignite(b, p, 2.2);
      if (n) this.onBuildingHit?.(p, n);
      if (n >= 10 && fx && b.lastHit) {
        fx.smoke({ pos: b.lastHit.centroid, count: 40, color: ['#9a8e7c', '#7f7464', '#b0a491'], speed: [1.5, 5],
          upward: true, size: [2, 3.6], life: [2.2, 3.8], gravity: -0.6, drag: 1.2, opacity: 0.55, jitter: 2.5 });
      }
    }
    this.props?.hit(p, R + 0.5, power);
    this.shatter?.blast(p, R, power);
    this.hurtAround(p, R, power, damage, fire ? 'fire' : 'blast', fire);
    if (this.player) {
      const chest = _v.copy(this.player.cur);
      const d = chest.distanceTo(p);
      if (d < R + 0.5) {
        const k = 1 - d / (R + 0.5);
        const dir = _w.subVectors(chest, p).setY(0);
        if (dir.lengthSq() < 1e-4) dir.set(0, 0, 1);
        dir.normalize().multiplyScalar(power * 0.55 * k).setY(power * 0.4 * k);
        this.player.push(dir);
        if (hurtPlayer > 0) this.onHurtPlayer?.(hurtPlayer * k, p);
      }
    }
    this.onBlast?.(p);
    this.onExplode?.(p, total);
    return total;
  }

  /** Damage and throw everyone in a radius, corpses included. */
  hurtAround(p, R, power, damage, type, ignite) {
    if (!this.cast) return;
    for (const c of this.cast.near(p, R)) {
      const d = c.aimPoint.distanceTo(p);
      const k = Math.max(0, 1 - d / (R + c.radius));
      const dir = _w.subVectors(c.aimPoint, p).setY(0);
      if (dir.lengthSq() < 1e-4) dir.set(rand(-1, 1), 0, rand(-1, 1));
      const push = dir.normalize().multiplyScalar(power * 0.8 * k).setY(power * 0.55 * k + 1);
      if (ignite) c.ignite(3);
      c.damage(damage * (0.35 + 0.65 * k), { type, push });
    }
    for (const r of this.cast.ragdolls) {
      if (r.fade >= 0) continue;
      const rp = r.position;
      const d = rp.distanceTo(p);
      if (d > R) continue;
      const k = 1 - d / R;
      r.push(_w.subVectors(rp, p).setY(0).normalize().multiplyScalar(power * 0.7 * k).setY(power * 0.5 * k));
    }
  }

  // ---------------------------------------------------------------- chain lightning

  castLightning(aim, S = scaledSpell('lightning', 0)) {
    const w = Math.min(2, Math.sqrt(S.s));
    const foes = this.enemies();
    let first = this.aimTarget(aim, 7, S.range);
    const strikes = [];
    let end;
    if (first) end = first.aimPoint.clone();
    else {
      const r = this.rayTarget(aim.origin, aim.dir, S.range);
      end = r.point;
      const u = r.collider?.userData;
      if (u?.character) first = u.character;
      else if (u?.prop) {
        if (u.prop.T.explodes) this.props.arm(u.prop, 0.05);
        else this.props.kick(u.prop, aim.dir.clone().multiplyScalar(6).setY(3));
      } else if (u?.building) {
        const n = u.building.hit(end, 1.6, 8);
        if (n) this.onBuildingHit?.(end, n);
        this.fire?.ignite(u.building, end, 1.5);
      }
    }
    this.bolt(aim.hand, end, w);
    if (first) {
      strikes.push(first);
      const chain = chainTargets(first, foes, S.chain, S.chainRange);
      let from = first;
      for (const c of chain) {
        this.bolt(from.aimPoint, c.aimPoint, 0.7 * w);
        strikes.push(c);
        from = c;
      }
    }
    // a rune circle opens on the ground under the first one struck (under every one, in a storm), and
    // storm circles open in the sky above them for the second strike to come down from
    const ground = (p) => (this.heightAt ? new THREE.Vector3(p.x, this.heightAt(p.x, p.z), p.z) : p.clone());
    const marks = strikes.length ? (S.storm ? strikes : strikes.slice(0, 1)).map((c) => c.pos) : [end];
    for (const p of marks) {
      this.circles.spawn('lightning', { pos: ground(p), radius: (S.storm ? 1.9 : 1.3) * w, life: S.storm ? 1.4 : 1, flash: 1.4, stage: S.stage, speed: 2 });
    }
    if (S.storm) {
      for (const c of strikes) {
        this.circles.spawn('lightning', { pos: c.aimPoint.clone().setY(c.aimPoint.y + 9), normal: new THREE.Vector3(0, -1, 0),
          radius: 2.4, life: 1.2, flash: 1, stage: 4, speed: 1.5 });
      }
    }
    for (const c of strikes) {
      const push = _w.subVectors(c.aimPoint, aim.origin).setY(0).normalize().multiplyScalar(S.power).setY(2);
      c.damage(S.damage, { type: 'lightning', push });
      if (S.storm) {
        // stage III+: a storm cloud gathers over each one struck and strikes it again
        this.fx?.smoke({ pos: c.aimPoint.clone().setY(c.aimPoint.y + 8), count: fxCount(8, S.s), color: ['#1c1f2a', '#2a2e3c', '#151821'],
          speed: [0.5, 2], flat: 0.3, size: [2.2, 3.8], life: [1.2, 1.8], gravity: 0, drag: 2, opacity: 0.85, jitter: 3 });
        this.delayed.push({ t: 0.35, fn: () => {
          if (!c.alive) return;
          this.bolt(c.aimPoint.clone().setY(c.aimPoint.y + 9), c.aimPoint, 1.3);
          c.damage(S.damage * 0.5, { type: 'lightning', push: new THREE.Vector3(0, 3, 0) });
          this.fx?.flash(c.aimPoint, 0x8fd8ff, 90, 0.2);
          this.sfx?.play('lightning', c.aimPoint);
        } });
      }
      this.fx?.burst({ pos: c.aimPoint, count: fxCount(30, S.s), color: ['#e8f6ff', '#7fd4ff', '#ffffff'], speed: [2, 7], size: [0.12, 0.3], life: [0.2, 0.5], intensity: 3, drag: 2 });
      if (this.fx && this.textures && this.heightAt) {
        const at = c.pos.clone().setY(this.heightAt(c.pos.x, c.pos.z));
        this.fx.decal({ pos: at, map: this.textures.scorchTexture(), size: 1.6, life: 6, opacity: 0.7 });
        this.fx.decal({ pos: at, map: this.textures.crackTexture(), size: 1.3, glow: true, life: 1.5, color: 0x000000,
          coolFrom: new THREE.Color(0.8, 1.6, 3), cool: 1.2 });
      }
    }
    this.fx?.flash(end, 0x8fd8ff, 140 * Math.min(2, Math.sqrt(S.s)), 0.3);
    this.fx?.flash(aim.hand, 0x8fd8ff, 40, 0.15);
    this.fx?.burst({ pos: end, count: 26, color: ['#e8f6ff', '#7fd4ff'], speed: [2, 8], size: [0.1, 0.25], life: [0.2, 0.5], intensity: 3, gravity: 6 });
    this.fx?.shake(0.12);
    this.onBlast?.(end);
    this.sfx?.play('lightning', end, null, Math.min(2, Math.sqrt(S.s)));
  }

  /**
   * A branching bolt between two points: a white-hot core in a soft blue glow, re-drawn in a new shape
   * every 70 ms for 0.25 s so it crackles, then a fading afterimage for 0.3 s.
   */
  bolt(a, b, width = 1) {
    const core = BOLT_CORE.clone();
    core.transparent = true;
    const glow = BOLT_GLOW.clone();
    const e = { a: a.clone(), b: b.clone(), width, t: 0, dur: 0.25, after: 0.3, next: 0.07, g: null, core, glow, glowPeak: glow.opacity };
    this.drawBolt(e);
    this.bolts.push(e);
  }

  /** One instanced mesh for the core and one for the glow per bolt: two draw calls however long it is. */
  drawBolt(e) {
    const path = boltPath(e.a, e.b, (Math.random() * 1e9) | 0, { branches: e.a.distanceTo(e.b) > 3 ? 2 : 0 });
    const lines = [[path.main, 1], ...path.branches.map((br) => [br, 0.45])];
    let n = 0;
    for (const [pts] of lines) n += pts.length - 1;
    if (!e.g || e.cap < n) {
      if (e.g) {
        this.scene.remove(e.g);
        for (const m of e.g.children) m.dispose();
      }
      e.cap = n + 8; // room for a re-draw with a few more segments
      e.g = new THREE.Group();
      e.inst = [[e.core, 0.03], [e.glow, 0.14]].map(([mat, r]) => {
        const m = new THREE.InstancedMesh(BOLT_GEO, mat, e.cap);
        m.frustumCulled = false;
        m.userData.r = r;
        e.g.add(m);
        return m;
      });
      this.scene.add(e.g);
    }
    for (const m of e.inst) {
      let i = 0;
      for (const [pts, k] of lines) {
        const r = m.userData.r * e.width * k;
        for (let j = 0; j < pts.length - 1; j++, i++) {
          const len = pts[j].distanceTo(pts[j + 1]);
          // thin where it leaves its start (the hand, right by the eye), full width from 3 m on
          const taper = Math.min(1, 0.15 + pts[j].distanceTo(e.a) / 3);
          _boltObj.position.copy(pts[j]);
          _boltObj.scale.set(r * taper, r * taper, len);
          _boltObj.lookAt(pts[j + 1]);
          _boltObj.updateMatrix();
          m.setMatrixAt(i, _boltObj.matrix);
        }
      }
      m.count = n;
      m.instanceMatrix.needsUpdate = true;
    }
  }

  // ---------------------------------------------------------------- earth spikes

  castSpikes(aim, S = scaledSpell('spikes', 0)) {
    const t = this.aimTarget(aim, 5, S.range);
    let at;
    if (t) at = t.pos.clone();
    else {
      const r = this.rayTarget(aim.origin, aim.dir, S.range);
      at = r.point.addScaledVector(aim.dir, -0.6);
    }
    at.y = this.heightAt ? this.heightAt(at.x, at.z) : at.y;
    // the earth's rune circle flares where they rise
    this.circles.spawn('spikes', { pos: at, radius: S.radius * 1.1, life: 1.8, flash: 1.4, stage: Math.min(4, (S.stage ?? 1) + 1), speed: 2 });
    // rock spears burst out of the ground; a charged cast erupts in rings, one after another
    const rings = S.rings || 1;
    const radii = Array.from({ length: rings }, (_, k) => (S.radius * (k + 1)) / rings);
    const sum = radii.reduce((a, b) => a + b, 0);
    const big = Math.sqrt(S.sp ?? 1);
    let left = S.count ?? 11;
    for (let k = 0; k < rings; k++) {
      const n = k === rings - 1 ? left : Math.max(1, Math.round(((S.count ?? 11) * radii[k]) / sum));
      left -= n;
      const inner = k === 0 ? 0.6 : radii[k - 1] * 0.95;
      const group = new THREE.Group();
      group.position.copy(at);
      const spikes = [];
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + rand(-0.2, 0.2);
        const center = k === 0 && i === 0;
        const r = center ? 0 : rand(inner, Math.max(inner + 0.2, radii[k] * 0.9));
        const m = new THREE.Mesh(shardGeometry((i * 7 + k * 31) % 12, 1), this.rockMat());
        m.castShadow = true;
        m.position.set(Math.cos(a) * r, -2 * big, Math.sin(a) * r);
        m.rotation.set(rand(-0.35, 0.35), rand(0, 6), rand(-0.35, 0.35));
        m.scale.setScalar(rand(0.8, 1.35) * (center ? 1.4 : 1) * big);
        m.userData.s = m.scale.x;
        group.add(m);
        spikes.push(m);
      }
      this.scene.add(group);
      this.spikes.push({ group, spikes, t: -0.18 * k, ring: k, at, radius: radii[k], big, S });
    }
    // everything standing there is flung up
    const up = new THREE.Vector3();
    if (this.cast) {
      for (const c of this.cast.near(at.clone().setY(at.y + 0.8), S.radius)) {
        up.subVectors(c.pos, at).setY(0);
        const out = up.lengthSq() > 1e-4 ? up.normalize().multiplyScalar(2.5) : up.set(0, 0, 0);
        c.damage(S.damage, { type: 'spikes', push: out.setY(S.lift * (c.kind === 'golem' ? 0.6 : 1)) });
      }
      for (const r of this.cast.ragdolls) if (r.fade < 0 && r.position.distanceTo(at) < S.radius + 0.5) r.push(new THREE.Vector3(0, S.lift * 0.8, 0));
    }
    if (this.props) {
      for (const p of this.props.list) {
        if (!p.alive || this.props.position(p, up).distanceTo(at) > S.radius + 0.3) continue;
        this.props.kick(p, new THREE.Vector3(rand(-1.5, 1.5), S.lift * 0.85, rand(-1.5, 1.5)));
      }
    }
    this.shatter?.blast(at.clone().setY(at.y + 0.3), S.radius, S.power);
    for (const b of this.buildings) {
      if (b.center.distanceTo(at) > b.radius + S.radius) continue;
      const n = b.hit(at.clone().setY(at.y + 0.3), S.radius, S.power);
      if (n) {
        this.onBuildingHit?.(at, n);
        // what broke loose is thrown upward
        for (const part of b.parts.values()) {
          if (!part.active || part.gone || part.fade >= 0) continue;
          const tr = part.body.translation();
          if (Math.hypot(tr.x - at.x, tr.z - at.z) > S.radius + 0.5) continue;
          const v = part.body.linvel();
          part.body.setLinvel({ x: v.x, y: Math.max(v.y, S.lift * 0.5), z: v.z }, true);
        }
      }
    }
    if (this.player && Math.hypot(this.player.cur.x - at.x, this.player.cur.z - at.z) < S.radius * 0.7) this.player.push(new THREE.Vector3(0, 9, 0));
    if (this.fx) {
      this.fx.burst({ pos: at.clone().setY(at.y + 0.3), count: 60, color: ['#8a7a62', '#6e604c', '#a89878'], speed: [3, 9], upward: true,
        size: [0.1, 0.25], life: [0.6, 1.2], gravity: 14, drag: 0.6, intensity: 1 });
      this.fx.smoke({ pos: at, count: 26, color: ['#9a8e7c', '#7f7464', '#b0a491'], speed: [1.5, 4], upward: true,
        size: [1.4, 2.6], life: [1.2, 2.2], gravity: -0.6, drag: 1.5, opacity: 0.55, jitter: S.radius * 0.6 });
      this.fx.ring(at.clone().setY(at.y + 0.08), 0xc8a878, S.radius * 1.3, 0.5);
      if (this.textures) {
        this.fx.decal({ pos: at, map: this.textures.crackTexture(), size: S.radius * 2.4, life: 8, color: 0x2a2018, opacity: 0.8 });
        // the ground splits with a glow from below that cools
        this.fx.decal({ pos: at, map: this.textures.crackTexture(), size: S.radius * 2.2, glow: true, life: 2.2, color: 0x000000,
          coolFrom: new THREE.Color(2.4, 1.2, 0.3), cool: 1.8 });
      }
      this.fx.smoke({ pos: at, count: fxCount(10, S.s), color: ['#8a7e6c', '#6f6454'], speed: [0.5, 2], upward: true,
        dir: new THREE.Vector3(0, 3, 0), size: [2, 3.4], life: [2, 3], gravity: -0.3, drag: 0.8, opacity: 0.45, jitter: S.radius });
      this.fx.shake(0.22);
    }
    this.onBlast?.(at);
    this.sfx?.play('spikes', at, null, Math.min(2, Math.sqrt(S.s)));
  }

  // ---------------------------------------------------------------- force push

  castPush(aim, S = scaledSpell('push', 0)) {
    const o = aim.origin;
    const dir = aim.dir.clone();
    dir.y = dir.y * 0.6 + 0.1; // keep the push mostly level with a little lift
    dir.normalize();
    // stage III+: a full circle, everything thrown straight away from the player
    const angle = S.circle ? 360 : S.angle;
    const away = (p) => {
      if (!S.circle) return dir.clone();
      const d = p.clone().sub(o).setY(0);
      return d.lengthSq() < 1e-4 ? dir.clone() : d.normalize().setY(0.1).normalize();
    };
    if (this.cast) {
      for (const c of [...this.cast.list]) {
        if (!c.alive || !inCone(o, dir, c.aimPoint, S.length + c.radius, angle)) continue;
        const k = 1 - Math.min(1, c.aimPoint.distanceTo(o) / (S.length + 1));
        const push = away(c.aimPoint).multiplyScalar(S.force * (0.5 + 0.5 * k)).setY(4 + 3 * k);
        c.damage(c.team === 'raider' ? S.damage : 0, { type: 'push', push });
      }
      for (const r of this.cast.ragdolls) {
        if (r.fade < 0 && inCone(o, dir, r.position, S.length, angle)) r.push(away(r.position).multiplyScalar(S.force * 0.8).setY(3));
      }
    }
    // props and building pieces: one cone, or four quarter cones for a full circle
    const flat = dir.clone().setY(0).normalize();
    const cones = S.circle
      ? [flat, flat.clone().negate(), new THREE.Vector3(-flat.z, 0, flat.x), new THREE.Vector3(flat.z, 0, -flat.x)].map((d) => [d.setY(0.1).normalize(), 92])
      : [[dir, S.angle]];
    for (const [d, a] of cones) {
      this.props?.pushCone(o, d, S.length, a, S.force);
      this.shatter?.pushCone(o, d, S.length, a, S.power);
      for (const b of this.buildings) {
        if (b.center.distanceTo(o) > b.radius + S.length) continue;
        const n = b.pushCone(o, d, S.length, a, S.power);
        if (n) this.onBuildingHit?.(o, n);
      }
    }
    const feet = this.heightAt ? new THREE.Vector3(o.x, this.heightAt(o.x, o.z), o.z) : o.clone().setY(o.y - 1.6);
    if (S.circle) {
      // a ring of rippling air bursting out all round, and a dust shockwave along the ground
      const disc = new THREE.Mesh(DISC_GEO, makeRippleMaterial('#d8ccff', { bands: 5, speed: -4 }));
      disc.position.copy(feet).setY(feet.y + 0.6);
      this.scene.add(disc);
      this.waves.push({ m: disc, t: 0, dur: 0.5, disc: true, len: S.length });
      // the caster stands in this one, so it stays small and dim or it fills the screen
      this.circles.spawn('push', { pos: feet, radius: Math.min(4.5, S.length * 0.85), life: 0.9, grow: 0.25, flash: 0.6, open: 0.12, speed: 3, glow: 1.1 });
      this.fx?.shockwave(feet, S.length * 0.9, 0xc9b8ff);
    } else {
      // a see-through cone of rippling air, and the dust it sweeps along the ground
      const m = new THREE.Mesh(PUSH_GEO, makeRippleMaterial('#d8ccff', { bands: 6, speed: 6 }));
      m.position.copy(aim.hand);
      m.lookAt(aim.hand.clone().add(dir));
      this.scene.add(m);
      this.waves.push({ m, t: 0, dur: 0.45, r: Math.tan(((S.angle / 2) * Math.PI) / 180) * S.length, len: S.length });
      const flat = dir.clone().setY(0).normalize();
      this.fx?.smoke({ pos: feet.clone().addScaledVector(flat, 2).setY(feet.y + 0.3), count: fxCount(14, S.s), color: ['#9a8e7c', '#b0a491', '#7f7464'],
        speed: [0.5, 2], flat: 0.2, dir: flat.clone().multiplyScalar(S.force * 0.7), size: [0.8, 1.6], life: [0.6, 1.1], gravity: -0.2,
        drag: 1.6, opacity: 0.45, jitter: 1.5 });
      this.fx?.ring(feet, 0xc9b8ff, 2.5, 0.35);
    }
    this.fx?.burst({ pos: aim.hand.clone().addScaledVector(dir, 1.5), count: 40, color: ['#e6dcff', '#c9b8ff', '#ffffff'], speed: [4, 12],
      size: [0.15, 0.35], life: [0.25, 0.5], drag: 3, intensity: 2.2, jitter: 0.6 });
    this.fx?.shake(0.1);
    this.sfx?.play('push', o, null, Math.min(2, Math.sqrt(S.s)));
  }

  /** Rock for the earth spikes: the game's rock texture when there is one. */
  rockMat() {
    if (!this.spikeMat) {
      this.spikeMat = this.textures?.rockTexture
        ? new THREE.MeshStandardMaterial({ map: this.textures.rockTexture(), color: 0xb0a090, roughness: 0.95, flatShading: true })
        : SPIKE_MAT;
    }
    return this.spikeMat;
  }

  update(dt) {
    this.cooldown = Math.max(0, this.cooldown - dt);
    for (const k in this.cooldowns) this.cooldowns[k] = Math.max(0, this.cooldowns[k] - dt);
    this.updateProjectiles(dt);
    this.circles.update(dt);
    this.bolts = this.bolts.filter((b) => {
      b.t += dt;
      if (b.t < b.dur) {
        b.next -= dt;
        if (b.next <= 0) {
          b.next = 0.07;
          this.drawBolt(b);
        }
        b.g.visible = Math.random() > 0.15 || b.t < 0.05;
        return true;
      }
      // the afterimage burned into the eye fades away
      b.g.visible = true;
      const k = Math.max(0, 1 - (b.t - b.dur) / b.after);
      b.core.opacity = k * 0.7;
      b.glow.opacity = b.glowPeak * k;
      if (k > 0) return true;
      this.endBolt(b);
      return false;
    });
    this.spikes = this.spikes.filter((s) => {
      const before = s.t;
      s.t += dt;
      const t = s.t;
      if (before < 0 && t >= 0 && s.ring > 0) this.fx?.ring(s.at.clone().setY(s.at.y + 0.08), 0xc8a878, s.radius * 1.15, 0.45);
      const b = s.big ?? 1;
      let y;
      if (t < 0) y = -2 * b;
      else if (t < 0.18) {
        const k = t / 0.18 - 1; // ease-out-back: bursts up past its rest and settles
        y = -2 * b + 2 * b * (1 + 2.70158 * k * k * k + 1.70158 * k * k);
      } else if (t < 2.6) y = 0;
      else y = -((t - 2.6) / 0.6) * 1.6 * b;
      if (before < 2.6 && t >= 2.6 && this.fx) {
        // the spikes crumble: pebbles and dust as they sink
        for (const m of s.spikes) {
          const q = s.at.clone().add(m.position).setY(s.at.y + 0.8 * b);
          this.fx.burst({ pos: q, count: 3, color: ['#8a7a62', '#6e604c', '#a89878'], speed: [1, 3], upward: true,
            size: [0.08, 0.16], life: [0.5, 0.9], gravity: 14, drag: 0.5, intensity: 0.9, jitter: 0.5 * b });
        }
        this.fx.smoke({ pos: s.at, count: fxCount(6, s.S?.s ?? 1), color: ['#9a8e7c', '#7f7464'], speed: [0.5, 1.5], upward: true,
          size: [1, 2], life: [1, 1.6], gravity: -0.4, drag: 1.5, opacity: 0.4, jitter: s.radius });
      }
      for (const m of s.spikes) {
        m.position.y = y;
        if (t > 2.6) m.scale.setScalar(m.userData.s * Math.max(0.3, 1 - (t - 2.6) / 0.8));
      }
      if (t < 3.2) return true;
      this.scene.remove(s.group);
      return false;
    });
    this.delayed = this.delayed.filter((d) => {
      d.t -= dt;
      if (d.t > 0) return true;
      d.fn();
      return false;
    });
    this.whirls = this.whirls.filter((w) => {
      w.t += dt;
      w.tick -= dt;
      if (w.tick <= 0) {
        w.tick = 0.5;
        this.hurtAround(w.pos, w.radius, 2, 6, 'fire', true);
        for (const b of this.buildings) if (b.center && b.center.distanceTo(w.pos) < b.radius + w.radius) this.fire?.ignite(b, w.pos, 1);
      }
      return w.t < w.life;
    });
    this.fields = this.fields.filter((f) => {
      if (f.update(dt)) return true;
      f.dispose();
      return false;
    });
    this.waves = this.waves.filter((w) => {
      w.t += dt;
      const k = Math.min(1, w.t / w.dur);
      const e = 1 - Math.pow(1 - k, 2.5);
      if (w.disc) w.m.scale.set(0.5 + w.len * e, 1, 0.5 + w.len * e);
      else w.m.scale.set(w.r * e + 0.1, w.r * e + 0.1, w.len * (0.3 + 0.7 * e));
      w.m.material.uniforms.uFade.value = 1 - k * k;
      if (k < 1) return true;
      this.scene.remove(w.m);
      releaseShader(w.m.material);
      return false;
    });
  }

  endBolt(b) {
    this.scene.remove(b.g);
    for (const m of b.g.children) m.dispose();
    b.core.dispose();
    b.glow.dispose();
  }

  clear() {
    for (const p of this.projectiles) this.scene.remove(p.ball);
    for (const b of this.bolts) this.endBolt(b);
    for (const s of this.spikes) this.scene.remove(s.group);
    for (const w of this.waves) this.scene.remove(w.m);
    for (const f of this.fields) f.dispose();
    this.circles.clear();
    this.fields = [];
    this.projectiles = [];
    this.bolts = [];
    this.spikes = [];
    this.waves = [];
    this.whirls = [];
    this.delayed = [];
  }
}
