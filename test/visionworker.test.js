import { it, expect } from 'vitest';
import { FrameGate, VisionWorker } from '../src/visionworker.js';

it('frame gate: sends each new camera frame once, one at a time', () => {
  const g = new FrameGate();
  expect(g.take(0.033, 0)).toBe(true); // first frame goes out
  expect(g.take(0.066, 10)).toBe(false); // worker still busy
  g.done();
  expect(g.take(0.066, 20)).toBe(true); // next new frame
  g.done();
  expect(g.take(0.066, 30)).toBe(false); // same frame again: nothing new to send
});
it('frame gate: a worker that never answers is retried after 600 ms', () => {
  const g = new FrameGate();
  expect(g.take(0.033, 0)).toBe(true);
  expect(g.take(0.066, 500)).toBe(false);
  expect(g.take(0.1, 700)).toBe(true);
});
it('worker messages: each hand reading is used as it arrives; the next frame waits for "done"', () => {
  const vw = Object.create(VisionWorker.prototype);
  vw.gate = new FrameGate();
  const got = [];
  vw.onHand = (r) => got.push(['hand', r.lm]);
  expect(vw.gate.take(0.033, 0)).toBe(true);
  vw.receive({ type: 'hand', lm: [2] });
  expect(got).toEqual([['hand', [2]]]);
  expect(vw.gate.take(0.066, 5)).toBe(false); // the worker is still on this frame
  vw.receive({ type: 'done' });
  expect(vw.gate.take(0.066, 10)).toBe(true);
});
it('the game no longer listens for face readings', () => {
  expect(VisionWorker.prototype.receive.toString()).not.toMatch(/face/i);
});
