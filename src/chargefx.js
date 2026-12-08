// The spell gathering in your hand while it charges: an orb in front of the casting hand that grows with
// the charge, ringed by the spell's rune circle (one more turning ring per stage), with a look of its own
// per spell (churning flame and embers drawn in; crackling arcs; a rune circle on the ground where the
// spikes will rise; swirling rings of air; a churning water orb; a mint gale; a black core in a crimson
// halo; a small white-hot sun; a blue and a red orb circling closer), a light that rises with it, and a
// pulse at each new stage.
// On release the circle flashes and flies on ahead. Used by main.js; drawn with the shaders in shaders.js.
import * as THREE from 'three';
import { makeFlameMaterial, makeArcMaterial, makeRippleMaterial } from './shaders.js';
import { SPELLS, scaledSpell, stageOf } from './rules.js';
import { RuneCircle, RuneCircles } from './runecircle.js';

/** Effect counts for a spell of size s grow with √s, not s (the particle pool is shared). */
export const fxCount = (base, s) => Math.round(base * Math.sqrt(Math.max(1, s)));

/**
 * Orb radius at c = 0, its largest radius, and how far past the hand point it floats; the rune circle
 * round it: radius at c = 0 and growth per charge level (up to c = 4).
 */
export const ORB = { base: 0.022, perC: 0.55, max: 0.07, ahead: 0.6, circle: 0.085, circlePerC: 0.3 };
const Z = new THREE.Vector3(0, 0, 1);
const _n = new THREE.Vector3();
const _r = new THREE.Vector3();
const _u = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

const rand = (a, b) => a + Math.random() * (b - a);
const SPHERE = new THREE.IcosahedronGeometry(1, 4);
const TORUS = new THREE.TorusGeometry(1, 0.035, 6, 64);

export class ChargeOrb {
  constructor(scene, fx) {
    this.scene = scene;
    this.fx = fx;
    this.group = new THREE.Group();
    this.group.visible = false;
    scene.add(this.group);
    this.cores = {
      fire: makeFlameMaterial({ boil: 0.3, speed: 2.4, glow: 0.55 }),
      lightning: makeArcMaterial('#3f8fd0'),
      spikes: makeArcMaterial('#a8703a', { flicker: 0 }),
      push: makeArcMaterial('#8a78c8', { flicker: 0 }),
      water: makeRippleMaterial('#7ff6e8', { bands: 4, speed: 4 }),
      wind: makeArcMaterial('#5fd890', { flicker: 0 }),
      dark: new THREE.MeshBasicMaterial({ color: '#07000a', fog: false }), // black: additive glow cannot draw it
      nuke: makeFlameMaterial({ hot: '#ffffff', mid: '#fff6a0', rim: '#ff8a10', boil: 0.4, speed: 3, glow: 0.9 }),
      void: makeArcMaterial('#c89cff', { flicker: 0 }),
    };
    this.core = new THREE.Mesh(SPHERE, this.cores.fire);
    this.core.renderOrder = 5;
    this.group.add(this.core);

    // fire: a soft outer heat halo
    const halo = new THREE.Mesh(SPHERE, makeFlameMaterial({ hot: '#ffb347', mid: '#ff5a1f', rim: '#300800', boil: 0.5, speed: 1.2, glow: 0.4 }));
    halo.material.uniforms.uFade.value = 0.45;
    // lightning: arcs that crackle around the orb, re-drawn every 50 ms
    const arcs = new THREE.Group();
    this.arcLines = [];
    for (let i = 0; i < 5; i++) {
      const g = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(8 * 3), 3));
      const line = new THREE.Line(g, new THREE.LineBasicMaterial({
        color: new THREE.Color(1.4, 2.2, 4), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
      }));
      line.frustumCulled = false;
      arcs.add(line);
      this.arcLines.push(line);
    }
    this.arcT = 0;
    // earth spikes: a rune circle opens on the ground where they will rise (in the world, not at the hand)
    this.ground = new RuneCircle('spikes', { glow: 2.4 });
    this.ground.group.rotation.x = -Math.PI / 2;
    const spikesPart = new THREE.Group();
    spikesPart.add(this.ground.group);
    scene.add(spikesPart);
    // force push: rings of air swirling round the hand
    const swirl = new THREE.Group();
    this.swirls = [];
    for (let i = 0; i < 3; i++) {
      const r = new THREE.Mesh(TORUS, makeRippleMaterial('#e6dcff', { bands: 3, speed: 3 + i }));
      r.rotation.set(rand(0, 3), rand(0, 3), 0);
      swirl.add(r);
      this.swirls.push({ m: r, spin: new THREE.Vector3(rand(2, 4), rand(-3, 3), rand(1, 3)) });
    }
    // water and wind: rings turning round the orb (a churning sphere of water; a little gale)
    const spinRings = (color, n, opts) => {
      const g = new THREE.Group();
      const list = [];
      for (let i = 0; i < n; i++) {
        const r = new THREE.Mesh(TORUS, makeRippleMaterial(color, opts));
        r.rotation.set(rand(0, 3), rand(0, 3), 0);
        g.add(r);
        list.push({ m: r, spin: new THREE.Vector3(rand(2, 4), rand(-3, 3), rand(1, 3)) });
      }
      return [g, list];
    };
    const [water, waterRings] = spinRings('#9ffff2', 4, { bands: 2, speed: 5 });
    const [wind, windRings] = spinRings('#c8ffd8', 3, { bands: 5, speed: 8 });
    this.spinRings = { water: waterRings, wind: windRings };
    // dark: a crimson halo round the black core
    const darkHalo = new THREE.Mesh(SPHERE, makeRippleMaterial('#ff2d55', { bands: 3, speed: -3 }));
    // nuke: the sun's corona
    const corona = new THREE.Mesh(SPHERE, makeFlameMaterial({ hot: '#fffbe0', mid: '#ffd23a', rim: '#ff5a00', boil: 0.6, speed: 2, glow: 0.5 }));
    corona.material.uniforms.uFade.value = 0.5;
    // void: a blue orb and a red orb, circling the hand point closer and faster as the charge grows
    const voidPart = new THREE.Group();
    this.voidOrbs = ['#4aa8ff', '#ff3b3b'].map((c) => {
      const m = new THREE.Mesh(SPHERE, makeArcMaterial(c, { flicker: 0 }));
      voidPart.add(m);
      return m;
    });
    this.voidAngle = 0;
    this.parts = { fire: halo, lightning: arcs, spikes: spikesPart, push: swirl, water, wind, dark: darkHalo, nuke: corona, void: voidPart };
    this.group.add(halo, arcs, swirl, water, wind, darkHalo, corona, voidPart);
    for (const p of Object.values(this.parts)) p.visible = false;

    // the light stays in the scene (lights coming and going would recompile every lit material)
    // a rune circle per spell, opening round the orb as it charges; and the flashes left by releases
    this.handCircles = {};
    for (const k of Object.keys(this.cores)) {
      const c = new RuneCircle(k, { glow: 2 });
      c.group.visible = false;
      scene.add(c.group);
      this.handCircles[k] = c;
    }
    this.circle = this.handCircles.fire;
    this.circles = new RuneCircles(scene);
    this.dir = new THREE.Vector3(0, 0, -1);

    this.light = new THREE.PointLight(0xffffff, 0, 9, 2);
    scene.add(this.light);
    this.size = 0;
    this.pulseT = 0;
    this.t = 0;
  }

  /** A new stage: a short bright pop. */
  pulse() {
    this.pulseT = 0.22;
  }

  /** The spell is let go: its circle flashes and flies on ahead as it fades. */
  release(spell, c = 0) {
    const from = this.handCircles[spell];
    if (!from) return;
    this.circles.spawn(spell, {
      pos: from.group.position, normal: _n.copy(this.dir).negate(), radius: from.group.scale.x * 1.2, life: 0.5,
      grow: 2, vel: this.dir.clone().multiplyScalar(6), flash: 1.6, open: 0.01, stage: stageOf(c), speed: 3,
    });
  }

  /**
   * @param o.spell    charging spell, or null (hidden)
   * @param o.c        charge level
   * @param o.hand     where the spell leaves the hand (world)
   * @param o.dir      view direction (unit)
   * @param o.aimPoint where the crosshair meets the world (for the ground glow), or null
   */
  update(dt, { spell, c = 0, hand, dir, aimPoint = null }) {
    this.t += dt;
    this.pulseT = Math.max(0, this.pulseT - dt);
    this.circles.update(dt);
    if (dir) this.dir.copy(dir);
    for (const [k, c] of Object.entries(this.handCircles)) c.group.visible = k === spell;
    if (!spell) {
      this.group.visible = false;
      for (const p of Object.values(this.parts)) p.visible = false;
      this.light.intensity = 0;
      return;
    }
    const S = scaledSpell(spell, c);
    const s = S.s;
    const pop = 1 + (this.pulseT / 0.22) * 1.6;
    this.size = Math.min(ORB.max, ORB.base * (1 + ORB.perC * c));
    this.group.visible = true;
    this.group.position.copy(hand).addScaledVector(dir, ORB.ahead);
    this.core.material = this.cores[spell];
    this.core.scale.setScalar(this.size * (1 + 0.06 * Math.sin(this.t * 18)) * (1 + (pop - 1) * 0.25));
    for (const [k, p] of Object.entries(this.parts)) p.visible = k === spell;
    // the rune circle: one ring per stage, the rim lighting round as the stage fills, turning faster
    const circle = (this.circle = this.handCircles[spell]);
    const stage = stageOf(c);
    circle.group.position.copy(this.group.position);
    circle.group.quaternion.setFromUnitVectors(Z, _n.copy(dir).negate());
    circle.group.scale.setScalar(ORB.circle * (1 + ORB.circlePerC * Math.min(c, 4)) * (1 + (pop - 1) * 0.15));
    circle.set({ stage, fill: c >= 3 ? Math.min(1, c - 3) : c % 1, fade: 1, flash: pop - 1 });
    circle.speed = 1 + 0.6 * Math.min(c, 4);
    circle.update(dt);
    const color = new THREE.Color(SPELLS[spell].color);
    this.light.color.copy(color);
    this.light.position.copy(this.group.position);
    this.light.intensity = (2 + 2.5 * Math.min(c, 4)) * pop * (spell === 'lightning' ? 0.7 + Math.random() * 0.6 : 1);

    const center = this.group.position;
    const fx = this.fx;
    if (spell === 'fire') {
      this.parts.fire.scale.setScalar(this.size * 1.2);
      // embers drawn in from all round, spiralling as they come
      const n = fxCount(2, s);
      for (let i = 0; i < n; i++) {
        const off = new THREE.Vector3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).normalize().multiplyScalar(this.size * rand(3, 5));
        const p = center.clone().add(off);
        const v = off.clone().multiplyScalar(-3).add(new THREE.Vector3(-off.z, 0, off.x).multiplyScalar(4));
        fx?.burst({ pos: p, count: 1, dir: v, speed: [0, 0.05], size: [0.02, 0.05], life: [0.22, 0.32], drag: 0,
          color: ['#ffd27a', '#ff8a3d', '#ffefc0'], intensity: 3 });
      }
    } else if (spell === 'lightning') {
      this.arcT -= dt;
      if (this.arcT <= 0) {
        this.arcT = 0.05;
        const live = Math.min(this.arcLines.length, 2 + Math.floor(c));
        this.arcLines.forEach((line, i) => {
          line.visible = i < live;
          if (!line.visible) return;
          const a = new THREE.Vector3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).normalize();
          const b = new THREE.Vector3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).normalize();
          const p = line.geometry.attributes.position;
          for (let k = 0; k < 8; k++) {
            const t = k / 7;
            const d = a.clone().lerp(b, t).normalize().multiplyScalar(this.size * (1.1 + Math.sin(t * Math.PI) * rand(0.6, 1.4)));
            p.setXYZ(k, d.x, d.y, d.z);
          }
          p.needsUpdate = true;
        });
        if (Math.random() < 0.5) {
          fx?.burst({ pos: center, count: fxCount(1, s), speed: [0.3, 1.2], size: [0.02, 0.04], life: [0.1, 0.2],
            color: ['#e8f6ff', '#7fd4ff'], intensity: 3, jitter: this.size * 2 });
        }
      }
    } else if (spell === 'spikes') {
      const part = this.parts.spikes;
      part.visible = !!aimPoint;
      if (aimPoint) {
        part.position.copy(aimPoint).setY(aimPoint.y + 0.07);
        const r = S.radius * (0.97 + 0.03 * Math.sin(this.t * 6));
        this.ground.group.scale.setScalar(r);
        this.ground.set({ stage: Math.min(4, stage + 1), fill: c >= 3 ? Math.min(1, c - 3) : c % 1, fade: 0.75, flash: pop - 1 });
        this.ground.update(dt);
        if (Math.random() < 0.6) {
          fx?.burst({ pos: aimPoint, count: fxCount(1, s), speed: [0.4, 1.4], upward: true, size: [0.05, 0.12], life: [0.4, 0.8],
            gravity: 2, color: ['#ffb05a', '#e0a96a', '#8a6a4a'], intensity: 1.6, jitter: r * 1.4, flat: 1 });
        }
      }
    } else if (spell === 'push') {
      this.turn(this.swirls, dt, c, 1.8, 0.25);
    } else if (spell === 'water') {
      this.turn(this.spinRings.water, dt, c, 1.15, 0.1);
      if (Math.random() < 0.5) this.drawIn(center, s, ['#bffcf4', '#2fd6c4', '#e8fffb'], 4);
    } else if (spell === 'wind') {
      this.turn(this.spinRings.wind, dt, c * 2, 1.6, 0.4);
      if (Math.random() < 0.6) this.drawIn(center, s, ['#e2ffe9', '#8dffb4'], 6);
    } else if (spell === 'dark') {
      this.parts.dark.scale.setScalar(this.size * (1.35 + 0.08 * Math.sin(this.t * 7)));
      this.drawIn(center, s, ['#ff2d55', '#3a0010', '#ff8aa0'], 3);
    } else if (spell === 'nuke') {
      // a small sun: brighter and wider as it grows
      this.core.scale.multiplyScalar(1 + 0.15 * Math.min(c, 4));
      this.parts.nuke.scale.setScalar(this.core.scale.x * 1.5);
      if (Math.random() < 0.4) this.drawIn(center, s, ['#ffffff', '#fff38a', '#ffb02e'], 2);
    } else if (spell === 'void') {
      this.core.scale.multiplyScalar(0.6);
      const k = Math.min(c, 4) / 4;
      this.voidAngle += dt * (2 + 3 * Math.min(c, 4));
      const gap = 0.11 * (1 - 0.6 * k);
      const right = _r.crossVectors(dir, UP);
      if (right.lengthSq() < 1e-6) right.set(1, 0, 0); // aiming straight up or down
      right.normalize();
      const up = _u.crossVectors(right, dir).normalize();
      this.voidOrbs.forEach((m, i) => {
        const a = this.voidAngle + i * Math.PI;
        m.position.copy(right).multiplyScalar(Math.cos(a) * gap).addScaledVector(up, Math.sin(a) * gap);
        m.scale.setScalar(this.size * (0.55 + 0.1 * k));
      });
    }
  }

  /** Spin a set of rings round the orb, faster as the charge grows. */
  turn(rings, dt, c, scale, wobble) {
    for (const w of rings) {
      w.m.rotation.x += w.spin.x * dt * (1 + c * 0.4);
      w.m.rotation.y += w.spin.y * dt * (1 + c * 0.4);
      w.m.rotation.z += w.spin.z * dt;
      w.m.scale.setScalar(this.size * (scale + wobble * Math.sin(this.t * 5 + w.spin.x)));
    }
  }

  /** A mote drawn in towards the orb from round it, spiralling as it comes. */
  drawIn(center, s, color, swirl) {
    const n = fxCount(1, s);
    for (let i = 0; i < n; i++) {
      const off = new THREE.Vector3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).normalize().multiplyScalar(this.size * rand(3, 5));
      const v = off.clone().multiplyScalar(-3).add(new THREE.Vector3(-off.z, 0, off.x).multiplyScalar(swirl));
      this.fx?.burst({ pos: center.clone().add(off), count: 1, dir: v, speed: [0, 0.05], size: [0.015, 0.04], life: [0.22, 0.32],
        drag: 0, color, intensity: 2.5 });
    }
  }
}
