import { it, expect } from 'vitest';
import { FrameStats } from '../src/perf.js';

it('computes fps and p95 over the window', () => {
  const s = new FrameStats();
  for (let i = 0; i < 120; i++) s.push(i < 114 ? 16 : 40);
  expect(s.fps).toBeCloseTo(1000 / ((114 * 16 + 6 * 40) / 120), 0);
  expect(s.p95).toBe(40);
});

it('keeps only the last 120 frames', () => {
  const s = new FrameStats();
  for (let i = 0; i < 120; i++) s.push(100);
  for (let i = 0; i < 120; i++) s.push(10);
  expect(s.fps).toBeCloseTo(100, 5);
  expect(s.p95).toBe(10);
});

it('reports 0 before any frame', () => {
  const s = new FrameStats();
  expect(s.fps).toBe(0);
  expect(s.p95).toBe(0);
});
