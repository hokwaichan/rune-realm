import { it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { BONES, HEIGHT, makePerson, clipFor, BoneFollower, findBone } from '../src/humans.js';
import { Cast } from '../src/characters.js';
import { createPhysics } from '../src/physics.js';
import { createTerrainCollider, heightAt } from '../src/terrain.js';

/** A Mixamo-like rig in centimetres, T-pose, skinned to one 178 cm box. */
function rig(prefix = 'mixamorig:', { hips = true } = {}) {
  const bones = [];
  const B = (n, x, y, z, parent) => {
    const b = new THREE.Bone();
    b.name = prefix + n;
    b.position.set(x, y, z);
    parent?.add(b);
    bones.push(b);
    return b;
  };
  const h = B(hips ? 'Hips' : 'Pelvis', 0, 95, 0);
  const spine = B('Spine', 0, 10, 0, h);
  const spine1 = B('Spine1', 0, 12, 0, spine);
  const spine2 = B('Spine2', 0, 12, 0, spine1);
  const neck = B('Neck', 0, 14, 0, spine2);
  const head = B('Head', 0, 10, 0, neck);
  B('HeadTop_End', 0, 20, 0, head);
  for (const [side, s] of [['Left', 1], ['Right', -1]]) {
    const sh = B(`${side}Shoulder`, s * 8, 10, 0, spine2);
    const arm = B(`${side}Arm`, s * 12, 0, 0, sh);
    const fore = B(`${side}ForeArm`, s * 28, 0, 0, arm);
    B(`${side}Hand`, s * 26, 0, 0, fore);
    const up = B(`${side}UpLeg`, s * 10, -5, 0, h);
    const leg = B(`${side}Leg`, 0, -42, 0, up);
    B(`${side}Foot`, 0, -42, 0, leg);
  }
  const geom = new THREE.BoxGeometry(40, 178, 20).translate(0, 89, 0);
  const n = geom.getAttribute('position').count;
  geom.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Array(n * 4).fill(0), 4));
  geom.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Array(n).fill([1, 0, 0, 0]).flat(), 4));
  const mesh = new THREE.SkinnedMesh(geom, new THREE.MeshStandardMaterial());
  mesh.add(h);
  mesh.bind(new THREE.Skeleton(bones));
  const scene = new THREE.Group();
  scene.add(mesh);
  return { scene, animations: [] };
}

/** One second of idle: Spine1 rocks a little. */
function idleClip(prefix = 'mixamorig:') {
  const a = new THREE.Quaternion();
  const b = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.2);
  return new THREE.AnimationClip('idle', 1, [
    new THREE.QuaternionKeyframeTrack(`${prefix}Spine1.quaternion`, [0, 0.5, 1], [...a.toArray(), ...b.toArray(), ...a.toArray()]),
  ]);
}

const height = (o) => {
  o.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(o, true);
  return box.max.y - box.min.y;
};

it('a cm-scale model is normalised to 1.78 m × scale', () => {
  const p = makePerson(rig(), 'villager', 1);
  expect(height(p.root)).toBeCloseTo(HEIGHT.default, 2);
  const small = makePerson(rig(), 'goblin', 0.72);
  expect(height(small.root)).toBeCloseTo(HEIGHT.goblin * 0.72, 2);
  // feet on the ground
  p.root.updateMatrixWorld(true);
  expect(new THREE.Box3().setFromObject(p.root, true).min.y).toBeCloseTo(0, 3);
});

it('bones are found with any mixamorig prefix', () => {
  for (const prefix of ['mixamorig', 'mixamorig:', 'mixamorig_', '']) {
    const p = makePerson(rig(prefix), 'raider', 1);
    expect(p).not.toBeNull();
    for (const [seg, name] of Object.entries(BONES)) {
      expect(p.bones[seg], `${prefix}${name}`).toBeTruthy();
      expect(p.bones[seg].name.endsWith(name)).toBe(true);
    }
    expect(findBone(p.root, 'RightHand')).toBeTruthy();
  }
});

it('makePerson returns null for a model with no Hips', () => {
  expect(makePerson(rig('mixamorig:', { hips: false }), 'villager', 1)).toBeNull();
  expect(makePerson(null, 'villager', 1)).toBeNull();
});

it('clipFor maps actions and speeds; a missing clip falls back to idle', () => {
  const c = (action, speed = 0, stagger = 0) => ({ action, stagger, vel: new THREE.Vector3(speed, 0, 0) });
  expect(clipFor(c('idle'))).toBe('idle');
  expect(clipFor(c('walk', 1.2))).toBe('walk');
  expect(clipFor(c('walk', 4))).toBe('run');
  expect(clipFor(c('walk', 0.1))).toBe('idle');
  expect(clipFor(c('swing'))).toBe('slash');
  expect(clipFor(c('slam'))).toBe('slash');
  for (const a of ['draw', 'cast', 'cower', 'talk', 'work', 'climb']) expect(clipFor(c(a))).toBe(a);
  expect(clipFor(c('flee', 5))).toBe('run');
  expect(clipFor(c('swing', 0, 0.4))).toBe('hit');
  const only = (names) => (n) => names.includes(n);
  expect(clipFor(c('cower'), only(['idle', 'walk']))).toBe('idle');
  expect(clipFor(c('cower'), only([]))).toBeNull();
});

it('a person plays clips with any track prefix, and falls back to idle', () => {
  const clips = { idle: idleClip('mixamorig') };
  const p = makePerson(rig('mixamorig:'), 'villager', 1, (n) => clips[n] ?? null);
  expect(p.play('cower')).toBe('idle');
  const spine1 = p.bones.torso;
  const before = spine1.quaternion.clone();
  p.mixer.update(0.5);
  expect(spine1.quaternion.angleTo(before)).toBeGreaterThan(0.05);
  expect(makePerson(rig(), 'villager', 1, () => null).play('idle')).toBeNull();
});

it('BoneFollower keeps each mapped bone at its segment × offset after the segment moves', () => {
  const p = makePerson(rig(), 'villager', 1);
  p.root.updateMatrixWorld(true);
  const seg = {};
  for (const name of Object.keys(BONES)) {
    const v = new THREE.Object3D();
    v.matrixAutoUpdate = false;
    v.matrix.copy(p.bones[name].matrixWorld).multiply(new THREE.Matrix4().makeTranslation(0.01, 0.02, 0)); // a little off the bone
    seg[name] = v;
  }
  const f = new BoneFollower(p.bones, seg);
  const offsets = Object.fromEntries(Object.keys(BONES).map((n) => [n, seg[n].matrix.clone().invert().multiply(p.bones[n].matrixWorld)]));
  const move = new THREE.Matrix4().compose(new THREE.Vector3(1, 0, 0), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 6), new THREE.Vector3(1, 1, 1));
  for (const n of ['lArmR', 'uLegL', 'torso']) seg[n].matrix.premultiply(move);
  f.update();
  for (const n of Object.keys(BONES)) {
    const want = seg[n].matrix.clone().multiply(offsets[n]);
    const got = p.bones[n].matrixWorld;
    for (let i = 0; i < 16; i++) expect(got.elements[i]).toBeCloseTo(want.elements[i], 4);
  }
});

it('a raider with a model dies mid-swing: ragdoll parts start where the bones were, and the axe stays on the RightHand bone', async () => {
  const physics = await createPhysics();
  createTerrainCollider(physics);
  const scene = new THREE.Scene();
  const clips = { idle: idleClip(), walk: idleClip(), slash: idleClip() };
  const assets = { person: () => rig(), clip: (n) => clips[n] ?? null };
  const cast = new Cast({ physics, scene, assets });
  const pos = new THREE.Vector3(0, heightAt(0, 40), 40);
  const c = cast.spawn('raider', pos, { scale: 1 });
  expect(c.person).toBeTruthy();
  expect(Object.values(c.seg).every((s) => s.visual.visible === false)).toBe(true);
  const axe = [];
  c.person.root.traverse((o) => o.userData.gear === 'hand' && axe.push(o));
  expect(axe.length).toBeGreaterThan(0);
  expect(axe.every((o) => o.parent.name.endsWith('RightHand'))).toBe(true);

  c.action = 'swing';
  c.attackT = 0.5;
  for (let i = 0; i < 10; i++) c.update(1 / 60);
  c.root.updateMatrixWorld(true);
  const was = Object.fromEntries(Object.keys(BONES).map((n) => [n, c.person.bones[n].getWorldPosition(new THREE.Vector3())]));
  c.damage(9999);
  const rag = cast.ragdolls[0];
  expect(rag).toBeTruthy();
  for (const part of rag.parts) {
    const at = new THREE.Vector3().setFromMatrixPosition(part.visual.matrix);
    expect(at.distanceTo(was[part.name]), part.name).toBeLessThan(1e-3);
  }
  // the model moved into the scene and still carries the axe
  expect(c.person.root.parent).toBe(scene);
  expect(axe.every((o) => o.parent.name.endsWith('RightHand'))).toBe(true);
  // a step later the bones are still on their parts
  physics.world.step();
  cast.update(1 / 60);
  for (const part of rag.parts) {
    const at = new THREE.Vector3().setFromMatrixPosition(part.visual.matrix);
    expect(c.person.bones[part.name].getWorldPosition(new THREE.Vector3()).distanceTo(at), part.name).toBeLessThan(1e-3);
  }
  cast.clear();
  expect(c.person.root.parent).toBeNull();
});

it("a Cast without assets builds today's visible segmented bodies", async () => {
  const physics = await createPhysics();
  const cast = new Cast({ physics, scene: new THREE.Scene() });
  const c = cast.spawn('raider', new THREE.Vector3(0, 5, 0));
  expect(c.person).toBeFalsy();
  expect(Object.values(c.seg).every((s) => s.visual.visible)).toBe(true);
  const gear = [];
  c.root.traverse((o) => o.userData.gear && gear.push(o));
  expect(gear.length).toBeGreaterThan(0);
  expect(gear.every((o) => Object.values(c.seg).some((s) => s.visual === o.parent))).toBe(true);
});

it("a model whose idle or walk clip is missing is not worn: today's segmented body shows, never a T-pose", async () => {
  const physics = await createPhysics();
  for (const have of [['walk', 'slash'], ['idle', 'slash'], []]) {
    const clips = Object.fromEntries(have.map((n) => [n, idleClip()]));
    const cast = new Cast({ physics, scene: new THREE.Scene(), assets: { person: () => rig(), clip: (n) => clips[n] ?? null } });
    const c = cast.spawn('raider', new THREE.Vector3(0, 5, 0));
    expect(c.person, have.join('+')).toBeFalsy();
    expect(Object.values(c.seg).every((s) => s.visual.visible)).toBe(true);
  }
});

it('each source model is measured once: later people from it skip the skinned bounding-box pass', () => {
  const src = rig();
  const first = makePerson(src, 'raider', 1);
  const spy = vi.spyOn(THREE.Box3.prototype, 'setFromObject');
  const second = makePerson(src, 'raider', 1);
  expect(spy).not.toHaveBeenCalled();
  spy.mockRestore();
  expect(height(second.root)).toBeCloseTo(height(first.root), 5);
  second.root.updateMatrixWorld(true);
  expect(new THREE.Box3().setFromObject(second.root, true).min.y).toBeCloseTo(0, 4);
  // another kind from the same model gets its own height
  expect(height(makePerson(src, 'goblin', 0.72).root)).toBeCloseTo(HEIGHT.goblin * 0.72, 2);
});

it("a person's bone data is freed when they are cleared, alive or as a ragdoll", async () => {
  const physics = await createPhysics();
  createTerrainCollider(physics);
  const clips = { idle: idleClip(), walk: idleClip() };
  const cast = new Cast({ physics, scene: new THREE.Scene(), assets: { person: () => rig(), clip: (n) => clips[n] ?? null } });
  const skeletonOf = (c) => {
    let s = null;
    c.person.root.traverse((o) => o.isSkinnedMesh && (s = o.skeleton));
    return s;
  };
  const alive = cast.spawn('raider', new THREE.Vector3(0, heightAt(0, 40), 40));
  const dead = cast.spawn('raider', new THREE.Vector3(3, heightAt(3, 40), 40));
  const spies = [alive, dead].map((c) => vi.spyOn(skeletonOf(c), 'dispose'));
  dead.damage(9999);
  expect(spies[1]).not.toHaveBeenCalled(); // the ragdoll still shows it
  cast.clear();
  expect(spies[0]).toHaveBeenCalledTimes(1);
  expect(spies[1]).toHaveBeenCalledTimes(1);
});
