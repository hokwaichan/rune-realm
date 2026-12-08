import { it, expect } from 'vitest';
import * as THREE from 'three';
import { sunAzimuthFromEquirect, applySky, horizonColor } from '../src/sky.js';
import { QUALITY } from '../src/render.js';

// A 64×32 RGBA float "sky": dim everywhere, one bright texel; row 0 is the top of the image.
function sky(col, row, w = 64, h = 32) {
  const data = new Float32Array(w * h * 4).fill(0.2);
  const i = (row * w + col) * 4;
  data[i] = data[i + 1] = data[i + 2] = 50;
  return { data, w, h };
}

it('the sun azimuth follows three.js equirect mapping: u = 0.25 is −π/2, u = 0.75 is +π/2', () => {
  const a = sky(16, 8);
  expect(sunAzimuthFromEquirect(a.data, a.w, a.h, 4)).toBeCloseTo(-Math.PI / 2, 1);
  const b = sky(48, 4);
  expect(sunAzimuthFromEquirect(b.data, b.w, b.h, 4)).toBeCloseTo(Math.PI / 2, 1);
});

it('a bright spot below the horizon (a reflection) is not taken for the sun', () => {
  const s = sky(48, 4);
  const i = (28 * 64 + 16) * 4;
  s.data[i] = s.data[i + 1] = s.data[i + 2] = 500;
  expect(sunAzimuthFromEquirect(s.data, s.w, s.h, 4)).toBeCloseTo(Math.PI / 2, 1);
});

it('half-float data is read too', () => {
  const s = sky(16, 8);
  const half = new Uint16Array(s.data.length);
  for (let i = 0; i < half.length; i++) half[i] = THREE.DataUtils.toHalfFloat(s.data[i]);
  expect(sunAzimuthFromEquirect(half, s.w, s.h, 4)).toBeCloseTo(-Math.PI / 2, 1);
});

it('the horizon colour is the mean of the middle rows', () => {
  const s = sky(0, 0);
  const c = horizonColor(s.data, s.w, s.h, 4);
  expect(c.r).toBeCloseTo(0.2, 3);
});

it('with no sky file nothing changes', () => {
  const scene = new THREE.Scene();
  const world = { sky: new THREE.Object3D() };
  expect(applySky(scene, null, null, new THREE.Vector3(1, 1, 0), world)).toBe(false);
  expect(world.sky.visible).toBe(true);
  expect(scene.background).toBeNull();
});

it('ambient occlusion is a high-quality effect only', () => {
  expect(QUALITY.laptop.ao).toBe(false);
  expect(QUALITY.high.ao).toBe(true);
  expect(QUALITY.laptop.texRes).toBe('1k');
  expect(QUALITY.high.texRes).toBe('2k');
  expect(QUALITY.high.grassDensity).toBeGreaterThan(QUALITY.laptop.grassDensity);
});
