import { it, expect } from 'vitest';
import * as THREE from 'three';
import { Building, tavernTemplate } from '../src/buildings.js';
import { DebrisBudget } from '../src/debris.js';
import { createPhysics } from '../src/physics.js';
import { createTerrainCollider, heightAt } from '../src/terrain.js';
import { SHATTER, ShardCache, Shatter } from '../src/shards.js';

const Z = [60, 75, 90];

/** One to three taverns with a Shatter; `prepare` fractures every shatterable piece up front. */
async function village({ count = 1, prepare = true } = {}) {
  const p = await createPhysics();
  createTerrainCollider(p);
  const scene = new THREE.Scene();
  const debris = new DebrisBudget(400);
  const clock = { t: 0 };
  const now = () => clock.t;
  const cache = new ShardCache();
  const shatter = new Shatter({ physics: p, scene, debris, now, quality: 'laptop', cache });
  const bs = Z.slice(0, count).map((z) => new Building(p, scene, tavernTemplate(), new THREE.Vector3(0, heightAt(0, z), z), 0, { debris, now, shatter }));
  if (prepare) for (const b of bs) for (const part of b.parts.values()) if (shatter.eligible(part)) cache.preparePart(part, SHATTER.shards.laptop);
  p.world.step();
  const run = (secs) => {
    for (let i = 0; i < secs * 60; i++) {
      clock.t += 1 / 60;
      p.world.step();
      for (const b of bs) b.update(1 / 60);
      shatter.update(1 / 60);
    }
  };
  return { p, b: bs[0], bs, debris, shatter, cache, clock, run };
}

/** The ground-floor stone piece nearest a building-local point, and that point in the world. */
function stoneAt(b, x, y, z) {
  let best = null;
  for (const part of b.parts.values()) {
    if (part.piece.kind !== 'stone') continue;
    const d = part.rest.distanceTo(new THREE.Vector3(x, y, z).applyMatrix4(b.matrix));
    if (!best || d < best.d) best = { part, d };
  }
  return best.part;
}

it('a hard hit on a prepared stone piece leaves shards and removes the piece', async () => {
  const { b, shatter } = await village();
  const part = stoneAt(b, -2.4, 1.0, 1.7);
  const from = part.rest.clone().add(new THREE.Vector3(0, 0, 0.6));
  const j = part.strength * SHATTER.ratio * 1.5;
  expect(shatter.tryBurst(b, part, from, j)).toBe(true);
  expect(b.removed.has(part.piece.id)).toBe(true);
  expect(part.gone).toBe(true);
  expect(part.active).toBe(true);
  expect(shatter.count).toBeGreaterThanOrEqual(4);
  // it is still somewhere for fire and fields to ask about
  expect(b.piecePosition(part.piece.id).distanceTo(part.rest)).toBeLessThan(0.01);
});

it('shards keep the piece colour (the fracture drops vertex colours)', async () => {
  const { b, shatter, cache } = await village();
  const part = stoneAt(b, -2.4, 1.0, 1.7);
  shatter.tryBurst(b, part, part.rest.clone().add(new THREE.Vector3(0, 0, 0.6)), 99);
  const mesh = shatter.shards.values().next().value.mesh;
  const c = mesh.geometry.getAttribute('color');
  expect(c).toBeTruthy();
  expect(c.getX(0)).toBeGreaterThan(0.05);
  expect(cache.get(ShardCache.key(part.piece))).not.toBeNull();
});

it('a weak hit loosens the piece whole, as today', async () => {
  const { b, shatter } = await village();
  const part = stoneAt(b, -2.4, 1.0, 1.7);
  // a tiny blast at the piece's centre: the impulse there is exactly `power`,
  // set between its strength and ratio × strength
  b.hit(part.rest.clone(), 0.05, part.strength * (1 + SHATTER.ratio) / 2);
  expect(part.active).toBe(true);
  expect(part.gone).toBeFalsy();
  expect(shatter.count).toBe(0);
});

it('an unprepared piece falls back to a whole piece', async () => {
  const { b, shatter } = await village({ prepare: false });
  const part = stoneAt(b, -2.4, 1.0, 1.7);
  expect(shatter.tryBurst(b, part, part.rest.clone().add(new THREE.Vector3(0, 0, 0.6)), 99)).toBe(false);
  b.hit(part.rest.clone().add(new THREE.Vector3(0, 0, 0.6)), 4.5, 40);
  expect(part.active).toBe(true);
  expect(part.gone).toBeFalsy();
  expect(shatter.count).toBe(0);
});

it('no more than perSecond pieces shatter in one second; the rest come loose whole', async () => {
  const { bs, shatter, run } = await village({ count: 3 });
  for (const b of bs) b.hit(new THREE.Vector3(-2.7, b.position.y + 1.0, b.position.z + 1.95), 4.5, 40);
  const burst = () => bs.reduce((n, b) => n + [...b.parts.values()].filter((q) => q.gone).length, 0);
  expect(burst()).toBe(SHATTER.perSecond);
  const whole = bs.reduce((n, b) => n + [...b.parts.values()].filter((q) => q.active && !q.gone && shatter.eligible(q)).length, 0);
  expect(whole).toBeGreaterThan(0);
  // a second later the budget is back
  run(1.05);
  const b = bs[0];
  const next = [...b.parts.values()].find((q) => !q.active && shatter.eligible(q));
  expect(shatter.tryBurst(b, next, next.rest.clone().add(new THREE.Vector3(0, 0, 0.6)), 99)).toBe(true);
});

it('shards are counted in the debris budget and fade after fadeAfter', async () => {
  const { b, shatter, debris, clock, run } = await village();
  const part = stoneAt(b, -2.4, 1.0, 1.7);
  shatter.tryBurst(b, part, part.rest.clone().add(new THREE.Vector3(0, 0, 0.6)), 99);
  const n = shatter.count;
  expect(debris.count).toBe(n);
  clock.t += debris.fadeAfter + 1;
  const due = debris.due(clock.t);
  expect(due.length).toBe(n);
  for (const id of due) {
    expect(id.startsWith('s')).toBe(true);
    shatter.fade(id);
  }
  run(1.6);
  expect(shatter.count).toBe(0);
  expect(debris.count).toBe(0);
});

it('clear() removes every shard body: world.bodies.len() returns to its value before', async () => {
  const { p, b, bs, shatter } = await village({ count: 2 });
  const before = p.world.bodies.len();
  let burst = 0;
  for (const bb of bs) {
    const part = stoneAt(bb, -2.4, 1.0, 1.7);
    if (shatter.tryBurst(bb, part, part.rest.clone().add(new THREE.Vector3(0, 0, 0.6)), 99)) burst++;
  }
  expect(burst).toBe(2);
  expect(p.world.bodies.len()).toBeGreaterThan(before);
  shatter.clear();
  // the burst pieces' own bodies are gone too
  expect(p.world.bodies.len()).toBe(before - burst);
  expect(shatter.count).toBe(0);
  expect(b.scene.children.filter((m) => m.userData.shard).length).toBe(0);
});

/** Burst one stone piece; return its first shard and that shard's velocity now. */
async function oneShard() {
  const v = await village();
  const part = stoneAt(v.b, -2.4, 1.0, 1.7);
  v.shatter.tryBurst(v.b, part, part.rest.clone().add(new THREE.Vector3(0, 0, 0.6)), 99);
  const s = v.shatter.shards.values().next().value;
  const t = s.body.translation();
  return { ...v, s, at: new THREE.Vector3(t.x, t.y, t.z), vel: () => s.body.linvel() };
}

it('fields push live shards too (black hole, tornado, wave)', async () => {
  const { forceAround } = await import('../src/fields.js');
  const { shatter, at, vel } = await oneShard();
  const before = vel().y;
  const n = forceAround({ buildings: [], shatter }, at, 3, () => new THREE.Vector3(0, 20, 0));
  expect(n).toBeGreaterThan(0);
  expect(vel().y).toBeGreaterThan(before + 10);
});

it('a later blast throws live shards away from it', async () => {
  const { Spells } = await import('../src/spells.js');
  const { p, scene, shatter, at, vel } = await oneShard().then((v) => ({ ...v, scene: new THREE.Scene() }));
  const sp = new Spells({ physics: p, scene, buildings: [], shatter });
  const before = vel();
  sp.explode(at.clone().add(new THREE.Vector3(0, 0, -1)), { radius: 4, power: 12, fire: false });
  expect(vel().z - before.z).toBeGreaterThan(1);
});

it('the push cone shoves live shards along it', async () => {
  const { shatter, at, vel } = await oneShard();
  const before = vel();
  const n = shatter.pushCone(at.clone().add(new THREE.Vector3(-2, 0, 0)), new THREE.Vector3(1, 0, 0), 6, 40, 10);
  expect(n).toBeGreaterThan(0);
  expect(vel().x - before.x).toBeGreaterThan(3);
});

it('sinking shards are left alone', async () => {
  const { forceAround } = await import('../src/fields.js');
  const { shatter, at } = await oneShard();
  for (const id of shatter.shards.keys()) shatter.fade(id);
  expect(forceAround({ buildings: [], shatter }, at, 3, () => new THREE.Vector3(0, 20, 0))).toBe(0);
});

/** Run fake idle callbacks: each one gets `ms` of idle time, measured on the real clock. */
function fakeIdle() {
  const calls = [];
  const was = globalThis.requestIdleCallback;
  globalThis.requestIdleCallback = (cb) => calls.push(cb);
  const give = (ms, didTimeout = false) => {
    const cb = calls.shift();
    const end = performance.now() + ms;
    cb?.({ timeRemaining: () => Math.max(0, end - performance.now()), didTimeout });
    return !!cb;
  };
  return { calls, give, restore: () => (globalThis.requestIdleCallback = was) };
}

it('idle fracturing starts a piece only when the idle time left has room for it, and waits otherwise', async () => {
  const idle = fakeIdle();
  try {
    const { b, cache } = await village({ prepare: false });
    cache.prepareIdle(b, 4);
    expect(idle.calls.length).toBe(1);
    idle.give(1); // a short idle period: nothing is started, and it asks again
    expect(cache.map.size).toBe(0);
    expect(idle.calls.length).toBe(1);
    idle.give(50); // a long one: work gets done
    expect(cache.map.size).toBeGreaterThan(0);
    for (let i = 0; i < 400 && idle.give(50); i++);
    expect(cache.queue.length).toBe(0);
  } finally {
    idle.restore();
  }
});

it('a slow piece raises the idle time needed before the next one starts', async () => {
  const idle = fakeIdle();
  try {
    const { b, cache } = await village({ prepare: false });
    cache.prepareIdle(b, 4);
    idle.give(50);
    const ms = cache.pieceMs;
    expect(ms).toBeGreaterThanOrEqual(4);
    const before = cache.map.size;
    idle.give(Math.max(0, ms - 1)); // just under what the slowest piece took
    expect(cache.map.size).toBe(before);
  } finally {
    idle.restore();
  }
});

it('while playing, a second with no idle room still gets one piece done (so shards always arrive)', async () => {
  const idle = fakeIdle();
  try {
    const { b, cache } = await village({ prepare: false });
    cache.prepareIdle(b, 4);
    idle.give(1, true); // timed out: one piece, no more
    expect(cache.map.size).toBe(1);
    idle.give(1, true);
    expect(cache.map.size).toBe(2);
  } finally {
    idle.restore();
  }
});

it('while a menu is up, a piece is done every idle callback whatever the time left', async () => {
  const idle = fakeIdle();
  try {
    const { b, cache } = await village({ prepare: false });
    cache.busy = () => false;
    cache.prepareIdle(b, 4);
    idle.give(0);
    expect(cache.map.size).toBe(1);
    idle.give(0);
    expect(cache.map.size).toBe(2);
    expect(idle.calls.length).toBe(1);
  } finally {
    idle.restore();
  }
});
