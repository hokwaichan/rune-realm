// Keyboard state as a set of KeyboardEvent.code values.
const TRACKED = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'ShiftLeft', 'ShiftRight', 'KeyC']);
const NO_SCROLL = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space']);

export function createKeys(target = window) {
  const keys = new Set();
  target.addEventListener('keydown', (e) => {
    if (NO_SCROLL.has(e.code)) e.preventDefault();
    if (TRACKED.has(e.code)) keys.add(e.code);
  });
  target.addEventListener('keyup', (e) => keys.delete(e.code));
  // releasing keys while the window is unfocused would leave them stuck
  target.addEventListener('blur', () => keys.clear());
  return keys;
}
