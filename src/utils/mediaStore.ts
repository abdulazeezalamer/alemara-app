/**
 * Where media lives now, so it stops eating the Firestore free read quota:
 *
 *  - New files go to Cloudflare R2 through our Worker (POST /media). Firestore keeps a
 *    tiny media doc with the R2 key only. If R2 isn't set up (or fails), the caller falls
 *    back to the old chunks-in-Firestore way, so nothing breaks.
 *  - Every file, old or new, is kept on the phone in IndexedDB once it's been read, so it
 *    is never read from Firestore twice (media is immutable by id).
 */
import { auth } from '../firebaseConfig';

function workerBase(raw: string | undefined): string {
  const v = (raw || '').trim();
  if (!v) return '';
  try {
    return new URL(v).origin;
  } catch {
    return '';
  }
}

const MEDIA_BASE = workerBase(import.meta.env.VITE_PUSH_ENDPOINT as string | undefined);

/** null = not tried yet; false = the Worker has no R2 bucket, don't try again this session. */
let r2Ready: boolean | null = null;

export function mediaUrl(key: string): string {
  return `${MEDIA_BASE}/media/${key}`;
}

export function disableR2() {
  r2Ready = false;
}

export function r2Enabled(): boolean {
  return Boolean(MEDIA_BASE) && r2Ready !== false;
}

/** Uploads to R2. Returns null (never throws) when R2 isn't available, so the caller falls back. */
/**
 * Admin: has the Worker fetch a libretro box art and keep it in R2 («رف عبدالعزيز» covers).
 * Throws with the reason (e.g. no box art for this game).
 */
export async function boxartToR2(url: string): Promise<{ key: string; size: number; type: string }> {
  const user = auth.currentUser;
  if (!user || !MEDIA_BASE) throw new Error('ما فيه اتصال بالسيرفر');
  const token = await user.getIdToken();
  const res = await fetch(`${MEDIA_BASE}/media/boxart`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  });
  const j = (await res.json().catch(() => ({}))) as { key?: string; size?: number; type?: string; error?: string };
  if (!res.ok || !j.key) throw new Error(`الغلاف: ${j.error || res.status}`);
  return { key: j.key, size: Number(j.size || 0), type: j.type || 'image/png' };
}

/** A POST that reports how much of the body has gone up; answers like fetch's Response. */
function xhrPost(
  url: string,
  headers: Record<string, string>,
  body: Blob,
  signal: AbortSignal | undefined,
  onProgress: (fraction: number) => void
): Promise<Response> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) onProgress(Math.min(1, e.loaded / e.total));
    };
    xhr.onload = () => resolve(new Response(xhr.responseText, { status: xhr.status }));
    xhr.onerror = () => reject(new Error('network'));
    xhr.ontimeout = () => reject(new Error('timeout'));
    const abort = () => {
      xhr.abort();
      reject(new DOMException('cancelled', 'AbortError'));
    };
    if (signal) {
      if (signal.aborted) return abort();
      signal.addEventListener('abort', abort, { once: true });
    }
    xhr.send(body);
  });
}

/** Why the last R2 upload failed (status or error), for the admin's shelf box. */
export let lastR2Error = '';

export async function uploadToR2(
  blob: Blob,
  kind: string,
  mimeType: string,
  signal?: AbortSignal,
  /** Seconds the file may live (a story). The Worker deletes it when the time is up. */
  ttlSec?: number,
  /** How much has gone up (0..1). Given: the upload goes by XHR, which reports it. */
  onProgress?: (fraction: number) => void
): Promise<{ key: string; size: number } | null> {
  if (!r2Enabled()) return null;
  const user = auth.currentUser;
  if (!user) return null;
  try {
    const token = await user.getIdToken();
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      'Content-Type': (mimeType || 'application/octet-stream').slice(0, 64),
      'X-Media-Kind': kind,
      ...(ttlSec && ttlSec > 0 ? { 'X-Media-Ttl': String(Math.round(ttlSec)) } : {}),
    };
    const res = onProgress
      ? await xhrPost(`${MEDIA_BASE}/media`, headers, blob, signal, onProgress)
      : await fetch(`${MEDIA_BASE}/media`, { method: 'POST', headers, body: blob, signal });
    if (res.status === 503) {
      r2Ready = false;
      lastR2Error = 'R2 503';
      return null;
    }
    if (!res.ok) {
      lastR2Error = `R2 ${res.status}${res.status === 413 ? ' (كبيرة)' : res.status === 403 ? ' (ممنوع)' : ''}`;
      return null;
    }
    lastR2Error = '';
    const j = (await res.json()) as { key?: string; size?: number };
    if (!j.key) return null;
    r2Ready = true;
    return { key: j.key, size: Number(j.size || blob.size) };
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e;
    lastR2Error = `R2: ${String((e as Error)?.message || e).slice(0, 60)}`;
    return null;
  }
}

/** Deletes my own file from R2 for good. Best effort: never throws. */
export async function deleteFromR2(key: string): Promise<void> {
  if (!key || !r2Enabled()) return;
  const user = auth.currentUser;
  if (!user) return;
  try {
    const token = await user.getIdToken();
    await fetch(`${MEDIA_BASE}/media/delete`, {
      method: 'POST',
      keepalive: true,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ key }),
    });
  } catch {
    // the Worker's hourly sweep still removes story files
  }
}

export async function downloadFromR2(key: string, mimeType?: string): Promise<Blob | null> {
  try {
    const res = await fetch(mediaUrl(key));
    if (!res.ok) return null;
    const blob = await res.blob();
    return mimeType && blob.type !== mimeType ? new Blob([blob], { type: mimeType }) : blob;
  } catch {
    return null;
  }
}

/* ---------------- On-phone cache (IndexedDB) ---------------- */

const DB_NAME = 'alemara-media-cache';
const STORE = 'm';
const MAX_CACHED_BYTES = 30 * 1024 * 1024;

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

export type CachedMedia = { blob?: Blob; dataUrl?: string; mimeType?: string };

export async function cacheGet(mediaId: string): Promise<CachedMedia | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(mediaId);
      req.onsuccess = () => resolve((req.result as CachedMedia | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function cachePut(mediaId: string, value: CachedMedia): Promise<void> {
  const size = value.blob?.size ?? value.dataUrl?.length ?? 0;
  if (size === 0 || size > MAX_CACHED_BYTES) return;
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(value, mediaId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function cacheDelete(mediaId: string): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    db.transaction(STORE, 'readwrite').objectStore(STORE).delete(mediaId);
  } catch {
    /* ignore */
  }
}
