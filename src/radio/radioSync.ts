import {
  Timestamp,
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDocFromServer,
  runTransaction,
  serverTimestamp,
  setDoc,
  writeBatch,
  type DocumentData,
} from 'firebase/firestore';
import { db } from '../firebaseConfig';
import { deleteMediaAsset, fetchChunkedBlobUrl } from '../utils/media';
import { deleteCachedClip, getCachedClip, putCachedClip } from './radioCache';

/**
 * الراديو «شغال الآن»: radio/now is what plays, radioQueue what comes next.
 * Every phone works out the position from startedAt (server time, corrected for this
 * phone's clock), so everyone hears the same second. When a clip ends, any phone that is
 * open moves the queue on in a transaction (once, however many phones try).
 */

export const RADIO_MAX_SEC = 600;
export const RADIO_MAX_BYTES = 10 * 1024 * 1024;
export const RADIO_TITLE_MAX = 60;
export const RADIO_QUEUE_MAX = 10;

export interface RadioNow {
  mediaId: string;
  title: string;
  addedBy: string;
  /** Server ms. */
  startedAtMs: number;
  durationSec: number;
  queueId: string;
}

export interface RadioQueueItem {
  id: string;
  mediaId: string;
  title: string;
  addedBy: string;
  /** Server ms (estimated while the write is pending). */
  createdAtMs: number;
  durationSec: number;
}

export const radioNowRef = () => doc(db, 'radio', 'now');
export const radioQueueCol = () => collection(db, 'radioQueue');

const ms = (t: unknown): number | null =>
  t && typeof (t as Timestamp).toMillis === 'function' ? (t as Timestamp).toMillis() : null;

export function parseRadioNow(data: DocumentData | undefined): RadioNow | null {
  if (!data) return null;
  const startedAtMs = ms(data.startedAt);
  if (startedAtMs == null || typeof data.mediaId !== 'string' || !(data.durationSec > 0)) return null;
  return {
    mediaId: data.mediaId,
    title: String(data.title || ''),
    addedBy: String(data.addedBy || ''),
    startedAtMs,
    durationSec: Number(data.durationSec),
    queueId: String(data.queueId || ''),
  };
}

export function parseRadioQueueItem(id: string, data: DocumentData): RadioQueueItem | null {
  if (typeof data.mediaId !== 'string' || !(data.durationSec > 0)) return null;
  return {
    id,
    mediaId: data.mediaId,
    title: String(data.title || ''),
    addedBy: String(data.addedBy || ''),
    createdAtMs: ms(data.createdAt) ?? Date.now(),
    durationSec: Number(data.durationSec),
  };
}

export const radioEndMs = (n: RadioNow) => n.startedAtMs + n.durationSec * 1000;

/* ---------------- Server clock ---------------- */

const OFFSET_KEY = 'alemara.radio.clockOffset';
let clockOffsetMs = (() => {
  try {
    const v = Number(sessionStorage.getItem(OFFSET_KEY));
    return Number.isFinite(v) ? v : 0;
  } catch {
    return 0;
  }
})();
let clockPromise: Promise<number> | null = null;

/** Server time now, as this phone best knows it. */
export const serverNow = () => Date.now() + clockOffsetMs;
export const clockOffset = () => clockOffsetMs;

/**
 * How far this phone's clock is off: write request.time to radioClock/{uid} and read it
 * back (one write and one read per session). Good to about half a round trip.
 */
export function measureClockOffset(uid: string): Promise<number> {
  if (clockPromise) return clockPromise;
  clockPromise = (async () => {
    try {
      if (sessionStorage.getItem(OFFSET_KEY) != null) return clockOffsetMs;
    } catch {
      /* ignore */
    }
    try {
      const ref = doc(db, 'radioClock', uid);
      const t0 = Date.now();
      await setDoc(ref, { t: serverTimestamp() });
      const t1 = Date.now();
      const snap = await getDocFromServer(ref);
      const server = ms(snap.data()?.t);
      if (server != null && t1 - t0 < 8000) {
        clockOffsetMs = Math.round(server - (t0 + t1) / 2);
        try {
          sessionStorage.setItem(OFFSET_KEY, String(clockOffsetMs));
        } catch {
          /* ignore */
        }
      }
    } catch {
      clockPromise = null; // try again next time
    }
    return clockOffsetMs;
  })();
  return clockPromise;
}

/* ---------------- Clips ---------------- */

const urlCache = new Map<string, string>();
const inflight = new Map<string, Promise<string | null>>();

/** A blob: URL for the clip: from this phone (IndexedDB) or downloaded once from Firestore. */
export function loadRadioClip(mediaId: string): Promise<string | null> {
  const hit = urlCache.get(mediaId);
  if (hit) return Promise.resolve(hit);
  const running = inflight.get(mediaId);
  if (running) return running;
  const p = (async () => {
    let blob = await getCachedClip(mediaId);
    if (!blob) {
      const remote = await fetchChunkedBlobUrl(mediaId).catch(() => null);
      if (!remote) return null;
      blob = await fetch(remote).then((r) => r.blob()).catch(() => null);
      if (!blob) return null;
      void putCachedClip(mediaId, blob);
    }
    const url = URL.createObjectURL(blob);
    urlCache.set(mediaId, url);
    return url;
  })().finally(() => inflight.delete(mediaId));
  inflight.set(mediaId, p);
  return p;
}

/** Keep a clip just uploaded from this phone (no need to download it back). */
export function rememberRadioClip(mediaId: string, blob: Blob) {
  void putCachedClip(mediaId, blob);
}

export async function forgetRadioClip(mediaId: string, owned: boolean) {
  const url = urlCache.get(mediaId);
  if (url) {
    urlCache.delete(mediaId);
    URL.revokeObjectURL(url);
  }
  void deleteCachedClip(mediaId);
  if (owned) await deleteMediaAsset(mediaId).catch(() => {});
}

/* ---------------- Moving the queue on ---------------- */

export type RadioPlan =
  | { kind: 'idle' }
  | { kind: 'clear'; fromQueueId: string }
  | {
      kind: 'promote';
      fromQueueId: string | null;
      item: RadioQueueItem;
      /** null: start now (serverTimestamp). */
      startAtMs: number | null;
      /** Queued before it, whose time went by while nobody had the app open. */
      passed: RadioQueueItem[];
    };

/**
 * What radio/now should be at server time `nowMs`: the same, the next clip, or nothing.
 * If several clips' time went by with nobody listening, it works out which one should be
 * playing by now and from when (the last one, already over, if they all went by).
 */
export function planRadio(now: RadioNow | null, queue: RadioQueueItem[], nowMs: number): RadioPlan {
  if (now && radioEndMs(now) > nowMs) return { kind: 'idle' };
  if (queue.length === 0) return now ? { kind: 'clear', fromQueueId: now.queueId } : { kind: 'idle' };
  if (!now) return { kind: 'promote', fromQueueId: null, item: queue[0], startAtMs: null, passed: [] };
  let t = radioEndMs(now);
  let i = 0;
  while (i < queue.length - 1 && t + queue[i].durationSec * 1000 <= nowMs) {
    t += queue[i].durationSec * 1000;
    i += 1;
  }
  // Within a few seconds of the end: just start it now, from the top.
  const startAtMs = nowMs - t < 4000 ? null : t;
  return { kind: 'promote', fromQueueId: now.queueId, item: queue[i], startAtMs, passed: queue.slice(0, i) };
}

/**
 * Carries the plan out in a transaction. Returns false when another phone did it first
 * (or the state moved on): nothing is written then.
 */
export async function applyRadioPlan(plan: RadioPlan): Promise<boolean> {
  if (plan.kind === 'idle') return false;
  return runTransaction(db, async (tx) => {
    const nowSnap = await tx.get(radioNowRef());
    const cur = nowSnap.exists() ? parseRadioNow(nowSnap.data()) : null;
    const curQueueId = nowSnap.exists() ? String(nowSnap.data()?.queueId || '') : null;
    // Someone else moved it on already, or it is still playing: leave it.
    if ((plan.kind === 'clear' || plan.fromQueueId) && curQueueId !== plan.fromQueueId) return false;
    if (plan.kind === 'promote' && !plan.fromQueueId && nowSnap.exists()) return false;
    if (cur && radioEndMs(cur) > serverNow()) return false;
    if (plan.kind === 'clear') {
      tx.delete(radioNowRef());
      return true;
    }
    const qRef = doc(db, 'radioQueue', plan.item.id);
    const qSnap = await tx.get(qRef);
    if (!qSnap.exists()) return false;
    const q = qSnap.data();
    tx.set(radioNowRef(), {
      mediaId: q.mediaId,
      title: q.title,
      addedBy: q.addedBy,
      durationSec: q.durationSec,
      queueId: plan.item.id,
      startedAt: plan.startAtMs == null ? serverTimestamp() : Timestamp.fromMillis(Math.round(plan.startAtMs)),
    });
    tx.delete(qRef);
    plan.passed.forEach((p) => tx.delete(doc(db, 'radioQueue', p.id)));
    return true;
  });
}

/* ---------------- Members and the admin ---------------- */

export async function queueRadioClip(p: { uid: string; mediaId: string; title: string; durationSec: number }) {
  await addDoc(radioQueueCol(), {
    mediaId: p.mediaId,
    title: p.title.trim().slice(0, RADIO_TITLE_MAX),
    addedBy: p.uid,
    durationSec: Math.max(1, Math.min(RADIO_MAX_SEC, Math.round(p.durationSec))),
    createdAt: serverTimestamp(),
  });
}

/** A member takes his clip out of the queue (or the admin anyone's). */
export async function removeQueuedClip(item: RadioQueueItem, currentUid: string, isAdmin: boolean) {
  await deleteDoc(doc(db, 'radioQueue', item.id));
  await forgetRadioClip(item.mediaId, item.addedBy === currentUid || isAdmin);
}

/** «وقّف الراديو» (admin): the clip on air and the whole queue go. */
export async function stopRadio(now: RadioNow | null, queue: RadioQueueItem[]) {
  const batch = writeBatch(db);
  if (now) batch.delete(radioNowRef());
  queue.forEach((q) => batch.delete(doc(db, 'radioQueue', q.id)));
  await batch.commit();
  const clips = [...(now ? [now.mediaId] : []), ...queue.map((q) => q.mediaId)];
  await Promise.all(clips.map((m) => forgetRadioClip(m, true)));
}

/** «تخطّى» (admin): the next clip starts now, or the radio goes quiet. */
export async function skipRadio(now: RadioNow | null, queue: RadioQueueItem[]) {
  if (!now) return;
  if (queue.length === 0) {
    await deleteDoc(radioNowRef());
  } else {
    const next = queue[0];
    const batch = writeBatch(db);
    batch.set(radioNowRef(), {
      mediaId: next.mediaId,
      title: next.title,
      addedBy: next.addedBy,
      durationSec: next.durationSec,
      queueId: next.id,
      startedAt: serverTimestamp(),
    });
    batch.delete(doc(db, 'radioQueue', next.id));
    await batch.commit();
  }
  await forgetRadioClip(now.mediaId, true);
}
