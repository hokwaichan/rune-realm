// Rapier world stepped at a fixed 60 Hz, with at most 2 substeps per frame.
import RAPIER from '@dimforge/rapier3d-compat';

export const STEP = 1 / 60;

/** How many fixed steps to run for this frame. A huge frame (tab switch) drops its backlog. */
export function fixedSteps(acc, dt, step = STEP, maxSteps = 2) {
  if (!(dt > 0)) return { steps: 0, acc: Math.max(0, acc || 0) };
  acc += dt;
  let steps = Math.floor(acc / step + 1e-9);
  if (steps > maxSteps) return { steps: maxSteps, acc: 0 };
  acc = Math.max(0, acc - steps * step);
  return { steps, acc };
}

export async function createPhysics() {
  await RAPIER.init();
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = STEP;
  const physics = {
    RAPIER,
    world,
    acc: 0,
    alpha: 0,
    /** Hooks run before each fixed step with the step length (player, spells...). */
    beforeStep: [],
    afterStep: [],
    step(dt) {
      const r = fixedSteps(physics.acc, dt);
      physics.acc = r.acc;
      for (let i = 0; i < r.steps; i++) {
        for (const f of physics.beforeStep) f(STEP);
        world.step();
        for (const f of physics.afterStep) f(STEP);
      }
      physics.alpha = physics.acc / STEP;
      return r.steps;
    },
  };
  return physics;
}
