import type { SystemId } from './systems';

/**
 * Everything «الألعاب الفردية» keeps lives on this phone only (IndexedDB «alemara-retro»):
 *   games — the shelf (name, console, CRC, plays, favourite, chosen cover)
 *   roms  — the game files themselves (never uploaded anywhere)
 *   saves — 3 save slots + the automatic one per game (state, picture, time)
 *   kv    — cached libretro database lookups
 */

export interface RetroGame {
  id: string;
  system: SystemId;
  title: string;
  fileName: string;
  /** CRC32 (upper-case hex) of the ROM as the database counts it. */
  crc: string;
  size: number;
  /** No-Intro name, e.g. "Sonic The Hedgehog (USA, Europe)": used for the cover pictures. */
  officialName?: string;
  year?: string;
  addedAt: number;
  lastPlayedAt?: number;
  plays: number;
  favorite?: boolean;
  /** A picture the member chose from his own photos. */
  customCover?: Blob;
  /** Set when this is a copy of a game from «ألعاب الربع المجانية». */
  sharedId?: string;
}

export type SaveSlot = 'auto' | 1 | 2 | 3;

export interface RetroSave {
  key: string;
  gameId: string;
  slot: SaveSlot;
  state: Blob;
  shot: Blob | null;
  /** Battery save (SRAM), when the game has one. */
  sram: Blob | null;
  at: number;
}

const DB_NAME = 'alemara-retro';
const DB_VERSION = 1;
let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('games')) db.createObjectStore('games', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('roms')) db.createObjectStore('roms', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('saves')) {
        const s = db.createObjectStore('saves', { keyPath: 'key' });
        s.createIndex('gameId', 'gameId');
      }
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
}

function done<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function store(name: string, mode: IDBTransactionMode = 'readonly') {
  const db = await openDb();
  return db.transaction(name, mode).objectStore(name);
}

/* ---------- shelf ---------- */

const listeners = new Set<() => void>();
export const onShelfChange = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
const changed = () => listeners.forEach((l) => l());

export async function listGames(): Promise<RetroGame[]> {
  return done((await store('games')).getAll() as IDBRequest<RetroGame[]>);
}

export async function getGame(id: string): Promise<RetroGame | undefined> {
  return done((await store('games')).get(id) as IDBRequest<RetroGame | undefined>);
}

export async function putGame(g: RetroGame): Promise<void> {
  await done((await store('games', 'readwrite')).put(g));
  changed();
}

export async function updateGame(id: string, patch: Partial<RetroGame>): Promise<RetroGame | undefined> {
  const g = await getGame(id);
  if (!g) return undefined;
  const next = { ...g, ...patch };
  await putGame(next);
  return next;
}

/** Adds a game and its file in one go. */
export async function addGame(g: RetroGame, rom: Blob): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(['games', 'roms'], 'readwrite');
    tx.objectStore('roms').put({ id: g.id, data: rom });
    tx.objectStore('games').put(g);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('abort'));
  });
  changed();
}

export async function getRom(id: string): Promise<Blob | null> {
  const row = (await done((await store('roms')).get(id))) as { data: Blob } | undefined;
  return row?.data ?? null;
}

export async function putRom(id: string, data: Blob): Promise<void> {
  await done((await store('roms', 'readwrite')).put({ id, data }));
}

/** Removes the game, its file and its saves. */
export async function deleteGame(id: string): Promise<void> {
  const db = await openDb();
  const saves = await listSaves(id);
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(['games', 'roms', 'saves'], 'readwrite');
    tx.objectStore('games').delete(id);
    tx.objectStore('roms').delete(id);
    saves.forEach((s) => tx.objectStore('saves').delete(s.key));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  changed();
}

/* ---------- saves ---------- */

export const saveKey = (gameId: string, slot: SaveSlot) => `${gameId}:${slot}`;

export async function listSaves(gameId: string): Promise<RetroSave[]> {
  const idx = (await store('saves')).index('gameId');
  return done(idx.getAll(gameId) as IDBRequest<RetroSave[]>);
}

export async function getSave(gameId: string, slot: SaveSlot): Promise<RetroSave | undefined> {
  return done((await store('saves')).get(saveKey(gameId, slot)) as IDBRequest<RetroSave | undefined>);
}

export async function putSave(s: Omit<RetroSave, 'key'>): Promise<RetroSave> {
  const row: RetroSave = { ...s, key: saveKey(s.gameId, s.slot) };
  await done((await store('saves', 'readwrite')).put(row));
  changed();
  return row;
}

/** The newest save (any slot) of every game: for «كمّل من حيث وقفت». */
export async function latestSaves(): Promise<Map<string, RetroSave>> {
  const all = (await done((await store('saves')).getAll())) as RetroSave[];
  const map = new Map<string, RetroSave>();
  all.forEach((s) => {
    const cur = map.get(s.gameId);
    if (!cur || s.at > cur.at) map.set(s.gameId, s);
  });
  return map;
}

/** The newest battery save of a game (kept with every save). */
export async function latestSram(gameId: string): Promise<Blob | null> {
  const list = await listSaves(gameId);
  const withSram = list.filter((s) => s.sram).sort((a, b) => b.at - a.at);
  return withSram[0]?.sram ?? null;
}

/* ---------- small cache ---------- */

export async function kvGet<T>(key: string): Promise<T | undefined> {
  return done((await store('kv')).get(key) as IDBRequest<T | undefined>);
}

export async function kvSet(key: string, value: unknown): Promise<void> {
  await done((await store('kv', 'readwrite')).put(value, key));
}

export const newGameId = () =>
  `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
