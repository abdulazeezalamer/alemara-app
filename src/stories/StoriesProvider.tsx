import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../firebaseConfig';
import { Member } from '../types/diwaniya';
import { createSafeId, deleteMediaAsset } from '../utils/media';
import { pushUrls, sendPush } from '../utils/push';
import { StoryComposer } from './StoryComposer';
import { StoryViewer } from './StoryViewer';

export type StoryType = 'image' | 'video' | 'text';

export interface Story {
  id: string;
  uid: string;
  type: StoryType;
  mediaRef: string;
  mimeType: string;
  text: string;
  bg: string;
  caption: string;
  durationSec: number;
  createdAt: Timestamp | null;
  expiresAt: Timestamp | null;
}

export interface StoryGroup {
  uid: string;
  member: Member | null;
  stories: Story[];
  allSeen: boolean;
  latestMs: number;
}

export const STORY_TTL_MS = 24 * 60 * 60 * 1000;

/** Text story backgrounds (app colors). */
export const STORY_BACKGROUNDS: string[] = [
  'linear-gradient(160deg, #8F2D2D 0%, #4A1214 100%)',
  'linear-gradient(160deg, #D4AF37 0%, #7A5A17 100%)',
  'linear-gradient(160deg, #2A180C 0%, #0C0704 100%)',
  'linear-gradient(160deg, #1F4D3A 0%, #0D2219 100%)',
  'linear-gradient(160deg, #3B2A5E 0%, #160F26 100%)',
  'linear-gradient(160deg, #B5651D 0%, #4E2A0C 100%)',
];

const tsMs = (t: Timestamp | null | undefined) => (t && typeof t.toMillis === 'function' ? t.toMillis() : Date.now());

interface StoriesContextValue {
  enabled: boolean;
  /** Members with active stories, unseen first (me not included). */
  groups: StoryGroup[];
  myGroup: StoryGroup | null;
  hasStory: (uid: string) => boolean;
  openViewer: (uid: string, storyId?: string) => void;
  openComposer: () => void;
  /** Every active story (members + me), newest first — for the Diwaniya TV. */
  latest: Story[];
}

const StoriesContext = createContext<StoriesContextValue>({
  enabled: false,
  groups: [],
  myGroup: null,
  hasStory: () => false,
  openViewer: () => {},
  openComposer: () => {},
  latest: [],
});

export const useStories = () => useContext(StoriesContext);

const seenKey = (uid: string) => `alemara:seenStories:${uid}`;

function readSeen(uid: string): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(seenKey(uid)) || '[]') as string[]);
  } catch {
    return new Set();
  }
}

export const StoriesProvider: React.FC<{
  enabled: boolean;
  currentUid: string;
  currentName: string;
  members: Member[];
  /** "/?story=<uid>" deep link. */
  openUidRequest?: { uid: string; nonce: number } | null;
  toast: (t: string) => void;
  children: React.ReactNode;
}> = ({ enabled, currentUid, currentName, members, openUidRequest, toast, children }) => {
  const [stories, setStories] = useState<Story[]>([]);
  const [seen, setSeen] = useState<Set<string>>(() => readSeen(currentUid));
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [viewer, setViewer] = useState<{ order: string[]; startUid: string; startStoryId?: string } | null>(null);
  const [composerOpen, setComposerOpen] = useState(false);

  useEffect(() => setSeen(readSeen(currentUid)), [currentUid]);

  useEffect(() => {
    const t = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);

  // Active stories only (expiresAt > now). Re-queried every 30 minutes.
  const [queryEpoch, setQueryEpoch] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => setQueryEpoch((e) => e + 1), 30 * 60_000);
    return () => window.clearInterval(t);
  }, []);
  useEffect(() => {
    if (!enabled) {
      setStories([]);
      return;
    }
    return onSnapshot(
      query(
        collection(db, 'stories'),
        where('expiresAt', '>', Timestamp.now()),
        orderBy('expiresAt', 'asc'),
        limit(100)
      ),
      (snap) =>
        setStories(
          snap.docs.map((d) => {
            const x = d.data();
            return {
              id: d.id,
              uid: String(x.uid),
              type: (x.type as StoryType) || 'text',
              mediaRef: String(x.mediaRef || ''),
              mimeType: String(x.mimeType || ''),
              text: String(x.text || ''),
              bg: String(x.bg || STORY_BACKGROUNDS[0]),
              caption: String(x.caption || ''),
              durationSec: Number(x.durationSec || 0),
              createdAt: (x.createdAt as Timestamp) || null,
              expiresAt: (x.expiresAt as Timestamp) || null,
            };
          })
        ),
      () => {}
    );
  }, [enabled, queryEpoch]);

  // Clean up my own expired stories (+ views + media) on open. No Cloud Functions.
  const cleanedRef = useRef(false);
  useEffect(() => {
    if (!enabled || cleanedRef.current) return;
    cleanedRef.current = true;
    (async () => {
      try {
        const mine = await getDocs(query(collection(db, 'stories'), where('uid', '==', currentUid), limit(40)));
        for (const d of mine.docs) {
          const exp = d.data().expiresAt as Timestamp | undefined;
          if (exp && exp.toMillis() > Date.now()) continue;
          await removeStoryDocs(d.id, String(d.data().mediaRef || ''));
        }
      } catch {
        // ignore
      }
    })();
  }, [enabled, currentUid]);

  const memberByUid = useMemo(() => new Map(members.map((m) => [m.uid, m])), [members]);

  const { groups, myGroup } = useMemo(() => {
    const byUid = new Map<string, Story[]>();
    stories
      .filter((s) => tsMs(s.expiresAt) > nowMs)
      .forEach((s) => {
        const m = memberByUid.get(s.uid);
        if (s.uid !== currentUid && (!m || m.approvalStatus !== 'approved')) return;
        const list = byUid.get(s.uid) || [];
        list.push(s);
        byUid.set(s.uid, list);
      });
    const all: StoryGroup[] = [];
    byUid.forEach((list, uid) => {
      list.sort((a, b) => tsMs(a.createdAt) - tsMs(b.createdAt));
      all.push({
        uid,
        member: memberByUid.get(uid) || null,
        stories: list,
        allSeen: uid === currentUid || list.every((s) => seen.has(s.id)),
        latestMs: tsMs(list[list.length - 1].createdAt),
      });
    });
    const mine = all.find((g) => g.uid === currentUid) || null;
    const others = all
      .filter((g) => g.uid !== currentUid)
      .sort((a, b) => Number(a.allSeen) - Number(b.allSeen) || b.latestMs - a.latestMs);
    return { groups: others, myGroup: mine };
  }, [stories, memberByUid, currentUid, seen, nowMs]);

  const markSeen = useCallback(
    (story: Story) => {
      if (story.uid === currentUid) return;
      setSeen((prev) => {
        if (prev.has(story.id)) return prev;
        const next = new Set(prev);
        next.add(story.id);
        // Keep only ids that are still around (bounded storage).
        const alive = new Set(stories.map((s) => s.id));
        const pruned = [...next].filter((id) => alive.has(id));
        try {
          localStorage.setItem(seenKey(currentUid), JSON.stringify(pruned));
        } catch {
          // ignore
        }
        return new Set(pruned);
      });
      setDoc(doc(db, 'stories', story.id, 'views', currentUid), {
        uid: currentUid,
        viewedAt: serverTimestamp(),
      }).catch(() => {});
    },
    [currentUid, stories]
  );

  const openViewer = useCallback(
    (uid: string, storyId?: string) => {
      const order = [...(myGroup && uid === currentUid ? [myGroup] : []), ...groups].map((g) => g.uid);
      if (!order.includes(uid)) {
        if (uid === currentUid && myGroup) order.unshift(uid);
        else return;
      }
      setViewer({
        order: uid === currentUid ? [uid] : order.filter((u) => u !== currentUid),
        startUid: uid,
        startStoryId: storyId,
      });
    },
    [groups, myGroup, currentUid]
  );

  // Deep link (push tap).
  useEffect(() => {
    if (openUidRequest && enabled && stories.length > 0) openViewer(openUidRequest.uid);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openUidRequest?.nonce, enabled, stories.length > 0]);

  const publish = useCallback(
    async (data: Omit<Story, 'id' | 'uid' | 'createdAt' | 'expiresAt'>, part?: { first: boolean; last: boolean }) => {
      const id = createSafeId('st');
      await setDoc(doc(db, 'stories', id), {
        uid: currentUid,
        type: data.type,
        mediaRef: data.mediaRef,
        mimeType: data.mimeType.slice(0, 64),
        text: data.text.slice(0, 700),
        bg: data.bg.slice(0, 200),
        caption: data.caption.slice(0, 200),
        durationSec: Math.round(data.durationSec),
        createdAt: serverTimestamp(),
        expiresAt: Timestamp.fromMillis(Date.now() + STORY_TTL_MS),
      });
      // A long video comes down as a few stories: one notification, one «نزل».
      if (!part || part.first) sendPush({
        type: 'story',
        title: currentName,
        body: `${currentName} نزّل ستوري جديد`,
        url: pushUrls.story(currentUid),
        tag: `story-${currentUid}`,
      });
      if (!part || part.last) toast('نزل الستوري ✨');
    },
    [currentUid, currentName, toast]
  );

  const deleteStory = useCallback(
    async (story: Story) => {
      await removeStoryDocs(story.id, story.mediaRef);
      toast('انحذف الستوري');
    },
    [toast]
  );

  const value = useMemo<StoriesContextValue>(
    () => ({
      enabled,
      groups,
      myGroup,
      hasStory: (uid) => (uid === currentUid ? Boolean(myGroup) : groups.some((g) => g.uid === uid)),
      openViewer,
      openComposer: () => setComposerOpen(true),
      latest: [...(myGroup ? [myGroup] : []), ...groups]
        .flatMap((g) => g.stories)
        .sort((a, b) => tsMs(b.createdAt) - tsMs(a.createdAt)),
    }),
    [enabled, groups, myGroup, currentUid, openViewer]
  );

  const allGroups = useMemo(() => (myGroup ? [myGroup, ...groups] : groups), [myGroup, groups]);

  return (
    <StoriesContext.Provider value={value}>
      {children}
      {viewer && (
        <StoryViewer
          currentUid={currentUid}
          currentName={currentName}
          memberByUid={memberByUid}
          groups={allGroups}
          order={viewer.order}
          startUid={viewer.startUid}
          startStoryId={viewer.startStoryId}
          seen={seen}
          onSeen={markSeen}
          onDelete={deleteStory}
          onClose={() => setViewer(null)}
          toast={toast}
        />
      )}
      {composerOpen && (
        <StoryComposer currentUid={currentUid} onPublish={publish} onClose={() => setComposerOpen(false)} toast={toast} />
      )}
    </StoriesContext.Provider>
  );
};

async function removeStoryDocs(storyId: string, mediaRef: string) {
  try {
    const views = await getDocs(query(collection(db, 'stories', storyId, 'views'), limit(100)));
    if (!views.empty) {
      const batch = writeBatch(db);
      views.docs.forEach((v) => batch.delete(v.ref));
      await batch.commit();
    }
  } catch {
    // ignore
  }
  if (mediaRef) await deleteMediaAsset(mediaRef).catch(() => {});
  await deleteDoc(doc(db, 'stories', storyId)).catch(() => {});
}
