// Mouse look with pointer lock: always available, and the fallback when there is no camera.
const DEG = Math.PI / 180;
export const MOUSE_SENS = 0.12; // degrees per pixel
const PITCH_LIMIT = 70 * DEG;

export class MouseLook {
  constructor(canvas, player) {
    this.canvas = canvas;
    this.player = player;
    this.locked = false;
    canvas.addEventListener('click', () => {
      if (!this.locked) canvas.requestPointerLock?.()?.catch?.(() => {});
    });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === canvas;
    });
    document.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      this.turn(e.movementX, e.movementY);
    });
  }

  turn(dx, dy) {
    const p = this.player;
    p.yaw -= dx * MOUSE_SENS * DEG;
    p.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, p.pitch - dy * MOUSE_SENS * DEG));
  }
}
