import { it, expect } from 'vitest';
import { Charger } from '../src/charge.js';

const dt = 1 / 60;
const frames = (s) => Math.round(s / dt);

/** Hooks that record calls; `arm` and `dry` decide the answers. */
function hooks({ arm = () => true, dry = () => false } = {}) {
  const h = {
    armed: [],
    drained: [],
    frame: 0,
    tryArm(s) {
      h.armed.push({ s, frame: h.frame });
      return arm(s);
    },
    drain(n) {
      h.drained.push(n);
      return !dry(h.frame);
    },
  };
  return h;
}

/** Run `n` frames with the same input; returns the releases. */
function run(ch, n, src, h) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const r = ch.update(dt, { pose: 'none', key: null, ...src }, h);
    if (r) out.push({ ...r, frame: h.frame });
    h.frame++;
  }
  return out;
}

it('tap releases at c≈0', () => {
  const ch = new Charger();
  const h = hooks();
  expect(run(ch, 1, { key: 'fire' }, h)).toEqual([]);
  const r = run(ch, 1, {}, h);
  expect(r.length).toBe(1);
  expect(r[0]).toMatchObject({ spell: 'fire', overload: false, via: 'key' });
  expect(r[0].c).toBeLessThan(0.05);
});

it('charge grows 1.0/s and reports stages', () => {
  const ch = new Charger();
  const h = hooks();
  let ups = 0;
  for (let i = 0; i < frames(2.5); i++) {
    ch.update(dt, { pose: 'none', key: 'fire' }, h);
    if (ch.stageUp) ups++;
  }
  expect(ch.c).toBeCloseTo(2.5, 1);
  expect(ups).toBe(2);
  expect(ch.stage).toBe(3);
});

it('drain is 8(1+c) per second', () => {
  const ch = new Charger();
  const h = hooks();
  run(ch, frames(2) + 1, { key: 'fire' }, h);
  const total = h.drained.reduce((a, b) => a + b, 0);
  expect(Math.abs(total - 32)).toBeLessThan(1);
});

it('mana dry auto-fires with overload', () => {
  const ch = new Charger();
  const h = hooks({ dry: (f) => f >= 30 });
  const r = run(ch, 60, { key: 'fire' }, h);
  expect(r.length).toBe(1);
  expect(r[0].frame).toBe(30);
  expect(r[0].overload).toBe(true);
  expect(r[0].c).toBeCloseTo(0.5, 1);
});

it('arming with exactly base mana overloads at c≈0', () => {
  const ch = new Charger();
  const h = hooks({ dry: () => true });
  const r = run(ch, 2, { key: 'fire' }, h);
  expect(h.armed[0].frame).toBe(0);
  expect(r.length).toBe(1);
  expect(r[0].frame).toBe(1);
  expect(r[0].overload).toBe(true);
  expect(r[0].c).toBeLessThan(0.05);
});

it('pose must be held 0.25 s to arm', () => {
  const ch = new Charger();
  const h = hooks();
  run(ch, 10, { pose: 'fist' }, h);
  run(ch, 2, { pose: 'palm' }, h);
  expect(h.armed.filter((a) => a.s === 'fire')).toEqual([]);
  const ch2 = new Charger();
  const h2 = hooks();
  run(ch2, 16, { pose: 'fist' }, h2);
  expect(h2.armed.map((a) => a.s)).toEqual(['fire']);
});

it('flicker under the grace never releases', () => {
  const ch = new Charger();
  const h = hooks();
  run(ch, 20, { pose: 'fist' }, h);
  expect(ch.spell).toBe('fire');
  let last = ch.c;
  for (let k = 0; k < 5; k++) {
    expect(run(ch, 6, { pose: 'none' }, h)).toEqual([]);
    expect(run(ch, 20, { pose: 'fist' }, h)).toEqual([]);
    expect(ch.c).toBeGreaterThan(last);
    last = ch.c;
  }
});

it('hand leaving view releases', () => {
  const ch = new Charger();
  const h = hooks();
  run(ch, frames(0.25) + frames(1), { pose: 'fist' }, h);
  const start = h.frame;
  const r = run(ch, 20, { pose: 'none' }, h);
  expect(r.length).toBe(1);
  expect(r[0].frame - start + 1).toBeGreaterThanOrEqual(7);
  expect(r[0].frame - start + 1).toBeLessThanOrEqual(8);
  expect(r[0]).toMatchObject({ spell: 'fire', via: 'pose', overload: false });
  expect(r[0].c).toBeGreaterThan(0.95);
  expect(r[0].c).toBeLessThan(1.2);
});

it('release shape is blocked', () => {
  const ch = new Charger();
  const h = hooks();
  run(ch, 40, { pose: 'fist' }, h);
  const r = run(ch, frames(3), { pose: 'palm' }, h);
  expect(r.map((x) => x.spell)).toEqual(['fire']);
  expect(h.armed.some((a) => a.s === 'push')).toBe(false);
  run(ch, 3, { pose: 'none' }, h);
  run(ch, 20, { pose: 'palm' }, h);
  expect(h.armed.some((a) => a.s === 'push')).toBe(true);
});

it('nothing arms for 0.4 s after a release', () => {
  const ch = new Charger();
  const h = hooks();
  run(ch, 1, { key: 'fire' }, h);
  const r = run(ch, 1, {}, h);
  const at = r[0].frame;
  run(ch, 60, { key: 'push' }, h);
  const first = h.armed.find((a) => a.s === 'push');
  expect(first).toBeTruthy();
  expect((first.frame - at) * dt).toBeGreaterThanOrEqual(0.4 - 1e-9);
});

it('another key releases the first', () => {
  const ch = new Charger();
  const h = hooks();
  run(ch, frames(1) + 1, { key: 'fire' }, h);
  const r = run(ch, 1, { key: 'lightning' }, h);
  expect(r.length).toBe(1);
  expect(r[0].spell).toBe('fire');
  expect(r[0].c).toBeCloseTo(1, 1);
  run(ch, frames(0.45), { key: 'lightning' }, h);
  expect(ch.spell).toBe('lightning');
});

it('drop blocks the held key until it is pressed again', () => {
  const ch = new Charger();
  const h = hooks();
  run(ch, frames(0.5), { key: 'fire' }, h);
  ch.drop();
  expect(ch.spell).toBe(null);
  const armedBefore = h.armed.length;
  expect(run(ch, frames(1), { key: 'fire' }, h)).toEqual([]);
  expect(h.armed.length).toBe(armedBefore);
  expect(run(ch, 2, {}, h)).toEqual([]);
  run(ch, 1, { key: 'fire' }, h);
  expect(ch.spell).toBe('fire');
});

it('a pose that was held when the charge dropped is blocked too', () => {
  const ch = new Charger();
  const h = hooks();
  run(ch, 30, { pose: 'fist' }, h);
  ch.drop();
  run(ch, 60, { pose: 'fist' }, h);
  expect(ch.spell).toBe(null);
});

it('denied flashes once per hold', () => {
  const ch = new Charger();
  const h = hooks({ arm: () => false });
  const seen = [];
  for (let i = 0; i < 60; i++) {
    ch.update(dt, { pose: 'none', key: 'fire' }, h);
    seen.push(ch.denied);
  }
  expect(seen[0]).toBe('fire');
  expect(seen.slice(1).every((d) => d === null)).toBe(true);
  expect(ch.spell).toBe(null);
});

it('mana returning while the key is still held arms the charge', () => {
  const ch = new Charger();
  let ok = false;
  const h = hooks({ arm: () => ok });
  run(ch, 10, { key: 'spikes' }, h);
  ok = true;
  run(ch, 1, { key: 'spikes' }, h);
  expect(ch.spell).toBe('spikes');
});

it('a pose held through death does not re-arm after revive', () => {
  const ch = new Charger();
  const h = hooks();
  run(ch, frames(0.5), { pose: 'fist' }, h); // charging fire
  ch.drop(); // died
  run(ch, frames(3), { pose: 'none', frozen: true }, h); // dead: the tracker is ignored
  run(ch, frames(1), { pose: 'fist' }, h); // revived, still making a fist
  expect(h.armed.length).toBe(1);
  run(ch, frames(0.3), { pose: 'none' }, h); // let go
  run(ch, frames(0.5), { pose: 'fist' }, h); // a new fist arms
  expect(h.armed.length).toBe(2);
});

it('a two-hand sign takes over a fresh one-hand charge', () => {
  const ch = new Charger();
  const h = hooks();
  h.refunds = [];
  h.refund = (s, drained) => h.refunds.push({ s, drained });
  run(ch, frames(0.3), { pose: 'palm' }, h); // arms push at 0.25 s
  expect(ch.spell).toBe('push');
  const out = run(ch, frames(0.3), { pose: 'orb' }, h);
  expect(out).toEqual([]); // nothing fired
  expect(h.refunds.length).toBe(1);
  expect(h.refunds[0].s).toBe('push');
  expect(h.refunds[0].drained).toBeGreaterThan(0);
  expect(ch.spell).toBe('water');
});

it('a late two-hand sign does not take over', () => {
  const ch = new Charger();
  const h = hooks();
  h.refunds = [];
  h.refund = (s) => h.refunds.push(s);
  run(ch, frames(0.25 + 1.2), { pose: 'palm' }, h);
  expect(ch.spell).toBe('push');
  const out = run(ch, frames(0.3), { pose: 'orb' }, h);
  expect(out.length).toBe(1);
  expect(out[0].spell).toBe('push');
  expect(h.refunds).toEqual([]);
});

it('nuclear charges at half speed', () => {
  const ch = new Charger();
  const h = hooks();
  run(ch, frames(2), { key: 'nuke' }, h);
  expect(ch.spell).toBe('nuke');
  expect(ch.c).toBeCloseTo(1, 1);
  expect(ch.t).toBeCloseTo(2, 1);
});
