import { it, expect } from 'vitest';
import { fixedSteps } from '../src/physics.js';

it('runs one step per 1/60 s', () => {
  expect(fixedSteps(0, 1 / 60)).toEqual({ steps: 1, acc: expect.closeTo(0, 6) });
});
it('carries the remainder', () => {
  const r = fixedSteps(0, 0.025);
  expect(r.steps).toBe(1);
  expect(r.acc).toBeCloseTo(0.025 - 1 / 60, 6);
});
it('caps a huge frame (tab switch) at 2 steps and drops the backlog', () => {
  expect(fixedSteps(0, 5)).toEqual({ steps: 2, acc: 0 });
});
it('ignores negative or NaN frame times', () => {
  expect(fixedSteps(0, -1)).toEqual({ steps: 0, acc: 0 });
  expect(fixedSteps(0, NaN)).toEqual({ steps: 0, acc: 0 });
});

it('createPhysics steps a falling ball under gravity', async () => {
  const { createPhysics } = await import('../src/physics.js');
  const p = await createPhysics();
  const { RAPIER, world } = p;
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 10, 0));
  world.createCollider(RAPIER.ColliderDesc.ball(0.5), body);
  expect(p.step(5)).toBe(2); // tab-switch frame: only 2 steps
  for (let i = 0; i < 60; i++) p.step(1 / 60);
  const y = body.translation().y;
  expect(y).toBeLessThan(10 - 4.4); // ~0.5 g t^2 after ~1.03 s
  expect(y).toBeGreaterThan(10 - 5.6);
});
