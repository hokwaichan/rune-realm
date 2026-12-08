// Rigged people (Mixamo models) on top of the segmented bodies in characters.js. The segmented rig
// still exists, hidden: it drives the ragdoll when someone dies, and the model's bones follow it.
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';

/** Segment of the hidden rig → Mixamo bone. */
export const BONES = {
  pelvis: 'Hips', torso: 'Spine1', head: 'Head',
  uArmL: 'LeftArm', lArmL: 'LeftForeArm', uArmR: 'RightArm', lArmR: 'RightForeArm',
  uLegL: 'LeftUpLeg', lLegL: 'LeftLeg', uLegR: 'RightUpLeg', lLegR: 'RightLeg',
};
// further bones the posing needs (ends of limbs, the neck, the top of the head)
const EXTRA = { handL: 'LeftHand', handR: 'RightHand', footL: 'LeftFoot', footR: 'RightFoot', neck: 'Neck', headTop: 'HeadTop_End' };

/** Where each kind of gear is carried on a model. */
export const GEAR_BONE = { hand: 'RightHand', offhand: 'LeftHand', back: 'Spine2', head: 'Head' };

/** Which model files each kind of character may wear (assets.person keys). */
export const PEOPLE = { villager: ['villagerA', 'villagerB'], raider: ['raider'], archer: ['archer'], hexer: ['hexer'], goblin: ['goblin'] };

/** Model height in metres before the character's own scale (the goblin is small through its kind scale). */
export const HEIGHT = { default: 1.78, goblin: 1.78 };

const strip = (name) => name.replace(/^mixamorig\d*[:_]?/i, '');

/** The first object under `root` whose name, without a mixamorig prefix, is `name`. */
export function findBone(root, name) {
  const want = strip(name);
  let out = null;
  root.traverse((o) => {
    if (!out && strip(o.name) === want) out = o;
  });
  return out;
}

/**
 * A clone of a rigged model, `HEIGHT × scale` tall with its feet at 0, its bones by segment, and an
 * animation mixer. `clips(name)` gives AnimationClips (assets.clip). Null when the model has no Hips bone.
 */
/** source scene → `${kind}:${scale}` → { k: scale factor, dy: feet offset } (see makePerson) */
const FITS = new WeakMap();

export function makePerson(gltf, kind, scale = 1, clips = () => null) {
  const src = gltf?.scene ?? gltf;
  if (!src?.isObject3D) return null;
  const model = cloneSkinned(src);
  const byName = new Map();
  model.traverse((o) => {
    const n = strip(o.name);
    if (n && !byName.has(n)) byName.set(n, o);
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
      if (o.isSkinnedMesh) o.frustumCulled = false; // ragdolls fly far from the bind-pose bounds
    }
  });
  const bones = {};
  for (const [seg, name] of Object.entries({ ...BONES, ...EXTRA })) bones[seg] = byName.get(name) ?? null;
  if (!bones.pelvis) return null;

  // normalise size: centimetre exports and metre exports come out the same height. Skinning every
  // vertex for the box is slow, so it is done once per source model and size, then reused.
  const key = `${kind}:${scale}`;
  let fits = FITS.get(src);
  if (!fits) FITS.set(src, (fits = new Map()));
  let fit = fits.get(key);
  if (!fit) {
    model.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(model, true);
    const h = box.max.y - box.min.y;
    if (!(h > 0)) return null;
    const k = ((HEIGHT[kind] ?? HEIGHT.default) * scale) / h;
    model.scale.multiplyScalar(k);
    model.updateMatrixWorld(true);
    box.setFromObject(model, true);
    model.scale.divideScalar(k);
    fit = { k, dy: box.min.y };
    fits.set(key, fit);
  }
  model.scale.multiplyScalar(fit.k);
  model.position.y -= fit.dy;
  const root = new THREE.Group();
  root.name = `person:${kind}`;
  root.add(model);

  const mixer = new THREE.AnimationMixer(model);
  const actions = new Map();
  let current = null;
  let currentName = null;
  // clips are bound by bone uuid, so any mixamorig prefix (or none) in the clip's track names works
  const action = (name) => {
    if (actions.has(name)) return actions.get(name);
    const clip = clips(name);
    let a = null;
    if (clip) {
      const tracks = [];
      for (const t of clip.tracks) {
        const i = t.name.lastIndexOf('.');
        const bone = byName.get(strip(t.name.slice(0, i)));
        if (!bone) continue;
        const c = t.clone();
        c.name = `${bone.uuid}${t.name.slice(i)}`;
        tracks.push(c);
      }
      if (tracks.length) a = mixer.clipAction(new THREE.AnimationClip(name, clip.duration, tracks));
    }
    actions.set(name, a);
    return a;
  };
  return {
    root,
    model,
    mixer,
    bones,
    has: (name) => !!action(name),
    /** Cross-fade to a clip (idle when it is missing; nothing changes when idle is missing too). Returns what plays. */
    play(name, fade = 0.25) {
      if (name && name === currentName) return name;
      let used = name;
      let a = name ? action(name) : null;
      if (!a && name !== 'idle') {
        used = 'idle';
        a = action('idle');
      }
      if (!a) return currentName;
      if (used === currentName) return used;
      a.reset().setEffectiveTimeScale(1).fadeIn(fade).play();
      current?.fadeOut(fade);
      current = a;
      currentName = used;
      return used;
    },
    /** Playback speed of the current clip (walk and run follow the ground speed). */
    setRate(r) {
      current?.setEffectiveTimeScale(r);
    },
  };
}

/**
 * Clip name for what a character is doing. `has(name)` says which clips exist; a missing one falls
 * back to idle, and null means none of them exist.
 */
export function clipFor(c, has = () => true) {
  let n;
  if (c.stagger > 0) n = 'hit';
  else {
    switch (c.action) {
      case 'swing':
      case 'slam':
        n = 'slash';
        break;
      case 'draw':
      case 'cast':
      case 'cower':
      case 'talk':
      case 'work':
      case 'climb':
        n = c.action;
        break;
      case 'flee':
        n = 'run';
        break;
      default: {
        const v = Math.hypot(c.vel.x, c.vel.z);
        n = v > 2.6 ? 'run' : v > 0.3 ? 'walk' : 'idle';
      }
    }
  }
  if (has(n)) return n;
  return has('idle') ? 'idle' : null;
}

// which bone each segment points along (limbs: their −y; body: their +y)
const LIMB_END = { uArmL: 'lArmL', lArmL: 'handL', uArmR: 'lArmR', lArmR: 'handR', uLegL: 'lLegL', lLegL: 'footL', uLegR: 'lLegR', lLegR: 'footR' };
const BODY_UP = { pelvis: ['pelvis', 'torso'], torso: ['torso', 'neck'], head: ['head', 'headTop'] };

/**
 * Pose the hidden rig like the model: each segment pivot at its bone, limbs pointing (−y) at the
 * next joint, pelvis, torso and head pointing (+y) up the spine, all facing the character's way.
 * `seg` is buildHumanoid's map of {pivot, visual}, in parent-first order.
 */
export function poseSegmentsFromBones(seg, bones) {
  const owner = seg.pelvis.pivot.parent;
  owner.updateMatrixWorld(true);
  const forward = owner.getWorldDirection(new THREE.Vector3());
  const s = owner.getWorldScale(new THREE.Vector3()).x;
  const scl = new THREE.Vector3(s, s, s);
  const p = new THREE.Vector3();
  const q = new THREE.Vector3();
  const x = new THREE.Vector3();
  const y = new THREE.Vector3();
  const z = new THREE.Vector3();
  const W = new THREE.Matrix4();
  const L = new THREE.Matrix4();
  let lastUp = new THREE.Vector3(0, 1, 0);
  for (const name of Object.keys(seg)) {
    const bone = bones[name];
    if (!bone) continue;
    bone.getWorldPosition(p);
    if (LIMB_END[name] && bones[LIMB_END[name]]) {
      bones[LIMB_END[name]].getWorldPosition(q);
      y.subVectors(p, q); // −y toward the next joint
    } else if (BODY_UP[name]) {
      const [a, b] = BODY_UP[name];
      if (bones[a] && bones[b]) {
        bones[a].getWorldPosition(p);
        bones[b].getWorldPosition(q);
        y.subVectors(q, p);
        bone.getWorldPosition(p);
      } else y.copy(lastUp);
    } else continue;
    if (y.lengthSq() < 1e-10) y.copy(lastUp);
    y.normalize();
    if (BODY_UP[name]) lastUp = y.clone();
    z.copy(forward).addScaledVector(y, -forward.dot(y));
    if (z.lengthSq() < 1e-6) z.set(0, 0, 1).addScaledVector(y, -y.z);
    if (z.lengthSq() < 1e-6) z.set(1, 0, 0).addScaledVector(y, -y.x);
    z.normalize();
    x.crossVectors(y, z);
    W.makeBasis(x, y, z).scale(scl).setPosition(p);
    const pivot = seg[name].pivot;
    L.copy(pivot.parent.matrixWorld).invert().multiply(W);
    L.decompose(pivot.position, pivot.quaternion, pivot.scale);
    pivot.updateMatrixWorld(true);
  }
}

/**
 * Keeps a model's bones on the ragdoll: each mapped bone holds the offset it had from its segment
 * visual at the moment of death. Unmapped bones (hands, neck, spine) keep their local pose.
 */
export class BoneFollower {
  constructor(bones, segVisuals, root = null) {
    this.root = root;
    this.links = [];
    for (const [name, vis] of Object.entries(segVisuals)) {
      const bone = bones[name];
      if (!bone || !vis) continue;
      bone.updateWorldMatrix(true, false);
      const offset = vis.matrix.clone().invert().multiply(bone.matrixWorld);
      let depth = 0;
      for (let o = bone.parent; o; o = o.parent) depth++;
      this.links.push({ bone, vis, offset, depth });
    }
    this.links.sort((a, b) => a.depth - b.depth); // parents first
  }

  update() {
    for (const { bone, vis, offset } of this.links) {
      _W.multiplyMatrices(vis.matrix, offset);
      if (bone.parent) {
        bone.parent.updateWorldMatrix(true, false);
        _L.copy(bone.parent.matrixWorld).invert().multiply(_W);
      } else _L.copy(_W);
      _L.decompose(bone.position, bone.quaternion, bone.scale);
      bone.updateMatrix();
      bone.updateWorldMatrix(false, true);
    }
  }

  dispose() {
    if (this.root) disposePerson(this.root);
  }
}

/** Take a person's model out of the scene and free its per-person bone data (geometry is shared, so it stays). */
export function disposePerson(root) {
  root.removeFromParent();
  root.traverse((o) => o.isSkinnedMesh && o.skeleton?.dispose());
}

const _W = new THREE.Matrix4();
const _L = new THREE.Matrix4();
