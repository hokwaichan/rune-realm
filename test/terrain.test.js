import { it, expect } from 'vitest';
import { heightAt, createTerrainCollider } from '../src/terrain.js';
import { createPhysics } from '../src/physics.js';

it('village and camp are nearly flat', () => {
  for (const [x, z] of [[0, 60], [20, 70], [-25, 45], [0, 115]])
    expect(Math.abs(heightAt(x, z) - heightAt(0, 60))).toBeLessThan(0.6);
});
it('mountains rise in the north', () => { expect(heightAt(0, -125)).toBeGreaterThan(20); });
it('forest edges rise east and west', () => {
  expect(heightAt(-195, 60)).toBeGreaterThan(6);
  expect(heightAt(195, 60)).toBeGreaterThan(6);
});
it('river bed sits below the village', () => { expect(heightAt(0, 0)).toBeLessThan(heightAt(0, 60) - 1.5); });
it('is continuous', () => { expect(Math.abs(heightAt(10, 10) - heightAt(10.1, 10))).toBeLessThan(0.2); });

it('heightfield collider lines up with heightAt (ball drop)', async () => {
  const p = await createPhysics();
  const { RAPIER, world } = p;
  createTerrainCollider(p);
  const pts = [[0, 60], [30, 90], [-60, 25], [100, -40], [-150, -80], [170, 100]];
  const balls = pts.map(([x, z]) => {
    const b = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(x, heightAt(x, z) + 3, z).setLinearDamping(0.3).setAngularDamping(4));
    world.createCollider(RAPIER.ColliderDesc.ball(0.3), b);
    return b;
  });
  for (let i = 0; i < 240; i++) p.step(1 / 60);
  for (const b of balls) {
    const t = b.translation();
    expect(Math.abs(t.y - 0.3 - heightAt(t.x, t.z))).toBeLessThan(0.15);
  }
});

import { groundKind, FORT, roadX } from '../src/terrain.js';
it('fortress yard is flat', () => {
  for (const [x, z] of [[0, -62], [15, -55], [-15, -70]])
    expect(Math.abs(heightAt(x, z) - heightAt(FORT.x, FORT.z))).toBeLessThan(0.6);
});
it('road runs from the camp to the fortress, the square is cobbled', () => {
  for (const z of [110, 80, 20, -30]) expect(groundKind(roadX(z), z)).toBe('road');
  expect(groundKind(0, 58)).toBe('square');
  expect(groundKind(70, 70)).toBe('field');
  expect(groundKind(-80, 40)).toBe('grass');
});
