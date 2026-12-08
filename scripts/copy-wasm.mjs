// Copies MediaPipe's wasm runtime into public/ so the game serves it locally.
import { cpSync, existsSync } from 'node:fs';
const from = 'node_modules/@mediapipe/tasks-vision/wasm';
const to = 'public/mediapipe/wasm';
if (!existsSync(from)) throw new Error('Run npm install first');
cpSync(from, to, { recursive: true });
console.log('MediaPipe wasm copied to', to);
