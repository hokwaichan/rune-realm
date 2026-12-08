// Main-thread side of the vision worker: sends each new webcam frame to vision.worker.js and hands
// the results back to the game. Used by main.js; if the worker can't start, main.js falls back to
// running the HandTracker on the main thread.

/** Lets one camera frame at a time go to the worker, and only frames the camera hasn't sent before. */
export class FrameGate {
  constructor(timeoutMs = 600) {
    this.timeout = timeoutMs; // a worker that never answers is retried after this long
    this.busySince = null;
    this.lastVideoTime = -1;
  }

  /** True when the frame at `videoTime` (s) should go to the worker now (`now` in ms). */
  take(videoTime, now) {
    if (this.busySince !== null && now - this.busySince < this.timeout) return false;
    if (videoTime === this.lastVideoTime) return false;
    this.lastVideoTime = videoTime;
    this.busySince = now;
    return true;
  }

  done() {
    this.busySince = null;
  }
}

export class VisionWorker {
  /**
   * Start the worker and load the hand model in it. Resolves to a VisionWorker, or rejects if the
   * worker or the hand model can't start (within `timeoutMs`).
   * @param cam  { video } from startCamera()
   * @param cfg  { wasm, handModel, handOptions }
   */
  static start(cam, cfg, timeoutMs = 30000) {
    const vw = new VisionWorker(cam.video);
    return new Promise((resolve, reject) => {
      const fail = (why) => {
        clearTimeout(timer);
        vw.worker.terminate();
        reject(why instanceof Error ? why : new Error(String(why)));
      };
      const timer = setTimeout(() => fail('vision worker took too long to start'), timeoutMs);
      vw.worker.onerror = (e) => fail(e.message || 'vision worker error');
      vw.worker.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'ready') {
          clearTimeout(timer);
          vw.delegates = { hand: m.hand };
          vw.hand = !!m.hand;
          vw.worker.onmessage = (ev) => vw.receive(ev.data);
          vw.worker.onerror = (ev) => console.warn('Vision worker error', ev.message);
          resolve(vw);
        } else if (m.type === 'error') fail(m.message);
      };
      vw.worker.postMessage({ type: 'init', ...cfg });
    });
  }

  constructor(video) {
    this.video = video;
    this.worker = new Worker(new URL('./vision.worker.js', import.meta.url), { type: 'module' });
    this.gate = new FrameGate();
    this.hand = false;
    this.delegates = null;
    this.lastT = 0;
    this.onHand = () => {}; // set by the game: ({ hands, handMs }) => void
  }

  /** Called every game frame: sends the newest camera frame if the worker is free. */
  pump(now) {
    const v = this.video;
    if (v.readyState < 2 || !this.gate.take(v.currentTime, now)) return;
    createImageBitmap(v)
      .then((bitmap) => {
        // MediaPipe needs strictly increasing timestamps
        const t = Math.max(performance.now(), this.lastT + 1);
        this.lastT = t;
        this.worker.postMessage({ type: 'frame', bitmap, t }, [bitmap]);
      })
      .catch(() => this.gate.done());
  }

  receive(m) {
    if (m.type === 'hand') this.onHand(m);
    else if (m.type === 'done') this.gate.done();
    else if (m.type === 'error') console.warn('Vision worker:', m.message);
  }
}
