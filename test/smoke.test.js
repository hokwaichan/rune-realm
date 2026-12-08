import { describe, it, expect } from 'vitest';
import { QUALITY } from '../src/render.js';

describe('quality presets', () => {
  it('laptop caps pixel ratio at 1.25 and shadows at 2048', () => {
    expect(QUALITY.laptop.maxPixelRatio).toBe(1.25);
    expect(QUALITY.laptop.shadowMapSize).toBe(2048);
    expect(QUALITY.laptop.bodyCap).toBe(200);
    expect(QUALITY.high.bodyCap).toBe(400);
  });
});
