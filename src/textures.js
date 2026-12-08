// Procedural textures painted on canvases at startup (no image files to download),
// plus a triplanar-mapping patch so stone and rock look right on any shape.
import * as THREE from 'three';

// ---------- noise ----------
function hash(x, y, s = 0) {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Tileable value noise: repeats every `period` lattice cells. */
function vnoise(x, y, period, seed) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const p = Math.max(1, Math.round(period));
  const w = (a) => ((a % p) + p) % p;
  const a = hash(w(xi), w(yi), seed);
  const b = hash(w(xi + 1), w(yi), seed);
  const c = hash(w(xi), w(yi + 1), seed);
  const d = hash(w(xi + 1), w(yi + 1), seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

/** Tileable fractal noise in 0..1. (x, y) are in lattice cells of the first octave. */
export function fbm(x, y, period, octaves = 5, seed = 0) {
  let sum = 0;
  let amp = 0.5;
  let f = 1;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * vnoise(x * f, y * f, period * f, seed + o * 17);
    norm += amp;
    amp *= 0.5;
    f *= 2;
  }
  return sum / norm;
}

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const smooth = (a, b, v) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

function canvas(w, h = w) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/** Fill a canvas pixel by pixel. fn(x, y) returns [r, g, b, a?] in 0..255. */
function paint(c, fn) {
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(c.width, c.height);
  const d = img.data;
  for (let y = 0; y < c.height; y++) {
    for (let x = 0; x < c.width; x++) {
      const p = fn(x, y);
      const i = (y * c.width + x) * 4;
      d[i] = p[0];
      d[i + 1] = p[1];
      d[i + 2] = p[2];
      d[i + 3] = p[3] ?? 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return ctx;
}

function toTexture(c, { repeat = 1, srgb = true, aniso = 8 } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = aniso;
  return t;
}

/** Draw something at (x, y) and again across the edges so the texture tiles. */
function wrapped(size, x, y, r, draw) {
  for (const ox of [-size, 0, size]) {
    for (const oy of [-size, 0, size]) {
      const px = x + ox;
      const py = y + oy;
      if (px + r < 0 || py + r < 0 || px - r > size || py - r > size) continue;
      draw(px, py);
    }
  }
}

const cache = {};
const once = (key, fn) => cache[key] || (cache[key] = fn());

// ---------- creatures ----------
/** Short dark-brown fur strands (the shadow bats' bodies). */
export const furTexture = () =>
  once('fur', () => {
    const S = 256;
    const c = canvas(S);
    const ctx = paint(c, (x, y) => {
      const n = fbm(x / 32, y / 32, 8, 4, 41);
      return [58 + n * 30, 42 + n * 22, 34 + n * 16];
    });
    for (let i = 0; i < 6000; i++) {
      const x = Math.random() * S;
      const y = Math.random() * S;
      const len = 3 + Math.random() * 6;
      const a = Math.PI / 2 + (Math.random() - 0.5) * 0.8; // strands run down the body
      const light = Math.random() < 0.35;
      ctx.strokeStyle = light
        ? `rgba(${120 + Math.random() * 40},${92 + Math.random() * 30},${70 + Math.random() * 20},0.45)`
        : `rgba(${18 + Math.random() * 14},${12 + Math.random() * 10},${10 + Math.random() * 8},0.5)`;
      ctx.lineWidth = 0.8 + Math.random() * 0.8;
      wrapped(S, x, y, len, (px, py) => {
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px + Math.cos(a) * len, py + Math.sin(a) * len);
        ctx.stroke();
      });
    }
    return toTexture(c, { repeat: 2 });
  });

/** A bat wing membrane: light skin (the material colour darkens it) crossed by finger bones and veins. */
export const wingTexture = () =>
  once('wing', () => {
    const S = 256;
    const c = canvas(S);
    const ctx = paint(c, (x, y) => {
      const n = fbm(x / 24, y / 24, 10, 4, 43);
      const v = 190 + n * 50;
      return [v, v * 0.86, v * 0.8];
    });
    // finger bones fan out from the shoulder (u = 0, v ≈ 0.65) to the trailing edge
    const sx = 0;
    const sy = S * 0.35;
    for (let k = 0; k < 5; k++) {
      const ex = S * (0.55 + 0.45 * (k / 4));
      const ey = S * (0.05 + 0.9 * (k / 4));
      ctx.strokeStyle = 'rgba(40,28,24,0.85)';
      ctx.lineWidth = 3 - k * 0.3;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.quadraticCurveTo((sx + ex) / 2, (sy + ey) / 2 - 18, ex, ey);
      ctx.stroke();
    }
    // fine veins between the bones
    for (let i = 0; i < 70; i++) {
      let x = Math.random() * S;
      let y = Math.random() * S;
      ctx.strokeStyle = `rgba(70,40,36,${0.25 + Math.random() * 0.25})`;
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.moveTo(x, y);
      for (let s = 0; s < 6; s++) {
        x += (Math.random() - 0.3) * 14;
        y += (Math.random() - 0.5) * 14;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    const t = toTexture(c);
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    return t;
  });

// ---------- ground ----------
export const grassTexture = () =>
  once('grass', () => {
    const S = 512;
    const c = canvas(S);
    const ctx = paint(c, (x, y) => {
      const n = fbm(x / 64, y / 64, 8, 5, 1);
      const m = fbm(x / 16, y / 16, 32, 3, 7);
      const dry = smooth(0.55, 0.75, fbm(x / 128, y / 128, 4, 3, 3));
      const r = 62 + n * 40 + dry * 50 + m * 18;
      const g = 82 + n * 46 + dry * 26 + m * 20;
      const b = 30 + n * 16 + m * 8;
      return [r, g, b];
    });
    // thousands of tiny blades
    for (let i = 0; i < 9000; i++) {
      const x = Math.random() * S;
      const y = Math.random() * S;
      const len = 4 + Math.random() * 9;
      const a = -Math.PI / 2 + (Math.random() - 0.5) * 0.9;
      const light = Math.random() < 0.5;
      ctx.strokeStyle = light
        ? `rgba(${150 + Math.random() * 60},${165 + Math.random() * 40},${70 + Math.random() * 30},0.35)`
        : `rgba(${25 + Math.random() * 20},${45 + Math.random() * 20},12,0.4)`;
      ctx.lineWidth = 1 + Math.random();
      wrapped(S, x, y, len, (px, py) => {
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px + Math.cos(a) * len, py + Math.sin(a) * len);
        ctx.stroke();
      });
    }
    return toTexture(c);
  });

export const dirtTexture = () =>
  once('dirt', () => {
    const S = 512;
    const c = canvas(S);
    const ctx = paint(c, (x, y) => {
      const n = fbm(x / 64, y / 64, 8, 5, 11);
      const m = fbm(x / 8, y / 8, 64, 2, 13);
      const wet = smooth(0.6, 0.8, fbm(x / 128, y / 128, 4, 3, 5));
      const k = 0.75 + n * 0.45 + m * 0.12 - wet * 0.25;
      return [118 * k, 92 * k, 66 * k];
    });
    // pebbles with a lit top and a dark underside
    for (let i = 0; i < 700; i++) {
      const x = Math.random() * S;
      const y = Math.random() * S;
      const r = 1.5 + Math.random() * Math.random() * 6;
      const shade = 90 + Math.random() * 80;
      const rot = Math.random() * 3;
      wrapped(S, x, y, r * 2, (px, py) => {
        ctx.fillStyle = 'rgba(30,22,16,0.45)';
        ctx.beginPath();
        ctx.ellipse(px + r * 0.3, py + r * 0.35, r * 1.1, r * 0.8, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = `rgb(${shade},${shade * 0.88},${shade * 0.74})`;
        ctx.beginPath();
        ctx.ellipse(px, py, r, r * 0.75, rot, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,240,220,0.25)';
        ctx.beginPath();
        ctx.ellipse(px - r * 0.25, py - r * 0.25, r * 0.45, r * 0.3, 0, 0, Math.PI * 2);
        ctx.fill();
      });
    }
    return toTexture(c);
  });

// ---------- stone ----------
export const stoneTexture = () =>
  once('stone', () => {
    const S = 512;
    const rowH = 64;
    const rows = S / rowH;
    // per row: which block each x belongs to, and how far it is from a vertical joint
    const ids = [];
    const edge = [];
    for (let r = 0; r < rows; r++) {
      const starts = [];
      let x = 0;
      while (x < S - 60) {
        starts.push(x);
        x += 70 + Math.random() * 90;
      }
      const shift = Math.random() * S;
      const id = new Int32Array(S);
      const dist = new Float32Array(S);
      for (let px = 0; px < S; px++) {
        const sx = (px + shift) % S;
        let bi = 0;
        for (let k = 0; k < starts.length; k++) if (starts[k] <= sx) bi = k;
        const end = bi + 1 < starts.length ? starts[bi + 1] : S;
        id[px] = r * 100 + bi;
        dist[px] = Math.min(sx - starts[bi], end - sx);
      }
      ids.push(id);
      edge.push(dist);
    }
    const c = canvas(S);
    paint(c, (x, y) => {
      const r = (y / rowH) | 0;
      const yIn = y - r * rowH;
      const dx = edge[r][x];
      const dy = Math.min(yIn, rowH - 1 - yIn);
      const wob = (fbm(x / 8, y / 8, 64, 2, 4) - 0.5) * 3;
      const d = Math.min(dx, dy) + wob;
      const grain = fbm(x / 16, y / 16, 32, 5, 21);
      const fine = hash(x, y, 9);
      if (d < 2.2) {
        const m = 52 + grain * 30;
        return [m, m * 0.95, m * 0.88];
      }
      const id = ids[r][x];
      const tint = 0.82 + hash(id, 3, 1) * 0.3;
      const warm = hash(id, 5, 2) * 0.12;
      const bevel = 0.72 + 0.28 * smooth(2, 9, d);
      const stain = 1 - smooth(0.55, 0.8, fbm(x / 32, y / 32, 16, 3, 31)) * 0.25;
      const k = tint * bevel * stain * (0.78 + grain * 0.42 + fine * 0.06);
      return [150 * k * (1 + warm), 140 * k, 124 * k * (1 - warm * 0.5)];
    });
    return toTexture(c);
  });

export const rockTexture = () =>
  once('rock', () => {
    const S = 512;
    const c = canvas(S);
    paint(c, (x, y) => {
      const wx = fbm(x / 64, y / 64, 8, 3, 41) * 30;
      const n = fbm((x + wx) / 64, (y + wx) / 64, 8, 6, 43);
      const vein = Math.abs(fbm(x / 64, y / 64, 8, 4, 47) - 0.5);
      const crack = 1 - smooth(0.0, 0.035, vein);
      const lichen = smooth(0.62, 0.72, fbm(x / 32, y / 32, 16, 4, 53));
      const k = 0.55 + n * 0.6 - crack * 0.35 + hash(x, y, 77) * 0.08;
      let r = 128 * k;
      let g = 122 * k;
      let b = 114 * k;
      r = r * (1 - lichen) + (150 + n * 40) * lichen;
      g = g * (1 - lichen) + (150 + n * 30) * lichen;
      b = b * (1 - lichen) + 80 * lichen;
      return [r, g, b];
    });
    return toTexture(c);
  });

/** Glowing cracks for the golem: Voronoi edges, bright where cells meet. */
export const magmaTexture = () =>
  once('magma', () => {
    const S = 256;
    const N = 4;
    const pts = [];
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) pts.push([(i + Math.random()) / N, (j + Math.random()) / N]);
    const c = canvas(S);
    paint(c, (x, y) => {
      const u = x / S;
      const v = y / S;
      let f1 = 9;
      let f2 = 9;
      for (const [px, py] of pts) {
        for (const ox of [-1, 0, 1]) {
          for (const oy of [-1, 0, 1]) {
            const d = Math.hypot(u - px - ox, v - py - oy);
            if (d < f1) {
              f2 = f1;
              f1 = d;
            } else if (d < f2) f2 = d;
          }
        }
      }
      const e = 1 - smooth(0.0, 0.028, f2 - f1);
      const core = 1 - smooth(0.0, 0.01, f2 - f1);
      return [255 * e, (70 + 150 * core) * e, (10 + 90 * core) * e];
    });
    return toTexture(c);
  });

export const plankTexture = () =>
  once('planks', () => {
    const S = 256;
    const c = canvas(S);
    const ctx = paint(c, (x, y) => {
      const plank = (x / 42) | 0;
      const tint = 0.8 + hash(plank, 1, 3) * 0.35;
      const grain = fbm(x / 3, y / 40, 85, 4, plank * 7 + 1);
      const seam = Math.min(x % 42, 42 - (x % 42)) < 1.5 ? 0.45 : 1;
      const k = tint * seam * (0.65 + grain * 0.5);
      return [92 * k, 62 * k, 40 * k];
    });
    // iron bands with rivets
    for (const by of [40, 200]) {
      ctx.fillStyle = '#2b2a2e';
      ctx.fillRect(0, by, S, 18);
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(0, by, S, 3);
      for (let x = 12; x < S; x += 42) {
        ctx.fillStyle = '#55545c';
        ctx.beginPath();
        ctx.arc(x, by + 9, 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    return toTexture(c);
  });

export const bannerTexture = () =>
  once('banner', () => {
    const W = 256;
    const H = 512;
    const c = canvas(W, H);
    const ctx = paint(c, (x, y) => {
      const weave = hash(x, y, 2) * 0.08 + fbm(x / 8, y / 8, 32, 2, 6) * 0.15;
      const fold = 0.85 + Math.sin((x / W) * Math.PI * 3) * 0.08;
      const k = (0.75 + weave) * fold;
      // swallow-tail cut at the bottom
      const tail = y > H - 90 && Math.abs(x - W / 2) < (y - (H - 90)) * 1.3;
      return [96 * k, 26 * k, 92 * k, tail ? 0 : 255];
    });
    ctx.strokeStyle = '#d9a54a';
    ctx.lineWidth = 8;
    ctx.strokeRect(14, 14, W - 28, H - 120);
    ctx.lineWidth = 6;
    const cx = W / 2;
    const cy = 200;
    ctx.beginPath();
    ctx.arc(cx, cy, 70, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = -Math.PI / 2 + (i * Math.PI * 2) / 6;
      const a2 = a + (Math.PI * 2 * 2) / 6;
      ctx.moveTo(cx + Math.cos(a) * 70, cy + Math.sin(a) * 70);
      ctx.lineTo(cx + Math.cos(a2) * 70, cy + Math.sin(a2) * 70);
    }
    ctx.stroke();
    ctx.fillStyle = '#f0c46a';
    ctx.beginPath();
    ctx.arc(cx, cy, 14, 0, Math.PI * 2);
    ctx.fill();
    const t = toTexture(c);
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    return t;
  });

// ---------- magic ----------
/** A random rune made of a few straight strokes inside a box. */
function rune(ctx, x, y, s) {
  const pts = [[0, -1], [0, 1], [-0.6, -0.5], [0.6, -0.5], [-0.6, 0.5], [0.6, 0.5], [0, 0]];
  ctx.beginPath();
  ctx.moveTo(x, y - s);
  ctx.lineTo(x, y + s);
  const n = 2 + ((Math.random() * 2) | 0);
  for (let i = 0; i < n; i++) {
    const a = pts[(Math.random() * pts.length) | 0];
    const b = pts[(Math.random() * pts.length) | 0];
    ctx.moveTo(x + a[0] * s, y + a[1] * s);
    ctx.lineTo(x + b[0] * s, y + b[1] * s);
  }
  ctx.stroke();
}

/** White magic circle on a transparent background (tinted where it is used). */
export function drawMagicCircle(ctx, S) {
  const c = S / 2;
  ctx.save();
  ctx.translate(c, c);
  ctx.strokeStyle = '#fff';
  ctx.fillStyle = '#fff';
  ctx.shadowColor = '#fff';
  ctx.shadowBlur = S * 0.015;
  ctx.lineCap = 'round';
  const R = S * 0.47;
  const ring = (r, w) => {
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.stroke();
  };
  ring(R, S * 0.012);
  ring(R * 0.94, S * 0.005);
  // band of runes
  const n = 28;
  ctx.lineWidth = S * 0.007;
  for (let i = 0; i < n; i++) {
    ctx.save();
    ctx.rotate((i / n) * Math.PI * 2);
    rune(ctx, 0, -R * 0.855, S * 0.024);
    ctx.restore();
  }
  ring(R * 0.77, S * 0.008);
  // hexagram
  ctx.lineWidth = S * 0.008;
  for (const off of [0, Math.PI / 3]) {
    ctx.beginPath();
    for (let i = 0; i <= 3; i++) {
      const a = off - Math.PI / 2 + (i * Math.PI * 2) / 3;
      const px = Math.cos(a) * R * 0.77;
      const py = Math.sin(a) * R * 0.77;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
  }
  ring(R * 0.44, S * 0.007);
  for (let i = 0; i < 6; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 3;
    ctx.beginPath();
    ctx.arc(Math.cos(a) * R * 0.77, Math.sin(a) * R * 0.77, S * 0.03, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.lineWidth = S * 0.005;
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    const r0 = R * (i % 4 === 0 ? 0.3 : 0.36);
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
    ctx.lineTo(Math.cos(a) * R * 0.42, Math.sin(a) * R * 0.42);
    ctx.stroke();
  }
  ring(R * 0.2, S * 0.008);
  ctx.beginPath();
  ctx.arc(0, 0, S * 0.025, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export const magicCircleCanvas = () =>
  once('circleCanvas', () => {
    const c = canvas(512);
    drawMagicCircle(c.getContext('2d'), 512);
    return c;
  });

export const magicCircleTexture = () =>
  once('circle', () => {
    const t = new THREE.CanvasTexture(magicCircleCanvas());
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  });

/** Radial ground cracks (white on transparent). */
export const crackTexture = () =>
  once('crack', () => {
    const S = 512;
    const c = canvas(S);
    const ctx = c.getContext('2d');
    ctx.strokeStyle = '#fff';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const branch = (x, y, a, len, w, depth) => {
      let px = x;
      let py = y;
      const steps = 6;
      for (let i = 0; i < steps; i++) {
        a += (Math.random() - 0.5) * 0.8;
        const nx = px + Math.cos(a) * (len / steps);
        const ny = py + Math.sin(a) * (len / steps);
        ctx.lineWidth = w;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(nx, ny);
        ctx.stroke();
        px = nx;
        py = ny;
        if (depth > 0 && Math.random() < 0.3) {
          branch(px, py, a + (Math.random() < 0.5 ? -1 : 1) * (0.5 + Math.random() * 0.5), len * 0.45, w * 0.6, depth - 1);
        }
        w *= 0.85;
      }
    };
    for (let i = 0; i < 11; i++) {
      const a = (i / 11) * Math.PI * 2 + Math.random() * 0.4;
      branch(S / 2 + Math.cos(a) * 30, S / 2 + Math.sin(a) * 30, a, 170 + Math.random() * 60, 9, 2);
    }
    ctx.lineWidth = 7;
    ctx.beginPath();
    for (let i = 0; i <= 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const r = 32 + Math.random() * 10;
      ctx.lineTo(S / 2 + Math.cos(a) * r, S / 2 + Math.sin(a) * r);
    }
    ctx.stroke();
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  });

/** Burnt ground: dark in the middle, ragged soft edge. */
export const scorchTexture = () =>
  once('scorch', () => {
    const S = 256;
    const c = canvas(S);
    paint(c, (x, y) => {
      const dx = x / S - 0.5;
      const dy = y / S - 0.5;
      const ang = Math.atan2(dy, dx);
      const r = Math.hypot(dx, dy) * 2;
      const rag = fbm((ang / (Math.PI * 2) + 0.5) * 16, 0.5, 16, 3, 3);
      const a = 1 - smooth(0.3, 0.95, r + (rag - 0.5) * 0.4);
      const n = fbm(x / 16, y / 16, 16, 4, 8);
      const k = 10 + n * 30;
      return [k * 1.2, k * 0.9, k * 0.7, 255 * clamp01(a * (0.75 + n * 0.35))];
    });
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  });

/** Soft round dot for dust motes. */
export const dotTexture = () =>
  once('dot', () => {
    const c = canvas(64);
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.4, 'rgba(255,255,255,0.35)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
  });

// ---------- triplanar ----------
/**
 * Make a MeshStandardMaterial sample its `map` from three sides by position,
 * so textures never stretch on scaled boxes or sculpted rocks. Also adds a
 * bump from the texture's brightness (or a real normal map) and an optional glowing texture.
 * @param opts.scale        texture repeats per world unit
 * @param opts.bump         bump strength (0 = off); with a normal map, the normal map's strength
 * @param opts.objectSpace  sample in the mesh's own space (for things that move)
 * @param opts.glowMap      texture added as emission
 * @param opts.glowColor    THREE.Color multiplier for the glow
 * @param opts.normalMap    OpenGL-convention normal map, sampled triplanar (replaces the brightness bump)
 * @param opts.roughnessMap roughness map (green channel), sampled triplanar, times `roughness`
 * @param opts.tintRef      if set, vertex colours only tint brightness: colour / tintRef as grey
 *                          (photo textures carry their own colour; per-piece variation stays)
 */
export function triplanar(mat, {
  scale = 0.5, bump = 1, objectSpace = false, glowMap = null, glowColor = null,
  normalMap = null, roughnessMap = null, tintRef = 0,
} = {}) {
  const uniforms = {
    uTriScale: { value: scale },
    uTriBump: { value: bump },
    uTriGlow: { value: glowMap },
    uTriGlowColor: { value: glowColor || new THREE.Color(0, 0, 0) },
    uTriNormal: { value: normalMap },
    uTriRough: { value: roughnessMap },
    uTriTintRef: { value: tintRef },
  };
  const hasN = !!normalMap;
  const hasR = !!roughnessMap;
  const luma = tintRef > 0;
  mat.userData.tri = uniforms;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    const decl = `varying vec3 vTriPos;\nvarying vec3 vTriN;\n${hasN ? 'varying mat3 vTriToView;\n' : ''}`;
    const toWorld = objectSpace
      ? ''
      : `
          #ifdef USE_INSTANCING
            tp = instanceMatrix * tp;
            tn = mat3(instanceMatrix) * tn;
          #endif
          tp = modelMatrix * tp;
          tn = mat3(modelMatrix) * tn;`;
    // sampling space → view space, for the normal map
    const toView = !hasN ? '' : objectSpace
      ? `
          #ifdef USE_INSTANCING
            vTriToView = mat3(modelViewMatrix) * mat3(instanceMatrix);
          #else
            vTriToView = mat3(modelViewMatrix);
          #endif`
      : 'vTriToView = mat3(viewMatrix);';
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${decl}`)
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        {
          vec4 tp = vec4(transformed, 1.0);
          vec3 tn = objectNormal;${toWorld}
          vTriPos = tp.xyz;
          vTriN = normalize(tn);
          ${toView}
        }`,
      );
    let frag = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\n${decl}uniform float uTriScale;\nuniform float uTriBump;\nuniform float uTriTintRef;\n${
          glowMap ? 'uniform sampler2D uTriGlow;\nuniform vec3 uTriGlowColor;\n' : ''
        }${hasN ? 'uniform sampler2D uTriNormal;\n' : ''}${hasR ? 'uniform sampler2D uTriRough;\n' : ''}`,
      )
      .replace(
        '#include <map_fragment>',
        `vec3 triW = pow(abs(vTriN), vec3(4.0));
        triW /= (triW.x + triW.y + triW.z);
        vec3 triP = vTriPos * uTriScale;
        vec4 triC = texture2D(map, triP.zy) * triW.x + texture2D(map, triP.xz) * triW.y + texture2D(map, triP.xy) * triW.z;
        diffuseColor *= triC;
        float triH = dot(triC.rgb, vec3(0.3333));`,
      );
    if (luma) {
      frag = frag.replace(
        '#include <color_fragment>',
        `#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
          diffuseColor.rgb *= vec3(dot(vColor.rgb, vec3(0.3333)) / uTriTintRef);
        #endif`,
      );
    }
    if (hasR) {
      frag = frag.replace(
        '#include <roughnessmap_fragment>',
        `float roughnessFactor = roughness * (texture2D(uTriRough, triP.zy).g * triW.x + texture2D(uTriRough, triP.xz).g * triW.y
          + texture2D(uTriRough, triP.xy).g * triW.z);`,
      );
    }
    frag = frag.replace(
      '#include <normal_fragment_maps>',
      hasN
        ? `#include <normal_fragment_maps>
        {
          // triplanar normal map, whiteout blend (OpenGL convention), in sampling space. No separate
          // sign(vN) flip is needed: abs(tn.z) * vN carries the facing, and the in-plane parts follow the
          // world axes the UVs come from, so relief lights correctly on -X/-Y/-Z faces too (the image itself
          // reads mirrored from that side, which stone and plaster never show).
          vec3 vN = normalize(vTriN);
          vec3 tnX = texture2D(uTriNormal, triP.zy).xyz * 2.0 - 1.0;
          vec3 tnY = texture2D(uTriNormal, triP.xz).xyz * 2.0 - 1.0;
          vec3 tnZ = texture2D(uTriNormal, triP.xy).xyz * 2.0 - 1.0;
          tnX.xy *= uTriBump; tnY.xy *= uTriBump; tnZ.xy *= uTriBump;
          tnX = vec3(tnX.xy + vN.zy, abs(tnX.z) * vN.x);
          tnY = vec3(tnY.xy + vN.xz, abs(tnY.z) * vN.y);
          tnZ = vec3(tnZ.xy + vN.xy, abs(tnZ.z) * vN.z);
          vec3 wn = normalize(tnX.zyx * triW.x + tnY.xzy * triW.y + tnZ.xyz * triW.z);
          normal = normalize(vTriToView * wn) * faceDirection;
        }`
        : `#include <normal_fragment_maps>
        {
          vec3 dpdx = dFdx(-vViewPosition);
          vec3 dpdy = dFdy(-vViewPosition);
          float dhx = dFdx(triH) * uTriBump;
          float dhy = dFdy(triH) * uTriBump;
          vec3 R1 = cross(dpdy, normal);
          vec3 R2 = cross(normal, dpdx);
          float fDet = dot(dpdx, R1) * faceDirection;
          vec3 vGrad = sign(fDet) * (dhx * R1 + dhy * R2);
          normal = normalize(abs(fDet) * normal - vGrad);
        }`,
    );
    if (glowMap) {
      frag = frag.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        totalEmissiveRadiance += (texture2D(uTriGlow, triP.zy) * triW.x + texture2D(uTriGlow, triP.xz) * triW.y
          + texture2D(uTriGlow, triP.xy) * triW.z).rgb * uTriGlowColor;`,
      );
    }
    shader.fragmentShader = frag;
  };
  mat.customProgramCacheKey = () => `tri-${objectSpace ? 1 : 0}-${glowMap ? 1 : 0}-n${hasN ? 1 : 0}-r${hasR ? 1 : 0}-l${luma ? 1 : 0}`;
  mat.needsUpdate = true;
  return mat;
}
