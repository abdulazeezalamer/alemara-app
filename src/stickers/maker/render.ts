/**
 * Draws a sticker: the picture (zoomed, turned, moved), its background removed, cut
 * square / round / free-hand, a white outline around what is left, and the text.
 * The same drawing is used for each frame of an animated sticker.
 */

export const OUT = 512;
/** Room for the white outline inside the 512 square. */
export const PAD = 14;

export type CropShape = 'square' | 'circle' | 'free';

export interface EditSettings {
  v: 1;
  /** 1 = the picture just covers the square. */
  zoom: number;
  /** Degrees. */
  rot: number;
  /** In output pixels. */
  panX: number;
  panY: number;
  crop: CropShape;
  /** Free-hand cut: points in output pixels (0..512). */
  lasso: number[];
  removeBg: boolean;
  outline: boolean;
  text: string;
  textColor: string;
  textStroke: boolean;
  /** 0..1 from the top. */
  textY: number;
  textSize: number;
  /** Animated: where the clip starts and how long it is (ms). */
  startMs?: number;
  lenMs?: number;
}

export const defaultSettings = (): EditSettings => ({
  v: 1,
  zoom: 1,
  rot: 0,
  panX: 0,
  panY: 0,
  crop: 'square',
  lasso: [],
  removeBg: true,
  outline: true,
  text: '',
  textColor: '#FFFFFF',
  textStroke: true,
  textY: 0.82,
  textSize: 64,
});

export function parseSettings(raw: string | null | undefined): EditSettings | null {
  try {
    const o = JSON.parse(raw || '');
    if (!o || o.v !== 1) return null;
    return { ...defaultSettings(), ...o };
  } catch {
    return null;
  }
}

/** Stored compactly (the rules allow 4000 characters). */
export function serializeSettings(s: EditSettings): string {
  const round = (n: number) => Math.round(n * 100) / 100;
  let lasso = s.lasso.map((n) => Math.round(n));
  // Keep at most ~300 numbers.
  while (lasso.length > 300) lasso = lasso.filter((_, i) => Math.floor(i / 2) % 2 === 0);
  const out = JSON.stringify({ ...s, zoom: round(s.zoom), rot: round(s.rot), panX: Math.round(s.panX), panY: Math.round(s.panY), textY: round(s.textY), lasso });
  return out.length <= 4000 ? out : JSON.stringify({ ...s, lasso: [], crop: s.crop === 'free' ? 'square' : s.crop });
}

const canvasOf = (w = OUT, h = OUT) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
};

/** Where the picture lands in the output square. */
function placeSource(ctx: CanvasRenderingContext2D, src: CanvasImageSource, sw: number, sh: number, s: EditSettings) {
  const box = OUT - PAD * 2;
  const cover = Math.max(box / sw, box / sh) * s.zoom;
  ctx.translate(OUT / 2 + s.panX, OUT / 2 + s.panY);
  ctx.rotate((s.rot * Math.PI) / 180);
  ctx.scale(cover, cover);
  ctx.drawImage(src, -sw / 2, -sh / 2, sw, sh);
}

export function cropPath(ctx: CanvasRenderingContext2D, s: EditSettings) {
  ctx.beginPath();
  if (s.crop === 'circle') {
    ctx.arc(OUT / 2, OUT / 2, OUT / 2 - PAD, 0, Math.PI * 2);
  } else if (s.crop === 'free' && s.lasso.length >= 6) {
    ctx.moveTo(s.lasso[0], s.lasso[1]);
    for (let i = 2; i < s.lasso.length; i += 2) ctx.lineTo(s.lasso[i], s.lasso[i + 1]);
    ctx.closePath();
  } else {
    ctx.rect(PAD, PAD, OUT - PAD * 2, OUT - PAD * 2);
  }
}

/** Arabic text, bold, with an optional dark stroke. */
export function drawText(ctx: CanvasRenderingContext2D, s: EditSettings) {
  const text = s.text.trim();
  if (!text) return;
  ctx.save();
  ctx.direction = 'rtl';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let size = s.textSize;
  const font = (px: number) => `900 ${px}px 'Tajawal', 'Cairo', 'Noto Kufi Arabic', sans-serif`;
  ctx.font = font(size);
  while (size > 22 && ctx.measureText(text).width > OUT - PAD * 4) {
    size -= 4;
    ctx.font = font(size);
  }
  const y = Math.min(OUT - size / 2 - PAD, Math.max(size / 2 + PAD, s.textY * OUT));
  ctx.lineJoin = 'round';
  if (s.textStroke) {
    ctx.lineWidth = Math.max(6, size * 0.16);
    ctx.strokeStyle = s.textColor.toUpperCase() === '#000000' ? '#FFFFFF' : '#000000';
    ctx.strokeText(text, OUT / 2, y);
  }
  ctx.fillStyle = s.textColor;
  ctx.fillText(text, OUT / 2, y);
  ctx.restore();
}

/** White outline: the cut shape grown by `r` px, painted white, under the picture. */
function addOutline(layer: HTMLCanvasElement, r = 9): HTMLCanvasElement {
  const out = canvasOf();
  const ctx = out.getContext('2d')!;
  const steps = 24;
  for (let i = 0; i < steps; i += 1) {
    const a = (i / steps) * Math.PI * 2;
    ctx.drawImage(layer, Math.cos(a) * r, Math.sin(a) * r);
  }
  ctx.drawImage(layer, 0, 0);
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, OUT, OUT);
  ctx.globalCompositeOperation = 'source-over';
  ctx.drawImage(layer, 0, 0);
  return out;
}

export interface Source {
  el: CanvasImageSource;
  w: number;
  h: number;
}

/**
 * One finished 512×512 frame. `mask` is the background-removal mask for this picture
 * (same size ratio as the picture), or null to keep it whole.
 */
export function renderSticker(src: Source, mask: CanvasImageSource | null, s: EditSettings, target?: HTMLCanvasElement): HTMLCanvasElement {
  const layer = canvasOf();
  const lctx = layer.getContext('2d')!;
  lctx.imageSmoothingQuality = 'high';
  lctx.save();
  placeSource(lctx, src.el, src.w, src.h, s);
  lctx.restore();
  if (mask && s.removeBg) {
    lctx.save();
    lctx.globalCompositeOperation = 'destination-in';
    placeSource(lctx, mask, src.w, src.h, s);
    lctx.restore();
  }
  // The cut.
  lctx.save();
  lctx.globalCompositeOperation = 'destination-in';
  cropPath(lctx, s);
  lctx.fillStyle = '#000';
  lctx.fill();
  lctx.restore();

  const done = s.outline ? addOutline(layer) : layer;
  const out = target || canvasOf();
  if (target) {
    target.width = OUT;
    target.height = OUT;
  }
  const octx = out.getContext('2d')!;
  octx.clearRect(0, 0, OUT, OUT);
  octx.drawImage(done, 0, 0);
  drawText(octx, s);
  return out;
}

/** True when a picture already has a transparent background (a pasted sticker, a PNG cut-out). */
export function isMostlyTransparent(el: CanvasImageSource, w: number, h: number): boolean {
  const c = canvasOf(64, 64);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(el, 0, 0, w, h, 0, 0, 64, 64);
  const d = ctx.getImageData(0, 0, 64, 64).data;
  let clear = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 16) clear += 1;
  return clear / (64 * 64) > 0.04;
}

/** Loads a picture file (or blob) into a canvas, at most `max` px on its long side. */
export async function loadPicture(blob: Blob, max = 1024): Promise<Source & { canvas: HTMLCanvasElement }> {
  let bmp: ImageBitmap | HTMLImageElement;
  try {
    bmp = await createImageBitmap(blob);
  } catch {
    bmp = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(blob);
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('image'));
      };
      img.src = url;
    });
  }
  const w0 = 'naturalWidth' in bmp ? bmp.naturalWidth : bmp.width;
  const h0 = 'naturalHeight' in bmp ? bmp.naturalHeight : bmp.height;
  const k = Math.min(1, max / Math.max(w0, h0));
  const w = Math.max(1, Math.round(w0 * k));
  const h = Math.max(1, Math.round(h0 * k));
  const canvas = canvasOf(w, h);
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, w, h);
  if ('close' in bmp) bmp.close();
  return { el: canvas, w, h, canvas };
}
