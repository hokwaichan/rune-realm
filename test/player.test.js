import { it, expect } from 'vitest';
import { moveIntent, approach, JUMP_SPEED } from '../src/player.js';

it('up arrow walks toward -z at yaw 0', () => {
  const v = moveIntent(new Set(['ArrowUp']), 0); expect(v.x).toBeCloseTo(0); expect(v.z).toBeCloseTo(-1);
});
it('left arrow strafes to -x at yaw 0', () => {
  const v = moveIntent(new Set(['ArrowLeft']), 0); expect(v.x).toBeCloseTo(-1); expect(v.z).toBeCloseTo(0);
});
it('diagonal is normalized', () => {
  const v = moveIntent(new Set(['ArrowUp', 'ArrowRight']), 0); expect(Math.hypot(v.x, v.z)).toBeCloseTo(1);
});
it('opposite keys cancel', () => {
  expect(moveIntent(new Set(['ArrowUp', 'ArrowDown']), 0)).toEqual({ x: 0, z: 0 });
});
it('rotates with yaw (90° left faces -x)', () => {
  const v = moveIntent(new Set(['ArrowUp']), Math.PI / 2); expect(v.x).toBeCloseTo(-1); expect(v.z).toBeCloseTo(0);
});
it('approach never overshoots', () => {
  expect(approach(0, 4.5, 45, 1)).toBe(4.5);
  expect(approach(0, 4.5, 45, 0.05)).toBeCloseTo(2.25);
});
it('jump speed reaches 1.2 m', () => { expect(JUMP_SPEED ** 2 / (2 * 9.81)).toBeCloseTo(1.2); });

import * as THREE from 'three';
import { Player } from '../src/player.js';
import { createPhysics } from '../src/physics.js';
import { createTerrainCollider, heightAt } from '../src/terrain.js';

async function world(spawnX, spawnZ) {
  const p = await createPhysics();
  createTerrainCollider(p);
  const player = new Player(p, new THREE.Vector3(spawnX, heightAt(spawnX, spawnZ) + 0.05, spawnZ));
  const run = (secs, keys) => {
    for (let i = 0; i < Math.round(secs * 60); i++) {
      player.update(1 / 60, keys);
      p.world.step();
    }
  };
  run(0.5, new Set()); // settle
  return { p, player, run };
}

it('walks about 9 m in 2 s and sprints about 14 m', async () => {
  const { player, run } = await world(0, 115);
  let a = player.feet;
  run(2, new Set(['ArrowUp']));
  const walk = a.distanceTo(player.feet);
  expect(walk).toBeGreaterThan(8.3);
  expect(walk).toBeLessThan(9.2);
  run(1, new Set());
  a = player.feet;
  run(2, new Set(['ArrowUp', 'ShiftLeft']));
  const sprint = a.distanceTo(player.feet);
  expect(sprint).toBeGreaterThan(13);
  expect(sprint).toBeLessThan(14.2);
});

it('jumps about 1.2 m and lands again', async () => {
  const { player, run } = await world(0, 115);
  const y0 = player.feet.y;
  let peak = y0;
  const keys = new Set(['Space']);
  for (let i = 0; i < 90; i++) {
    run(1 / 60, keys);
    peak = Math.max(peak, player.feet.y);
  }
  expect(peak - y0).toBeGreaterThan(1.05);
  expect(peak - y0).toBeLessThan(1.3);
  expect(player.grounded).toBe(true);
});

it('cannot walk up the north ridge', async () => {
  const { player, run } = await world(0, -98);
  run(6, new Set(['ArrowUp']));
  expect(player.feet.z).toBeGreaterThan(-112);
});
