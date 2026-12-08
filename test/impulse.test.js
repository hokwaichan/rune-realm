import { it, expect } from 'vitest';
import { radialImpulse } from '../src/spells.js';

it('full power at the center, none at the edge', () => {
  expect(radialImpulse(0, 4.5, 14)).toBe(14);
  expect(radialImpulse(4.5, 4.5, 14)).toBe(0);
  expect(radialImpulse(9, 4.5, 14)).toBe(0);
  expect(radialImpulse(2.25, 4.5, 14)).toBeCloseTo(7);
});
