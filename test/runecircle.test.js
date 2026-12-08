// Rune circles: the glowing magic circles the spells open (drawn in code; no renderer needed here).
import { it, expect } from 'vitest';
import * as THREE from 'three';
import { circleDesign, runeGlyph, RuneCircle, RuneCircles } from '../src/runecircle.js';
import { tickShaders } from '../src/shaders.js';

import { SPELL_ORDER } from '../src/rules.js';

const SPELLS = SPELL_ORDER;

it('every spell has its own four-layer circle, the layers turning opposite ways', () => {
  const colors = new Set();
  const figures = new Set();
  for (const s of SPELLS) {
    const d = circleDesign(s);
    expect(d.layers.length).toBe(4);
    for (let i = 1; i < 4; i++) expect(Math.sign(d.layers[i].spin)).toBe(-Math.sign(d.layers[i - 1].spin));
    expect(d.layers[0].ops.some((o) => o.op === 'runes')).toBe(true); // the rim carries runes
    colors.add(d.color);
    figures.add(JSON.stringify(d.layers[1].ops));
  }
  expect(colors.size).toBe(9);
  expect(figures.size).toBe(9);
});

it('rune glyphs are the same for a seed, differ between seeds and stay inside their cell', () => {
  const a = runeGlyph(3);
  expect(runeGlyph(3)).toEqual(a);
  const shapes = new Set([1, 2, 3, 4, 5, 6, 7, 8].map((s) => JSON.stringify(runeGlyph(s))));
  expect(shapes.size).toBeGreaterThanOrEqual(7);
  for (let s = 0; s < 40; s++) {
    const g = runeGlyph(s);
    expect(g.lines.length).toBeGreaterThanOrEqual(2);
    for (const line of g.lines) for (const [x, y] of line) {
      expect(Math.abs(x)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(y)).toBeLessThanOrEqual(0.6);
    }
  }
});

it('a charge circle shows one layer per stage and lights its rune rim as the stage fills', () => {
  const c = new RuneCircle('fire');
  c.set({ stage: 1, fill: 0.25 });
  expect(c.layers.filter((m) => m.visible).length).toBe(1);
  expect(c.layers[0].material.uniforms.uFill.value).toBeCloseTo(0.25);
  c.set({ stage: 3, fill: 0.5 });
  expect(c.layers.filter((m) => m.visible).length).toBe(3);
  const before = c.layers.map((m) => m.rotation.z);
  c.update(0.5);
  c.layers.forEach((m, i) => expect(m.rotation.z).not.toBeCloseTo(before[i]));
  c.dispose();
});

it('a circle faces the way it is told to', () => {
  const scene = new THREE.Scene();
  const circles = new RuneCircles(scene);
  const dir = new THREE.Vector3(1, 0, 1).normalize();
  const c = circles.spawn('push', { pos: new THREE.Vector3(1, 2, 3), normal: dir, radius: 2 });
  const n = new THREE.Vector3(0, 0, 1).applyQuaternion(c.group.quaternion);
  expect(n.distanceTo(dir)).toBeLessThan(1e-6);
  const g = circles.spawn('spikes', { pos: new THREE.Vector3(), radius: 3 }); // on the ground by default
  expect(new THREE.Vector3(0, 0, 1).applyQuaternion(g.group.quaternion).y).toBeCloseTo(1);
});

it('spawned circles open, fade out and are removed with their shaders released', () => {
  const scene = new THREE.Scene();
  const circles = new RuneCircles(scene);
  const c = circles.spawn('lightning', { pos: new THREE.Vector3(), radius: 2, life: 1 });
  expect(scene.children).toContain(c.group);
  circles.update(0.05);
  const opening = c.group.scale.x;
  circles.update(0.3);
  expect(c.group.scale.x).toBeGreaterThan(opening);
  circles.update(0.5);
  expect(c.fade).toBeLessThan(1);
  const mat = c.layers[0].material;
  circles.update(0.3);
  expect(circles.list.length).toBe(0);
  expect(scene.children).not.toContain(c.group);
  const t = mat.uniforms.uTime.value;
  tickShaders(1);
  expect(mat.uniforms.uTime.value).toBe(t); // no longer ticking
});

it('a delayed circle waits before it appears', () => {
  const scene = new THREE.Scene();
  const circles = new RuneCircles(scene);
  const c = circles.spawn('lightning', { pos: new THREE.Vector3(), radius: 2, delay: 0.3 });
  circles.update(0.1);
  expect(c.group.visible).toBe(false);
  circles.update(0.3);
  expect(c.group.visible).toBe(true);
});
