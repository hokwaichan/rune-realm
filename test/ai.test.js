import { it, expect, beforeAll } from 'vitest';
import * as THREE from 'three';
import { routeVia, makeBrains } from '../src/ai.js';
import { Cast } from '../src/characters.js';
import { Village } from '../src/village.js';
import { Projectiles } from '../src/projectiles.js';
import { createPhysics } from '../src/physics.js';
import { createTerrainCollider, heightAt } from '../src/terrain.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);

it('routeVia sends walkers over the bridge when the target is across the river', () => {
  const fort = V(0, 4, -50);
  const town = V(-15, 4, 50);
  expect(routeVia(fort, town).z).toBeCloseTo(-13); // first to the south end
  expect(routeVia(V(0.5, 4, -13), town).z).toBeCloseTo(13); // at the south end: across
  expect(routeVia(V(0, 4, 5), town).z).toBeCloseTo(13); // on the deck: off the north end
  expect(routeVia(V(0, 4, 20), town)).toBe(town); // same side: straight there
  expect(routeVia(V(-30, 4, 40), V(-20, 4, 60))).toEqual(V(-20, 4, 60));
});

let world;
beforeAll(async () => {
  const physics = await createPhysics();
  createTerrainCollider(physics);
  const scene = new THREE.Scene();
  const village = new Village({ physics, scene });
  let time = 0;
  const hurts = [];
  const player = {
    pos: V(200, 4, 200), // far away unless a test moves it
    get chest() { return this.pos.clone().setY(this.pos.y + 1.3); },
    radius: 0.35,
    alive: () => true,
    hurt: (dmg, from, push, extra) => hurts.push({ dmg, extra }),
    segment(a, b) { a.copy(this.pos).setY(this.pos.y + 0.35); b.copy(this.pos).setY(this.pos.y + 1.45); },
  };
  const projectiles = new Projectiles({ physics, scene, player });
  const ctx = {
    player, village, projectiles, blasts: [], time: () => time,
    los: (from, to, ex, skip) => {
      const d = to.clone().sub(from);
      const len = d.length();
      const hit = physics.world.castRay(new physics.RAPIER.Ray(from, d.normalize()), len - 0.4, true, undefined, undefined, ex, undefined, skip ? (c) => c.userData?.building !== skip : undefined);
      return !hit;
    },
  };
  const cast = new Cast({ physics, scene, now: () => time });
  ctx.cast = cast;
  cast.brains = makeBrains(ctx);
  const run = (secs, until = () => false) => {
    for (let i = 0; i < secs * 60; i++) {
      cast.step(1 / 60);
      physics.world.step();
      time += 1 / 60;
      cast.update(1 / 60);
      projectiles.update(1 / 60);
      for (const b of village.buildings) b.update(1 / 60);
      if (until()) return true;
    }
    return false;
  };
  physics.world.step();
  world = { physics, village, cast, run, player, hurts, ctx, projectiles };
});

it('a raider marches out of the fort, over the bridge, and starts wrecking a house', () => {
  const { cast, village, run } = world;
  const r = cast.spawn('raider', village.raiderSpawn.clone());
  const before = village.rubble();
  const reached = run(60, () => r.pos.z > 25);
  expect(reached).toBe(true);
  run(25, () => village.rubble() > before);
  expect(village.rubble()).toBeGreaterThan(before);
  r.damage(999);
}, 20000); // long march simulation: slow when every test file runs in parallel

it('villagers flee from a raider and keep their distance', () => {
  const { cast, village, run } = world;
  const home = village.buildings.find((b) => b.name === 'Bakery');
  const v = cast.spawn('villager', V(4, heightAt(4, 58), 58), { home, trade: 'bakery' });
  run(0.5);
  const r = cast.spawn('raider', V(4, heightAt(4, 50), 50));
  r.brain.target = { kind: 'house', pos: V(200, 4, -200), ref: village.buildings[0], reach: 1 }; // busy elsewhere
  r.brain.retarget = 99;
  r.desired.set(0, 0, 0);
  run(0.6);
  expect(v.action).toBe('flee');
  run(3);
  expect(v.pos.distanceTo(r.pos)).toBeGreaterThan(9);
  r.damage(999);
  v.damage(999);
});

it('an archer takes a tower, climbs it, and shoots at the player from the top', () => {
  const { cast, village, run, player, hurts } = world;
  const tower = village.perches.find((p) => p.b.name === 'Watchtower');
  const a = cast.spawn('archer', tower.base.clone().add(V(4, 0, 4)));
  player.pos.set(tower.pos.x + 8, heightAt(tower.pos.x + 8, tower.pos.z + 18), tower.pos.z + 18);
  const up = run(12, () => a.brain.perched);
  expect(up).toBeTruthy();
  expect(a.pos.y).toBeGreaterThan(tower.base.y + 6);
  hurts.length = 0;
  run(8);
  expect(hurts.length).toBeGreaterThan(0); // standing still, the arrows land
  expect(a.pos.y).toBeGreaterThan(tower.base.y + 6); // still up there
  a.damage(999);
  player.pos.set(200, 4, 200);
});

it('a hexer wards a hurt ally with a shield', () => {
  const { cast, run, player } = world;
  player.pos.set(-40, heightAt(-40, 70), 70);
  const h = cast.spawn('hexer', V(-40, heightAt(-40, 95), 95));
  const r = cast.spawn('raider', V(-38, heightAt(-38, 95), 95));
  r.hp = 20;
  run(5, () => r.shield > 0);
  expect(r.shield).toBeGreaterThan(0);
  h.damage(999);
  r.damage(999);
  player.pos.set(200, 4, 200);
});
