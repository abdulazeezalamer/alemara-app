import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebaseConfig';
import { VALIDATION_LIMITS } from '../types/diwaniya';
import { boxartToR2, cacheDelete, cacheGet, cachePut, deleteFromR2, disableR2, downloadFromR2, r2Enabled, uploadToR2 } from './mediaStore';

const memoryMediaCache = new Map<string, string>();
const memoryVoiceBlobUrlCache = new Map<string, string>();

export function createSafeId(prefix = 'id'): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

/** A tiny media doc pointing at an R2 file (no data in Firestore). */
/** Biggest file (in chunks) still written to Firestore when R2 can't take it. */
const FIRESTORE_FALLBACK_MAX_CHUNKS = 3;

async function writeR2MediaDoc(params: {
  mediaId: string;
  ownerUid: string;
  kind: string;
  mimeType: string;
  r2: { key: string; size: number } | null;
}): Promise<boolean> {
  if (!params.r2) return false;
  try {
    await writeR2Doc({ ...params, r2: params.r2 });
    return true;
  } catch {
    // e.g. the rules that allow R2 docs aren't deployed yet: use the old way this session.
    disableR2();
    return false;
  }
}

/** Admin: a game's automatic cover, kept in our R2 as a chat_image media doc (one write). */
export async function saveBoxartAsMedia(ownerUid: string, url: string): Promise<{ mediaId: string; size: number }> {
  const r2 = await boxartToR2(url);
  const mediaId = createSafeId('mx');
  await writeR2Doc({ mediaId, ownerUid, kind: 'chat_image', mimeType: r2.type, r2: { key: r2.key, size: r2.size } });
  return { mediaId, size: r2.size };
}

async function writeR2Doc(params: {
  mediaId: string;
  ownerUid: string;
  kind: string;
  mimeType: string;
  r2: { key: string; size: number };
}) {
  await setDoc(doc(db, 'media', params.mediaId), {
    ownerUid: params.ownerUid,
    kind: params.kind,
    mimeType: params.mimeType.slice(0, 64),
    dataUrl: 'r2file',
    r2Key: params.r2.key,
    size: params.r2.size,
    createdAt: serverTimestamp(),
  });
}

function dataUrlToBlob(dataUrl: string): Blob | null {
  const comma = dataUrl.indexOf(',');
  if (!dataUrl.startsWith('data:') || comma === -1) return null;
  const meta = dataUrl.slice(5, comma);
  const mime = meta.split(';')[0] || 'application/octet-stream';
  if (!meta.includes(';base64')) return new Blob([decodeURIComponent(dataUrl.slice(comma + 1))], { type: mime });
  return new Blob([base64ToUint8Array(dataUrl.slice(comma + 1))], { type: mime });
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const sub = bytes.subarray(i, i + CHUNK);
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

function base64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const len = binary.length;
  const buffer = new ArrayBuffer(len);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function compressImageToDataUrl(
  file: File,
  maxDimension = 640,
  quality = 0.78
): Promise<{ dataUrl: string; mimeType: string }> {
  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('تعذر قراءة الصورة'));
      el.src = bitmapUrl;
    });

    const scale = Math.min(1, maxDimension / Math.max(img.width, img.height));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('تعذر معالجة الصورة');
    ctx.drawImage(img, 0, 0, width, height);

    let currentQuality = quality;
    let dataUrl = canvas.toDataURL('image/webp', currentQuality);
    if (!dataUrl.startsWith('data:image/webp')) {
      dataUrl = canvas.toDataURL('image/jpeg', currentQuality);
    }

    // Ensure compressed dataUrl remains well under Firestore media limit
    while (dataUrl.length > VALIDATION_LIMITS.MEDIA_DATA_URL_MAX && currentQuality > 0.35) {
      currentQuality -= 0.12;
      dataUrl = canvas.toDataURL('image/jpeg', currentQuality);
    }

    if (dataUrl.length > VALIDATION_LIMITS.MEDIA_DATA_URL_MAX) {
      throw new Error('حجم الصورة كبير جداً حتى بعد الضغط، يرجى اختيار صورة أصغر');
    }

    const mimeType = dataUrl.startsWith('data:image/webp') ? 'image/webp' : 'image/jpeg';
    return { dataUrl, mimeType };
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}

/** HEIC/HEIF from an iPhone (by type or by name, since some browsers leave type empty). */
export const isHeicFile = (file: File) =>
  /image\/hei[cf]/i.test(file.type) || /\.(heic|heif)$/i.test(file.name || '');

type Decoded = { source: CanvasImageSource; width: number; height: number; close: () => void };

async function decodeImage(file: File): Promise<Decoded> {
  // createImageBitmap honours the EXIF rotation and decodes off the main thread.
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions);
      return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() };
    } catch {
      // fall back to <img> (older Safari)
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('decode'));
      el.src = url;
    });
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => {} };
  } finally {
    // The decoded <img> keeps its pixels after the URL goes.
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

/**
 * Every chat image goes out as WebP (or JPEG where WebP can't be made), at most
 * 1600 px on its longest side and quality 0.82, so HEIC, huge PNGs and odd formats
 * never reach other phones. If that is still over the stored-size limit, the quality
 * and then the size step down until it fits.
 */
export async function prepareChatImage(
  file: File,
  opts: { maxDimension?: number; quality?: number; maxChars?: number } = {}
): Promise<{ dataUrl: string; mimeType: 'image/webp' | 'image/jpeg'; width: number; height: number }> {
  const maxDimension = opts.maxDimension ?? 1600;
  const quality = opts.quality ?? 0.82;
  const maxChars = opts.maxChars ?? VALIDATION_LIMITS.MEDIA_DATA_URL_MAX;

  let decoded: Decoded;
  try {
    decoded = await decodeImage(file);
  } catch {
    throw new Error(
      isHeicFile(file)
        ? 'الصورة بصيغة HEIC وجهازك ما يقدر يفتحها. من إعدادات الكاميرا اختر «الأكثر توافقاً» أو أرسلها لقطة شاشة'
        : 'ما قدرنا نفتح الصورة، يمكن صيغتها ما تنقرأ. جرّب صورة ثانية'
    );
  }
  try {
    if (!decoded.width || !decoded.height) throw new Error('ما قدرنا نقرأ مقاس الصورة');
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('جهازك ما قدر يجهّز الصورة');

    let scale = Math.min(1, maxDimension / Math.max(decoded.width, decoded.height));
    let webpOk: boolean | null = null;
    for (let attempt = 0; attempt < 6; attempt++) {
      const width = Math.max(1, Math.round(decoded.width * scale));
      const height = Math.max(1, Math.round(decoded.height * scale));
      canvas.width = width;
      canvas.height = height;
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(decoded.source, 0, 0, width, height);

      for (let q = quality; q >= 0.55 - 1e-9; q -= 0.09) {
        if (webpOk !== false) {
          const webp = canvas.toDataURL('image/webp', q);
          webpOk = webp.startsWith('data:image/webp');
          if (webpOk && webp.length <= maxChars) return { dataUrl: webp, mimeType: 'image/webp', width, height };
        }
        if (!webpOk) {
          // JPEG has no transparency: put a white floor under see-through PNGs.
          ctx.globalCompositeOperation = 'destination-over';
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, width, height);
          ctx.globalCompositeOperation = 'source-over';
          const jpeg = canvas.toDataURL('image/jpeg', q);
          if (jpeg.length <= maxChars) return { dataUrl: jpeg, mimeType: 'image/jpeg', width, height };
        }
      }
      scale *= 0.8;
    }
    throw new Error('الصورة كبيرة حيل حتى بعد الضغط، جرّب صورة أصغر');
  } finally {
    decoded.close();
  }
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('تعذر تحويل الملف'));
      }
    };
    reader.onerror = () => reject(new Error('تعذر قراءة الملف'));
    reader.readAsDataURL(blob);
  });
}

export async function uploadMediaAsset(params: {
  ownerUid: string;
  kind: 'avatar' | 'portrait' | 'chat_image' | 'chat_voice' | 'chat_video' | 'chat_file';
  mimeType: string;
  dataUrl: string;
  /** Seconds the file may live in R2 (a story); it is deleted for good after that. */
  ttlSec?: number;
  /** How much has gone up (0..1), and a way to stop it. */
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}): Promise<string> {
  if (params.dataUrl.length > VALIDATION_LIMITS.MEDIA_DATA_URL_MAX) {
    throw new Error('حجم الملف يتجاوز الحد المسموح به');
  }
  const mediaId = createSafeId('m');
  const path = `media/${mediaId}`;
  try {
    const asBlob = dataUrlToBlob(params.dataUrl);
    const r2 = asBlob ? await uploadToR2(asBlob, params.kind, params.mimeType, params.signal, params.ttlSec, params.onProgress) : null;
    if (params.signal?.aborted) throw new DOMException('cancelled', 'AbortError');
    if (await writeR2MediaDoc({ mediaId, ownerUid: params.ownerUid, kind: params.kind, mimeType: params.mimeType, r2 })) {
      memoryMediaCache.set(mediaId, params.dataUrl);
      void cachePut(mediaId, { dataUrl: params.dataUrl });
      return mediaId;
    }
    await setDoc(doc(db, 'media', mediaId), {
      ownerUid: params.ownerUid,
      kind: params.kind,
      mimeType: params.mimeType.slice(0, 64),
      dataUrl: params.dataUrl,
      createdAt: serverTimestamp(),
    });
    memoryMediaCache.set(mediaId, params.dataUrl);
    void cachePut(mediaId, { dataUrl: params.dataUrl });
    return mediaId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function uploadChunkedVoiceAsset(params: {
  ownerUid: string;
  mimeType: string;
  blob: Blob;
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}): Promise<string> {
  const chunkRawSize = VALIDATION_LIMITS.VOICE_CHUNK_RAW_BYTES;
  const totalChunks = Math.max(1, Math.ceil(params.blob.size / chunkRawSize));
  if (totalChunks > 20) {
    throw new Error('حجم التسجيل الصوتي كبير جداً، حد الرسالة ٣ دقائق.');
  }

  const mediaId = createSafeId('mv');
  const cleanMime = (params.mimeType || 'audio/webm').slice(0, 64);
  const parentPath = `media/${mediaId}`;

  try {
    const r2 = await uploadToR2(params.blob, 'chat_voice', cleanMime, params.signal, undefined, params.onProgress);
    if (params.signal?.aborted) throw new DOMException('cancelled', 'AbortError');
    if (await writeR2MediaDoc({ mediaId, ownerUid: params.ownerUid, kind: 'chat_voice', mimeType: cleanMime, r2 })) {
      const typed = new Blob([params.blob], { type: cleanMime });
      memoryVoiceBlobUrlCache.set(mediaId, URL.createObjectURL(typed));
      void cachePut(mediaId, { blob: typed, mimeType: cleanMime });
      return mediaId;
    }
    await setDoc(doc(db, 'media', mediaId), {
      ownerUid: params.ownerUid,
      kind: 'chat_voice',
      mimeType: cleanMime,
      dataUrl: 'chunked',
      chunkCount: totalChunks,
      createdAt: serverTimestamp(),
    });

    const batch = writeBatch(db);
    for (let i = 0; i < totalChunks; i += 1) {
      const start = i * chunkRawSize;
      const end = Math.min(params.blob.size, start + chunkRawSize);
      const sliceBuffer = await params.blob.slice(start, end).arrayBuffer();
      const base64Chunk = uint8ArrayToBase64(new Uint8Array(sliceBuffer));
      batch.set(doc(db, 'media', mediaId, 'voiceChunks', String(i)), {
        ownerUid: params.ownerUid,
        index: i,
        data: base64Chunk,
        createdAt: serverTimestamp(),
      });
    }
    await batch.commit();

    const typedBlob = new Blob([params.blob], { type: cleanMime });
    const blobUrl = URL.createObjectURL(typedBlob);
    memoryVoiceBlobUrlCache.set(mediaId, blobUrl);
    void cachePut(mediaId, { blob: typedBlob, mimeType: cleanMime });
    return mediaId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, parentPath);
  }
}

export async function fetchMediaDataUrl(mediaId: string): Promise<string | null> {
  if (!mediaId) return null;
  const cached = memoryMediaCache.get(mediaId);
  if (cached) return cached;
  const stored = await cacheGet(mediaId);
  if (stored?.dataUrl) {
    memoryMediaCache.set(mediaId, stored.dataUrl);
    return stored.dataUrl;
  }
  if (stored?.blob) {
    const fromBlob = await blobToDataUrl(stored.blob);
    memoryMediaCache.set(mediaId, fromBlob);
    return fromBlob;
  }

  const path = `media/${mediaId}`;
  try {
    const snap = await getDoc(doc(db, 'media', mediaId));
    if (!snap.exists()) return null;
    const data = snap.data() as { dataUrl?: string; r2Key?: string; mimeType?: string };
    if (data.r2Key) {
      const blob = await downloadFromR2(data.r2Key, data.mimeType);
      if (!blob) return null;
      const fromR2 = await blobToDataUrl(blob);
      memoryMediaCache.set(mediaId, fromR2);
      void cachePut(mediaId, { dataUrl: fromR2 });
      return fromR2;
    }
    const dataUrl = data.dataUrl;
    if (dataUrl && dataUrl !== 'chunked' && dataUrl !== 'r2file') {
      memoryMediaCache.set(mediaId, dataUrl);
      void cachePut(mediaId, { dataUrl });
      return dataUrl;
    }
    return null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function fetchVoiceBlobUrl(
  mediaId: string,
  preferredMimeType?: string
): Promise<string | null> {
  if (!mediaId) return null;
  const cached = memoryVoiceBlobUrlCache.get(mediaId);
  if (cached) return cached;
  const remember = (blob: Blob, mime: string) => {
    const url = URL.createObjectURL(blob);
    memoryVoiceBlobUrlCache.set(mediaId, url);
    void cachePut(mediaId, { blob, mimeType: mime });
    return url;
  };
  const stored = await cacheGet(mediaId);
  if (stored?.blob) {
    const mime = preferredMimeType || stored.mimeType || stored.blob.type;
    const typed = mime && stored.blob.type !== mime ? new Blob([stored.blob], { type: mime }) : stored.blob;
    const url = URL.createObjectURL(typed);
    memoryVoiceBlobUrlCache.set(mediaId, url);
    return url;
  }

  const path = `media/${mediaId}`;
  try {
    const snap = await getDoc(doc(db, 'media', mediaId));
    if (!snap.exists()) return null;
    const docData = snap.data() as {
      mimeType?: string;
      dataUrl?: string;
      chunkCount?: number;
      r2Key?: string;
    };
    const resolvedMime = preferredMimeType || docData.mimeType || 'audio/webm';

    if (docData.r2Key) {
      const blob = await downloadFromR2(docData.r2Key, resolvedMime);
      return blob ? remember(blob, resolvedMime) : null;
    }

    if (docData.chunkCount && docData.chunkCount > 0) {
      const chunksPath = `media/${mediaId}/voiceChunks`;
      const chunksSnap = await getDocs(
        query(collection(db, chunksPath), orderBy('index', 'asc'), limit(25))
      );
      if (chunksSnap.empty) return null;

      const sortedDocs = chunksSnap.docs
        .map((d) => d.data() as { index: number; data: string })
        .sort((a, b) => a.index - b.index);

      const parts = sortedDocs.map((chunk) => base64ToUint8Array(chunk.data));
      return remember(new Blob(parts, { type: resolvedMime }), resolvedMime);
    }

    // Legacy single-document voice note fallback -> rebuild into Blob URL
    if (docData.dataUrl && docData.dataUrl !== 'chunked' && docData.dataUrl !== 'r2file') {
      const commaIdx = docData.dataUrl.indexOf(',');
      if (commaIdx !== -1) {
        const b64 = docData.dataUrl.slice(commaIdx + 1);
        const bytes = base64ToUint8Array(b64);
        return remember(new Blob([bytes], { type: resolvedMime }), resolvedMime);
      }
      const res = await fetch(docData.dataUrl);
      const rawBlob = await res.blob();
      return remember(new Blob([rawBlob], { type: resolvedMime }), resolvedMime);
    }

    return null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

/* ---------- Large media (stories): chunked upload, same free Firestore approach ---------- */

/**
 * Uploads any blob (e.g. a 40-second story video) as a media doc + base64 chunks,
 * like voice notes. Chunks are written a few at a time to stay under request limits.
 */
export async function uploadChunkedBlobAsset(params: {
  ownerUid: string;
  kind: 'chat_video' | 'chat_image' | 'chat_file' | 'radio_audio' | 'sticker' | 'sticker_src' | 'game_rom';
  mimeType: string;
  blob: Blob;
  onProgress?: (fraction: number) => void;
  /** Stops between batches; what was written so far is deleted. */
  signal?: AbortSignal;
  /** Seconds the file may live in R2 (a story); it is deleted for good after that. */
  ttlSec?: number;
}): Promise<string> {
  const aborted = () => {
    if (params.signal?.aborted) throw new DOMException('cancelled', 'AbortError');
  };
  aborted();
  const mediaId = createSafeId('mx');
  const cleanMime = (params.mimeType || 'video/mp4').slice(0, 64);
  const parentPath = `media/${mediaId}`;
  try {
    params.onProgress?.(0.05);
    // R2 is the way for anything big. A failed try is usually the network: try again before
    // thinking of Firestore, whose chunk fallback burns the daily write quota (20 writes a try).
    const upProgress = params.onProgress ? (f: number) => params.onProgress?.(0.05 + f * 0.9) : undefined;
    let r2 = await uploadToR2(params.blob, params.kind, cleanMime, params.signal, params.ttlSec, upProgress);
    for (let retry = 0; !r2 && retry < 2 && r2Enabled(); retry += 1) {
      aborted();
      await new Promise((resolve) => window.setTimeout(resolve, 1500 * (retry + 1)));
      aborted();
      r2 = await uploadToR2(params.blob, params.kind, cleanMime, params.signal, params.ttlSec, upProgress);
    }
    aborted();
    if (await writeR2MediaDoc({ mediaId, ownerUid: params.ownerUid, kind: params.kind, mimeType: cleanMime, r2 })) {
      params.onProgress?.(1);
      const typed = new Blob([params.blob], { type: cleanMime });
      memoryVoiceBlobUrlCache.set(mediaId, URL.createObjectURL(typed));
      void cachePut(mediaId, { blob: typed, mimeType: cleanMime });
      return mediaId;
    }
    const chunkRawSize = VALIDATION_LIMITS.VOICE_CHUNK_RAW_BYTES;
    const totalChunks = Math.max(1, Math.ceil(params.blob.size / chunkRawSize));
    // Only small files may still go into Firestore (a few writes). Anything bigger would eat the
    // free daily quota, so it fails here and the person tries again instead.
    if (totalChunks > FIRESTORE_FALLBACK_MAX_CHUNKS) {
      throw new Error('ما انرفع المقطع، تأكد من النت وجرّب مرة ثانية.');
    }
    // A radio clip may be up to 10 MB (24 chunks); the rules allow 20 for the rest.
    const maxChunks = params.kind === 'radio_audio' ? 24 : 20;
    if (totalChunks > maxChunks) {
      throw new Error(
        params.kind === 'game_rom'
          ? 'اللعبة أكبر من 8 ميقا.'
          : params.kind === 'chat_file'
            ? 'الملف كبير، وبدون التخزين الجديد الحد تقريباً ٦ ميقا.'
            : 'المقطع كبير حيل حتى بعد الضغط، اختر مقطع أقصر.'
      );
    }
    await setDoc(doc(db, 'media', mediaId), {
      ownerUid: params.ownerUid,
      kind: params.kind,
      mimeType: cleanMime,
      dataUrl: 'chunked',
      chunkCount: totalChunks,
      createdAt: serverTimestamp(),
    });
    const PER_BATCH = 3;
    for (let first = 0; first < totalChunks; first += PER_BATCH) {
      const batch = writeBatch(db);
      for (let i = first; i < Math.min(totalChunks, first + PER_BATCH); i += 1) {
        const start = i * chunkRawSize;
        const end = Math.min(params.blob.size, start + chunkRawSize);
        const buf = await params.blob.slice(start, end).arrayBuffer();
        batch.set(doc(db, 'media', mediaId, 'voiceChunks', String(i)), {
          ownerUid: params.ownerUid,
          index: i,
          data: uint8ArrayToBase64(new Uint8Array(buf)),
          createdAt: serverTimestamp(),
        });
      }
      aborted();
      await batch.commit();
      params.onProgress?.(Math.min(1, (first + PER_BATCH) / totalChunks));
      if (params.signal?.aborted) {
        await deleteMediaAsset(mediaId).catch(() => {});
        aborted();
      }
    }
    const typedBlob = new Blob([params.blob], { type: cleanMime });
    memoryVoiceBlobUrlCache.set(mediaId, URL.createObjectURL(typedBlob));
    void cachePut(mediaId, { blob: typedBlob, mimeType: cleanMime });
    return mediaId;
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      await deleteMediaAsset(mediaId).catch(() => {});
      throw error;
    }
    // Our own size message (not a Firestore error): show it as is.
    if (error instanceof Error && !(error as { code?: string }).code) throw error;
    handleFirestoreError(error, OperationType.CREATE, parentPath);
  }
}

/** Blob URL for chunked media (voice notes, story videos). */
export const fetchChunkedBlobUrl = fetchVoiceBlobUrl;

/** Forget this phone's copies of a file (memory and IndexedDB), so the next load downloads it again. */
export function forgetMediaCache(mediaId: string) {
  memoryMediaCache.delete(mediaId);
  const u = memoryVoiceBlobUrlCache.get(mediaId);
  if (u) URL.revokeObjectURL(u);
  memoryVoiceBlobUrlCache.delete(mediaId);
  void cacheDelete(mediaId);
}

/** Deletes a media doc and its chunks (owner only). */
export async function deleteMediaAsset(mediaId: string): Promise<void> {
  if (!mediaId) return;
  try {
    const chunks = await getDocs(
      query(collection(db, `media/${mediaId}/voiceChunks`), limit(25))
    );
    if (!chunks.empty) {
      const batch = writeBatch(db);
      chunks.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
  } catch {
    // no chunks / no access
  }
  // A file kept in R2: take it out of there too (one read of the tiny media doc).
  try {
    const snap = await getDoc(doc(db, 'media', mediaId));
    const r2Key = snap.exists() ? String(snap.data().r2Key || '') : '';
    if (r2Key) await deleteFromR2(r2Key);
  } catch {
    // no access / offline: the doc still goes below
  }
  const { deleteDoc } = await import('firebase/firestore');
  await deleteDoc(doc(db, 'media', mediaId)).catch(() => {});
  memoryMediaCache.delete(mediaId);
  memoryVoiceBlobUrlCache.delete(mediaId);
  void cacheDelete(mediaId);
}

export function readVideoDuration(file: Blob): Promise<number> {
  return probeVideo(file).then((p) => p.duration);
}

/** File looks like a video (iOS sometimes leaves file.type empty for .MOV). */
export function isVideoFile(file: File): boolean {
  return file.type.startsWith('video/') || /\.(mov|mp4|m4v|webm|3gp|qt|hevc|mkv)$/i.test(file.name);
}

/**
 * A format every phone can play back (mp4/webm). iPhone .MOV (QuickTime, often HEVC)
 * plays on iPhones but not on most Android phones, so it gets re-encoded.
 */
export function isPortableVideo(file: Blob & { name?: string }): boolean {
  const t = (file.type || '').toLowerCase();
  if (t.includes('quicktime') || /\.(mov|qt|hevc)$/i.test(file.name || '')) return false;
  return t.startsWith('video/mp4') || t.startsWith('video/webm') || /\.(mp4|m4v|webm)$/i.test(file.name || '');
}

export interface VideoProbe {
  /** Seconds, 0 when unknown. */
  duration: number;
  /** This browser decoded a frame (so it can preview and re-encode it). */
  playable: boolean;
  width: number;
  height: number;
}

/**
 * Loads a picked video far enough to know its length and whether this browser can
 * decode it. Never hangs: iOS sometimes fires neither loadedmetadata nor error for
 * a blob, so everything is bounded by a timeout.
 */
export function probeVideo(file: Blob, timeoutMs = 8000): Promise<VideoProbe> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement('video');
    v.preload = 'auto';
    v.muted = true;
    v.playsInline = true;
    v.setAttribute('playsinline', '');
    let duration = 0;
    let settled = false;
    const done = (playable: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      const res = {
        duration: Number.isFinite(v.duration) && v.duration > 0 ? v.duration : duration,
        playable: playable && v.videoWidth > 0,
        width: v.videoWidth,
        height: v.videoHeight,
      };
      v.removeAttribute('src');
      v.load();
      URL.revokeObjectURL(url);
      resolve(res);
    };
    const timer = window.setTimeout(() => done(v.readyState >= 2), timeoutMs);
    v.onloadedmetadata = () => {
      if (Number.isFinite(v.duration) && v.duration > 0) duration = v.duration;
      else {
        // Some recordings report Infinity until seeked to the end.
        v.ontimeupdate = () => {
          v.ontimeupdate = null;
          if (Number.isFinite(v.duration)) duration = v.duration;
          v.currentTime = 0;
        };
        v.currentTime = 1e7;
      }
    };
    v.onloadeddata = () => {
      if (duration > 0 || (Number.isFinite(v.duration) && v.duration > 0)) done(true);
      else window.setTimeout(() => done(true), 600);
    };
    v.onerror = () => done(false);
    v.src = url;
    v.load();
  });
}

/**
 * Re-encodes a video to at most 720p (~1.2 Mbps) by playing it into a canvas and
 * recording it, keeping [startSec, startSec + maxSec]. Runs in real time.
 * Falls back to the original file when the browser can't record.
 */
export async function compressVideoForStory(
  file: File,
  opts: { startSec: number; maxSec: number; onProgress?: (f: number) => void }
): Promise<{ blob: Blob; mimeType: string; durationSec: number }> {
  const fullDuration = await readVideoDuration(file);
  const portable = isPortableVideo(file);
  const want = Math.min(opts.maxSec, Math.max(1, fullDuration - opts.startSec || opts.maxSec));

  const canRecord =
    typeof MediaRecorder !== 'undefined' &&
    typeof HTMLCanvasElement.prototype.captureStream === 'function';
  const mimeType = !canRecord
    ? ''
    : ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find(
        (t) => MediaRecorder.isTypeSupported?.(t)
      ) || '';

  if (!canRecord || !mimeType) {
    if (fullDuration > opts.maxSec + 0.5) {
      throw new Error('المقطع لازم ما يزيد عن ٤٠ ثانية');
    }
    return { blob: file, mimeType: file.type || 'video/quicktime', durationSec: Math.round(want) };
  }

  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.src = url;
  video.playsInline = true;
  video.muted = false;
  video.preload = 'auto';
  video.crossOrigin = 'anonymous';

  try {
    await new Promise<void>((resolve, reject) => {
      const t = window.setTimeout(() => reject(new Error('READ')), 12000);
      video.onloadeddata = () => {
        window.clearTimeout(t);
        resolve();
      };
      video.onerror = () => {
        window.clearTimeout(t);
        reject(new Error('READ'));
      };
      video.load();
    });
    if (!video.videoWidth || !video.videoHeight) throw new Error('READ');
    const scale = Math.min(1, 720 / Math.min(video.videoWidth, video.videoHeight || 720));
    const w = Math.max(2, Math.round((video.videoWidth * scale) / 2) * 2);
    const h = Math.max(2, Math.round((video.videoHeight * scale) / 2) * 2);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas');

    const stream = canvas.captureStream(30);
    // Audio: route the video's sound into the recording (silent for the user).
    let audioCtx: AudioContext | null = null;
    try {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      audioCtx = new AC();
      audioCtx.resume().catch(() => {});
      const src = audioCtx.createMediaElementSource(video);
      const dest = audioCtx.createMediaStreamDestination();
      src.connect(dest);
      dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
    } catch {
      video.muted = true;
    }

    const recorder = new MediaRecorder(stream, {
      mimeType,
      videoBitsPerSecond: 1_200_000,
      audioBitsPerSecond: 64_000,
    });
    const parts: Blob[] = [];
    recorder.ondataavailable = (e) => e.data.size > 0 && parts.push(e.data);

    video.currentTime = Math.max(0, opts.startSec);
    await new Promise<void>((r) => {
      video.onseeked = () => r();
      window.setTimeout(r, 1500);
    });

    const endAt = opts.startSec + want;
    let raf = 0;
    const draw = () => {
      ctx.drawImage(video, 0, 0, w, h);
      opts.onProgress?.(Math.min(1, (video.currentTime - opts.startSec) / want));
      if (video.currentTime >= endAt || video.ended) {
        video.pause();
        if (recorder.state !== 'inactive') recorder.stop();
        return;
      }
      raf = requestAnimationFrame(draw);
    };
    const stopped = new Promise<void>((r) => (recorder.onstop = () => r()));
    recorder.start(1000);
    try {
      await video.play();
    } catch {
      // Autoplay with sound refused (no tap anymore): keep the picture, drop the sound.
      video.muted = true;
      await video.play();
    }
    // Stuck playback must not hang forever.
    const guard = window.setTimeout(() => {
      if (recorder.state !== 'inactive') recorder.stop();
    }, (want + 15) * 1000);
    draw();
    await stopped;
    window.clearTimeout(guard);
    cancelAnimationFrame(raf);
    audioCtx?.close().catch(() => {});
    stream.getTracks().forEach((t) => t.stop());
    const blob = new Blob(parts, { type: mimeType.split(';')[0] });
    if (blob.size < 1000) throw new Error('EMPTY');
    // Keep whichever is smaller when no trimming was needed (only for mp4/webm:
    // a .MOV is always re-encoded so Android phones can play it).
    if (portable && opts.startSec === 0 && fullDuration > 0 && fullDuration <= opts.maxSec + 0.5 && file.size < blob.size) {
      return { blob: file, mimeType: file.type || 'video/mp4', durationSec: Math.round(want) };
    }
    return { blob, mimeType: mimeType.split(';')[0], durationSec: Math.round(want) };
  } catch (err) {
    console.warn('[story] video re-encode failed', err);
    const unreadable = err instanceof Error && err.message === 'READ';
    if (!unreadable && fullDuration > 0 && fullDuration <= opts.maxSec + 0.5) {
      // This phone plays it, only re-encoding failed: send it as it is.
      return { blob: file, mimeType: file.type || (portable ? 'video/mp4' : 'video/quicktime'), durationSec: Math.round(want) };
    }
    if (unreadable) {
      throw new Error(
        portable
          ? 'جهازك ما قدر يقرأ هالمقطع، جرّب مقطع ثاني'
          : 'جهازك ما يقدر يقرأ مقطع الآيفون (MOV/HEVC). جرّب من الآيفون نفسه، أو غيّر بالآيفون: الإعدادات ← الكاميرا ← التنسيقات ← «الأكثر توافقاً»'
      );
    }
    throw new Error(
      fullDuration > opts.maxSec + 0.5
        ? 'ما قدرنا نقص المقطع على هالجهاز، اختر مقطع ما يزيد عن ٤٠ ثانية'
        : 'ما قدرنا نجهّز المقطع على هالجهاز، جرّب مقطع ثاني'
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}
