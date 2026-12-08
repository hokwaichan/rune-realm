// Piece templates for everything in Millbrook besides the tavern: shops and houses of each trade,
// the town hall, watchtowers, the bridge, the raider fortress, chapel ruins, the well, market
// stalls, carts, lamp posts and fences. All in building-local meters, front (+z) facing out.
import { STRENGTH } from './support.js';
import { addStrip } from './buildings.js';

function kit() {
  const pieces = [];
  let id = 1;
  const add = (kind, min, max, extra = {}) => {
    const p = { id: id++, kind, min, max, strength: STRENGTH[kind], ...extra };
    pieces.push(p);
    return p;
  };
  return { pieces, add };
}

/** Split [a, b] into pieces about `step` long. */
export function split(a, b, step) {
  const n = Math.max(1, Math.round((b - a) / step));
  const out = [];
  for (let i = 0; i < n; i++) out.push([a + ((b - a) * i) / n, a + ((b - a) * (i + 1)) / n]);
  return out;
}

/** Split [a, b] into pieces about `step` long, leaving out the gaps [[g0, g1], ...]. */
export function splitAround(a, b, step, gaps) {
  const out = [];
  let cur = a;
  for (const [g0, g1] of [...gaps].sort((p, q) => p[0] - q[0])) {
    if (g0 > cur + 0.05) out.push(...split(cur, g0, step));
    cur = Math.max(cur, g1);
  }
  if (b > cur + 0.05) out.push(...split(cur, b, step));
  return out;
}

/** Seeded random, so templates are the same each time. */
function rng(seed) {
  let s = seed * 9301 + 49297;
  return () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
}

// ---------------------------------------------------------------- furniture

const ITEM = {
  table: (w = 1.2, d = 0.7) => ({ shape: 'table', size: [w, 0.75, d] }),
  bench: (w = 1.0) => ({ shape: 'bench', size: [w, 0.45, 0.3] }),
  barrel: () => ({ shape: 'barrel', size: [0.54, 0.8, 0.54] }),
  crate: () => ({ shape: 'crate', size: [0.6, 0.6, 0.6] }),
  sack: (color) => ({ shape: 'sack', size: [0.5, 0.55, 0.4], color }),
  shelf: (goods, w = 1.1) => ({ shape: 'shelf', size: [w, 1.7, 0.4], goods, back: true }),
  anvil: () => ({ shape: 'anvil', size: [0.75, 0.75, 0.35] }),
  stand: () => ({ shape: 'stand', size: [0.5, 1.6, 0.35] }),
  banner: (color) => ({ shape: 'banner', size: [0.8, 2.0, 0.3], color }),
  oven: () => ({ shape: 'oven', size: [1.3, 1.1, 1.0], kind: 'stone', back: true }),
  forge: () => ({ shape: 'forge', size: [1.2, 0.9, 1.0], kind: 'stone', back: true, glow: true }),
};

const TRADES = {
  house: [ITEM.table(), ITEM.bench(), ITEM.bench(), ITEM.barrel(), ITEM.crate()],
  bakery: [ITEM.oven(), ITEM.shelf('bread'), ITEM.shelf('bread', 0.9), ITEM.table(1.0), ITEM.sack(), ITEM.sack(), ITEM.sack()],
  smithy: [ITEM.forge(), ITEM.shelf('tools'), ITEM.anvil(), ITEM.barrel(), ITEM.crate()],
  apothecary: [ITEM.shelf('potions'), ITEM.shelf('potions'), ITEM.shelf('potions', 0.9), ITEM.table(1.0), ITEM.barrel(), ITEM.crate()],
  armorer: [ITEM.shelf('weapons'), ITEM.shelf('weapons'), ITEM.stand(), ITEM.stand(), ITEM.crate(), ITEM.crate()],
  tailor: [ITEM.shelf('cloth'), ITEM.table(1.3), ITEM.sack(0x8a2a2a), ITEM.sack(0x2a4a8a), ITEM.sack(0x3a7a3a), ITEM.sack(0xc8b070)],
  townhall: [ITEM.banner(0x8a2a2a), ITEM.banner(0x2a4a8a), ITEM.banner(0x8a2a2a), ITEM.table(2.8, 0.9),
    ITEM.bench(1.2), ITEM.bench(1.2), ITEM.bench(1.2), ITEM.bench(1.2), ITEM.crate(), ITEM.barrel(), ITEM.barrel()],
};

/**
 * Lay furniture out in rows from the back wall forward, leaving the doorway and any blocked
 * rectangles clear. Items that don't fit are left out.
 */
export function packFurniture(add, items, [x0, x1], [z0, z1], blocked = []) {
  const gap = 0.14;
  const clash = (a, b) => a[0] < b[1] && a[1] > b[0] && a[2] < b[3] && a[3] > b[2];
  const placed = [];
  // big items against the back wall first, the rest after
  const order = [...items.filter((i) => i.back), ...items.filter((i) => !i.back)];
  let rowZ = z0;
  let rowDepth = 0;
  let x = x0;
  for (const it of order) {
    const [sx, sy, sz] = it.size;
    let ok = false;
    for (let guard = 0; guard < 40 && !ok; guard++) {
      if (x + sx > x1) {
        rowZ += rowDepth + gap * 2;
        rowDepth = 0;
        x = x0;
      }
      if (rowZ + sz > z1) break;
      const rect = [x, x + sx, rowZ, rowZ + sz];
      const hit = blocked.find((b) => clash(rect, b));
      if (hit) {
        x = hit[1] + gap;
        continue;
      }
      ok = true;
      const extra = { shape: it.shape };
      if (it.goods) extra.goods = it.goods;
      if (it.color) extra.color = it.color;
      if (it.glow) extra.glow = true;
      add(it.kind || 'furniture', [x, 0, rowZ], [x + sx, sy, rowZ + sz], extra);
      placed.push(rect);
      x += sx + gap;
      rowDepth = Math.max(rowDepth, sz);
    }
  }
  return placed;
}

// ---------------------------------------------------------------- houses

/**
 * A village building like the tavern, varied by trade.
 * @param o.w, o.d      footprint (x by z)
 * @param o.upper       'timber' (half-timbered upper floor), 'stone', or null (single storey)
 * @param o.roof        'tile' | 'slate'
 * @param o.open        open timber front (the smithy's forge)
 * @param o.awning      cloth color for a shop awning over the door, or null
 * @param o.trade       furniture set
 */
export function house(o = {}) {
  const { w = 5, d = 3.5, upper = 'timber', roof = 'tile', chimney = true, open = false, awning = null, trade = 'house' } = o;
  const G = o.G ?? 2.4;
  const { pieces, add } = kit();
  const W = w / 2;
  const D = d / 2;
  const T = 0.4;
  const doorX = o.doorX ?? 0;
  const courses = [[0, G / 2], [G / 2, G]];

  // --- ground storey
  if (open) {
    const post = 0.3;
    for (const x of [-W, -W * 0.35 - post / 2, W * 0.35 - post / 2, W - post]) add('timber', [x, 0, D - T], [x + post, G - 0.3, D]);
    for (const [x0, x1] of split(-W, W, 2.6)) add('timber', [x0, G - 0.3, D - T], [x1, G, D]);
  } else {
    for (const [y0, y1] of courses) {
      for (const [x0, x1] of splitAround(-W, W, 1.15, [[doorX - 0.5, doorX + 0.5]])) add('stone', [x0, y0, D - T], [x1, y1, D]);
    }
    add('timber', [doorX - 0.5, G - 0.3, D - T], [doorX + 0.5, G, D]);
    add('door', [doorX - 0.45, 0, D - 0.25], [doorX + 0.45, G - 0.3, D - 0.17]);
  }
  for (const [y0, y1] of courses) {
    for (const [x0, x1] of split(-W, W, 1.25)) add('stone', [x0, y0, -D], [x1, y1, -D + T]);
    for (const s of [-1, 1]) {
      const xa = s < 0 ? -W : W - T;
      for (const [z0, z1] of split(-D + T, D - T, 1.6)) add('stone', [xa, y0, z0], [xa + T, y1, z1]);
    }
  }
  if (awning) {
    const ax = Math.min(W - 0.2, 1.6);
    addStrip(add, [D, G - 0.02], [D + 1.0, G - 0.55], doorX - ax, doorX + ax, 0.06, 'cloth', { color: awning });
  }

  // --- upper storey
  let TOP = G;
  const F0 = G;
  const F1 = G + 0.15;
  if (upper) {
    const P1 = F1 + 2.2;
    const bays = split(-W, W, 2.5);
    for (const [x0, x1] of bays) add('timber', [x0, F0, -D], [x1, F1, D]);
    if (upper === 'timber') {
      TOP = P1 + 0.15;
      const post = 0.2;
      const xs = [-W, ...bays.slice(1).map(([a]) => a - post / 2), W - post];
      for (const z of [D - post, -D]) for (const x of xs) add('timber', [x, F1, z], [x + post, P1, z + post]);
      const pz = 0.12;
      for (let i = 0; i < xs.length - 1; i++) {
        const x0 = xs[i] + post;
        const x1 = xs[i + 1];
        add('plaster', [x0, F1, D - 0.15], [x1, F1 + 0.85, D - 0.15 + pz]);
        add('plaster', [x0, F1 + 1.55, D - 0.15], [x1, P1, D - 0.15 + pz]);
        add('plaster', [x0, F1, -D + 0.15 - pz], [x1, P1, -D + 0.15]);
      }
      for (const s of [-1, 1]) {
        const x0 = s < 0 ? -W + 0.03 : W - 0.03 - pz;
        if (d > 4) {
          add('timber', [s < 0 ? -W : W - post, F1, -0.1], [s < 0 ? -W + post : W, P1, 0.1]);
          add('plaster', [x0, F1, -D + post], [x0 + pz, P1, -0.1]);
          add('plaster', [x0, F1, 0.1], [x0 + pz, P1, D - post]);
        } else {
          add('plaster', [x0, F1, -D + post], [x0 + pz, P1, D - post]);
        }
      }
      for (const [x0, x1] of bays) {
        add('timber', [x0, P1, D - post], [x1, TOP, D]);
        add('timber', [x0, P1, -D], [x1, TOP, -D + post]);
      }
      add('timber', [-W, P1, -D + post], [-W + post, TOP, D - post]);
      add('timber', [W - post, P1, -D + post], [W, TOP, D - post]);
    } else {
      // stone upper storey with a window in each bay of the top course
      TOP = P1;
      const t = 0.35;
      const mid = F1 + 1.1;
      for (const [y0, y1] of [[F1, mid], [mid, P1]]) {
        const gaps = y0 === mid ? bays.map(([a, b]) => [(a + b) / 2 - 0.4, (a + b) / 2 + 0.4]) : [];
        for (const [x0, x1] of splitAround(-W, W, 1.25, gaps)) add('stone', [x0, y0, D - t], [x1, y1, D]);
        for (const [x0, x1] of split(-W, W, 1.25)) add('stone', [x0, y0, -D], [x1, y1, -D + t]);
        for (const s of [-1, 1]) {
          const xa = s < 0 ? -W : W - t;
          for (const [z0, z1] of split(-D + t, D - t, 1.6)) add('stone', [xa, y0, z0], [xa + t, y1, z1]);
        }
      }
    }
  } else {
    // single storey: timber plates on the walls carry the roof
    TOP = G + 0.15;
    for (const [x0, x1] of split(-W, W, 2.6)) {
      add('timber', [x0, G, D - T], [x1, TOP, D]);
      add('timber', [x0, G, -D], [x1, TOP, -D + T]);
    }
  }

  // --- roof
  const rise = D * (d <= 4 ? 1.9 : 1.3);
  const RIDGE = TOP + rise;
  const tan = rise / D;
  const EAVE = D + 0.35;
  const OVER = 0.1;
  const roofKind = roof === 'slate' ? 'slate' : 'tile';
  const roofBays = split(-W - OVER, W + OVER, 2.7);
  for (const s of [1, -1]) {
    for (let k = 0; k < 4; k++) {
      const za = s * (EAVE - (EAVE - 0.05) * (k / 4));
      const zb = s * (EAVE - (EAVE - 0.05) * ((k + 1) / 4));
      const ya = TOP - (Math.abs(za) - D) * tan;
      const yb = TOP - (Math.abs(zb) - D) * tan;
      for (const [x0, x1] of roofBays) addStrip(add, [za, ya], [zb, yb], x0, x1, 0.12, roofKind);
    }
  }
  const gableKind = upper === 'timber' ? 'plaster' : 'stone';
  const half = (y) => D * (1 - (y - TOP) / rise);
  for (const s of [-1, 1]) {
    const x0 = s < 0 ? -W : W - 0.14;
    const yMid = TOP + rise * 0.47;
    for (const [y0, y1] of [[TOP, yMid], [yMid, RIDGE - 0.05]]) {
      const profile = [[-half(y0), y0], [half(y0), y0], [half(y1), y1], [-half(y1), y1]];
      add(gableKind, [x0, y0, -half(y0)], [x0 + 0.14, y1, half(y0)], { shape: 'gable', profile });
    }
  }
  const blocked = [];
  let chimneyTop = null;
  if (chimney) {
    const cx0 = Math.min(W * 0.4, W - 1.0);
    const z0 = -D + 0.45;
    const z1 = -D + 1.05;
    const base = upper ? F1 : 0;
    const top = TOP + 1.05 * tan + 1.3; // 1.3 m above the roof where the stack comes through
    const mid = Math.min(TOP + 1.0, top - 0.8);
    add('chimney', [cx0, base, z0], [cx0 + 0.6, mid, z1]);
    add('chimney', [cx0, mid, z0], [cx0 + 0.6, top, z1], { chimneyTop: true });
    chimneyTop = [cx0 + 0.3, top, (z0 + z1) / 2];
    if (!upper) blocked.push([cx0 - 0.1, cx0 + 0.7, z0 - 0.1, z1 + 0.1]);
  }

  // --- furniture inside the ground floor, clear of the door
  const ix = [-W + T + 0.12, W - T - 0.12];
  const iz = [-D + T + 0.12, D - T - 0.12];
  if (!open) blocked.push([doorX - 0.8, doorX + 0.8, D - T - 1.2, D]);
  packFurniture(add, TRADES[trade] || TRADES.house, ix, iz, blocked);
  pieces.meta = { chimneyTop, height: RIDGE, w, d, trade };
  return pieces;
}

// ---------------------------------------------------------------- watchtower

/** A timber watchtower with a platform at `h` (where archers stand) and a small tiled roof. */
export function watchtower(h = 7) {
  const { pieces, add } = kit();
  const P = 0.3;
  const R = 1.5;
  for (const x of [-R, R - P]) for (const z of [-R, R - P]) add('timber', [x, 0, z], [x + P, h, z + P]);
  // cross beams halfway up
  const yb = h * 0.45;
  add('timber', [-R + P, yb, -R], [R - P, yb + 0.2, -R + P]);
  add('timber', [-R + P, yb, R - P], [R - P, yb + 0.2, R]);
  add('timber', [-R, yb, -R + P], [-R + P, yb + 0.2, R - P]);
  add('timber', [R - P, yb, -R + P], [R, yb + 0.2, R - P]);
  // ladder up the south side
  add('timber', [-0.3, 0, R], [0.3, h, R + 0.1]);
  // platform
  const S = 1.9;
  add('timber', [-S, h, -S], [0, h + 0.2, S], { platform: true });
  add('timber', [0, h, -S], [S, h + 0.2, S], { platform: true });
  const top = h + 0.2;
  // railings, leaving the ladder gap on the south side
  add('timber', [-S, top, -S], [S, top + 1.0, -S + 0.1]);
  add('timber', [-S, top, -S + 0.1], [-S + 0.1, top + 1.0, S]);
  add('timber', [S - 0.1, top, -S + 0.1], [S, top + 1.0, S]);
  add('timber', [-S + 0.1, top, S - 0.1], [-0.5, top + 1.0, S]);
  add('timber', [0.5, top, S - 0.1], [S - 0.1, top + 1.0, S]);
  // roof posts, plates and a small gable roof
  const RP = 0.18;
  for (const x of [-S + 0.1, S - 0.1 - RP]) for (const z of [-S + 0.1, S - 0.1 - RP]) add('timber', [x, top, z], [x + RP, top + 2.4, z + RP]); // stand on the deck, inside the railing corners
  const pt = top + 2.4;
  add('timber', [-S, pt, -S + 0.1], [S, pt + 0.15, -S + 0.1 + RP]);
  add('timber', [-S, pt, S - 0.1 - RP], [S, pt + 0.15, S - 0.1]);
  const TOP = pt + 0.15;
  const D = S - 0.1;
  const rise = 1.3;
  const tan = rise / D;
  for (const s of [1, -1]) {
    for (let k = 0; k < 2; k++) {
      const za = s * ((S + 0.3) - (S + 0.25) * (k / 2));
      const zb = s * ((S + 0.3) - (S + 0.25) * ((k + 1) / 2));
      addStrip(add, [za, TOP - (Math.abs(za) - D) * tan], [zb, TOP - (Math.abs(zb) - D) * tan], -S - 0.2, S + 0.2, 0.1);
    }
  }
  pieces.meta = { platform: [0, top, 0], height: TOP + rise };
  return pieces;
}

// ---------------------------------------------------------------- bridge

/**
 * The stone-and-timber bridge over the river, along z. Origin at the bank height;
 * `bedY` is the river bed below the origin (negative). Piers and abutments stand on the bed.
 */
export function bridge(bedY = -2.6) {
  const { pieces, add } = kit();
  const deck0 = 0.15;
  const deck1 = 0.4;
  const L = 10.5;
  // abutments on the banks and two piers in the river
  for (const s of [-1, 1]) {
    add('stone', [-2.1, bedY, s < 0 ? -L : 8], [2.1, deck0, s < 0 ? -8 : L], { ground: true, strength: 60 });
    for (const [y0, y1] of [[bedY, bedY / 2 + deck0 / 2], [bedY / 2 + deck0 / 2, deck0]]) {
      add('stone', [-2.1, y0, s * 3.6 - 0.6], [2.1, y1, s * 3.6 + 0.6], { ground: y0 === bedY });
    }
  }
  // deck beams side by side across the river
  const segs = split(-L, L, 2.1);
  for (const [z0, z1] of segs) add('timber', [-2, deck0, z0], [2, deck1, z1], { deck: true });
  // railings: posts at each joint, bars between
  for (const s of [-1, 1]) {
    const x0 = s < 0 ? -2 : 1.85;
    for (const [z0, z1] of segs) {
      add('timber', [x0, deck1, z0 + 0.02], [x0 + 0.15, deck1 + 1.0, z0 + 0.17]);
      add('timber', [x0, deck1 + 0.85, z0 + 0.17], [x0 + 0.15, deck1 + 1.0, z1 + 0.02]);
    }
  }
  pieces.meta = { deckY: deck1 };
  return pieces;
}

// ---------------------------------------------------------------- fortress

/** A straight stone wall along x with staggered blocks and merlons; +z faces outward. */
export function wall(len, { h = 6, thick = 1.6, block = 2.2, course = 1.5, strength = 6 } = {}) {
  const { pieces, add } = kit();
  const n = Math.max(1, Math.round(h / course));
  const L = len / 2;
  for (let i = 0; i < n; i++) {
    const y0 = (i * h) / n;
    const y1 = ((i + 1) * h) / n;
    const off = i % 2 ? block / 2 : 0;
    const xs = [-L];
    for (let x = -L + block - off; x < L - 0.4; x += block) xs.push(x);
    xs.push(L);
    for (let k = 0; k < xs.length - 1; k++) add('stone', [xs[k], y0, -thick / 2], [xs[k + 1], y1, thick / 2], { strength });
  }
  // walkway timber on the inner side and merlons on the outer edge
  for (let x = -L + 0.2; x + 0.9 <= L - 0.1; x += 1.8) add('stone', [x, h, thick / 2 - 0.6], [x + 0.9, h + 1.0, thick / 2], { strength });
  pieces.meta = { top: h, len };
  return pieces;
}

/** A square hollow stone tower with a timber floor on top and merlons. */
export function tower(size = 5, h = 9, { strength = 6, roof = false } = {}) {
  const { pieces, add } = kit();
  const S = size / 2;
  const t = 0.9;
  const n = Math.round(h / 1.5);
  for (let i = 0; i < n; i++) {
    const y0 = (i * h) / n;
    const y1 = ((i + 1) * h) / n;
    const step = i % 2 ? size / 2 : size / 2.5;
    for (const [x0, x1] of split(-S, S, step)) {
      add('stone', [x0, y0, S - t], [x1, y1, S], { strength });
      add('stone', [x0, y0, -S], [x1, y1, -S + t], { strength });
    }
    for (const [z0, z1] of split(-S + t, S - t, step)) {
      add('stone', [-S, y0, z0], [-S + t, y1, z1], { strength });
      add('stone', [S - t, y0, z0], [S, y1, z1], { strength });
    }
  }
  add('timber', [-S + t, h - 0.25, -S + t], [S - t, h, S - t], { platform: true });
  if (!roof) {
    for (const [x0, x1] of split(-S, S, 1.25)) {
      add('stone', [x0 + 0.15, h, S - 0.6], [x1 - 0.15, h + 1.0, S], { strength });
      add('stone', [x0 + 0.15, h, -S], [x1 - 0.15, h + 1.0, -S + 0.6], { strength });
    }
  } else {
    // slate gable roof on the walls
    const TOP = h;
    const rise = S * 1.3;
    const tan = rise / S;
    for (const s of [1, -1]) {
      for (let k = 0; k < 3; k++) {
        const za = s * (S + 0.4 - (S + 0.35) * (k / 3));
        const zb = s * (S + 0.4 - (S + 0.35) * ((k + 1) / 3));
        for (const [x0, x1] of split(-S - 0.2, S + 0.2, 3)) {
          addStrip(add, [za, TOP - (Math.abs(za) - S) * tan], [zb, TOP - (Math.abs(zb) - S) * tan], x0, x1, 0.14, 'slate');
        }
      }
    }
    for (const s of [-1, 1]) {
      const x0 = s < 0 ? -S : S - 0.3;
      const half = (y) => S * (1 - (y - TOP) / rise);
      const y1 = TOP + rise - 0.05;
      const profile = [[-half(TOP), TOP], [half(TOP), TOP], [half(y1), y1], [-half(y1), y1]];
      add('stone', [x0, TOP, -S], [x0 + 0.3, y1, S], { shape: 'gable', profile, strength });
    }
  }
  pieces.meta = { platform: [0, h, 0], height: h };
  return pieces;
}

/** The gatehouse: two stone piers and a lintel wall over a 4 m opening. */
export function gatehouse({ strength = 6 } = {}) {
  const { pieces, add } = kit();
  const t = 1.8;
  for (const s of [-1, 1]) {
    const x0 = s < 0 ? -4.5 : 2;
    for (let i = 0; i < 5; i++) add('stone', [x0, i * 1.4, -t / 2], [x0 + 2.5, (i + 1) * 1.4, t / 2], { strength });
  }
  add('stone', [-2, 5.6, -t / 2], [2, 7.0, t / 2], { strength: 12 });
  // portcullis raised under the lintel
  add('timber', [-1.9, 4.6, -0.15], [1.9, 5.6, 0.05]);
  for (let x = -4.5 + 0.2; x + 0.9 <= 4.5; x += 1.8) add('stone', [x, 7.0, t / 2 - 0.6], [x + 0.9, 8.0, t / 2], { strength });
  pieces.meta = { opening: 4 };
  return pieces;
}

// ---------------------------------------------------------------- small structures

/** The old chapel: broken stone walls of uneven height, an open west gable, fallen blocks. */
export function chapelRuins() {
  const { pieces, add } = kit();
  const r = rng(7);
  const W = 3.2;
  const L = 5.5;
  const t = 0.7;
  const course = 1.0;
  const wallAt = (segs, rect) => {
    for (const [a, b] of segs) {
      const n = 1 + Math.floor(r() * 4.5);
      for (let i = 0; i < n; i++) add('stone', rect(a, b, i * course, (i + 1) * course)[0], rect(a, b, i * course, (i + 1) * course)[1]);
    }
  };
  wallAt(split(-L, L, 1.4), (a, b, y0, y1) => [[-W, y0, a], [-W + t, y1, b]]);
  wallAt(split(-L, L, 1.4), (a, b, y0, y1) => [[W - t, y0, a], [W, y1, b]]);
  wallAt(splitAround(-W + t, W - t, 1.2, [[-0.7, 0.7]]), (a, b, y0, y1) => [[a, y0, -L], [b, y1, -L + t]]);
  // tall east end with a window gap
  for (let i = 0; i < 5; i++) {
    const gaps = i >= 2 && i <= 3 ? [[-0.5, 0.5]] : [];
    for (const [a, b] of splitAround(-W + t, W - t, 1.2, gaps)) add('stone', [a, i * course, L - t], [b, (i + 1) * course, L]);
  }
  // fallen blocks inside
  for (let i = 0; i < 5; i++) {
    const x = -1.6 + r() * 3.2;
    const z = -3.5 + r() * 7;
    add('stone', [x, 0, z], [x + 0.8, 0.5, z + 0.6]);
  }
  pieces.meta = {};
  return pieces;
}

/** The village well: a square stone kerb, two posts, a beam and a little roof. */
export function well() {
  const { pieces, add } = kit();
  const S = 0.9;
  const t = 0.3;
  add('stone', [-S, 0, S - t], [S, 0.85, S]);
  add('stone', [-S, 0, -S], [S, 0.85, -S + t]);
  add('stone', [-S, 0, -S + t], [-S + t, 0.85, S - t]);
  add('stone', [S - t, 0, -S + t], [S, 0.85, S - t]);
  add('timber', [-S, 0.85, -0.08], [-S + 0.15, 2.4, 0.08]);
  add('timber', [S - 0.15, 0.85, -0.08], [S, 2.4, 0.08]);
  add('timber', [-S, 2.4, -0.1], [S, 2.55, 0.1]);
  for (const s of [1, -1]) addStrip(add, [s * 1.05, 2.2], [s * 0.02, 2.9], -S - 0.15, S + 0.15, 0.08);
  pieces.meta = {};
  return pieces;
}

/** A market stall: four poles, a counter with produce and a sloped cloth awning. */
export function stall(color = 0xb84a3a, goods = ['apples', 'cabbage', 'pumpkin']) {
  const { pieces, add } = kit();
  const W = 1.2;
  const D = 0.7;
  const p = 0.1;
  add('timber', [-W, 0, D - p], [-W + p, 2.0, D]);
  add('timber', [W - p, 0, D - p], [W, 2.0, D]);
  add('timber', [-W, 0, -D], [-W + p, 2.3, -D + p]);
  add('timber', [W - p, 0, -D], [W, 2.3, -D + p]);
  add('timber', [-W + p, 0.85, D - 0.6], [W - p, 0.95, D]);
  add('timber', [-W + p, 0, D - 0.15], [W - p, 0.85, D - 0.05]);
  goods.forEach((g, i) => {
    const x0 = -W + p + 0.08 + i * ((2 * W - 2 * p - 0.16) / goods.length);
    add('furniture', [x0, 0.95, D - 0.55], [x0 + 0.55, 1.2, D - 0.1], { shape: 'produce', goods: g });
  });
  addStrip(add, [-D - 0.1, 2.32], [D + 0.25, 1.98], -W - 0.1, W + 0.1, 0.05, 'cloth', { color });
  pieces.meta = {};
  return pieces;
}

/** A hand cart with two loose wheels and a barrel and sacks on its bed. */
export function cart() {
  const { pieces, add } = kit();
  add('timber', [-0.7, 0.5, -1.1], [0.7, 0.62, 1.1]);
  for (const s of [-1, 1]) {
    add('timber', [s < 0 ? -0.83 : 0.73, 0, -0.5], [s < 0 ? -0.73 : 0.83, 1.0, 0.5], { shape: 'wheel' });
    add('timber', [s < 0 ? -0.7 : 0.6, 0.62, -1.1], [s < 0 ? -0.6 : 0.7, 0.92, 1.1]);
    add('timber', [s * 0.45 - 0.04, 0.52, 1.1], [s * 0.45 + 0.04, 0.6, 2.0]);
  }
  add('timber', [-0.6, 0.38, -0.05], [0.6, 0.5, 0.05]);
  add('furniture', [-0.5, 0.62, -0.9], [0.04, 1.42, -0.36], { shape: 'barrel' });
  add('furniture', [0.08, 0.62, -0.8], [0.55, 1.12, -0.38], { shape: 'sack' });
  add('furniture', [-0.4, 0.62, 0.2], [0.3, 1.0, 0.8], { shape: 'crate' });
  pieces.meta = {};
  return pieces;
}

/** A lamp post with a glowing lantern on top. */
export function lampPost() {
  const { pieces, add } = kit();
  add('timber', [-0.08, 0, -0.08], [0.08, 2.8, 0.08]);
  add('lamp', [-0.16, 2.8, -0.16], [0.16, 3.2, 0.16], { shape: 'lantern' });
  pieces.meta = { light: [0, 3.0, 0] };
  return pieces;
}

/**
 * A fence along a polyline of world points, following the ground. Built in a frame whose origin
 * is `origin` (world) with no rotation; every post stands on the ground below it.
 */
export function fence(points, heightAt, origin) {
  const { pieces, add } = kit();
  const p = 0.12;
  const y = (x, z) => heightAt(x, z) - origin.y;
  for (let i = 0; i < points.length - 1; i++) {
    const [ax, az] = points[i];
    const [bx, bz] = points[i + 1];
    const len = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.round(len / 2.5));
    for (let k = 0; k < n; k++) {
      const x0 = ax + ((bx - ax) * k) / n - origin.x;
      const z0 = az + ((bz - az) * k) / n - origin.z;
      const x1 = ax + ((bx - ax) * (k + 1)) / n - origin.x;
      const z1 = az + ((bz - az) * (k + 1)) / n - origin.z;
      const g0 = y(x0 + origin.x, z0 + origin.z);
      add('timber', [x0 - p / 2, g0 - 0.15, z0 - p / 2], [x0 + p / 2, g0 + 1.1, z0 + p / 2], { ground: true });
      // rails run along x or z between this post and the next (fences here are axis-aligned)
      const along = Math.abs(x1 - x0) > Math.abs(z1 - z0) ? 'x' : 'z';
      const g1 = y(x1 + origin.x, z1 + origin.z);
      const gy = Math.min(g0, g1);
      for (const h of [0.45, 0.85]) {
        if (along === 'x') add('timber', [Math.min(x0, x1) + p / 2, gy + h, z0 - 0.03], [Math.max(x0, x1) - p / 2, gy + h + 0.1, z0 + 0.03]);
        else add('timber', [x0 - 0.03, gy + h, Math.min(z0, z1) + p / 2], [x0 + 0.03, gy + h + 0.1, Math.max(z0, z1) - p / 2]);
      }
    }
    if (i === points.length - 2) {
      const x = bx - origin.x;
      const z = bz - origin.z;
      const g = y(bx, bz);
      add('timber', [x - p / 2, g - 0.15, z - p / 2], [x + p / 2, g + 1.1, z + p / 2], { ground: true });
    }
  }
  pieces.meta = {};
  return pieces;
}
