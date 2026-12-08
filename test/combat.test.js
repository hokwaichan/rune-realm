// The four spells, explosions, props and fire working together on a real physics world.
import { it, expect } from 'vitest';
import * as THREE from 'three';
import { Spells } from '../src/spells.js';
import { Props } from '../src/props.js';
import { Fire, FIRE_RULES } from '../src/fire.js';
import { Cast } from '../src/characters.js';
import { Building, tavernTemplate } from '../src/buildings.js';
import { SPELLS, PLAYER, Vitals, scaledSpell } from '../src/rules.js';
import { createPhysics } from '../src/physics.js';
import { createTerrainCollider, heightAt } from '../src/terrain.js';

const ground = (x, z) => new THREE.Vector3(x, heightAt(x, z), z);

async function setup({ house = false } = {}) {
  const physics = await createPhysics();
  createTerrainCollider(physics);
  const scene = new THREE.Scene();
  let time = 0;
  const cast = new Cast({ physics, scene, now: () => time });
  const buildings = house ? [new Building(physics, scene, tavernTemplate(), ground(-40, 100))] : [];
  const fire = new Fire();
  const pushes = [];
  const player = { cur: ground(-60, 60).setY(heightAt(-60, 60) + 0.9), push: (v) => pushes.push(v.clone()) };
  const vitals = new Vitals();
  const props = new Props({ physics, scene });
  const spells = new Spells({ physics, scene, buildings, cast, props, fire, player, vitals, heightAt });
  props.onExplode = (p) => spells.explode(p, { radius: 4, power: 12, damage: 60, hurtPlayer: 35 });
  const run = (secs) => {
    for (let i = 0; i < Math.round(secs * 60); i++) {
      cast.step(1 / 60);
      physics.world.step();
      time += 1 / 60;
      cast.update(1 / 60);
      spells.update(1 / 60);
      props.update(1 / 60);
      fire.update(1 / 60);
      for (const b of buildings) b.update(1 / 60);
    }
  };
  physics.world.step();
  return { physics, cast, buildings, fire, player, pushes, vitals, props, spells, run };
}

/** Standing at `from`, looking at `to`. */
function aimAt(from, to) {
  const dir = to.clone().sub(from).normalize();
  return { origin: from.clone(), dir, hand: from.clone().addScaledVector(dir, 0.6) };
}

it('casting spends mana and waits for the cooldown', async () => {
  const { spells, vitals } = await setup();
  const eye = ground(-60, 60).setY(heightAt(-60, 60) + 1.6);
  const aim = aimAt(eye, eye.clone().add(new THREE.Vector3(0, -0.2, -1)));
  expect(spells.castSpell('fire', aim)).toBe(true);
  expect(vitals.mana).toBe(PLAYER.mana - SPELLS.fire.cost);
  expect(spells.castSpell('fire', aim)).toBe(false); // still cooling down
  spells.update(SPELLS.fire.cooldown + 0.01);
  vitals.mana = 10;
  expect(spells.castSpell('fire', aim)).toBe(false); // not enough mana
  expect(vitals.mana).toBe(10);
});

it('a fireball against a house breaks it and sets the wood burning until it gives way', async () => {
  const { spells, buildings, fire, run } = await setup({ house: true });
  const b = buildings[0];
  const front = b.position.clone().add(new THREE.Vector3(0, 2.5, 3.4));
  const n = spells.explode(front);
  expect(n).toBeGreaterThan(5);
  expect(fire.burning.length).toBeGreaterThan(0);
  const lit = fire.burning.map((e) => e.id);
  const standing = lit.filter((id) => !b.parts.get(id).active);
  run(FIRE_RULES.burn * 1.2);
  expect(fire.burning.length).toBe(0);
  for (const id of standing) expect(b.parts.get(id).active).toBe(true); // burnt through: fell
});

it('a red barrel goes off and sets off the one next to it; crates and pots smash', async () => {
  const { props, run, spells } = await setup();
  const a = props.add('red', ground(-50, 80));
  const c = props.add('red', ground(-47.5, 80));
  const crate = props.add('crate', ground(-46, 80.5));
  const pot = props.add('pot', ground(-52, 79));
  const far = props.add('barrel', ground(-30, 80));
  run(0.5);
  let blasts = 0;
  const onExplode = spells.onExplode;
  spells.onExplode = (...x) => {
    blasts++;
    onExplode?.(...x);
  };
  props.hit(ground(-51, 80).setY(heightAt(-51, 80) + 0.5), 3, 10);
  run(1.5);
  expect(a.alive).toBe(false);
  expect(c.alive).toBe(false); // chained
  expect(blasts).toBe(2);
  expect(crate.alive).toBe(false);
  expect(pot.alive).toBe(false);
  expect(far.alive).toBe(true);
});

it('chain lightning hits the target and jumps to three more nearby raiders', async () => {
  const { cast, spells, run } = await setup();
  const rs = [0, 4, 8, 12, 30].map((dx) => cast.spawn('raider', ground(-40 + dx, 90)));
  run(0.2);
  const hp = rs.map((r) => r.hp);
  const eye = ground(-40, 110).setY(heightAt(-40, 110) + 1.6);
  expect(spells.castSpell('lightning', aimAt(eye, rs[0].aimPoint))).toBe(true);
  const hurt = rs.map((r, i) => r.hp < hp[i]);
  expect(hurt).toEqual([true, true, true, true, false]);
});

it('force push throws what is in front of the cone, not what is behind', async () => {
  const { cast, spells, run } = await setup();
  const front = cast.spawn('raider', ground(-40, 85));
  const back = cast.spawn('raider', ground(-40, 95));
  cast.brains.raider = (c) => c.desired.set(0, 0, 0);
  run(0.2);
  const eye = ground(-40, 90).setY(heightAt(-40, 90) + 1.6);
  const aim = aimAt(eye, eye.clone().add(new THREE.Vector3(0, 0, -1)));
  const z0 = front.pos.z;
  const zb = back.pos.z;
  spells.castSpell('push', aim);
  run(0.6);
  expect(z0 - front.pos.z).toBeGreaterThan(2);
  expect(Math.abs(back.pos.z - zb)).toBeLessThan(0.3);
});

it('earth spikes fling enemies into the air', async () => {
  const { cast, spells, run } = await setup();
  const r = cast.spawn('raider', ground(-40, 85));
  cast.brains.raider = (c) => c.desired.set(0, 0, 0);
  run(0.2);
  const y0 = r.pos.y;
  const eye = ground(-40, 100).setY(heightAt(-40, 100) + 1.6);
  spells.castSpell('spikes', aimAt(eye, r.aimPoint));
  let top = y0;
  for (let i = 0; i < 30; i++) {
    run(1 / 60);
    top = Math.max(top, r.pos.y);
  }
  expect(top - y0).toBeGreaterThan(1.5);
  expect(r.hp).toBeLessThan(r.maxHp);
});

it('force push knocks loose pieces out of a house wall', async () => {
  const { buildings } = await setup({ house: true });
  const b = buildings[0];
  const from = b.position.clone().add(new THREE.Vector3(0, 1.5, 6));
  const n = b.pushCone(from, new THREE.Vector3(0, 0, -1), 8, 50, 9);
  expect(n).toBeGreaterThan(0);
});

// ---------------------------------------------------------------- charged casts

it('a paid charged cast skips the mana check and carries scaled numbers', async () => {
  const { spells, vitals } = await setup();
  vitals.mana = 0;
  const eye = ground(-60, 60).setY(heightAt(-60, 60) + 1.6);
  const aim = aimAt(eye, eye.clone().add(new THREE.Vector3(0, -0.2, -1)));
  expect(spells.castSpell('fire', aim, 2, true)).toBe(true);
  expect(vitals.mana).toBe(0);
  expect(spells.projectiles[0].S.radius).toBeCloseTo(9.9);
  expect(spells.cooldowns.fire).toBeGreaterThan(0);
});

async function fireballNear(c) {
  const { cast, spells, run } = await setup();
  spells.assist = false;
  const r = cast.spawn('raider', ground(-40, 78));
  cast.brains.raider = (x) => x.desired.set(0, 0, 0);
  run(0.2);
  const hp = r.hp;
  const eye = ground(-40, 100).setY(heightAt(-40, 100) + 1.6);
  spells.castSpell('fire', aimAt(eye, ground(-40, 85)), c, true);
  run(1.5);
  return { hurt: r.hp < hp, spells };
}

it('a charged fireball blast reaches further', async () => {
  expect((await fireballNear(0)).hurt).toBe(false);
  const big = await fireballNear(2);
  expect(big.hurt).toBe(true);
  expect(big.spells.whirls.length).toBe(1); // stage III: a fire whirl stays at the impact
});

it('charged chain lightning jumps further and to more raiders', async () => {
  const hits = async (c) => {
    const { cast, spells, run } = await setup();
    cast.brains.raider = (x) => x.desired.set(0, 0, 0);
    const rs = [0, 12, 24, 36, 48, 60, 72, 84].map((dx) => cast.spawn('raider', ground(-40 + dx, 90)));
    run(0.2);
    const hp = rs.map((r) => r.hp);
    const eye = ground(-40, 110).setY(heightAt(-40, 110) + 1.6);
    spells.castSpell('lightning', aimAt(eye, rs[0].aimPoint), c, true);
    return rs.filter((r, i) => r.hp < hp[i]).length;
  };
  expect(await hits(0)).toBe(1);
  expect(await hits(1.5)).toBe(7);
});

it('a stage III+ force push is a full circle', async () => {
  const moved = async (c) => {
    const { cast, spells, run } = await setup();
    const back = cast.spawn('raider', ground(-40, 95));
    cast.brains.raider = (x) => x.desired.set(0, 0, 0);
    run(0.2);
    const eye = ground(-40, 90).setY(heightAt(-40, 90) + 1.6);
    const zb = back.pos.z;
    spells.castSpell('push', aimAt(eye, eye.clone().add(new THREE.Vector3(0, 0, -1))), c, true);
    run(0.6);
    return back.pos.z - zb;
  };
  expect(Math.abs(await moved(0))).toBeLessThan(0.3);
  expect(await moved(3)).toBeGreaterThan(1);
});

it('charged earth spikes erupt in rings', async () => {
  const { spells, run } = await setup();
  const eye = ground(-40, 100).setY(heightAt(-40, 100) + 1.6);
  spells.castSpell('spikes', aimAt(eye, ground(-40, 85)), 2, true);
  run(0.6);
  const rings = new Set(spells.spikes.map((s) => s.ring));
  expect(rings.size).toBe(3);
  const n = spells.spikes.reduce((a, s) => a + s.spikes.length, 0);
  expect(n).toBeGreaterThan(11);
  expect(n).toBeLessThanOrEqual(60);
});

it('a stage IV fireball into a building stays within the awake-body cap', async () => {
  const { DebrisBudget } = await import('../src/debris.js');
  const physics = await createPhysics();
  createTerrainCollider(physics);
  const scene = new THREE.Scene();
  let time = 0;
  const debris = new DebrisBudget(200);
  const house = new Building(physics, scene, tavernTemplate(), ground(-40, 100), 0, { debris, now: () => time });
  const cast = new Cast({ physics, scene, now: () => time });
  const vitals = new Vitals();
  const props = new Props({ physics, scene });
  const player = { cur: ground(-40, 130), push: () => {} };
  const spells = new Spells({ physics, scene, buildings: [house], cast, props, fire: new Fire(), player, vitals, heightAt });
  physics.world.step();
  const eye = ground(-40, 125).setY(heightAt(-40, 125) + 1.6);
  spells.castSpell('fire', aimAt(eye, ground(-40, 100).setY(heightAt(-40, 100) + 3)), 4, true);
  let peak = 0;
  for (let i = 0; i < 180; i++) {
    physics.world.step();
    time += 1 / 60;
    spells.update(1 / 60);
    house.update(1 / 60);
    for (const id of [...debris.due(time), ...debris.overflow()]) house.fade(Number(id.split(':')[1])); // as main.js does
    let awake = 0;
    physics.world.bodies.forEach((b) => { if (b.isDynamic() && !b.isSleeping()) awake++; });
    peak = Math.max(peak, awake);
  }
  expect(house.intact).toBe(false); // the blast did break it
  expect(peak).toBeLessThanOrEqual(200);
});

it('spells open rune circles where they land', async () => {
  const near = (c, p) => Math.hypot(c.group.position.x - p.x, c.group.position.z - p.z);
  {
    const { cast, spells, run } = await setup();
    cast.brains.raider = (x) => x.desired.set(0, 0, 0);
    const r = cast.spawn('raider', ground(-40, 90));
    run(0.2);
    const eye = ground(-40, 110).setY(heightAt(-40, 110) + 1.6);
    spells.castSpell('lightning', aimAt(eye, r.aimPoint), 0, true);
    const under = spells.circles.list.filter((c) => c.style === 'lightning' && near(c, r.pos) < 0.5);
    expect(under.length).toBe(1);
  }
  {
    const { spells } = await setup();
    const eye = ground(-40, 100).setY(heightAt(-40, 100) + 1.6);
    spells.castSpell('spikes', aimAt(eye, ground(-40, 85)), 1, true);
    const c = spells.circles.list.find((x) => x.style === 'spikes');
    expect(c).toBeTruthy();
    expect(c.radius).toBeGreaterThanOrEqual(scaledSpell('spikes', 1).radius);
  }
  {
    const { spells } = await setup();
    const eye = ground(-40, 90).setY(heightAt(-40, 90) + 1.6);
    spells.castSpell('push', aimAt(eye, eye.clone().add(new THREE.Vector3(0, 0, -1))), 0, true);
    expect(spells.circles.list.some((c) => c.style === 'push')).toBe(false); // a cone push draws no ground circle
    spells.castSpell('push', aimAt(eye, eye.clone().add(new THREE.Vector3(0, 0, -1))), 3, true);
    const c = spells.circles.list.find((x) => x.style === 'push');
    expect(near(c, eye)).toBeLessThan(0.5);
    // the caster stands in it: it must not fill the whole floor in view or blow the screen out white
    expect(c.radius).toBeLessThanOrEqual(5);
    expect(c.glow).toBeLessThan(1.5);
  }
  expect((await fireballNear(0)).spells.circles.list.some((c) => c.style === 'fire')).toBe(false);
  expect((await fireballNear(2)).spells.circles.list.filter((c) => c.style === 'fire').length).toBe(1);
});

it('a fireball carries a flame tail that grows with charge', async () => {
  const tail = async (c) => {
    const { spells } = await setup();
    const eye = ground(-60, 60).setY(heightAt(-60, 60) + 1.6);
    spells.castSpell('fire', aimAt(eye, eye.clone().add(new THREE.Vector3(0, 0, -1))), c, true);
    const p = spells.projectiles[0];
    const start = p.pos.clone();
    const len = () => p.tail.scale.z * 2.6 * p.ball.scale.x; // world length of the flame
    expect(len()).toBeLessThan(0.05); // it streams out as the ball flies, never back past the hand
    spells.update(0.05);
    expect(len()).toBeLessThanOrEqual(p.pos.distanceTo(start) + 1e-6);
    for (let i = 0; i < 20; i++) spells.update(1 / 60);
    return p.tail.scale.z;
  };
  const small = await tail(0);
  expect(small).toBeGreaterThan(0.5);
  expect(await tail(2)).toBeGreaterThan(small);
});

it('ultimates need their minimum mana', async () => {
  const { spells, vitals } = await setup();
  const eye = ground(-40, 100).setY(heightAt(-40, 100) + 1.6);
  const a = aimAt(eye, ground(-40, 60));
  vitals.mana = SPELLS.nuke.minMana - 10;
  expect(spells.ready('nuke')).toBe(false);
  expect(spells.castSpell('nuke', a, 0)).toBe(false);
  expect(vitals.mana).toBe(SPELLS.nuke.minMana - 10);
  vitals.mana = SPELLS.void.minMana - 1;
  expect(spells.ready('void')).toBe(false);
  vitals.mana = SPELLS.nuke.minMana + 10;
  expect(spells.ready('nuke')).toBe(true);
  for (const k of Object.keys(SPELLS)) expect(spells.cooldowns[k]).toBe(0);
});
