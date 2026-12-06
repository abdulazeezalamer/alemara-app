import { fetchChunkedBlobUrl, fetchMediaDataUrl } from '../utils/media';
import { deleteCachedSticker, getCachedSticker, putCachedSticker } from './stickerCache';

/** blob: URLs for sticker files: memory → this phone (IndexedDB) → Firestore once. */
const urls = new Map<string, string>();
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
    const url = URL.createObjectURL(blob);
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
