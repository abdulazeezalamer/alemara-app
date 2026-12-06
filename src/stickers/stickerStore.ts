import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
  Timestamp,
  type DocumentData,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '../firebaseConfig';
import { createSafeId, deleteMediaAsset } from '../utils/media';
import { stickerKey } from './stickerKeys';
import { forgetSticker } from './stickerMedia';

/* ---------------- Types ---------------- */

export type PackType = 'official' | 'community' | 'personal';
export interface StickerPack {
  id: string;
  name: string;
  /** 'emoji:🔥', a sticker key, or ''. */
  iconRef: string;
  type: PackType;
  ownerUid: string;
  visibility: 'private' | 'shared';
  order: number;
  createdAtMs: number;
}
export interface Sticker {
  id: string;
  packId: string;
  mediaRef: string;
  thumbRef: string;
  animated: boolean;
  durationMs: number;
  createdBy: string;
  ownerUid: string;
  shared: boolean;
  order: number;
  editSourceRef: string;
  editSettings: string;
  createdAtMs: number;
  key: string;
}

const ms = (t: unknown) => (t && typeof (t as Timestamp).toMillis === 'function' ? (t as Timestamp).toMillis() : Date.now());

function parsePack(id: string, d: DocumentData): StickerPack | null {
  if (typeof d.name !== 'string' || typeof d.ownerUid !== 'string') return null;
  return {
    id,
    name: d.name,
    iconRef: String(d.iconRef || ''),
    type: (['official', 'community', 'personal'].includes(d.type) ? d.type : 'personal') as PackType,
    ownerUid: d.ownerUid,
    visibility: d.visibility === 'shared' ? 'shared' : 'private',
    order: Number(d.order) || 0,
    createdAtMs: ms(d.createdAt),
  };
}
export function parseSticker(id: string, d: DocumentData): Sticker | null {
  if (typeof d.mediaRef !== 'string' || typeof d.packId !== 'string') return null;
  const thumbRef = d.animated ? String(d.thumbRef || '') : '';
  const durationMs = Number(d.durationMs) || 0;
  return {
    id,
    packId: d.packId,
    mediaRef: d.mediaRef,
    thumbRef,
    animated: !!d.animated,
    durationMs,
    createdBy: String(d.createdBy || ''),
    ownerUid: String(d.ownerUid || ''),
    shared: !!d.shared,
    order: Number(d.order) || 0,
    editSourceRef: String(d.editSourceRef || ''),
    editSettings: String(d.editSettings || ''),
    createdAtMs: ms(d.createdAt),
    key: stickerKey({ id, mediaRef: d.mediaRef, thumbRef, durationMs }),
  };
}

const byOrder = <T extends { order: number; createdAtMs: number }>(a: T, b: T) => a.order - b.order || a.createdAtMs - b.createdAtMs;

/* ---------------- A tiny shared store ---------------- */

function makeStore<T>(initial: T) {
  let value = initial;
  const subs = new Set<() => void>();
  return {
    get: () => value,
    set: (v: T) => {
      value = v;
      subs.forEach((s) => s());
    },
    subscribe: (fn: () => void) => {
      subs.add(fn);
      return () => void subs.delete(fn);
    },
  };
}

/* ---------------- Packs (shared + my own), one listener pair per session ---------------- */

const packStore = makeStore<StickerPack[]>([]);
let packUid = '';
let packUnsubs: Unsubscribe[] = [];
let packUsers = 0;
let packStop: number | null = null;

function startPacks(uid: string) {
  if (packUid === uid && packUnsubs.length) return;
  packUnsubs.forEach((u) => u());
  packUid = uid;
  const shared = new Map<string, StickerPack>();
  const mine = new Map<string, StickerPack>();
  const emit = () => {
    const all = new Map([...shared, ...mine]);
    packStore.set([...all.values()].sort(byOrder));
  };
  const on = (target: Map<string, StickerPack>) => (snap: { docs: Array<{ id: string; data: () => DocumentData }> }) => {
    target.clear();
    snap.docs.forEach((d) => {
      const p = parsePack(d.id, d.data());
      if (p) target.set(p.id, p);
    });
    emit();
  };
  const col = collection(db, 'stickerPacks');
  packUnsubs = [
    onSnapshot(query(col, where('visibility', '==', 'shared'), limit(100)), on(shared), () => {}),
    onSnapshot(query(col, where('ownerUid', '==', uid), limit(100)), on(mine), () => {}),
  ];
}

/** All packs this member sees: official, the family's shared ones, and his own. */
export function useStickerPacks(uid: string | null | undefined, enabled = true): StickerPack[] {
  useEffect(() => {
    if (!uid || !enabled) return;
    packUsers += 1;
    if (packStop != null) window.clearTimeout(packStop);
    startPacks(uid);
    return () => {
      packUsers -= 1;
      // Keep listening a little after the panel closes (it opens again soon, often).
      if (packUsers === 0)
        packStop = window.setTimeout(() => {
          packUnsubs.forEach((u) => u());
          packUnsubs = [];
          packUid = '';
        }, 60_000);
    };
  }, [uid, enabled]);
  return useSyncExternalStore(packStore.subscribe, packStore.get);
}

/* ---------------- Stickers of one pack (only the open tab's) ---------------- */

const packStickerCache = new Map<string, Sticker[]>();

export function useStickersOfPack(pack: StickerPack | null | undefined, uid: string | null | undefined): Sticker[] | null {
  const id = pack?.id || '';
  const shared = pack?.visibility === 'shared';
  const [list, setList] = useState<Sticker[] | null>(() => (id ? packStickerCache.get(id) || null : null));
  useEffect(() => {
    if (!id || !uid) return setList(null);
    setList(packStickerCache.get(id) || null);
    const col = collection(db, 'stickers');
    const q = shared
      ? query(col, where('packId', '==', id), where('shared', '==', true), limit(200))
      : query(col, where('packId', '==', id), where('ownerUid', '==', uid), limit(200));
    return onSnapshot(
      q,
      (snap) => {
        const out = snap.docs.map((d) => parseSticker(d.id, d.data())).filter((s): s is Sticker => !!s).sort(byOrder);
        packStickerCache.set(id, out);
        setList(out);
      },
      () => setList((cur) => cur || [])
    );
  }, [id, shared, uid]);
  return list;
}

/** 🙋 my stickers (all my packs), or «الربع»: what the members shared lately. */
export function useStickerList(kind: 'mine' | 'rab3', uid: string | null | undefined, enabled: boolean): Sticker[] | null {
  const [list, setList] = useState<Sticker[] | null>(() => packStickerCache.get(`@${kind}`) || null);
  useEffect(() => {
    if (!uid || !enabled) return;
    const col = collection(db, 'stickers');
    const q =
      kind === 'mine'
        ? query(col, where('ownerUid', '==', uid), limit(200))
        : query(col, where('shared', '==', true), limit(200));
    return onSnapshot(
      q,
      (snap) => {
        const out = snap.docs
          .map((d) => parseSticker(d.id, d.data()))
          .filter((s): s is Sticker => !!s)
          .sort((a, b) => b.createdAtMs - a.createdAtMs);
        packStickerCache.set(`@${kind}`, out);
        setList(out);
      },
      () => setList((cur) => cur || [])
    );
  }, [kind, uid, enabled]);
  return list;
}

/** One sticker's doc and its pack (for the big preview in the chat). */
export async function getStickerInfo(stickerId: string): Promise<{ sticker: Sticker; pack: StickerPack | null } | null> {
  try {
    const s = await getDoc(doc(db, 'stickers', stickerId));
    if (!s.exists()) return null;
    const sticker = parseSticker(s.id, s.data());
    if (!sticker) return null;
    const p = await getDoc(doc(db, 'stickerPacks', sticker.packId)).catch(() => null);
    return { sticker, pack: p?.exists() ? parsePack(p.id, p.data()) : null };
  } catch {
    return null;
  }
}

/* ---------------- Writing ---------------- */

/** New items go last: seconds since 2023 (the rules keep order under 1e9). */
export const nextStickerOrder = () => Math.round((Date.now() - 1_700_000_000_000) / 1000);

export async function createPack(p: {
  uid: string;
  name: string;
  iconRef?: string;
  type: PackType;
  order?: number;
}): Promise<string> {
  const id = createSafeId('sp');
  await setDoc(doc(db, 'stickerPacks', id), {
    name: p.name.trim().slice(0, 30) || 'ملصقاتي',
    iconRef: (p.iconRef || '').slice(0, 300),
    type: p.type,
    ownerUid: p.uid,
    visibility: p.type === 'personal' ? 'private' : 'shared',
    order: p.order ?? nextStickerOrder(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return id;
}

/** Rename, change the icon or who sees it. The pack's stickers follow its sharing in the same write. */
export async function updatePack(
  pack: StickerPack,
  patch: Partial<Pick<StickerPack, 'name' | 'iconRef' | 'order'>> & { visibility?: 'private' | 'shared' },
  stickers: Sticker[] = []
) {
  const b = writeBatch(db);
  const visibility = pack.type === 'official' ? 'shared' : patch.visibility || pack.visibility;
  const type: PackType = pack.type === 'official' ? 'official' : visibility === 'shared' ? 'community' : 'personal';
  b.update(doc(db, 'stickerPacks', pack.id), {
    ...(patch.name != null ? { name: patch.name.trim().slice(0, 30) || pack.name } : {}),
    ...(patch.iconRef != null ? { iconRef: patch.iconRef.slice(0, 300) } : {}),
    ...(patch.order != null ? { order: patch.order } : {}),
    visibility,
    type,
    updatedAt: serverTimestamp(),
  });
  if (visibility !== pack.visibility)
    stickers.forEach((s) => b.update(doc(db, 'stickers', s.id), { shared: visibility === 'shared', updatedAt: serverTimestamp() }));
  await b.commit();
}

export async function addSticker(p: {
  uid: string;
  pack: StickerPack;
  mediaRef: string;
  thumbRef?: string;
  animated: boolean;
  durationMs?: number;
  editSourceRef?: string;
  editSettings?: string;
  order?: number;
}): Promise<Sticker> {
  const id = createSafeId('st');
  const data = {
    packId: p.pack.id,
    mediaRef: p.mediaRef,
    thumbRef: p.animated ? p.thumbRef || '' : '',
    animated: p.animated,
    durationMs: Math.max(0, Math.min(10_000, Math.round(p.durationMs || 0))),
    createdBy: p.uid,
    ownerUid: p.pack.ownerUid,
    shared: p.pack.visibility === 'shared',
    order: p.order ?? nextStickerOrder(),
    editSourceRef: p.editSourceRef || '',
    editSettings: (p.editSettings || '').slice(0, 4000),
    createdAt: serverTimestamp(),
  };
  await setDoc(doc(db, 'stickers', id), data);
  return parseSticker(id, { ...data, createdAt: Timestamp.now() })!;
}

export async function updateSticker(
  s: Sticker,
  patch: Partial<Pick<Sticker, 'mediaRef' | 'thumbRef' | 'animated' | 'durationMs' | 'editSourceRef' | 'editSettings' | 'order'>>
) {
  await setDoc(
    doc(db, 'stickers', s.id),
    { ...patch, ...(patch.animated === false ? { thumbRef: '' } : {}), updatedAt: serverTimestamp() },
    { merge: true }
  );
}

export async function moveSticker(s: Sticker, to: StickerPack, order = nextStickerOrder()) {
  await setDoc(
    doc(db, 'stickers', s.id),
    { packId: to.id, ownerUid: to.ownerUid, shared: to.visibility === 'shared', order, updatedAt: serverTimestamp() },
    { merge: true }
  );
}

/** New order for a list (pack's stickers, or packs): only what moved is written. */
export async function saveOrder(kind: 'stickers' | 'stickerPacks', ids: string[], current: Map<string, number>) {
  const b = writeBatch(db);
  let n = 0;
  ids.forEach((id, i) => {
    if (current.get(id) === i + 1) return;
    b.update(doc(db, kind, id), { order: i + 1, updatedAt: serverTimestamp() });
    n += 1;
  });
  if (n) await b.commit();
}

/** Deletes the sticker and its files (the files only when they're his: old chat messages keep showing them otherwise). */
export async function deleteSticker(s: Sticker, removeFiles: boolean) {
  await deleteDoc(doc(db, 'stickers', s.id));
  if (removeFiles) {
    for (const ref of [s.editSourceRef].filter(Boolean)) await deleteMediaAsset(ref).catch(() => {});
  }
}

export async function deletePack(pack: StickerPack, stickers: Sticker[], removeFiles: boolean) {
  for (const s of stickers) await deleteSticker(s, removeFiles);
  await deleteDoc(doc(db, 'stickerPacks', pack.id));
}

/* ---------------- Each member's recent / favourites / tab order ---------------- */

export interface StickerPrefs {
  recent: string[];
  favorites: string[];
  tabOrder: string[];
}
const EMPTY: StickerPrefs = { recent: [], favorites: [], tabOrder: [] };
const prefsStore = makeStore<StickerPrefs>(EMPTY);
let prefsUid = '';
let prefsUnsub: Unsubscribe | null = null;
const localKey = (uid: string) => `alemara.stickerPrefs.${uid}`;

function startPrefs(uid: string) {
  if (prefsUid === uid) return;
  prefsUnsub?.();
  prefsUid = uid;
  try {
    const cached = JSON.parse(localStorage.getItem(localKey(uid)) || 'null');
    prefsStore.set({ ...EMPTY, ...(cached || {}) });
  } catch {
    prefsStore.set(EMPTY);
  }
  prefsUnsub = onSnapshot(
    doc(db, 'users', uid, 'prefs', 'stickers'),
    (snap) => {
      if (!snap.exists() || snap.metadata.hasPendingWrites) return;
      const d = snap.data();
      const next: StickerPrefs = {
        recent: Array.isArray(d.recent) ? d.recent.filter((x: unknown) => typeof x === 'string') : [],
        favorites: Array.isArray(d.favorites) ? d.favorites.filter((x: unknown) => typeof x === 'string') : [],
        tabOrder: Array.isArray(d.tabOrder) ? d.tabOrder.filter((x: unknown) => typeof x === 'string') : [],
      };
      prefsStore.set(next);
      try {
        localStorage.setItem(localKey(uid), JSON.stringify(next));
      } catch {
        /* ignore */
      }
    },
    () => {}
  );
}

export function useStickerPrefs(uid: string | null | undefined, enabled = true): StickerPrefs {
  useEffect(() => {
    if (uid && enabled) startPrefs(uid);
  }, [uid, enabled]);
  return useSyncExternalStore(prefsStore.subscribe, prefsStore.get);
}

let prefsTimer: number | null = null;
function writePrefs(uid: string, next: StickerPrefs) {
  prefsStore.set(next);
  try {
    localStorage.setItem(localKey(uid), JSON.stringify(next));
  } catch {
    /* ignore */
  }
  // Several quick taps → one write.
  if (prefsTimer != null) window.clearTimeout(prefsTimer);
  prefsTimer = window.setTimeout(() => {
    prefsTimer = null;
    const v = prefsStore.get();
    void setDoc(doc(db, 'users', uid, 'prefs', 'stickers'), {
      recent: v.recent.slice(0, 30),
      favorites: v.favorites.slice(0, 200),
      tabOrder: v.tabOrder.slice(0, 60),
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  }, 1200);
}

export function pushRecentSticker(uid: string, key: string) {
  const cur = prefsStore.get();
  writePrefs(uid, { ...cur, recent: [key, ...cur.recent.filter((k) => k !== key)].slice(0, 30) });
}
export function toggleFavoriteSticker(uid: string, key: string) {
  const cur = prefsStore.get();
  const has = cur.favorites.includes(key);
  writePrefs(uid, {
    ...cur,
    favorites: has ? cur.favorites.filter((k) => k !== key) : [key, ...cur.favorites].slice(0, 200),
  });
}
export function setStickerTabOrder(uid: string, order: string[]) {
  writePrefs(uid, { ...prefsStore.get(), tabOrder: order.slice(0, 60) });
}
/** Takes a deleted sticker out of recent and favourites. */
export function dropStickerFromPrefs(uid: string, key: string) {
  const cur = prefsStore.get();
  if (!cur.recent.includes(key) && !cur.favorites.includes(key)) return;
  writePrefs(uid, { ...cur, recent: cur.recent.filter((k) => k !== key), favorites: cur.favorites.filter((k) => k !== key) });
}
