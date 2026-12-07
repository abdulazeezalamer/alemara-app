/**
 * «تجميل» for video calls: MediaPipe Face Landmarker (Google, Apache-2.0) finds the face on the
 * phone itself; the filter shader then gently slims the nose and face and opens the eyes.
 * The library, its WASM and the model download only the first time someone turns it on
 * (with progress), then stay on the phone. Nothing goes to Firebase or anywhere else.
 */
import wasmLoaderPath from '@mediapipe/tasks-vision/vision_wasm_internal.js?url';
import wasmBinaryPath from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url';

export interface Landmarker {
  detectForVideo: (v: HTMLVideoElement, ts: number) => { faceLandmarks?: Array<Array<{ x: number; y: number }>> };
  close: () => void;
}

/** Our copy (added at build time), then Google's public copy if ours isn't there. */
const MODEL_URLS = ['/models/face_landmarker.task', 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task'];
const CACHE = 'alemara-face-v1';

/** Downloads with progress (0..1), keeping a copy on the phone for next time. */
async function fetchWithProgress(url: string, onBytes: (n: number, total: number) => void): Promise<Uint8Array> {
  let cache: Cache | null = null;
  try {
    cache = await caches.open(CACHE);
    const hit = await cache.match(url);
    if (hit) {
      const buf = new Uint8Array(await hit.arrayBuffer());
      onBytes(buf.length, buf.length);
      return buf;
    }
  } catch {
    cache = null;
  }
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
  const total = Number(res.headers.get('content-length')) || 0;
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    onBytes(got, total);
  }
  const out = new Uint8Array(got);
  let o = 0;
  parts.forEach((p) => {
    out.set(p, o);
    o += p.length;
  });
  try {
    await cache?.put(url, new Response(out.slice(), { headers: { 'content-type': 'application/octet-stream' } }));
  } catch {
    /* no space: it just downloads again next time */
  }
  return out;
}

let loading: Promise<Landmarker> | null = null;

export function loadLandmarker(onProgress: (p: number) => void): Promise<Landmarker> {
  if (loading) return loading;
  loading = (async () => {
    // Rough sizes so one ring covers both downloads: engine ≈ 9.6 MB, model ≈ 3.7 MB.
    const W = 9.6;
    const M = 3.7;
    let wasmDone = 0;
    let modelDone = 0;
    const report = () => onProgress(Math.min(0.99, (wasmDone * W + modelDone * M) / (W + M)));
    await fetchWithProgress(wasmBinaryPath, (n, t) => {
      wasmDone = t ? n / t : Math.min(0.95, n / (W * 1e6));
      report();
    }).catch(() => undefined); // warms the browser cache; MediaPipe fetches it below
    let model: Uint8Array | null = null;
    for (const url of MODEL_URLS) {
      try {
        model = await fetchWithProgress(url, (n, t) => {
          modelDone = t ? n / t : Math.min(0.95, n / (M * 1e6));
          report();
        });
        break;
      } catch {
        modelDone = 0;
      }
    }
    if (!model) throw new Error('model');
    const { FaceLandmarker } = await import('@mediapipe/tasks-vision');
    const opts = (delegate: 'GPU' | 'CPU') => ({
      baseOptions: { modelAssetBuffer: model!, delegate },
      runningMode: 'VIDEO' as const,
      numFaces: 1,
      outputFaceBlendshapes: false,
      outputFacialTransformationMatrixes: false,
    });
    const fileset = { wasmLoaderPath, wasmBinaryPath };
    let lm: Landmarker;
    try {
      lm = (await FaceLandmarker.createFromOptions(fileset, opts('GPU'))) as unknown as Landmarker;
    } catch {
      lm = (await FaceLandmarker.createFromOptions(fileset, opts('CPU'))) as unknown as Landmarker;
    }
    onProgress(1);
    return lm;
  })();
  loading.catch(() => (loading = null));
  return loading;
}

/** Where to bend the picture, worked out from the face points (all in 0..1 picture units). */
export interface Warp {
  nose: [number, number];
  noseR: number;
  eyeL: [number, number];
  eyeR: [number, number];
  eyeRad: number;
  jawL: [number, number];
  jawR: [number, number];
  jawRad: number;
  jawVL: [number, number];
  jawVR: [number, number];
}

export function warpFrom(pts: Array<{ x: number; y: number }>, aspect: number, prev: Warp | null): Warp | null {
  if (!pts || pts.length < 468) return null;
  const P = (i: number): [number, number] => [pts[i].x, pts[i].y];
  const dist = (a: [number, number], b: [number, number]) => Math.hypot((a[0] - b[0]) * aspect, a[1] - b[1]);
  const mid = (a: [number, number], b: [number, number]): [number, number] => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const nose = mid(P(4), P(5));
  const noseR = dist(P(129), P(358)) * 0.85;
  const eyeL = pts.length > 473 ? P(468) : mid(P(33), P(133));
  const eyeR = pts.length > 473 ? P(473) : mid(P(362), P(263));
  const eyeRad = dist(P(33), P(133)) * 0.95;
  const jawL = P(172);
  const jawR = P(397);
  const jawRad = dist(jawL, jawR) * 0.45;
  const center = P(1);
  const jawVL: [number, number] = [(center[0] - jawL[0]) * 0.5, (center[1] - jawL[1]) * 0.15];
  const jawVR: [number, number] = [(center[0] - jawR[0]) * 0.5, (center[1] - jawR[1]) * 0.15];
  const next: Warp = { nose, noseR, eyeL, eyeR, eyeRad, jawL, jawR, jawRad, jawVL, jawVR };
  if (!prev) return next;
  // Smooth between frames so it doesn't shiver.
  const a = 0.55;
  const s2 = (p: [number, number], q: [number, number]): [number, number] => [q[0] + (p[0] - q[0]) * a, q[1] + (p[1] - q[1]) * a];
  const s1 = (p: number, q: number) => q + (p - q) * a;
  return {
    nose: s2(next.nose, prev.nose),
    noseR: s1(next.noseR, prev.noseR),
    eyeL: s2(next.eyeL, prev.eyeL),
    eyeR: s2(next.eyeR, prev.eyeR),
    eyeRad: s1(next.eyeRad, prev.eyeRad),
    jawL: s2(next.jawL, prev.jawL),
    jawR: s2(next.jawR, prev.jawR),
    jawRad: s1(next.jawRad, prev.jawRad),
    jawVL: s2(next.jawVL, prev.jawVL),
    jawVR: s2(next.jawVR, prev.jawVR),
  };
}
