/**
 * Background removal on the phone (MediaPipe selfie segmenter, Apache-2.0). Everything —
 * the library, its WASM and the model — loads only when a sticker is made; when anything
 * fails the maker just goes on without it.
 */
import wasmLoaderPath from '@mediapipe/tasks-vision/vision_wasm_internal.js?url';
import wasmBinaryPath from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url';

type Segmenter = {
  segment: (img: TexImageSource) => { confidenceMasks?: Array<{ getAsFloat32Array: () => Float32Array; width: number; height: number; close: () => void }>; close: () => void };
  segmentForVideo: (img: TexImageSource, ts: number) => ReturnType<Segmenter['segment']>;
  setOptions: (o: object) => Promise<void>;
  close: () => void;
};

let image: Promise<Segmenter> | null = null;
let video: Promise<Segmenter> | null = null;

async function create(mode: 'IMAGE' | 'VIDEO'): Promise<Segmenter> {
  const { ImageSegmenter } = await import('@mediapipe/tasks-vision');
  const opts = (delegate: 'GPU' | 'CPU') => ({
    baseOptions: { modelAssetPath: '/models/selfie_segmenter.tflite', delegate },
    runningMode: mode,
    outputCategoryMask: false,
    outputConfidenceMasks: true,
  });
  const fileset = { wasmLoaderPath, wasmBinaryPath };
  try {
    return (await ImageSegmenter.createFromOptions(fileset, opts('GPU'))) as unknown as Segmenter;
  } catch {
    return (await ImageSegmenter.createFromOptions(fileset, opts('CPU'))) as unknown as Segmenter;
  }
}

export function loadSegmenter(mode: 'IMAGE' | 'VIDEO' = 'IMAGE'): Promise<Segmenter> {
  if (mode === 'IMAGE') {
    if (!image) {
      image = create('IMAGE');
      image.catch(() => (image = null));
    }
    return image;
  }
  if (!video) {
    video = create('VIDEO');
    video.catch(() => (video = null));
  }
  return video;
}

/** Warm it up in the background (the maker opens it before it's needed). */
export const preloadSegmenter = (mode: 'IMAGE' | 'VIDEO' = 'IMAGE') => void loadSegmenter(mode).catch(() => {});

/**
 * The foreground of a picture as an alpha mask (a canvas the size of `w`×`h`,
 * white where the person is), with soft edges.
 */
export function maskToCanvas(
  conf: Float32Array,
  mw: number,
  mh: number,
  prev?: Float32Array | null,
  smooth = 0
): { canvas: HTMLCanvasElement; values: Float32Array } {
  const values = new Float32Array(conf.length);
  for (let i = 0; i < conf.length; i += 1) {
    // Steeper around 0.5: crisp but not jagged.
    let v = Math.min(1, Math.max(0, (conf[i] - 0.3) / 0.4));
    if (prev && smooth > 0) v = prev[i] * smooth + v * (1 - smooth);
    values[i] = v;
  }
  const c = document.createElement('canvas');
  c.width = mw;
  c.height = mh;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(mw, mh);
  for (let i = 0; i < values.length; i += 1) {
    const a = Math.round(values[i] * 255);
    img.data[i * 4] = 255;
    img.data[i * 4 + 1] = 255;
    img.data[i * 4 + 2] = 255;
    img.data[i * 4 + 3] = a;
  }
  ctx.putImageData(img, 0, 0);
  return { canvas: c, values };
}

/** Removes the background of one picture. Null when it can't (the caller keeps it whole). */
export async function segmentImage(src: CanvasImageSource & { width: number; height: number }, timeoutMs = 25000) {
  const seg = await Promise.race([
    loadSegmenter('IMAGE'),
    new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), timeoutMs)),
  ]);
  const r = seg.segment(src as TexImageSource);
  const m = r.confidenceMasks?.[r.confidenceMasks.length - 1];
  if (!m) {
    r.close();
    return null;
  }
  const out = maskToCanvas(m.getAsFloat32Array(), m.width, m.height);
  r.close();
  // Nobody in the picture (a cat, a cup…): keep it whole rather than an empty sticker.
  let sum = 0;
  for (let i = 0; i < out.values.length; i += 1) sum += out.values[i];
  if (sum / out.values.length < 0.03) return null;
  return out.canvas;
}
