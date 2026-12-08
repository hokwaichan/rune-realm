import { it, expect, describe } from 'vitest';
import * as THREE from 'three';
import {
  SPELLS, SPELL_ORDER, POSE_SPELL, TWO_HAND_POSES, POWER, PLAYER, Vitals, inCone, scaledSpell, stageOf, drainRate, chainTargets, pickAimTarget, waveComposition, WaveDirector, WAVE,
} from '../src/rules.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);

describe('spells', () => {
  it('cost mana as the spec says and map to their hand signs', () => {
    expect(SPELLS.fire.cost).toBe(15);
    expect(SPELLS.lightning.cost).toBe(25);
    expect(SPELLS.spikes.cost).toBe(30);
    expect(SPELLS.push.cost).toBe(20);
    expect(SPELLS.fire.pose).toBe('fist');
    expect(SPELLS.lightning.pose).toBe('gun');
    expect(SPELLS.spikes.pose).toBe('claw');
    expect(SPELLS.push.pose).toBe('palm');
    expect(SPELLS.lightning.chain).toBe(3);
    expect(SPELLS.push.length).toBe(8);
    expect(SPELLS.push.angle).toBe(50);
  });

  it('nine spells on keys 1–9, each with its own sign and colour', () => {
    expect(SPELL_ORDER).toEqual(['fire', 'lightning', 'spikes', 'push', 'water', 'wind', 'dark', 'nuke', 'void']);
    SPELL_ORDER.forEach((k, i) => expect(SPELLS[k].key).toBe(i + 1));
    expect(new Set(SPELL_ORDER.map((k) => SPELLS[k].pose)).size).toBe(9);
    expect(new Set(SPELL_ORDER.map((k) => SPELLS[k].color)).size).toBe(9);
    expect(SPELL_ORDER.map((k) => SPELLS[k].pose)).toEqual(['fist', 'gun', 'claw', 'palm', 'orb', 'point', 'horns', 'triangle', 'cross']);
    for (const p of ['peace', 'thumbsup', 'callme', 'none']) expect(POSE_SPELL[p]).toBeUndefined();
    expect([...TWO_HAND_POSES].sort()).toEqual(['orb', 'triangle']);
  });

  it('spells are 1.5× as strong', () => {
    expect(POWER).toBe(1.5);
    expect(scaledSpell('fire', 0).damage).toBeCloseTo(55 * 1.5);
    expect(scaledSpell('fire', 0).power).toBeCloseTo(14 * 1.5);
    expect(scaledSpell('push', 0).force).toBeCloseTo(15 * 1.5);
    expect(scaledSpell('lightning', 0).damage).toBeCloseTo(40 * 1.5);
    expect(scaledSpell('spikes', 0).damage).toBeCloseTo(30 * 1.5);
  });

  it('mana is 300 and refills about twice as fast', () => {
    expect(new Vitals().mana).toBe(300);
    expect(PLAYER.mana).toBe(300);
    expect(PLAYER.manaRate).toBeGreaterThanOrEqual(28);
  });

  it('every new spell grows with charge', () => {
    const main = { water: 'width', wind: 'radius', dark: 'radius', nuke: 'radius', void: 'radius' };
    for (const [k, f] of Object.entries(main)) {
      expect(scaledSpell(k, 2)[f]).toBeGreaterThan(scaledSpell(k, 0)[f]);
      expect(scaledSpell(k, 0).damage).toBeGreaterThan(0);
    }
    expect(scaledSpell('wind', 2).roam).toBe(true);
    expect(scaledSpell('wind', 0).roam).toBe(false);
    expect(scaledSpell('void', 3).range).toBeGreaterThan(scaledSpell('void', 0).range);
    expect(SPELLS.nuke.minMana).toBeGreaterThanOrEqual(120);
    expect(SPELLS.nuke.chargeRate).toBe(0.5);
    expect(SPELLS.nuke.cooldown).toBeGreaterThanOrEqual(8);
    expect(SPELLS.void.minMana).toBeGreaterThanOrEqual(100);
    expect(SPELLS.void.cooldown).toBeGreaterThanOrEqual(6);
    const n = scaledSpell('nuke', 0);
    expect(n.safe).toBeLessThan(n.range);
    expect(n.safe).toBeGreaterThan(n.radius); // the blast never reaches the caster
  });
});

describe('Vitals', () => {
  it('starts full, takes damage, and only regenerates after 5 s without being hurt', () => {
    const v = new Vitals();
    expect(v.health).toBe(100);
    v.damage(30);
    expect(v.health).toBe(70);
    v.update(4.9);
    expect(v.health).toBe(70);
    v.update(0.2);
    v.update(1);
    expect(v.health).toBeGreaterThan(70);
    v.update(60);
    expect(v.health).toBe(100);
  });

  it('dies once at zero and ignores damage while dead until revived', () => {
    const v = new Vitals();
    expect(v.damage(60)).toBe(false);
    expect(v.damage(60)).toBe(true);
    expect(v.dead).toBe(true);
    expect(v.health).toBe(0);
    expect(v.damage(10)).toBe(false);
    v.revive();
    expect(v.dead).toBe(false);
    expect(v.health).toBe(100);
    expect(v.mana).toBe(300);
  });

  it('spends mana only when there is enough, and mana refills over time', () => {
    const v = new Vitals();
    expect(v.spend(30)).toBe(true);
    expect(v.mana).toBe(270);
    v.mana = 10;
    expect(v.spend(15)).toBe(false);
    expect(v.mana).toBe(10);
    v.update(1);
    expect(v.mana).toBeGreaterThan(10);
    v.update(100);
    expect(v.mana).toBe(300);
  });

  it('frost slows the player for a while', () => {
    const v = new Vitals();
    expect(v.speedFactor).toBe(1);
    v.chill(2);
    expect(v.speedFactor).toBeLessThan(1);
    v.update(2.1);
    expect(v.speedFactor).toBe(1);
  });
});

describe('aiming helpers', () => {
  it('inCone: 8 m long, 50 degrees wide', () => {
    const o = V(0, 0, 0);
    const d = V(0, 0, -1);
    expect(inCone(o, d, V(0, 0, -5), 8, 50)).toBe(true);
    expect(inCone(o, d, V(0, 0, -9), 8, 50)).toBe(false); // too far
    expect(inCone(o, d, V(2, 0, -5), 8, 50)).toBe(true); // 21.8 degrees off
    expect(inCone(o, d, V(3, 0, -5), 8, 50)).toBe(false); // 31 degrees off
    expect(inCone(o, d, V(0, 0, 3), 8, 50)).toBe(false); // behind
  });

  it('chain lightning jumps to the nearest unhit targets within range, at most 3', () => {
    const t = (x, id) => ({ id, alive: true, aimPoint: V(x, 0, 0) });
    const first = t(0, 'a');
    const all = [first, t(4, 'b'), t(8, 'c'), t(30, 'far'), t(11, 'd'), t(-3, 'e')];
    const chain = chainTargets(first, all, 3, 10).map((c) => c.id);
    expect(chain).toEqual(['e', 'b', 'c']);
    expect(chainTargets(first, [first], 3, 10)).toEqual([]);
  });

  it('soft aim assist picks the target closest to the crosshair inside a small cone', () => {
    const o = V(0, 1.6, 0);
    const d = V(0, 0, -1);
    const near = { id: 'near', alive: true, aimPoint: V(1.0, 1.6, -20) }; // 2.9 degrees
    const nearer = { id: 'nearer', alive: true, aimPoint: V(0.3, 1.6, -15) }; // 1.1 degrees
    const wide = { id: 'wide', alive: true, aimPoint: V(5, 1.6, -10) };
    const dead = { id: 'dead', alive: false, aimPoint: V(0, 1.6, -10) };
    expect(pickAimTarget(o, d, [near, nearer, wide, dead], 5, 80).id).toBe('nearer');
    expect(pickAimTarget(o, d, [wide], 5, 80)).toBe(null);
  });
});

describe('waves', () => {
  it('grows with the wave number; bats from wave 2, golems from wave 4', () => {
    const w1 = waveComposition(1);
    expect(w1.raider).toBeGreaterThan(0);
    expect(w1.bat).toBe(0);
    expect(w1.golem).toBe(0);
    expect(w1.goblin).toBeGreaterThan(0); // goblins and raiders first
    expect(w1.archer + waveComposition(2).archer).toBe(0); // archers and hexers from wave 3
    expect(waveComposition(2).hexer).toBe(0);
    expect(waveComposition(3).archer).toBeGreaterThan(0);
    expect(waveComposition(3).hexer).toBeGreaterThan(0);
    expect(waveComposition(2).bat).toBeGreaterThan(0);
    expect(waveComposition(3).golem).toBe(0);
    expect(waveComposition(4).golem).toBeGreaterThan(0);
    const total = (w) => Object.values(w).reduce((a, b) => a + b, 0);
    expect(total(waveComposition(5))).toBeGreaterThan(total(waveComposition(2)));
    for (const k of ['raider', 'archer', 'goblin', 'hexer', 'golem', 'bat']) expect(waveComposition(6)).toHaveProperty(k);
  });

  it('first wave at 20 s; next 30 s after clearing', () => {
    const d = new WaveDirector();
    expect(d.update(19.9, 0)).toEqual([]);
    expect(d.wave).toBe(0);
    const out = [];
    out.push(...d.update(0.2, 0));
    expect(d.wave).toBe(1);
    for (let i = 0; i < 100; i++) out.push(...d.update(0.5, out.length));
    expect(out.length).toBe(Object.values(waveComposition(1)).reduce((a, b) => a + b, 0));
    // all dead → cleared → 30 s calm
    d.update(0.1, 0);
    expect(d.state).toBe('calm');
    d.update(29.5, 0);
    expect(d.wave).toBe(1);
    d.update(0.6, 0);
    expect(d.wave).toBe(2);
  });

  it('the next wave comes after 120 s even if raiders still live', () => {
    const d = new WaveDirector();
    d.update(20.1, 0);
    let spawned = 0;
    for (let i = 0; i < 40; i++) spawned += d.update(0.5, spawned).length;
    expect(d.wave).toBe(1);
    for (let t = 0; t < 120; t += 1) d.update(1, spawned);
    expect(d.wave).toBe(2);
  });

  it('never has more than 20 alive at once', () => {
    const d = new WaveDirector();
    d.wave = 11;
    d.startWave();
    let alive = 0;
    for (let i = 0; i < 400; i++) {
      alive += d.update(0.1, alive).length;
      expect(alive).toBeLessThanOrEqual(WAVE.cap);
    }
    expect(alive).toBe(WAVE.cap);
  });
});

describe('stats', () => {
  it('count the run and keep the best wave in storage', async () => {
    const { Stats } = await import('../src/rules.js');
    const mem = new Map();
    const store = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)) };
    const s = new Stats(store);
    expect(s.best).toBe(0);
    s.kill('raider');
    s.kill('villager');
    s.reachWave(3);
    expect(s).toMatchObject({ wave: 3, defeated: 1, villagersLost: 1, best: 3 });
    s.reachWave(2); // a lower wave after a rebuild never lowers the best
    expect(new Stats(store).best).toBe(3);
    s.reset();
    expect(s).toMatchObject({ wave: 0, defeated: 0, villagersLost: 0, best: 3 });
    expect(new Stats(null).best).toBe(0); // no storage (private mode) still works
  });
});

describe('sound helpers', () => {
  it('fade with distance and pan toward the side the sound is on', async () => {
    const { falloff, panFor } = await import('../src/sfx.js');
    expect(falloff(0)).toBe(1);
    expect(falloff(20)).toBeLessThan(falloff(5));
    expect(falloff(200)).toBe(0);
    expect(panFor(5, 0, 0)).toBeCloseTo(1); // facing -z, +x is to the right
    expect(panFor(-5, 0, 0)).toBeCloseTo(-1);
    expect(panFor(0, -5, Math.PI / 2)).toBeCloseTo(1); // facing -x, -z is to the right
    expect(panFor(0, -5, 0)).toBeCloseTo(0);
  });
});

describe('vitals before the first hit', () => {
  it('stay a real number at full health', () => {
    const v = new Vitals();
    v.update(1 / 60);
    v.update(1);
    expect(v.health).toBe(100);
  });
});

describe('charged spells', () => {
  it("c=0 is today's spell", () => {
    const f = scaledSpell('fire', 0);
    expect([f.radius, f.speed, f.damage, f.power, f.ballScale, f.whirl]).toEqual([4.5, 38, 55 * POWER, 14 * POWER, 1, false]);
    const l = scaledSpell('lightning', 0);
    expect([l.chain, l.chainRange, l.damage, l.storm]).toEqual([3, 10, 40 * POWER, false]);
    const s = scaledSpell('spikes', 0);
    expect([s.count, s.lift, s.radius, s.rings]).toEqual([11, 13, 3.2, 1]);
    const p = scaledSpell('push', 0);
    expect([p.angle, p.length, p.force, p.circle]).toEqual([50, 8, 15 * POWER, false]);
    for (const k of Object.keys(SPELLS)) expect(scaledSpell(k, 0).cost).toBe(SPELLS[k].cost);
  });

  it('c=2 grows', () => {
    const f = scaledSpell('fire', 2);
    expect(f.radius).toBeCloseTo(9.9);
    expect(f.speed).toBeCloseTo(38 / Math.sqrt(2.2));
    expect(f.stage).toBe(3);
    expect(f.whirl).toBe(true);
    expect(scaledSpell('spikes', 2).rings).toBe(3);
    expect(scaledSpell('spikes', 1).rings).toBe(2);
    const p = scaledSpell('push', 2);
    expect(p.circle).toBe(true);
    expect(p.angle).toBeCloseTo(70);
  });

  it('huge charge is capped', () => {
    const f = scaledSpell('fire', 20);
    expect(f.damage).toBeCloseTo(220 * POWER);
    expect(f.s).toBeCloseTo(13);
    expect(f.sp).toBe(4);
    expect(scaledSpell('spikes', 20).count).toBe(60);
    expect(scaledSpell('lightning', 20).chain).toBe(13);
    expect(scaledSpell('push', 20).angle).toBe(90);
  });

  it('drainRate and stageOf', () => {
    expect(drainRate(0)).toBe(8);
    expect(drainRate(2)).toBe(24);
    expect(stageOf(0.99)).toBe(1);
    expect(stageOf(3)).toBe(4);
    expect(stageOf(9)).toBe(4);
  });
});

describe('mana while charging', () => {
  it('drain lowers mana and reports dry', () => {
    const v = new Vitals();
    expect(v.drain(30)).toBe(true);
    expect(v.mana).toBe(270);
    expect(v.drain(280)).toBe(false);
    expect(v.mana).toBe(0);
  });

  it('no regen while charging', () => {
    const v = new Vitals();
    v.mana = 50;
    v.charging = true;
    v.update(1);
    expect(v.mana).toBe(50);
    v.charging = false;
    v.update(1);
    expect(v.mana).toBe(50 + PLAYER.manaRate);
    v.damage(10);
    v.charging = true;
    v.mana = 20;
    v.update(1);
    expect(v.mana).toBe(20);
  });
});

it('a charged fireball reaches at least as far as an uncharged one', async () => {
  const { scaledSpell } = await import('../src/rules.js');
  const reach = (c) => { const S = scaledSpell('fire', c); return S.speed * S.life; };
  for (const c of [1, 2, 3.7, 20]) expect(reach(c)).toBeGreaterThanOrEqual(reach(0) - 1e-9);
});
