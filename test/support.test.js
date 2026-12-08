import { it, expect } from 'vitest';
import { buildSupportGraph, findUnsupported } from '../src/support.js';

const box = (id, min, max, kind = 'stone') => ({ id, kind, min, max, strength: 9 });

it('top of a stack falls when the middle goes', () => {
  const g = buildSupportGraph([box(1, [0, 0, 0], [1, 1, 1]), box(2, [0, 1, 0], [1, 2, 1]), box(3, [0, 2, 0], [1, 3, 1])]);
  expect([...findUnsupported(g, new Set([2]))]).toEqual([3]);
});
it('a beam on two pillars survives losing one pillar', () => {
  const g = buildSupportGraph([box(1, [0, 0, 0], [1, 2, 1]), box(2, [3, 0, 0], [4, 2, 1]), box(3, [0, 2, 0], [4, 2.3, 1], 'timber')]);
  expect(findUnsupported(g, new Set([1])).size).toBe(0);
  expect([...findUnsupported(g, new Set([1, 2]))]).toEqual([3]);
});
it('floating pieces are not linked to ground', () => {
  const g = buildSupportGraph([box(1, [0, 5, 0], [1, 6, 1])]);
  expect(findUnsupported(g, new Set()).has(1)).toBe(true);
});
it('plaster does not hang from a neighbor sideways', () => {
  const g = buildSupportGraph([box(1, [0, 0, 0], [1, 2, 1]), box(2, [1, 0.5, 0], [2, 1.5, 1], 'plaster')]);
  expect(findUnsupported(g, new Set()).has(2)).toBe(true);
});
