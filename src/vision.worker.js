// Background worker: runs MediaPipe hand detection off the main thread, so drawing the game
// never waits for it. Started by visionworker.js; gets one camera frame (an ImageBitmap) at a time.
import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import { handsFromResult } from './handresult.js';

let hand = null;

// The runtime's loader sets self.ModuleFactory once when imported, and MediaPipe clears it after building
// a task; module imports are cached, so a second task would find it gone ("ModuleFactory not set").
// Keep our own copy and put it back before building each task.
let moduleFactory = null;

async function create(Kind, vision, options, model) {
  const make = (delegate) => {
    if (moduleFactory) self.ModuleFactory = moduleFactory;
    return Kind.createFromOptions(vision, { ...options, baseOptions: { modelAssetPath: model, delegate } });
  };
  try {
    return { task: await make('GPU'), delegate: 'GPU' };
  } catch {
    return { task: await make('CPU'), delegate: 'CPU' };
  }
}

async function init(m) {
  // useModule: this is a module worker, so the ES-module build of the runtime is loaded
  const vision = await FilesetResolver.forVisionTasks(m.wasm, true);
  moduleFactory = (await import(/* @vite-ignore */ vision.wasmLoaderPath)).default;
  const h = await create(HandLandmarker, vision, m.handOptions, m.handModel);
  hand = h.task;
  return { hand: h.delegate };
}

// Each frame: read the hands, send them, then 'done' lets the game send the next frame.
function detect(m) {
  try {
    const t0 = performance.now();
    const hr = hand.detectForVideo(m.bitmap, m.t);
    self.postMessage({ type: 'hand', t: m.t, hands: handsFromResult(hr), handMs: performance.now() - t0 });
  } catch (err) {
    self.postMessage({ type: 'error', message: String(err) });
  }
  m.bitmap.close();
  self.postMessage({ type: 'done', t: m.t });
}

self.onmessage = async (e) => {
  const m = e.data;
  if (m.type === 'init') {
    try {
      self.postMessage({ type: 'ready', ...(await init(m)) });
    } catch (err) {
      self.postMessage({ type: 'error', message: String(err) });
    }
  } else if (m.type === 'frame') {
    if (!hand) {
      m.bitmap.close();
      self.postMessage({ type: 'done', t: m.t });
      return;
    }
    detect(m);
  }
};
