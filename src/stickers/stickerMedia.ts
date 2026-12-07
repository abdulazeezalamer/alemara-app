import { fetchChunkedBlobUrl, fetchMediaDataUrl } from '../utils/media';
import { deleteCachedSticker, getCachedSticker, putCachedSticker } from './stickerCache';

/** blob: URLs for sticker files: memory → this phone (IndexedDB) → Firestore once. */
const urls = new Map<string, string>();
/** Stickers whose file turned out to be a short video (some phones make those), drawn with <video>. */
const videos = new Set<string>();
export const stickerIsVideo = (mediaRef: string) => videos.has(mediaRef);

/**
 * The real type from the first bytes: an iPhone can't write WebP, so a sticker made there may be
 * a PNG saved under the WebP name, and some phones won't draw it under the wrong type.
 */
async function realType(blob: Blob): Promise<string> {
  try {
    const b = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
    const ascii = (i: number, n: number) => String.fromCharCode(...b.slice(i, i + n));
    if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') return 'image/webp';
    if (b[0] === 0x89 && ascii(1, 3) === 'PNG') return 'image/png';
    if (ascii(0, 3) === 'GIF') return 'image/gif';
    if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
    if (ascii(4, 4) === 'ftyp') return 'video/mp4';
    if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'video/webm';
  } catch {
    /* fall through */
  }
  return blob.type || 'image/webp';
}
const inflight = new Map<string, Promise<string | null>>();

export const peekStickerUrl = (mediaRef: string) => urls.get(mediaRef) || null;

export function loadStickerUrl(mediaRef: string): Promise<string | null> {
  if (!mediaRef) return Promise.resolve(null);
  const hit = urls.get(mediaRef);
  if (hit) return Promise.resolve(hit);
  const running = inflight.get(mediaRef);
  if (running) return running;
  const p = (async () => {
    let blob = await getCachedSticker(mediaRef);
    if (!blob) {
      const remote = await fetchChunkedBlobUrl(mediaRef, 'image/webp').catch(() => null);
      if (!remote) return null;
      blob = await fetch(remote).then((r) => r.blob()).catch(() => null);
      if (!blob) return null;
      void putCachedSticker(mediaRef, blob);
    }
    const type = await realType(blob);
    if (type.startsWith('video/')) videos.add(mediaRef);
    const typed = blob.type === type ? blob : new Blob([blob], { type });
    const url = URL.createObjectURL(typed);
    urls.set(mediaRef, url);
    return url;
  })()
    .catch(() => null)
    .finally(() => inflight.delete(mediaRef));
  inflight.set(mediaRef, p);
  return p;
}

/** A file just made on this phone: keep it, no need to download it back. */
export function rememberSticker(mediaRef: string, blob: Blob) {
  if (!urls.has(mediaRef)) urls.set(mediaRef, URL.createObjectURL(blob));
  void putCachedSticker(mediaRef, blob);
}

/** A sticker that wouldn't draw: drop every copy on this phone and download it once more. */
const retried = new Set<string>();
export async function reloadStickerUrl(mediaRef: string): Promise<string | null> {
  if (retried.has(mediaRef)) return null;
  retried.add(mediaRef);
  forgetSticker(mediaRef);
  const { forgetMediaCache } = await import('../utils/media');
  forgetMediaCache(mediaRef);
  return loadStickerUrl(mediaRef);
}

export function forgetSticker(mediaRef: string) {
  const u = urls.get(mediaRef);
  if (u) URL.revokeObjectURL(u);
  urls.delete(mediaRef);
  void deleteCachedSticker(mediaRef);
}

/** The old «ملصقاتي» (a chat photo saved as a data URL, or a chunked chat video). */
const legacy = new Map<string, Promise<string | null>>();
export function loadLegacyStickerUrl(mediaId: string, video: boolean): Promise<string | null> {
  const k = `${video ? 'v' : 'i'}:${mediaId}`;
  let p = legacy.get(k);
  if (!p) {
    p = (video ? fetchChunkedBlobUrl(mediaId) : fetchMediaDataUrl(mediaId)).catch(() => null) as Promise<string | null>;
    p.then((v) => !v && legacy.delete(k));
    legacy.set(k, p);
  }
  return p;
}
