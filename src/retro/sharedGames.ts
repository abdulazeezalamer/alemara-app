import { useEffect, useState } from 'react';
import { collection, deleteDoc, doc, getDoc, limit, onSnapshot, query, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { db } from '../firebaseConfig';
import { deleteMediaAsset, fetchChunkedBlobUrl, saveBoxartAsMedia, uploadChunkedBlobAsset } from '../utils/media';
import { lastR2Error } from '../utils/mediaStore';
import { boxartUrl, identifyRom, displayName } from './identify';
import { readRomFile, titleFromFileName } from './romFile';
import { getRom, kvGet, kvSet, putRom, type RetroGame } from './romStore';
import { isSystemId, type SystemId } from './systems';

/**
 * «رف عبدالعزيز»: the admin's own shelf shows up for everyone (10 Dec 2026). Any game he adds to his
 * shelf goes up by itself with its cover (shelfSync below); his brothers see it in their launcher,
 * download it the first time they press it, and keep their own saves on their phones.
 * sharedGames/{id} holds the details (sourceId = the game's id on his phone); the file and the cover
 * are media docs in R2 (game_rom up to 64 MB; the cover as a chat_image).
 * Only the admin writes; approved members read.
 */

export const SHARED_MAX_BYTES = 64 * 1024 * 1024;

export interface SharedGame {
  id: string;
  title: string;
  system: SystemId;
  fileName: string;
  crc: string;
  size: number;
  mediaId: string;
  officialName?: string;
  year?: string;
  addedBy: string;
  /** The game's id on the admin's phone (games from his shelf). */
  sourceId?: string;
  coverMediaId?: string;
  coverSize?: number;
}

/** The shared list, and whether the first answer from Firestore came (the admin's sync waits for it). */
export function useSharedGamesState(enabled: boolean): { list: SharedGame[]; ready: boolean } {
  const [state, setState] = useState<{ list: SharedGame[]; ready: boolean }>({ list: [], ready: false });
  useEffect(() => {
    if (!enabled) return;
    // includeMetadataChanges: the "from the server now" answer comes even when nothing changed
    // (without it, the admin's sync waited forever when the list on his phone was already right).
    return onSnapshot(
      query(collection(db, 'sharedGames'), limit(100)),
      { includeMetadataChanges: true },
      (snap) =>
        setState({
          ready: !snap.metadata.fromCache,
          list: snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<SharedGame, 'id'>) }))
            .filter((g) => isSystemId(g.system) && !!g.mediaId),
        }),
      () => setState({ list: [], ready: false })
    );
  }, [enabled]);
  return state;
}

export function useSharedGames(enabled: boolean): SharedGame[] {
  return useSharedGamesState(enabled).list;
}

/* ---------------- covers of shared games (the admin's own pictures) ---------------- */

const coverCache = new Map<string, Promise<Blob | null>>();

/** A shared game's own cover picture (if the admin chose one), downloaded once per session. */
export function fetchSharedCover(g: SharedGame): Promise<Blob | null> {
  if (!g.coverMediaId) return Promise.resolve(null);
  const key = `${g.coverMediaId}`;
  let p = coverCache.get(key);
  if (!p) {
    p = (async () => {
      const url = await fetchChunkedBlobUrl(g.coverMediaId!, 'image/webp');
      if (!url) return null;
      return await (await fetch(url)).blob();
    })().catch(() => null);
    coverCache.set(key, p);
  }
  return p;
}

export function useSharedCovers(list: SharedGame[]): Map<string, Blob> {
  const [covers, setCovers] = useState<Map<string, Blob>>(() => new Map());
  const want = list.filter((g) => g.coverMediaId).map((g) => `${g.id}:${g.coverMediaId}`).join('|');
  useEffect(() => {
    let live = true;
    void Promise.all(list.filter((g) => g.coverMediaId).map(async (g) => [g.id, await fetchSharedCover(g)] as const)).then((pairs) => {
      if (!live) return;
      const m = new Map<string, Blob>();
      for (const [id, b] of pairs) if (b) m.set(id, b);
      setCovers(m);
    });
    return () => {
      live = false;
    };
  }, [want]); // eslint-disable-line react-hooks/exhaustive-deps
  return covers;
}

/** Local id of the phone's copy of a shared game. */
export const sharedLocalId = (id: string) => `shared_${id}`;

/** The shared game's file: this phone's copy, or downloaded once and kept. */
export async function fetchSharedRom(g: SharedGame): Promise<Blob> {
  const local = await getRom(sharedLocalId(g.id));
  if (local) return local;
  const url = await fetchChunkedBlobUrl(g.mediaId, 'application/octet-stream');
  if (!url) throw new Error('ما قدرت أنزّل اللعبة.');
  const blob = await (await fetch(url)).blob();
  await putRom(sharedLocalId(g.id), blob).catch(() => {});
  return blob;
}

/** Admin: reads, identifies and uploads one game for everyone. */
export async function uploadSharedGame(
  uid: string,
  file: File,
  onProgress?: (f: number) => void
): Promise<void> {
  const rom = await readRomFile(file);
  if (rom.bytes.length > SHARED_MAX_BYTES) throw new Error('اللعبة أكبر من 64 ميقا.');
  const who = await identifyRom(rom.system, rom.bytes);
  const mediaId = await uploadChunkedBlobAsset({
    ownerUid: uid,
    kind: 'game_rom',
    mimeType: 'application/octet-stream',
    blob: new Blob([rom.bytes]),
    onProgress,
  });
  const id = `sg${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const data: Record<string, unknown> = {
    title: (who.officialName ? displayName(who.officialName) : titleFromFileName(rom.fileName)).slice(0, 80),
    system: who.system,
    fileName: rom.fileName.slice(0, 120),
    crc: who.crc,
    size: rom.bytes.length,
    mediaId,
    addedBy: uid,
    createdAt: serverTimestamp(),
  };
  if (who.officialName) data.officialName = who.officialName.slice(0, 200);
  if (who.year) data.year = who.year;
  try {
    await setDoc(doc(db, 'sharedGames', id), data);
  } catch (e) {
    await deleteMediaAsset(mediaId).catch(() => {});
    throw e;
  }
}

export async function deleteSharedGame(g: SharedGame): Promise<void> {
  await deleteDoc(doc(db, 'sharedGames', g.id));
  await deleteMediaAsset(g.mediaId).catch(() => {});
}

/* ---------------- «رف عبدالعزيز»: the admin's shelf goes up by itself ---------------- */

/** The shared doc's id for a game on the admin's phone (the same id every time: no doubles). */
export const shelfDocId = (sourceId: string) => `shelf_${sourceId}`.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 120);

const TOMBSTONE = (sourceId: string) => `unshare:${sourceId}`;

/** The admin deleted this game from his shelf: take it off everyone's (done by the next sync). */
export async function markShelfDelete(sourceId: string): Promise<void> {
  await kvSet(TOMBSTONE(sourceId), Date.now()).catch(() => {});
}

async function uploadCover(uid: string, cover: Blob): Promise<string> {
  return uploadChunkedBlobAsset({ ownerUid: uid, kind: 'chat_image', mimeType: cover.type || 'image/webp', blob: cover });
}

/** Puts one game of his shelf up for everyone (the file and the details; the cover comes next). */
export async function publishShelfGame(uid: string, g: RetroGame, onProgress?: (f: number) => void): Promise<SharedGame | null> {
  const rom = await getRom(g.id);
  if (!rom) return null;
  // Already up (a list that was a step behind): never send the whole file twice.
  const there = await getDoc(doc(db, 'sharedGames', shelfDocId(g.id))).catch(() => null);
  if (there?.exists()) return { id: there.id, ...(there.data() as Omit<SharedGame, 'id'>) };
  if (rom.size > SHARED_MAX_BYTES) throw new Error(`${g.title}: أكبر من 64 ميقا.`);
  let mediaId = '';
  try {
    mediaId = await uploadChunkedBlobAsset({
      ownerUid: uid,
      kind: 'game_rom',
      mimeType: 'application/octet-stream',
      blob: rom,
      onProgress,
    });
  } catch (e) {
    throw new Error(`${(e as Error).message || 'ما انرفعت'}${lastR2Error ? ` [${lastR2Error}]` : ''}`);
  }
  const data: Record<string, unknown> = {
    title: (g.title || titleFromFileName(g.fileName)).slice(0, 80),
    system: g.system,
    fileName: (g.fileName || 'game').slice(0, 120),
    crc: (g.crc || '00000000').toUpperCase(),
    size: rom.size,
    mediaId,
    addedBy: uid,
    sourceId: g.id,
    createdAt: serverTimestamp(),
  };
  if (g.officialName) data.officialName = g.officialName.slice(0, 200);
  if (g.year && /^[0-9]{4}$/.test(g.year)) data.year = g.year;
  try {
    await setDoc(doc(db, 'sharedGames', shelfDocId(g.id)), data);
  } catch (e) {
    await deleteMediaAsset(mediaId).catch(() => {});
    throw e;
  }
  return { id: shelfDocId(g.id), ...(data as unknown as Omit<SharedGame, 'id'>) };
}

/** Automatic covers that aren't there (no box art for this game): tried once per session. */
const boxartTried = new Set<string>();

/**
 * The cover and the name on his brothers' shelf = the ones on his: the picture he chose (uploaded from
 * his phone), else the automatic box art (the Worker keeps a copy in our R2). Also when he changes them.
 */
async function refreshShelfGame(uid: string, sg: SharedGame, g: RetroGame): Promise<void> {
  const patch: Record<string, unknown> = {};
  const title = (g.title || '').slice(0, 80);
  if (title && title !== sg.title) patch.title = title;
  let newCover = '';
  if (g.customCover && g.customCover.size !== sg.coverSize) {
    newCover = await uploadCover(uid, g.customCover);
    patch.coverMediaId = newCover;
    patch.coverSize = g.customCover.size;
  } else if (!g.customCover && !sg.coverMediaId && g.officialName && !boxartTried.has(g.id)) {
    const url = boxartUrl(g.system, g.officialName);
    if (url) {
      boxartTried.add(g.id);
      const saved = await saveBoxartAsMedia(uid, url);
      newCover = saved.mediaId;
      patch.coverMediaId = saved.mediaId;
      patch.coverSize = saved.size || 1;
    }
  }
  if (!Object.keys(patch).length) return;
  try {
    await updateDoc(doc(db, 'sharedGames', sg.id), patch);
  } catch (e) {
    if (newCover) await deleteMediaAsset(newCover).catch(() => {});
    throw e;
  }
  if (newCover && sg.coverMediaId) await deleteMediaAsset(sg.coverMediaId).catch(() => {});
}

export async function deleteSharedGameFully(g: SharedGame): Promise<void> {
  await deleteDoc(doc(db, 'sharedGames', g.id));
  await deleteMediaAsset(g.mediaId).catch(() => {});
  if (g.coverMediaId) await deleteMediaAsset(g.coverMediaId).catch(() => {});
}

let syncing = false;
/** A change that came while a sync was running: done right after it. */
let pending: Parameters<typeof syncShelf> | null = null;

/**
 * The admin's phone: makes «رف عبدالعزيز» match his shelf. New games go up (one at a time), changed
 * covers or names are updated, and a game he deleted on this phone comes off. A game missing from his
 * phone without him deleting it (e.g. the phone cleared its storage) is left up for everyone.
 */
export async function syncShelf(
  uid: string,
  mine: RetroGame[],
  shared: SharedGame[],
  onStatus: (text: string | null) => void
): Promise<string[]> {
  if (syncing) {
    pending = [uid, mine, shared, onStatus];
    return [];
  }
  syncing = true;
  const errors: string[] = [];
  try {
    const bySource = new Map(shared.filter((s) => s.sourceId && s.addedBy === uid).map((s) => [s.sourceId!, s]));
    const mineIds = new Set(mine.map((g) => g.id));
    // Deleted on purpose on this phone.
    for (const [sourceId, sg] of bySource) {
      if (mineIds.has(sourceId)) continue;
      if (!(await kvGet(TOMBSTONE(sourceId)).catch(() => undefined))) continue;
      try {
        await deleteSharedGameFully(sg);
        await kvSet(TOMBSTONE(sourceId), null).catch(() => {});
      } catch (e) {
        errors.push(`${sg.title}: ${(e as Error).message || 'ما انحذفت عند الشباب'}`);
      }
    }
    const todo = mine.filter((g) => !bySource.has(g.id));
    for (const [i, g] of todo.entries()) {
      const head = todo.length > 1 ? `يرفع رفّك للشباب ${i + 1} من ${todo.length}` : 'يرفع رفّك للشباب';
      onStatus(`${head}… ${g.title}`);
      try {
        const made = await publishShelfGame(uid, g, (p) => onStatus(`${head}… ${g.title} ${Math.round(p * 100)}٪`));
        if (made) bySource.set(g.id, made);
      } catch (e) {
        errors.push(`${g.title}: ${(e as Error).message || 'ما انرفعت للشباب'}`);
      }
    }
    for (const g of mine) {
      const sg = bySource.get(g.id);
      if (!sg) continue;
      if (!sg.coverMediaId && (g.customCover || g.officialName)) onStatus(`يرفع الأغلفة… ${g.title}`);
      await refreshShelfGame(uid, sg, g).catch((e) => errors.push(`${g.title}: ${(e as Error).message || 'الغلاف ما ارتفع'}`));
    }
  } finally {
    syncing = false;
    onStatus(null);
  }
  if (pending) {
    const next = pending;
    pending = null;
    errors.push(...(await syncShelf(...next)));
  }
  return errors;
}
