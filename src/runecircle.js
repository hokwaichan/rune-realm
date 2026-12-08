// Glowing rune circles, the magic circles the spells open: a rim of runes, a star figure, an inner ring and a
// core, each on its own layer turning its own way. Every line is drawn in code on a canvas when the game
// loads (original glyphs, no image files). Used by chargefx.js (the circle in front of the casting hand) and
// spells.js (circles opening on the ground where spells land); nine designs, one per spell. The 2D webcam hand overlay keeps its own
// single circle (textures.js drawMagicCircle).
import * as THREE from 'three';
import { makeRuneMaterial, releaseShader } from './shaders.js';

/** A small seeded random generator (mulberry32). */
function seeded(seed) {
  let a = (seed * 2654435761) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * One made-up rune: strokes between points of a 3×4 grid, sometimes with a small ring, in a cell
 * 1 wide and 1.2 tall centred on (0, 0) (y up). Same seed, same rune.
 */
export function runeGlyph(seed) {
  const r = seeded(seed + 1);
  const pt = () => [[-0.4, 0, 0.4][Math.floor(r() * 3)], [-0.5, -0.17, 0.17, 0.5][Math.floor(r() * 4)]];
  const lines = [];
  // most runes stand on a stave: one long upright stroke
  if (r() < 0.7) {
    const x = [-0.4, 0, 0.4][Math.floor(r() * 3)];
    lines.push([[x, -0.5], [x, 0.5]]);
  }
  const n = 2 + Math.floor(r() * 2);
  while (lines.length < n + 1) {
    const a = pt();
    let b = pt();
    let guard = 0;
    while (b[0] === a[0] && b[1] === a[1] && guard++ < 8) b = pt();
    const line = [a, b];
    if (r() < 0.35) line.push(pt());
    lines.push(line);
  }
  const circles = r() < 0.25 ? [[pt()[0] * 0.6, pt()[1] * 0.6, 0.14]] : [];
  return { lines, circles };
}

/**
 * The circle for each spell: its colour and four layers (rim, figure, inner ring, core), each a spin
 * (radians per second, alternating direction) and the drawing steps. Radii are fractions of the circle.
 */
export function circleDesign(style) {
  return DESIGNS[style] ?? DESIGNS.lightning;
}

const rim = (seed, n) => [
  { op: 'ring', r: 0.97, w: 3 },
  { op: 'ring', r: 0.9, w: 2 },
  { op: 'runes', r: 0.935, n, seed, h: 0.05 },
  { op: 'ticks', n: n * 2, r1: 0.86, r2: 0.885 },
];

const DESIGNS = {
  // gold-orange: two interlocking squares, a ring of runes, flame curls round a sun core
  fire: {
    color: '#ff6a28',
    layers: [
      { spin: 0.25, ops: rim(11, 28) },
      { spin: -0.4, ops: [{ op: 'ring', r: 0.8, w: 2 }, { op: 'squares', n: 2, r: 0.8, w: 2.5 }, { op: 'dots', n: 8, r: 0.8, rr: 0.018, rot: Math.PI / 8 }] },
      { spin: 0.6, ops: [{ op: 'ring', r: 0.55, w: 2 }, { op: 'runes', r: 0.49, n: 18, seed: 12, h: 0.055 }, { op: 'ring', r: 0.43, w: 1.5 }] },
      { spin: -0.9, ops: [{ op: 'curls', n: 8, r1: 0.13, r2: 0.38 }, { op: 'ring', r: 0.13, w: 2 }, { op: 'dot', rr: 0.05 }] },
    ],
  },
  // blue-white: a hexagram with a small rune circle at each point, a hexagon, a rune core
  lightning: {
    color: '#9fdcff',
    layers: [
      { spin: -0.3, ops: rim(21, 32) },
      { spin: 0.5, ops: [{ op: 'star', n: 6, step: 2, r: 0.82, w: 2.5 }, { op: 'medallions', n: 6, r: 0.82, rr: 0.07, seed: 22 }] },
      { spin: -0.8, ops: [{ op: 'ring', r: 0.52, w: 2 }, { op: 'star', n: 6, step: 1, r: 0.46, w: 1.5, rot: Math.PI / 6 }, { op: 'ticks', n: 36, r1: 0.4, r2: 0.44 }] },
      { spin: 1.2, ops: [{ op: 'ring', r: 0.22, w: 2 }, { op: 'runes', r: 0.175, n: 10, seed: 23, h: 0.045 }, { op: 'dot', rr: 0.04 }] },
    ],
  },
  // amber: a great triangle with a rune circle at each corner, an upturned triangle within
  spikes: {
    color: '#f0b860',
    layers: [
      { spin: 0.2, ops: rim(31, 24) },
      { spin: -0.35, ops: [{ op: 'star', n: 3, step: 1, r: 0.8, w: 3 }, { op: 'medallions', n: 3, r: 0.8, rr: 0.12, seed: 32, inner: 3 }] },
      { spin: 0.5, ops: [{ op: 'ring', r: 0.45, w: 2 }, { op: 'runes', r: 0.4, n: 14, seed: 33, h: 0.05 }, { op: 'ring', r: 0.35, w: 1.5 }, { op: 'star', n: 3, step: 1, r: 0.35, w: 2, rot: Math.PI }] },
      { spin: -0.8, ops: [{ op: 'ring', r: 0.18, w: 2 }, { op: 'ticks', n: 12, r1: 0.08, r2: 0.16 }, { op: 'dot', rr: 0.04 }] },
    ],
  },
  // violet: a seven-point star with four rune medallions, a ring of beads, a swirl core
  push: {
    color: '#b89cff',
    layers: [
      { spin: -0.25, ops: rim(41, 30) },
      { spin: 0.4, ops: [{ op: 'star', n: 7, step: 3, r: 0.82, w: 2.2 }, { op: 'ring', r: 0.82, w: 1.5 }, { op: 'medallions', n: 4, r: 0.82, rr: 0.1, seed: 42 }] },
      { spin: -0.6, ops: [{ op: 'ring', r: 0.5, w: 2 }, { op: 'dots', n: 14, r: 0.55, rr: 0.014 }, { op: 'ring', r: 0.44, w: 1.5 }] },
      { spin: 1, ops: [{ op: 'curls', n: 6, r1: 0.06, r2: 0.3 }, { op: 'ring', r: 0.15, w: 2 }, { op: 'dot', rr: 0.035 }] },
    ],
  },
  // sea-teal: a ring of rolling waves round eight droplets, a rune ring, a whirlpool core
  water: {
    color: '#2fd6c4',
    layers: [
      { spin: 0.22, ops: rim(51, 26) },
      { spin: -0.45, ops: [{ op: 'waves', n: 10, r: 0.78, amp: 0.05, w: 2.4 }, { op: 'ring', r: 0.68, w: 1.5 }, { op: 'dots', n: 8, r: 0.6, rr: 0.02 }] },
      { spin: 0.65, ops: [{ op: 'ring', r: 0.5, w: 2 }, { op: 'runes', r: 0.445, n: 16, seed: 52, h: 0.05 }, { op: 'waves', n: 6, r: 0.37, amp: 0.03, w: 1.6 }] },
      { spin: -1, ops: [{ op: 'curls', n: 4, r1: 0.05, r2: 0.28 }, { op: 'ring', r: 0.1, w: 2 }, { op: 'dot', rr: 0.035 }] },
    ],
  },
  // mint: five long swirling arms like a gale, a ring of beads, a small eye of the storm
  wind: {
    color: '#8dffb4',
    layers: [
      { spin: -0.3, ops: rim(61, 30) },
      { spin: 0.7, ops: [{ op: 'curls', n: 5, r1: 0.2, r2: 0.84 }, { op: 'ring', r: 0.2, w: 2 }, { op: 'dots', n: 5, r: 0.86, rr: 0.02, rot: Math.PI / 5 }] },
      { spin: -0.9, ops: [{ op: 'ring', r: 0.48, w: 1.6 }, { op: 'ticks', n: 40, r1: 0.44, r2: 0.48 }, { op: 'dots', n: 10, r: 0.4, rr: 0.012 }] },
      { spin: 1.4, ops: [{ op: 'curls', n: 3, r1: 0.04, r2: 0.16 }, { op: 'dot', rr: 0.03 }] },
    ],
  },
  // crimson: an inverted pentagram with five rune seals, a ring of thorns, a hollow black core
  dark: {
    color: '#ff2d55',
    layers: [
      { spin: 0.18, ops: rim(71, 22) },
      { spin: -0.3, ops: [{ op: 'star', n: 5, step: 2, r: 0.8, w: 2.6, rot: Math.PI }, { op: 'ring', r: 0.8, w: 1.5 }, { op: 'medallions', n: 5, r: 0.8, rr: 0.085, seed: 72, rot: Math.PI }] },
      { spin: 0.45, ops: [{ op: 'ring', r: 0.42, w: 2 }, { op: 'ticks', n: 20, r1: 0.42, r2: 0.5 }, { op: 'runes', r: 0.36, n: 12, seed: 73, h: 0.045 }] },
      { spin: -0.7, ops: [{ op: 'ring', r: 0.2, w: 3 }, { op: 'ring', r: 0.14, w: 1.5 }, { op: 'star', n: 5, step: 2, r: 0.14, w: 1.2 }] },
    ],
  },
  // toxic yellow: three radiation blades, a twelve-point star, a dense rune band, a white-hot core
  nuke: {
    color: '#f4ff4a',
    layers: [
      { spin: -0.15, ops: rim(81, 36) },
      { spin: 0.3, ops: [{ op: 'star', n: 12, step: 5, r: 0.82, w: 1.6 }, { op: 'ring', r: 0.82, w: 2 }, { op: 'ring', r: 0.62, w: 1.5 }] },
      { spin: -0.5, ops: [{ op: 'blades', n: 3, r1: 0.16, r2: 0.52, a: 0.5, w: 2.4 }, { op: 'runes', r: 0.57, n: 20, seed: 82, h: 0.04 }] },
      { spin: 0.9, ops: [{ op: 'ring', r: 0.11, w: 2.4 }, { op: 'ticks', n: 24, r1: 0.12, r2: 0.15 }, { op: 'dot', rr: 0.06 }] },
    ],
  },
  // purple: an eight-point star with two great seals facing each other, a fine ring, a single bright point
  void: {
    color: '#b45cff',
    layers: [
      { spin: 0.35, ops: rim(91, 32) },
      { spin: -0.6, ops: [{ op: 'star', n: 8, step: 3, r: 0.8, w: 2 }, { op: 'medallions', n: 2, r: 0.8, rr: 0.13, seed: 92, rot: Math.PI / 2 }] },
      { spin: 0.9, ops: [{ op: 'ring', r: 0.46, w: 1.5 }, { op: 'ring', r: 0.4, w: 1.5 }, { op: 'runes', r: 0.43, n: 22, seed: 93, h: 0.03 }] },
      { spin: -1.6, ops: [{ op: 'squares', n: 1, r: 0.18, w: 1.8 }, { op: 'ring', r: 0.1, w: 2 }, { op: 'dot', rr: 0.03 }] },
    ],
  },
};

// ---------------------------------------------------------------- drawing (browser only)

const SIZE = 512;
const C = SIZE / 2;
const R = SIZE / 2 - 10;
const LW = 1.8; // line weight: thin lines vanish once the circle is shrunk to a hand's width on screen
const textures = new Map();
let blank = null;

function drawGlyph(ctx, g, size) {
  for (const line of g.lines) {
    ctx.beginPath();
    line.forEach(([x, y], i) => (i ? ctx.lineTo(x * size, -y * size) : ctx.moveTo(x * size, -y * size)));
    ctx.stroke();
  }
  for (const [x, y, rr] of g.circles) {
    ctx.beginPath();
    ctx.arc(x * size, -y * size, rr * size, 0, Math.PI * 2);
    ctx.stroke();
  }
}

/** Points of a regular figure of n points round radius r (px), starting at the top. */
const around = (n, r, rot = 0) => Array.from({ length: n }, (_, i) => {
  const a = rot + (i / n) * Math.PI * 2;
  return [C + Math.sin(a) * r, C - Math.cos(a) * r];
});

function paint(ctx, op) {
  const r = (op.r ?? 0) * R;
  ctx.lineWidth = (op.w ?? 1.6) * LW;
  switch (op.op) {
    case 'ring':
      ctx.beginPath();
      ctx.arc(C, C, r, 0, Math.PI * 2);
      ctx.stroke();
      break;
    case 'runes': {
      const size = op.h * R;
      ctx.lineWidth = Math.max(2, size * 0.2);
      for (let i = 0; i < op.n; i++) {
        const a = (i / op.n) * Math.PI * 2;
        ctx.save();
        ctx.translate(C + Math.sin(a) * r, C - Math.cos(a) * r);
        ctx.rotate(a);
        drawGlyph(ctx, runeGlyph(op.seed * 100 + i), size);
        ctx.restore();
      }
      break;
    }
    case 'ticks':
      for (let i = 0; i < op.n; i++) {
        const a = (i / op.n) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(C + Math.sin(a) * op.r1 * R, C - Math.cos(a) * op.r1 * R);
        ctx.lineTo(C + Math.sin(a) * op.r2 * R, C - Math.cos(a) * op.r2 * R);
        ctx.stroke();
      }
      break;
    case 'star': {
      const pts = around(op.n, r, op.rot ?? 0);
      const seen = new Set();
      for (let s = 0; s < op.n; s++) {
        if (seen.has(s)) continue;
        ctx.beginPath();
        let i = s;
        ctx.moveTo(...pts[i]);
        do {
          seen.add(i);
          i = (i + op.step) % op.n;
          ctx.lineTo(...pts[i]);
        } while (i !== s);
        ctx.stroke();
      }
      break;
    }
    case 'squares':
      for (let k = 0; k < op.n; k++) {
        const pts = around(4, r, (k * Math.PI) / 2 / op.n);
        ctx.beginPath();
        pts.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p)));
        ctx.closePath();
        ctx.stroke();
      }
      break;
    case 'dots':
      for (const [x, y] of around(op.n, r, op.rot ?? 0)) {
        ctx.beginPath();
        ctx.arc(x, y, op.rr * R, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    case 'medallions':
      around(op.n, r, op.rot ?? 0).forEach(([x, y], i) => {
        const rr = op.rr * R;
        ctx.save();
        ctx.fillStyle = '#000';
        ctx.shadowBlur = 0;
        ctx.beginPath();
        ctx.arc(x, y, rr, 0, Math.PI * 2);
        ctx.fill(); // the lines under a medallion are hidden
        ctx.restore();
        ctx.lineWidth = 2 * LW;
        ctx.beginPath();
        ctx.arc(x, y, rr, 0, Math.PI * 2);
        ctx.stroke();
        ctx.lineWidth = 1.2 * LW;
        ctx.beginPath();
        ctx.arc(x, y, rr * 0.78, 0, Math.PI * 2);
        ctx.stroke();
        ctx.save();
        ctx.translate(x, y);
        ctx.lineWidth = 1.6 * LW;
        if (op.inner) {
          const tri = Array.from({ length: op.inner }, (_, k) => {
            const a = (k / op.inner) * Math.PI * 2;
            return [Math.sin(a) * rr * 0.6, -Math.cos(a) * rr * 0.6];
          });
          ctx.beginPath();
          tri.forEach((p, k) => (k ? ctx.lineTo(...p) : ctx.moveTo(...p)));
          ctx.closePath();
          ctx.stroke();
        } else drawGlyph(ctx, runeGlyph(op.seed * 100 + i), rr * 0.55);
        ctx.restore();
      });
      break;
    case 'curls':
      for (let i = 0; i < op.n; i++) {
        const a = (i / op.n) * Math.PI * 2;
        const p = (rad, da) => [C + Math.sin(a + da) * rad * R, C - Math.cos(a + da) * rad * R];
        const r1 = op.r1;
        const r2 = op.r2;
        ctx.lineWidth = 2.2 * LW;
        ctx.beginPath();
        ctx.moveTo(...p(r1, 0));
        ctx.bezierCurveTo(...p(r1 + (r2 - r1) * 0.5, 0.35), ...p(r2, 0.1), ...p(r2 * 0.92, -0.25));
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(...p(r2 * 0.88, -0.32), 0.02 * R, 0, Math.PI * 2);
        ctx.stroke(); // the curl's hooked end
      }
      break;
    case 'waves': {
      // a ring that rises and falls n times round
      ctx.beginPath();
      for (let k = 0; k <= 240; k++) {
        const a = (k / 240) * Math.PI * 2;
        const rr = r + Math.sin(a * op.n) * op.amp * R;
        const x = C + Math.sin(a) * rr;
        const y = C - Math.cos(a) * rr;
        k ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.stroke();
      break;
    }
    case 'blades':
      // n wedges between two radii, each op.a radians wide (a radiation sign)
      for (let i = 0; i < op.n; i++) {
        const a = (i / op.n) * Math.PI * 2 - Math.PI / 2 - op.a / 2;
        ctx.beginPath();
        ctx.arc(C, C, op.r2 * R, a, a + op.a);
        ctx.arc(C, C, op.r1 * R, a + op.a, a, true);
        ctx.closePath();
        ctx.stroke();
      }
      break;
    case 'dot':
      ctx.beginPath();
      ctx.arc(C, C, op.rr * R, 0, Math.PI * 2);
      ctx.fill();
      break;
    default:
  }
}

/** The texture for one layer of a spell's circle (drawn once, then shared). */
export function layerTexture(style, i) {
  if (typeof document === 'undefined') {
    blank ??= new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    return blank;
  }
  const key = `${style}:${i}`;
  if (!textures.has(key)) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SIZE;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, SIZE, SIZE);
    ctx.strokeStyle = '#fff';
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.shadowColor = 'rgba(255,255,255,0.75)';
    ctx.shadowBlur = 12; // a soft glow round every line, drawn into the texture
    for (const op of circleDesign(style).layers[i].ops) {
      ctx.fillStyle = '#fff';
      paint(ctx, op);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.anisotropy = 4;
    textures.set(key, tex);
  }
  return textures.get(key);
}

/** Draw every circle now (at load), so the first cast doesn't stall. Returns the textures. */
export function prewarmCircles() {
  const out = [];
  for (const s of Object.keys(DESIGNS)) for (let i = 0; i < 4; i++) out.push(layerTexture(s, i));
  return out;
}

// ---------------------------------------------------------------- circles

const QUAD = new THREE.PlaneGeometry(2, 2); // scale = radius
const Z = new THREE.Vector3(0, 0, 1);
const UP = new THREE.Vector3(0, 1, 0);

/** One circle: four layers stacked, each turning; `set` chooses how many show and how lit it is. */
export class RuneCircle {
  constructor(style, { glow = 2.2 } = {}) {
    this.style = style;
    this.glow = glow;
    const d = circleDesign(style);
    this.group = new THREE.Group();
    this.speed = 1;
    this.fade = 1;
    this.layers = d.layers.map((L, i) => {
      const m = new THREE.Mesh(QUAD, makeRuneMaterial(layerTexture(style, i), d.color, { glow }));
      m.userData.spin = L.spin;
      m.position.z = i * 0.003;
      m.rotation.z = Math.random() * Math.PI * 2;
      m.renderOrder = 6;
      this.group.add(m);
      return m;
    });
  }

  /**
   * @param o.stage  how many layers show (1..4)
   * @param o.fill   how far round the rune rim is lit (0..1)
   * @param o.fade   overall opacity (0..1)
   * @param o.flash  extra brightness for a moment (0..)
   */
  set({ stage, fill, fade, flash } = {}) {
    this.layers.forEach((m, i) => {
      const u = m.material.uniforms;
      if (stage !== undefined) m.visible = i < stage;
      if (fill !== undefined && i === 0) u.uFill.value = fill;
      if (fade !== undefined) u.uFade.value = fade;
      if (flash !== undefined) u.uFlash.value = flash;
    });
    if (fade !== undefined) this.fade = fade;
  }

  update(dt) {
    for (const m of this.layers) m.rotation.z += m.userData.spin * this.speed * dt;
  }

  dispose() {
    for (const m of this.layers) releaseShader(m.material);
  }
}

/** Circles that open somewhere in the world, glow a while and fade (ground circles, release flashes). */
export class RuneCircles {
  constructor(scene) {
    this.scene = scene;
    this.list = [];
  }

  /**
   * @param o.pos     centre
   * @param o.normal  which way it faces (default: up, lying on the ground)
   * @param o.radius  size; o.life seconds; o.delay seconds before it appears
   * @param o.grow    how much bigger it gets over its life (0 = none); o.vel drift (units/s)
   * @param o.stage   layers shown; o.flash brightness at the start; o.speed spin multiplier
   * @param o.glow    line brightness (lower for a circle the caster stands in, which fills the view)
   */
  spawn(style, { pos, normal = UP, radius = 1, life = 1.2, delay = 0, grow = 0, vel = null, stage = 4, flash = 0.6, speed = 1, open = 0.3, glow } = {}) {
    const c = new RuneCircle(style, glow === undefined ? {} : { glow });
    const n = normal.clone().normalize();
    c.group.quaternion.setFromUnitVectors(Z, n);
    c.group.position.copy(pos).addScaledVector(n, n.y > 0.9 ? 0.06 : 0); // just above the ground
    c.group.scale.setScalar(radius * 0.6);
    c.group.visible = delay <= 0;
    c.set({ stage, fill: 1, fade: 0, flash });
    c.speed = speed;
    Object.assign(c, { t: -delay, life, radius, grow, open, flash0: flash, vel: vel?.clone() ?? null });
    this.scene.add(c.group);
    this.list.push(c);
    return c;
  }

  update(dt) {
    this.list = this.list.filter((c) => {
      c.t += dt;
      if (c.t < 0) {
        c.group.visible = false;
        return true;
      }
      c.group.visible = true;
      const k = c.t / c.life;
      const opened = Math.min(1, c.t / c.open);
      const e = 1 - Math.pow(1 - opened, 3);
      c.group.scale.setScalar(c.radius * (0.6 + 0.4 * e) * (1 + c.grow * k));
      if (c.vel) c.group.position.addScaledVector(c.vel, dt);
      const fade = Math.min(1, c.t / 0.08) * (k < 0.55 ? 1 : Math.max(0, 1 - (k - 0.55) / 0.45));
      c.set({ fade, flash: c.flash0 * Math.max(0, 1 - c.t / 0.3) });
      c.update(dt);
      if (k < 1) return true;
      this.scene.remove(c.group);
      c.dispose();
      return false;
    });
  }

  clear() {
    for (const c of this.list) {
      this.scene.remove(c.group);
      c.dispose();
    }
    this.list = [];
  }
}
