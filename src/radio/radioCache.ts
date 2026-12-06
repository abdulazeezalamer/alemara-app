/**
 * Radio clips kept on the phone (IndexedDB), so a clip is downloaded from Firestore once
 * and not every time the radio comes back to it. A few clips only: the oldest go first.
 */

const DB_NAME = 'alemara-radio';
const STORE = 'clips';
const MAX_CLIPS = 12;
const MAX_BYTES = 80 * 1024 * 1024;

interface CachedClip {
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

const reqDone = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

export async function getCachedClip(id: string): Promise<Blob | null> {
  const db = await openDb();
  if (!db) return null;
  try {
    const store = db.transaction(STORE, 'readwrite').objectStore(STORE);
    const row = (await reqDone(store.get(id))) as CachedClip | undefined;
    if (!row?.blob) return null;
    store.put({ ...row, at: Date.now() });
    return row.blob;
  } catch {
    return null;
  }
}

export async function putCachedClip(id: string, blob: Blob): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    const store = db.transaction(STORE, 'readwrite').objectStore(STORE);
    await reqDone(store.put({ id, blob, size: blob.size, at: Date.now() } satisfies CachedClip));
    // Keep it small: drop the least recently played.
    const all = ((await reqDone(db.transaction(STORE, 'readonly').objectStore(STORE).getAll())) as CachedClip[]).sort(
      (a, b) => b.at - a.at
    );
    let bytes = 0;
    const drop: string[] = [];
    all.forEach((c, i) => {
      bytes += c.size || 0;
      if (i >= MAX_CLIPS || bytes > MAX_BYTES) drop.push(c.id);
    });
    if (drop.length) {
      const w = db.transaction(STORE, 'readwrite').objectStore(STORE);
      drop.forEach((d) => w.delete(d));
    }
  } catch {
    /* quota or private mode: just don't keep it */
  }
}

export async function deleteCachedClip(id: string): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    db.transaction(STORE, 'readwrite').objectStore(STORE).delete(id);
  } catch {
    /* ignore */
  }
}
