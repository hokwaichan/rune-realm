// Realistic trees from ez-tree (MIT; it brings its own bark and leaf textures). A few shapes are grown once,
// flattened into plain geometry one unit tall, and drawn many times as instances by world.js.
// Loaded lazily (the package embeds ~4 MB of textures), after the essentials are in.
import * as THREE from 'three';
import { Tree } from '@dgreenheck/ez-tree';

const PRESETS = [['pine', 'Pine Medium'], ['broad', 'Oak Medium']];

/** ez-tree's Phong materials as Standard ones, so the sky's image-based light reaches the trees too. */
function standard(m, leaves) {
  return new THREE.MeshStandardMaterial({
    map: m.map ?? null,
    normalMap: m.normalMap ?? null,
    color: m.color ? m.color.clone() : new THREE.Color(0xffffff),
    roughness: leaves ? 0.75 : 0.95,
    alphaTest: leaves ? Math.max(0.5, m.alphaTest || 0) : 0,
    side: leaves ? THREE.DoubleSide : THREE.FrontSide,
  });
}

/**
 * Three pines and three broadleaf trees. 'low' detail: two branch levels, half the leaves and coarser
 * branches (for the laptop setting). Each geometry is in tree space scaled so the whole tree is 1 tall, base at 0.
 */
export function buildTreeVariants({ detail = 'low', seeds = [1, 2, 3] } = {}) {
  const out = [];
  for (const [kind, preset] of PRESETS) {
    for (const seed of seeds) {
      const t = new Tree();
      t.loadPreset(preset);
      t.options.seed = seed;
      if (detail === 'low') {
        const b = t.options.branch;
        b.levels = Math.min(2, b.levels);
        for (const k of Object.keys(b.sections)) b.sections[k] = Math.max(3, Math.ceil(b.sections[k] * 0.6));
        for (const k of Object.keys(b.segments)) b.segments[k] = Math.max(3, Math.ceil(b.segments[k] * 0.7));
        t.options.leaves.count = Math.max(1, Math.ceil(t.options.leaves.count / 2));
      }
      t.generate();
      t.updateMatrixWorld(true);
      const branches = t.branchesMesh.geometry.clone().applyMatrix4(t.branchesMesh.matrixWorld);
      const leaves = t.leavesMesh.geometry.clone().applyMatrix4(t.leavesMesh.matrixWorld);
      const box = new THREE.Box3().setFromBufferAttribute(branches.attributes.position);
      box.union(new THREE.Box3().setFromBufferAttribute(leaves.attributes.position));
      const k = 1 / Math.max(1e-6, box.max.y - box.min.y);
      for (const g of [branches, leaves]) {
        g.translate(0, -box.min.y, 0).scale(k, k, k);
        g.computeBoundingSphere();
      }
      out.push({
        kind,
        branches,
        leaves,
        height: 1,
        barkMaterial: standard(t.branchesMesh.material, false),
        leafMaterial: standard(t.leavesMesh.material, true),
      });
      t.branchesMesh.geometry.dispose();
      t.leavesMesh.geometry.dispose();
    }
  }
  return out;
}
