import { it, expect } from 'vitest';
import { loadSettings, DEFAULT_SETTINGS } from '../src/menus.js';

const store = (obj) => ({ getItem: () => (obj ? JSON.stringify(obj) : null), setItem() {} });
const HEAD_SETTINGS = ['turnSpeed', 'deadZone', 'invertYaw', 'invertPitch'];

it('there are no head-look settings any more', () => {
  for (const k of HEAD_SETTINGS) expect(DEFAULT_SETTINGS).not.toHaveProperty(k);
  for (const k of HEAD_SETTINGS) expect(loadSettings(store(null))).not.toHaveProperty(k);
});
it('head-look settings saved by an older version are dropped, and everything else is kept', () => {
  const s = loadSettings(store({ turnSpeed: 140, deadZone: 8, invertYaw: true, invertPitch: true, cameraPreview: true, volume: 0.3, settingsVersion: 2 }));
  for (const k of HEAD_SETTINGS) expect(s).not.toHaveProperty(k);
  expect(s.cameraPreview).toBe(true);
  expect(s.volume).toBe(0.3);
});
