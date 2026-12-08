import { it, expect } from 'vitest';
import * as THREE from 'three';
import { applySurface, upgradeBuildingMaterials, upgradeGround, upgradeMountains } from '../src/surfaces.js';
import { buildingMaterials } from '../src/buildings.js';
import { triplanar } from '../src/textures.js';
// canvas painting needs a browser: stand-in textures, real triplanar
const textures = { triplanar, stoneTexture: () => new THREE.Texture(), plankTexture: () => new THREE.Texture() };

const set = (normal = true) => ({ map: new THREE.Texture(), normalMap: normal ? new THREE.Texture() : null, roughnessMap: new THREE.Texture() });
const assetsWith = (slots) => ({ tex: (s) => slots[s] ?? null });

it('applySurface with no set changes nothing', () => {
  const mat = new THREE.MeshStandardMaterial();
  const before = mat.map;
  expect(applySurface(mat, null)).toBe(false);
  expect(mat.map).toBe(before);
  expect(mat.userData.tri).toBeUndefined();
});

it('applySurface puts the colour map on the material and the normal and roughness maps in its triplanar sampler', () => {
  const mat = new THREE.MeshStandardMaterial();
  const s = set();
  expect(applySurface(mat, s, { scale: 0.5 })).toBe(true);
  expect(mat.map).toBe(s.map);
  expect(mat.userData.tri.uTriNormal.value).toBe(s.normalMap);
  expect(mat.userData.tri.uTriRough.value).toBe(s.roughnessMap);
  expect(mat.customProgramCacheKey()).toContain('n1');
  expect(mat.customProgramCacheKey()).toContain('r1');
});

it('a set with no normal map keeps the brightness bump', () => {
  const mat = new THREE.MeshStandardMaterial();
  applySurface(mat, set(false));
  expect(mat.customProgramCacheKey()).not.toContain('n1');
  expect(mat.userData.tri.uTriNormal.value).toBeNull();
});

it('upgradeBuildingMaterials changes only the materials whose sets loaded', () => {
  const mats = buildingMaterials(textures);
  const stoneMap = mats.stone.map;
  const p = set();
  upgradeBuildingMaterials(assetsWith({ plaster: p }), textures);
  expect(mats.plaster.map).toBe(p.map);
  expect(mats.stone.map).toBe(stoneMap);
});

it('with no downloaded art the building materials keep their canvas textures', () => {
  const mats = buildingMaterials(textures);
  const before = Object.fromEntries(Object.entries(mats).map(([k, m]) => [k, m.map]));
  upgradeBuildingMaterials(assetsWith({}), textures);
  for (const [k, m] of Object.entries(mats)) expect(m.map).toBe(before[k]);
});

it('upgradeGround blends grass and mud when both load, and leaves the ground alone otherwise', () => {
  const g = new THREE.MeshStandardMaterial({ map: new THREE.Texture() });
  const before = g.map;
  expect(upgradeGround(g, assetsWith({ grass: set() }))).toBe(false);
  expect(g.map).toBe(before);
  const grass = set();
  expect(upgradeGround(g, assetsWith({ grass, mud: set() }))).toBe(true);
  expect(g.map).toBe(grass.map);
  expect(g.userData.ground.uMud.value).toBeTruthy();
});

it('upgradeMountains puts the rock photo on the mountains, keeping their vertex shading as brightness', () => {
  const mountains = () => {
    const g = new THREE.BoxGeometry(10, 10, 10);
    const n = g.getAttribute('position').count;
    g.setAttribute('color', new THREE.Float32BufferAttribute(new Array(n).fill([0.1, 0.2, 0.3]).flat(), 3));
    return new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true }));
  };
  const plain = mountains();
  expect(upgradeMountains(plain, assetsWith({}))).toBe(false);
  expect(plain.material.map).toBeNull();
  const rock = set();
  const m = mountains();
  expect(upgradeMountains(m, assetsWith({ rock }))).toBe(true);
  expect(m.material.map).toBe(rock.map);
  expect(m.material.userData.tri.uTriNormal.value).toBe(rock.normalMap);
  expect(m.material.userData.tri.uTriTintRef.value).toBeCloseTo(0.2, 5);
  expect(upgradeMountains(null, assetsWith({ rock }))).toBe(false);
});
