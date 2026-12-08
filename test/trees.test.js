import { it, expect } from 'vitest';
import * as THREE from 'three';
import { createPhysics } from '../src/physics.js';
import { createForest, upgradeForest, seeded } from '../src/world.js';
import { VILLAGE } from '../src/terrain.js';

// ez-tree loads its bundled bark and leaf images when imported: give it a do-nothing <img> in node.
globalThis.document ??= { createElementNS: () => ({ addEventListener() {}, removeEventListener() {}, style: {} }) };
const { buildTreeVariants } = await import('../src/trees.js');

const verts = (vs) => vs.reduce((n, v) => n + v.branches.attributes.position.count + v.leaves.attributes.position.count, 0);

it('six tree shapes, each one unit tall, with bark and leaves', () => {
  const vs = buildTreeVariants({ detail: 'low' });
  expect(vs.length).toBe(6);
  expect(vs.filter((v) => v.kind === 'pine').length).toBe(3);
  for (const v of vs) {
    expect(v.branches.attributes.position.count).toBeGreaterThan(0);
    expect(v.leaves.attributes.position.count).toBeGreaterThan(0);
    const box = new THREE.Box3().setFromBufferAttribute(v.branches.attributes.position);
    box.union(new THREE.Box3().setFromBufferAttribute(v.leaves.attributes.position));
    expect(box.max.y - box.min.y).toBeCloseTo(1, 2);
    expect(box.min.y).toBeCloseTo(0, 1);
  }
});

it('low detail is lighter than high detail', () => {
  expect(verts(buildTreeVariants({ detail: 'low' }))).toBeLessThan(verts(buildTreeVariants({ detail: 'high' })));
});

const legacy = () => ({ bark: new THREE.Texture() });
const rng = () => { const g = seeded(20261206); return (a, b) => a + g() * (b - a); };

it('upgradeForest puts realistic trees on the spots nearest the village, up to the budget, and hides those old trees', async () => {
  const physics = await createPhysics();
  const forest = createForest(physics, rng(), legacy());
  const colliders = physics.world.colliders.len();
  const n = upgradeForest(forest, () => buildTreeVariants({ detail: 'low' }), { budget: 40 });
  expect(n).toBe(40);
  expect(physics.world.colliders.len()).toBe(colliders); // trunks stay as they were
  const added = forest.ez.reduce((s, m) => s + m.count, 0);
  expect(added).toBe(40 * 2); // bark + leaves per tree
  // the chosen spots are the nearest ones
  const d = (s) => Math.hypot(s.x - VILLAGE.x, s.z - VILLAGE.z);
  const chosen = forest.spots.filter((s) => s.ez);
  const rest = forest.spots.filter((s) => !s.ez);
  expect(Math.max(...chosen.map(d))).toBeLessThanOrEqual(Math.min(...rest.map(d)) + 1e-6);
});

it('if the tree generator fails, the forest stays as it is', async () => {
  const physics = await createPhysics();
  const forest = createForest(physics, rng(), legacy());
  const meshes = forest.meshes.length;
  expect(upgradeForest(forest, () => { throw new Error('no trees'); }, { budget: 40 })).toBe(0);
  expect(forest.meshes.length).toBe(meshes);
  expect(forest.spots.every((s) => !s.ez)).toBe(true);
});
