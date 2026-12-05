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
