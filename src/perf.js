// Frame timing for the F3 overlay: a rolling window of the last 120 frame times.
const WINDOW = 120;

export class FrameStats {
  constructor() {
    this.ms = new Float64Array(WINDOW);
    this.n = 0; // frames stored, up to WINDOW
    this.i = 0; // next slot to write
    this.sum = 0;
  }

  push(ms) {
    if (!Number.isFinite(ms) || ms < 0) return;
    if (this.n === WINDOW) this.sum -= this.ms[this.i];
    else this.n++;
    this.ms[this.i] = ms;
    this.sum += ms;
    this.i = (this.i + 1) % WINDOW;
  }

  /** Average frames per second over the window. */
  get fps() {
    return this.n && this.sum > 0 ? (1000 * this.n) / this.sum : 0;
  }

  /** 95th-percentile frame time in ms (slow frames show up here before they move the average). */
  get p95() {
    if (!this.n) return 0;
    const sorted = Array.from(this.ms.subarray(0, this.n)).sort((a, b) => a - b);
    return sorted[Math.min(this.n - 1, Math.floor(this.n * 0.95))];
  }
}
