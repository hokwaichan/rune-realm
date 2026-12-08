import { it, expect, describe } from 'vitest';
import * as THREE from 'three';
import { house, watchtower, bridge, wall, tower, gatehouse, chapelRuins, well, stall, cart, lampPost, fence, split, splitAround } from '../src/templates.js';
import { buildSupportGraph, findUnsupported } from '../src/support.js';

const TEMPLATES = {
  house: () => house(),
  bakery: () => house({ trade: 'bakery', awning: 0xb84a3a }),
  smithy: () => house({ trade: 'smithy', upper: null, open: true, w: 5.5, d: 4 }),
  apothecary: () => house({ trade: 'apothecary', awning: 0x3a6a4a }),
  armorer: () => house({ trade: 'armorer', upper: 'stone', roof: 'slate', w: 5.5 }),
  tailor: () => house({ trade: 'tailor', awning: 0x6a3a8a }),
  townhall: () => house({ trade: 'townhall', upper: 'stone', w: 9, d: 6 }),
  watchtower: () => watchtower(),
  bridge: () => bridge(),
  wall: () => wall(20),
  tower: () => tower(),
  keep: () => tower(9, 12, { roof: true }),
  gatehouse: () => gatehouse(),
  chapel: () => chapelRuins(),
  well: () => well(),
  stall: () => stall(),
  cart: () => cart(),
  lamp: () => lampPost(),
  fence: () => fence([[0, 0], [10, 0], [10, 8]], (x, z) => 4 + 0.05 * x, new THREE.Vector3(5, 4, 4)),
};

const boxy = (q) => !['strip', 'gable', 'wheel'].includes(q.shape);

describe.each(Object.entries(TEMPLATES))('%s', (name, make) => {
  it('has unique ids', () => {
    const p = make();
    expect(new Set(p.map((q) => q.id)).size).toBe(p.length);
  });
  it('is fully supported when intact', () => {
    const p = make();
    expect([...findUnsupported(buildSupportGraph(p), new Set())]).toEqual([]);
  });
  it('has no overlapping box pieces (they would explode apart when loose)', () => {
    const p = make().filter(boxy);
    const bad = [];
    for (let i = 0; i < p.length; i++) {
      for (let j = i + 1; j < p.length; j++) {
        const a = p[i];
        const b = p[j];
        const ov = [0, 1, 2].map((k) => Math.min(a.max[k], b.max[k]) - Math.max(a.min[k], b.min[k]));
        if (ov.every((o) => o > 0.005)) bad.push(`${a.id}${a.kind}/${b.id}${b.kind}`);
      }
    }
    expect(bad).toEqual([]);
  });
});

it('shops get their trade furniture inside the walls', () => {
  const smithy = TEMPLATES.smithy();
  expect(smithy.some((q) => q.shape === 'anvil')).toBe(true);
  expect(smithy.some((q) => q.shape === 'forge')).toBe(true);
  const apo = TEMPLATES.apothecary();
  expect(apo.filter((q) => q.goods === 'potions').length).toBeGreaterThanOrEqual(2);
  for (const q of apo.filter((x) => x.kind === 'furniture')) {
    expect(q.min[0]).toBeGreaterThan(-2.1);
    expect(q.max[0]).toBeLessThan(2.1);
  }
});

it('houses keep a clear doorway', () => {
  const p = house({ trade: 'bakery' });
  const inDoor = p.filter((q) => q.kind === 'furniture' && q.max[2] > 0.3 && q.min[0] < 0.8 && q.max[0] > -0.8);
  expect(inDoor).toEqual([]);
});

it('split and splitAround cover the span without the gaps', () => {
  expect(split(0, 5, 1.25)).toHaveLength(4);
  const s = splitAround(-2.5, 2.5, 1.15, [[-0.5, 0.5]]);
  expect(s.some(([a, b]) => a < 0 && b > 0)).toBe(false);
  expect(s[0][0]).toBe(-2.5);
  expect(s[s.length - 1][1]).toBe(2.5);
});

it('watchtower and bridge report where to stand', () => {
  expect(watchtower(7).meta.platform[1]).toBeCloseTo(7.2);
  expect(bridge().meta.deckY).toBeGreaterThan(0);
});
