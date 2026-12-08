// The charging orb and the shaders the spell effects are drawn with (no renderer: three objects only).
import { it, expect } from 'vitest';
import * as THREE from 'three';
import { fxCount, ChargeOrb, ORB } from '../src/chargefx.js';
import { makeFlameMaterial, makeRippleMaterial, makeArcMaterial, tickShaders, releaseShader } from '../src/shaders.js';

/** An FX stand-in that counts what is emitted. */
function stubFx() {
  const f = { particles: 0, smoke: 0 };
  f.burst = (o) => (f.particles += o.count);
  f.smoke = (o) => (f.smoke += o.count);
  f.flash = () => {};
  f.ring = () => {};
  return f;
}

const hand = new THREE.Vector3(0, 1.6, 0);
const look = new THREE.Vector3(0, 0, -1);

it('effect counts grow with the square root of size', () => {
  expect(fxCount(10, 1)).toBe(10);
  expect(fxCount(10, 4)).toBe(20);
});

it('the orb is hidden when idle and grows with charge, up to a cap', () => {
  const scene = new THREE.Scene();
  const orb = new ChargeOrb(scene, stubFx());
  orb.update(1 / 60, { spell: null, c: 0, hand, dir: look });
  expect(orb.group.visible).toBe(false);
  orb.update(1 / 60, { spell: 'fire', c: 0, hand, dir: look });
  expect(orb.group.visible).toBe(true);
  const small = orb.size;
  orb.update(1 / 60, { spell: 'fire', c: 2, hand, dir: look });
  expect(orb.size).toBeGreaterThan(small);
  orb.update(1 / 60, { spell: 'fire', c: 20, hand, dir: look });
  expect(orb.size).toBeLessThanOrEqual(ORB.max);
});

it('every spell has its own charging look', () => {
  const scene = new THREE.Scene();
  const orb = new ChargeOrb(scene, stubFx());
  const seen = new Set();
  for (const spell of ['fire', 'lightning', 'spikes', 'push']) {
    orb.update(1 / 60, { spell, c: 1, hand, dir: look, aimPoint: new THREE.Vector3(0, 0, -10) });
    seen.add(orb.core.material);
    expect(orb.parts[spell].visible).toBe(true);
    for (const other of ['fire', 'lightning', 'spikes', 'push']) if (other !== spell) expect(orb.parts[other].visible).toBe(false);
  }
  expect(seen.size).toBe(4);
});

it('particle counts stay within the pool at c=20', () => {
  const scene = new THREE.Scene();
  const fx = stubFx();
  const orb = new ChargeOrb(scene, fx);
  for (const spell of ['fire', 'lightning', 'spikes', 'push']) {
    for (let i = 0; i < 120; i++) orb.update(1 / 60, { spell, c: 20, hand, dir: look, aimPoint: new THREE.Vector3(0, 0, -10) });
  }
  expect(fx.particles).toBeGreaterThan(0);
  expect(fx.particles).toBeLessThan(6000);
});

it('a stage-up pulse brightens the orb for a moment', () => {
  const scene = new THREE.Scene();
  const orb = new ChargeOrb(scene, stubFx());
  orb.update(1 / 60, { spell: 'fire', c: 1, hand, dir: look });
  const before = orb.light.intensity;
  orb.pulse();
  orb.update(1 / 60, { spell: 'fire', c: 1, hand, dir: look });
  expect(orb.light.intensity).toBeGreaterThan(before);
  for (let i = 0; i < 30; i++) orb.update(1 / 60, { spell: 'fire', c: 1, hand, dir: look });
  expect(orb.light.intensity).toBeLessThan(before * 1.5);
});

it('shader materials share a clock', () => {
  const mats = [makeFlameMaterial(), makeRippleMaterial('#c9b8ff'), makeArcMaterial('#7fd4ff')];
  for (const m of mats) {
    expect(m).toBeInstanceOf(THREE.ShaderMaterial);
    expect(m.uniforms.uTime).toBeTruthy();
    expect(m.uniforms.uFade.value).toBe(1);
  }
  const t0 = mats.map((m) => m.uniforms.uTime.value);
  tickShaders(0.5);
  mats.forEach((m, i) => expect(m.uniforms.uTime.value).toBeCloseTo(t0[i] + 0.5));
  releaseShader(mats[0]);
  tickShaders(0.5);
  expect(mats[0].uniforms.uTime.value).toBeCloseTo(t0[0] + 0.5);
  expect(mats[1].uniforms.uTime.value).toBeCloseTo(t0[1] + 1);
});

// ---------------------------------------------------------------- shapes for the detailed effects
import { boltPath, shardGeometry } from '../src/spells.js';

it('a bolt runs from end to end, jagged, with side branches, the same for the same seed', () => {
  const a = new THREE.Vector3(0, 0, 0);
  const b = new THREE.Vector3(10, 0, 0);
  const p = boltPath(a, b, 7);
  expect(p.main[0].distanceTo(a)).toBeLessThan(1e-6);
  expect(p.main.at(-1).distanceTo(b)).toBeLessThan(1e-6);
  expect(p.main.length).toBeGreaterThanOrEqual(8);
  expect(p.main.some((q) => Math.abs(q.y) > 0.05 || Math.abs(q.z) > 0.05)).toBe(true);
  expect(p.branches.length).toBe(2);
  for (const br of p.branches) expect(br.length).toBeGreaterThanOrEqual(3);
  const again = boltPath(a, b, 7);
  again.main.forEach((q, i) => expect(q.distanceTo(p.main[i])).toBeLessThan(1e-9));
  const other = boltPath(a, b, 8);
  expect(other.main.some((q, i) => q.distanceTo(p.main[i]) > 1e-3)).toBe(true);
});

it('rock shards are faceted and differ from one seed to the next', () => {
  const g1 = shardGeometry(1, 1);
  const g2 = shardGeometry(2, 1);
  const a1 = g1.attributes.position.array;
  const a2 = g2.attributes.position.array;
  expect(g1.attributes.position.count).toBeGreaterThan(12);
  expect([...a1].some((v, i) => Math.abs(v - a2[i]) > 1e-3)).toBe(true);
  g1.computeBoundingSphere();
  expect(g1.boundingSphere.radius).toBeLessThanOrEqual(1.5 * 1.8);
  expect(shardGeometry(1, 1)).toBe(g1); // cached per seed
});

it('a bolt is drawn with a fixed number of meshes however long it is', async () => {
  const { Spells } = await import('../src/spells.js');
  const scene = new THREE.Scene();
  const spells = Object.create(Spells.prototype);
  spells.scene = scene;
  spells.bolts = [];
  spells.bolt(new THREE.Vector3(0, 0, 0), new THREE.Vector3(70, 0, 0), 1);
  const e = spells.bolts[0];
  let meshes = 0;
  e.g.traverse((o) => { if (o.isMesh) meshes++; });
  expect(meshes).toBeLessThanOrEqual(2);
  const g = e.g;
  spells.drawBolt(e); // a crackle re-draw reuses what it has
  expect(e.g).toBe(g);
});

// ---------------------------------------------------------------- rune circles at the hand
import { scaledSpell } from '../src/rules.js';

it('a rune circle opens round the charging orb, one ring per stage, facing you', () => {
  const orb = new ChargeOrb(new THREE.Scene(), stubFx());
  orb.update(1 / 60, { spell: 'fire', c: 0.5, hand, dir: look });
  expect(orb.circle.group.visible).toBe(true);
  expect(orb.circle.style).toBe('fire');
  expect(orb.circle.layers.filter((m) => m.visible).length).toBe(1);
  const small = orb.circle.group.scale.x;
  orb.update(1 / 60, { spell: 'fire', c: 2.5, hand, dir: look });
  expect(orb.circle.layers.filter((m) => m.visible).length).toBe(3);
  expect(orb.circle.group.scale.x).toBeGreaterThan(small);
  const n = new THREE.Vector3(0, 0, 1).applyQuaternion(orb.circle.group.quaternion);
  expect(n.dot(look)).toBeLessThan(-0.99);
  orb.update(1 / 60, { spell: 'lightning', c: 1, hand, dir: look });
  expect(orb.circle.style).toBe('lightning');
  orb.update(1 / 60, { spell: null, hand, dir: look });
  expect(orb.circle.group.visible).toBe(false);
});

it('letting go flashes the circle out ahead, and it fades', () => {
  const orb = new ChargeOrb(new THREE.Scene(), stubFx());
  orb.update(1 / 60, { spell: 'push', c: 1.2, hand, dir: look });
  orb.release('push', 1.2);
  expect(orb.circles.list.length).toBe(1);
  const z0 = orb.circles.list[0].group.position.z;
  orb.update(0.2, { spell: null, hand, dir: look });
  expect(orb.circles.list[0].group.position.z).toBeLessThan(z0); // flies on ahead (−z)
  for (let i = 0; i < 60; i++) orb.update(1 / 60, { spell: null, hand, dir: look });
  expect(orb.circles.list.length).toBe(0);
});

it('earth spikes charge a rune circle on the ground where they will rise', () => {
  const orb = new ChargeOrb(new THREE.Scene(), stubFx());
  const aimPoint = new THREE.Vector3(3, 0, -10);
  orb.update(1 / 60, { spell: 'spikes', c: 1, hand, dir: look, aimPoint });
  const g = orb.ground.group;
  const at = g.getWorldPosition(new THREE.Vector3());
  expect(Math.hypot(at.x - 3, at.z + 10)).toBeLessThan(0.01);
  expect(g.getWorldScale(new THREE.Vector3()).x).toBeCloseTo(scaledSpell('spikes', 1).radius, 0);
  expect(new THREE.Vector3(0, 0, 1).applyQuaternion(g.getWorldQuaternion(new THREE.Quaternion())).y).toBeCloseTo(1);
  orb.update(1 / 60, { spell: 'fire', c: 1, hand, dir: look });
  expect(orb.parts.spikes.visible).toBe(false);
});

it('a bolt is thin where it leaves the hand, so it does not fill the view', async () => {
  const { Spells } = await import('../src/spells.js');
  const spells = Object.create(Spells.prototype);
  spells.scene = new THREE.Scene();
  spells.bolts = [];
  spells.bolt(new THREE.Vector3(0, 0, 0), new THREE.Vector3(20, 0, 0), 1);
  const glow = spells.bolts[0].inst[1];
  const width = (i) => {
    const m = new THREE.Matrix4();
    glow.getMatrixAt(i, m);
    const s = new THREE.Vector3();
    m.decompose(new THREE.Vector3(), new THREE.Quaternion(), s);
    return s.x;
  };
  expect(width(0)).toBeLessThan(width(8) * 0.5);
});

// ---------------------------------------------------------------- the five newer spells
import { SPELL_ORDER } from '../src/rules.js';

it('every spell has a charge circle per stage', () => {
  const orb = new ChargeOrb(new THREE.Scene(), stubFx());
  for (const spell of SPELL_ORDER) {
    for (const [c, rings] of [[0.5, 1], [2.5, 3]]) {
      orb.update(1 / 60, { spell, c, hand, dir: look, aimPoint: new THREE.Vector3(0, 0, -10) });
      expect(orb.circle.style).toBe(spell);
      expect(orb.circle.layers.filter((m) => m.visible).length).toBe(rings);
    }
    expect(orb.parts[spell].visible).toBe(true);
  }
});

it('void charge orbs close in as the charge grows', () => {
  const orb = new ChargeOrb(new THREE.Scene(), stubFx());
  const gap = (c) => {
    orb.update(1 / 60, { spell: 'void', c, hand, dir: look });
    const [blue, red] = orb.voidOrbs;
    return blue.getWorldPosition(new THREE.Vector3()).distanceTo(red.getWorldPosition(new THREE.Vector3()));
  };
  const wide = gap(0.5);
  expect(wide).toBeGreaterThan(0);
  expect(gap(3)).toBeLessThan(wide);
  orb.update(1 / 60, { spell: 'fire', c: 1, hand, dir: look });
  expect(orb.parts.void.visible).toBe(false);
});
