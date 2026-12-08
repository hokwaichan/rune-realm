import { it, expect, beforeAll } from 'vitest';
import * as THREE from 'three';
import { Village, layout } from '../src/village.js';
import { createPhysics } from '../src/physics.js';
import { createTerrainCollider, heightAt, WATER, roadX } from '../src/terrain.js';

let v;
let physics;
beforeAll(async () => {
  physics = await createPhysics();
  createTerrainCollider(physics);
  v = new Village({ physics, scene: new THREE.Scene() });
  physics.world.step();
});

/** World-space xz rectangle of a building's footprint (pieces below 1.5 m, so roofs don't count). */
function footprint(b) {
  const lo = new THREE.Vector2(Infinity, Infinity);
  const hi = new THREE.Vector2(-Infinity, -Infinity);
  const c = new THREE.Vector3();
  for (const p of b.template) {
    if (p.min[1] > 1.5) continue;
    for (const x of [p.min[0], p.max[0]]) for (const z of [p.min[2], p.max[2]]) {
      c.set(x, 0, z).applyMatrix4(b.matrix);
      lo.min(new THREE.Vector2(c.x, c.z));
      hi.max(new THREE.Vector2(c.x, c.z));
    }
  }
  return { lo, hi };
}

it('places every structure in the spec, with the fortress and both watchtowers', () => {
  const names = v.buildings.map((b) => b.name);
  for (const n of ['Tavern', 'Bakery', 'Smithy', 'Apothecary', 'Armorer', 'Town Hall', 'Tailor', 'Well', 'Bridge',
    'Chapel ruins', 'Gatehouse', 'Keep']) expect(names).toContain(n);
  expect(names.filter((n) => n === 'Watchtower')).toHaveLength(2);
  expect(names.filter((n) => n === 'Fort tower')).toHaveLength(4);
  expect(names.filter((n) => n === 'Fort wall').length).toBeGreaterThanOrEqual(5);
  expect(names.filter((n) => n === 'Market stall').length).toBeGreaterThanOrEqual(4);
  expect(names).toContain('Lamp post');
  expect(names).toContain('Fence');
});

it('no two structures stand inside each other', () => {
  const list = v.buildings.filter((b) => b.name !== 'Fence').map((b) => ({ b, ...footprint(b) }));
  const bad = [];
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i];
      const c = list[j];
      const ox = Math.min(a.hi.x, c.hi.x) - Math.max(a.lo.x, c.lo.x);
      const oz = Math.min(a.hi.y, c.hi.y) - Math.max(a.lo.y, c.lo.y);
      if (ox > 0.05 && oz > 0.05) bad.push(`${a.b.name} / ${c.b.name}`);
    }
  }
  expect(bad).toEqual([]);
});

it('everything but the bridge stands on dry ground, and houses keep off the road', () => {
  for (const s of layout()) {
    if (s.name === 'Bridge') continue;
    expect(heightAt(s.x, s.z), s.name).toBeGreaterThan(WATER + 0.5);
    if (s.kind === 'house') expect(Math.abs(s.x - roadX(s.z)), s.name).toBeGreaterThan(8);
  }
});

it('archers have six perches: two watchtowers and four fort towers, each with a way up on the ground', () => {
  expect(v.perches).toHaveLength(6);
  for (const p of v.perches) {
    expect(p.pos.y).toBeGreaterThan(p.base.y + 6);
    expect(v.perchStanding(p)).toBe(true);
    expect(Math.hypot(p.base.x - p.pos.x, p.base.z - p.pos.z)).toBeGreaterThan(1.5);
  }
});

it('every house chimney smokes, and stats start at zero', () => {
  expect(v.chimneys.length).toBeGreaterThanOrEqual(10);
  expect(v.rubble()).toBe(0);
  expect(v.destroyed()).toBe(0);
});

it('Rebuild Millbrook puts a wrecked building back as new, in the same shared array', () => {
  const arr = v.buildings;
  const bakery = v.buildings.find((b) => b.name === 'Bakery');
  bakery.hit(bakery.center.clone(), 6, 60);
  expect(v.rubble()).toBeGreaterThan(0);
  const before = physics.world.bodies.len();
  v.rebuild();
  expect(v.buildings).toBe(arr);
  expect(v.rubble()).toBe(0);
  expect(physics.world.bodies.len()).toBe(before);
});

it('the whole village stays within the fixed-body budget', () => {
  let pieces = 0;
  for (const b of v.buildings) pieces += b.parts.size;
  expect(pieces).toBeLessThan(6000);
});

it('every building is queued for idle fracturing when built, and again after Rebuild', async () => {
  const physics = await createPhysics();
  createTerrainCollider(physics);
  const queued = [];
  const shatter = { cache: { prepareIdle: (b) => queued.push(b) }, clear() {}, tryBurst: () => false };
  const village = new Village({ physics, scene: new THREE.Scene(), buildingOpts: { shatter } });
  expect(queued.length).toBe(village.buildings.length);
  expect(new Set(queued)).toEqual(new Set(village.buildings));
  queued.length = 0;
  village.rebuild();
  expect(new Set(queued)).toEqual(new Set(village.buildings));
});
