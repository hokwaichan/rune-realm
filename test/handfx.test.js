// The webcam hand overlay (bottom right): with both hands in view each is drawn where it really is, around
// the middle of the panel, and a two-hand sign's effect sits midway between the palms.
import { it, expect } from 'vitest';
import { MagicHand, handFrame, POSE_COLORS } from '../src/handfx.js';
import { syntheticHand, syntheticHands, POSES } from '../src/hand.js';

const view = (lm, frame, pose = 'orb') => ({ visible: true, lm, aspect: 1, anchor: 'palm', x: 200, y: 150, pose, frame });

it('two hands are drawn either side of the middle, the same size, smaller than one hand alone', () => {
  const [a, b] = syntheticHands('orb');
  const frame = handFrame([a, b], 1);
  const L = new MagicHand();
  const R = new MagicHand();
  L.update(1 / 60, view(a, frame));
  R.update(1 / 60, view(b, frame));
  const [lx] = L.palmCenter();
  const [rx] = R.palmCenter();
  expect(Math.min(lx, rx)).toBeLessThan(200);
  expect(Math.max(lx, rx)).toBeGreaterThan(200);
  const size = (h) => Math.hypot(h.pts[0][0] - h.pts[9][0], h.pts[0][1] - h.pts[9][1]);
  expect(size(L)).toBeCloseTo(size(R), 0);
  const one = new MagicHand();
  one.update(1 / 60, view(syntheticHand('palm'), null, 'palm'));
  expect(size(L)).toBeLessThan(size(one));
});

it('every sign has an overlay colour', () => {
  for (const pose of Object.keys(POSES)) expect(POSE_COLORS[pose]).toMatch(/^#[0-9a-f]{6}$/i);
});
