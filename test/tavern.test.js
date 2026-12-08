import { it, expect } from 'vitest';
import { tavernTemplate } from '../src/buildings.js';
import { buildSupportGraph, findUnsupported } from '../src/support.js';

it('tavern matches the sheet dimensions', () => {
  const p = tavernTemplate();
  const minX = Math.min(...p.map((q) => q.min[0]));
  const maxX = Math.max(...p.map((q) => q.max[0]));
  const maxY = Math.max(...p.filter((q) => q.kind !== 'chimney').map((q) => q.max[1]));
  expect(maxX - minX).toBeCloseTo(5.0, 0);
  expect(maxY).toBeGreaterThan(8.0); expect(maxY).toBeLessThan(8.8);
  expect(p.length).toBeGreaterThanOrEqual(40); expect(p.length).toBeLessThanOrEqual(80);
  expect(p.filter((q) => q.kind === 'furniture').length).toBe(8);
});
it('an intact tavern is fully supported', () => {
  const p = tavernTemplate();
  expect(findUnsupported(buildSupportGraph(p), new Set()).size).toBe(0);
});
it('ids are unique and the door is about 2.1 m tall', () => {
  const p = tavernTemplate();
  expect(new Set(p.map((q) => q.id)).size).toBe(p.length);
  const door = p.find((q) => q.kind === 'door');
  expect(door.max[1] - door.min[1]).toBeCloseTo(2.1, 1);
});
it('box pieces do not overlap each other (they would explode when dynamic)', () => {
  const p = tavernTemplate().filter((q) => !q.shape || q.shape === 'box');
  const bad = [];
  for (let i = 0; i < p.length; i++) for (let j = i + 1; j < p.length; j++) {
    const a = p[i], b = p[j];
    const ov = [0, 1, 2].map((k) => Math.min(a.max[k], b.max[k]) - Math.max(a.min[k], b.min[k]));
    if (ov.every((o) => o > 0.005)) bad.push(`${a.id}/${b.id}`);
  }
  expect(bad).toEqual([]);
});

import * as THREE from 'three';
import { Building } from '../src/buildings.js';
import { Player } from '../src/player.js';
import { createPhysics } from '../src/physics.js';
import { createTerrainCollider, heightAt } from '../src/terrain.js';

async function village() {
  const p = await createPhysics();
  createTerrainCollider(p);
  const scene = new THREE.Scene();
  const ground = heightAt(0, 60);
  const b = new Building(p, scene, tavernTemplate(), new THREE.Vector3(0, ground, 60), 0);
  return { p, scene, b, ground };
}

it('the player is stopped by the front wall', async () => {
  const { p } = await village();
  const player = new Player(p, new THREE.Vector3(-1.5, heightAt(-1.5, 65) + 0.05, 65));
  const keys = new Set(['ArrowUp']); // yaw 0 walks toward -z, into the front wall at z = 61.75
  for (let i = 0; i < 180; i++) { player.update(1 / 60, keys); p.world.step(); }
  expect(player.feet.z).toBeGreaterThan(61.75 + 0.3);
  expect(player.feet.z).toBeLessThan(62.3);
});

it('a piece turned dynamic falls and the rest stays fixed', async () => {
  const { p, b } = await village();
  expect(b.intact).toBe(true);
  expect(b.staticMesh).toBeTruthy();
  const table = b.template.find((q) => q.shape === 'table');
  const roof = b.template.find((q) => q.kind === 'plaster' && Math.abs(q.min[1] - 4.1) < 1e-6); // above a window
  const y0 = b.parts.get(roof.id).body.translation().y;
  b.activate(roof.id);
  for (let i = 0; i < 120; i++) { p.world.step(); b.update(1 / 60); }
  expect(b.parts.get(roof.id).body.translation().y).toBeLessThan(y0 - 0.5);
  expect(b.parts.get(table.id).body.isFixed()).toBe(true);
  expect(b.intact).toBe(false);
});
