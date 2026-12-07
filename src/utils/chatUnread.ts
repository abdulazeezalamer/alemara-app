/**
 * Unread counts for السوالف (the group and each private thread), shared by the chat list
 * and the bottom-nav badge.
 *
 * Read markers live in userReads/{uid} = { uid, reads: { [threadId]: Timestamp }, updatedAt },
 * readable and writable only by that user. 'group' is the Diwaniya group's thread id.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Timestamp,
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { db } from '../firebaseConfig';
import { ChatMessage, PrivateThread } from '../types/diwaniya';

export const GROUP_THREAD_ID = 'group';
const MAX_COUNT = 99;

const toMs = (ts: Timestamp | null | undefined): number => {
  if (!ts) return 0;
  try {
    return ts.toMillis();
  } catch {
    return 0;
  }
};

export interface ChatUnread {
  /** Unread messages in the Diwaniya group. */
  group: number;
  /** Unread messages per private thread id. */
  byThread: Record<string, number>;
  total: number;
  /** Read marker (ms) per thread id, 0 if never opened. */
  readAtMs: Record<string, number>;
  threads: PrivateThread[];
  markRead: (threadId: string) => void;
}

export const EMPTY_UNREAD: ChatUnread = {
  group: 0,
  byThread: {},
  total: 0,
  readAtMs: {},
  threads: [],
  markRead: () => {},
};

/**
 * @param groupMessages newest-first (as App keeps them)
 */
export function useChatUnread(
  uid: string | null,
  enabled: boolean,
  groupMessages: ChatMessage[]
): ChatUnread {
  const [reads, setReads] = useState<Record<string, number> | null>(null);
  const [threads, setThreads] = useState<PrivateThread[]>([]);
  const [counts, setCounts] = useState<Record<string, { key: string; n: number }>>({});
  /** Optimistic marks so a badge clears at once, before the server confirms. */
  const [localReads, setLocalReads] = useState<Record<string, number>>({});
  const groupInitRef = useRef(false);

  // My read markers.
  useEffect(() => {
    setReads(null);
    groupInitRef.current = false;
    if (!enabled || !uid) return;
    return onSnapshot(
      doc(db, 'userReads', uid),
      (snap) => {
        const data = snap.data({ serverTimestamps: 'estimate' }) as
          | { reads?: Record<string, Timestamp> }
          | undefined;
        const next: Record<string, number> = {};
        Object.entries(data?.reads || {}).forEach(([k, v]) => (next[k] = toMs(v)));
        setReads(next);
      },
      () => setReads({})
    );
  }, [enabled, uid]);

  // My private threads (same query ChatView uses, so the SDK shares the listener).
  useEffect(() => {
    setThreads([]);
    if (!enabled || !uid) return;
    return onSnapshot(
      query(collection(db, 'privateThreads'), where('participants', 'array-contains', uid), limit(30)),
      (snap) =>
        setThreads(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PrivateThread, 'id'>) }))),
      () => {}
    );
  }, [enabled, uid]);

  // The badge clears at once on this phone (localReads); the Firestore marker is written at most once
  // a minute per chat, and right away when the app goes to the background — a chat open while
  // messages keep arriving used to write on every single message.
  const dirtyRef = useRef<Set<string>>(new Set());
  const lastWriteRef = useRef<Map<string, number>>(new Map());
  const flushTimerRef = useRef(0);
  const flushReads = useCallback(() => {
    window.clearTimeout(flushTimerRef.current);
    flushTimerRef.current = 0;
    if (!uid || dirtyRef.current.size === 0) return;
    const marks: Record<string, ReturnType<typeof serverTimestamp>> = {};
    dirtyRef.current.forEach((id) => {
      marks[id] = serverTimestamp();
      lastWriteRef.current.set(id, Date.now());
    });
    dirtyRef.current.clear();
    setDoc(doc(db, 'userReads', uid), { uid, reads: marks, updatedAt: serverTimestamp() }, { merge: true }).catch(() => {});
  }, [uid]);

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') flushReads();
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', flushReads);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', flushReads);
      flushReads();
    };
  }, [flushReads]);

  const markRead = useCallback(
    (threadId: string) => {
      if (!enabled || !uid) return;
      setLocalReads((prev) => ({ ...prev, [threadId]: Date.now() }));
      dirtyRef.current.add(threadId);
      const since = Date.now() - (lastWriteRef.current.get(threadId) || 0);
      if (since >= 60_000) flushReads();
      else if (!flushTimerRef.current) flushTimerRef.current = window.setTimeout(flushReads, 60_000 - since);
    },
    [enabled, uid, flushReads]
  );

  const readAtMs = useMemo(() => {
    const merged: Record<string, number> = { ...(reads || {}) };
    Object.entries(localReads).forEach(([k, v]) => (merged[k] = Math.max(merged[k] || 0, v)));
    return merged;
  }, [reads, localReads]);

  // First visit ever: start the group from now instead of flagging its whole history.
  useEffect(() => {
    if (!reads || groupInitRef.current) return;
    groupInitRef.current = true;
    if (!(GROUP_THREAD_ID in reads)) markRead(GROUP_THREAD_ID);
  }, [reads, markRead]);

  // Private threads: count the other side's messages after my marker.
  useEffect(() => {
    if (!enabled || !uid || !reads) return;
    threads.forEach((t) => {
      const last = toMs(t.lastMessageAt);
      const read = readAtMs[t.id] || 0;
      const key = `${last}:${read}`;
      if (counts[t.id]?.key === key) return;
      if (!last || last <= read || t.lastSenderUid === uid) {
        setCounts((prev) => ({ ...prev, [t.id]: { key, n: 0 } }));
        return;
      }
      // Mark as in-flight so it isn't fetched twice.
      setCounts((prev) => ({ ...prev, [t.id]: { key, n: prev[t.id]?.n ?? 1 } }));
      getDocs(
        query(
          collection(db, `privateThreads/${t.id}/messages`),
          where('createdAt', '>', Timestamp.fromMillis(read)),
          orderBy('createdAt', 'asc'),
          limit(MAX_COUNT)
        )
      )
        .then((snap) => {
          const n = snap.docs.filter((d) => {
            const m = d.data() as ChatMessage;
            return m.senderUid !== uid && !m.deleted;
          }).length;
          setCounts((prev) => (prev[t.id]?.key === key ? { ...prev, [t.id]: { key, n } } : prev));
        })
        .catch(() => {});
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, uid, threads, readAtMs, reads]);

  const group = useMemo(() => {
    if (!enabled || !uid || !reads) return 0;
    const read = readAtMs[GROUP_THREAD_ID];
    if (read == null) return 0;
    return groupMessages.filter(
      (m) => m.type !== 'system' && m.senderUid !== uid && !m.deleted && toMs(m.createdAt) > read
    ).length;
  }, [enabled, uid, reads, readAtMs, groupMessages]);

  const byThread = useMemo(() => {
    const out: Record<string, number> = {};
    threads.forEach((t) => {
      const last = toMs(t.lastMessageAt);
      // A fresh local mark beats a count fetched before it.
      out[t.id] = last && last <= (readAtMs[t.id] || 0) ? 0 : counts[t.id]?.n ?? 0;
    });
    return out;
  }, [threads, counts, readAtMs]);

  const total = group + Object.values(byThread).reduce((s, n) => s + n, 0);

  return useMemo(
    () => ({ group, byThread, total, readAtMs, threads, markRead }),
    [group, byThread, total, readAtMs, threads, markRead]
  );
}

/** "99+" style label in Arabic digits. */
export const unreadLabel = (n: number) =>
  n >= MAX_COUNT ? '٩٩+' : n.toLocaleString('ar-SA');
