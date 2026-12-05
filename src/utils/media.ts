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

const memoryMediaCache = new Map<string, string>();
const memoryVoiceBlobUrlCache = new Map<string, string>();

export function createSafeId(prefix = 'id'): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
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
}): Promise<string> {
  if (params.dataUrl.length > VALIDATION_LIMITS.MEDIA_DATA_URL_MAX) {
    throw new Error('حجم الملف يتجاوز الحد المسموح به');
  }
  const mediaId = createSafeId('m');
  const path = `media/${mediaId}`;
  try {
    await setDoc(doc(db, 'media', mediaId), {
      ownerUid: params.ownerUid,
      kind: params.kind,
      mimeType: params.mimeType.slice(0, 64),
      dataUrl: params.dataUrl,
      createdAt: serverTimestamp(),
    });
    memoryMediaCache.set(mediaId, params.dataUrl);
    return mediaId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function uploadChunkedVoiceAsset(params: {
  ownerUid: string;
  mimeType: string;
  blob: Blob;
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
    return mediaId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, parentPath);
  }
}

export async function fetchMediaDataUrl(mediaId: string): Promise<string | null> {
  if (!mediaId) return null;
  const cached = memoryMediaCache.get(mediaId);
  if (cached) return cached;

  const path = `media/${mediaId}`;
  try {
    const snap = await getDoc(doc(db, 'media', mediaId));
    if (!snap.exists()) return null;
    const dataUrl = snap.data().dataUrl as string | undefined;
    if (dataUrl && dataUrl !== 'chunked') {
      memoryMediaCache.set(mediaId, dataUrl);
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

  const path = `media/${mediaId}`;
  try {
    const snap = await getDoc(doc(db, 'media', mediaId));
    if (!snap.exists()) return null;
    const docData = snap.data() as {
      mimeType?: string;
      dataUrl?: string;
      chunkCount?: number;
    };
    const resolvedMime = preferredMimeType || docData.mimeType || 'audio/webm';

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
      const rebuiltBlob = new Blob(parts, { type: resolvedMime });
      const blobUrl = URL.createObjectURL(rebuiltBlob);
      memoryVoiceBlobUrlCache.set(mediaId, blobUrl);
      return blobUrl;
    }

    // Legacy single-document voice note fallback -> rebuild into Blob URL
    if (docData.dataUrl && docData.dataUrl !== 'chunked') {
      const commaIdx = docData.dataUrl.indexOf(',');
      if (commaIdx !== -1) {
        const b64 = docData.dataUrl.slice(commaIdx + 1);
        const bytes = base64ToUint8Array(b64);
        const blob = new Blob([bytes], { type: resolvedMime });
        const blobUrl = URL.createObjectURL(blob);
        memoryVoiceBlobUrlCache.set(mediaId, blobUrl);
        return blobUrl;
      }
      const res = await fetch(docData.dataUrl);
      const rawBlob = await res.blob();
      const typedBlob = new Blob([rawBlob], { type: resolvedMime });
      const blobUrl = URL.createObjectURL(typedBlob);
      memoryVoiceBlobUrlCache.set(mediaId, blobUrl);
      return blobUrl;
    }

    return null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

/* ---------- Large media (stories): chunked upload, same free Firestore approach ---------- */

/**
 * Uploads any blob (e.g. a 30-second story video) as a media doc + base64 chunks,
 * like voice notes. Chunks are written a few at a time to stay under request limits.
 */
export async function uploadChunkedBlobAsset(params: {
  ownerUid: string;
  kind: 'chat_video' | 'chat_image';
  mimeType: string;
  blob: Blob;
  onProgress?: (fraction: number) => void;
}): Promise<string> {
  const chunkRawSize = VALIDATION_LIMITS.VOICE_CHUNK_RAW_BYTES;
  const totalChunks = Math.max(1, Math.ceil(params.blob.size / chunkRawSize));
  if (totalChunks > 20) {
    throw new Error('المقطع كبير حيل حتى بعد الضغط، اختر مقطع أقصر.');
  }
  const mediaId = createSafeId('mx');
  const cleanMime = (params.mimeType || 'video/mp4').slice(0, 64);
  const parentPath = `media/${mediaId}`;
  try {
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
      await batch.commit();
      params.onProgress?.(Math.min(1, (first + PER_BATCH) / totalChunks));
    }
    memoryVoiceBlobUrlCache.set(
      mediaId,
      URL.createObjectURL(new Blob([params.blob], { type: cleanMime }))
    );
    return mediaId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, parentPath);
  }
}

/** Blob URL for chunked media (voice notes, story videos). */
export const fetchChunkedBlobUrl = fetchVoiceBlobUrl;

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
  const { deleteDoc } = await import('firebase/firestore');
  await deleteDoc(doc(db, 'media', mediaId)).catch(() => {});
  memoryMediaCache.delete(mediaId);
  memoryVoiceBlobUrlCache.delete(mediaId);
}

export function readVideoDuration(file: Blob): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.muted = true;
    v.playsInline = true;
    const done = (d: number) => {
      URL.revokeObjectURL(url);
      resolve(d);
    };
    v.onloadedmetadata = () => {
      if (Number.isFinite(v.duration) && v.duration > 0) return done(v.duration);
      // Some recordings report Infinity until seeked.
      v.currentTime = 1e7;
      v.ontimeupdate = () => {
        v.ontimeupdate = null;
        done(Number.isFinite(v.duration) ? v.duration : 0);
      };
    };
    v.onerror = () => done(0);
    v.src = url;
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
      throw new Error('المقطع لازم ما يزيد عن ٣٠ ثانية');
    }
    return { blob: file, mimeType: file.type || 'video/mp4', durationSec: Math.round(want) };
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
      video.onloadeddata = () => resolve();
      video.onerror = () => reject(new Error('تعذر قراءة المقطع'));
    });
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
    await video.play();
    draw();
    await stopped;
    cancelAnimationFrame(raf);
    audioCtx?.close().catch(() => {});
    stream.getTracks().forEach((t) => t.stop());
    const blob = new Blob(parts, { type: mimeType.split(';')[0] });
    if (blob.size < 1000) throw new Error('empty');
    // Keep whichever is smaller when no trimming was needed.
    if (opts.startSec === 0 && fullDuration <= opts.maxSec + 0.5 && file.size < blob.size) {
      return { blob: file, mimeType: file.type || 'video/mp4', durationSec: Math.round(want) };
    }
    return { blob, mimeType: mimeType.split(';')[0], durationSec: Math.round(want) };
  } catch {
    if (fullDuration <= opts.maxSec + 0.5) {
      return { blob: file, mimeType: file.type || 'video/mp4', durationSec: Math.round(want) };
    }
    throw new Error('ما قدرنا نقص المقطع على هالجهاز، اختر مقطع ما يزيد عن ٣٠ ثانية');
  } finally {
    URL.revokeObjectURL(url);
  }
}
