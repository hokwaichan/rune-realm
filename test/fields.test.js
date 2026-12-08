// The five newer spells live a while in the world as fields (fields.js): a wave, a tornado, a black hole,
// a nuclear blast and the Void Collapse sphere. Run on a real physics world, like combat.test.js.
import { it, expect } from 'vitest';
import * as THREE from 'three';
import { Spells } from '../src/spells.js';
import { Props } from '../src/props.js';
import { Fire } from '../src/fire.js';
import { Cast } from '../src/characters.js';
import { Building, tavernTemplate } from '../src/buildings.js';
import { Vitals } from '../src/rules.js';
import { createPhysics } from '../src/physics.js';
import { createTerrainCollider, heightAt } from '../src/terrain.js';
import { tickShaders } from '../src/shaders.js';

export const ground = (x, z) => new THREE.Vector3(x, heightAt(x, z), z);

export async function setup({ house = null, at = ground(-40, 125) } = {}) {
  const physics = await createPhysics();
  createTerrainCollider(physics);
  const scene = new THREE.Scene();
  let time = 0;
  const cast = new Cast({ physics, scene, now: () => time });
  const buildings = house ? [new Building(physics, scene, tavernTemplate(), house)] : [];
  const fire = new Fire();
  const pushes = [];
  const player = { cur: at.clone().setY(at.y + 0.9), push: (v) => pushes.push(v.clone()) };
  const vitals = new Vitals();
  const props = new Props({ physics, scene });
  const spells = new Spells({ physics, scene, buildings, cast, props, fire, player, vitals, heightAt });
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
  return { physics, scene, cast, buildings, fire, player, pushes, vitals, props, spells, run };
}

/** Standing at the player's spot, looking at `to`. */
export function aimFrom(player, to) {
  const eye = player.cur.clone().setY(player.cur.y + 0.7);
  const dir = to.clone().sub(eye).normalize();
  return { origin: eye, dir, hand: eye.clone().addScaledVector(dir, 0.6) };
}

it('the wave knocks raiders back and puts out fires', async () => {
  const { spells, cast, buildings, fire, player, run } = await setup({ house: ground(-40, 100) });
  const b = buildings[0];
  const front = b.position.clone().add(new THREE.Vector3(0, 1, 3.4));
  fire.ignite(b, front, 2);
  expect(fire.burning.length).toBeGreaterThan(0);
  const r = cast.spawn('raider', ground(-40, 117));
  const d0 = r.pos.distanceTo(player.cur);
  expect(spells.castSpell('water', aimFrom(player, ground(-40, 100)), 0)).toBe(true); // uncharged: the raider lives through it
  run(3);
  expect(r.pos.distanceTo(player.cur)).toBeGreaterThan(d0 + 2);
  expect(r.hp).toBeLessThan(r.maxHp);
  expect(fire.burning.length).toBe(0);
});

it('fields never move the player', async () => {
  const { spells, player, pushes, run } = await setup();
  const at = player.cur.clone();
  spells.castSpell('water', aimFrom(player, player.cur.clone().setY(player.cur.y - 5).add(new THREE.Vector3(0, 0, -1))), 3);
  run(2.5);
  expect(pushes.length).toBe(0);
  expect(player.cur.distanceTo(at)).toBe(0);
});

it('clear removes live fields and stops their shaders', async () => {
  const { spells, player, scene } = await setup();
  const before = scene.children.length;
  spells.castSpell('water', aimFrom(player, ground(-40, 100)), 1);
  expect(spells.fields.length).toBe(1);
  const mat = spells.fields[0].mats[0];
  spells.clear();
  expect(spells.fields.length).toBe(0);
  expect(scene.children.length).toBeLessThanOrEqual(before + 0); // everything the field added is gone
  const t = mat.uniforms.uTime?.value;
  tickShaders(0.5);
  expect(mat.uniforms.uTime?.value).toBe(t); // released: no longer ticked
});

// ---------------------------------------------------------------- tornado
import { scaledSpell } from '../src/rules.js';

const flatDist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

it('the tornado lifts raiders near it and hurts them', async () => {
  const { spells, cast, player, run } = await setup();
  spells.castSpell('wind', aimFrom(player, ground(-40, 110)), 0);
  const f = spells.fields[0];
  const r = cast.spawn('raider', ground(f.center.x + 2, f.center.z));
  const y0 = r.pos.y;
  let top = y0;
  for (let i = 0; i < 10; i++) {
    run(0.1);
    top = Math.max(top, r.pos.y);
  }
  expect(top).toBeGreaterThan(y0 + 0.5);
  expect(r.hp).toBeLessThan(r.maxHp);
});

it('a stage III tornado roams along the aim', async () => {
  const { spells, player, run } = await setup();
  spells.castSpell('wind', aimFrom(player, ground(-40, 110)), 2);
  const f = spells.fields[0];
  const z0 = f.center.z;
  run(1);
  expect(f.center.z).toBeLessThan(z0 - 1); // aimed towards −z
});

it('a tornado ends after its life', async () => {
  const { spells, player, run } = await setup();
  spells.castSpell('wind', aimFrom(player, ground(-40, 110)), 0);
  run(scaledSpell('wind', 0).life + 0.6);
  expect(spells.fields.length).toBe(0);
});

// ---------------------------------------------------------------- black hole

it('the black hole drags raiders in', async () => {
  const { spells, cast, player, run } = await setup();
  spells.castSpell('dark', aimFrom(player, ground(-40, 105)), 0);
  const f = spells.fields[0];
  const r = cast.spawn('raider', ground(f.center.x + 6, f.center.z));
  run(1.5);
  expect(flatDist(r.alive ? r.pos : r.position ?? r.pos, f.center)).toBeLessThan(5);
});

it('the black hole collapses in a burst', async () => {
  const { spells, cast, player, run } = await setup();
  spells.castSpell('dark', aimFrom(player, ground(-40, 105)), 0);
  const f = spells.fields[0];
  run(f.S.life - 0.1);
  const r = cast.spawn('raider', ground(f.center.x + 1.5, f.center.z));
  run(0.4);
  expect(f.collapsed).toBe(true);
  expect(r.alive).toBe(false);
  expect(spells.fields.length).toBe(0);
});

// ---------------------------------------------------------------- nuclear blast

it('nuclear lands no closer than the safe distance and no farther than its range', async () => {
  const S = scaledSpell('nuke', 0);
  for (const dir of [new THREE.Vector3(0, 1, -1), new THREE.Vector3(0, -1, -0.05)]) {
    const { spells, player } = await setup();
    const eye = player.cur.clone().setY(player.cur.y + 0.7);
    const d = dir.normalize();
    spells.castSpell('nuke', { origin: eye, dir: d, hand: eye.clone().addScaledVector(d, 0.6) }, 0);
    const h = flatDist(spells.fields[0].target, player.cur);
    expect(h).toBeGreaterThanOrEqual(S.safe - 0.01);
    expect(h).toBeLessThanOrEqual(S.range + 0.01);
  }
});

it('nuclear flattens buildings in range and leaves the player untouched', async () => {
  const { spells, player, pushes, run } = await setup({ house: ground(-40, 82) });
  let broken = 0;
  spells.onBuildingHit = (p, n) => (broken += n);
  let hurt = 0;
  spells.onHurtPlayer = (d) => (hurt += d);
  const at = player.cur.clone();
  spells.castSpell('nuke', aimFrom(player, ground(-40, 82)), 0);
  run(2.5);
  expect(broken).toBeGreaterThan(0);
  expect(pushes.length).toBe(0);
  expect(hurt).toBe(0);
  expect(player.cur.distanceTo(at)).toBe(0);
});

// ---------------------------------------------------------------- void collapse

it('the void sphere wrecks what it passes and spares what is beside it', async () => {
  const { spells, cast, player, run } = await setup({ house: ground(-40, 98) });
  let broken = 0;
  spells.onBuildingHit = (p, n) => (broken += n);
  const inLine = cast.spawn('raider', ground(-40, 112));
  const beside = cast.spawn('raider', ground(-40 + 2 * scaledSpell('void', 0).radius + 2.5, 112));
  const to = ground(-40, 98);
  spells.castSpell('void', aimFrom(player, to.setY(to.y + 1.6)), 0);
  run(1);
  expect(inLine.alive).toBe(false);
  expect(beside.hp).toBe(beside.maxHp);
  expect(broken).toBeGreaterThan(0);
});

it('the void sphere stops at its range', async () => {
  const { spells, player, run } = await setup();
  const S = scaledSpell('void', 0);
  spells.castSpell('void', aimFrom(player, ground(-40, 100).setY(30)), 0);
  run(S.range / S.speed + 0.6);
  expect(spells.fields.length).toBe(0);
});
