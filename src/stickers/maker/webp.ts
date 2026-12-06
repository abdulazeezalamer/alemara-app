/**
 * WebP out of the phone itself (libwebp in WASM, MIT, loaded only when a sticker is
 * made). Safari can't write WebP from a canvas, so everyone goes through this.
 */
// @ts-expect-error: the Emscripten factory has no types
import createModule from 'wasm-webp/dist/esm/webp-wasm.js';
import wasmUrl from 'wasm-webp/dist/esm/webp-wasm.wasm?url';

interface WebPModule {
  encode: (data: Uint8Array, w: number, h: number, alpha: boolean, cfg: { lossless: number; quality: number }) => Uint8Array | null;
  encodeAnimation: (w: number, h: number, alpha: boolean, frames: unknown) => Uint8Array | null;
  VectorWebPAnimationFrame: new () => { push_back: (f: unknown) => void; delete?: () => void };
}

let mod: Promise<WebPModule> | null = null;
const getModule = () => {
  if (!mod) {
    mod = (createModule as (o: object) => Promise<WebPModule>)({ locateFile: () => wasmUrl });
    mod.catch(() => (mod = null));
  }
  return mod;
};

const rgba = (c: HTMLCanvasElement | OffscreenCanvas) => {
  const ctx = c.getContext('2d') as CanvasRenderingContext2D;
  return new Uint8Array(ctx.getImageData(0, 0, c.width, c.height).data.buffer);
};

export async function encodeWebP(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  const m = await getModule();
  const out = m.encode(rgba(canvas), canvas.width, canvas.height, true, { lossless: 0, quality });
  if (!out) throw new Error('webp');
  return new Blob([out.slice()], { type: 'image/webp' });
}

/** Smallest good-looking static WebP under maxBytes (quality steps down). */
export async function encodeWebPUnder(canvas: HTMLCanvasElement, maxBytes: number): Promise<Blob> {
  let last: Blob | null = null;
  for (const q of [82, 72, 60, 48, 36, 25, 15]) {
    last = await encodeWebP(canvas, q);
    if (last.size <= maxBytes) return last;
  }
  // Still too big (very noisy photo): shrink the picture inside the 512 square.
  const small = document.createElement('canvas');
  small.width = canvas.width;
  small.height = canvas.height;
  const ctx = small.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  const half = document.createElement('canvas');
  half.width = canvas.width / 2;
  half.height = canvas.height / 2;
  half.getContext('2d')!.drawImage(canvas, 0, 0, half.width, half.height);
  ctx.drawImage(half, 0, 0, small.width, small.height);
  last = await encodeWebP(small, 30);
  if (last.size <= maxBytes) return last;
  throw new Error('too-big');
}

export interface AnimFrame {
  data: Uint8Array;
  duration: number;
}

export async function encodeAnimatedWebP(w: number, h: number, frames: AnimFrame[], quality: number): Promise<Blob> {
  const m = await getModule();
  const v = new m.VectorWebPAnimationFrame();
  frames.forEach((f) => v.push_back({ duration: f.duration, data: f.data, config: { lossless: 0, quality }, has_config: true }));
  const out = m.encodeAnimation(w, h, true, v);
  v.delete?.();
  if (!out) throw new Error('webp');
  return new Blob([out.slice()], { type: 'image/webp' });
}

export const canvasRGBA = rgba;
