/**
 * Every `import … from 'firebase/firestore'` in the app lands here (vite.config.ts alias), so the
 * phone can count its own reads and writes (src/usage/meter.ts) without touching the call sites.
 * Everything is the real Firestore; only these are wrapped, and they behave exactly the same:
 * onSnapshot, getDoc, getDocs, getDocFromServer, setDoc, updateDoc, addDoc, deleteDoc, writeBatch,
 * runTransaction. A counting problem never breaks a call (all of it is inside try/catch).
 */
import * as fs from '@firebase/firestore';
import { count, sectionOf } from './meter';

export * from '@firebase/firestore';

type AnyFn = (...a: any[]) => any;

/** The collection path behind a doc ref, collection ref or query ("other" if it can't tell). */
export function sectionFor(target: unknown): string {
  try {
    const t = target as { path?: unknown; _query?: { path?: { segments?: string[] }; collectionGroup?: string | null } };
    const q = t?._query;
    if (q) {
      if (q.collectionGroup) return `*/${q.collectionGroup}`.slice(0, 60);
      if (q.path?.segments) return sectionOf(q.path.segments.join('/'));
    }
    if (typeof t?.path === 'string') return sectionOf(t.path);
  } catch {
    // fall through
  }
  return 'other';
}

const safe = (fn: () => void) => {
  try {
    fn();
  } catch {
    // never let counting break Firestore
  }
};

/* ---------------- reads ---------------- */

export const onSnapshot = ((target: unknown, ...args: unknown[]) => {
  const section = sectionFor(target);
  let first = true;
  const tally = (snap: any) =>
    safe(() => {
      if (!snap || snap.metadata?.fromCache) return;
      if (typeof snap.docChanges === 'function') {
        // A query: the first answer from the server is the whole result (at least 1), then only
        // what was added or changed (not my own unsent writes).
        if (first) {
          first = false;
          count(section, Math.max(1, snap.size || 0), 0);
          return;
        }
        const n = snap.docChanges().filter((c: any) => c.type !== 'removed' && !c.doc?.metadata?.hasPendingWrites).length;
        count(section, n, 0);
      } else if (!snap.metadata?.hasPendingWrites) {
        first = false;
        count(section, 1, 0);
      }
    });
  const wrap = (fn: unknown) => (typeof fn === 'function' ? (snap: unknown) => (tally(snap), (fn as AnyFn)(snap)) : fn);
  // (target, [options,] next | observer, error?, complete?)
  const out = [...args];
  const i = out.length && out[0] && typeof out[0] === 'object' && !('next' in (out[0] as object)) && typeof out[1] !== 'undefined' ? 1 : 0;
  const cb = out[i];
  if (typeof cb === 'function') out[i] = wrap(cb);
  else if (cb && typeof cb === 'object' && typeof (cb as { next?: unknown }).next === 'function') {
    const obs = cb as { next: AnyFn };
    out[i] = { ...obs, next: wrap(obs.next.bind(obs)) };
  }
  return (fs.onSnapshot as AnyFn)(target, ...out);
}) as typeof fs.onSnapshot;

export const getDoc = (async (ref: any) => {
  const snap = await fs.getDoc(ref);
  safe(() => {
    if (!snap.metadata.fromCache) count(sectionFor(ref), 1, 0);
  });
  return snap;
}) as typeof fs.getDoc;

export const getDocFromServer = (async (ref: any) => {
  const snap = await fs.getDocFromServer(ref);
  safe(() => count(sectionFor(ref), 1, 0));
  return snap;
}) as typeof fs.getDocFromServer;

export const getDocs = (async (q: any) => {
  const snap = await fs.getDocs(q);
  safe(() => {
    if (!snap.metadata.fromCache) count(sectionFor(q), Math.max(1, snap.size), 0);
  });
  return snap;
}) as typeof fs.getDocs;

/* ---------------- writes ---------------- */

export const setDoc = ((ref: any, ...rest: any[]) => {
  safe(() => count(sectionFor(ref), 0, 1));
  return (fs.setDoc as AnyFn)(ref, ...rest);
}) as typeof fs.setDoc;

export const updateDoc = ((ref: any, ...rest: any[]) => {
  safe(() => count(sectionFor(ref), 0, 1));
  return (fs.updateDoc as AnyFn)(ref, ...rest);
}) as typeof fs.updateDoc;

export const addDoc = ((ref: any, data: any) => {
  safe(() => count(sectionFor(ref), 0, 1));
  return fs.addDoc(ref, data);
}) as typeof fs.addDoc;

export const deleteDoc = ((ref: any) => {
  safe(() => count(sectionFor(ref), 0, 1));
  return fs.deleteDoc(ref);
}) as typeof fs.deleteDoc;

/** A batch counts its writes when it's committed. */
export const writeBatch = ((db: any) => {
  const batch = fs.writeBatch(db);
  const ops: string[] = [];
  const note = (ref: unknown) => safe(() => ops.push(sectionFor(ref)));
  const set = batch.set.bind(batch) as AnyFn;
  const update = batch.update.bind(batch) as AnyFn;
  const del = batch.delete.bind(batch) as AnyFn;
  const commit = batch.commit.bind(batch);
  (batch as any).set = (ref: unknown, ...r: unknown[]) => (note(ref), set(ref, ...r));
  (batch as any).update = (ref: unknown, ...r: unknown[]) => (note(ref), update(ref, ...r));
  (batch as any).delete = (ref: unknown) => (note(ref), del(ref));
  (batch as any).commit = () => {
    safe(() => ops.forEach((s) => count(s, 0, 1)));
    ops.length = 0;
    return commit();
  };
  return batch;
}) as typeof fs.writeBatch;

/** A transaction counts what it reads and writes (each try, like Google does). */
export const runTransaction = ((db: any, update: AnyFn, options?: any) =>
  fs.runTransaction(
    db,
    (tx: any) => {
      const get = tx.get.bind(tx) as AnyFn;
      const set = tx.set.bind(tx) as AnyFn;
      const upd = tx.update.bind(tx) as AnyFn;
      const del = tx.delete.bind(tx) as AnyFn;
      const counted = Object.create(tx);
      counted.get = async (ref: unknown) => {
        const s = await get(ref);
        safe(() => count(sectionFor(ref), 1, 0));
        return s;
      };
      counted.set = (ref: unknown, ...r: unknown[]) => (safe(() => count(sectionFor(ref), 0, 1)), set(ref, ...r), counted);
      counted.update = (ref: unknown, ...r: unknown[]) => (safe(() => count(sectionFor(ref), 0, 1)), upd(ref, ...r), counted);
      counted.delete = (ref: unknown) => (safe(() => count(sectionFor(ref), 0, 1)), del(ref), counted);
      return update(counted);
    },
    options,
  )) as typeof fs.runTransaction;
