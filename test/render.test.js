import { it, expect } from 'vitest';
import * as THREE from 'three';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { skipCutoutsInAO } from '../src/render.js';

it('the AO pre-pass leaves out cut-out (alphaTest) materials such as leaf cards, and puts them back after', () => {
  const scene = new THREE.Scene();
  const box = new THREE.BoxGeometry();
  const wall = new THREE.Mesh(box, new THREE.MeshStandardMaterial());
  const leaves = new THREE.Mesh(box, new THREE.MeshStandardMaterial({ alphaTest: 0.5 }));
  const mixed = new THREE.Mesh(box, [new THREE.MeshStandardMaterial(), new THREE.MeshStandardMaterial({ alphaTest: 0.5 })]);
  const hidden = new THREE.Mesh(box, new THREE.MeshStandardMaterial({ alphaTest: 0.5 }));
  hidden.visible = false;
  const dots = new THREE.Points(box, new THREE.PointsMaterial());
  scene.add(wall, leaves, mixed, hidden, dots);
  const gtao = skipCutoutsInAO(new GTAOPass(scene, new THREE.PerspectiveCamera(), 8, 8));
  gtao._overrideVisibility();
  expect([wall.visible, leaves.visible, mixed.visible, hidden.visible, dots.visible]).toEqual([true, false, false, false, false]);
  gtao._restoreVisibility();
  expect([wall.visible, leaves.visible, mixed.visible, hidden.visible, dots.visible]).toEqual([true, true, true, false, true]);
});
