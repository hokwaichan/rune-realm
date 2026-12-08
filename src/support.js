// Which building pieces hold each other up: a contact graph plus a virtual 'ground' node.

export const STRENGTH = {
  stone: 9, timber: 5, plaster: 2, tile: 2.5, slate: 2.5, chimney: 6, door: 3, furniture: 1.5, cloth: 1.2, lamp: 1,
};
// Frames and masonry hold neighbors sideways (cloth awnings hang off them too);
// plaster, tiles, doors and furniture only rest on things.
const STRUCTURAL = new Set(['stone', 'timber', 'chimney', 'cloth']);

const overlap = (a, b, k) => Math.min(a.max[k], b.max[k]) - Math.max(a.min[k], b.min[k]);

function touching(a, b, eps) {
  const ox = overlap(a, b, 0);
  const oy = overlap(a, b, 1);
  const oz = overlap(a, b, 2);
  if (ox < -eps || oy < -eps || oz < -eps) return false;
  // resting on / under: footprints overlap and the heights meet
  if (ox > 0.02 && oz > 0.02) return true;
  // side by side: both are frame or masonry, side by side at the same height
  return STRUCTURAL.has(a.kind) && STRUCTURAL.has(b.kind) && oy > eps && (ox > 0.02 || oz > 0.02);
}

export function buildSupportGraph(pieces, groundY = 0, eps = 0.06) {
  const g = new Map([['ground', new Set()]]);
  for (const p of pieces) g.set(p.id, new Set());
  for (let i = 0; i < pieces.length; i++) {
    const a = pieces[i];
    // `ground: true` marks pieces standing on uneven terrain below the building's origin (fences, bridge piers)
    if (a.ground || Math.abs(a.min[1] - groundY) <= eps) {
      g.get(a.id).add('ground');
      g.get('ground').add(a.id);
    }
    for (let j = i + 1; j < pieces.length; j++) {
      const b = pieces[j];
      if (touching(a, b, eps)) {
        g.get(a.id).add(b.id);
        g.get(b.id).add(a.id);
      }
    }
  }
  return g;
}

/** Every piece that is neither removed nor connected to the ground through pieces still standing. */
export function findUnsupported(graph, removed) {
  const seen = new Set(['ground']);
  const queue = ['ground'];
  while (queue.length) {
    const n = queue.pop();
    for (const m of graph.get(n) || []) {
      if (seen.has(m) || removed.has(m)) continue;
      seen.add(m);
      queue.push(m);
    }
  }
  const out = new Set();
  for (const id of graph.keys()) if (id !== 'ground' && !seen.has(id) && !removed.has(id)) out.add(id);
  return out;
}
