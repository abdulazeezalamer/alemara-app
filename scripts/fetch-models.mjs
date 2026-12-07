// Build step (Vercel): keeps a copy of the face model with the app, so phones download it from
// our own site. If it can't be fetched, the app falls back to Google's public copy at runtime.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
const out = 'public/models/face_landmarker.task';
const url = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';
if (existsSync(out)) process.exit(0);
try {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  mkdirSync('public/models', { recursive: true });
  writeFileSync(out, Buffer.from(await res.arrayBuffer()));
  console.log('face model saved', out);
} catch (e) {
  console.warn('face model not fetched (runtime will use Google):', e.message);
}
