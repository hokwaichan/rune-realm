// Hand-pose casting. The hand tracker reads the webcam in a background worker (visionworker.js) on every
// camera frame, or on the main thread at up to 30 Hz. Hold a pose for 0.45 s to cast its spell; keep holding to cast again.
//   fist → fireball · finger gun → chain lightning · claw → earth spikes · open palm → force push ·
//   two palms facing → water · point → tornado · horns → black hole · two-hand triangle → nuclear ·
//   crossed fingers → void collapse. The V sign, thumbs up and call-me are read so they're never
//   mistaken for a casting sign, and cast nothing. An unclear hand reads as 'none'.
import { HandLandmarker } from '@mediapipe/tasks-vision';
import { POSE_SPELL, TWO_HAND_POSES } from './rules.js';
import { handsFromResult } from './handresult.js';

export const HAND_MODEL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

// Landmark ids: 0 wrist, 1-4 thumb, 5-8 index, 9-12 middle, 13-16 ring, 17-20 pinky
export const CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20], [0, 17],
];

export const POSES = {
  palm: { icon: '✋', name: 'Open palm' },
  fist: { icon: '✊', name: 'Fist' },
  gun: { icon: '👉', name: 'Finger gun' },
  claw: { icon: '🐾', name: 'Claw' },
  point: { icon: '☝️', name: 'Point' },
  horns: { icon: '🤘', name: 'Horns' },
  cross: { icon: '🤞', name: 'Crossed fingers' },
  orb: { icon: '🤲', name: 'Palms facing' },
  triangle: { icon: '🔺', name: 'Triangle' },
  peace: { icon: '✌️', name: 'V sign' },
  thumbsup: { icon: '👍', name: 'Thumbs up' },
  none: { icon: '·', name: '' },
};

const POSE_FRAMES = 2; // detections in a row a pose must hold before it counts

/**
 * Read finger states and a pose from one hand.
 * @param lm  normalized image landmarks (x, y in 0..1)
 * @param wl  world landmarks in meters (falls back to lm)
 */
export function analyzeHand(lm, wl = lm) {
  const d = (a, b) => Math.hypot(wl[a].x - wl[b].x, wl[a].y - wl[b].y, (wl[a].z || 0) - (wl[b].z || 0));
  const palm = d(0, 9) || 0.001;
  // each finger: how far its tip is from the wrist against its middle joint. Raised fingers reach well past
  // it, folded ones curl back inside it, and a claw's half-bent fingers end about level with it.
  const reach = [[8, 6], [12, 10], [16, 14], [20, 18]].map(([tip, pip]) => d(0, tip) / (d(0, pip) || 0.001));
  const fingers = reach.map((r) => r > 1.1);
  const half = reach.map((r) => r > 0.88 && r <= 1.1);
  const [index, middle, ring, pinky] = fingers;
  const up = fingers.filter(Boolean).length;
  // the thumb: clearly out, clearly tucked in, or somewhere unclear between
  const r49 = d(4, 9) / palm;
  const thumbOut = r49 > 0.62 && d(4, 5) / palm > 0.45;
  const thumbIn = r49 < 0.45;
  // Everything below is measured on the hand itself, never against the picture's up or sideways, so a
  // sign reads the same however the hand is tilted or turned.
  // thumbs up: the thumb sticks out clear of the folded fingers (a fist's thumb rests on them)
  const thumbClear = Math.min(d(4, 6), d(4, 7), d(4, 10), d(4, 11)) / palm > 0.45;
  // crossed fingers: along the knuckle line (middle → index knuckle), the index tip ends up on the
  // middle finger's side, by a clear margin
  const kx = wl[5].x - wl[9].x;
  const ky = wl[5].y - wl[9].y;
  const kz = (wl[5].z || 0) - (wl[9].z || 0);
  const tipsAlong = ((wl[8].x - wl[12].x) * kx + (wl[8].y - wl[12].y) * ky + ((wl[8].z || 0) - (wl[12].z || 0)) * kz)
    / (Math.hypot(kx, ky, kz) || 0.001);
  const crossed = tipsAlong < -0.12 * palm;

  let pose = 'none';
  if (half.every(Boolean)) pose = 'claw';
  else if (up === 0 && thumbOut && thumbClear) pose = 'thumbsup';
  else if (up === 0) pose = 'fist';
  else if (index && middle && !ring && !pinky) pose = crossed ? 'cross' : 'peace';
  else if (index && !middle && !ring && !pinky) pose = thumbOut ? 'gun' : thumbIn ? 'point' : 'none';
  else if (index && !middle && !ring && pinky) pose = 'horns';
  else if (!index && !middle && !ring && pinky && thumbOut) pose = 'callme';
  else if (up >= 3) pose = 'palm';
  return { pose, fingers, up };
}

const pt = (q) => [q.x, q.y];
const dist2 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * A sign made with two hands, or null. `a`, `b` = { lm, wl? } (image / world landmarks); either may be
 * missing. `aspect` = camera width / height, so image distances are measured in real pixels.
 * orb: two open palms held edge-on (facing each other), side by side across the fingers, a ball's width
 *   apart. triangle: thumb tips touching and index tips touching. Both read the same at any tilt.
 */
export function analyzeTwoHands(a, b, aspect = 1) {
  if (!a?.lm || !b?.lm) return null;
  const px = (L) => L.map((q) => ({ x: q.x * aspect, y: q.y }));
  const A = px(a.lm);
  const B = px(b.lm);
  const palmLen = (dist2(A[0], A[9]) + dist2(B[0], B[9])) / 2 || 0.001;
  if (dist2(A[4], B[4]) < 0.35 * palmLen && dist2(A[8], B[8]) < 0.35 * palmLen) return 'triangle';
  const edgeOn = (L) => dist2(L[5], L[17]) / (dist2(L[0], L[9]) || 0.001) < 0.5;
  if (analyzeHand(a.lm, a.wl || A).pose !== 'palm' || analyzeHand(b.lm, b.wl || B).pose !== 'palm') return null;
  if (!edgeOn(A) || !edgeOn(B)) return null;
  // the way the fingers point (wrist → middle knuckle): both hands must point roughly the same way
  const unit = (x, y) => {
    const n = Math.hypot(x, y) || 0.001;
    return { x: x / n, y: y / n };
  };
  const fa = unit(A[9].x - A[0].x, A[9].y - A[0].y);
  const fb = unit(B[9].x - B[0].x, B[9].y - B[0].y);
  if (fa.x * fb.x + fa.y * fb.y < 0.5) return null;
  const f = unit(fa.x + fb.x, fa.y + fb.y);
  const dx = B[9].x - A[9].x;
  const dy = B[9].y - A[9].y;
  const gap = Math.abs(dx * f.y - dy * f.x) / palmLen; // across the fingers
  const level = Math.abs(dx * f.x + dy * f.y) / palmLen; // along the fingers
  return gap >= 1.2 && gap <= 5 && level < 1.5 ? 'orb' : null;
}

/**
 * A stylized hand in a pose, as MediaPipe-style image landmarks: the magic hand shows it when a spell is
 * cast from the keyboard (and tests read it back).
 */
export function syntheticHand(pose) {
  // per finger (index, middle, ring, pinky): 1 raised, 0 folded, 0.5 half bent (claw)
  const up = {
    fist: [0, 0, 0, 0], thumbsup: [0, 0, 0, 0], peace: [1, 1, 0, 0], cross: [1, 1, 0, 0], palm: [1, 1, 1, 1],
    point: [1, 0, 0, 0], gun: [1, 0, 0, 0], horns: [1, 0, 0, 1], claw: [0.5, 0.5, 0.5, 0.5],
  }[pose] || [1, 1, 1, 1];
  const thumbOut = pose === 'thumbsup' || pose === 'palm' || pose === 'gun' || pose === 'claw';
  const p = [];
  p[0] = [0, 0];
  p[1] = [-0.028, -0.018];
  p[2] = [-0.05, -0.036];
  p[3] = thumbOut ? [-0.058, -0.062] : [-0.045, -0.06];
  p[4] = pose === 'thumbsup' ? [-0.052, -0.175] : thumbOut ? [-0.072, -0.09] : [-0.012, -0.062];
  [[-0.026, 1], [-0.008, 1.08], [0.01, 1.02], [0.026, 0.86]].forEach(([x, len], f) => {
    const b = 5 + f * 4;
    const spread = up[f] === 1 ? (f - 1.5) * 0.006 : 0;
    p[b] = [x, -0.08];
    if (up[f] === 1) {
      for (let k = 1; k <= 3; k++) p[b + k] = [x + spread * k, -0.08 - 0.03 * k * len];
    } else if (up[f] === 0.5) {
      p[b + 1] = [x, -0.108];
      p[b + 2] = [x, -0.125];
      p[b + 3] = [x, -0.11]; // the tip curls back down, level with the middle joint
    } else {
      p[b + 1] = [x, -0.098];
      p[b + 2] = [x + 0.002, -0.084];
      p[b + 3] = [x + 0.002, -0.07];
    }
  });
  if (pose === 'cross') [p[8], p[12]] = [[0.002, -0.175], [-0.03, -0.17]];
  return p.map(([x, y]) => ({ x: 0.5 + x, y: 0.75 + y, z: 0 }));
}

/** Turn and move a drawn hand: rotate by `a` about its wrist, mirror if asked, then put the wrist at (x, y). */
function place(lm, a, mirror, x, y) {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return lm.map((q) => {
    const dx = q.x - lm[0].x;
    const dy = q.y - lm[0].y;
    const rx = dx * c - dy * s;
    const ry = dx * s + dy * c;
    return { x: x + (mirror ? -rx : rx), y: y + ry, z: 0 };
  });
}

/** Both hands of a two-hand sign ('orb' or 'triangle') as [left, right] image landmarks. */
export function syntheticHands(pose) {
  if (pose === 'orb') {
    // open palms seen edge-on: squeeze the hand's width, a ball's width apart
    const edge = syntheticHand('palm').map((q) => ({ ...q, x: 0.5 + (q.x - 0.5) * 0.3 }));
    return [place(edge, 0, false, 0.38, 0.75), place(edge, 0, true, 0.62, 0.75)];
  }
  // triangle: finger-gun hands turned so thumb tip lies straight below index tip, then mirrored to meet
  const g = syntheticHand('gun');
  const v = { x: g[4].x - g[8].x, y: g[4].y - g[8].y };
  const a = Math.atan2(v.x, v.y); // rotating by this points thumb-from-index straight down
  const left = place(g, a, false, 0, 0);
  const shift = 0.5 - left[8].x;
  const L = left.map((q) => ({ ...q, x: q.x + shift, y: q.y + 0.7 }));
  const R = L.map((q) => ({ ...q, x: 1 - q.x }));
  return [L, R];
}

/** When to run the hand detector on the main thread: at most `hz` times a second. */
export class VisionClock {
  constructor(hz = 30) {
    this.period = 1000 / hz;
    this.last = -1e9;
  }

  /** True when it is time to detect again (`now` in ms). */
  next(now) {
    // 1 ms of slack: frame times that add up to the period only after rounding still count
    if (now - this.last < this.period - 1) return false;
    this.last = now;
    return true;
  }
}

export const HAND_OPTIONS = {
  runningMode: 'VIDEO',
  numHands: 2,
  minHandDetectionConfidence: 0.6,
  minHandPresenceConfidence: 0.5,
  minTrackingConfidence: 0.5,
};

export class HandTracker {
  constructor() {
    this.landmarker = null;
    this.video = null;
    this.rawPose = 'none';
    this.votes = 0;
    this.lost = 0;
    this.ms = null;
    this.remote = false; // true when the background worker does the detecting
    this.lock = null; // { side, pose } of the hand that is charging (set by the game each frame), or null
    this.held = new Map(); // side → { pose, n }: how many detections in a row it has shown a casting sign
    this.state = { visible: false, pose: 'none', side: null, lm: null, hands: [], aspect: 4 / 3 };
  }

  get ready() {
    return (!!this.landmarker || this.remote) && !!this.video && this.video.readyState >= 2;
  }

  async start(cam) {
    this.video = cam.video;
    const options = (delegate) => ({ ...HAND_OPTIONS, baseOptions: { modelAssetPath: HAND_MODEL, delegate } });
    try {
      this.landmarker = await HandLandmarker.createFromOptions(cam.vision, options('GPU'));
    } catch (err) {
      console.warn('GPU hand tracking failed, falling back to CPU', err);
      this.landmarker = await HandLandmarker.createFromOptions(cam.vision, options('CPU'));
    }
    this.state.aspect = (this.video.videoWidth || 640) / (this.video.videoHeight || 480);
  }

  detect(now) {
    if (!this.ready) return this.state;
    const t0 = performance.now();
    const res = this.landmarker.detectForVideo(this.video, now);
    this.ms = performance.now() - t0;
    return this.process(handsFromResult(res));
  }

  /**
   * Feed one detection (also used by tests): `hands` = [{ lm, wl, side }], or one hand's (lm, wl), or null.
   * One pose comes out: a two-hand sign first; else the charging hand's sign (none if it has gone); else
   * whichever hand has shown a casting sign longest. Two-hand charges read as none once the shape breaks.
   */
  process(hands, wl) {
    if (hands?.length && !hands[0].lm) hands = [{ lm: hands, wl, side: 'Right' }]; // one hand's landmarks
    hands = (hands || []).filter((h) => h && h.lm);
    const s = this.state;
    if (!hands.length) {
      this.lost++;
      this.held.clear();
      if (this.lost > 3) Object.assign(s, { visible: false, pose: 'none', side: null, lm: null, hands: [] });
      return s;
    }
    this.lost = 0;
    const read = hands.map((h, i) => ({ side: h.side || (i ? 'Left' : 'Right'), lm: h.lm, wl: h.wl || null, pose: analyzeHand(h.lm, h.wl || h.lm).pose }));
    for (const side of [...this.held.keys()]) if (!read.some((r) => r.side === side)) this.held.delete(side);
    for (const r of read) {
      const castable = !!POSE_SPELL[r.pose];
      const h = this.held.get(r.side);
      this.held.set(r.side, { pose: r.pose, n: castable ? (h && h.pose === r.pose ? h.n + 1 : 1) : 0 });
    }
    const two = read.length >= 2 ? analyzeTwoHands(read[0], read[1], s.aspect) : null;
    let pose;
    let side;
    let lm = read[0].lm;
    const lock = this.lock;
    if (two) [pose, side] = [two, 'both'];
    else if (lock && (lock.side === 'both' || TWO_HAND_POSES.has(lock.pose))) [pose, side] = ['none', 'both'];
    else if (lock && lock.side) {
      const r = read.find((x) => x.side === lock.side);
      [pose, side] = [r ? r.pose : 'none', lock.side];
      if (r) lm = r.lm;
    } else {
      let best = null;
      for (const r of read) if (POSE_SPELL[r.pose] && (!best || this.held.get(r.side).n > this.held.get(best.side).n)) best = r;
      const r = best || read[0];
      [pose, side, lm] = [r.pose, r.side, r.lm];
    }
    if (pose === this.rawPose) this.votes++;
    else {
      this.rawPose = pose;
      this.votes = 1;
    }
    if (this.votes >= POSE_FRAMES) s.pose = pose;
    s.side = side;
    s.visible = true;
    s.lm = lm;
    s.hands = read;
    return s;
  }
}
