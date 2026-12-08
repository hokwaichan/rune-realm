import { it, expect } from 'vitest';
import * as THREE from 'three';
import { Building, tavernTemplate } from '../src/buildings.js';
import { DebrisBudget } from '../src/debris.js';
import { createPhysics } from '../src/physics.js';
import { createTerrainCollider, heightAt } from '../src/terrain.js';
import { FIRE } from '../src/spells.js';

async function village() {
  const p = await createPhysics();
  createTerrainCollider(p);
  const debris = new DebrisBudget(200);
  const ground = heightAt(0, 60);
  const b = new Building(p, new THREE.Scene(), tavernTemplate(), new THREE.Vector3(0, ground, 60), 0, { debris });
  const run = (secs) => { for (let i = 0; i < secs * 60; i++) { p.world.step(); b.update(1 / 60); } };
  p.world.step(); // scene queries (shielding rays) see the building after one step
  const fixedCount = () => [...b.parts.values()].filter((q) => !q.active).length;
  return { p, b, debris, ground, run, fixedCount };
}

it('one blast at a ground-floor corner knocks pieces loose but the tavern stands', async () => {
  const { b, ground, fixedCount } = await village();
  const total = b.parts.size;
  const n = b.hit(new THREE.Vector3(-2.7, ground + 1.0, 60 + 1.95), FIRE.radius, FIRE.power);
  expect(n).toBeGreaterThan(0);
  expect(fixedCount()).toBeGreaterThan(total * 0.6);
  expect(n).toBe(total - fixedCount());
});

it('repeated blasts on the west side bring it down while the east side stands', async () => {
  const { b, ground, run } = await village();
  // a corner shot, then two more into the same (west) side at ground level
  for (const [x, y, z] of [[-2.7, 1.0, 1.95], [-2.8, 1.2, 0], [-2.7, 1.0, -1.95]]) {
    b.hit(new THREE.Vector3(x, ground + y, 60 + z), FIRE.radius, FIRE.power);
    run(0.5);
  }
  run(3);
  const side = (q, s) => (s < 0 ? q.max[0] <= 0.15 : q.min[0] >= -0.15);
  const roofAndGables = (s) => b.template.filter((q) => (q.kind === 'tile' || q.shape === 'gable') && side(q, s));
  expect(roofAndGables(-1).every((q) => b.parts.get(q.id).active)).toBe(true);
  expect(b.template.filter((q) => q.shape === 'gable' && side(q, 1)).every((q) => !b.parts.get(q.id).active)).toBe(true);
  expect(roofAndGables(1).filter((q) => !b.parts.get(q.id).active).length).toBeGreaterThanOrEqual(6);
});

it('furniture spills out of a broken wall', async () => {
  const { b, ground } = await village();
  b.hit(new THREE.Vector3(-1.2, ground + 0.8, 60 + 2.1), FIRE.radius, FIRE.power);
  const furniture = b.template.filter((q) => q.kind === 'furniture');
  expect(furniture.some((q) => b.parts.get(q.id).active)).toBe(true);
});

it('every activated piece is registered with the debris budget', async () => {
  const { b, debris, ground } = await village();
  const n = b.hit(new THREE.Vector3(-2.7, ground + 1.0, 60 + 1.95), FIRE.radius, FIRE.power);
  expect(debris.count).toBe(n);
});

it('a blast far away does nothing', async () => {
  const { b, ground } = await village();
  expect(b.hit(new THREE.Vector3(30, ground + 1, 60), FIRE.radius, FIRE.power)).toBe(0);
  expect(b.intact).toBe(true);
});

it('blasted pieces actually fly (not just turn dynamic)', async () => {
  const { b, ground, run } = await village();
  const start = new Map([...b.parts].map(([id, q]) => { const t = q.body.translation(); return [id, new THREE.Vector3(t.x, t.y, t.z)]; }));
  b.hit(new THREE.Vector3(-1.5, ground + 1.0, 60 + 1.95), 4.5, 14); // fireball into the front wall
  run(0.4);
  const moved = [...b.parts].filter(([id, q]) => {
    if (!q.active || q.piece.kind === 'furniture') return false;
    const t = q.body.translation();
    return start.get(id).distanceTo(new THREE.Vector3(t.x, t.y, t.z)) > 0.8;
  });
  expect(moved.length).toBeGreaterThanOrEqual(2);
});
