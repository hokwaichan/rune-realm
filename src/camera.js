// Webcam + MediaPipe fileset for the hand tracker. Looking around is always the mouse.
import { FilesetResolver } from '@mediapipe/tasks-vision';

/** Open the user-facing camera and load the vision runtime. Returns null on any failure. */
export async function startCamera() {
  try {
    if (!navigator.mediaDevices?.getUserMedia) return null;
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
      audio: false,
    });
    const video = document.createElement('video');
    video.playsInline = true;
    video.muted = true;
    video.srcObject = stream;
    await video.play();
    const vision = await FilesetResolver.forVisionTasks(wasmBase());
    return { video, vision, stream };
  } catch (err) {
    console.warn('Camera unavailable, casting with keys only', err);
    return null;
  }
}

/** Where the MediaPipe runtime files are served from (public/mediapipe/wasm). */
export const wasmBase = () => new URL('mediapipe/wasm', document.baseURI).href;
