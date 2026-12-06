import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { collection, limit, onSnapshot, query, Timestamp } from 'firebase/firestore';
import { Eye, PaperPlaneRight, Trash, X } from '@phosphor-icons/react';
import { db } from '../firebaseConfig';
import { FaceCircle } from '../components/FaceCircle';
import { SHEET_PANEL, SheetPortal } from '../components/SheetPortal';
import { agoLabel, toArabicDigits } from '../utils/memberLocations';
import { fetchChunkedBlobUrl, fetchMediaDataUrl } from '../utils/media';
import { sendPrivateMessage } from '../utils/privateChat';
import { pushUrls, sendPush } from '../utils/push';
import { Member } from '../types/diwaniya';
import type { Story, StoryGroup } from './StoriesProvider';

const FONT: React.CSSProperties = { fontFamily: "'Tajawal', 'Cairo', sans-serif" };
const REACTIONS = ['❤️', '😂', '🔥', '👏'];
const IMAGE_MS = 6000;
const TEXT_MS = 5000;

const tsMs = (t: Timestamp | null | undefined) => (t && typeof t.toMillis === 'function' ? t.toMillis() : Date.now());

export const storyPreviewLabel = (s: Story) =>
  s.type === 'text' ? s.text.slice(0, 80) : s.caption ? s.caption.slice(0, 80) : s.type === 'video' ? '🎬 مقطع' : '📷 صورة';

/** Text size that fits the length of a text story. */
export const textStorySize = (len: number) => (len < 40 ? 34 : len < 90 ? 28 : len < 180 ? 22 : 18);

export const useStoryMedia = (story: Story | null) => {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setSrc(null);
    setFailed(false);
    if (!story || story.type === 'text' || !story.mediaRef) return;
    let alive = true;
    (async () => {
      try {
        let url: string | null = null;
        if (story.type === 'image') url = await fetchMediaDataUrl(story.mediaRef).catch(() => null);
        if (!url) url = await fetchChunkedBlobUrl(story.mediaRef, story.mimeType || undefined);
        if (alive) {
          if (url) setSrc(url);
          else setFailed(true);
        }
      } catch {
        if (alive) setFailed(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [story?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return { src, failed };
};

export const StoryViewer: React.FC<{
  currentUid: string;
  currentName: string;
  memberByUid: Map<string, Member>;
  groups: StoryGroup[];
  order: string[];
  startUid: string;
  /** Open on this story (e.g. the one on the Diwaniya TV) instead of the first unseen. */
  startStoryId?: string | null;
  seen: Set<string>;
  onSeen: (s: Story) => void;
  onDelete: (s: Story) => Promise<void>;
  onClose: () => void;
  toast: (t: string) => void;
}> = ({ currentUid, currentName, memberByUid, groups, order, startUid, startStoryId = null, seen, onSeen, onDelete, onClose, toast }) => {
  const groupByUid = useMemo(() => new Map(groups.map((g) => [g.uid, g])), [groups]);
  const liveOrder = useMemo(() => order.filter((u) => groupByUid.has(u)), [order, groupByUid]);

  const [uid, setUid] = useState(startUid);
  const group = groupByUid.get(uid) || null;
  const firstUnseen = (g: StoryGroup | undefined | null) => {
    if (!g) return 0;
    const i = g.stories.findIndex((s) => !seen.has(s.id));
    return i < 0 || g.uid === currentUid ? 0 : i;
  };
  const [index, setIndex] = useState(() => {
    const g = groupByUid.get(startUid);
    const at = startStoryId && g ? g.stories.findIndex((s) => s.id === startStoryId) : -1;
    return at >= 0 ? at : firstUnseen(g);
  });
  const story = group ? group.stories[Math.min(index, group.stories.length - 1)] : null;
  const isOwner = story?.uid === currentUid;

  const [paused, setPaused] = useState(false);
  const [holding, setHolding] = useState(false);
  const [replyFocus, setReplyFocus] = useState(false);
  const [showViews, setShowViews] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [reply, setReply] = useState('');
  const [progress, setProgress] = useState(0);
  const [videoMs, setVideoMs] = useState<number | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const { src, failed } = useStoryMedia(story);

  const effectivePaused = paused || holding || replyFocus || showViews || confirmDelete;

  // Group vanished (e.g. deleted) → close or move on.
  useEffect(() => {
    if (!group) {
      if (liveOrder.length === 0) onClose();
      else setUid(liveOrder[0]);
    }
  }, [group, liveOrder, onClose]);

  useEffect(() => {
    if (story) onSeen(story);
    setProgress(0);
    setVideoMs(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [story?.id]);

  const goNextGroup = useCallback(() => {
    const i = liveOrder.indexOf(uid);
    const nextUid = liveOrder[i + 1];
    if (!nextUid) return onClose();
    setUid(nextUid);
    setIndex(firstUnseen(groupByUid.get(nextUid)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveOrder, uid, groupByUid, onClose]);

  const goPrevGroup = useCallback(() => {
    const i = liveOrder.indexOf(uid);
    const prevUid = liveOrder[i - 1];
    if (!prevUid) {
      setProgress(0);
      return;
    }
    setUid(prevUid);
    setIndex(0);
  }, [liveOrder, uid]);

  const next = useCallback(() => {
    if (!group) return;
    if (index < group.stories.length - 1) setIndex(index + 1);
    else goNextGroup();
  }, [group, index, goNextGroup]);

  const prev = useCallback(() => {
    if (index > 0) setIndex(index - 1);
    else goPrevGroup();
  }, [index, goPrevGroup]);

  // Progress clock for images / text (video follows its own time).
  const durationMs =
    story?.type === 'video'
      ? videoMs ?? Math.max(1000, (story.durationSec || 10) * 1000)
      : story?.type === 'text'
        ? TEXT_MS
        : IMAGE_MS;
  const mediaReady = story?.type === 'text' || Boolean(src) || failed;
  useEffect(() => {
    if (!story || story.type === 'video' || effectivePaused || !mediaReady) return;
    let raf = 0;
    let last = performance.now();
    const tick = (t: number) => {
      const dt = t - last;
      last = t;
      setProgress((p) => {
        const np = p + dt / durationMs;
        if (np >= 1) {
          window.setTimeout(next, 0);
          return 1;
        }
        return np;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [story?.id, effectivePaused, mediaReady, durationMs, next]); // eslint-disable-line react-hooks/exhaustive-deps

  // Video play / pause.
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (effectivePaused) v.pause();
    else v.play().catch(() => {});
  }, [effectivePaused, src]);

  /* ---------- gestures: tap sides, hold to pause, swipe down to close ---------- */
  const pressRef = useRef<{ x: number; y: number; t: number; timer: number } | null>(null);
  const [dragY, setDragY] = useState(0);
  const onDown = (e: React.PointerEvent) => {
    const timer = window.setTimeout(() => setHolding(true), 220);
    pressRef.current = { x: e.clientX, y: e.clientY, t: Date.now(), timer };
  };
  const onMove = (e: React.PointerEvent) => {
    const p = pressRef.current;
    if (!p) return;
    const dy = e.clientY - p.y;
    if (dy > 8) {
      window.clearTimeout(p.timer);
      setHolding(true);
      setDragY(dy);
    }
  };
  const onUp = (e: React.PointerEvent) => {
    const p = pressRef.current;
    pressRef.current = null;
    if (!p) return;
    window.clearTimeout(p.timer);
    const wasHold = Date.now() - p.t > 220;
    const dy = e.clientY - p.y;
    setHolding(false);
    if (dy > 110) {
      setDragY(0);
      onClose();
      return;
    }
    setDragY(0);
    if (wasHold || Math.abs(dy) > 12) return;
    const w = window.innerWidth;
    if (e.clientX > w / 2) next();
    else prev();
  };

  /* ---------- reply ---------- */
  const sendReply = async (text: string) => {
    if (!story || !text.trim()) return;
    const owner = group?.member;
    try {
      await sendPrivateMessage({
        fromUid: currentUid,
        fromName: currentName,
        peerUid: story.uid,
        type: 'text',
        text: text.trim(),
        preview: text.trim().slice(0, 150),
        replyToId: `story_${story.id}`,
        replyToName: 'ستوري',
        replyToPreview: storyPreviewLabel(story),
      });
      sendPush({
        type: 'message',
        title: currentName,
        body: `رد على ستوريك: ${text.trim()}`,
        url: pushUrls.dm(currentUid),
        targets: [story.uid],
        tag: `dm-${currentUid}`,
      });
      setReply('');
      toast(`انرسل لـ${owner?.displayName || 'صاحب الستوري'}`);
    } catch {
      toast('ما انرسل، جرّب مرة ثانية');
    }
  };

  /* ---------- views (owner) ---------- */
  const [views, setViews] = useState<{ uid: string; at: number }[]>([]);
  useEffect(() => {
    if (!story || !isOwner) {
      setViews([]);
      return;
    }
    return onSnapshot(
      query(collection(db, 'stories', story.id, 'views'), limit(60)),
      (snap) =>
        setViews(
          snap.docs
            .map((d) => ({ uid: d.id, at: tsMs(d.data().viewedAt as Timestamp) }))
            .filter((v) => v.uid !== currentUid)
            .sort((a, b) => b.at - a.at)
        ),
      () => {}
    );
  }, [story?.id, isOwner, currentUid]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!group || !story) return null;
  const owner = group.member;
  const ownerName = owner?.displayName || (isOwner ? currentName : '');

  return (
    <SheetPortal>
      <div
        dir="rtl"
        style={{ ...FONT, transform: dragY ? `translateY(${dragY}px)` : undefined, opacity: dragY ? Math.max(0.4, 1 - dragY / 400) : 1 }}
        className="story-no-touch chat-fade-in fixed inset-0 z-[110] bg-black"
        onContextMenu={(e) => e.preventDefault()}
      >
        {/* Content */}
        <div
          className="absolute inset-0 flex items-center justify-center"
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={() => {
            pressRef.current = null;
            setHolding(false);
            setDragY(0);
          }}
        >
          {story.type === 'text' ? (
            <div style={{ background: story.bg }} className="flex h-full w-full items-center justify-center px-8">
              <p
                style={{ fontSize: textStorySize(story.text.length) }}
                className="whitespace-pre-wrap break-words text-center font-extrabold leading-snug text-[#FFF8EC] drop-shadow"
              >
                {story.text}
              </p>
            </div>
          ) : story.type === 'image' ? (
            src ? (
              <img src={src} alt="" draggable={false} className="pointer-events-none max-h-full max-w-full object-contain" />
            ) : (
              <span className="h-9 w-9 animate-spin rounded-full border-2 border-[#D4AF37] border-t-transparent" />
            )
          ) : src ? (
            <video
              ref={videoRef}
              key={story.id}
              src={src}
              playsInline
              autoPlay
              className="pointer-events-none max-h-full max-w-full object-contain"
              onLoadedMetadata={(e) => {
                const d = e.currentTarget.duration;
                if (Number.isFinite(d) && d > 0) setVideoMs(d * 1000);
              }}
              onTimeUpdate={(e) => {
                const v = e.currentTarget;
                const d = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : story.durationSec || 1;
                setProgress(Math.min(1, v.currentTime / d));
              }}
              onEnded={next}
            />
          ) : (
            <span className="h-9 w-9 animate-spin rounded-full border-2 border-[#D4AF37] border-t-transparent" />
          )}
          {failed && <p className="absolute text-sm font-bold text-[#E8DAC6]">ما تحمّل الستوري</p>}
        </div>

        {/* Caption */}
        {story.caption && story.type !== 'text' && (
          <div className="pointer-events-none absolute inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+92px)] flex justify-center px-6">
            <p className="max-w-md rounded-2xl bg-black/45 px-4 py-2 text-center text-[15px] font-bold text-white backdrop-blur-sm">
              {story.caption}
            </p>
          </div>
        )}

        {/* Top: progress bars + header */}
        <div className="pointer-events-none absolute inset-x-0 top-0 bg-gradient-to-b from-black/60 to-transparent px-3 pb-10 pt-[calc(env(safe-area-inset-top)+10px)]">
          <div className="flex gap-1" dir="rtl">
            {group.stories.map((s, i) => (
              <div key={s.id} className="h-[3px] flex-1 overflow-hidden rounded-full bg-white/30">
                <div
                  className="h-full origin-right rounded-full bg-white"
                  style={{ transform: `scaleX(${i < index ? 1 : i === index ? progress : 0})` }}
                />
              </div>
            ))}
          </div>
          <div className="mt-3 flex items-center gap-2.5">
            <FaceCircle uid={group.uid} avatarKey={owner?.avatarKey || 'svg:1'} name={ownerName} size={38} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[15px] font-extrabold text-white drop-shadow">{isOwner ? 'ستوريك' : ownerName}</p>
              <p className="text-[12px] font-bold text-white/75">{agoLabel(tsMs(story.createdAt))}</p>
            </div>
            <div className="pointer-events-auto flex items-center gap-1">
              {isOwner && (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="flex h-11 w-11 items-center justify-center rounded-full"
                  aria-label="احذف الستوري"
                >
                  <Trash weight="duotone" className="h-6 w-6 text-white" />
                </button>
              )}
              <button type="button" onClick={onClose} className="flex h-11 w-11 items-center justify-center rounded-full" aria-label="إغلاق">
                <X weight="bold" className="h-6 w-6 text-white" />
              </button>
            </div>
          </div>
        </div>

        {/* Bottom: reply box (others) or viewers (owner) */}
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent px-3 pb-[calc(env(safe-area-inset-bottom)+14px)] pt-10">
          {isOwner ? (
            <div className="flex justify-center">
              <button
                type="button"
                onClick={() => setShowViews(true)}
                className="flex min-h-[44px] items-center gap-2 rounded-full bg-black/40 px-4 text-[14px] font-bold text-white backdrop-blur-md"
              >
                <Eye weight="duotone" className="h-5 w-5 text-[#F3D98B]" />
                {toArabicDigits(views.length)}
              </button>
            </div>
          ) : (
            <div className="mx-auto max-w-md space-y-2">
              {!replyFocus && (
                <div className="flex justify-center gap-3">
                  {REACTIONS.map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => sendReply(r)}
                      className="flex h-11 w-11 items-center justify-center rounded-full bg-black/35 text-[24px] backdrop-blur-sm active:scale-90"
                    >
                      {r}
                    </button>
                  ))}
                </div>
              )}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  sendReply(reply);
                  (document.activeElement as HTMLElement | null)?.blur();
                }}
                className="flex items-center gap-2"
              >
                <input
                  value={reply}
                  onChange={(e) => setReply(e.target.value)}
                  onFocus={() => setReplyFocus(true)}
                  onBlur={() => setReplyFocus(false)}
                  placeholder={`رد على ستوري ${ownerName}…`}
                  className="min-h-[46px] flex-1 rounded-full border border-white/25 bg-black/35 px-4 text-[15px] text-white placeholder:text-white/60 backdrop-blur-md focus:border-[#D4AF37] focus:outline-none"
                  style={{ userSelect: 'text', WebkitUserSelect: 'text', fontSize: 16 }}
                />
                {reply.trim() && (
                  <button type="submit" className="flex h-11 w-11 items-center justify-center rounded-full bg-[#D4AF37]" aria-label="أرسل">
                    <PaperPlaneRight weight="fill" className="h-5 w-5 -scale-x-100 text-[#1A110B]" />
                  </button>
                )}
              </form>
            </div>
          )}
        </div>

        {/* Viewers list */}
        {showViews && (
          <div className="fixed inset-0 z-[5] flex items-end justify-center bg-black/60" onClick={() => setShowViews(false)}>
            <div
              onClick={(e) => e.stopPropagation()}
              className={`w-full max-w-md rounded-t-3xl border border-[#D4AF37]/35 bg-[#1E130C] p-5 ${SHEET_PANEL}`}
            >
              <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-[#D4AF37]/30" />
              <h3 className="mb-3 flex items-center gap-2 font-display text-lg font-extrabold text-[#F3D98B]">
                <Eye weight="duotone" className="h-5 w-5 text-[#D4AF37]" />
                شافوه {toArabicDigits(views.length)}
              </h3>
              {views.length === 0 ? (
                <p className="py-6 text-center text-[13px] text-[#B9A590]">ما أحد شافه للحين</p>
              ) : (
                <div className="space-y-2">
                  {views.map((v) => (
                    <ViewerRow key={v.uid} uid={v.uid} at={v.at} member={memberByUid.get(v.uid)} />
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {confirmDelete && (
          <div className="fixed inset-0 z-[5] flex items-center justify-center bg-black/60 p-6" onClick={() => setConfirmDelete(false)}>
            <div onClick={(e) => e.stopPropagation()} className="w-full max-w-xs rounded-3xl border border-[#D4AF37]/35 bg-[#1E130C] p-5 text-center">
              <p className="text-[16px] font-extrabold text-[#F7EFE4]">تحذف هالستوري؟</p>
              <div className="mt-4 flex gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="min-h-[44px] flex-1 rounded-2xl border border-[#D4AF37]/30 text-sm font-bold text-[#F7EFE4]"
                >
                  لا
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    setConfirmDelete(false);
                    const s = story;
                    if (group.stories.length <= 1) onClose();
                    else if (index >= group.stories.length - 1) setIndex(index - 1);
                    await onDelete(s);
                  }}
                  className="min-h-[44px] flex-1 rounded-2xl bg-[#E5484D] text-sm font-extrabold text-white"
                >
                  احذف
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </SheetPortal>
  );
};

/** One row in the "who viewed" list. */
const ViewerRow: React.FC<{ member: Member | undefined; uid: string; at: number }> = ({ member, uid, at }) => {
  const name = member?.displayName || 'واحد من الربع';
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-[#D4AF37]/15 bg-[#140C07] px-3 py-2">
      <FaceCircle uid={uid} avatarKey={member?.avatarKey || 'svg:1'} name={name} size={40} />
      <p className="flex-1 truncate text-[14px] font-bold text-[#F7EFE4]">{name}</p>
      <span className="text-[12px] text-[#B9A590]">{agoLabel(at)}</span>
    </div>
  );
};
