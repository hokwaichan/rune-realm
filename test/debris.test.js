import { it, expect } from 'vitest';
import { DebrisBudget } from '../src/debris.js';

it('fades small debris after 20 s only', () => {
  const b = new DebrisBudget(200); b.add(1, { small: true, time: 0 }); b.add(2, { small: false, time: 0 });
  expect(b.due(19)).toEqual([]); expect(b.due(21)).toEqual([1]);
});
it('over cap removes oldest small first', () => {
  const b = new DebrisBudget(2);
  b.add('L', { small: false, time: 0 }); b.add('s1', { small: true, time: 1 }); b.add('s2', { small: true, time: 2 });
  expect(b.overflow()).toEqual(['s1']);
});
it('over cap with no small debris left removes the oldest large', () => {
  const b = new DebrisBudget(1);
  b.add('L1', { small: false, time: 0 }); b.add('L2', { small: false, time: 1 });
  expect(b.overflow()).toEqual(['L1']);
});
it('spam stays under cap', () => {
  const b = new DebrisBudget(200);
  for (let i = 0; i < 500; i++) { b.add(i, { small: true, time: i }); for (const id of b.overflow()) b.remove(id); }
  expect(b.count).toBeLessThanOrEqual(200);
});
it('due entries are not returned twice once they are fading', () => {
  const b = new DebrisBudget(200); b.add('a', { small: true, time: 0 });
  expect(b.due(25)).toEqual(['a']);
  expect(b.due(26)).toEqual([]);
});
