/**
 * Stickers kept on the phone (IndexedDB): each sticker is downloaded from Firestore once.
 * Least recently shown go first when it fills.
 */

const DB_NAME = 'alemara-stickers';
const STORE = 'files';
const MAX_FILES = 400;
const MAX_BYTES = 40 * 1024 * 1024;

interface Row {
  id: string;
  blob: Blob;
  size: number;
  at: number;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;
function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'id' });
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

const done = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

export async function getCachedSticker(id: string): Promise<Blob | null> {
  const db = await openDb();
  if (!db) return null;
  try {
    const store = db.transaction(STORE, 'readwrite').objectStore(STORE);
    const row = (await done(store.get(id))) as Row | undefined;
    if (!row?.blob) return null;
    if (Date.now() - row.at > 60_000) store.put({ ...row, at: Date.now() });
    return row.blob;
  } catch {
    return null;
  }
}

let trimTimer: number | null = null;
export async function putCachedSticker(id: string, blob: Blob): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    await done(db.transaction(STORE, 'readwrite').objectStore(STORE).put({ id, blob, size: blob.size, at: Date.now() } satisfies Row));
  } catch {
    return;
  }
  if (trimTimer != null) return;
  trimTimer = window.setTimeout(async () => {
    trimTimer = null;
    try {
      const all = ((await done(db.transaction(STORE, 'readonly').objectStore(STORE).getAll())) as Row[]).sort((a, b) => b.at - a.at);
      let bytes = 0;
      const drop: string[] = [];
      all.forEach((r, i) => {
        bytes += r.size || 0;
        if (i >= MAX_FILES || bytes > MAX_BYTES) drop.push(r.id);
      });
      if (drop.length) {
        const w = db.transaction(STORE, 'readwrite').objectStore(STORE);
        drop.forEach((d) => w.delete(d));
      }
    } catch {
      /* ignore */
    }
  }, 4000);
}

export async function deleteCachedSticker(id: string): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    db.transaction(STORE, 'readwrite').objectStore(STORE).delete(id);
  } catch {
    /* ignore */
  }
}
