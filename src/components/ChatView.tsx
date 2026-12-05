import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  arrayUnion,
  collection,
  deleteField,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  ArrowRight,
  ArrowUUpLeft,
  Checks,
  FileText,
  FilmStrip,
  Image as ImageIcon,
  MapPin,
  Microphone,
  PaperPlaneRight,
  Paperclip,
  Pause,
  Play,
  Sticker,
  X,
} from '@phosphor-icons/react';
import { db, handleFirestoreError, OperationType } from '../firebaseConfig';
import {
  ChatMessage,
  ChatMessageType,
  Member,
  PrivateThread,
  STICKER_OPTIONS,
  TypingIndicator,
  VALIDATION_LIMITS,
  getStatusMeta,
} from '../types/diwaniya';
import { formatTimeArabic } from '../utils/arabicTime';
import {
  blobToDataUrl,
  compressImageToDataUrl,
  createSafeId,
  fetchMediaDataUrl,
  fetchVoiceBlobUrl,
  uploadChunkedVoiceAsset,
  uploadMediaAsset,
} from '../utils/media';
import {
  IllustratedSvgCharacter,
  getCharacterImageSrc,
} from './CharacterAvatar';
import { useAvatarResolver } from '../utils/seating';
import { StatusPhosphorIcon, StickerPhosphorIcon } from './DiwaniyaIcons';

interface ChatViewProps {
  currentUid: string;
  currentName: string;
  currentAvatarKey: string;
  isGuest: boolean;
  members: Member[];
  initialPrivateTarget: Member | null;
  forceGroupNonce?: number;
  onClearInitialTarget: () => void;
}

/* ---------- Visual constants ---------- */

const GOLD = '#D4AF37';

// Must match the list in firestore.rules (isValidReactionChange).
const REACTION_EMOJIS = ['❤️', '😂', '👍', '😮', '😢', '🙏'] as const;

const STAR_PATTERN_SVG = `<svg xmlns='http://www.w3.org/2000/svg' width='64' height='64' viewBox='0 0 64 64'><g fill='#D4AF37' fill-opacity='0.05'><path d='M16 6 L18.4 13.6 L26 16 L18.4 18.4 L16 26 L13.6 18.4 L6 16 L13.6 13.6 Z'/><path d='M48 38 L49.8 44.2 L56 46 L49.8 47.8 L48 54 L46.2 47.8 L40 46 L46.2 44.2 Z'/></g></svg>`;

const CHAT_BACKGROUND: React.CSSProperties = {
  backgroundImage: `url("data:image/svg+xml,${encodeURIComponent(
    STAR_PATTERN_SVG
  )}"), radial-gradient(ellipse 120% 80% at 50% 0%, #2A180C 0%, #140B06 75%)`,
  backgroundColor: '#140B06',
  fontFamily: "'Tajawal', 'Cairo', sans-serif",
};

const OWN_BUBBLE_BG = 'linear-gradient(160deg, #8F2D2D 0%, #6E1F22 100%)';
const GOLD_BUTTON_BG = 'linear-gradient(145deg, #F0CF7C 0%, #C99A3A 100%)';

const toArabicDigits = (n: number) => n.toLocaleString('ar-SA');

const membersCountLabel = (n: number) => {
  if (n === 1) return 'عضو واحد';
  if (n === 2) return 'عضوين';
  if (n >= 3 && n <= 10) return `${toArabicDigits(n)} أعضاء`;
  return `${toArabicDigits(n)} عضو`;
};

const tsToDate = (ts: ChatMessage['createdAt']): Date =>
  ts && typeof ts.toDate === 'function' ? ts.toDate() : new Date();

const dayLabel = (date: Date) => {
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOf(new Date()) - startOf(date)) / 86400000);
  if (diffDays <= 0) return 'اليوم';
  if (diffDays === 1) return 'أمس';
  if (diffDays < 7) {
    return date.toLocaleDateString('ar-SA', { weekday: 'long', calendar: 'gregory' });
  }
  return date.toLocaleDateString('ar-SA', {
    day: 'numeric',
    month: 'long',
    calendar: 'gregory',
    ...(date.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}),
  });
};

const formatClockSec = (s: number) => {
  const safe = Math.max(0, Math.floor(s || 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
};

/** 28 bar heights (0..1): from the stored waveform, or a stable pseudo-wave seeded by mediaId. */
const WAVE_BARS = 28;
const buildWaveBars = (waveform: number[], seed: string): number[] => {
  if (waveform && waveform.length > 0) {
    const max = Math.max(...waveform, 1e-6);
    return Array.from({ length: WAVE_BARS }, (_, i) => {
      const v = waveform[Math.floor((i / WAVE_BARS) * waveform.length)] || 0;
      return Math.max(0.15, Math.min(1, v / max));
    });
  }
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Array.from({ length: WAVE_BARS }, (_, i) => {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    const rnd = ((h >>> 0) % 1000) / 1000;
    const envelope = 0.55 + 0.45 * Math.sin((i / (WAVE_BARS - 1)) * Math.PI);
    return Math.max(0.18, Math.min(1, envelope * (0.35 + rnd * 0.65)));
  });
};

/* ---------- Face avatar (circle cropped to the character's face) ---------- */

const FaceCircle: React.FC<{
  avatarKey: string;
  /** Resolve the picture from the member's seat (see utils/seating). */
  uid?: string;
  name: string;
  size: number;
  offline?: boolean;
  className?: string;
  style?: React.CSSProperties;
  borderClass?: string;
}> = ({ avatarKey: avatarKeyProp, uid, name, size, offline = false, className = '', style, borderClass }) => {
  const resolveAvatar = useAvatarResolver();
  const avatarKey = uid ? resolveAvatar(uid, avatarKeyProp) : avatarKeyProp;
  const [customUrl, setCustomUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setFailed(false);
    if (avatarKey.startsWith('media:')) {
      fetchMediaDataUrl(avatarKey.slice('media:'.length))
        .then((url) => active && setCustomUrl(url))
        .catch(() => active && setCustomUrl(null));
    } else {
      setCustomUrl(null);
    }
    return () => {
      active = false;
    };
  }, [avatarKey]);

  const charSrc = getCharacterImageSrc(avatarKey);
  const src = avatarKey.startsWith('media:') ? customUrl : charSrc;

  return (
    <div
      title={name}
      style={{
        width: size,
        height: size,
        filter: offline ? 'grayscale(1) brightness(0.7)' : undefined,
        ...style,
      }}
      className={`relative shrink-0 overflow-hidden rounded-full border-[1.5px] bg-[#25170F] transition-[filter] duration-500 ${
        borderClass ?? 'border-[#D4AF37]'
      } ${className}`}
    >
      {src && !failed ? (
        charSrc ? (
          <img
            src={src}
            alt={name}
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setFailed(true)}
            style={{
              position: 'absolute',
              insetInline: 0,
              top: 0,
              width: '100%',
              height: '170%',
              objectFit: 'cover',
              objectPosition: '50% 4%',
            }}
          />
        ) : (
          <img
            src={src}
            alt={name}
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setFailed(true)}
            className="h-full w-full object-cover"
          />
        )
      ) : (
        <IllustratedSvgCharacter
          styleKey={avatarKey.startsWith('svg:') ? avatarKey : 'svg:5'}
          label={name}
        />
      )}
    </div>
  );
};

/* ---------- Image ---------- */

const ChatImageBubble: React.FC<{ mediaId: string }> = ({ mediaId }) => {
  const [src, setSrc] = useState<string | null>(null);
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    let active = true;
    fetchMediaDataUrl(mediaId)
      .then((url) => {
        if (active) setSrc(url);
      })
      .catch(() => {
        if (active) setSrc(null);
      });
    return () => {
      active = false;
    };
  }, [mediaId]);

  if (!src) {
    return <div className="h-40 w-[220px] max-w-full animate-pulse rounded-[13px] bg-black/25" />;
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setZoomed(true)}
        className="block overflow-hidden rounded-[13px]"
      >
        <img
          src={src}
          alt="صورة"
          decoding="async"
          referrerPolicy="no-referrer"
          className="block max-h-[300px] w-[220px] max-w-full object-cover"
        />
      </button>
      {zoomed && (
        <div
          className="chat-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4"
          onClick={() => setZoomed(false)}
        >
          <img
            src={src}
            alt="معاينة الصورة"
            decoding="async"
            referrerPolicy="no-referrer"
            className="max-h-[85vh] max-w-full rounded-2xl object-contain"
          />
        </div>
      )}
    </>
  );
};

/* ---------- Video ---------- */

const ChatVideoBubble: React.FC<{ mediaId: string; durationSec: number }> = ({
  mediaId,
  durationSec,
}) => {
  const [src, setSrc] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  const openPlayer = async () => {
    setOpen(true);
    if (src || loading) return;
    setLoading(true);
    setFailed(false);
    try {
      setSrc(await fetchMediaDataUrl(mediaId));
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={openPlayer}
        aria-label="شغّل المقطع"
        className="relative flex h-[150px] w-[220px] max-w-full items-center justify-center overflow-hidden rounded-[13px] bg-[radial-gradient(circle_at_50%_40%,#3A2616_0%,#0E0805_100%)]"
      >
        <FilmStrip weight="duotone" color={GOLD} className="absolute h-20 w-20 opacity-10" />
        <span className="relative flex h-12 w-12 items-center justify-center rounded-full bg-black/50 backdrop-blur-sm ring-1 ring-white/25">
          <Play weight="fill" className="h-5 w-5 translate-x-[1px] text-white" />
        </span>
        <span className="absolute bottom-1.5 left-1.5 inline-flex items-center gap-1 rounded-full bg-black/55 px-1.5 py-0.5 text-[10.5px] font-bold tabular-nums text-white">
          <FilmStrip weight="duotone" className="h-3 w-3" />
          {formatClockSec(durationSec)}
        </span>
      </button>
      {open && (
        <div
          className="chat-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4"
          onClick={() => setOpen(false)}
        >
          {src ? (
            <video
              src={src}
              controls
              autoPlay
              playsInline
              onClick={(e) => e.stopPropagation()}
              className="max-h-[85vh] max-w-full rounded-2xl"
            />
          ) : failed ? (
            <p className="text-sm text-red-200">ما قدرنا نحمّل المقطع</p>
          ) : (
            <span className="h-8 w-8 animate-spin rounded-full border-2 border-[#D4AF37] border-t-transparent" />
          )}
        </div>
      )}
    </>
  );
};

/* ---------- Voice ---------- */

const VoiceWaveformPlayer: React.FC<{
  mediaId: string;
  durationSec: number;
  voiceMimeType?: string;
  waveform: number[];
  isOwn: boolean;
}> = ({ mediaId, durationSec, voiceMimeType, waveform, isOwn }) => {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [audioDuration, setAudioDuration] = useState(durationSec || 0);
  const [loadingAudio, setLoadingAudio] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const pendingPlayRef = useRef(false);

  const bars = useMemo(() => buildWaveBars(waveform, mediaId), [waveform, mediaId]);

  const effectiveDuration =
    audioDuration > 0 && Number.isFinite(audioDuration)
      ? audioDuration
      : Math.max(1, durationSec || 1);
  const progressPct = Math.min(100, Math.max(0, (currentTime / effectiveDuration) * 100));

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
      }
    };
  }, []);

  useEffect(() => {
    if (blobUrl && pendingPlayRef.current && audioRef.current) {
      pendingPlayRef.current = false;
      audioRef.current
        .play()
        .then(() => setPlaying(true))
        .catch(() => setPlaying(false));
    }
  }, [blobUrl]);

  const togglePlay = async () => {
    if (playing && audioRef.current) {
      audioRef.current.pause();
      setPlaying(false);
      return;
    }

    if (!blobUrl) {
      setLoadingAudio(true);
      setLoadFailed(false);
      try {
        const url = await fetchVoiceBlobUrl(mediaId, voiceMimeType);
        if (!url) {
          setLoadFailed(true);
          return;
        }
        pendingPlayRef.current = true;
        setBlobUrl(url);
      } catch {
        setLoadFailed(true);
      } finally {
        setLoadingAudio(false);
      }
      return;
    }

    if (audioRef.current) {
      try {
        await audioRef.current.play();
        setPlaying(true);
      } catch {
        setPlaying(false);
      }
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nextTime = Number(e.target.value);
    setCurrentTime(nextTime);
    if (audioRef.current && Number.isFinite(nextTime)) {
      audioRef.current.currentTime = nextTime;
    }
  };

  const barColor = isOwn ? '#FFFFFF' : GOLD;

  return (
    <div className="min-w-[220px] py-0.5">
      <div className="flex items-center gap-2.5">
        <audio
          ref={audioRef}
          src={blobUrl ?? undefined}
          preload="metadata"
          className="hidden"
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (d && Number.isFinite(d) && d > 0) {
              setAudioDuration(d);
            }
          }}
          onTimeUpdate={(e) => {
            setCurrentTime(e.currentTarget.currentTime);
          }}
          onEnded={() => {
            setPlaying(false);
            setCurrentTime(0);
          }}
          onPause={() => setPlaying(false)}
          onPlay={() => setPlaying(true)}
        />

        <button
          type="button"
          onClick={togglePlay}
          disabled={loadingAudio}
          aria-label={playing ? 'وقّف الصوت' : 'شغّل الفويس'}
          style={{ background: GOLD_BUTTON_BG }}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#1A110B] shadow-[0_2px_8px_rgba(0,0,0,0.35)] transition-transform active:scale-90 disabled:opacity-70"
        >
          {loadingAudio ? (
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-[#1A110B] border-t-transparent" />
          ) : playing ? (
            <Pause weight="fill" className="h-4 w-4" />
          ) : (
            <Play weight="fill" className="h-4 w-4 translate-x-[1px]" />
          )}
        </button>

        {/* Waveform: RTL, so playback fills from the right */}
        <div className="relative flex h-8 flex-1 items-center justify-between gap-[2px]">
          {bars.map((v, i) => {
            const played = ((i + 0.5) / bars.length) * 100 <= progressPct;
            return (
              <span
                key={i}
                className="w-[3px] shrink-0 rounded-full transition-opacity duration-150"
                style={{
                  height: `${Math.round(5 + v * 21)}px`,
                  background: barColor,
                  opacity: played ? 1 : 0.5,
                }}
              />
            );
          })}
          <input
            type="range"
            min={0}
            max={effectiveDuration}
            step={0.1}
            value={Math.min(currentTime, effectiveDuration)}
            onChange={handleSeek}
            disabled={!blobUrl}
            dir="rtl"
            aria-label="شريط تقدم الفويس"
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-default"
          />
        </div>

        <span
          className={`w-9 shrink-0 text-center text-[11px] font-bold tabular-nums ${
            isOwn ? 'text-white/75' : 'text-[#B9A68A]'
          }`}
        >
          {formatClockSec(playing || currentTime > 0 ? currentTime : effectiveDuration)}
        </span>
      </div>
      {loadFailed && (
        <p className="mt-1 text-[10.5px] font-bold text-red-300">ما تحمّل الفويس، جرّب مرة ثانية</p>
      )}
    </div>
  );
};

export const ChatView: React.FC<ChatViewProps> = ({
  currentUid,
  currentName,
  currentAvatarKey,
  isGuest,
  members,
  initialPrivateTarget,
  forceGroupNonce = 0,
  onClearInitialTarget,
}) => {
  const [mode, setMode] = useState<'group' | 'private'>('group');
  const [activePeer, setActivePeer] = useState<Member | null>(initialPrivateTarget);
  const [groupMessages, setGroupMessages] = useState<ChatMessage[]>([]);
  const [privateThreads, setPrivateThreads] = useState<PrivateThread[]>([]);
  const [privateMessages, setPrivateMessages] = useState<ChatMessage[]>([]);
  const [typingList, setTypingList] = useState<TypingIndicator[]>([]);

  const [draftText, setDraftText] = useState('');
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [showEmoji, setShowEmoji] = useState(false);
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [sending, setSending] = useState(false);
  const [errorNote, setErrorNote] = useState('');

  // Voice recording state
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordStartRef = useRef<number>(0);
  const recordTimerRef = useRef<number | null>(null);
  const cancelledRef = useRef<boolean>(false);

  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const lastTypingSentRef = useRef<number>(0);
  const typingClearTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (initialPrivateTarget && !isGuest) {
      setMode('private');
      setActivePeer(initialPrivateTarget);
      onClearInitialTarget();
    }
  }, [initialPrivateTarget, isGuest, onClearInitialTarget]);

  useEffect(() => {
    if (forceGroupNonce > 0) {
      setMode('group');
      setActivePeer(null);
    }
  }, [forceGroupNonce]);

  const activeThreadId = useMemo(() => {
    if (mode === 'group') return 'group';
    if (!activePeer) return null;
    return [currentUid, activePeer.uid].sort().join('_');
  }, [mode, activePeer, currentUid]);

  // Listen to Group Messages
  useEffect(() => {
    const q = query(
      collection(db, 'groupMessages'),
      orderBy('createdAt', 'desc'),
      limit(60)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<ChatMessage, 'id'>) }))
          .reverse();
        setGroupMessages(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'groupMessages')
    );
    return unsub;
  }, []);

  // Listen to Private Threads (Approved Members only)
  useEffect(() => {
    if (isGuest) return;
    const q = query(
      collection(db, 'privateThreads'),
      where('participants', 'array-contains', currentUid),
      limit(30)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<PrivateThread, 'id'>),
        }));
        setPrivateThreads(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'privateThreads')
    );
    return unsub;
  }, [currentUid, isGuest]);

  // Listen to Active Private Thread Messages
  useEffect(() => {
    if (isGuest || mode !== 'private' || !activeThreadId) {
      setPrivateMessages([]);
      return;
    }
    const threadExists = privateThreads.some((t) => t.id === activeThreadId);
    if (!threadExists) {
      setPrivateMessages([]);
      return;
    }
    const path = `privateThreads/${activeThreadId}/messages`;
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(60));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<ChatMessage, 'id'>) }))
          .reverse();
        setPrivateMessages(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, path)
    );
    return unsub;
  }, [isGuest, mode, activeThreadId, privateThreads]);

  // Listen to Typing Indicators
  useEffect(() => {
    const q = query(collection(db, 'typingIndicators'), limit(20));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const now = Date.now();
        const active = snap.docs
          .map((d) => d.data() as TypingIndicator)
          .filter((t) => {
            if (!t.isTyping || t.uid === currentUid) return false;
            const updatedMs = t.updatedAt ? t.updatedAt.toMillis() : now;
            return now - updatedMs < 8000;
          });
        setTypingList(active);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'typingIndicators')
    );
    return unsub;
  }, [currentUid]);

  const displayedMessages = mode === 'group' ? groupMessages : privateMessages;

  // Scroll to bottom on new messages
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [displayedMessages.length, mode, activeThreadId]);

  // Mark incoming messages as read (throttled per unread message)
  useEffect(() => {
    if (!activeThreadId || displayedMessages.length === 0) return;
    const unread = displayedMessages
      .filter((m) => m.senderUid !== currentUid && !(m.readBy || []).includes(currentUid))
      .slice(-5);
    unread.forEach((m) => {
      const path =
        mode === 'group'
          ? `groupMessages/${m.id}`
          : `privateThreads/${activeThreadId}/messages/${m.id}`;
      updateDoc(doc(db, path), {
        readBy: arrayUnion(currentUid),
      }).catch(() => {
        // Ignore read receipt race quietly
      });
    });
  }, [displayedMessages, activeThreadId, currentUid, mode]);

  const updateTyping = (isTyping: boolean) => {
    if (!activeThreadId) return;
    const now = Date.now();
    if (isTyping && now - lastTypingSentRef.current < 1300) return;
    lastTypingSentRef.current = now;
    setDoc(doc(db, 'typingIndicators', currentUid), {
      uid: currentUid,
      name: currentName,
      targetId: activeThreadId,
      isTyping,
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  };

  const handleTextChange = (val: string) => {
    setDraftText(val);
    if (val.trim().length > 0) {
      updateTyping(true);
      if (typingClearTimerRef.current) window.clearTimeout(typingClearTimerRef.current);
      typingClearTimerRef.current = window.setTimeout(() => updateTyping(false), 3200);
    } else {
      updateTyping(false);
    }
  };

  const getPreviewLabel = (
    msgType: ChatMessageType,
    textVal: string,
    fileNameVal?: string
  ) => {
    switch (msgType) {
      case 'image':
        return 'صورة';
      case 'voice':
        return 'فويس';
      case 'video':
        return 'مقطع';
      case 'file':
        return fileNameVal || 'ملف';
      case 'location':
        return 'موقع';
      case 'sticker':
        return 'ملصق';
      default:
        return textVal.slice(0, 120);
    }
  };

  const sendMessagePayload = async (payload: {
    type: ChatMessageType;
    text: string;
    mediaId: string;
    voiceDurationSec: number;
    voiceMimeType?: string;
    videoDurationSec?: number;
    fileName?: string;
    waveform: number[];
  }) => {
    if (!activeThreadId) return;
    setSending(true);
    setErrorNote('');
    updateTyping(false);

    const replyFields = replyTo
      ? {
          replyToId: replyTo.id,
          replyToName: replyTo.senderName.slice(0, 60),
          replyToPreview: getPreviewLabel(
            replyTo.type,
            replyTo.text,
            replyTo.fileName
          ).slice(0, 120),
        }
      : {
          replyToId: '',
          replyToName: '',
          replyToPreview: '',
        };

    const extraFields: Record<string, unknown> = {};
    if (payload.voiceMimeType) {
      extraFields.voiceMimeType = payload.voiceMimeType.slice(0, 64);
    }
    if (typeof payload.videoDurationSec === 'number') {
      extraFields.videoDurationSec = payload.videoDurationSec;
    }
    if (payload.fileName) {
      extraFields.fileName = payload.fileName.slice(0, 120);
    }

    try {
      if (mode === 'group') {
        const msgId = createSafeId('gm');
        await setDoc(doc(db, 'groupMessages', msgId), {
          senderUid: currentUid,
          senderName: currentName.slice(0, VALIDATION_LIMITS.NAME_MAX),
          senderAvatarKey: currentAvatarKey.slice(0, 128),
          isGuest,
          type: payload.type,
          text: payload.text.slice(0, VALIDATION_LIMITS.MESSAGE_MAX),
          mediaId: payload.mediaId,
          voiceDurationSec: payload.voiceDurationSec,
          ...extraFields,
          waveform: payload.waveform.slice(0, 40),
          ...replyFields,
          readBy: [currentUid],
          createdAt: serverTimestamp(),
        });
      } else if (activePeer) {
        const preview = getPreviewLabel(
          payload.type,
          payload.text,
          payload.fileName
        ).slice(0, 150);
        await setDoc(doc(db, 'privateThreads', activeThreadId), {
          participants: [currentUid, activePeer.uid].sort(),
          lastMessageText: preview,
          lastSenderUid: currentUid,
          lastMessageAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        const msgId = createSafeId('pm');
        await setDoc(doc(db, `privateThreads/${activeThreadId}/messages`, msgId), {
          senderUid: currentUid,
          senderName: currentName.slice(0, VALIDATION_LIMITS.NAME_MAX),
          type: payload.type,
          text: payload.text.slice(0, VALIDATION_LIMITS.MESSAGE_MAX),
          mediaId: payload.mediaId,
          voiceDurationSec: payload.voiceDurationSec,
          ...extraFields,
          waveform: payload.waveform.slice(0, 40),
          ...replyFields,
          readBy: [currentUid],
          createdAt: serverTimestamp(),
        });
      }
      setReplyTo(null);
      setShowEmoji(false);
      setShowAttachMenu(false);
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.CREATE,
        mode === 'group' ? 'groupMessages' : `privateThreads/${activeThreadId}`
      );
    } finally {
      setSending(false);
    }
  };

  const handleSendText = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = draftText.trim();
    if (!clean || sending) return;
    setDraftText('');
    await sendMessagePayload({
      type: 'text',
      text: clean,
      mediaId: '',
      voiceDurationSec: 0,
      waveform: [],
    });
  };

  const handleSendSticker = async (sticker: string) => {
    if (sending) return;
    await sendMessagePayload({
      type: 'sticker',
      text: sticker,
      mediaId: '',
      voiceDurationSec: 0,
      waveform: [],
    });
  };

  const handleSendLocationPin = async () => {
    if (sending) return;
    await sendMessagePayload({
      type: 'location',
      text: 'موقع',
      mediaId: '',
      voiceDurationSec: 0,
      waveform: [],
    });
  };

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSending(true);
    setErrorNote('');
    try {
      const { dataUrl, mimeType } = await compressImageToDataUrl(file, 900, 0.78);
      const mediaId = await uploadMediaAsset({
        ownerUid: currentUid,
        kind: 'chat_image',
        mimeType,
        dataUrl,
      });
      await sendMessagePayload({
        type: 'image',
        text: '',
        mediaId,
        voiceDurationSec: 0,
        waveform: [],
      });
    } catch (err) {
      setErrorNote(err instanceof Error ? err.message : 'ما قدرنا نرسل الصورة');
    } finally {
      setSending(false);
      e.target.value = '';
    }
  };

  const handleVideoPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSending(true);
    setErrorNote('');
    try {
      const dataUrl = await blobToDataUrl(file);
      if (dataUrl.length > VALIDATION_LIMITS.MEDIA_DATA_URL_MAX) {
        setErrorNote('المقطع كبير، اختر مقطع أقصر أو أصغر.');
        setSending(false);
        return;
      }
      const durationSec = await new Promise<number>((resolve) => {
        const videoEl = document.createElement('video');
        videoEl.preload = 'metadata';
        videoEl.onloadedmetadata = () => {
          resolve(Math.max(1, Math.round(videoEl.duration || 5)));
        };
        videoEl.onerror = () => resolve(5);
        videoEl.src = dataUrl;
      });
      const mediaId = await uploadMediaAsset({
        ownerUid: currentUid,
        kind: 'chat_video',
        mimeType: file.type || 'video/mp4',
        dataUrl,
      });
      await sendMessagePayload({
        type: 'video',
        text: '',
        mediaId,
        voiceDurationSec: 0,
        videoDurationSec: durationSec,
        waveform: [],
      });
    } catch (err) {
      setErrorNote(err instanceof Error ? err.message : 'ما قدرنا نرسل المقطع');
    } finally {
      setSending(false);
      e.target.value = '';
    }
  };

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSending(true);
    setErrorNote('');
    try {
      const dataUrl = await blobToDataUrl(file);
      let mediaId = '';
      if (dataUrl.length <= VALIDATION_LIMITS.MEDIA_DATA_URL_MAX) {
        mediaId = await uploadMediaAsset({
          ownerUid: currentUid,
          kind: 'chat_file',
          mimeType: file.type || 'application/octet-stream',
          dataUrl,
        });
      }
      await sendMessagePayload({
        type: 'file',
        text: file.name.slice(0, 120),
        mediaId,
        voiceDurationSec: 0,
        fileName: file.name.slice(0, 120),
        waveform: [],
      });
    } catch (err) {
      setErrorNote(err instanceof Error ? err.message : 'ما قدرنا نرسل الملف');
    } finally {
      setSending(false);
      e.target.value = '';
    }
  };

  // Hold-to-record Voice Note (48kHz, Opus 64kbps / AAC 96kbps, chunked lossless storage up to 3 mins)
  const startVoiceRecording = async () => {
    if (recording || sending) return;
    setErrorNote('');
    cancelledRef.current = false;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
          sampleRate: 48000,
        },
      });

      let chosenMime = '';
      let chosenBitrate = 64000;
      if (
        typeof MediaRecorder !== 'undefined' &&
        typeof MediaRecorder.isTypeSupported === 'function'
      ) {
        // Prefer AAC (audio/mp4): it plays on every iPhone and Android,
        // whereas WebM/Opus recordings don't play in Safari on older iOS.
        if (MediaRecorder.isTypeSupported('audio/mp4;codecs=mp4a.40.2')) {
          chosenMime = 'audio/mp4;codecs=mp4a.40.2';
          chosenBitrate = 96000;
        } else if (MediaRecorder.isTypeSupported('audio/mp4')) {
          chosenMime = 'audio/mp4';
          chosenBitrate = 96000;
        } else if (MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) {
          chosenMime = 'audio/webm;codecs=opus';
          chosenBitrate = 64000;
        }
      }

      const recorder = chosenMime
        ? new MediaRecorder(stream, {
            mimeType: chosenMime,
            audioBitsPerSecond: chosenBitrate,
          })
        : new MediaRecorder(stream);

      recordChunksRef.current = [];
      recordStartRef.current = Date.now();
      setRecordSeconds(0);
      setRecording(true);

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        if (recordTimerRef.current) {
          window.clearInterval(recordTimerRef.current);
          recordTimerRef.current = null;
        }
        const durationSec = Math.min(
          VALIDATION_LIMITS.VOICE_MAX_SECONDS,
          Math.max(1, Math.round((Date.now() - recordStartRef.current) / 1000))
        );
        setRecording(false);
        setRecordSeconds(0);

        if (cancelledRef.current || durationSec < 1 || recordChunksRef.current.length === 0) {
          return;
        }

        const mimeType = recorder.mimeType || chosenMime || 'audio/webm';
        const blob = new Blob(recordChunksRef.current, { type: mimeType });
        try {
          setSending(true);
          const mediaId = await uploadChunkedVoiceAsset({
            ownerUid: currentUid,
            mimeType,
            blob,
          });
          await sendMessagePayload({
            type: 'voice',
            text: '',
            mediaId,
            voiceDurationSec: durationSec,
            voiceMimeType: mimeType,
            waveform: [],
          });
        } catch (err) {
          setErrorNote(err instanceof Error ? err.message : 'ما قدرنا نرسل الفويس');
          setSending(false);
        }
      };

      recorder.start(250);
      mediaRecorderRef.current = recorder;
      recordTimerRef.current = window.setInterval(() => {
        const secs = Math.floor((Date.now() - recordStartRef.current) / 1000);
        setRecordSeconds(secs);
        if (
          secs >= VALIDATION_LIMITS.VOICE_MAX_SECONDS &&
          mediaRecorderRef.current?.state === 'recording'
        ) {
          mediaRecorderRef.current.stop();
        }
      }, 300);
    } catch {
      setErrorNote('عطنا إذن المايك عشان تسجّل فويس.');
      setRecording(false);
    }
  };

  const stopVoiceRecording = (cancel = false) => {
    cancelledRef.current = cancel;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      mediaRecorderRef.current.stop();
    }
  };

  const activeTypers = typingList.filter((t) => t.targetId === activeThreadId);
  const approvedPeers = members.filter(
    (m) => m.approvalStatus === 'approved' && m.uid !== currentUid
  );

  /* ---------- Presentation-only state & helpers ---------- */

  const memberByUid = useMemo(() => {
    const map = new Map<string, Member>();
    members.forEach((m) => map.set(m.uid, m));
    return map;
  }, [members]);

  const approvedMembers = members.filter((m) => m.approvalStatus === 'approved');
  const onlineMembers = approvedMembers
    .filter((m) => m.presence === 'online')
    .sort((a, b) => Number(a.uid === currentUid) - Number(b.uid === currentUid));
  const headerFaces = onlineMembers.slice(0, 3);

  // Long-press actions (react / reply)
  const [actionTarget, setActionTarget] = useState<{
    msg: ChatMessage;
    isOwn: boolean;
    top: number;
  } | null>(null);
  const pressTimerRef = useRef<number | null>(null);
  const pressOriginRef = useRef<{ x: number; y: number } | null>(null);
  const suppressClickRef = useRef(false);

  const openActions = (el: HTMLElement, msg: ChatMessage, isOwn: boolean) => {
    const rect = el.getBoundingClientRect();
    const top = Math.min(Math.max(rect.top - 116, 16), window.innerHeight - 150);
    setActionTarget({ msg, isOwn, top });
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate?.(12);
    }
  };

  const cancelPress = () => {
    if (pressTimerRef.current) {
      window.clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
    pressOriginRef.current = null;
  };

  const bubblePressHandlers = (msg: ChatMessage, isOwn: boolean) => ({
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      cancelPress();
      const el = e.currentTarget;
      pressOriginRef.current = { x: e.clientX, y: e.clientY };
      pressTimerRef.current = window.setTimeout(() => {
        pressTimerRef.current = null;
        suppressClickRef.current = true;
        openActions(el, msg, isOwn);
      }, 450);
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      const o = pressOriginRef.current;
      if (o && Math.hypot(e.clientX - o.x, e.clientY - o.y) > 10) cancelPress();
    },
    onPointerUp: cancelPress,
    onPointerLeave: cancelPress,
    onPointerCancel: cancelPress,
    onClickCapture: (e: React.MouseEvent) => {
      if (suppressClickRef.current) {
        suppressClickRef.current = false;
        e.preventDefault();
        e.stopPropagation();
      }
    },
    onContextMenu: (e: React.MouseEvent<HTMLElement>) => {
      e.preventDefault();
      cancelPress();
      openActions(e.currentTarget, msg, isOwn);
    },
  });

  const toggleReaction = (msg: ChatMessage, emoji: string) => {
    if (!activeThreadId) return;
    const path =
      mode === 'group'
        ? `groupMessages/${msg.id}`
        : `privateThreads/${activeThreadId}/messages/${msg.id}`;
    const mine = msg.reactions?.[currentUid];
    updateDoc(doc(db, path), {
      [`reactions.${currentUid}`]: mine === emoji ? deleteField() : emoji,
    }).catch(() => setErrorNote('ما قدرنا نحط التفاعل، جرّب مرة ثانية.'));
  };

  // Animate only messages that arrive after the thread's first render.
  const knownIdsRef = useRef<{ threadId: string | null; ids: Set<string> } | null>(null);
  const knownIds =
    knownIdsRef.current && knownIdsRef.current.threadId === activeThreadId
      ? knownIdsRef.current.ids
      : null;
  useEffect(() => {
    if (!knownIdsRef.current || knownIdsRef.current.threadId !== activeThreadId) {
      if (displayedMessages.length === 0) return;
      knownIdsRef.current = { threadId: activeThreadId, ids: new Set() };
    }
    const ids = knownIdsRef.current.ids;
    displayedMessages.forEach((m) => ids.add(m.id));
  }, [displayedMessages, activeThreadId]);

  const othersCount = mode === 'group' ? Math.min(approvedPeers.length, 24) : 1;

  /* ---------- Header content ---------- */

  const inPrivateThread = mode === 'private' && !!activePeer;
  const peerOnline = activePeer?.presence === 'online';

  const segmented = (
    <div className="flex shrink-0 items-center rounded-full border border-[#D4AF37]/20 bg-[#2B1D13] p-0.5">
      <button
        type="button"
        onClick={() => {
          setMode('group');
          setActivePeer(null);
        }}
        className={`h-8 rounded-full px-2.5 text-[12px] font-bold transition-colors ${
          mode === 'group' ? 'bg-[#D4AF37] text-[#1A110B]' : 'text-[#B9A68A] hover:text-[#F1E6D4]'
        }`}
      >
        السوالف
      </button>
      {!isGuest && (
        <button
          type="button"
          onClick={() => setMode('private')}
          className={`h-8 rounded-full px-2.5 text-[12px] font-bold transition-colors ${
            mode === 'private'
              ? 'bg-[#D4AF37] text-[#1A110B]'
              : 'text-[#B9A68A] hover:text-[#F1E6D4]'
          }`}
        >
          الخاص
        </button>
      )}
    </div>
  );

  const glowDot = (on: boolean) => (
    <span
      className={`inline-block h-2 w-2 shrink-0 rounded-full ${
        on ? 'bg-[#3DDC84] shadow-[0_0_6px_2px_rgba(61,220,132,0.55)]' : 'bg-[#6B5A48]'
      }`}
    />
  );

  /* ---------- Render ---------- */

  return (
    <div
      dir="rtl"
      style={CHAT_BACKGROUND}
      className="relative flex h-[calc(100dvh-5.75rem)] flex-col overflow-hidden rounded-3xl border border-[#D4AF37]/20 shadow-2xl"
    >
      {/* Header */}
      <header className="sticky top-0 z-20 flex items-center justify-between gap-2 border-b border-[#D4AF37]/20 bg-[#160D07]/95 px-3 py-2.5 backdrop-blur-md">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {inPrivateThread && (
            <button
              type="button"
              onClick={() => setActivePeer(null)}
              aria-label="رجوع للخاص"
              className="-me-1 flex h-9 w-8 items-center justify-center text-[#D4AF37]"
            >
              <ArrowRight weight="duotone" className="h-5 w-5" />
            </button>
          )}

          {inPrivateThread && activePeer ? (
            <FaceCircle
              uid={activePeer.uid}
              avatarKey={activePeer.avatarKey}
              name={activePeer.displayName}
              size={34}
              offline={!peerOnline}
            />
          ) : mode === 'group' && headerFaces.length > 0 ? (
            <div className="flex items-center max-[359px]:hidden">
              {headerFaces.map((m, i) => (
                <FaceCircle
                  key={m.uid}
                  uid={m.uid}
                  avatarKey={m.avatarKey}
                  name={m.displayName}
                  size={34}
                  className={`${i > 0 ? '-ms-3.5' : ''} shadow-[0_0_0_2px_#160D07]`}
                  style={{ zIndex: headerFaces.length - i }}
                />
              ))}
            </div>
          ) : null}

          <div className="min-w-0">
            <p className="truncate text-[17px] font-extrabold leading-tight text-[#D4AF37]">
              {inPrivateThread && activePeer
                ? activePeer.displayName
                : mode === 'group'
                  ? 'سوالف الربع'
                  : 'الخاص'}
            </p>
            <p className="mt-0.5 flex items-center gap-1.5 whitespace-nowrap text-[12px] text-[#B9A68A]">
              {inPrivateThread && activePeer ? (
                peerOnline ? (
                  <>
                    {glowDot(true)}
                    <span>موجود الحين</span>
                  </>
                ) : (
                  <>
                    <StatusPhosphorIcon
                      status={activePeer.statusLocation}
                      className="h-3.5 w-3.5 shrink-0"
                    />
                    <span className="truncate">
                      {getStatusMeta(activePeer.statusLocation).label}
                    </span>
                  </>
                )
              ) : mode === 'group' ? (
                <>
                  {glowDot(onlineMembers.length > 0)}
                  <span className="truncate">
                    {onlineMembers.length > 0
                      ? `${toArabicDigits(onlineMembers.length)} بالمجلس`
                      : 'ما أحد بالمجلس'}
                    {' · '}
                    {membersCountLabel(approvedMembers.length)}
                  </span>
                </>
              ) : (
                <span className="truncate">اختر واحد من الربع وسولف معه على جنب</span>
              )}
            </p>
          </div>
        </div>

        {segmented}
      </header>

      {/* Private Chat Member Selector */}
      {mode === 'private' && !activePeer ? (
        <div className="flex-1 space-y-2 overflow-y-auto overscroll-contain p-3">
          {approvedPeers.map((peer) => {
            const tid = [currentUid, peer.uid].sort().join('_');
            const thread = privateThreads.find((t) => t.id === tid);
            const online = peer.presence === 'online';
            return (
              <button
                key={peer.uid}
                type="button"
                onClick={() => setActivePeer(peer)}
                className="flex min-h-[66px] w-full items-center justify-between gap-3 rounded-[18px] border border-[#D4AF37]/[0.13] bg-[#2B1D13]/85 px-3.5 py-2.5 text-right transition-colors hover:border-[#D4AF37]/40"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="relative">
                    <FaceCircle
                      uid={peer.uid}
                      avatarKey={peer.avatarKey}
                      name={peer.displayName}
                      size={46}
                      offline={!online}
                    />
                    {online && (
                      <span className="absolute bottom-0 left-0 h-3 w-3 rounded-full border-2 border-[#2B1D13] bg-[#3DDC84]" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-[15px] font-extrabold text-[#F1E6D4]">
                      {peer.displayName}
                    </p>
                    <p className="flex items-center gap-1 truncate text-[12.5px] text-[#B9A68A]">
                      {thread?.lastMessageText ? (
                        <span className="truncate">{thread.lastMessageText}</span>
                      ) : (
                        <>
                          <StatusPhosphorIcon
                            status={peer.statusLocation}
                            className="h-3.5 w-3.5 shrink-0"
                          />
                          <span className="truncate">
                            {getStatusMeta(peer.statusLocation).label} · اضغط وسولف معه
                          </span>
                        </>
                      )}
                    </p>
                  </div>
                </div>
                <span className="whitespace-nowrap text-[11px] text-[#D4AF37]">
                  {thread?.lastMessageAt ? formatTimeArabic(thread.lastMessageAt) : 'جديد'}
                </span>
              </button>
            );
          })}
          {approvedPeers.length === 0 && (
            <p className="py-12 text-center text-sm text-[#8E7963]">
              ما فيه أحد من الربع بالديوانية للحين.
            </p>
          )}
        </div>
      ) : (
        <>
          {/* Message Feed */}
          <div className="flex-1 overflow-y-auto overscroll-contain px-2.5 pb-3 pt-2 sm:px-4">
            {displayedMessages.length === 0 && (
              <div className="flex justify-center py-12">
                <p className="rounded-2xl bg-white/5 px-4 py-2.5 text-center text-[13px] text-[#B9A68A]">
                  ما فيه سوالف للحين، سلّم على الربع وافتح السالفة.
                </p>
              </div>
            )}

            {displayedMessages.map((msg, idx) => {
              const isOwn = msg.senderUid === currentUid;
              const prev = displayedMessages[idx - 1];
              const next = displayedMessages[idx + 1];
              const date = tsToDate(msg.createdAt);
              const dayKey = date.toDateString();
              const newDay = !prev || tsToDate(prev.createdAt).toDateString() !== dayKey;
              const sameAsPrev = !newDay && prev?.senderUid === msg.senderUid;
              const sameAsNext =
                !!next &&
                next.senderUid === msg.senderUid &&
                tsToDate(next.createdAt).toDateString() === dayKey;

              const showAvatarCol = !isOwn && mode === 'group';
              const isSticker = msg.type === 'sticker';
              const isMedia = msg.type === 'image' || msg.type === 'video';
              const showName =
                showAvatarCol && !isSticker && (!sameAsPrev || prev?.type === 'sticker');
              const showAvatar = showAvatarCol && !sameAsNext;

              const sender = memberByUid.get(msg.senderUid);
              const senderOffline = sender ? sender.presence !== 'online' : false;
              const senderAvatarKey = sender?.avatarKey || msg.senderAvatarKey || 'svg:1';

              const readCount = Math.max(0, (msg.readBy?.length || 1) - 1);
              const readByAll = othersCount > 0 && readCount >= othersCount;

              const reactionValues = Object.values(msg.reactions || {});
              const reactionEmojis = Array.from(new Set(reactionValues)).slice(0, 3);

              const animate = knownIds !== null && !knownIds.has(msg.id);

              const timeRow = (
                <span
                  className={`inline-flex items-center gap-1 text-[10.5px] tabular-nums leading-none ${
                    isOwn ? 'text-white/60' : 'text-white/50'
                  }`}
                >
                  {formatTimeArabic(msg.createdAt)}
                  {isOwn && (
                    <>
                      <Checks
                        weight="bold"
                        className="h-[15px] w-[15px]"
                        color={readByAll ? '#7FD3FF' : 'rgba(255,255,255,0.55)'}
                      />
                      {mode === 'group' && readCount > 0 && !readByAll && (
                        <span>{toArabicDigits(readCount)}</span>
                      )}
                    </>
                  )}
                </span>
              );

              const replyBlock = msg.replyToId ? (
                <div className="mb-1.5 rounded-[10px] border-s-[3px] border-[#D4AF37] bg-black/[0.16] px-2.5 py-1.5">
                  <p className="text-[11.5px] font-extrabold text-[#D4AF37]">{msg.replyToName}</p>
                  <p className="truncate text-[12.5px] text-[#F1E6D4]/75">{msg.replyToPreview}</p>
                </div>
              ) : null;

              const reactionPill =
                reactionValues.length > 0 ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      const bubble = (e.currentTarget.parentElement as HTMLElement) || e.currentTarget;
                      openActions(bubble, msg, isOwn);
                    }}
                    className={`absolute -bottom-3.5 z-[1] inline-flex items-center gap-0.5 rounded-full border border-[#D4AF37]/40 bg-[#2B1D13] px-1.5 py-[1px] text-[13px] leading-5 shadow-[0_2px_6px_rgba(0,0,0,0.4)] ${
                      isOwn ? 'left-2.5' : 'right-2.5'
                    }`}
                  >
                    {reactionEmojis.map((em) => (
                      <span key={em}>{em}</span>
                    ))}
                    {reactionValues.length > 1 && (
                      <span className="ms-0.5 text-[11px] font-bold text-[#F1E6D4]/80">
                        {toArabicDigits(reactionValues.length)}
                      </span>
                    )}
                  </button>
                ) : null;

              let content: React.ReactNode = null;
              if (msg.type === 'text') {
                content = (
                  <p className="whitespace-pre-wrap break-words text-[15px] leading-[1.45] text-[#F1E6D4]">
                    {msg.text}
                  </p>
                );
              } else if (msg.type === 'location') {
                content = (
                  <div className="inline-flex items-center gap-1.5 text-[15px] font-bold text-[#F1E6D4]">
                    <MapPin weight="duotone" color={GOLD} className="h-5 w-5 shrink-0" />
                    <span>موقع</span>
                  </div>
                );
              } else if (msg.type === 'file') {
                content = (
                  <div className="flex max-w-full items-center gap-2.5 rounded-xl bg-black/[0.16] px-2.5 py-2">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#D4AF37]/15">
                      <FileText weight="duotone" color={GOLD} className="h-5 w-5" />
                    </span>
                    <span className="truncate text-[13.5px] font-bold text-[#F1E6D4]">
                      {msg.fileName || msg.text || 'ملف'}
                    </span>
                  </div>
                );
              } else if (msg.type === 'image' && msg.mediaId) {
                content = <ChatImageBubble mediaId={msg.mediaId} />;
              } else if (msg.type === 'video') {
                content = msg.mediaId ? (
                  <ChatVideoBubble mediaId={msg.mediaId} durationSec={msg.videoDurationSec || 0} />
                ) : (
                  <div className="inline-flex items-center gap-2 px-2 py-1 text-[13px] font-bold text-[#F1E6D4]">
                    <FilmStrip weight="duotone" color={GOLD} className="h-5 w-5" />
                    <span>مقطع ({formatClockSec(msg.videoDurationSec || 0)})</span>
                  </div>
                );
              } else if (msg.type === 'voice' && msg.mediaId) {
                content = (
                  <VoiceWaveformPlayer
                    mediaId={msg.mediaId}
                    durationSec={msg.voiceDurationSec}
                    voiceMimeType={msg.voiceMimeType}
                    waveform={msg.waveform || []}
                    isOwn={isOwn}
                  />
                );
              }

              const press = bubblePressHandlers(msg, isOwn);

              return (
                <React.Fragment key={msg.id}>
                  {newDay && (
                    <div className="my-3 flex justify-center">
                      <span className="rounded-full bg-white/5 px-3 py-1 text-[11.5px] font-medium text-[#B9A68A] backdrop-blur-sm">
                        {dayLabel(date)}
                      </span>
                    </div>
                  )}

                  <div
                    className={`flex items-end gap-1.5 ${
                      isOwn ? 'justify-start' : 'flex-row-reverse justify-start'
                    } ${sameAsPrev ? 'mt-[3px]' : 'mt-2.5'} ${
                      reactionPill ? 'mb-4' : ''
                    } ${animate ? 'chat-msg-in' : ''}`}
                  >
                    {showAvatarCol &&
                      (showAvatar ? (
                        <FaceCircle
                          uid={msg.senderUid}
                          avatarKey={senderAvatarKey}
                          name={msg.senderName}
                          size={30}
                          offline={senderOffline}
                          borderClass="border-[#D4AF37]/60"
                        />
                      ) : (
                        <span className="w-[30px] shrink-0" />
                      ))}

                    {isSticker ? (
                      <div
                        {...press}
                        className={`chat-no-callout relative flex max-w-[82%] flex-col gap-1 ${
                          isOwn ? 'items-start' : 'items-end'
                        }`}
                      >
                        {replyBlock && (
                          <div className="max-w-[220px] rounded-[14px] bg-[#2B1D13]/90 p-1.5">
                            {replyBlock}
                          </div>
                        )}
                        <div
                          style={{
                            filter:
                              'drop-shadow(0 0 1px rgba(255,255,255,0.95)) drop-shadow(0 0 1px rgba(255,255,255,0.95)) drop-shadow(0 0 8px rgba(255,255,255,0.22))',
                          }}
                        >
                          <StickerPhosphorIcon
                            value={msg.text}
                            color={GOLD}
                            className="h-[120px] w-[120px]"
                          />
                        </div>
                        <span className="rounded-full bg-black/35 px-2 py-1">{timeRow}</span>
                        {reactionPill}
                      </div>
                    ) : (
                      <div
                        {...press}
                        style={
                          isOwn
                            ? {
                                background: OWN_BUBBLE_BG,
                                boxShadow: '0 4px 14px rgba(0,0,0,0.35)',
                              }
                            : undefined
                        }
                        className={`chat-no-callout relative max-w-[82%] rounded-[18px] ${
                          isOwn
                            ? 'rounded-br-[6px]'
                            : 'rounded-bl-[6px] border border-[#D4AF37]/[0.13] bg-[#2B1D13] shadow-[0_2px_8px_rgba(0,0,0,0.25)]'
                        } ${isMedia ? 'p-1' : 'px-3 py-[7px]'}`}
                      >
                        {showName && (
                          <p
                            className={`text-[12px] font-extrabold leading-5 text-[#D4AF37] ${
                              isMedia ? 'px-2 pt-0.5' : ''
                            }`}
                          >
                            {msg.senderName}
                            {msg.isGuest ? (
                              <span className="font-medium text-[#B9A68A]"> · ضيف</span>
                            ) : null}
                          </p>
                        )}

                        {replyBlock && <div className={isMedia ? 'px-1 pt-1' : ''}>{replyBlock}</div>}

                        {content}

                        <div
                          className={`flex justify-end ${
                            isMedia ? 'px-2 pb-0.5 pt-1' : 'mt-1'
                          }`}
                        >
                          {timeRow}
                        </div>

                        {reactionPill}
                      </div>
                    )}
                  </div>
                </React.Fragment>
              );
            })}

            {/* Typing Indicator */}
            {activeTypers.length > 0 && (
              <div className="chat-fade-in mt-2.5 flex justify-end">
                <div className="inline-flex items-center gap-2 rounded-[18px] rounded-bl-[6px] border border-[#D4AF37]/[0.13] bg-[#2B1D13] px-3 py-2">
                  <span className="flex items-center gap-[3px]">
                    {[0, 1, 2].map((i) => (
                      <span
                        key={i}
                        className="chat-typing-dot h-1.5 w-1.5 rounded-full bg-[#D4AF37]"
                        style={{ animationDelay: `${i * 0.15}s` }}
                      />
                    ))}
                  </span>
                  <span className="text-[12px] text-[#B9A68A]">
                    {activeTypers.map((t) => t.name).join('، ')}{' '}
                    {activeTypers.length > 1 ? 'يكتبون' : 'يكتب'}
                  </span>
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {errorNote && (
            <div className="mx-3 mb-2 flex items-center justify-between gap-2 rounded-2xl border border-red-500/40 bg-red-950/80 px-3 py-2 text-[12.5px] text-red-100">
              <span>{errorNote}</span>
              <button
                type="button"
                onClick={() => setErrorNote('')}
                aria-label="سكّر"
                className="text-red-200"
              >
                <X weight="bold" className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Bottom dock: reply preview, trays, composer */}
          <div className="sticky bottom-0 z-20 border-t border-[#D4AF37]/20 bg-[#160D07]/95 backdrop-blur-md">
            {replyTo && (
              <div className="chat-fade-in mx-2.5 mt-2 flex items-center justify-between gap-2 rounded-[14px] border-s-[3px] border-[#D4AF37] bg-[#2B1D13] px-3 py-1.5">
                <div className="min-w-0">
                  <p className="text-[11.5px] font-extrabold text-[#D4AF37]">
                    ترد على {replyTo.senderUid === currentUid ? 'نفسك' : replyTo.senderName}
                  </p>
                  <p className="truncate text-[12.5px] text-[#B9A68A]">
                    {getPreviewLabel(replyTo.type, replyTo.text, replyTo.fileName)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setReplyTo(null)}
                  aria-label="الغ الرد"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#D4AF37] hover:bg-white/5"
                >
                  <X weight="bold" className="h-4 w-4" />
                </button>
              </div>
            )}

            {/* Sticker tray */}
            {showEmoji && (
              <div className="chat-fade-in grid grid-cols-6 gap-1.5 px-2.5 pt-2.5">
                {STICKER_OPTIONS.map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => handleSendSticker(st.id)}
                    aria-label={st.label}
                    className="flex flex-col items-center gap-0.5 rounded-2xl border border-[#D4AF37]/15 bg-[#2B1D13] py-2 transition-transform active:scale-95"
                  >
                    <StickerPhosphorIcon value={st.id} className="h-8 w-8" />
                    <span className="text-[10.5px] font-bold text-[#B9A68A]">{st.label}</span>
                  </button>
                ))}
              </div>
            )}

            {/* Attachment menu */}
            {showAttachMenu && (
              <div className="chat-fade-in flex items-start justify-around px-2.5 pt-3">
                {[
                  { label: 'صورة', icon: ImageIcon, onClick: () => imageInputRef.current?.click() },
                  { label: 'مقطع', icon: FilmStrip, onClick: () => videoInputRef.current?.click() },
                  { label: 'ملف', icon: FileText, onClick: () => fileInputRef.current?.click() },
                  { label: 'موقع', icon: MapPin, onClick: handleSendLocationPin },
                ].map(({ label, icon: Icon, onClick }) => (
                  <button
                    key={label}
                    type="button"
                    onClick={onClick}
                    disabled={sending}
                    className="flex w-16 flex-col items-center gap-1 disabled:opacity-50"
                  >
                    <span className="flex h-12 w-12 items-center justify-center rounded-full border border-[#D4AF37]/25 bg-[#2B1D13]">
                      <Icon weight="duotone" color={GOLD} className="h-6 w-6" />
                    </span>
                    <span className="text-[11.5px] font-bold text-[#B9A68A]">{label}</span>
                  </button>
                ))}
              </div>
            )}

            {/* Composer */}
            <form onSubmit={handleSendText} className="flex items-center gap-2 px-2.5 py-2">
              <input
                ref={imageInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={handleImagePick}
              />
              <input
                ref={videoInputRef}
                type="file"
                accept="video/*"
                className="hidden"
                onChange={handleVideoPick}
              />
              <input ref={fileInputRef} type="file" className="hidden" onChange={handleFilePick} />

              {recording ? (
                <div className="flex h-[46px] flex-1 items-center justify-between rounded-full border border-red-500/40 bg-[#2B1D13] px-4">
                  <div className="flex items-center gap-2 text-[14px] font-bold text-[#F1E6D4]">
                    <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.8)]" />
                    <span className="tabular-nums">{formatClockSec(recordSeconds)}</span>
                    <span className="text-[12px] font-medium text-[#B9A68A]">/ 3:00</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => stopVoiceRecording(true)}
                    className="text-[12.5px] font-bold text-red-300"
                  >
                    إلغاء
                  </button>
                </div>
              ) : (
                <div className="flex h-[46px] min-w-0 flex-1 items-center rounded-full border border-[#D4AF37]/20 bg-[#2B1D13] px-1 transition-colors focus-within:border-[#D4AF37]/50">
                  <button
                    type="button"
                    onClick={() => {
                      setShowEmoji((s) => !s);
                      setShowAttachMenu(false);
                    }}
                    aria-label="الملصقات"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full"
                  >
                    <Sticker
                      weight="duotone"
                      color={showEmoji ? '#F0CF7C' : GOLD}
                      className="h-6 w-6"
                    />
                  </button>
                  <input
                    type="text"
                    maxLength={VALIDATION_LIMITS.MESSAGE_MAX}
                    value={draftText}
                    onChange={(e) => handleTextChange(e.target.value)}
                    placeholder="سولف مع الربع..."
                    className="h-full min-w-0 flex-1 bg-transparent px-1 text-[15px] text-[#F1E6D4] placeholder:text-[#8E7963] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={sending}
                    onClick={() => {
                      setShowAttachMenu((s) => !s);
                      setShowEmoji(false);
                    }}
                    aria-label="المرفقات"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full disabled:opacity-50"
                  >
                    <Paperclip
                      weight="duotone"
                      color={showAttachMenu ? '#F0CF7C' : GOLD}
                      className="h-6 w-6"
                    />
                  </button>
                </div>
              )}

              {draftText.trim().length > 0 && !recording ? (
                <button
                  type="submit"
                  disabled={sending}
                  aria-label="أرسل"
                  style={{ background: GOLD_BUTTON_BG }}
                  className="flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full text-[#1A110B] shadow-[0_4px_12px_rgba(201,154,58,0.35)] transition-transform active:scale-90 disabled:opacity-70"
                >
                  {/* mirrored so the plane points the way RTL text flows */}
                  <PaperPlaneRight weight="duotone" className="h-[22px] w-[22px] -scale-x-100" />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={sending}
                  onPointerDown={startVoiceRecording}
                  onPointerUp={() => stopVoiceRecording(false)}
                  onPointerCancel={() => stopVoiceRecording(true)}
                  aria-label="اضغط مطوّل وسجّل فويس"
                  style={{
                    background: recording ? 'linear-gradient(145deg,#EF4444,#B91C1C)' : GOLD_BUTTON_BG,
                  }}
                  className={`flex h-[46px] w-[46px] shrink-0 select-none touch-none items-center justify-center rounded-full shadow-[0_4px_12px_rgba(201,154,58,0.35)] transition-transform disabled:opacity-70 ${
                    recording ? 'scale-110 text-white' : 'text-[#1A110B]'
                  }`}
                >
                  <Microphone weight="duotone" className="h-[22px] w-[22px]" />
                </button>
              )}
            </form>
          </div>
        </>
      )}

      {/* Long-press menu: react / reply */}
      {actionTarget && (
        <div className="fixed inset-0 z-50" onClick={() => setActionTarget(null)}>
          <div className="chat-fade-in absolute inset-0 bg-black/45 backdrop-blur-[2px]" />
          <div
            style={{ top: actionTarget.top }}
            onClick={(e) => e.stopPropagation()}
            className={`chat-pop-in absolute flex flex-col gap-2 ${
              actionTarget.isOwn ? 'right-3 items-start' : 'left-3 items-end'
            }`}
          >
            <div className="flex items-center gap-0.5 rounded-full border border-[#D4AF37]/30 bg-[#2B1D13] px-1.5 py-1 shadow-[0_10px_30px_rgba(0,0,0,0.5)]">
              {REACTION_EMOJIS.map((em) => {
                const mine = actionTarget.msg.reactions?.[currentUid] === em;
                return (
                  <button
                    key={em}
                    type="button"
                    aria-label={`تفاعل ${em}`}
                    onClick={() => {
                      toggleReaction(actionTarget.msg, em);
                      setActionTarget(null);
                    }}
                    className={`flex h-10 w-10 items-center justify-center rounded-full text-[24px] transition-transform hover:scale-110 active:scale-90 ${
                      mine ? 'bg-[#D4AF37]/25 ring-1 ring-[#D4AF37]/60' : ''
                    }`}
                  >
                    {em}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => {
                setReplyTo(actionTarget.msg);
                setActionTarget(null);
              }}
              className="inline-flex h-11 items-center gap-2 rounded-2xl border border-[#D4AF37]/30 bg-[#2B1D13] px-4 text-[14px] font-bold text-[#F1E6D4] shadow-[0_10px_30px_rgba(0,0,0,0.5)]"
            >
              <ArrowUUpLeft weight="duotone" color={GOLD} className="h-5 w-5" />
              رد
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
