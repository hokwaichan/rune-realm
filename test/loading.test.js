import { it, expect } from 'vitest';
import { loadingLabel } from '../src/menus.js';

it('while the essentials load, the label counts them', () => {
  expect(loadingLabel({ done: 2, total: 40, essentialDone: 2, essentialTotal: 5 })).toBe('Loading the valley… 40%');
  expect(loadingLabel({ done: 0, total: 40, essentialDone: 0, essentialTotal: 5 })).toBe('Loading the valley… 0%');
});

it('once the essentials are in, the label counts everything', () => {
  expect(loadingLabel({ done: 34, total: 40, essentialDone: 5, essentialTotal: 5 })).toBe('Ready — more detail arriving… 85%');
});

it('when everything is loaded, or there is nothing to load, the label is empty', () => {
  expect(loadingLabel({ done: 40, total: 40, essentialDone: 5, essentialTotal: 5 })).toBe('');
  expect(loadingLabel({ done: 0, total: 0, essentialDone: 0, essentialTotal: 0 })).toBe('');
  expect(loadingLabel(null)).toBe('');
});
