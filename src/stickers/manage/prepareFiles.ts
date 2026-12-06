/**
 * Getting files ready as stickers (bulk upload, .wastickers / .zip import, the old local
 * «ملصقاتي»): 512×512 WebP, static ≤ 100 KB, animated ≤ 500 KB; whatever can't be made to
 * fit is refused with a reason.
 */
import { unzipSync, strFromU8 } from 'fflate';
import { STICKER_ANIMATED_MAX, STICKER_STATIC_MAX } from '../stickerKeys';
import { OUT, PAD, defaultSettings, loadPicture, renderSticker, type EditSettings } from '../maker/render';
import { canvasRGBA, encodeWebPUnder } from '../maker/webp';
import { captureStickerFrames, encodeAnimatedUnder } from '../maker/videoFrames';

export interface Prepared {
  file: Blob;
  thumb: Blob | null;
  animated: boolean;
  durationMs: number;
}

export class PrepareError extends Error {}

const STICKER_EXT = /\.(png|webp|gif|jpe?g)$/i;
export const isStickerImageFile = (f: File) => /^image\/(png|webp|gif|jpeg)$/.test(f.type) || STICKER_EXT.test(f.name);
export const isStickerArchive = (f: File) => /\.(wastickers|zip)$/i.test(f.name) || f.type === 'application/zip';

/** Fits the whole picture in the square (nothing cut off). */
function containSettings(w: number, h: number): EditSettings {
  const box = OUT - PAD * 2;
  const cover = Math.max(box / w, box / h);
  const contain = Math.min(box / w, box / h);
  return { ...defaultSettings(), removeBg: false, outline: false, crop: 'square', zoom: contain / cover, text: '' };
}

async function readBytes(b: Blob) {
  return new Uint8Array(await b.arrayBuffer());
}

/** An animated WebP's size, frame count and length (RIFF chunks), without decoding it. */
export function webpInfo(bytes: Uint8Array): { animated: boolean; width: number; height: number; durationMs: number } | null {
  const tag = (o: number) => String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);
  if (bytes.length < 30 || tag(0) !== 'RIFF' || tag(8) !== 'WEBP') return null;
  const u24 = (o: number) => bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16);
  let width = 0;
  let height = 0;
  let animated = false;
  let durationMs = 0;
  let o = 12;
  while (o + 8 <= bytes.length) {
    const t = tag(o);
    const size = bytes[o + 4] | (bytes[o + 5] << 8) | (bytes[o + 6] << 16) | (bytes[o + 7] << 24);
    const p = o + 8;
    if (t === 'VP8X') {
      animated = (bytes[p] & 0x02) !== 0;
      width = u24(p + 4) + 1;
      height = u24(p + 7) + 1;
    } else if (t === 'VP8 ' && !width) {
      width = (bytes[p + 6] | (bytes[p + 7] << 8)) & 0x3fff;
      height = (bytes[p + 8] | (bytes[p + 9] << 8)) & 0x3fff;
    } else if (t === 'VP8L' && !width) {
      const b = bytes[p + 1] | (bytes[p + 2] << 8) | (bytes[p + 3] << 16) | (bytes[p + 4] << 24);
      width = (b & 0x3fff) + 1;
      height = ((b >> 14) & 0x3fff) + 1;
    } else if (t === 'ANMF') {
      durationMs += u24(p + 12);
    }
    o = p + size + (size & 1);
  }
  return { animated, width, height, durationMs };
}

async function staticFrom(blob: Blob): Promise<Prepared> {
  const pic = await loadPicture(blob, 1024).catch(() => {
    throw new PrepareError('ما قدرنا نفتح الصورة');
  });
  const out = renderSticker(pic, null, containSettings(pic.w, pic.h));
  const file = await encodeWebPUnder(out, STICKER_STATIC_MAX).catch(() => {
    throw new PrepareError('الصورة ما تصغر تحت ١٠٠ كيلو');
  });
  return { file, thumb: null, animated: false, durationMs: 0 };
}

/** Frames of an animated GIF/WebP through ImageDecoder (Chrome/Android; recent Safari). */
async function animatedFrom(blob: Blob, type: string): Promise<Prepared | null> {
  const ID = (window as unknown as { ImageDecoder?: new (o: object) => ImageDecoderLike }).ImageDecoder;
  if (!ID) return null;
  try {
    const dec = new ID({ data: await blob.arrayBuffer(), type });
    await dec.tracks.ready;
    const count = Math.min(dec.tracks.selectedTrack?.frameCount || 1, 400);
    if (count < 2) return null;
    const fps = 10;
    const maxMs = 6000;
    // Each source frame's start time.
    const starts: number[] = [];
    let t = 0;
    const imgs: VideoFrame[] = [];
    for (let i = 0; i < count && t < maxMs; i += 1) {
      const { image } = await dec.decode({ frameIndex: i });
      starts.push(t);
      t += Math.max(20, (image.duration || 100000) / 1000);
      imgs.push(image);
    }
    const total = Math.min(maxMs, t);
    const n = Math.max(2, Math.round((total / 1000) * fps));
    const w = imgs[0].displayWidth;
    const h = imgs[0].displayHeight;
    const settings = containSettings(w, h);
    const frames: Uint8Array[] = [];
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const cctx = c.getContext('2d')!;
    for (let j = 0; j < n; j += 1) {
      const at = (j * 1000) / fps;
      let k = 0;
      while (k + 1 < starts.length && starts[k + 1] <= at) k += 1;
      cctx.clearRect(0, 0, w, h);
      cctx.drawImage(imgs[k] as unknown as CanvasImageSource, 0, 0, w, h);
      frames.push(canvasRGBA(renderSticker({ el: c, w, h }, null, settings)));
    }
    imgs.forEach((f) => f.close());
    dec.close?.();
    return { ...(await encodeAnimatedUnder({ frames, fps }, STICKER_ANIMATED_MAX, { signal: { cancelled: false }, onProgress: () => {} })), animated: true };
  } catch {
    return null;
  }
}
interface ImageDecoderLike {
  tracks: { ready: Promise<void>; selectedTrack?: { frameCount: number } };
  decode: (o: { frameIndex: number }) => Promise<{ image: VideoFrame }>;
  close?: () => void;
}

/** One file → a sticker that fits the limits (or a PrepareError saying why not). */
export async function prepareStickerFile(blob: Blob, name = ''): Promise<Prepared> {
  const type = blob.type || (/\.gif$/i.test(name) ? 'image/gif' : /\.webp$/i.test(name) ? 'image/webp' : /\.png$/i.test(name) ? 'image/png' : 'image/jpeg');
  if (type === 'image/webp') {
    const bytes = await readBytes(blob);
    const info = webpInfo(bytes);
    if (info?.animated) {
      // A ready sticker (from WhatsApp): keep it as it is when it already fits.
      if (info.width === OUT && info.height === OUT && blob.size <= STICKER_ANIMATED_MAX) {
        const thumb = await staticFrom(blob).then((p) => p.file).catch(() => null);
        return { file: new Blob([bytes], { type: 'image/webp' }), thumb, animated: true, durationMs: Math.min(10_000, info.durationMs) };
      }
      const anim = await animatedFrom(blob, 'image/webp');
      if (anim) return withThumb(anim, blob);
      throw new PrepareError('الملصق المتحرك كبير وجوالك ما يقدر يصغّره');
    }
    if (info && info.width === OUT && info.height === OUT && blob.size <= STICKER_STATIC_MAX) {
      return { file: new Blob([bytes], { type: 'image/webp' }), thumb: null, animated: false, durationMs: 0 };
    }
  }
  if (type === 'image/gif') {
    const anim = await animatedFrom(blob, 'image/gif');
    if (anim) return withThumb(anim, blob);
  }
  return staticFrom(blob);
}

async function withThumb(p: Prepared, src: Blob): Promise<Prepared> {
  if (p.thumb) return p;
  const thumb = await staticFrom(src).then((r) => r.file).catch(() => null);
  return { ...p, thumb };
}

/** An old local «media:/video:» sticker as a cloud one. */
export async function prepareLegacy(blob: Blob, video: boolean): Promise<Prepared> {
  if (!video) return staticFrom(blob);
  const settings: EditSettings = { ...defaultSettings(), removeBg: false, outline: false, crop: 'square', startMs: 0, lenMs: 3000 };
  const cap = await captureStickerFrames({ file: blob, settings, signal: { cancelled: false }, onProgress: () => {} });
  const out = await encodeAnimatedUnder(cap, STICKER_ANIMATED_MAX, { signal: { cancelled: false }, onProgress: () => {} });
  return { ...out, animated: true };
}

/** .wastickers / .zip: its WebP (and PNG/GIF) files and the pack name. */
export async function readStickerArchive(file: File): Promise<{ name: string; files: Array<{ name: string; blob: Blob }> }> {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(new Uint8Array(await file.arrayBuffer()));
  } catch {
    throw new PrepareError('الملف ما انفتح، تأكد إنه .wastickers أو .zip');
  }
  const names = Object.keys(entries);
  const titleKey = names.find((n) => /(^|\/)title\.txt$/i.test(n));
  const title = titleKey ? strFromU8(entries[titleKey]).trim().slice(0, 30) : '';
  const files = names
    .filter((n) => /\.(webp|png|gif)$/i.test(n) && !/(^|\/)tray\.(png|webp)$/i.test(n) && !n.startsWith('__MACOSX'))
    .sort()
    .slice(0, 120)
    .map((n) => {
      const ext = n.split('.').pop()!.toLowerCase();
      return { name: n.split('/').pop() || n, blob: new Blob([entries[n] as BlobPart], { type: ext === 'webp' ? 'image/webp' : ext === 'gif' ? 'image/gif' : 'image/png' }) };
    });
  return { name: title || file.name.replace(/\.(wastickers|zip)$/i, '').slice(0, 30) || 'حزمة', files };
}
