// What the HUD and sound show while a spell charges.
import { it, expect } from 'vitest';
import { chargeRing, drainPreview, slotSpecs, signText } from '../src/hud.js';
import { SPELL_ORDER } from '../src/rules.js';
import { humPitch } from '../src/sfx.js';

it('the crosshair ring fills once per stage and lights a tick per stage reached', () => {
  expect(chargeRing(0)).toEqual({ stage: 1, frac: 0, ticks: [true, false, false, false] });
  const r = chargeRing(2.5);
  expect(r.stage).toBe(3);
  expect(r.frac).toBeCloseTo(0.5);
  expect(r.ticks).toEqual([true, true, true, false]);
  expect(chargeRing(7)).toEqual({ stage: 4, frac: 1, ticks: [true, true, true, true] });
});

it('the mana bar previews the next second of drain', () => {
  expect(drainPreview(2, 100)).toBeCloseTo(0.24);
  expect(drainPreview(2, 10)).toBeCloseTo(0.1);
});

it('the hum rises with charge up to stage IV', () => {
  expect(humPitch(0)).toBe(110);
  expect(humPitch(4)).toBe(440);
  expect(humPitch(9)).toBe(440);
  for (let c = 0; c < 4; c += 0.25) expect(humPitch(c + 0.25)).toBeGreaterThan(humPitch(c));
});

it('nine slots, one per spell, keys 1–9', () => {
  const slots = slotSpecs();
  expect(slots.map((x) => x.spell)).toEqual(SPELL_ORDER);
  expect(slots.map((x) => x.key)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  for (const x of slots) expect(x.icon.length).toBeGreaterThan(0);
});

it('the readout names the sign and the spell it casts', () => {
  expect(signText('horns', 'dark')).toContain('Black Hole');
  expect(signText('horns', 'dark')).toContain('Horns');
  expect(signText('peace', null)).toContain('nothing');
  expect(signText('triangle', 'nuke')).toContain('Nuclear');
  expect(signText('none', null)).toBe('');
});
