// Buildings made of physical pieces. Intact, a building is one merged mesh plus fixed colliders;
// when hit, pieces turn into dynamic Rapier bodies and whatever loses its support falls.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { STRENGTH, buildSupportGraph, findUnsupported } from './support.js';
import { radialImpulse } from './spells.js';
import { inCone } from './rules.js';

export const PALETTE = {
  roof: 0xb5512f,
  plaster: 0xcfbf98, // lime plaster: cream, but not so bright that sunlit walls bloom
  timber: 0x5b3a24,
  stone: 0x8e8b85,
  slate: 0x4a4d55,
  cloth: 0xb84a3a,
};
export const DENSITY = {
  stone: 2200, timber: 600, plaster: 1100, tile: 1600, slate: 2000, chimney: 2000, door: 650, furniture: 550, cloth: 300, lamp: 400,
};
const SIZE_FACTOR_MAX = 1.8; // the biggest blocks are at most this much stronger than their kind
export const SMALL_VOLUME = 0.05; // m³: smaller debris fades after a while
const SHIELD = 0.45; // share of the blast that reaches a piece behind another standing piece

// collision groups: roof tiles and the chimney pass through each other (the chimney pokes through the roof)
const G_DEFAULT = 0x0001;
const G_TILE = 0x0002;
const G_CHIMNEY = 0x0004;
const groups = (member, filter) => (member << 16) | filter;
const GROUPS = {
  tile: groups(G_TILE, 0xffff & ~G_CHIMNEY),
  slate: groups(G_TILE, 0xffff & ~G_CHIMNEY),
  chimney: groups(G_CHIMNEY, 0xffff & ~G_TILE),
  other: groups(G_DEFAULT, 0xffff),
};

// ---------------------------------------------------------------- template

/**
 * The half-timbered tavern from the concept sheet, in building-local meters.
 * Origin at ground level in the middle of the footprint; the front (door) faces +z.
 * Footprint 5.0 × 3.5; stone ground floor to 2.4 m; timber/plaster upper floor to 4.9 m; ridge at 8.4 m.
 */
export function tavernTemplate() {
  const pieces = [];
  let id = 1;
  const add = (kind, min, max, extra = {}) => {
    const p = { id: id++, kind, min, max, strength: STRENGTH[kind], ...extra };
    pieces.push(p);
    return p;
  };
  const W = 2.5; // half width (x)
  const D = 1.75; // half depth (z)
  const T = 0.4; // stone wall thickness

  // --- stone ground floor: two 1.2 m courses
  for (const [y0, y1] of [[0, 1.2], [1.2, 2.4]]) {
    // front wall with the door gap at x ∈ [-0.5, 0.5]
    for (const [x0, x1] of [[-W, -1.5], [-1.5, -0.5], [0.5, 1.5], [1.5, W]]) add('stone', [x0, y0, D - T], [x1, y1, D]);
    // back wall
    for (const [x0, x1] of [[-W, -1.25], [-1.25, 0], [0, 1.25], [1.25, W]]) add('stone', [x0, y0, -D], [x1, y1, -D + T]);
    // side walls between front and back
    for (const s of [-1, 1]) {
      const xa = s < 0 ? -W : W - T;
      add('stone', [xa, y0, -D + T], [xa + T, y1, 0]);
      add('stone', [xa, y0, 0], [xa + T, y1, D - T]);
    }
  }
  // door gap above the 2.1 m door: a timber lintel
  add('timber', [-0.5, 2.1, D - T], [0.5, 2.4, D]);
  add('door', [-0.45, 0, D - 0.25], [0.45, 2.1, D - 0.17]);

  // --- upper floor: floor in two halves, posts, plaster panels with windows, top plates
  const F0 = 2.4;
  const F1 = 2.55; // floor top
  const P1 = 4.75; // top of posts and panels
  const TOP = 4.9; // top of the plates
  add('timber', [-W, F0, -D], [0, F1, D]);
  add('timber', [0, F0, -D], [W, F1, D]);
  const post = 0.2;
  for (const z of [D - post, -D]) {
    for (const x of [-W, -post / 2, W - post]) add('timber', [x, F1, z], [x + post, P1, z + post]);
  }
  const pz = 0.12;
  for (const [x0, x1] of [[-W + post, -post / 2], [post / 2, W - post]]) {
    // front: sill panel, window, head panel
    add('plaster', [x0, F1, D - 0.15], [x1, 3.4, D - 0.15 + pz]);
    add('plaster', [x0, 4.1, D - 0.15], [x1, P1, D - 0.15 + pz]);
    // back: solid
    add('plaster', [x0, F1, -D + 0.15 - pz], [x1, P1, -D + 0.15]);
  }
  for (const s of [-1, 1]) {
    const x0 = s < 0 ? -W + 0.03 : W - 0.03 - pz;
    add('plaster', [x0, F1, -D + post], [x0 + pz, P1, D - post]);
  }
  // front and back plates in west/east halves, joined over the middle posts
  for (const [x0, x1] of [[-W, 0], [0, W]]) {
    add('timber', [x0, P1, D - post], [x1, TOP, D]);
    add('timber', [x0, P1, -D], [x1, TOP, -D + post]);
  }
  add('timber', [-W, P1, -D + post], [-W + post, TOP, D - post]);
  add('timber', [W - post, P1, -D + post], [W, TOP, D - post]);

  // --- roof: two slopes of 4 tile strips each, in west/east halves, resting on the front and back plates
  const RIDGE = 8.25; // slope line at the ridge; tiles sit 0.12 m above it
  const tan = (RIDGE - TOP) / D; // through the outer top edge of each wall
  const EAVE = 2.1; // eave overhang to z = ±2.1
  const tile = 0.12;
  const OVER = 0.1; // overhang past the gables along x
  for (const s of [1, -1]) {
    const n = 4;
    for (let k = 0; k < n; k++) {
      const za = s * (EAVE - (EAVE - 0.05) * (k / n));
      const zb = s * (EAVE - (EAVE - 0.05) * ((k + 1) / n));
      const ya = TOP - (Math.abs(za) - D) * tan;
      const yb = TOP - (Math.abs(zb) - D) * tan;
      addStrip(add, [za, ya], [zb, yb], -W - OVER, 0, tile);
      addStrip(add, [za, ya], [zb, yb], 0, W + OVER, tile);
    }
  }
  // gables: plaster triangles closing the roof ends, in two pieces each
  const half = (y) => D * (1 - (y - TOP) / (RIDGE - TOP)); // slope half-width at height y
  for (const s of [-1, 1]) {
    const x0 = s < 0 ? -W : W - 0.14;
    for (const [y0, y1] of [[TOP, 6.5], [6.5, RIDGE - 0.05]]) {
      const profile = [[-half(y0), y0], [half(y0), y0], [half(y1), y1], [-half(y1), y1]];
      add('plaster', [x0, y0, -half(y0)], [x0 + 0.14, y1, half(y0)], { shape: 'gable', profile });
    }
  }
  // chimney stack standing on the upper floor and poking through the back slope
  add('chimney', [0.9, F1, -1.3], [1.5, 5.9, -0.7]);
  add('chimney', [0.9, 5.9, -1.3], [1.5, 9.2, -0.7]);

  // --- furniture on the ground floor (interior x ∈ [-2.1, 2.1], z ∈ [-1.35, 1.35])
  add('furniture', [-1.7, 0, -0.35], [-0.5, 0.75, 0.35], { shape: 'table' });
  add('furniture', [-1.6, 0, -0.78], [-0.6, 0.45, -0.48], { shape: 'bench' });
  add('furniture', [-1.6, 0, 0.48], [-0.6, 0.45, 0.78], { shape: 'bench' });
  add('furniture', [0.45, 0, -0.95], [1.3, 0.75, -0.3], { shape: 'table' });
  add('furniture', [0.5, 0, -1.3], [1.25, 0.45, -1.03], { shape: 'bench' });
  add('furniture', [0.5, 0, -0.2], [1.25, 0.45, 0.08], { shape: 'bench' });
  add('furniture', [1.53, 0, 0.23], [2.07, 0.8, 0.77], { shape: 'barrel' });
  add('furniture', [0.93, 0, 0.68], [1.47, 0.8, 1.22], { shape: 'barrel' });
  return pieces;
}

/** A sloped roof strip from (za, ya) to (zb, yb) on the slope line, `thick` above it. */
export function addStrip(add, [za, ya], [zb, yb], x0, x1, thick, kind = 'tile', extra = {}) {
  const dz = zb - za;
  const dy = yb - ya;
  const len = Math.hypot(dz, dy);
  let nz = dy / len;
  let ny = -dz / len;
  if (ny < 0) {
    nz = -nz;
    ny = -ny;
  }
  const cz = (za + zb) / 2 + (nz * thick) / 2;
  const cy = (ya + yb) / 2 + (ny * thick) / 2;
  const angle = Math.atan2(-dy, dz); // rotation about x taking local +z along the slope
  // bounds for the support graph, stretched 0.08 m along the slope so neighbors overlap like real tiles
  const ext = (len + 0.16) / 2;
  const ys = [];
  const zs = [];
  for (const a of [-ext, ext]) {
    for (const b of [-thick / 2, thick / 2]) {
      zs.push(cz + (dz / len) * a + nz * b);
      ys.push(cy + (dy / len) * a + ny * b);
    }
  }
  return add(kind, [x0, Math.min(...ys), Math.min(...zs)], [x1, Math.max(...ys), Math.max(...zs)], {
    shape: 'strip',
    strip: { center: [(x0 + x1) / 2, cy, cz], size: [x1 - x0, thick, len], angle },
    ...extra,
  });
}

// ---------------------------------------------------------------- geometry

function rng(seed) {
  let s = seed * 9301 + 49297;
  return () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
}

const center = (p) => [(p.min[0] + p.max[0]) / 2, (p.min[1] + p.max[1]) / 2, (p.min[2] + p.max[2]) / 2];
const size = (p) => [p.max[0] - p.min[0], p.max[1] - p.min[1], p.max[2] - p.min[2]];

function boxAt(sx, sy, sz, x, y, z) {
  return new THREE.BoxGeometry(sx, sy, sz).translate(x, y, z);
}

/** A geometry painted one color (for shapes made of differently colored parts). */
function paint(g, hex, k = 1) {
  if (g.index) g = g.toNonIndexed();
  const c = new THREE.Color(hex).multiplyScalar(k);
  const n = g.getAttribute('position').count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  return g;
}
const merged = (parts) => mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)));

const GOODS = {
  potions: [0xd23a3a, 0x3a7ad2, 0x3ad27a, 0xc23ad2, 0xe0c040],
  bread: [0xb07a3a, 0xc28a48, 0x9a6a30],
  tools: [0x6a6e74, 0x55585e, 0x8a6a48],
  weapons: [0xb8bec6, 0x9aa0a8, 0x6a5038],
  cloth: [0x8a2a2a, 0x2a4a8a, 0x3a7a3a, 0xc8b070],
};

/** Shapes for furniture and props, keyed by piece.shape. Each returns building-space geometry. */
const SHAPES = {
  crate(p, [cx, cy, cz], [sx, sy, sz]) {
    const wood = 0x9a7048;
    const parts = [paint(boxAt(sx * 0.94, sy * 0.94, sz * 0.94, cx, cy, cz), wood, 1.2)];
    for (const k of [-1, 1]) {
      parts.push(paint(boxAt(sx, sy * 0.12, sz, cx, cy + k * sy * 0.44, cz), 0x6a4a2c, 1.2));
    }
    return merged(parts);
  },
  sack(p, [cx, cy, cz], [sx, sy, sz]) {
    const g = new THREE.SphereGeometry(0.5, 10, 8).scale(sx, sy, sz).translate(cx, cy, cz);
    return paint(g, p.color ?? 0xcdb48a, 1.1);
  },
  shelf(p, [cx, cy, cz], [sx, sy, sz]) {
    const wood = 0x8a6040;
    const t = 0.05;
    const parts = [
      paint(boxAt(t, sy, sz, cx - sx / 2 + t / 2, cy, cz), wood),
      paint(boxAt(t, sy, sz, cx + sx / 2 - t / 2, cy, cz), wood),
      paint(boxAt(sx, sy, t, cx, cy, cz - sz / 2 + t / 2), wood, 0.8),
    ];
    const colors = GOODS[p.goods] || GOODS.tools;
    const r = rng(p.id * 7 + 3);
    for (let k = 0; k < 4; k++) {
      const y = p.min[1] + 0.08 + (k * (sy - 0.15)) / 3;
      parts.push(paint(boxAt(sx - 2 * t, t, sz, cx, y, cz), wood));
      if (k === 3) break;
      // goods on this board
      for (let x = p.min[0] + t + 0.08; x < p.max[0] - t - 0.08; x += 0.16 + r() * 0.08) {
        const h = 0.12 + r() * 0.14;
        const w = p.goods === 'bread' ? 0.14 : 0.07;
        parts.push(paint(boxAt(w, h, w, x, y + t / 2 + h / 2, cz + (r() - 0.5) * sz * 0.4), colors[(r() * colors.length) | 0], 1.3));
      }
    }
    return merged(parts);
  },
  anvil(p, [cx, cy, cz], [sx, sy, sz]) {
    const iron = 0x3c3f44;
    return merged([
      paint(boxAt(sx * 0.5, sy * 0.45, sz * 0.8, cx, p.min[1] + sy * 0.225, cz), 0x5a4030),
      paint(boxAt(sx * 0.35, sy * 0.25, sz * 0.5, cx, p.min[1] + sy * 0.575, cz), iron),
      paint(boxAt(sx, sy * 0.3, sz, cx, p.max[1] - sy * 0.15, cz), iron, 1.2),
    ]);
  },
  forge(p, [cx, cy, cz], [sx, sy, sz]) {
    return merged([
      paint(boxAt(sx, sy * 0.85, sz, cx, p.min[1] + sy * 0.425, cz), 0x7a6a5e, 1.4),
      paint(boxAt(sx * 0.8, sy * 0.15, sz * 0.8, cx, p.max[1] - sy * 0.075, cz), 0xff6a20, 4),
    ]);
  },
  oven(p, [cx, cy, cz], [sx, sy, sz]) {
    const g = new THREE.SphereGeometry(0.5, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(sx, sy * 1.6, sz);
    return merged([
      paint(boxAt(sx, sy * 0.4, sz, cx, p.min[1] + sy * 0.2, cz), 0x8a5a44, 1.3),
      paint(g.translate(cx, p.min[1] + sy * 0.4, cz), 0xa0523a, 1.3),
      paint(boxAt(sx * 0.4, sy * 0.25, 0.04, cx, p.min[1] + sy * 0.55, p.max[2]), 0xff7a30, 3),
    ]);
  },
  stand(p, [cx, cy, cz], [sx, sy, sz]) {
    return merged([
      paint(boxAt(0.08, sy, 0.08, cx, cy, cz), 0x6a4a30),
      paint(boxAt(sx, sy * 0.35, sz * 0.6, cx, p.max[1] - sy * 0.3, cz), 0x9aa0a8, 1.3),
      paint(boxAt(sx * 0.45, sy * 0.15, sz * 0.5, cx, p.max[1] - sy * 0.06, cz), 0x8a9098, 1.3),
      paint(boxAt(sx * 0.6, 0.05, sz, cx, p.min[1] + 0.025, cz), 0x6a4a30),
    ]);
  },
  banner(p, [cx, cy, cz], [sx, sy, sz]) {
    return merged([
      paint(boxAt(0.08, sy, 0.08, cx, cy, cz), 0x5a4030),
      paint(boxAt(sx * 0.9, sy * 0.55, 0.03, cx, p.max[1] - sy * 0.35, cz + 0.06), p.color ?? 0x8a2a2a, 1.2),
      paint(boxAt(sx * 0.3, 0.05, sz, cx, p.min[1] + 0.025, cz), 0x5a4030),
    ]);
  },
  wheel(p, [cx, cy, cz], [sx, sy, sz]) {
    const r = sy / 2;
    return merged([
      paint(new THREE.TorusGeometry(r * 0.88, r * 0.12, 6, 16).rotateY(Math.PI / 2).translate(cx, cy, cz), 0x5a3e28, 1.2),
      paint(boxAt(sx * 0.8, sy * 0.9, 0.06, cx, cy, cz), 0x6a4a30),
      paint(boxAt(sx * 0.8, 0.06, sz * 0.9, cx, cy, cz), 0x6a4a30),
      paint(new THREE.CylinderGeometry(0.08, 0.08, sx * 1.4, 8).rotateZ(Math.PI / 2).translate(cx, cy, cz), 0x3a3a3a),
    ]);
  },
  produce(p, [cx, cy, cz], [sx, sy, sz]) {
    const r = rng(p.id * 13 + 1);
    const colors = { apples: [0xc8302a, 0xb82a24, 0xd04a2a], cabbage: [0x6a9a3a, 0x7aa84a], pumpkin: [0xe07a20, 0xd06a18], bread: GOODS.bread }[p.goods] || [0xc8302a];
    const parts = [paint(boxAt(sx, sy * 0.35, sz, cx, p.min[1] + sy * 0.175, cz), 0x8a6a40)];
    for (let i = 0; i < 6; i++) {
      const s = Math.min(sx, sz) * (0.25 + r() * 0.12);
      const g = new THREE.SphereGeometry(s / 2, 7, 5).translate(
        cx + (r() - 0.5) * (sx - s), p.min[1] + sy * 0.35 + s / 2, cz + (r() - 0.5) * (sz - s),
      );
      parts.push(paint(g, colors[(r() * colors.length) | 0], 1.3));
    }
    return merged(parts);
  },
  lantern(p, [cx, cy, cz], [sx, sy, sz]) {
    return merged([
      paint(boxAt(sx * 0.7, sy * 0.7, sz * 0.7, cx, cy, cz), 0xffd080, 1.6),
      paint(boxAt(sx, sy * 0.15, sz, cx, p.max[1] - sy * 0.075, cz), 0x2a2a2a),
      paint(boxAt(sx, sy * 0.1, sz, cx, p.min[1] + sy * 0.05, cz), 0x2a2a2a),
    ]);
  },
};

/** Geometry of one piece in building-local space (non-indexed, with vertex colors). */
export function pieceGeometry(p) {
  const [cx, cy, cz] = center(p);
  const [sx, sy, sz] = size(p);
  let g;
  if (p.shape === 'strip') {
    const s = p.strip;
    g = new THREE.BoxGeometry(...s.size).rotateX(s.angle).translate(...s.center);
  } else if (p.shape === 'gable') {
    const shape = new THREE.Shape(p.profile.map(([u, v]) => new THREE.Vector2(u, v)));
    g = new THREE.ExtrudeGeometry(shape, { depth: sx, bevelEnabled: false });
    // shape (u, v, w) → building (x = -w, y = v, z = u), then shift to the piece's x range
    g.applyMatrix4(new THREE.Matrix4().set(0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1));
    g.translate(p.max[0], 0, 0);
  } else if (p.shape === 'barrel') {
    const r = sx / 2;
    const pts = [];
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      pts.push(new THREE.Vector2(r * (0.86 + 0.14 * Math.sin(Math.PI * t)), sy * t - sy / 2));
    }
    g = new THREE.LatheGeometry(pts, 14).translate(cx, cy, cz);
    const caps = [
      new THREE.CircleGeometry(r * 0.86, 14).rotateX(-Math.PI / 2).translate(cx, cy + sy / 2, cz),
      new THREE.CircleGeometry(r * 0.86, 14).rotateX(Math.PI / 2).translate(cx, cy - sy / 2, cz),
    ];
    g = mergeGeometries([g.toNonIndexed(), ...caps.map((c) => c.toNonIndexed())]);
  } else if (p.shape === 'table' || p.shape === 'bench') {
    const top = p.shape === 'table' ? 0.06 : 0.07;
    const leg = p.shape === 'table' ? 0.08 : 0.07;
    const parts = [boxAt(sx, top, sz, cx, p.max[1] - top / 2, cz)];
    const lh = sy - top;
    for (const ix of [-1, 1]) {
      for (const iz of p.shape === 'table' ? [-1, 1] : [0]) {
        const lx = cx + ix * (sx / 2 - leg);
        const lz = p.shape === 'table' ? cz + iz * (sz / 2 - leg) : cz;
        parts.push(boxAt(leg, lh, p.shape === 'table' ? leg : sz * 0.8, lx, p.min[1] + lh / 2, lz));
      }
    }
    g = mergeGeometries(parts.map((q) => q.toNonIndexed()));
  } else if (SHAPES[p.shape]) {
    g = SHAPES[p.shape](p, [cx, cy, cz], [sx, sy, sz]);
  } else {
    g = boxAt(sx, sy, sz, cx, cy, cz);
  }
  if (g.index) g = g.toNonIndexed();
  if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count * 2), 2));

  // per-piece color variation so a wall doesn't look like one flat slab
  const r = rng(p.id);
  const vary = 0.86 + r() * 0.22;
  const n = g.getAttribute('position').count;
  if (g.getAttribute('color')) {
    // multi-colored shapes (shelves of goods, anvils...) keep their own colors
    const c = g.getAttribute('color');
    for (let i = 0; i < n; i++) c.setXYZ(i, c.getX(i) * vary, c.getY(i) * vary, c.getZ(i) * vary);
    return g;
  }
  const hex = p.color ?? (p.kind === 'tile' ? PALETTE.roof : p.kind === 'plaster' ? PALETTE.plaster : p.kind === 'slate' ? PALETTE.slate
    : p.kind === 'cloth' ? PALETTE.cloth : 0xffffff);
  const base = new THREE.Color(hex).multiplyScalar(
    (p.kind === 'stone' || p.kind === 'chimney' ? 1.45 : p.kind === 'slate' ? 1.3 : 1) * vary,
  );
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    col[i * 3] = base.r;
    col[i * 3 + 1] = base.g;
    col[i * 3 + 2] = base.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

/** Collider shape for one piece, relative to its body's center (the piece's bounds center). */
const SKIN = 0.015; // colliders are this much smaller per side, so packed pieces aren't wedged by friction
function colliderDesc(RAPIER, p) {
  const [sx, sy, sz] = size(p).map((v) => Math.max(0.02, v - 2 * SKIN));
  if (p.shape === 'strip') {
    const s = p.strip;
    return RAPIER.ColliderDesc.cuboid(s.size[0] / 2 - SKIN, s.size[1] / 2, s.size[2] / 2 - SKIN);
  }
  if (p.shape === 'barrel') return RAPIER.ColliderDesc.cylinder(sy / 2, sx / 2);
  if (p.shape === 'wheel') {
    return RAPIER.ColliderDesc.cylinder(sx / 2, sy / 2).setRotation({ x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 });
  }
  if (p.shape === 'gable') {
    const c = center(p);
    const pts = [];
    for (const x of [p.min[0], p.max[0]]) for (const [u, v] of p.profile) pts.push(x - c[0], v - c[1], u - c[2]);
    return RAPIER.ColliderDesc.convexHull(new Float32Array(pts));
  }
  return RAPIER.ColliderDesc.cuboid(sx / 2, sy / 2, sz / 2);
}

/** World-space body position and rotation of a piece, given the building transform. */
function pieceBodyPose(p, B, rotY) {
  const c = p.shape === 'strip' ? p.strip.center : center(p);
  const pos = new THREE.Vector3(...c).applyMatrix4(B);
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY);
  if (p.shape === 'strip') q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), p.strip.angle));
  return { pos, q };
}

let materials = null;
function getMaterials(tex) {
  if (materials) return materials;
  const std = (o) => new THREE.MeshStandardMaterial({ vertexColors: true, ...o });
  const tri = tex && tex.triplanar;
  const stone = std({ color: 0xffffff, roughness: 0.92 });
  const timber = std({ color: 0x6e4a30, roughness: 0.85 });
  const wood = std({ color: 0xb08560, roughness: 0.8 });
  if (tri) {
    stone.map = tex.stoneTexture();
    tri(stone, { scale: 0.55, bump: 1.2, objectSpace: true });
    timber.map = tex.plankTexture();
    tri(timber, { scale: 0.6, bump: 0.8, objectSpace: true });
    wood.map = tex.plankTexture();
    tri(wood, { scale: 0.9, bump: 0.6, objectSpace: true });
  }
  const slate = std({ color: 0xffffff, roughness: 0.7 });
  if (tri) {
    slate.map = tex.stoneTexture();
    tri(slate, { scale: 1.4, bump: 0.7, objectSpace: true });
  }
  materials = {
    stone,
    timber,
    wood,
    plaster: std({ roughness: 0.95 }),
    tile: std({ roughness: 0.78 }),
    slate,
    cloth: std({ roughness: 0.95, side: THREE.DoubleSide }),
    glow: std({ emissive: 0xffc070, emissiveIntensity: 2.2, roughness: 0.5 }),
  };
  return materials;
}
/** The shared building materials (made on first use). */
export const buildingMaterials = (tex) => getMaterials(tex);
const MATERIAL_OF = {
  stone: 'stone', chimney: 'stone', timber: 'timber', door: 'wood', furniture: 'wood', plaster: 'plaster', tile: 'tile',
  slate: 'slate', cloth: 'cloth', lamp: 'glow',
};
const MATERIAL_ORDER = ['stone', 'timber', 'wood', 'plaster', 'tile', 'slate', 'cloth', 'glow'];

// ---------------------------------------------------------------- building

let nextBuilding = 1;

export class Building {
  /**
   * @param opts.debris    DebrisBudget that every body turned dynamic is registered with
   * @param opts.textures  the textures.js module (omit in tests: plain colors)
   * @param opts.now       () => seconds, for debris timestamps
   * @param opts.shatter   Shatter (shards.js): a hard enough hit breaks stone and plaster into shards
   */
  constructor(physics, scene, template, position, rotationY = 0, opts = {}) {
    this.uid = nextBuilding++;
    this.physics = physics;
    this.scene = scene;
    this.template = template;
    this.position = position.clone();
    this.rotationY = rotationY;
    this.opts = opts;
    this.intact = true;
    this.graph = buildSupportGraph(template);
    this.removed = new Set();
    this.matrix = new THREE.Matrix4().compose(
      position,
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotationY),
      new THREE.Vector3(1, 1, 1),
    );
    this.inverse = this.matrix.clone().invert();
    this.materials = getMaterials(opts.textures);

    const { RAPIER, world } = physics;
    this.parts = new Map(); // piece id → part
    for (const p of template) {
      const { pos, q } = pieceBodyPose(p, this.matrix, rotationY);
      const body = world.createRigidBody(
        RAPIER.RigidBodyDesc.fixed().setTranslation(pos.x, pos.y, pos.z).setRotation(q).setCanSleep(true),
      );
      const desc = colliderDesc(RAPIER, p)
        .setDensity(DENSITY[p.kind])
        .setFriction(0.85)
        .setRestitution(0.05)
        .setCollisionGroups(GROUPS[p.kind] ?? GROUPS.other);
      const collider = world.createCollider(desc, body);
      collider.userData = { building: this, piece: p.id };
      const geom = pieceGeometry(p);
      // geometry lives in building space; K maps it into the body's frame at rest
      const P0 = new THREE.Matrix4().compose(pos, q, new THREE.Vector3(1, 1, 1));
      const K = P0.clone().invert().multiply(this.matrix);
      const [sx, sy, sz] = p.shape === 'strip' ? p.strip.size : size(p);
      this.parts.set(p.id, {
        piece: p,
        rest: pos.clone(),
        body,
        collider,
        geom,
        K,
        mesh: null,
        active: false,
        small: sx * sy * sz < SMALL_VOLUME,
        // big pieces are harder to tear loose than their kind's base strength
        strength: p.strength * Math.min(SIZE_FACTOR_MAX, Math.max(1, Math.cbrt((sx * sy * sz) / 0.25))),
        fade: -1,
      });
    }
    // what each piece rests on (lower neighbors); pieces on the ground never sag
    this.supporters = new Map();
    const cy = (id) => this.parts.get(id).rest.y;
    for (const [id, nbrs] of this.graph) {
      if (id === 'ground' || nbrs.has('ground')) continue;
      const all = [...nbrs];
      const lower = all.filter((n) => cy(n) < cy(id) - 0.05);
      this.supporters.set(id, lower.length ? lower : all);
    }
    // bounding sphere in world space, so blasts can skip buildings that are far away
    const lo = new THREE.Vector3(Infinity, Infinity, Infinity);
    const hi = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
    for (const p of template) {
      lo.min(_v.fromArray(p.min));
      hi.max(_v.fromArray(p.max));
    }
    this.center = lo.clone().add(hi).multiplyScalar(0.5).applyMatrix4(this.matrix);
    this.radius = lo.distanceTo(hi) / 2;
    this.settling = 0;
    this.sagTimer = 0;
    this.staticMesh = null;
    this.rebuildStatic();
  }

  /** A piece no longer holds anything up once it is gone or has moved away from where it stood. */
  displaced(id) {
    const part = this.parts.get(id);
    if (!part.active) return false;
    if (part.gone || part.fade >= 0) return true;
    const t = part.body.translation();
    return part.rest.distanceToSquared(_v.set(t.x, t.y, t.z)) > 0.15 * 0.15;
  }

  /**
   * Pieces that lost the support graph's path to the ground, or half or more of what they rest on,
   * turn dynamic; Rapier then decides whether they really fall or just settle.
   * Returns the pieces activated.
   */
  checkSag() {
    const out = [];
    for (const id of findUnsupported(this.graph, this.removed)) {
      if (this.activate(id)) out.push(this.parts.get(id));
    }
    for (const [id, sup] of this.supporters) {
      const part = this.parts.get(id);
      if (part.active || !sup.length) continue;
      let lost = 0;
      for (const s of sup) if (this.displaced(s)) lost++;
      if (lost / sup.length >= 0.5 && this.activate(id)) out.push(part);
    }
    if (out.length) {
      this.settling = 4;
      this.rebuildStatic();
    }
    return out;
  }

  get debrisPrefix() {
    return `b${this.uid}:`;
  }

  /** One mesh (with a group per material) for every piece that is still fixed in place. */
  rebuildStatic() {
    if (this.staticMesh) {
      this.scene.remove(this.staticMesh);
      this.staticMesh.geometry.dispose();
      this.staticMesh = null;
    }
    const byMat = new Map();
    for (const part of this.parts.values()) {
      if (part.active) continue;
      const m = MATERIAL_OF[part.piece.kind];
      if (!byMat.has(m)) byMat.set(m, []);
      byMat.get(m).push(part.geom);
    }
    const mats = [];
    const geoms = [];
    for (const m of MATERIAL_ORDER) {
      if (!byMat.has(m)) continue;
      geoms.push(mergeGeometries(byMat.get(m)));
      mats.push(this.materials[m]);
    }
    if (!geoms.length) return;
    const mesh = new THREE.Mesh(mergeGeometries(geoms, true), mats);
    mesh.matrixAutoUpdate = false;
    mesh.matrix.copy(this.matrix);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.building = this;
    this.scene.add(mesh);
    this.staticMesh = mesh;
  }

  /**
   * An explosion at a world point. Pieces the blast is stronger than come loose and fly away from it;
   * then everything no longer held up falls, and furniture next to broken walls is thrown out.
   * Returns how many pieces turned dynamic.
   */
  hit(worldPoint, radius, power) {
    const local = worldPoint.clone().applyMatrix4(this.inverse);
    const loosened = [];
    for (const part of this.parts.values()) {
      if (part.gone || part.fade >= 0) continue;
      const d = boxDistance(local, part.piece);
      if (d >= radius) continue;
      let j = radialImpulse(d, radius, power);
      if (!part.active && this.shielded(worldPoint, part)) j *= SHIELD;
      if (part.active) {
        // loose debris gets shoved again
        this.push(part, worldPoint, j * 0.6);
      } else if (j > part.strength) {
        if (this.opts.shatter?.tryBurst(this, part, worldPoint, j)) {
          loosened.push(part);
          continue;
        }
        this.activate(part.piece.id);
        this.push(part, worldPoint, j);
        loosened.push(part);
      }
    }
    if (!loosened.length) return 0;

    // 2. whatever lost its connection to the ground (or most of what it rests on) falls, no push
    const falling = this.checkSag();
    // 3. furniture next to a broken wall is thrown out with half the blast
    const broken = [...this.removed].map((id) => this.parts.get(id).piece).filter((q) => q.kind !== 'furniture');
    const thrown = [];
    for (const part of this.parts.values()) {
      if (part.active || part.piece.kind !== 'furniture') continue;
      if (!broken.some((w) => boxGap(part.piece, w) < 0.6)) continue;
      const d = boxDistance(local, part.piece);
      this.activate(part.piece.id);
      this.push(part, worldPoint, Math.max(1.5, 0.5 * radialImpulse(d, radius * 1.5, power)));
      thrown.push(part);
    }
    this.rebuildStatic();
    this.settling = 4;

    const all = [...loosened, ...falling, ...thrown];
    const centroid = new THREE.Vector3();
    for (const part of all) centroid.add(this.piecePosition(part.piece.id, _v));
    centroid.divideScalar(all.length);
    this.lastHit = { count: all.length, centroid };
    return all.length;
  }

  /**
   * Force push: pieces whose center lies in the cone are shoved along `dir`; standing ones only if
   * the push (falling off with distance) beats their strength. Returns how many came loose.
   */
  pushCone(origin, dir, length, angle, power) {
    let n = 0;
    const p = new THREE.Vector3();
    for (const part of this.parts.values()) {
      if (part.gone || part.fade >= 0) continue;
      this.piecePosition(part.piece.id, p);
      if (!inCone(origin, dir, p, length, angle)) continue;
      const j = power * (1 - 0.6 * (p.distanceTo(origin) / length));
      if (part.active) {
        const v = part.body.linvel();
        part.body.setLinvel({ x: v.x + dir.x * j, y: v.y + dir.y * j + 1, z: v.z + dir.z * j }, true);
      } else if (j > part.strength) {
        if (this.opts.shatter?.tryBurst(this, part, origin, j)) {
          n++;
          continue;
        }
        this.activate(part.piece.id);
        part.body.setLinvel({ x: dir.x * j, y: dir.y * j + 1.5, z: dir.z * j }, true);
        n++;
      }
    }
    if (n) {
      this.checkSag();
      this.rebuildStatic();
      this.settling = 4;
    }
    return n;
  }

  /** True when another standing piece of this building lies between the blast and this piece. */
  shielded(from, part) {
    const { RAPIER, world } = this.physics;
    const t = part.body.translation();
    const dir = _v.set(t.x - from.x, t.y - from.y, t.z - from.z);
    const dist = dir.length();
    if (dist < 0.3) return false;
    dir.divideScalar(dist);
    const hit = world.castRay(new RAPIER.Ray(from, dir), dist - 0.2, true, undefined, undefined, part.collider, undefined, (c) => {
      const u = c.userData;
      return !!u && u.building === this && !this.parts.get(u.piece).active;
    });
    return !!hit;
  }

  /**
   * Velocity change `j` (m/s) away from the blast, plus 30% upward. Set as velocity rather than an
   * impulse: a body switched to dynamic this frame has no mass until the next physics step.
   * The blast never drives pieces down into the ground.
   */
  push(part, from, j) {
    if (j <= 0) return;
    const t = part.body.translation();
    const dir = _v.set(t.x - from.x, t.y - from.y, t.z - from.z);
    dir.y = Math.max(dir.y, 0);
    if (dir.lengthSq() < 1e-6) dir.set(0, 1, 0);
    dir.normalize().multiplyScalar(j);
    dir.y += 0.3 * j;
    const v = part.body.linvel();
    part.body.setLinvel({ x: v.x + dir.x, y: v.y + dir.y, z: v.z + dir.z }, true);
    const w = part.body.angvel();
    const s = 0.4 * j;
    part.body.setAngvel(
      { x: w.x + (Math.random() - 0.5) * s, y: w.y + (Math.random() - 0.5) * s, z: w.z + (Math.random() - 0.5) * s },
      true,
    );
  }

  /** Make one piece dynamic. Returns false if it already was. */
  activate(id) {
    const part = this.parts.get(id);
    if (!part || part.active) return false;
    const { RAPIER } = this.physics;
    part.active = true;
    this.removed.add(id);
    part.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
    part.body.setLinearDamping(0.05);
    part.body.setAngularDamping(0.15);
    const mesh = new THREE.Mesh(part.geom, this.materials[MATERIAL_OF[part.piece.kind]]);
    mesh.matrixAutoUpdate = false;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    part.mesh = mesh;
    this.syncPart(part);
    this.scene.add(mesh);
    this.intact = false;
    this.opts.onActivate?.(part, this);
    if (this.opts.debris) {
      const now = this.opts.now ? this.opts.now() : 0;
      this.opts.debris.add(this.debrisPrefix + id, { small: part.small, time: now });
    }
    return true;
  }

  /** The material a piece is drawn with. */
  materialFor(part) {
    return this.materials[MATERIAL_OF[part.piece.kind]];
  }

  /** A piece that broke into shards (shards.js made them): it leaves the building and the world. */
  burstPart(part) {
    const t = part.body.translation();
    part.burstAt = new THREE.Vector3(t.x, t.y, t.z);
    part.active = true;
    part.gone = true;
    this.removed.add(part.piece.id);
    this.physics.world.removeRigidBody(part.body);
    this.intact = false;
  }

  syncPart(part) {
    const t = part.body.translation();
    const r = part.body.rotation();
    _m.compose(_v.set(t.x, t.y, t.z), _q.set(r.x, r.y, r.z, r.w), _one);
    part.mesh.matrix.multiplyMatrices(_m, part.K);
  }

  /** Sink a dynamic piece into the ground over 1.5 s, then remove it. */
  fade(id) {
    const part = this.parts.get(id);
    if (!part || !part.active || part.fade >= 0) return;
    part.fade = 0;
    part.body.setBodyType(this.physics.RAPIER.RigidBodyType.KinematicPositionBased, true);
    part.collider.setEnabled(false);
  }

  remove(id) {
    const part = this.parts.get(id);
    if (!part || part.gone) return;
    part.gone = true;
    if (part.mesh) this.scene.remove(part.mesh);
    this.physics.world.removeRigidBody(part.body);
    if (this.opts.debris) this.opts.debris.remove(this.debrisPrefix + id);
  }

  /** World position of a piece where it stood (or where it is now, once loose). */
  piecePosition(id, out = new THREE.Vector3()) {
    const part = this.parts.get(id);
    if (!part.active) return out.copy(part.rest);
    if (part.burstAt) return out.copy(part.burstAt);
    const t = part.body.translation();
    return out.set(t.x, t.y, t.z);
  }

  /** Take the whole building out of the world (used by Rebuild Millbrook). */
  dispose() {
    if (this.staticMesh) {
      this.scene.remove(this.staticMesh);
      this.staticMesh.geometry.dispose();
      this.staticMesh = null;
    }
    for (const [id, part] of this.parts) {
      if (part.gone) continue;
      part.gone = true;
      if (part.mesh) this.scene.remove(part.mesh);
      part.geom.dispose();
      this.physics.world.removeRigidBody(part.body);
      if (this.opts.debris) this.opts.debris.remove(this.debrisPrefix + id);
    }
  }

  update(dt = 1 / 60) {
    if (this.settling > 0) {
      this.settling -= dt;
      this.sagTimer += dt;
      if (this.sagTimer >= 0.2) {
        this.sagTimer = 0;
        this.checkSag();
      }
    }
    for (const part of this.parts.values()) {
      if (!part.active || part.gone) continue;
      if (part.fade >= 0) {
        part.fade += dt;
        const t = part.body.translation();
        part.body.setNextKinematicTranslation({ x: t.x, y: t.y - dt * 1.2, z: t.z });
        if (part.fade >= 1.5) {
          this.remove(part.piece.id);
          continue;
        }
      }
      if (!part.body.isSleeping() || part.fade >= 0) this.syncPart(part);
    }
  }
}

/** Distance from a point to a piece's bounds (0 inside). */
function boxDistance(p, q) {
  const dx = Math.max(q.min[0] - p.x, 0, p.x - q.max[0]);
  const dy = Math.max(q.min[1] - p.y, 0, p.y - q.max[1]);
  const dz = Math.max(q.min[2] - p.z, 0, p.z - q.max[2]);
  return Math.hypot(dx, dy, dz);
}

/** Gap between two pieces' bounds (0 when touching or overlapping). */
function boxGap(a, b) {
  let s = 0;
  for (let k = 0; k < 3; k++) {
    const g = Math.max(a.min[k] - b.max[k], 0, b.min[k] - a.max[k]);
    s += g * g;
  }
  return Math.sqrt(s);
}

const _m = new THREE.Matrix4();
const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _one = new THREE.Vector3(1, 1, 1);

