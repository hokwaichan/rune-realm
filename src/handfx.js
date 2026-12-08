// The magic hand: a glowing copy of the player's tracked hand drawn at the cursor,
// with an aura for each pose, a charging magic circle, and a burst when a spell fires. With both hands in
// view the HUD draws two, placed in one shared frame (handFrame) so they sit where they really are.
import { CONNECTIONS } from './hand.js';
import { magicCircleCanvas } from './textures.js';

const rand = (a, b) => a + Math.random() * (b - a);
const TAU = Math.PI * 2;
const TIPS = [4, 8, 12, 16, 20];
const KNUCKLES = [5, 9, 13, 17, 6, 10, 14, 18];
const PALM = [0, 1, 2, 5, 9, 13, 17];
const HAND_SIZE = 62; // screen px from wrist to the middle knuckle
const TWO_HAND_SIZE = 38; // smaller with two hands, so both fit in the panel
const PALM_IDS = [0, 5, 9, 17];

const IDLE = '#c9b8ff';
/** Each sign's colour: its spell's colour; signs that cast nothing are the idle lilac. */
export const POSE_COLORS = {
  fist: '#ff8a3d',
  gun: '#7fd4ff',
  claw: '#e0a96a',
  palm: '#c9b8ff',
  orb: '#2fd6c4',
  point: '#8dffb4',
  horns: '#ff2d55',
  triangle: '#f4ff4a',
  cross: '#b45cff',
  peace: IDLE,
  thumbsup: IDLE,
  callme: IDLE,
  none: IDLE,
};

/**
 * One frame for several hands (raw landmarks, 0..1): the point midway between their palms, and their
 * mean palm length (wrist to middle knuckle, in camera-aspect units). Each hand drawn in it keeps its
 * place round the middle.
 */
export function handFrame(lms, aspect) {
  let ax = 0;
  let ay = 0;
  let palm = 0;
  for (const lm of lms) {
    for (const i of PALM_IDS) {
      ax += lm[i].x / (4 * lms.length);
      ay += lm[i].y / (4 * lms.length);
    }
    palm += Math.hypot((lm[0].x - lm[9].x) * aspect, lm[0].y - lm[9].y) / lms.length;
  }
  return { ax, ay, palm: palm || 0.1, size: TWO_HAND_SIZE };
}

const rgbCache = {};
function rgba(hex, a) {
  let c = rgbCache[hex];
  if (!c) {
    const n = parseInt(hex.slice(1), 16);
    c = rgbCache[hex] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  return `rgba(${c[0]},${c[1]},${c[2]},${Math.max(0, Math.min(1, a))})`;
}

export class MagicHand {
  constructor() {
    this.pts = null; // smoothed hand shape, px relative to the anchor
    this.parts = [];
    this.arcs = [];
    this.arcTimer = 0;
    this.bursts = [];
    this.tinted = {};
    this.t = 0;
    this.alpha = 0;
    this.pose = 'none';
    this.charge = 0;
    this.x = 0;
    this.y = 0;
    this.rocks = Array.from({ length: 7 }, (_, i) => ({
      a: (i / 7) * TAU,
      r: rand(0.85, 1.15),
      size: rand(5, 9),
      spin: rand(-3, 3),
      sides: 5 + (i % 3),
      tilt: rand(0, TAU),
    }));
  }

  /** The circle canvas tinted one color (cached). */
  circle(color) {
    if (!this.tinted[color]) {
      const c = document.createElement('canvas');
      c.width = c.height = 256;
      const ctx = c.getContext('2d');
      ctx.drawImage(magicCircleCanvas(), 0, 0, 256, 256);
      ctx.globalCompositeOperation = 'source-in';
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 256, 256);
      this.tinted[color] = c;
    }
    return this.tinted[color];
  }

  /**
   * @param v.lm       raw MediaPipe landmarks (0..1), or null
   * @param v.aspect   camera width / height
   * @param v.anchor   'palm' | 'pinch' | 'point': which part of the hand sits on the cursor
   * @param v.frame    a shared frame from handFrame (two hands), or null (this hand alone)
   * @param v.fx       false: draw the hand but not its sign's effect (the second of two hands)
   */
  update(dt, v) {
    this.t += dt;
    const visible = v.visible && v.lm;
    this.alpha += ((visible ? 1 : 0) - this.alpha) * Math.min(1, dt * 10);
    this.x = v.x;
    this.y = v.y;
    this.pose = v.pose || 'none';
    this.charge = v.charge || 0;
    this.chargeColor = v.chargeColor || POSE_COLORS[this.pose];
    this.fx = v.fx !== false;
    this.frame = v.frame || null;

    if (v.lm) this.follow(v.lm, v.aspect || 4 / 3, v.anchor, dt, this.frame);
    if (visible && this.pts) this.emit(dt);

    for (const p of this.parts) {
      p.life -= dt;
      p.vx *= 1 - p.drag * dt;
      p.vy = p.vy * (1 - p.drag * dt) + p.grav * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
    this.parts = this.parts.filter((p) => p.life > 0);
    for (const b of this.bursts) b.t += dt;
    this.bursts = this.bursts.filter((b) => b.t < b.dur);
  }

  follow(lm, aspect, anchor, dt, frame = null) {
    let ax;
    let ay;
    if (frame) {
      ax = frame.ax;
      ay = frame.ay;
    } else if (anchor === 'pinch') {
      ax = (lm[4].x + lm[8].x) / 2;
      ay = (lm[4].y + lm[8].y) / 2;
    } else if (anchor === 'point') {
      ax = lm[8].x;
      ay = lm[8].y;
    } else {
      ax = (lm[0].x + lm[5].x + lm[9].x + lm[17].x) / 4;
      ay = (lm[0].y + lm[5].y + lm[9].y + lm[17].y) / 4;
    }
    const rel = lm.map((p) => [(ax - p.x) * aspect, p.y - ay]); // x mirrored like a selfie
    const palm = frame ? frame.palm : Math.hypot(rel[0][0] - rel[9][0], rel[0][1] - rel[9][1]) || 0.1;
    const s = (frame ? frame.size : HAND_SIZE) / palm;
    const k = this.pts ? 1 - Math.exp(-dt * 28) : 1;
    if (!this.pts) this.pts = rel.map(() => [0, 0]);
    for (let i = 0; i < 21; i++) {
      this.pts[i][0] += (rel[i][0] * s - this.pts[i][0]) * k;
      this.pts[i][1] += (rel[i][1] * s - this.pts[i][1]) * k;
    }
  }

  P(i) {
    return [this.x + this.pts[i][0], this.y + this.pts[i][1]];
  }

  palmCenter() {
    let x = 0;
    let y = 0;
    for (const i of [0, 5, 9, 17]) {
      const p = this.P(i);
      x += p[0] / 4;
      y += p[1] / 4;
    }
    return [x, y];
  }

  spawn(o) {
    if (this.parts.length > 420) return;
    this.parts.push({ drag: 1, grav: 0, kind: 'glow', ...o, max: o.life });
  }

  emit(dt) {
    const c = this.charge;
    const rate = (r) => {
      const n = r * dt;
      return Math.floor(n) + (Math.random() < n % 1 ? 1 : 0);
    };
    const pose = this.pose;
    if (!this.fx) return;
    if (pose === 'orb') {
      // droplets spun round the water orb between the palms
      for (let i = rate(40 + c * 60); i > 0; i--) {
        const a = rand(0, TAU);
        const r = rand(26, 40) * (1 + c * 0.3);
        this.spawn({ x: this.x + Math.cos(a) * r, y: this.y + Math.sin(a) * r, vx: -Math.sin(a) * 120, vy: Math.cos(a) * 120,
          life: rand(0.25, 0.5), size: rand(2, 4), color: Math.random() < 0.5 ? '#9ffff2' : '#2fd6c4', drag: 2 });
      }
    } else if (pose === 'triangle') {
      // sparks thrown off the small sun inside the triangle
      for (let i = rate(50 + c * 80); i > 0; i--) {
        const a = rand(0, TAU);
        const sp = rand(40, 140);
        this.spawn({ kind: 'spark', x: this.x, y: this.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: rand(0.15, 0.35), size: rand(1.5, 3), color: '#fff6b0', drag: 3 });
      }
    } else if (pose === 'horns') {
      // crimson motes drawn in to the palm
      for (let i = rate(40 + c * 60); i > 0; i--) {
        const [cx, cy] = this.palmCenter();
        const a = rand(0, TAU);
        const r = rand(70, 100);
        this.spawn({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r, vx: -Math.cos(a) * r * 2.2, vy: -Math.sin(a) * r * 2.2,
          life: 0.42, size: rand(2.5, 4.5), color: Math.random() < 0.6 ? '#ff2d55' : '#ff8aa0', drag: 0 });
      }
    } else if (pose === 'cross') {
      for (let i = rate(30 + c * 40); i > 0; i--) {
        const [x, y] = this.P(Math.random() < 0.5 ? 8 : 12);
        this.spawn({ x: x + rand(-6, 6), y: y + rand(-6, 6), vx: rand(-20, 20), vy: rand(-60, -20), life: rand(0.3, 0.7), size: rand(2, 4), color: '#d6a8ff', drag: 1.2 });
      }
    } else if (pose === 'fist') {
      for (let i = rate(110 + c * 160); i > 0; i--) {
        const [x, y] = this.P(KNUCKLES[(Math.random() * KNUCKLES.length) | 0]);
        this.spawn({
          kind: 'flame', x: x + rand(-8, 8), y: y + rand(-6, 6), vx: rand(-25, 25), vy: rand(-170, -70),
          life: rand(0.3, 0.65), size: rand(9, 20) * (1 + c * 0.5), drag: 1.5, grav: -60,
        });
      }
    } else if (pose === 'gun') {
      for (let i = rate(40 + c * 60); i > 0; i--) {
        const [x, y] = this.P(Math.random() < 0.5 ? 8 : 4);
        const a = rand(0, TAU);
        const sp = rand(80, 220);
        this.spawn({ kind: 'spark', x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: rand(0.12, 0.3), size: rand(1.5, 3), color: '#cfeeff', drag: 3 });
      }
      this.arcTimer -= dt;
      if (this.arcTimer <= 0) {
        this.arcTimer = 0.045;
        this.arcs = [];
        const a = this.P(8);
        const b = this.P(4);
        this.arcs.push(this.jag(a, b, 6, 10));
        const extra = 2 + Math.round(c * 3);
        for (let k = 0; k < extra; k++) {
          const from = this.P(TIPS[(Math.random() * 5) | 0]);
          const ang = rand(0, TAU);
          const len = rand(30, 70 + c * 50);
          this.arcs.push(this.jag(from, [from[0] + Math.cos(ang) * len, from[1] + Math.sin(ang) * len], 5, 8));
        }
      }
    } else if (pose === 'claw') {
      for (let i = rate(30 + c * 40); i > 0; i--) {
        const [cx, cy] = this.palmCenter();
        const a = rand(0, TAU);
        this.spawn({
          kind: 'dust', x: cx + Math.cos(a) * 75, y: cy + Math.sin(a) * 30, vx: rand(-15, 15), vy: rand(10, 50),
          life: rand(0.5, 1), size: rand(2, 4), color: Math.random() < 0.5 ? '#a8865c' : '#d9b27a', grav: 60,
        });
      }
    } else if (pose === 'point') {
      for (let i = rate(45 + c * 70); i > 0; i--) {
        const [x, y] = this.P(8);
        this.spawn({ x: x + rand(-6, 6), y: y + rand(-6, 6), vx: rand(-20, 20), vy: rand(-90, -30), life: rand(0.4, 0.9), size: rand(3, 6), color: '#d4ffe2', drag: 1.2 });
      }
    } else if (pose === 'palm') {
      for (let i = rate(22); i > 0; i--) {
        const [x, y] = this.P(TIPS[(Math.random() * 5) | 0]);
        this.spawn({ x, y, vx: rand(-12, 12), vy: rand(-45, -15), life: rand(0.5, 1.1), size: rand(3, 6), color: Math.random() < 0.5 ? '#c9b8ff' : '#8fe3ff', drag: 0.8 });
      }
    }
  }

  jag(a, b, n, amp) {
    const pts = [a];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    for (let i = 1; i < n; i++) {
      const t = i / n;
      const off = rand(-1, 1) * amp * Math.sin(t * Math.PI);
      pts.push([a[0] + dx * t + nx * off, a[1] + dy * t + ny * off]);
    }
    pts.push(b);
    return pts;
  }

  /** A spell left the hand: shockwave ring, sparks, and a beam to the target. */
  castBurst(color, tx, ty) {
    if (!this.pts) return;
    const [x, y] = this.palmCenter();
    this.bursts.push({ x, y, tx, ty, color, t: 0, dur: 0.45 });
    for (let i = 0; i < 46; i++) {
      const a = rand(0, TAU);
      const sp = rand(120, 420);
      this.spawn({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: rand(0.25, 0.55), size: rand(3, 7), color, drag: 3 });
    }
  }

  draw(ctx) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    if (this.pts && this.alpha > 0.02) this.drawHand(ctx);
    this.drawParticles(ctx);
    this.drawBursts(ctx);
    ctx.restore();
  }

  drawHand(ctx) {
    const A = this.alpha;
    const color = this.charge > 0 ? this.chargeColor : POSE_COLORS[this.pose];
    const [cx, cy] = this.palmCenter();
    const t = this.t;
    const c = this.charge;

    // aura
    const auraR = 120 + c * 50 + Math.sin(t * 4) * 6;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, auraR);
    g.addColorStop(0, rgba(color, (0.2 + c * 0.25) * A));
    g.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = g;
    ctx.fillRect(cx - auraR, cy - auraR, auraR * 2, auraR * 2);

    // charging magic circle around the hand
    if (c > 0) {
      const img = this.circle(color);
      for (const [size, spin, a] of [[190 + c * 40, t * 1.4, c], [120, -t * 2.2, c * 0.8]]) {
        ctx.save();
        ctx.globalAlpha = a * A;
        ctx.translate(cx, cy);
        ctx.rotate(spin);
        ctx.drawImage(img, -size / 2, -size / 2, size, size);
        ctx.restore();
      }
      // filling arc
      ctx.strokeStyle = rgba(color, 0.9 * A);
      ctx.lineWidth = 5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(cx, cy, 102 + c * 20, -Math.PI / 2, -Math.PI / 2 + TAU * c);
      ctx.stroke();
    }

    // translucent palm
    ctx.fillStyle = rgba(color, 0.12 * A);
    ctx.beginPath();
    PALM.forEach((i, k) => {
      const [x, y] = this.P(i);
      if (k === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
    ctx.fill();

    // bones: wide soft glow, colored body, white-hot core
    const bones = () => {
      ctx.beginPath();
      for (const [a, b] of CONNECTIONS) {
        const pa = this.P(a);
        const pb = this.P(b);
        ctx.moveTo(pa[0], pa[1]);
        ctx.lineTo(pb[0], pb[1]);
      }
    };
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const [w, col] of [[18, rgba(color, 0.14 * A)], [8, rgba(color, 0.5 * A)], [2.4, `rgba(255,255,255,${0.9 * A})`]]) {
      bones();
      ctx.lineWidth = w;
      ctx.strokeStyle = col;
      ctx.stroke();
    }

    // joints and glowing fingertips
    for (let i = 0; i < 21; i++) {
      const [x, y] = this.P(i);
      const tip = TIPS.includes(i);
      if (tip) {
        const r = 13 + Math.sin(t * 6 + i) * 2;
        const tg = ctx.createRadialGradient(x, y, 0, x, y, r);
        tg.addColorStop(0, `rgba(255,255,255,${0.95 * A})`);
        tg.addColorStop(0.35, rgba(color, 0.7 * A));
        tg.addColorStop(1, rgba(color, 0));
        ctx.fillStyle = tg;
        ctx.fillRect(x - r, y - r, r * 2, r * 2);
      } else {
        ctx.fillStyle = `rgba(255,255,255,${0.75 * A})`;
        ctx.beginPath();
        ctx.arc(x, y, 2.6, 0, TAU);
        ctx.fill();
      }
    }

    // spinning sigil in the palm
    ctx.save();
    ctx.globalAlpha = (0.55 + c * 0.45) * A;
    ctx.translate(cx, cy);
    ctx.rotate(-t * 0.8);
    const sig = 50 + c * 10;
    ctx.drawImage(this.circle(color), -sig / 2, -sig / 2, sig, sig);
    ctx.restore();

    this.drawPoseFx(ctx, color, cx, cy);
  }

  drawPoseFx(ctx, color, cx, cy) {
    const A = this.alpha;
    const t = this.t;
    if (!this.fx) return;
    if (this.pose === 'gun') {
      for (const arc of this.arcs) {
        for (const [w, col] of [[7, `rgba(90,170,255,${0.35 * A})`], [2, `rgba(235,250,255,${0.95 * A})`]]) {
          ctx.strokeStyle = col;
          ctx.lineWidth = w;
          ctx.beginPath();
          arc.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
          ctx.stroke();
        }
      }
    } else if (this.pose === 'claw') {
      ctx.save();
      ctx.globalCompositeOperation = 'source-over';
      for (const r of this.rocks) {
        const a = r.a + t * (1.4 + this.charge * 2);
        const x = cx + Math.cos(a) * 78 * r.r;
        const y = cy + Math.sin(a) * 30 * r.r - 8;
        const front = Math.sin(a) > 0;
        const s = r.size * (front ? 1.15 : 0.85) * (1 + this.charge * 0.4);
        ctx.globalAlpha = A * (front ? 1 : 0.6);
        ctx.fillStyle = front ? '#9a7a55' : '#6d563d';
        ctx.strokeStyle = '#f2c98a';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        for (let k = 0; k < r.sides; k++) {
          const ang = r.tilt + t * r.spin + (k / r.sides) * TAU;
          const rr = s * (0.75 + 0.25 * Math.sin(k * 2.3 + r.tilt));
          if (k === 0) ctx.moveTo(x + Math.cos(ang) * rr, y + Math.sin(ang) * rr);
          else ctx.lineTo(x + Math.cos(ang) * rr, y + Math.sin(ang) * rr);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
      // orbit trail
      ctx.strokeStyle = rgba('#e0a96a', 0.35 * A);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(cx, cy - 8, 78, 30, 0, 0, TAU);
      ctx.stroke();
    } else if (this.pose === 'point') {
      const [x, y] = this.P(8);
      // beam rising from the fingertip
      const bg = ctx.createLinearGradient(x, y, x, y - 90);
      bg.addColorStop(0, rgba('#d4ffe2', 0.7 * A));
      bg.addColorStop(1, rgba('#8dffb4', 0));
      ctx.fillStyle = bg;
      ctx.fillRect(x - 3, y - 90, 6, 90);
      // three orbiting runes
      ctx.strokeStyle = rgba('#e2ffe9', 0.95 * A);
      ctx.lineWidth = 2;
      for (let k = 0; k < 3; k++) {
        const a = t * 2.4 + (k / 3) * TAU;
        const gx = x + Math.cos(a) * 28;
        const gy = y + Math.sin(a) * 28;
        ctx.beginPath();
        ctx.moveTo(gx, gy - 7);
        ctx.lineTo(gx, gy + 7);
        ctx.moveTo(gx - 5, gy - 3 + k * 2);
        ctx.lineTo(gx + 5, gy + 1 - k);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(x, y, 28, 0, TAU);
      ctx.strokeStyle = rgba('#8dffb4', 0.4 * A);
      ctx.stroke();
    } else if (this.pose === 'orb' || this.pose === 'triangle') {
      // the two-hand sign's effect, midway between the palms (the frame's middle)
      const sun = this.pose === 'triangle';
      const r = (sun ? 14 : 24) + this.charge * 14 + Math.sin(t * 9) * 2;
      const og = ctx.createRadialGradient(this.x, this.y, 0, this.x, this.y, r * 1.8);
      og.addColorStop(0, sun ? `rgba(255,255,255,${0.95 * A})` : rgba('#bffcf4', 0.55 * A));
      og.addColorStop(0.45, rgba(sun ? '#fff38a' : '#2fd6c4', 0.6 * A));
      og.addColorStop(1, rgba(sun ? '#ff8a10' : '#0a6a70', 0));
      ctx.fillStyle = og;
      ctx.fillRect(this.x - r * 1.8, this.y - r * 1.8, r * 3.6, r * 3.6);
      if (!sun) {
        ctx.strokeStyle = rgba('#9ffff2', 0.8 * A);
        ctx.lineWidth = 2;
        for (let k = 0; k < 2; k++) {
          ctx.beginPath();
          ctx.ellipse(this.x, this.y, r, r * 0.35, t * (2 + k) + k, 0, TAU);
          ctx.stroke();
        }
      }
    } else if (this.pose === 'horns') {
      // a black core between index and pinky, ringed in crimson
      const [ix, iy] = this.P(8);
      const [px, py] = this.P(20);
      const x = (ix + px) / 2;
      const y = (iy + py) / 2;
      const r = 12 + this.charge * 8;
      ctx.save();
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = `rgba(5,0,8,${0.9 * A})`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, TAU);
      ctx.fill();
      ctx.restore();
      ctx.strokeStyle = rgba('#ff2d55', 0.9 * A);
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(x, y, r + 2 + Math.sin(t * 8) * 1.5, 0, TAU);
      ctx.stroke();
    } else if (this.pose === 'cross') {
      // a blue and a red orb circling the crossed fingertips
      const [ix, iy] = this.P(8);
      const [mx, my] = this.P(12);
      const x = (ix + mx) / 2;
      const y = (iy + my) / 2;
      const gap = 26 - this.charge * 12;
      [['#4aa8ff', 0], ['#ff3b3b', Math.PI]].forEach(([col, off]) => {
        const a = t * (3 + this.charge * 4) + off;
        const ox = x + Math.cos(a) * gap;
        const oy = y + Math.sin(a) * gap * 0.6;
        const og = ctx.createRadialGradient(ox, oy, 0, ox, oy, 12);
        og.addColorStop(0, `rgba(255,255,255,${0.9 * A})`);
        og.addColorStop(0.4, rgba(col, 0.8 * A));
        og.addColorStop(1, rgba(col, 0));
        ctx.fillStyle = og;
        ctx.fillRect(ox - 12, oy - 12, 24, 24);
      });
    } else if (this.pose === 'fist') {
      // heat core inside the fist
      const r = 46 + Math.sin(t * 14) * 4 + this.charge * 20;
      const fg = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      fg.addColorStop(0, `rgba(255,240,200,${0.6 * A})`);
      fg.addColorStop(0.4, `rgba(255,140,50,${0.35 * A})`);
      fg.addColorStop(1, 'rgba(255,80,20,0)');
      ctx.fillStyle = fg;
      ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    }
  }

  drawParticles(ctx) {
    for (const p of this.parts) {
      const k = p.life / p.max;
      if (p.kind === 'flame') {
        // white-hot → orange → red embers as it cools
        const col = k > 0.7 ? '#fff1c4' : k > 0.4 ? '#ffae4a' : '#ff5a1f';
        const r = p.size * (0.4 + 0.6 * k);
        ctx.fillStyle = rgba(col, 0.22 * k + 0.05);
        ctx.beginPath();
        ctx.arc(p.x, p.y, r * 1.8, 0, TAU);
        ctx.fill();
        ctx.fillStyle = rgba(col, 0.6 * k);
        ctx.beginPath();
        ctx.arc(p.x, p.y, r * 0.8, 0, TAU);
        ctx.fill();
      } else if (p.kind === 'spark') {
        ctx.strokeStyle = rgba(p.color, k);
        ctx.lineWidth = p.size;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 0.03, p.y - p.vy * 0.03);
        ctx.stroke();
      } else if (p.kind === 'dust') {
        ctx.save();
        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = rgba(p.color, 0.8 * k);
        ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
        ctx.restore();
      } else {
        ctx.fillStyle = rgba(p.color, 0.25 * k);
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * 2, 0, TAU);
        ctx.fill();
        ctx.fillStyle = rgba(p.color, 0.85 * k);
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * 0.6, 0, TAU);
        ctx.fill();
      }
    }
  }

  drawBursts(ctx) {
    for (const b of this.bursts) {
      const k = b.t / b.dur;
      ctx.strokeStyle = rgba(b.color, 1 - k);
      ctx.lineWidth = 8 * (1 - k) + 1;
      ctx.beginPath();
      ctx.arc(b.x, b.y, 30 + k * 160, 0, TAU);
      ctx.stroke();
      if (b.tx != null && k < 0.6) {
        const f = 1 - k / 0.6;
        for (const [w, col] of [[16 * f, rgba(b.color, 0.35 * f)], [5 * f, rgba(b.color, 0.9 * f)], [1.5, `rgba(255,255,255,${f})`]]) {
          ctx.strokeStyle = col;
          ctx.lineWidth = w;
          ctx.beginPath();
          ctx.moveTo(b.x, b.y);
          ctx.lineTo(b.tx, b.ty);
          ctx.stroke();
        }
      }
    }
  }
}
