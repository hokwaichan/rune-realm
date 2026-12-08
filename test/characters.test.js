import { it, expect } from 'vitest';
import * as THREE from 'three';
import { Cast, KINDS, SEG_NAMES, RAGDOLL, upgradeCreatureMaterials } from '../src/characters.js';
import { NO_ASSETS } from '../src/assets.js';
import { createPhysics } from '../src/physics.js';
import { createTerrainCollider, heightAt } from '../src/terrain.js';

async function setup() {
  const physics = await createPhysics();
  createTerrainCollider(physics);
  let time = 0;
  const cast = new Cast({ physics, scene: new THREE.Scene(), now: () => time });
  const run = (secs) => {
    for (let i = 0; i < secs * 60; i++) {
      cast.step(1 / 60);
      physics.world.step();
      time += 1 / 60;
      cast.update(1 / 60);
    }
  };
  physics.world.step();
  return { physics, cast, run };
}
const ground = (x, z) => new THREE.Vector3(x, heightAt(x, z), z);

it('a raider walks where its brain points it and stays on the ground', async () => {
  const { cast, run } = await setup();
  const r = cast.spawn('raider', ground(-30, 100));
  cast.brains.raider = (c) => c.desired.set(0, 0, -KINDS.raider.speed);
  run(3);
  expect(r.pos.z).toBeLessThan(100 - 7);
  expect(Math.abs(r.pos.y - heightAt(r.pos.x, r.pos.z))).toBeLessThan(0.15);
  expect(r.grounded).toBe(true);
  // it faces the way it walks (-z is heading ±pi)
  expect(Math.abs(Math.abs(r.heading) - Math.PI)).toBeLessThan(0.2);
});

it('golems shrug off fire and lightning but spikes hurt them double', async () => {
  const { cast } = await setup();
  const g = cast.spawn('golem', ground(-30, 100));
  g.damage(100, { type: 'fire' });
  expect(g.hp).toBeCloseTo(KINDS.golem.hp - 30);
  g.damage(100, { type: 'lightning' });
  expect(g.hp).toBeCloseTo(KINDS.golem.hp - 60);
  g.damage(50, { type: 'spikes' });
  expect(g.hp).toBeCloseTo(KINDS.golem.hp - 160);
});

it('a hexer shield soaks damage before health', async () => {
  const { cast } = await setup();
  const r = cast.spawn('raider', ground(-30, 100));
  r.shield = 40;
  r.shieldTime = 8;
  r.damage(30);
  expect(r.hp).toBe(KINDS.raider.hp);
  r.damage(30);
  expect(r.hp).toBe(KINDS.raider.hp - 20);
});

it('a blast throws a character up and away; it lands again', async () => {
  const { cast, run } = await setup();
  const r = cast.spawn('villager', ground(-30, 100));
  run(0.2);
  r.damage(1, { push: new THREE.Vector3(6, 7, 0), type: 'fire' });
  run(0.3);
  expect(r.pos.y).toBeGreaterThan(heightAt(r.pos.x, r.pos.z) + 0.8);
  run(3);
  expect(r.grounded).toBe(true);
  expect(r.pos.x).toBeGreaterThan(-30 + 3);
});

it('death swaps the body for an 11-part jointed ragdoll that falls and comes to rest on the ground', async () => {
  const { physics, cast, run } = await setup();
  const deaths = [];
  cast.onDeath = (c) => deaths.push(c);
  const r = cast.spawn('raider', ground(-30, 100));
  run(0.1);
  const bodies = physics.world.bodies.len();
  r.damage(999, { push: new THREE.Vector3(0, 3, 4) });
  expect(r.alive).toBe(false);
  expect(deaths).toEqual([r]);
  expect(cast.list).not.toContain(r);
  expect(cast.ragdolls).toHaveLength(1);
  const rag = cast.ragdolls[0];
  expect(rag.parts).toHaveLength(SEG_NAMES.length);
  expect(rag.joints).toHaveLength(SEG_NAMES.length - 1);
  expect(physics.world.bodies.len()).toBe(bodies - 1 + SEG_NAMES.length);
  run(4);
  const p = rag.position;
  expect(p.y).toBeGreaterThan(heightAt(p.x, p.z) - 0.2);
  expect(p.y).toBeLessThan(heightAt(p.x, p.z) + 0.8);
  // joints hold the body together
  const head = rag.parts.find((q) => q.name === 'head').body.translation();
  const pelvis = rag.parts.find((q) => q.name === 'pelvis').body.translation();
  expect(Math.hypot(head.x - pelvis.x, head.y - pelvis.y, head.z - pelvis.z)).toBeLessThan(1.2);
});

it('at most 12 ragdolls stay; older ones sink away, and all fade after 30 s', async () => {
  const { physics, cast, run } = await setup();
  for (let i = 0; i < 15; i++) cast.spawn('goblin', ground(-40 + i * 3, 100)).damage(999);
  const fading = () => cast.ragdolls.filter((r) => r.fade >= 0).length;
  expect(cast.ragdolls.length - fading()).toBe(RAGDOLL.max);
  run(RAGDOLL.fadeTime + 0.5);
  expect(cast.ragdolls).toHaveLength(RAGDOLL.max);
  run(RAGDOLL.life);
  expect(cast.ragdolls).toHaveLength(0);
  // only the terrain's fixed body is left
  expect(physics.world.bodies.len()).toBeLessThanOrEqual(2);
});

it('a shot-down bat drops as one body', async () => {
  const { cast, run } = await setup();
  const b = cast.spawn('bat', ground(-30, 100).add(new THREE.Vector3(0, 5, 0)));
  b.damage(999);
  expect(cast.ragdolls[0].parts).toHaveLength(1);
  run(3);
  const p = cast.ragdolls[0].position;
  expect(p.y).toBeLessThan(heightAt(p.x, p.z) + 0.6);
});

it('a golem made after upgradeCreatureMaterials wears the rock surface; with no assets it does not', async () => {
  const { cast } = await setup();
  const torsoMat = (c) => c.seg.torso.visual.children[0].material;
  upgradeCreatureMaterials(NO_ASSETS);
  const plain = cast.spawn('golem', ground(10, 40));
  expect(torsoMat(plain).userData.tri?.uTriNormal?.value ?? null).toBeNull();
  const rock = { map: new THREE.Texture(), normalMap: new THREE.Texture(), roughnessMap: new THREE.Texture() };
  upgradeCreatureMaterials({ ...NO_ASSETS, tex: (slot) => (slot === 'rock' ? rock : null) });
  const stony = cast.spawn('golem', ground(14, 40));
  expect(torsoMat(stony).userData.tri.uTriNormal.value).toBe(rock.normalMap);
  expect(torsoMat(stony).map).toBe(rock.map);
  // rougher stones: the torso is a displaced icosahedron, not today's dodecahedron
  expect(stony.seg.torso.visual.children[0].geometry.type).not.toBe('DodecahedronGeometry');
  upgradeCreatureMaterials(NO_ASSETS);
  const again = cast.spawn('golem', ground(18, 40));
  expect(torsoMat(again).userData.tri?.uTriNormal?.value ?? null).toBeNull();
});
