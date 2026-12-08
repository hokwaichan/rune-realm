import { it, expect } from 'vitest';
import { analyzeHand, analyzeTwoHands, VisionClock, HandTracker, syntheticHand, syntheticHands } from '../src/hand.js';
import { POSE_SPELL } from '../src/rules.js';
import { handsFromResult } from '../src/handresult.js';

/** A synthetic hand (image y grows downward). `up` = which of index/middle/ring/pinky are raised. */
function hand(up, thumb = 'tucked', { cross = false, touch = false } = {}) {
  const p = [];
  p[0] = [0, 0, 0];
  const th = { tucked: [-0.01, -0.06], out: [-0.03, -0.2], mid: [-0.055, -0.085] }[thumb];
  p[1] = [-0.03, -0.02, 0];
  p[2] = [-0.05, -0.04, 0];
  p[3] = [-0.05, -0.05, 0];
  p[4] = [th[0], th[1], 0];
  [-0.03, -0.01, 0.01, 0.03].forEach((x, f) => {
    const b = 5 + f * 4;
    p[b] = [x, -0.08, 0];
    p[b + 1] = [x, -0.11, 0];
    p[b + 2] = up[f] ? [x, -0.14, 0] : [x, -0.1, 0.02];
    p[b + 3] = up[f] ? [x, -0.17, 0] : [x, -0.07, 0.02];
  });
  // index and middle tips: crossed over each other, or touching side by side
  if (cross) [p[8], p[12]] = [[0.0, -0.17, 0], [-0.02, -0.17, 0]];
  if (touch) [p[8], p[12]] = [[-0.022, -0.17, 0], [-0.016, -0.17, 0]];
  const wl = p.map(([x, y, z]) => ({ x, y, z }));
  const lm = p.map(([x, y, z]) => ({ x: 0.5 + x, y: 0.8 + y, z }));
  return { lm, wl };
}

const pose = (h) => analyzeHand(h.lm, h.wl).pose;

it('reads the casting poses', () => {
  expect(pose(hand([0, 0, 0, 0]))).toBe('fist');
  expect(pose(hand([0, 0, 0, 0], 'out'))).toBe('thumbsup');
  expect(pose(hand([1, 1, 0, 0]))).toBe('peace');
  expect(pose(hand([1, 1, 1, 1], 'out'))).toBe('palm');
  expect(pose(hand([1, 0, 0, 0]))).toBe('point');
  expect(pose(hand([1, 0, 0, 0], 'out'))).toBe('gun');
  expect(pose(hand([1, 0, 0, 1]))).toBe('horns');
  expect(pose(hand([1, 1, 0, 0], 'tucked', { cross: true }))).toBe('cross');
});

it('reads every casting sign the magic hand draws', () => {
  for (const p of ['fist', 'gun', 'claw', 'palm', 'point', 'horns', 'cross']) expect(analyzeHand(syntheticHand(p)).pose).toBe(p);
});

it('a V sign is never crossed fingers', () => {
  expect(pose(hand([1, 1, 0, 0]))).toBe('peace');
  expect(pose(hand([1, 1, 0, 0], 'tucked', { touch: true }))).toBe('peace');
});

it('finger gun and point need a clear thumb', () => {
  expect(pose(hand([1, 0, 0, 0], 'mid'))).toBe('none');
});

it('thumbs up, the V sign and call-me cast nothing', () => {
  for (const p of ['thumbsup', 'peace', 'callme']) expect(POSE_SPELL[p]).toBeUndefined();
});

it('reads the two-hand signs', () => {
  const two = (pair) => analyzeTwoHands({ lm: pair[0] }, { lm: pair[1] });
  expect(two(syntheticHands('orb'))).toBe('orb');
  expect(two(syntheticHands('triangle'))).toBe('triangle');
  // two palms side by side, flat to the camera: no sign
  const flat = [syntheticHand('palm').map((q) => ({ ...q, x: q.x - 0.12 })), syntheticHand('palm').map((q) => ({ ...q, x: q.x + 0.12 }))];
  expect(two(flat)).toBe(null);
  // the orb's two palms pulled far apart: no sign
  const [l, r] = syntheticHands('orb');
  const far = [l.map((q) => ({ ...q, x: q.x - 0.3 })), r.map((q) => ({ ...q, x: q.x + 0.3 }))];
  expect(two(far)).toBe(null);
  // one hand alone is never a two-hand sign
  expect(analyzeTwoHands({ lm: l }, null)).toBe(null);
});

// Tilting a hand in the picture: world landmarks turn as they are; image landmarks turn in real pixels
// (x is squashed by the camera's width/height), about `o` (the wrist unless given).
const ASPECT = 4 / 3;
function turnPts(pts, deg, o = pts[0], aspect = 1) {
  const a = (deg * Math.PI) / 180;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  return pts.map((q) => {
    const dx = (q.x - o.x) * aspect;
    const dy = q.y - o.y;
    return { ...q, x: o.x + (dx * c - dy * s) / aspect, y: o.y + dx * s + dy * c };
  });
}
const tilt = (h, deg) => ({ lm: turnPts(h.lm, deg, h.lm[0], ASPECT), wl: turnPts(h.wl, deg) });
/** The hand turned about the up-down axis (palm swinging toward one side), by `deg`. */
function swing(h, deg) {
  const a = (deg * Math.PI) / 180;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  const wl = h.wl.map((q) => ({ x: q.x * c + (q.z || 0) * s, y: q.y, z: -q.x * s + (q.z || 0) * c }));
  const lm = h.lm.map((q) => ({ ...q, x: h.lm[0].x + (q.x - h.lm[0].x) * c }));
  return { lm, wl };
}
const ANGLES = [-150, -120, -90, -60, -30, 30, 60, 90, 120, 150, 180];

it('every one-hand sign reads the same however the hand is tilted or turned', () => {
  const signs = {
    fist: hand([0, 0, 0, 0]),
    thumbsup: hand([0, 0, 0, 0], 'out'),
    peace: hand([1, 1, 0, 0]),
    palm: hand([1, 1, 1, 1], 'out'),
    point: hand([1, 0, 0, 0]),
    gun: hand([1, 0, 0, 0], 'out'),
    horns: hand([1, 0, 0, 1]),
    cross: hand([1, 1, 0, 0], 'tucked', { cross: true }),
  };
  for (const p of ['claw', 'fist', 'gun', 'palm', 'point', 'horns', 'cross']) {
    const s = syntheticHand(p);
    signs[`drawn ${p}`] = { lm: s, wl: s };
  }
  for (const [name, h] of Object.entries(signs)) {
    const want = name.replace('drawn ', '');
    for (const deg of ANGLES) expect(`${name} tilted ${deg}: ${pose(tilt(h, deg))}`).toBe(`${name} tilted ${deg}: ${want}`);
    for (const deg of [-50, 50]) expect(`${name} turned ${deg}: ${pose(swing(h, deg))}`).toBe(`${name} turned ${deg}: ${want}`);
  }
});

it('a fist with the thumb resting along the side reads as a fist even turned thumb-side up', () => {
  const f = hand([0, 0, 0, 0]);
  for (const k of ['lm', 'wl']) f[k][4] = { x: f[k][0].x - 0.062, y: f[k][0].y - 0.105, z: 0 };
  expect(pose(f)).toBe('fist');
  for (const deg of ANGLES) expect(`tilted ${deg}: ${pose(tilt(f, deg))}`).toBe(`tilted ${deg}: fist`);
});

it('the two-hand signs read the same with both hands tilted together', () => {
  const tiltPair = (pair, deg) => {
    const mid = { x: (pair[0][9].x + pair[1][9].x) / 2, y: (pair[0][9].y + pair[1][9].y) / 2 };
    return pair.map((l) => turnPts(l, deg, mid, ASPECT));
  };
  const two = (pair) => analyzeTwoHands({ lm: pair[0] }, { lm: pair[1] }, ASPECT);
  for (const sign of ['orb', 'triangle']) {
    for (const deg of [0, ...ANGLES]) expect(`${sign} tilted ${deg}: ${two(tiltPair(syntheticHands(sign), deg))}`).toBe(`${sign} tilted ${deg}: ${sign}`);
  }
  // the orb's palms slid apart along the fingers (one hand well above the other, not facing): no sign
  const [l, r] = syntheticHands('orb');
  const slid = [l, r.map((q) => ({ ...q, y: q.y - 0.2 }))];
  for (const deg of [0, 45, 90]) expect(two(tiltPair(slid, deg))).toBe(null);
});

it('a pose counts only after two detections in a row, and the hand is let go after a few misses', () => {
  const t = new HandTracker();
  const fist = hand([0, 0, 0, 0]);
  t.process(fist.lm, fist.wl);
  expect(t.state.pose).toBe('none');
  t.process(fist.lm, fist.wl);
  expect(t.state.pose).toBe('fist');
  for (let i = 0; i < 4; i++) t.process(null);
  expect(t.state.visible).toBe(false);
  expect(t.state.pose).toBe('none');
});

it('the hand detector runs at most 30 times a second on the main thread', () => {
  const v = new VisionClock(30);
  let n = 0;
  for (let ms = 0; ms < 1000; ms += 1000 / 120) if (v.next(ms)) n++;
  expect(n).toBeGreaterThanOrEqual(29);
  expect(n).toBeLessThanOrEqual(31);
  const w = new VisionClock(30);
  expect([w.next(0), w.next(10), w.next(40)]).toEqual([true, false, true]);
});

it('the drawn keyboard-cast hands read as the poses they show', () => {
  for (const p of ['fist', 'peace', 'thumbsup', 'palm', 'claw', 'gun']) expect(analyzeHand(syntheticHand(p)).pose).toBe(p);
});

const one = (side, p) => ({ side, lm: syntheticHand(p).map((q) => ({ ...q, x: q.x + (side === 'Left' ? -0.15 : 0.15) })) });

it('a resting second hand never blocks casting', () => {
  const t = new HandTracker();
  t.process([one('Left', 'fist')]);
  t.process([one('Left', 'fist')]);
  t.process([one('Left', 'fist'), one('Right', 'palm')]);
  t.process([one('Left', 'fist'), one('Right', 'palm')]);
  expect(t.state.pose).toBe('fist');
  expect(t.state.side).toBe('Left');
  // the left hand is charging: whatever the right hand does is ignored
  t.lock = { side: 'Left', pose: 'fist' };
  for (let i = 0; i < 3; i++) t.process([one('Left', 'fist'), one('Right', 'horns')]);
  expect(t.state.pose).toBe('fist');
  // a non-casting shape on one hand never hides the other hand's sign
  const u = new HandTracker();
  for (let i = 0; i < 3; i++) u.process([one('Left', 'peace'), one('Right', 'horns')]);
  expect(u.state.pose).toBe('horns');
  expect(u.state.hands.length).toBe(2);
});

it('two hands making a sign win', () => {
  const t = new HandTracker();
  const [l, r] = syntheticHands('triangle');
  for (let i = 0; i < 2; i++) t.process([{ side: 'Left', lm: l }, { side: 'Right', lm: r }]);
  expect(t.state.pose).toBe('triangle');
  expect(t.state.side).toBe('both');
});

it('a two-hand charge losing a hand reads as none', () => {
  const t = new HandTracker();
  t.lock = { side: 'both', pose: 'triangle' };
  for (let i = 0; i < 3; i++) t.process([one('Left', 'gun')]);
  expect(t.state.pose).toBe('none');
});

it('the hand tracker result lists every hand with its side', () => {
  const lm = syntheticHand('fist');
  const hr = { landmarks: [lm, lm], worldLandmarks: [lm, lm], handedness: [[{ categoryName: 'Left' }], [{ categoryName: 'Right' }]] };
  expect(handsFromResult(hr).map((h) => h.side)).toEqual(['Left', 'Right']);
  expect(handsFromResult(hr)[1].lm).toBe(lm);
  expect(handsFromResult({ landmarks: [] })).toEqual([]);
  expect(handsFromResult({ landmarks: [lm], handednesses: [[{ categoryName: 'Right' }]] })[0].side).toBe('Right');
});
