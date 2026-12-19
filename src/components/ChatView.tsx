import { isSystemMessage, toGroupMessage } from '../utils/systemMessages';
import { BotSpeakButton, stopSpeaking } from '../bot/speak';
import { BOT_MEMBER, BOT_UID, askBot, botFaceSrc, groupMessageForBot, type BotTurn } from '../bot/bot';
import { memberColors } from '../utils/memberColors';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  arrayUnion,
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  ArrowClockwise,
  ArrowRight,
  ArrowUUpLeft,
  Check,
  Checks,
  Copy,
  DownloadSimple,
  Info,
  PencilSimple,
  PlusCircle,
  Prohibit,
  PushPin,
  PushPinSlash,
  ShareFat,
  Sparkle,
  ImagesSquare,
  MagnifyingGlass,
  Star,
  Trash,
  UsersThree,
  FileText,
  FilmStrip,
  Image as ImageIcon,
  ImageBroken,
  MapPin,
  Microphone,
  PaperPlaneRight,
  Paperclip,
  Pause,
  Play,
  Sticker,
  X,
  Phone,
  PhoneSlash,
  VideoCamera,
  ChartBar,
} from '@phosphor-icons/react';
import { useCalls } from '../calls/CallProvider';
import { StoriesStrip } from '../stories/StoriesStrip';
import { useMemberMenu } from './MemberActionSheet';
import { findMentions, pushBodyFor, pushUrls, reportOpenView, sendPush } from '../utils/push';
import { db, handleFirestoreError, OperationType } from '../firebaseConfig';
import {
  ChatMessage,
  ChatMessageType,
  ChatPin,
  Member,
  PollData,
  PrivateThread,
  TypingIndicator,
  VALIDATION_LIMITS,
  getStatusMeta,
} from '../types/diwaniya';
import { formatRelativeArabic, formatTimeArabic } from '../utils/arabicTime';
import { useLockBodyScroll, useViewport } from '../utils/viewport';
import { ChatSearch } from './ChatSearch';
import { holdUpdate } from '../utils/appUpdate';
import { keepCutVoice, keepScreenOn, keptCutVoice, soundSeconds, type CutVoice } from '../utils/voiceGuard';
import { cycleVoiceRate, pauseVoice, playVoice, registerVoice, seekVoice, stopVoice, useVoiceRate, useVoiceView } from '../utils/mediaPlayback';
import {
  blobToDataUrl,
  prepareChatImage,
  createSafeId,
  fetchMediaDataUrl,
  fetchChunkedBlobUrl,
  fetchVoiceBlobUrl,
  uploadChunkedBlobAsset,
  uploadChunkedVoiceAsset,
  uploadMediaAsset,
} from '../utils/media';
import { FaceCircle } from './FaceCircle';
import { ChatList } from './ChatList';
import { StarredEntry, lightHaptic, saveMediaToDevice, useLocalList } from '../utils/chatLocal';
import { MediaViewer, MediaViewerItem } from './MediaViewer';
import { MessageAction, MessageActionsOverlay, QUICK_REACTIONS } from './MessageActionsOverlay';
import { PollCard, PollComposer, announcePollResult } from './Poll';
import { ImageGallery, type GalleryItem } from './ImageGallery';
import { openMemoryWall } from './memoryWallStore';
import { ActivityStrip, OutgoingBubble, tinyThumb, type Activity, type ActivityKind, type OutgoingUpload } from './ChatActivity';
import { SHEET_PANEL, SheetPortal } from './SheetPortal';
import {
  type ImageFailReason,
  classifyImageError,
  clearImageFailure,
  recordImageFailure,
} from '../utils/imageDiagnostics';
import { LocationBubble, isValidLatLng, nativeMapsUrl } from './LocationMessage';
import type { PickedLocation } from './LocationPickerSheet';
import { activeMentionQuery, mentionRank, mentionedUids, nameMatches, splitMentions } from '../utils/mentions';
import { firstLink } from '../utils/links';
import { LinkifiedText, LinkPreviewCard } from './LinkPreview';
import { ChatMediaSheet } from './ChatMediaSheet';
import { rememberSavedNames, useMemberNames } from '../utils/memberNames';

import { LocationPickerSheetLazy as LocationPickerSheet } from '../lazyParts';
import { ChunkBoundary } from '../utils/lazyChunk';
const StickerMakerLazy = React.lazy(() => import('../stickers/maker/MakerEntry'));
const StickerManagerLazy = React.lazy(() => import('../stickers/manage/ManagerEntry'));

/** A location message to show on the in-app map. */
export interface OpenLocationRequest {
  lat: number;
  lng: number;
  placeName?: string;
  senderUid: string;
  senderName: string;
  senderAvatarKey?: string;
  /** The private chat it came from (null = the group). */
  peer: Member | null;
}
import { StatusPhosphorIcon } from './DiwaniyaIcons';
import { StickerView } from '../stickers/StickerView';
import { STICKER_CHAT_PX, parseStickerKey } from '../stickers/stickerKeys';
import { StickerPanel } from '../stickers/StickerPanel';
import { StickerPreview } from '../stickers/StickerPreview';
import { pushRecentSticker, toggleFavoriteSticker, useStickerPrefs, type Sticker as StickerDoc } from '../stickers/stickerStore';
import { hubReportRead, hubSend, onHub, useHubReads } from '../realtime/hub';
import { captureVideoFrame, keepLocalVideoThumb, localVideoThumb } from '../utils/videoThumb';

interface ChatViewProps {
  currentUid: string;
  currentName: string;
  currentAvatarKey: string;
  isGuest: boolean;
  members: Member[];
  initialPrivateTarget: Member | null;
  forceGroupNonce?: number;
  onClearInitialTarget: () => void;
  isAdmin?: boolean;
  /** Unread counts (from useChatUnread in App) and the read-marker writer. */
  unreadGroup?: number;
  unreadByThread?: Record<string, number>;
  onMarkRead?: (threadId: string) => void;
  /** "@name " to drop into the composer (from the member menu's منشن). */
  mentionDraft?: { text: string; nonce: number } | null;
  /** A conversation (not the list) is on screen: App drops its page padding. */
  onThreadOpenChange?: (open: boolean) => void;
  /** Tapping a location message: fly to it on the map tab (members only). */
  onOpenLocation?: (req: OpenLocationRequest) => void;
}

/** Last "open the group" request handled, so a remount doesn't replay an old one. */
let handledGroupNonce = 0;

/* ---------- Visual constants ---------- */

const GOLD = '#D4AF37';

const STAR_PATTERN_SVG = `<svg xmlns='http://www.w3.org/2000/svg' width='64' height='64' viewBox='0 0 64 64'><g fill='#D4AF37' fill-opacity='0.05'><path d='M16 6 L18.4 13.6 L26 16 L18.4 18.4 L16 26 L13.6 18.4 L6 16 L13.6 13.6 Z'/><path d='M48 38 L49.8 44.2 L56 46 L49.8 47.8 L48 54 L46.2 47.8 L40 46 L46.2 44.2 Z'/></g></svg>`;

const CHAT_BACKGROUND: React.CSSProperties = {
  backgroundImage: `url("data:image/svg+xml,${encodeURIComponent(
    STAR_PATTERN_SVG
  )}"), radial-gradient(ellipse 120% 80% at 50% 0%, #2A180C 0%, #140B06 75%)`,
  backgroundColor: '#140B06',
  fontFamily: "'Tajawal', 'Cairo', sans-serif",
};

const CHAT_FONT: React.CSSProperties = { fontFamily: "'Tajawal', 'Cairo', sans-serif" };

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

/* ---------- Image ---------- */

const IMAGE_LOAD_TIMEOUT_MS = 20_000;

const ChatImageBubble: React.FC<{ mediaId: string; onOpen: (src: string) => void }> = ({
  mediaId,
  onOpen,
}) => {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState<ImageFailReason | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setSrc(null);
    setFailed(null);
    const fail = (reason: ImageFailReason, detail: string) => {
      if (!active) return;
      recordImageFailure(mediaId, reason, detail);
      setFailed(reason);
    };
    const timer = window.setTimeout(() => fail('timeout', `no answer in ${IMAGE_LOAD_TIMEOUT_MS / 1000}s`), IMAGE_LOAD_TIMEOUT_MS);
    fetchMediaDataUrl(mediaId)
      .then((url) => {
        window.clearTimeout(timer);
        if (!active) return;
        if (!url) fail('missing', 'media doc missing, deleted or not an image');
        else if (!url.startsWith('data:image/')) fail('decode', `stored as ${url.slice(0, 30)}`);
        else setSrc(url);
      })
      .catch((err) => {
        window.clearTimeout(timer);
        const { reason, detail } = classifyImageError(err);
        fail(reason, detail);
      });
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [mediaId, attempt]);

  if (failed) {
    return (
      <div className="flex h-[150px] w-[220px] max-w-full flex-col items-center justify-center gap-1.5 rounded-[13px] border border-[#D4AF37]/20 bg-black/25 px-3 text-center">
        <ImageBroken weight="duotone" color={GOLD} className="h-8 w-8 opacity-80" />
        <p className="text-[13px] font-bold text-[#E8DAC6]">ما انفتحت الصورة</p>
        {failed === 'missing' && <p className="text-[11px] text-[#8E7963]">يمكن انحذفت</p>}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setAttempt((n) => n + 1);
          }}
          onPointerDown={(e) => e.stopPropagation()}
          className="mt-0.5 flex h-9 items-center gap-1.5 rounded-full border border-[#D4AF37]/40 px-3.5 text-[12.5px] font-extrabold text-[#F3D98B] active:scale-95"
        >
          <ArrowClockwise weight="bold" className="h-3.5 w-3.5" />
          حاول مرة ثانية
        </button>
      </div>
    );
  }

  if (!src) {
    return <div className="h-40 w-[220px] max-w-full animate-pulse rounded-[13px] bg-black/25" />;
  }

  return (
    <button
      type="button"
      onClick={() => onOpen(src)}
      className="block overflow-hidden rounded-[13px]"
    >
      <img
        draggable={false}
        src={src}
        alt="صورة"
        decoding="async"
        referrerPolicy="no-referrer"
        onLoad={() => attempt > 0 && clearImageFailure(mediaId)}
        onError={() => {
          // The data is there but this phone can't draw it (e.g. an old HEIC upload).
          recordImageFailure(mediaId, 'decode', src.slice(0, 30));
          setFailed('decode');
        }}
        className="block max-h-[300px] w-[220px] max-w-full object-cover"
      />
    </button>
  );
};

/* ---------- Video ---------- */

/** Clips up to this size go to R2 and play in the chat. */
const CLIP_MAX_BYTES = 25 * 1024 * 1024;
const isVideoName = (name: string) => /\.(mp4|mov|m4v|3gp|webm|mkv)$/i.test(name.trim());

const ChatVideoBubble: React.FC<{ durationSec: number; onOpen: () => void; thumb?: string | null }> = ({
  durationSec,
  onOpen,
  thumb,
}) => (
  <button
    type="button"
    onClick={onOpen}
    aria-label="شغّل المقطع"
    className="relative flex h-[150px] w-[220px] max-w-full items-center justify-center overflow-hidden rounded-[13px] bg-[radial-gradient(circle_at_50%_40%,#3A2616_0%,#0E0805_100%)]"
  >
    {thumb ? (
      <img src={thumb} alt="" draggable={false} className="absolute inset-0 h-full w-full object-cover" />
    ) : (
      <FilmStrip weight="duotone" color={GOLD} className="absolute h-20 w-20 opacity-10" />
    )}
    <span className="relative flex h-12 w-12 items-center justify-center rounded-full bg-black/50 ring-1 ring-white/25 backdrop-blur-sm">
      <Play weight="fill" className="h-5 w-5 translate-x-[1px] text-white" />
    </span>
    <span className="absolute bottom-1.5 left-1.5 inline-flex items-center gap-1 rounded-full bg-black/55 px-1.5 py-0.5 text-[10.5px] font-bold tabular-nums text-white">
      <FilmStrip weight="duotone" className="h-3 w-3" />
      {durationSec > 0 ? formatClockSec(durationSec) : 'فيديو'}
    </span>
  </button>
);

/* ---------- Stickers: drawn by src/stickers/StickerView (built-in, old local, cloud) ---------- */

const isMediaSticker = (v: string) => v.startsWith('media:') || v.startsWith('video:');

/* ---------- Voice ---------- */

const VoiceWaveformPlayer: React.FC<{
  /** The message id: the shared player's key (and the chain to the next voice note). */
  messageId: string;
  /** Next message's id when it's a voice note from the same sender (auto-plays after). */
  nextVoiceId: string | null;
  mediaId: string;
  durationSec: number;
  voiceMimeType?: string;
  waveform: number[];
  isOwn: boolean;
}> = ({ messageId, nextVoiceId, mediaId, durationSec, voiceMimeType, waveform, isOwn }) => {
  const v = useVoiceView(messageId);
  const playing = v.playing;
  const loadingAudio = v.loading;
  const loadFailed = v.failed;
  const currentTime = v.active ? v.time : 0;

  useEffect(
    () =>
      registerVoice(messageId, {
        load: () => fetchVoiceBlobUrl(mediaId, voiceMimeType),
        nextId: nextVoiceId,
      }),
    [messageId, mediaId, voiceMimeType, nextVoiceId]
  );

  const bars = useMemo(() => buildWaveBars(waveform, mediaId), [waveform, mediaId]);

  const effectiveDuration =
    v.active && v.duration > 0 && Number.isFinite(v.duration)
      ? v.duration
      : Math.max(1, durationSec || 1);
  const progressPct = Math.min(100, Math.max(0, (currentTime / effectiveDuration) * 100));

  const togglePlay = () => {
    if (playing) pauseVoice();
    else void playVoice(messageId);
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    seekVoice(messageId, Number(e.target.value));
  };

  const barColor = isOwn ? '#FFFFFF' : GOLD;

  return (
    <div className="min-w-[220px] py-0.5">
      <div className="flex items-center gap-2.5">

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
            disabled={!v.active || loadingAudio}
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

/** Beside a voice note, outside its bubble: speed while it plays, and the mic for a voice reply to a friend's. */
const VoiceSideButtons: React.FC<{
  messageId: string;
  isOwn: boolean;
  micDisabled: boolean;
  onReply: () => void;
}> = ({ messageId, isOwn, micDisabled, onReply }) => {
  const v = useVoiceView(messageId);
  const rate = useVoiceRate();
  if (isOwn && !v.active) return null;
  return (
    <div data-noswipe className="mb-1 flex shrink-0 flex-col items-center gap-1">
      {v.active && (
        <button
          type="button"
          data-noswipe
          onClick={cycleVoiceRate}
          aria-label="سرعة التشغيل"
          dir="ltr"
          className="flex h-7 min-w-8 items-center justify-center rounded-full bg-white/10 px-1.5 text-[10.5px] font-black leading-none tabular-nums text-[#F0CF7C] transition-transform active:scale-90"
        >
          {rate === 1.5 ? '١.٥×' : rate === 2 ? '٢×' : '١×'}
        </button>
      )}
      {!isOwn && (
        <button
          type="button"
          data-noswipe
          disabled={micDisabled}
          onClick={onReply}
          aria-label="رد عليه بفويس"
          className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-[#F0CF7C] transition-transform active:scale-90 disabled:opacity-40"
        >
          <Microphone weight="duotone" className="h-[18px] w-[18px]" />
        </button>
      )}
    </div>
  );
};

/** Reading old messages: how many are added each way at a time. */
const PAST_STEP = 40;
/** A message still on its way has no time yet: it's the newest. */
const msgTime = (m: ChatMessage) => m.createdAt?.toMillis?.() ?? Number.MAX_SAFE_INTEGER;

export const ChatView: React.FC<ChatViewProps> = ({
  currentUid,
  currentName,
  currentAvatarKey,
  isGuest,
  members: rawMembers,
  initialPrivateTarget,
  forceGroupNonce = 0,
  onClearInitialTarget,
  isAdmin = false,
  unreadGroup = 0,
  unreadByThread = {},
  onMarkRead,
  mentionDraft = null,
  onThreadOpenChange,
  onOpenLocation,
}) => {
  const calls = useCalls();
  const viewport = useViewport();
  // «بوت عبدالعزيز» isn't in Firestore's members: he's added here (members only, not guests).
  const members = useMemo(() => (isGuest ? rawMembers : [...rawMembers, BOT_MEMBER]), [rawMembers, isGuest]);
  // While he's "thinking" about a reply in his private chat: a local «يكتب…» (nothing written).
  const [botThinkingAt, setBotThinkingAt] = useState(0);
  // The sticker panel opens as tall as the keyboard was (remembered on this phone).
  const [stickerPreview, setStickerPreview] = useState<string | null>(null);
  const stickerPrefs = useStickerPrefs(currentUid, !isGuest);
  const keyboardHRef = useRef<number>(Number(localStorage.getItem('alemara.kbH')) || 0);
  const rememberKeyboardHeight = () => {
    const vv = window.visualViewport;
    const h = vv ? Math.round(window.innerHeight - vv.height) : 0;
    if (viewport.keyboardOpen && h > 150 && h < window.innerHeight * 0.7) {
      keyboardHRef.current = h;
      try {
        localStorage.setItem('alemara.kbH', String(h));
      } catch {
        /* ignore */
      }
    }
  };
  const stickerPanelHeight = Math.min(380, Math.max(250, (keyboardHRef.current || 300) - 20));
  const memberMenu = useMemberMenu();
  // The tab opens on the chat list; a direct request (bubble, "سولف معه") opens a chat.
  const [view, setView] = useState<'list' | 'chat'>(() =>
    isGuest || initialPrivateTarget || forceGroupNonce > handledGroupNonce ? 'chat' : 'list'
  );
  const [mode, setMode] = useState<'group' | 'private'>(
    initialPrivateTarget && !isGuest ? 'private' : 'group'
  );
  const [activePeer, setActivePeer] = useState<Member | null>(initialPrivateTarget);
  const [groupMessages, setGroupMessages] = useState<ChatMessage[]>([]);
  const [privateThreads, setPrivateThreads] = useState<PrivateThread[]>([]);
  const [privateMessages, setPrivateMessages] = useState<ChatMessage[]>([]);
  /** «يكتب…» from the live hub (no Firestore writes); kept 8 s after the last signal. */
  const [hubTyping, setHubTyping] = useState<
    Array<{ uid: string; name: string; targetId: string; at: number; act: ActivityKind; pct?: number; thumb?: string }>
  >([]);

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
  /** Why the recorder stops. null when it fires = the phone stopped it by itself (screen off, a call): same as 'cut'. */
  const stopReasonRef = useRef<'send' | 'cancel' | 'cut' | null>(null);
  /** Sound really received, in ms (the wall clock keeps going while a locked phone records nothing). */
  const recordedMsRef = useRef(0);
  const [cutVoice, setCutVoiceState] = useState<CutVoice | null>(keptCutVoice);
  const setCutVoice = (v: CutVoice | null) => {
    keepCutVoice(v);
    setCutVoiceState(v);
    holdUpdate(v ? 30 * 60_000 : 0);
  };
  // The mic takes a moment to open; Delete/Send pressed meanwhile is remembered and done after.
  const startingRef = useRef(false);
  const stopAskRef = useRef<'send' | 'cancel' | null>(null);
  // A tap on the mic/send button counts as "send" only if it began while recording was already on.
  const downWhileRecRef = useRef(false);
  const trashDownRef = useRef(false);

  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const lastTypingSentRef = useRef<number>(0);
  const typingClearTimerRef = useRef<number | null>(null);

  const handledMentionRef = useRef(0);
  useEffect(() => {
    if (!mentionDraft || mentionDraft.nonce === handledMentionRef.current) return;
    handledMentionRef.current = mentionDraft.nonce;
    setDraftText((d) => (d.includes(mentionDraft.text.trim()) ? d : `${d}${d && !d.endsWith(' ') ? ' ' : ''}${mentionDraft.text}`));
    window.setTimeout(() => composerInputRef.current?.focus(), 120);
  }, [mentionDraft]);

  useEffect(() => {
    if (initialPrivateTarget && !isGuest) {
      setMode('private');
      setActivePeer(initialPrivateTarget);
      setView('chat');
      onClearInitialTarget();
    }
  }, [initialPrivateTarget, isGuest, onClearInitialTarget]);

  useEffect(() => {
    if (forceGroupNonce > handledGroupNonce) {
      handledGroupNonce = forceGroupNonce;
      setMode('group');
      setActivePeer(null);
      setView('chat');
    }
  }, [forceGroupNonce]);

  const activeThreadId = useMemo(() => {
    if (view === 'list' && !isGuest) return null;
    if (mode === 'group') return 'group';
    if (!activePeer) return null;
    return [currentUid, activePeer.uid].sort().join('_');
  }, [view, isGuest, mode, activePeer, currentUid]);

  // Leaving a conversation stops its voice note.
  useEffect(() => () => {
    stopVoice();
    stopSpeaking();
  }, [activeThreadId]);

  // Full-screen conversation: tell App (it drops its padding) and lock page scroll.
  const threadOpen = !(view === 'list' && !isGuest);
  useEffect(() => {
    onThreadOpenChange?.(threadOpen);
  }, [threadOpen, onThreadOpenChange]);
  useEffect(() => () => onThreadOpenChange?.(false), [onThreadOpenChange]);
  useLockBodyScroll(threadOpen);

  // Tell the service worker which chat is open (no push for it while focused).
  useEffect(() => {
    reportOpenView(
      activeThreadId === 'group'
        ? pushUrls.group()
        : activeThreadId && activePeer
          ? pushUrls.dm(activePeer.uid)
          : null
    );
    return () => reportOpenView(null);
  }, [activeThreadId, activePeer]);

  // Switching list <-> chat starts at the top of the page.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [view]);

  const openGroup = () => {
    setMode('group');
    setActivePeer(null);
    setView('chat');
  };
  const openPeer = (peer: Member) => {
    setMode('private');
    setActivePeer(peer);
    setView('chat');
  };
  const backToList = () => {
    setView('list');
    setMode('group');
    setActivePeer(null);
    setReplyTo(null);
    setShowEmoji(false);
    setShowAttachMenu(false);
  };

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
        const list = snap.docs.map((d) => toGroupMessage(d.id, d.data())).reverse();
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

  useEffect(
    () =>
      onHub('typing', (m) => {
        const uid = String(m.from || '');
        if (!uid || uid === currentUid) return;
        setHubTyping((list) => {
          const prev = list.find((t) => t.uid === uid);
          const rest = list.filter((t) => t.uid !== uid);
          if (!m.isTyping) return rest;
          const act = (['type', 'rec', 'image', 'video', 'voice', 'file'].includes(String(m.act)) ? m.act : 'type') as ActivityKind;
          const thumb = typeof m.thumb === 'string' ? m.thumb : prev && prev.act === act ? prev.thumb : undefined;
          return [
            ...rest,
            {
              uid,
              name: String(m.name || m.fromName || ''),
              targetId: String(m.targetId || ''),
              at: Date.now(),
              act,
              pct: typeof m.pct === 'number' ? m.pct : undefined,
              thumb,
            },
          ];
        });
      }),
    [currentUid]
  );
  useEffect(() => {
    if (hubTyping.length === 0) return;
    const t = window.setInterval(() => setHubTyping((list) => list.filter((x) => Date.now() - x.at < 8000)), 2000);
    return () => window.clearInterval(t);
  }, [hubTyping.length]);

  const displayedMessages = mode === 'group' ? groupMessages : privateMessages;

  /* ---------- Old messages: search, and opening the chat at one of them ---------- */

  const [showSearch, setShowSearch] = useState(false);
  // Older messages fetched from the server (media sheet, search), keyed by chat.
  const [olderForSheet, setOlderForSheet] = useState<{ thread: string; list: ChatMessage[] }>({ thread: '', list: [] });
  /** The feed shows an older part of the chat, between these two times (to = Infinity: up to now). */
  const [past, setPast] = useState<{ from: number; to: number } | null>(null);
  /** This chat's messages kept on the phone by Firestore. Listens to the phone only: no reads. */
  const [savedHere, setSavedHere] = useState<ChatMessage[] | null>(null);
  const needSaved = showSearch || past !== null;
  useEffect(() => {
    setShowSearch(false);
    setPast(null);
  }, [activeThreadId, threadOpen]);
  useEffect(() => {
    setSavedHere(null);
    if (!needSaved || !activeThreadId) return;
    const group = mode === 'group';
    const path = group ? 'groupMessages' : `privateThreads/${activeThreadId}/messages`;
    return onSnapshot(
      query(collection(db, path), orderBy('createdAt', 'desc'), limit(3000)),
      { source: 'cache' },
      (snap) =>
        setSavedHere(
          snap.docs.map((d) => (group ? toGroupMessage(d.id, d.data()) : ({ id: d.id, ...(d.data() as Omit<ChatMessage, 'id'>) } as ChatMessage)))
        ),
      () => setSavedHere([])
    );
  }, [needSaved, mode, activeThreadId]);
  /** All of this chat that the phone has, oldest first (only while searching or reading old messages). */
  const allHere = useMemo(() => {
    if (!needSaved) return displayedMessages;
    const byId = new Map<string, ChatMessage>();
    if (olderForSheet.thread === (activeThreadId || 'group')) olderForSheet.list.forEach((m) => byId.set(m.id, m));
    (savedHere || []).forEach((m) => byId.set(m.id, m));
    // The live copy wins.
    displayedMessages.forEach((m) => byId.set(m.id, m));
    return [...byId.values()].sort((a, b) => msgTime(a) - msgTime(b));
  }, [needSaved, olderForSheet, savedHere, displayedMessages, activeThreadId]);
  /** What the feed shows: the live end of the chat, or the older part that was opened. */
  const feedMessages = useMemo(
    () => (past ? allHere.filter((m) => msgTime(m) >= past.from && msgTime(m) <= past.to) : displayedMessages),
    [past, allHere, displayedMessages]
  );
  const pastHasOlder = past !== null && allHere.length > 0 && msgTime(allHere[0]) < past.from;
  const pastAtEnd = past !== null && past.to === Infinity;
  /** True only once the opened message is in place, so the jump itself doesn't move the window. */
  const pastSettledRef = useRef(false);
  const inPastRef = useRef(false);
  inPastRef.current = past !== null;

  /** Opens the chat at an old message, with what was said around it. */
  const openPastAt = (id: string) => {
    const i = allHere.findIndex((m) => m.id === id);
    if (i < 0) return;
    const end = i + PAST_STEP >= allHere.length - 1;
    pastSettledRef.current = false;
    setPast({ from: msgTime(allHere[Math.max(0, i - PAST_STEP)]), to: end ? Infinity : msgTime(allHere[i + PAST_STEP]) });
  };
  const leavePast = () => {
    setPast(null);
    stickToBottomRef.current = true;
    setNewBelow(false);
    requestAnimationFrame(() => scrollFeedToBottom(false));
  };

  // Unread badge: mark the open conversation read on open, on new messages, and on return.
  const activeUnread =
    activeThreadId === 'group'
      ? unreadGroup
      : activeThreadId
        ? unreadByThread[activeThreadId] ?? 0
        : 0;
  const lastMarkedRef = useRef<string | null>(null);
  useEffect(() => {
    if (isGuest || !onMarkRead || !activeThreadId) {
      lastMarkedRef.current = null;
      return;
    }
    const mark = () => {
      if (document.visibilityState !== 'visible') return;
      lastMarkedRef.current = activeThreadId;
      onMarkRead(activeThreadId);
    };
    if (lastMarkedRef.current !== activeThreadId || activeUnread > 0) mark();
    document.addEventListener('visibilitychange', mark);
    return () => document.removeEventListener('visibilitychange', mark);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isGuest, activeThreadId, activeUnread > 0]);

  /** Who has seen each message: its own readers, plus whoever read or wrote anything after it. */
  const { marks: hubMarks, version: hubMarksVersion } = useHubReads(activeThreadId || null);
  const readersById = useMemo(() => {
    const out = new Map<string, Set<string>>();
    const acc = new Set<string>();
    for (let i = feedMessages.length - 1; i >= 0; i -= 1) {
      const m = feedMessages[i];
      // Old messages carry their readers; new ones are covered by the hub's read marks.
      (m.readBy || []).forEach((u) => acc.add(u));
      if (m.createdAt) {
        const at = tsToDate(m.createdAt).getTime();
        hubMarks.forEach((mark, uid) => {
          if (mark.m >= at) acc.add(uid);
        });
      }
      if (m.senderUid && !isSystemMessage(m)) acc.add(m.senderUid);
      out.set(m.id, new Set(acc));
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feedMessages, hubMarks, hubMarksVersion]);
  const readersOf = (m: { id: string; senderUid: string }) => [...(readersById.get(m.id) || [])].filter((u) => u !== m.senderUid);


  // New message → show it above the composer. Watches the LAST message (the list keeps a fixed
  // length, so its length didn't change and new messages stayed hidden under the composer).
  // Mine always; someone else's only if I'm near the bottom — reading old messages, I get «↓ رسالة جديدة».
  const stickToBottomRef = useRef(true);
  const lastMsg = displayedMessages[displayedMessages.length - 1];
  const lastMsgId = lastMsg?.id || '';
  const [newBelow, setNewBelow] = useState(false);
  const openedThreadRef = useRef('');
  const scrollFeedToBottom = useCallback((smooth: boolean) => {
    // Scroll only the message feed, never the page (the page jumping hid the header).
    const feed = messagesEndRef.current?.parentElement;
    if (!feed) return;
    feed.scrollTo({ top: feed.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    // Again once pictures / stickers / reactions have taken their height.
    window.setTimeout(() => feed.scrollTo({ top: feed.scrollHeight, behavior: smooth ? 'smooth' : 'auto' }), 320);
  }, []);
  useEffect(() => {
    const threadKey = `${mode}:${activeThreadId || ''}`;
    if (openedThreadRef.current !== threadKey) {
      // Opening a chat: straight to the bottom.
      openedThreadRef.current = threadKey;
      stickToBottomRef.current = true;
      setNewBelow(false);
      scrollFeedToBottom(false);
      return;
    }
    if (!lastMsgId) return;
    // I wrote something while reading old messages: back to the end of the chat.
    if (lastMsg?.senderUid === currentUid && inPastRef.current) setPast(null);
    if (lastMsg?.senderUid === currentUid || (stickToBottomRef.current && !inPastRef.current)) {
      stickToBottomRef.current = true;
      setNewBelow(false);
      scrollFeedToBottom(true);
    } else {
      setNewBelow(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastMsgId, mode, activeThreadId]);
  // Back at the bottom by hand: the «↓ رسالة جديدة» pill goes.
  useEffect(() => {
    const feed = messagesEndRef.current?.parentElement;
    if (!feed || !newBelow) return;
    const onScroll = () => {
      if (!inPastRef.current && feed.scrollHeight - feed.scrollTop - feed.clientHeight < 80) setNewBelow(false);
    };
    feed.addEventListener('scroll', onScroll, { passive: true });
    return () => feed.removeEventListener('scroll', onScroll);
  }, [newBelow]);

  // Keyboard opening/closing resizes the feed: if we were at the bottom, stay there
  // so the last message is still visible right above the composer.
  useEffect(() => {
    const feed = messagesEndRef.current?.parentElement;
    if (!feed || typeof ResizeObserver === 'undefined') return;
    // While the keyboard slides in, the browser scrolls on its own: those scrolls don't
    // count as "the user left the bottom".
    let resizingUntil = 0;
    const onScroll = () => {
      if (Date.now() < resizingUntil) return;
      // The end of an opened old part isn't the end of the chat.
      stickToBottomRef.current = !inPastRef.current && feed.scrollHeight - feed.scrollTop - feed.clientHeight < 80;
    };
    const toBottom = () => {
      feed.scrollTop = feed.scrollHeight;
      requestAnimationFrame(() => (feed.scrollTop = feed.scrollHeight));
    };
    let lastH = feed.clientHeight;
    const ro = new ResizeObserver(() => {
      const h = feed.clientHeight;
      if (h !== lastH) {
        resizingUntil = Date.now() + 600;
        if (stickToBottomRef.current) toBottom();
      }
      lastH = h;
    });
    // Pictures and stickers that finish loading make the last message taller.
    const onLoad = () => stickToBottomRef.current && toBottom();
    feed.addEventListener('scroll', onScroll, { passive: true });
    feed.addEventListener('load', onLoad, true);
    ro.observe(feed);
    return () => {
      feed.removeEventListener('scroll', onScroll);
      feed.removeEventListener('load', onLoad, true);
      ro.disconnect();
    };
  }, [activeThreadId, threadOpen]);

  // «قرأ الرسالة»: tell the hub how far I've read (the newest message from the others). It is kept
  // there and shown to the others live, so it costs Firestore nothing — before, every reader wrote
  // to the message and every phone read that write again.
  useEffect(() => {
    if (!activeThreadId || displayedMessages.length === 0) return;
    const report = () => {
      if (document.visibilityState !== 'visible') return;
      for (let i = displayedMessages.length - 1; i >= 0; i -= 1) {
        const m = displayedMessages[i];
        if (isSystemMessage(m) || m.senderUid === currentUid || !m.createdAt) continue;
        hubReportRead(activeThreadId, tsToDate(m.createdAt).getTime());
        return;
      }
    };
    report();
    document.addEventListener('visibilitychange', report);
    return () => document.removeEventListener('visibilitychange', report);
  }, [displayedMessages, activeThreadId, currentUid]);

  const updateTyping = (isTyping: boolean) => {
    if (!activeThreadId) return;
    const now = Date.now();
    // Every write here is read by everyone in the chat: at most one every 4 s.
    if (isTyping && now - lastTypingSentRef.current < 4000) return;
    lastTypingSentRef.current = now;
    // Over the live hub only (free). If the hub is down, «يكتب…» just doesn't show:
    // nothing live goes through Firestore (CLAUDE.md, Firebase rule 4).
    hubSend({ t: 'typing', targetId: activeThreadId, isTyping });
  };

  /** Tell the others what I'm doing here now (recording, sending a file…), over the Hub only. */
  const sendActivity = (
    targetId: string | null,
    act: ActivityKind,
    on: boolean,
    extra: { pct?: number; thumb?: string | null } = {}
  ) => {
    if (!targetId) return;
    hubSend({
      t: 'typing',
      targetId,
      isTyping: on,
      act,
      ...(typeof extra.pct === 'number' ? { pct: extra.pct } : {}),
      ...(extra.thumb && targetId === 'group' ? { thumb: extra.thumb } : {}),
    });
  };

  /* ---------- my files on their way (a bubble with a filling ring) ---------- */
  const [outgoing, setOutgoing] = useState<OutgoingUpload[]>([]);
  const recordTargetRef = useRef<string | null>(null);
  /** The voice note's recorder callback is made once; it reaches the newest runUpload through this. */
  const runUploadRef = useRef<typeof runUpload | null>(null);
  const patchOutgoing = (id: string, patch: Partial<OutgoingUpload>) =>
    setOutgoing((list) => list.map((u) => (u.id === id ? { ...u, ...patch } : u)));
  const dropOutgoing = (id: string) => setOutgoing((list) => list.filter((u) => u.id !== id));

  /**
   * Sends one file with a progress bubble for me and «فلان يرسل…» for the others.
   * `work` uploads (reporting 0..1) and writes the message; a failure keeps the bubble with
   * «اضغط تعيد», ✕ stops it.
   */
  const runUpload = (
    meta: { kind: OutgoingUpload['kind']; preview?: string | null; name?: string; durationSec?: number },
    work: (onProgress: (f: number) => void, signal: AbortSignal, setPreview: (p: string | null) => void) => Promise<void>,
    again: () => void
  ) => {
    const id = createSafeId('up');
    const ctrl = new AbortController();
    const targetId = activeThreadId;
    let pct = 0;
    let thumb: string | null = null;
    let lastSent = 0;
    const tell = (force = false) => {
      const now = Date.now();
      if (!force && now - lastSent < 700) return;
      lastSent = now;
      sendActivity(targetId, meta.kind, true, { pct, thumb });
    };
    const setPreview = (p: string | null) => {
      patchOutgoing(id, { preview: p });
      if (p && (meta.kind === 'image' || meta.kind === 'video')) {
        void tinyThumb(p).then((t) => {
          thumb = t;
          tell(true);
        });
      }
    };
    setOutgoing((list) => [...list, { id, ...meta, pct: 0, status: 'up', cancel: () => ctrl.abort() }]);
    if (meta.preview) setPreview(meta.preview);
    tell(true);
    const keepAlive = window.setInterval(() => tell(true), 3000);
    const finish = () => {
      window.clearInterval(keepAlive);
      sendActivity(targetId, meta.kind, false);
    };
    void work(
      (f) => {
        const next = Math.min(99, Math.round(f * 100));
        if (next === pct) return;
        pct = next;
        patchOutgoing(id, { pct });
        tell();
      },
      ctrl.signal,
      setPreview
    )
      .then(() => {
        finish();
        dropOutgoing(id);
      })
      .catch((err) => {
        finish();
        if (ctrl.signal.aborted) {
          dropOutgoing(id);
          return;
        }
        console.warn('[chat-upload] ما انرسل', err);
        patchOutgoing(id, {
          status: 'fail',
          retry: () => {
            dropOutgoing(id);
            again();
          },
        });
      });
  };

  runUploadRef.current = runUpload;

  const [mentionQuery, setMentionQuery] = useState<{ start: number; query: string } | null>(null);
  const trackMention = (val: string, caret: number | null) => {
    setMentionQuery(activeMentionQuery(val, caret ?? val.length));
  };

  const handleTextChange = (val: string, caret: number | null = null) => {
    setDraftText(val);
    trackMention(val, caret);
    if (val.trim().length > 0) {
      updateTyping(true);
      if (typingClearTimerRef.current) window.clearTimeout(typingClearTimerRef.current);
      typingClearTimerRef.current = window.setTimeout(() => updateTyping(false), 6000);
    } else {
      updateTyping(false);
    }
  };

  const getPreviewLabel = (
    msgType: ChatMessageType,
    textVal: string,
    fileNameVal?: string,
    voiceSec?: number
  ) => {
    switch (msgType) {
      case 'image':
        return 'صورة';
      case 'voice':
        return voiceSec && voiceSec > 0 ? `فويس (${formatClockSec(voiceSec).replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)])})` : 'فويس';
      case 'video':
        return 'مقطع';
      case 'file':
        return fileNameVal || 'ملف';
      case 'location':
        return 'موقع';
      case 'sticker':
        return 'ملصق';
      case 'call':
        return textVal.slice(0, 120);
      default:
        return textVal.slice(0, 120);
    }
  };

  const sendPayloadRef = useRef<((p: Parameters<typeof sendMessagePayload>[0]) => Promise<void>) | null>(null);
  const sendMessagePayload = async (payload: {
    type: ChatMessageType;
    text: string;
    mediaId: string;
    voiceDurationSec: number;
    voiceMimeType?: string;
    videoDurationSec?: number;
    videoThumb?: string | null;
    fileName?: string;
    waveform: number[];
    location?: PickedLocation;
    poll?: PollData;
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
            replyTo.fileName,
            replyTo.voiceDurationSec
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
    if (payload.videoThumb && payload.videoThumb.length <= 22000) {
      extraFields.videoThumb = payload.videoThumb;
    }
    if (payload.fileName) {
      extraFields.fileName = payload.fileName.slice(0, 120);
    }
    const mentionUids =
      payload.type === 'text' ? mentionedUids(payload.text, mentionCandidates, currentUid) : [];
    if (mentionUids.length > 0) extraFields.mentions = mentionUids;
    if (payload.poll && mode === 'group') extraFields.poll = payload.poll;
    if (payload.location && isValidLatLng(payload.location.lat, payload.location.lng)) {
      extraFields.lat = payload.location.lat;
      extraFields.lng = payload.location.lng;
      if (payload.location.placeName) extraFields.placeName = payload.location.placeName.slice(0, 120);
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
        const body = pushBodyFor(payload.type, payload.text);
        // The stored mentions decide who gets a "منشنك" push; text matching is the fallback.
        const mentioned =
          mentionUids.length > 0
            ? mentionUids
            : payload.type === 'text'
              ? findMentions(payload.text, approvedMembers, currentUid).map((m) => m.uid)
              : [];
        if (mentioned.length > 0) {
          sendPush({
            type: 'mention',
            title: `${currentName} منشنك`,
            body,
            url: pushUrls.group(),
            targets: mentioned,
            tag: 'chat-group',
          });
        }
        sendPush({
          type: 'message',
          title: `${currentName} · الديوانية`,
          body,
          url: pushUrls.group(),
          exclude: mentioned,
          tag: 'chat-group',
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
        sendPush({
          type: 'message',
          title: currentName,
          body: pushBodyFor(payload.type, payload.text),
          url: pushUrls.dm(currentUid),
          targets: [activePeer.uid],
          tag: `dm-${currentUid}`,
        });
      }
      if (payload.type === 'text' && !isGuest) {
        if (mode === 'group') {
          // A swipe-reply to one of his messages calls him too, with that message as the context.
          const replyToBot = replyTo?.senderUid === BOT_UID;
          if (replyToBot && replyTo) {
            void askBot('group', payload.text, replyTo.text.trim() ? [{ role: 'bot', text: replyTo.text }] : [], { replyToBot: true });
          } else if (groupMessageForBot(payload.text)) void askBot('group', payload.text);
        } else if (activePeer?.uid === BOT_UID) {
          const history: BotTurn[] = privateMessages
            .filter((m) => m.type === 'text' && m.text.trim())
            .slice(-10)
            .map((m) => ({ role: m.senderUid === BOT_UID ? 'bot' : 'user', text: m.text }));
          setBotThinkingAt(Date.now());
          void askBot('dm', payload.text, history).then((ok) => {
            if (!ok) setBotThinkingAt(0);
          });
        }
      }
      setReplyTo(null);
      // Like WhatsApp: the sticker panel stays open for the next one.
      if (payload.type !== 'sticker') setShowEmoji(false);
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
  sendPayloadRef.current = sendMessagePayload;

  const handleSendText = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = draftText.trim();
    if (!clean || sending) return;
    setDraftText('');
    setMentionQuery(null);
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
    const ref = parseStickerKey(sticker);
    if (!ref) return;
    if (!isGuest) pushRecentSticker(currentUid, sticker);
    await sendMessagePayload({
      type: 'sticker',
      text: sticker,
      mediaId: ref.kind === 'cloud' ? ref.mediaRef : '',
      voiceDurationSec: 0,
      waveform: [],
    });
  };

  const [showLocationPicker, setShowLocationPicker] = useState(false);

  /* ---------- «تصويت» (group only) ---------- */
  const [showPollComposer, setShowPollComposer] = useState(false);
  const publishPoll = async (poll: PollData): Promise<boolean> => {
    try {
      await sendMessagePayload({ type: 'poll', text: `📊 ${poll.q}`, mediaId: '', voiceDurationSec: 0, waveform: [], poll });
      setShowPollComposer(false);
      return true;
    } catch {
      return false;
    }
  };
  const votePoll = (msg: ChatMessage, picks: number[]) => {
    updateDoc(doc(db, 'groupMessages', msg.id), {
      [`votes.${currentUid}`]: picks.length ? picks : deleteField(),
    }).catch(() => setErrorNote('ما انحسب صوتك، جرّب مرة ثانية.'));
  };
  const closePoll = (msg: ChatMessage) => {
    updateDoc(doc(db, 'groupMessages', msg.id), { 'poll.closed': true })
      .then(() => announcePollResult(msg.id))
      .catch(() => setErrorNote('ما انقفل التصويت، جرّب مرة ثانية.'));
  };

  const handleSendLocation = async (loc: PickedLocation) => {
    await sendMessagePayload({
      type: 'location',
      text: 'موقع',
      mediaId: '',
      voiceDurationSec: 0,
      waveform: [],
      location: loc,
    });
  };

  const openLocationMessage = (msg: ChatMessage) => {
    if (!isValidLatLng(msg.lat, msg.lng)) return;
    if (onOpenLocation && !isGuest) {
      onOpenLocation({
        lat: msg.lat,
        lng: msg.lng!,
        placeName: msg.placeName,
        senderUid: msg.senderUid,
        senderName: nameOf(msg.senderUid, msg.senderName),
        senderAvatarKey: msg.senderAvatarKey,
        peer: mode === 'private' ? activePeer : null,
      });
    } else {
      window.open(nativeMapsUrl(msg.lat, msg.lng!, msg.placeName), '_blank', 'noopener');
    }
  };

  const sendImageFile = (file: File) => {
    setErrorNote('');
    runUpload(
      { kind: 'image' },
      async (onProgress, signal, setPreview) => {
        // Always WebP/JPEG, ≤1600 px, q 0.82 (HEIC and big PNGs never go out as-is).
        const { dataUrl, mimeType } = await prepareChatImage(file);
        setPreview(dataUrl);
        const mediaId = await uploadMediaAsset({ ownerUid: currentUid, kind: 'chat_image', mimeType, dataUrl, onProgress, signal });
        if (signal.aborted) throw new DOMException('cancelled', 'AbortError');
        await sendMessagePayload({ type: 'image', text: '', mediaId, voiceDurationSec: 0, waveform: [] });
      },
      () => sendImageFile(file)
    );
  };

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) sendImageFile(file);
  };

  const sendVideoFile = (file: File) => {
    setErrorNote('');
    // Clips go to R2 as files (up to 25 MB); Firestore only gets the small message.
    if (file.size > CLIP_MAX_BYTES) {
      setErrorNote('المقطع أكبر من ٢٥ ميقا، اختر مقطع أقصر.');
      return;
    }
    runUpload(
      { kind: 'video' },
      async (onProgress, signal, setPreview) => {
        const durationSec = await new Promise<number>((resolve) => {
          const url = URL.createObjectURL(file);
          const videoEl = document.createElement('video');
          videoEl.preload = 'metadata';
          const done = (sec: number) => {
            URL.revokeObjectURL(url);
            resolve(sec);
          };
          videoEl.onloadedmetadata = () => done(Math.max(1, Math.round(Number.isFinite(videoEl.duration) ? videoEl.duration : 5)));
          videoEl.onerror = () => done(5);
          window.setTimeout(() => done(5), 6000);
          videoEl.src = url;
        });
        const framePromise = captureVideoFrame(file).catch(() => null);
        void framePromise.then((f) => f && setPreview(f));
        const [mediaId, videoThumb] = await Promise.all([
          uploadChunkedBlobAsset({ ownerUid: currentUid, kind: 'chat_video', mimeType: file.type || 'video/mp4', blob: file, onProgress, signal }),
          framePromise,
        ]);
        if (signal.aborted) throw new DOMException('cancelled', 'AbortError');
        await sendMessagePayload({ type: 'video', text: '', mediaId, voiceDurationSec: 0, videoDurationSec: durationSec, videoThumb, waveform: [] });
      },
      () => sendVideoFile(file)
    );
  };

  const handleVideoPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) sendVideoFile(file);
  };

  const sendOtherFile = (file: File) => {
    setErrorNote('');
    if (file.size > 25 * 1024 * 1024) {
      setErrorNote('الملف أكبر من ٢٥ ميقا.');
      return;
    }
    runUpload(
      { kind: 'file', name: file.name.slice(0, 120) },
      async (onProgress, signal) => {
        const mediaId = await uploadChunkedBlobAsset({
          ownerUid: currentUid,
          kind: 'chat_file',
          mimeType: file.type || 'application/octet-stream',
          blob: file,
          onProgress,
          signal,
        });
        if (signal.aborted) throw new DOMException('cancelled', 'AbortError');
        await sendMessagePayload({
          type: 'file',
          text: file.name.slice(0, 120),
          mediaId,
          voiceDurationSec: 0,
          fileName: file.name.slice(0, 120),
          waveform: [],
        });
      },
      () => sendOtherFile(file)
    );
  };

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    // A photo or a clip picked from «ملف» goes as a photo / clip (Android galleries often go through here).
    const name = file.name.toLowerCase();
    if ((file.type.startsWith('image/') && !/svg|gif/.test(file.type)) || /\.(jpe?g|png|heic|heif|webp|bmp)$/.test(name)) return sendImageFile(file);
    // A clip too big for the clip path still goes as a file (as before).
    if ((isVideoName(name) || file.type.startsWith('video/')) && file.size <= CLIP_MAX_BYTES) return sendVideoFile(file);
    sendOtherFile(file);
  };

  /** Uploads and sends a voice note. Goes through refs: the recorder's callback is made once. */
  const sendVoiceNote = (blob: Blob, mimeType: string, durationSec: number) => {
    runUploadRef.current?.(
      { kind: 'voice', durationSec },
      async (onProgress, signal) => {
        const mediaId = await uploadChunkedVoiceAsset({ ownerUid: currentUid, mimeType, blob, onProgress, signal });
        if (signal.aborted) throw new DOMException('cancelled', 'AbortError');
        // The newest sender: it knows the reply and the chat as they are when Send is pressed.
        await sendPayloadRef.current?.({
          type: 'voice',
          text: '',
          mediaId,
          voiceDurationSec: durationSec,
          voiceMimeType: mimeType,
          waveform: [],
        });
      },
      () => sendVoiceNote(blob, mimeType, durationSec)
    );
  };

  /** A recording the phone cut, waiting in this chat for «أرسل اللي انسجل» or «احذفه». */
  const cutHere = cutVoice && cutVoice.uid === currentUid && cutVoice.threadId === activeThreadId ? cutVoice : null;

  // The app went to the background (screen off, another app) while recording: stop here and ask on return.
  useEffect(() => {
    if (!recording) return;
    const onHide = () => {
      if (document.visibilityState !== 'hidden') return;
      const r = mediaRecorderRef.current;
      if (r && r.state === 'recording') {
        stopReasonRef.current = 'cut';
        r.stop();
      }
    };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, [recording]);

  // Voice note (48kHz, Opus 64kbps / AAC 96kbps, chunked lossless storage up to 3 mins).
  // Press starts at once; lifting the finger keeps recording; the bar then has Delete and Send.
  const startVoiceRecording = async () => {
    if (recording || sending || startingRef.current || cutHere) return;
    startingRef.current = true;
    stopAskRef.current = null;
    setErrorNote('');
    stopReasonRef.current = null;
    // The bar shows at once; the mic itself takes a moment to open.
    setRecordSeconds(0);
    setRecording(true);
    try {
      navigator.vibrate?.(12);
    } catch {
      // no vibration on this phone
    }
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
      recordedMsRef.current = 0;
      let lastChunkAt = Date.now();

      recorder.ondataavailable = (ev) => {
        if (ev.data.size === 0) return;
        recordChunksRef.current.push(ev.data);
        // A long gap means the phone was asleep, not that it recorded all that time.
        const now = Date.now();
        recordedMsRef.current += Math.min(2000, now - lastChunkAt);
        lastChunkAt = now;
      };

      const letScreenSleep = keepScreenOn();
      holdUpdate(5 * 60_000);

      recorder.onstop = () => {
        letScreenSleep();
        holdUpdate(0);
        const reason = stopReasonRef.current ?? 'cut';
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
        sendActivity(recordTargetRef.current, 'rec', false);

        if (reason === 'cancel') return;
        if (recordChunksRef.current.length === 0) {
          setErrorNote(reason === 'cut' ? 'انقطع التسجيل قبل ما ينسجل شي، سجّل مرة ثانية.' : 'الفويس قصير مرة، سجّل مرة ثانية.');
          return;
        }

        const mimeType = recorder.mimeType || chosenMime || 'audio/webm';
        const blob = new Blob(recordChunksRef.current, { type: mimeType });
        if (reason === 'send') {
          sendVoiceNote(blob, mimeType, durationSec);
          return;
        }
        // Cut by the phone: never sent by itself. He chooses, and sees how much was recorded.
        const asSeconds = (s: number) => Math.min(VALIDATION_LIMITS.VOICE_MAX_SECONDS, Math.max(1, Math.round(s)));
        const cut: CutVoice = {
          uid: currentUid,
          threadId: recordTargetRef.current || '',
          blob,
          mimeType,
          durationSec: asSeconds(recordedMsRef.current / 1000),
        };
        setCutVoice(cut);
        void soundSeconds(blob).then((real) => {
          if (real > 0 && keptCutVoice() === cut) setCutVoice({ ...cut, durationSec: asSeconds(real) });
        });
      };

      recorder.start(250);
      mediaRecorderRef.current = recorder;
      startingRef.current = false;
      // «فلان يسجّل…» for the others while I record (kept alive every 4 s below).
      recordTargetRef.current = activeThreadId;
      sendActivity(recordTargetRef.current, 'rec', true);
      let lastTick = Date.now();
      recordTimerRef.current = window.setInterval(() => {
        // The phone froze the app without telling it first: same as the screen going off.
        const frozen = Date.now() - lastTick > 4000;
        lastTick = Date.now();
        if (frozen && mediaRecorderRef.current?.state === 'recording') {
          stopReasonRef.current = 'cut';
          mediaRecorderRef.current.stop();
          return;
        }
        const secs = Math.floor((Date.now() - recordStartRef.current) / 1000);
        setRecordSeconds(secs);
        if (secs > 0 && secs % 4 === 0) sendActivity(recordTargetRef.current, 'rec', true);
        if (
          secs >= VALIDATION_LIMITS.VOICE_MAX_SECONDS &&
          mediaRecorderRef.current?.state === 'recording'
        ) {
          stopReasonRef.current = 'send';
          mediaRecorderRef.current.stop();
        }
      }, 300);
      // Delete or Send was pressed while the mic was still opening.
      if (stopAskRef.current) {
        stopReasonRef.current = stopAskRef.current;
        stopAskRef.current = null;
        recorder.stop();
      } else if (document.visibilityState === 'hidden') {
        // The screen went off while the mic was opening: nothing to keep.
        stopReasonRef.current = 'cancel';
        recorder.stop();
      }
    } catch {
      startingRef.current = false;
      stopAskRef.current = null;
      setErrorNote('عطنا إذن المايك عشان تسجّل فويس.');
      setRecording(false);
    }
  };

  const stopVoiceRecording = (cancel = false) => {
    const r = mediaRecorderRef.current;
    if (r && r.state === 'recording') {
      stopReasonRef.current = cancel ? 'cancel' : 'send';
      r.stop();
    }
    else if (startingRef.current) stopAskRef.current = cancel ? 'cancel' : 'send';
  };

  // Leaving the chat (or going back to the list) with a recording open: drop it, so the mic never stays on.
  useEffect(
    () => () => {
      const r = mediaRecorderRef.current;
      if (r && r.state === 'recording') {
        stopReasonRef.current = 'cancel';
        r.stop();
      }
      else if (startingRef.current) stopAskRef.current = 'cancel';
    },
    [activeThreadId, view]
  );

  const botThreadId = [currentUid, BOT_UID].sort().join('_');
  useEffect(() => {
    if (!botThinkingAt) return;
    const last = privateMessages[privateMessages.length - 1];
    if (last?.senderUid === BOT_UID && (last.createdAt?.toMillis?.() ?? Date.now()) >= botThinkingAt - 5000) {
      setBotThinkingAt(0);
      return;
    }
    const t = window.setTimeout(() => setBotThinkingAt(0), Math.max(0, botThinkingAt + 30000 - Date.now()));
    return () => window.clearTimeout(t);
  }, [botThinkingAt, privateMessages]);
  const botTyping = botThinkingAt > 0 && activeThreadId === botThreadId;
  const activeTypers = [
    ...(botTyping
      ? [{ uid: BOT_UID, name: BOT_MEMBER.displayName, targetId: botThreadId, isTyping: true, updatedAt: null } as TypingIndicator]
      : []),
    ...hubTyping
      .filter((t) => t.targetId === activeThreadId)
      .map((t) => ({ uid: t.uid, name: t.name, targetId: t.targetId, isTyping: true, updatedAt: null }) as TypingIndicator),
  ];
  /** The same people as activeTypers, with what each is doing (typing, recording, sending…). */
  const activities: Activity[] = activeTypers.map((t) => {
    const h = hubTyping.find((x) => x.uid === t.uid && x.targetId === activeThreadId);
    return { uid: t.uid, name: t.name, act: h?.act || 'type', pct: h?.pct, thumb: h?.thumb };
  });
  // «يكتب…» shows under the last message: bring it up above the composer when I'm at the bottom
  // (group and private; from the live hub, nothing read or written).
  const typersKey = activeTypers.map((t) => t.uid).sort().join(',') + `|${outgoing.length}`;
  useEffect(() => {
    if (typersKey && stickToBottomRef.current) {
      // After the bubble has rendered.
      requestAnimationFrame(() => scrollFeedToBottom(true));
    }
  }, [typersKey, scrollFeedToBottom]);
  // Each member's colour in the diwaniya chat (worked out from the member list, nothing stored).
  const colorByUid = useMemo(() => memberColors(members), [members]);
  const approvedPeers = members.filter(
    (m) => m.approvalStatus === 'approved' && m.uid !== currentUid
  );

  /* ---------- Presentation-only state & helpers ---------- */

  const memberByUid = useMemo(() => {
    const map = new Map<string, Member>();
    members.forEach((m) => map.set(m.uid, m));
    return map;
  }, [members]);
  // Names come from the live member docs by uid; a message's saved senderName is only
  // the fallback for someone who is no longer a member.
  const names = useMemberNames();
  const nameOf = (uid: string | null | undefined, saved?: string | null) => names.getFirstName(uid, saved);
  const messageById = useMemo(() => {
    const map = new Map<string, ChatMessage>();
    feedMessages.forEach((m) => map.set(m.id, m));
    return map;
  }, [feedMessages]);
  // Old names saved on messages let an "@old name" still point at the renamed member.
  useEffect(() => {
    rememberSavedNames(
      feedMessages.filter((m) => !isSystemMessage(m)).map((m) => ({ uid: m.senderUid, name: m.senderName }))
    );
  }, [feedMessages]);
  /** Who the reply quotes: the quoted message's sender, else whoever had the saved name. */
  const replyNameOf = (msg: ChatMessage) => {
    const uid = messageById.get(msg.replyToId)?.senderUid || names.uidByName(msg.replyToName);
    return uid === currentUid ? 'أنت' : nameOf(uid, msg.replyToName);
  };

  const approvedMembers = members.filter((m) => m.approvalStatus === 'approved');
  const onlineMembers = approvedMembers
    .filter((m) => m.presence === 'online')
    .sort((a, b) => Number(a.uid === currentUid) - Number(b.uid === currentUid));
  const headerFaces = onlineMembers.slice(0, 3);

  /* ---------- Device-local lists (delete for me, favourites, my stickers) ---------- */

  const [hiddenIds, setHiddenIds] = useLocalList<string[]>(currentUid, 'hiddenMessages', []);
  const [starred, setStarred] = useLocalList<Record<string, StarredEntry>>(
    currentUid,
    'starredMessages',
    {}
  );
  const [myStickers, setMyStickers] = useLocalList<string[]>(currentUid, 'myStickers', []);
  const hiddenSet = useMemo(() => new Set(hiddenIds), [hiddenIds]);
  const visibleMessages = useMemo(
    () => feedMessages.filter((m) => !hiddenSet.has(m.id)),
    [feedMessages, hiddenSet]
  );

  /**
   * «شافها» like Messenger: each member's small face sits under the last message he has seen
   * and moves down as he reads on. Nobody under his own message (he obviously saw it), never me
   * or the bot. From the same read marks as above (the Hub), so no Firebase.
   */
  const seenHereById = useMemo(() => {
    const out = new Map<string, string[]>();
    const placed = new Set<string>();
    // Reading an old part: their last seen message is further down.
    if (past && !pastAtEnd) return out;
    const shown = visibleMessages;
    for (let i = shown.length - 1; i >= 0; i -= 1) {
      const m = shown[i];
      const rs = readersById.get(m.id);
      if (!rs) continue;
      rs.forEach((uid) => {
        if (placed.has(uid) || uid === currentUid || uid === BOT_UID) return;
        placed.add(uid);
        if (m.senderUid === uid) return;
        const list = out.get(m.id) || [];
        list.push(uid);
        out.set(m.id, list);
      });
    }
    return out;
  }, [visibleMessages, readersById, currentUid, past, pastAtEnd]);

  /* ---------- Toast ---------- */

  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const showToast = useCallback((text: string) => {
    setToast(text);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 1800);
  }, []);

  /* ---------- Pinned message ---------- */

  const activeThreadExists =
    activeThreadId === 'group' || privateThreads.some((t) => t.id === activeThreadId);
  const [pin, setPin] = useState<ChatPin | null>(null);
  useEffect(() => {
    setPin(null);
    if (!activeThreadId || !activeThreadExists) return;
    if (activeThreadId !== 'group' && isGuest) return;
    const unsub = onSnapshot(
      doc(db, 'chatPins', activeThreadId),
      (snap) => setPin(snap.exists() ? (snap.data() as ChatPin) : null),
      () => setPin(null)
    );
    return unsub;
  }, [activeThreadId, activeThreadExists, isGuest]);

  const msgPath = (msg: ChatMessage) =>
    mode === 'group'
      ? `groupMessages/${msg.id}`
      : `privateThreads/${activeThreadId}/messages/${msg.id}`;

  /* ---------- Jump to a message (pin, favourites) ---------- */

  const [flashId, setFlashId] = useState<string | null>(null);
  const [pendingScrollId, setPendingScrollId] = useState<string | null>(null);
  const scrollToMessage = useCallback(
    (id: string) => {
      const el = document.getElementById(`msg-${id}`);
      if (!el) {
        showToast('الرسالة قديمة وما هي ظاهرة هنا');
        return;
      }
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      setFlashId(id);
      window.setTimeout(() => setFlashId((cur) => (cur === id ? null : cur)), 1600);
    },
    [showToast]
  );
  useEffect(() => {
    if (!pendingScrollId) return;
    if (!visibleMessages.some((m) => m.id === pendingScrollId)) return;
    const id = pendingScrollId;
    setPendingScrollId(null);
    if (inPastRef.current) document.getElementById(`msg-${id}`)?.scrollIntoView({ block: 'center' });
    window.setTimeout(() => {
      scrollToMessage(id);
      window.setTimeout(() => (pastSettledRef.current = true), 700);
    }, 350);
  }, [pendingScrollId, visibleMessages, scrollToMessage]);

  // Reading an old part: reaching its end brings the next messages, up to the live end of the chat.
  useEffect(() => {
    const feed = messagesEndRef.current?.parentElement;
    if (!feed || !past) return;
    const onScroll = () => {
      if (!pastSettledRef.current) return;
      const left = feed.scrollHeight - feed.scrollTop - feed.clientHeight;
      if (past.to !== Infinity) {
        if (left > 600) return;
        const i = allHere.findIndex((m) => msgTime(m) > past.to);
        const next = i < 0 ? -1 : i + PAST_STEP;
        setPast({ from: past.from, to: next < 0 || next >= allHere.length - 1 ? Infinity : msgTime(allHere[next]) });
      } else if (left < 4) {
        // All the way down: an ordinary chat again.
        stickToBottomRef.current = true;
        setNewBelow(false);
        setPast(null);
      }
    };
    feed.addEventListener('scroll', onScroll, { passive: true });
    return () => feed.removeEventListener('scroll', onScroll);
  }, [past, allHere]);
  /** «رسايل أقدم»: adds them above and keeps what he's looking at in its place. */
  const keepPlaceRef = useRef<number | null>(null);
  const showOlderPast = () => {
    const feed = messagesEndRef.current?.parentElement;
    if (!feed || !past) return;
    const i = allHere.findIndex((m) => msgTime(m) >= past.from);
    if (i <= 0) return;
    keepPlaceRef.current = feed.scrollHeight - feed.scrollTop;
    setPast({ ...past, from: msgTime(allHere[Math.max(0, i - PAST_STEP)]) });
  };
  useLayoutEffect(() => {
    const feed = messagesEndRef.current?.parentElement;
    if (!feed || keepPlaceRef.current === null) return;
    feed.scrollTop = feed.scrollHeight - keepPlaceRef.current;
    keepPlaceRef.current = null;
  }, [past]);

  /* ---------- Long-press menu ---------- */

  const [actionTarget, setActionTarget] = useState<{
    msg: ChatMessage;
    isOwn: boolean;
    el: HTMLElement;
  } | null>(null);
  const pressTimerRef = useRef<number | null>(null);
  const pressOriginRef = useRef<{ x: number; y: number } | null>(null);
  const suppressClickRef = useRef(false);

  const openActions = (el: HTMLElement, msg: ChatMessage, isOwn: boolean) => {
    setActionTarget({ msg, isOwn, el });
    lightHaptic();
  };
  const closeActions = useCallback(() => setActionTarget(null), []);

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
      suppressClickRef.current = false;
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

  /* ---------- Swipe a message to reply (the long-press menu stays as it is) ---------- */

  const swipeRef = useRef<{
    x0: number;
    y0: number;
    dx: number;
    mode: 'idle' | 'swiping';
    armed: boolean;
    el: HTMLElement;
    id: number;
  } | null>(null);

  const SWIPE_ARM_PX = 60;

  const startReplyTo = (msg: ChatMessage) => {
    setReplyTo(msg);
    composerInputRef.current?.focus();
  };

  const swipeReplyHandlers = (msg: ChatMessage, canReply: boolean) => ({
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if (!canReply || editingMsg || recording || sending) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      // The voice seek bar, links, videos and buttons keep their own gestures.
      if ((e.target as HTMLElement).closest('input, video, audio, a, [data-noswipe]')) return;
      swipeRef.current = { x0: e.clientX, y0: e.clientY, dx: 0, mode: 'idle', armed: false, el: e.currentTarget, id: e.pointerId };
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      const s = swipeRef.current;
      if (!s || s.id !== e.pointerId) return;
      const dx = e.clientX - s.x0;
      const dy = e.clientY - s.y0;
      if (s.mode === 'idle') {
        // Scrolling up/down wins; a clear sideways move to the right starts the swipe.
        if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
          swipeRef.current = null;
          return;
        }
        if (!(dx > 12 && dx > Math.abs(dy) * 1.5)) return;
        s.mode = 'swiping';
        try {
          s.el.setPointerCapture(e.pointerId);
        } catch {
          // fine: the move events still arrive while the finger is on the row
        }
        s.el.style.transition = 'none';
        cancelPress();
        suppressClickRef.current = true;
      }
      s.dx = dx;
      const t = Math.min(Math.max(dx, 0), 160);
      const shown = t <= SWIPE_ARM_PX ? t : SWIPE_ARM_PX + (t - SWIPE_ARM_PX) * 0.25;
      s.el.style.translate = `${shown}px 0`;
      s.el.style.setProperty('--swipe', String(Math.min(1, shown / 44)));
      if (!s.armed && dx >= SWIPE_ARM_PX) {
        s.armed = true;
        try {
          navigator.vibrate?.(8);
        } catch {
          // no vibration on this phone
        }
      } else if (s.armed && dx < SWIPE_ARM_PX) {
        s.armed = false;
      }
    },
    onPointerUp: (e: React.PointerEvent<HTMLElement>) => {
      const s = swipeRef.current;
      if (!s || s.id !== e.pointerId) return;
      swipeRef.current = null;
      if (s.mode !== 'swiping') return;
      s.el.style.transition = 'translate 180ms ease';
      s.el.style.translate = '0 0';
      s.el.style.setProperty('--swipe', '0');
      if (s.dx >= SWIPE_ARM_PX) startReplyTo(msg);
    },
    onPointerCancel: (e: React.PointerEvent<HTMLElement>) => {
      const s = swipeRef.current;
      if (!s || s.id !== e.pointerId) return;
      swipeRef.current = null;
      if (s.mode !== 'swiping') return;
      s.el.style.transition = 'translate 180ms ease';
      s.el.style.translate = '0 0';
      s.el.style.setProperty('--swipe', '0');
    },
  });

  /** The mic beside a friend's voice note: one tap records the reply to it. */
  const replyWithVoice = (msg: ChatMessage) => {
    if (recording || sending || editingMsg || cutHere) return;
    setReplyTo(msg);
    void startVoiceRecording();
  };

  const toggleReaction = (msg: ChatMessage, emoji: string) => {
    if (!activeThreadId) return;
    const mine = msg.reactions?.[currentUid];
    updateDoc(doc(db, msgPath(msg)), {
      [`reactions.${currentUid}`]: mine === emoji ? deleteField() : emoji,
    }).catch(() => setErrorNote('ما قدرنا نحط التفاعل، جرّب مرة ثانية.'));
  };

  /** A message, then the faces of whoever stopped reading at it (tap = who read it). */
  const withSeen = (msg: ChatMessage, node: React.ReactNode) => {
    const uids = seenHereById.get(msg.id);
    if (!uids?.length) return <React.Fragment key={msg.id}>{node}</React.Fragment>;
    const hasReactions = Object.keys(msg.reactions || {}).length > 0;
    const shown = uids.slice(0, 5);
    return (
      <React.Fragment key={msg.id}>
        {node}
        <div dir="ltr" className={`flex justify-end px-1 ${hasReactions ? 'mt-4' : 'mt-0.5'}`}>
          <button
            type="button"
            onClick={() => setInfoMsg(msg)}
            aria-label="مين شافها"
            className="chat-fade-in flex items-center gap-[3px] rounded-full py-0.5 active:opacity-70"
          >
            {uids.length > shown.length && (
              <span className="text-[10px] font-bold tabular-nums text-[#B9A68A]">+{toArabicDigits(uids.length - shown.length)}</span>
            )}
            {shown.map((uid) => {
              const m = memberByUid.get(uid);
              return (
                <span key={uid} className="seen-face rounded-full">
                  <FaceCircle uid={uid} avatarKey={m?.avatarKey || 'svg:5'} name={m?.displayName || ''} size={16} borderClass="border-0" />
                </span>
              );
            })}
          </button>
        </div>
      </React.Fragment>
    );
  };

  /* ---------- Message actions ---------- */

  const [forwardMsg, setForwardMsg] = useState<ChatMessage | null>(null);
  const [infoMsg, setInfoMsg] = useState<ChatMessage | null>(null);
  /** «مين تفاعل»: who reacted to a message, and with what. */
  const [reactMsg, setReactMsg] = useState<ChatMessage | null>(null);
  const [confirmDeleteMsg, setConfirmDeleteMsg] = useState<ChatMessage | null>(null);
  const [editingMsg, setEditingMsg] = useState<ChatMessage | null>(null);
  const [showStarred, setShowStarred] = useState(false);
  const [showMediaSheet, setShowMediaSheet] = useState(false);
  // Sending a file or a voice note from an old part of the chat: its bubble is at the end.
  useEffect(() => {
    if (outgoing.length > 0 && inPastRef.current) leavePast();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outgoing.length]);

  const loadOlderForSheet = async (size = 60): Promise<number> => {
    const thread = activeThreadId || 'group';
    const path = mode === 'group' ? 'groupMessages' : `privateThreads/${activeThreadId}/messages`;
    const have = olderForSheet.thread === thread ? olderForSheet.list : [];
    const oldest = have[0] ?? displayedMessages[0];
    if (!oldest?.createdAt) return 0;
    const snap = await getDocs(
      query(collection(db, path), orderBy('createdAt', 'desc'), startAfter(oldest.createdAt), limit(size))
    );
    const page = snap.docs
      .map((d) =>
        mode === 'group' ? toGroupMessage(d.id, d.data()) : ({ id: d.id, ...(d.data() as Omit<ChatMessage, 'id'>) } as ChatMessage)
      )
      .reverse();
    setOlderForSheet({ thread, list: [...page, ...have] });
    return page.length;
  };

  const openFileMessage = async (msg: ChatMessage) => {
    if (!msg.mediaId) {
      showToast('هالملف ما انحفظ');
      return;
    }
    try {
      const url = await fetchChunkedBlobUrl(msg.mediaId);
      if (!url) throw new Error('missing');
      const a = document.createElement('a');
      a.href = url;
      a.download = msg.fileName || msg.text || 'ملف';
      a.target = '_blank';
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch {
      showToast('ما قدرنا نفتح الملف');
    }
  };
  const composerInputRef = useRef<HTMLTextAreaElement | null>(null);
  // The text box grows with the text, up to ~5 lines, then scrolls inside.
  useLayoutEffect(() => {
    const el = composerInputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
    el.style.overflowY = el.scrollHeight > 132 ? 'auto' : 'hidden';
  }, [draftText]);

  const msgAgeMs = (msg: ChatMessage) => Date.now() - tsToDate(msg.createdAt).getTime();
  const EDIT_WINDOW_MS = 15 * 60 * 1000;
  const DELETE_WINDOW_MS = 60 * 60 * 1000;

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    showToast('انسخت');
  };

  const pinMessage = async (msg: ChatMessage) => {
    if (!activeThreadId) return;
    try {
      await setDoc(doc(db, 'chatPins', activeThreadId), {
        messageId: msg.id,
        messageSenderUid: msg.senderUid,
        senderName: msg.senderName.slice(0, 60),
        preview: getPreviewLabel(msg.type, msg.text, msg.fileName).slice(0, 160),
        pinnedByUid: currentUid,
        pinnedAt: serverTimestamp(),
      });
      showToast('انثبتت فوق');
    } catch {
      showToast('ما قدرنا نثبّتها');
    }
  };

  const unpinMessage = async () => {
    if (!activeThreadId) return;
    try {
      await deleteDoc(doc(db, 'chatPins', activeThreadId));
      showToast('انفكّ التثبيت');
    } catch {
      showToast('ما قدرنا نفك التثبيت');
    }
  };

  const toggleStar = (msg: ChatMessage) => {
    const wasStarred = !!starred[msg.id];
    setStarred((prev) => {
      const next = { ...prev };
      if (next[msg.id]) delete next[msg.id];
      else
        next[msg.id] = {
          threadId: activeThreadId || 'group',
          peerUid: mode === 'private' ? activePeer?.uid : undefined,
          senderUid: msg.senderUid,
          senderName: msg.senderName,
          preview: getPreviewLabel(msg.type, msg.text, msg.fileName).slice(0, 140),
          createdAtMs: tsToDate(msg.createdAt).getTime(),
        };
      return next;
    });
    showToast(wasStarred ? 'انشالت من المفضلة' : 'انحفظت بالمفضلة');
  };

  const startEdit = (msg: ChatMessage) => {
    setReplyTo(null);
    setShowEmoji(false);
    setShowAttachMenu(false);
    setEditingMsg(msg);
    setDraftText(msg.text);
    window.setTimeout(() => composerInputRef.current?.focus(), 60);
  };
  const cancelEdit = () => {
    setEditingMsg(null);
    setDraftText('');
  };
  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    const msg = editingMsg;
    const clean = draftText.trim();
    if (!msg || !clean) return;
    if (clean === msg.text) {
      cancelEdit();
      return;
    }
    if (msgAgeMs(msg) > EDIT_WINDOW_MS) {
      showToast('فات وقت التعديل (١٥ دقيقة)');
      cancelEdit();
      return;
    }
    try {
      const editedMentions = mentionedUids(clean, mentionCandidates, currentUid);
      await updateDoc(doc(db, msgPath(msg)), {
        text: clean.slice(0, VALIDATION_LIMITS.MESSAGE_MAX),
        editedAt: serverTimestamp(),
        ...(editedMentions.length > 0 ? { mentions: editedMentions } : msg.mentions ? { mentions: deleteField() } : {}),
      });
      showToast('انعدلت');
    } catch {
      setErrorNote('ما قدرنا نعدّل الرسالة، جرّب مرة ثانية.');
    }
    cancelEdit();
  };

  const deleteForMe = (msg: ChatMessage) => {
    setHiddenIds((prev) => (prev.includes(msg.id) ? prev : [...prev, msg.id].slice(-800)));
    showToast('انحذفت عندك');
  };

  const deleteForEveryone = async (msg: ChatMessage) => {
    try {
      await updateDoc(doc(db, msgPath(msg)), {
        deleted: true,
        text: '',
        mediaId: '',
        waveform: [],
        replyToId: '',
        replyToName: '',
        replyToPreview: '',
        ...(msg.fileName ? { fileName: '' } : {}),
        ...(msg.type === 'location' ? { lat: deleteField(), lng: deleteField(), placeName: deleteField() } : {}),
      });
      if (pin?.messageId === msg.id) unpinMessage();
      showToast('انحذفت عند الكل');
    } catch {
      setErrorNote('ما قدرنا نحذفها عند الكل، يمكن فات الوقت.');
    }
  };

  const saveMessageMedia = async (msg: ChatMessage) => {
    try {
      const src = await fetchMediaDataUrl(msg.mediaId);
      if (!src) throw new Error('missing');
      const r = await saveMediaToDevice(src, `alemara-${msg.id}`);
      if (r === 'downloaded') showToast(msg.type === 'image' ? 'انحفظت الصورة' : 'انحفظ المقطع');
    } catch {
      showToast('ما قدرنا نحفظه');
    }
  };

  const addToMyStickers = (value: string) => {
    setMyStickers((prev) => [value, ...prev.filter((v) => v !== value)].slice(0, 40));
    showToast('انضاف لملصقاتك');
  };

  /** «سوّ ملصق»: the maker (loaded on demand), from scratch, from a chat photo/clip, or to re-edit. */
  const [maker, setMaker] = useState<{ file?: Blob | null; edit?: StickerDoc | null } | null>(null);
  const [showStickerManager, setShowStickerManager] = useState(false);
  const makeStickerFrom = async (msg: ChatMessage) => {
    if (isGuest) {
      addToMyStickers(`${msg.type === 'video' ? 'video' : 'media'}:${msg.mediaId}`);
      return;
    }
    try {
      const url = msg.type === 'video' ? await fetchChunkedBlobUrl(msg.mediaId) : await fetchMediaDataUrl(msg.mediaId);
      const blob = url ? await fetch(url).then((r) => r.blob()) : null;
      if (!blob) throw new Error('no media');
      setMaker({ file: msg.type === 'video' && !blob.type.startsWith('video/') ? new Blob([blob], { type: 'video/mp4' }) : blob });
    } catch {
      setErrorNote('ما قدرنا نفتح الصورة، جرّب مرة ثانية.');
    }
  };

  const forwardTo = async (msg: ChatMessage, target: 'group' | Member) => {
    setForwardMsg(null);
    const base: Record<string, unknown> = {
      senderUid: currentUid,
      senderName: currentName.slice(0, VALIDATION_LIMITS.NAME_MAX),
      type: msg.type,
      text: msg.text.slice(0, VALIDATION_LIMITS.MESSAGE_MAX),
      mediaId: msg.mediaId,
      voiceDurationSec: msg.voiceDurationSec || 0,
      waveform: (msg.waveform || []).slice(0, 40),
      replyToId: '',
      replyToName: '',
      replyToPreview: '',
      readBy: [currentUid],
      forwarded: true,
      createdAt: serverTimestamp(),
    };
    if (msg.voiceMimeType) base.voiceMimeType = msg.voiceMimeType;
    if (typeof msg.videoDurationSec === 'number') base.videoDurationSec = msg.videoDurationSec;
    if (msg.videoThumb) base.videoThumb = msg.videoThumb;
    if (msg.fileName) base.fileName = msg.fileName;
    if (isValidLatLng(msg.lat, msg.lng)) {
      base.lat = msg.lat;
      base.lng = msg.lng;
      if (msg.placeName) base.placeName = msg.placeName.slice(0, 120);
    }
    try {
      if (target === 'group') {
        await setDoc(doc(db, 'groupMessages', createSafeId('gm')), {
          ...base,
          senderAvatarKey: currentAvatarKey.slice(0, 128),
          isGuest,
        });
      } else {
        const tid = [currentUid, target.uid].sort().join('_');
        await setDoc(doc(db, 'privateThreads', tid), {
          participants: [currentUid, target.uid].sort(),
          lastMessageText: getPreviewLabel(msg.type, msg.text, msg.fileName).slice(0, 150),
          lastSenderUid: currentUid,
          lastMessageAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await setDoc(doc(db, `privateThreads/${tid}/messages`, createSafeId('pm')), base);
      }
      showToast(target === 'group' ? 'انحوّلت للسوالف' : `انحوّلت لـ ${target.displayName}`);
    } catch {
      showToast('ما قدرنا نحوّلها');
    }
  };

  const buildActions = (msg: ChatMessage, isOwn: boolean): MessageAction[] => {
    const icon = (I: React.ElementType, danger = false) => (
      <I weight="duotone" color={danger ? '#FF8A80' : GOLD} className="h-[22px] w-[22px]" />
    );
    const act = (key: string, label: string, I: React.ElementType, fn: () => void, danger = false) => ({
      key,
      label,
      icon: icon(I, danger),
      danger,
      onSelect: () => {
        closeActions();
        fn();
      },
    });

    const list: MessageAction[] = [];
    const canDeleteForAll = isAdmin || (isOwn && msgAgeMs(msg) < DELETE_WINDOW_MS);

    if (msg.deleted) {
      list.push(act('hide', 'حذف عندي', Trash, () => deleteForMe(msg), true));
      return list;
    }

    list.push(act('reply', 'رد', ArrowUUpLeft, () => setReplyTo(msg)));
    if (msg.type === 'text') list.push(act('copy', 'نسخ', Copy, () => copyText(msg.text)));
    list.push(act('forward', 'تحويل', ShareFat, () => setForwardMsg(msg)));

    const pinnedHere = pin?.messageId === msg.id;
    const canPin = mode === 'group' ? isAdmin : isOwn || isAdmin;
    if (pinnedHere && (mode === 'private' || isAdmin)) {
      list.push(act('unpin', 'فك التثبيت', PushPinSlash, unpinMessage));
    } else if (!pinnedHere && canPin) {
      list.push(act('pin', 'تثبيت', PushPin, () => pinMessage(msg)));
    }

    const isStarred = !!starred[msg.id];
    list.push(
      act(
        'star',
        isStarred ? 'شيل من المفضلة' : msg.type === 'sticker' ? 'أضف للمفضلة' : 'حفظ بالمفضلة',
        Star,
        () => toggleStar(msg)
      )
    );

    if (isOwn && msg.type === 'text' && msgAgeMs(msg) < EDIT_WINDOW_MS) {
      list.push(act('edit', 'تعديل', PencilSimple, () => startEdit(msg)));
    }

    if (msg.type === 'image' && msg.mediaId) {
      list.push(act('save', 'حفظ الصورة', DownloadSimple, () => saveMessageMedia(msg)));
      list.push(act('sticker', 'سوّه ملصق', Sticker, () => void makeStickerFrom(msg)));
    }
    if (msg.type === 'video' && msg.mediaId) {
      list.push(act('save', 'حفظ الفيديو', DownloadSimple, () => saveMessageMedia(msg)));
      list.push(
        act('sticker', 'سوّه ملصق متحرك', Sparkle, () => void makeStickerFrom(msg))
      );
    }
    if (msg.type === 'sticker' && isMediaSticker(msg.text) && !myStickers.includes(msg.text)) {
      list.push(act('mysticker', 'أضف لملصقاتي', PlusCircle, () => addToMyStickers(msg.text)));
    }

    if (isOwn) list.push(act('info', 'معلومات', Info, () => setInfoMsg(msg)));

    list.push(act('hide', 'حذف عندي', Trash, () => deleteForMe(msg), true));
    if (canDeleteForAll) {
      list.push(act('delete', 'حذف عند الكل', Trash, () => setConfirmDeleteMsg(msg), true));
    }
    return list;
  };

  /* ---------- Full-screen media viewer ---------- */

  const [viewer, setViewer] = useState<(MediaViewerItem & { mediaId: string }) | null>(null);
  /** Re-renders the list when a frame for an older clip was made on this phone. */
  const [, setThumbTick] = useState(0);
  /** The chat's photos, swipeable, opened on this one. */
  const [gallery, setGallery] = useState<{ items: GalleryItem[]; start: number } | null>(null);
  const openGallery = (msg: ChatMessage, src: string | null) => {
    const photos = visibleMessages.filter((m) => m.type === 'image' && m.mediaId && !m.deleted);
    const items: GalleryItem[] = photos.map((m) => {
      const date = tsToDate(m.createdAt);
      return {
        msgId: m.id,
        mediaId: m.mediaId,
        senderName: m.senderUid === currentUid ? 'أنت' : nameOf(m.senderUid, m.senderName),
        timeLabel: `${dayLabel(date)} · ${formatTimeArabic(m.createdAt)}`,
        fileBaseName: `alemara-${m.id}`,
        src: m.id === msg.id ? src : undefined,
      };
    });
    const start = Math.max(0, items.findIndex((i) => i.msgId === msg.id));
    setGallery({ items, start });
  };

  const openViewer = (msg: ChatMessage, kind: 'image' | 'video', src: string | null = null) => {
    const date = tsToDate(msg.createdAt);
    setViewer({
      kind,
      mediaId: msg.mediaId,
      src,
      senderName: msg.senderUid === currentUid ? 'أنت' : nameOf(msg.senderUid, msg.senderName),
      timeLabel: `${dayLabel(date)} · ${formatTimeArabic(msg.createdAt)}`,
      fileBaseName: `alemara-${msg.id}`,
    });
    if (!src) {
      (kind === 'video' ? fetchChunkedBlobUrl(msg.mediaId) : fetchMediaDataUrl(msg.mediaId))
        .then((url) => {
          // An older clip with no frame: make one from what's now on this phone (kept here only).
          if (kind === 'video' && url && !msg.videoThumb && !localVideoThumb(msg.mediaId)) {
            void captureVideoFrame(url).then((t) => {
              if (t) {
                keepLocalVideoThumb(msg.mediaId, t);
                setThumbTick((n) => n + 1);
              }
            });
          }
          return url;
        })
        .then((url) =>
          setViewer((cur) => (cur && cur.mediaId === msg.mediaId ? { ...cur, src: url } : cur))
        )
        .catch(() => {
          setViewer(null);
          showToast('ما قدرنا نفتح المقطع');
        });
    }
  };

  // Animate only messages that arrive after the thread's first render.
  const knownIdsRef = useRef<{ threadId: string | null; ids: Set<string> } | null>(null);
  const knownIds =
    knownIdsRef.current && knownIdsRef.current.threadId === activeThreadId
      ? knownIdsRef.current.ids
      : null;
  useEffect(() => {
    if (!knownIdsRef.current || knownIdsRef.current.threadId !== activeThreadId) {
      if (visibleMessages.length === 0) return;
      knownIdsRef.current = { threadId: activeThreadId, ids: new Set() };
    }
    const ids = knownIdsRef.current.ids;
    visibleMessages.forEach((m) => ids.add(m.id));
  }, [visibleMessages, activeThreadId]);

  const othersCount = mode === 'group' ? Math.min(approvedPeers.length, 24) : 1;

  /* ---------- Header content ---------- */

  const inPrivateThread = mode === 'private' && !!activePeer;
  const peerOnline = activePeer?.presence === 'online';

  const glowDot = (on: boolean) => (
    <span
      className={`inline-block h-2 w-2 shrink-0 rounded-full ${
        on ? 'bg-[#3DDC84] shadow-[0_0_6px_2px_rgba(61,220,132,0.55)]' : 'bg-[#6B5A48]'
      }`}
    />
  );

  if (view === 'list' && !isGuest) {
    return (
      <ChatList
        currentUid={currentUid}
        members={members}
        groupMessages={groupMessages}
        privateThreads={privateThreads}
        unreadGroup={unreadGroup}
        unreadByThread={unreadByThread}
        onOpenGroup={openGroup}
        onOpenPeer={openPeer}
        storiesSlot={
          <StoriesStrip
            currentUid={currentUid}
            myName={currentName}
            myAvatarKey={currentAvatarKey}
            variant="list"
            className="pb-2 pt-1"
          />
        }
      />
    );
  }

  /* ---------- Render ---------- */

  // Fresh copy of the peer (presence / lastSeen change while the chat is open).
  const livePeer = activePeer ? memberByUid.get(activePeer.uid) ?? activePeer : null;

  /* ---------- @mentions ---------- */
  // Private chat: only the peer. Group: every approved member but me.
  const mentionCandidates: Member[] =
    mode === 'private'
      ? livePeer
        ? [livePeer]
        : []
      : approvedMembers.filter((m) => m.uid !== currentUid);
  const mentionMatches = mentionQuery
    ? mentionCandidates
        .filter((m) => m.displayName && nameMatches(m.displayName, mentionQuery.query))
        .sort(
          (a, b) =>
            mentionRank(a.displayName, mentionQuery.query) - mentionRank(b.displayName, mentionQuery.query) ||
            a.displayName.localeCompare(b.displayName, 'ar')
        )
        .slice(0, 8)
    : [];
  const insertMention = (m: Member) => {
    const q = mentionQuery;
    const input = composerInputRef.current;
    if (!q) return;
    const caret = q.start + 1 + q.query.length;
    const insert = `@${m.displayName} `;
    const next = (draftText.slice(0, q.start) + insert + draftText.slice(caret)).slice(0, VALIDATION_LIMITS.MESSAGE_MAX);
    const pos = Math.min(next.length, q.start + insert.length);
    setDraftText(next);
    setMentionQuery(null);
    lightHaptic();
    // Keep the keyboard up and the caret right after the name.
    input?.focus({ preventScroll: true });
    requestAnimationFrame(() => {
      input?.focus({ preventScroll: true });
      input?.setSelectionRange(pos, pos);
    });
  };
  /** Who a gold "@name" in a message points to (stored mentions, then name match). */
  // Each person comes with every name he has had, so "@old name" in an old message still
  // finds him after a rename; the bubble then shows his current name.
  const mentionPeopleFor = (msg: ChatMessage) =>
    names.mentionPeople(msg.mentions).filter((p) => msg.text.includes(`@${p.displayName}`));
  const livePeerOnline = livePeer?.presence === 'online';
  const peerTyping = mode === 'private' && activeTypers.length > 0;
  const groupOnlineFaces = onlineMembers.filter((m) => m.uid !== currentUid);

  // Full screen between the top and the nav; with the keyboard up, exactly the
  // visible area (visualViewport) so the composer sits right on the keyboard.
  const shellStyle: React.CSSProperties = viewport.keyboardOpen
    ? { top: viewport.offsetTop, height: viewport.height }
    : { top: 0, bottom: 'var(--app-nav-h)' };

  return (
    <div
      dir="rtl"
      style={{ ...CHAT_BACKGROUND, ...shellStyle }}
      className="fixed inset-x-0 flex flex-col overflow-hidden"
    >
      {/* Header: slim, like Messenger */}
      <header className="z-20 flex shrink-0 items-center justify-between gap-2 border-b border-[#D4AF37]/20 bg-[#160D07]/95 px-2 pt-[env(safe-area-inset-top)] backdrop-blur-md">
        <div className="flex h-14 min-w-0 flex-1 items-center gap-2">
          {!isGuest && (
            <button
              type="button"
              onClick={backToList}
              aria-label="رجوع للسوالف"
              className="flex h-10 w-9 shrink-0 items-center justify-center text-[#D4AF37]"
            >
              <ArrowRight weight="duotone" className="h-5 w-5" />
            </button>
          )}

          {inPrivateThread && livePeer ? (
            <button type="button" onClick={() => memberMenu.open(livePeer)} className="shrink-0 rounded-full" aria-label={livePeer.displayName}>
              <FaceCircle
                uid={livePeer.uid}
                avatarKey={livePeer.avatarKey}
                name={livePeer.displayName}
                size={38}
                offline={!livePeerOnline}
              />
            </button>
          ) : mode === 'group' ? (
            <span className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-full border border-[#D4AF37]/35 bg-[#2B1D13]">
              <UsersThree weight="duotone" color={GOLD} className="h-5 w-5" />
            </span>
          ) : null}

          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-1">
              <p className="truncate text-[16px] font-extrabold leading-tight text-[#D4AF37]">
                {inPrivateThread && livePeer ? livePeer.displayName : 'الديوانية'}
              </p>
              <button
                type="button"
                onClick={() => setShowStarred(true)}
                aria-label="الرسائل المفضلة"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full active:bg-white/10"
              >
                <Star
                  weight={Object.keys(starred).length > 0 ? 'fill' : 'duotone'}
                  color={GOLD}
                  className="h-4 w-4"
                />
              </button>
              <button
                type="button"
                onClick={() => setShowMediaSheet(true)}
                aria-label="الوسائط والروابط والملفات"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full active:bg-white/10"
              >
                <ImagesSquare weight="duotone" color={GOLD} className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setShowSearch(true)}
                aria-label="ابحث داخل المحادثة"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full active:bg-white/10"
              >
                <MagnifyingGlass weight="duotone" color={GOLD} className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-0.5 flex h-[18px] items-center gap-1.5 whitespace-nowrap text-[12px] leading-none text-[#B9A68A]">
              {inPrivateThread && livePeer ? (
                peerTyping ? (
                  <span className="font-bold text-[#3DDC84]">يكتب…</span>
                ) : livePeerOnline ? (
                  <>
                    {glowDot(true)}
                    <span>متصل</span>
                  </>
                ) : (
                  <span className="truncate">
                    {livePeer.lastSeen ? `آخر ظهور ${formatRelativeArabic(livePeer.lastSeen)}` : 'مو متصل'}
                  </span>
                )
              ) : mode === 'group' ? (
                groupOnlineFaces.length > 0 ? (
                  <span className="flex items-center" aria-label={`${toArabicDigits(groupOnlineFaces.length)} متصلين`}>
                    {groupOnlineFaces.slice(0, 7).map((m, i) => (
                      <FaceCircle
                        key={m.uid}
                        uid={m.uid}
                        avatarKey={m.avatarKey}
                        name={m.displayName}
                        size={18}
                        className={`${i > 0 ? '-ms-1.5' : ''} shadow-[0_0_0_1.5px_#160D07]`}
                        style={{ zIndex: 10 - i }}
                      />
                    ))}
                    {groupOnlineFaces.length > 7 && (
                      <span className="ms-1 text-[11px] font-bold text-[#B9A68A]">
                        +{toArabicDigits(groupOnlineFaces.length - 7)}
                      </span>
                    )}
                  </span>
                ) : (
                  <span>ما أحد متصل</span>
                )
              ) : (
                <span className="truncate">اختر واحد من الربع وسولف معه على جنب</span>
              )}
            </div>
          </div>
        </div>

        {inPrivateThread && livePeer && calls.enabled && (
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => calls.startCall(livePeer, 'video')}
              aria-label="اتصال فيديو"
              className="flex h-10 w-10 items-center justify-center rounded-full active:bg-white/10"
            >
              <VideoCamera weight="duotone" color={GOLD} className="h-6 w-6" />
            </button>
            <button
              type="button"
              onClick={() => calls.startCall(livePeer, 'voice')}
              aria-label="اتصال صوتي"
              className="flex h-10 w-10 items-center justify-center rounded-full active:bg-white/10"
            >
              <Phone weight="duotone" color={GOLD} className="h-6 w-6" />
            </button>
          </div>
        )}
      </header>

      {/* Pinned message */}
      {pin && !(mode === 'private' && !activePeer) && (
        <div className="chat-fade-in z-10 flex items-center gap-2 border-b border-[#D4AF37]/15 bg-[#1C110A]/95 px-3 py-1.5 backdrop-blur-md">
          <button
            type="button"
            onClick={() => scrollToMessage(pin.messageId)}
            className="flex min-w-0 flex-1 items-center gap-2.5 text-right"
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#D4AF37]/15">
              <PushPin weight="duotone" color={GOLD} className="h-[18px] w-[18px]" />
            </span>
            <span className="min-w-0">
              <span className="block text-[11.5px] font-extrabold text-[#D4AF37]">
                رسالة مثبتة · {nameOf(pin.messageSenderUid, pin.senderName)}
              </span>
              <span className="block truncate text-[13px] text-[#F1E6D4]/85">{names.liveMentions(pin.preview)}</span>
            </span>
          </button>
          {(mode === 'private' || isAdmin) && (
            <button
              type="button"
              onClick={unpinMessage}
              aria-label="فك التثبيت"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#B9A68A] active:bg-white/10"
            >
              <X weight="bold" className="h-4 w-4" />
            </button>
          )}
        </div>
      )}

      {/* A private chat always has a peer (the list screen picks one). */}
      {mode === 'private' && !activePeer ? (
        <div className="flex-1" />
      ) : (
        <>
          {/* Message Feed */}
          <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-2.5 pb-3 pt-2">
            {visibleMessages.length === 0 && (
              <div className="flex justify-center py-12">
                <p className="rounded-2xl bg-white/5 px-4 py-2.5 text-center text-[13px] text-[#B9A68A]">
                  ما فيه سوالف للحين، سلّم على الربع وافتح السالفة.
                </p>
              </div>
            )}

            {pastHasOlder && (
              <div className="flex justify-center py-2">
                <button
                  type="button"
                  onClick={showOlderPast}
                  className="min-h-[40px] rounded-full border border-[#D4AF37]/40 bg-[#1C130C]/80 px-5 text-[13px] font-bold text-[#D4AF37] active:scale-95"
                >
                  رسايل أقدم
                </button>
              </div>
            )}

            {visibleMessages.map((msg, idx) => withSeen(msg, (() => {
              const isOwn = msg.senderUid === currentUid;
              const prev = visibleMessages[idx - 1];
              const next = visibleMessages[idx + 1];
              const isDeleted = !!msg.deleted;
              const date = tsToDate(msg.createdAt);
              const dayKey = date.toDateString();
              const newDay = !prev || tsToDate(prev.createdAt).toDateString() !== dayKey;
              const sameAsPrev = !newDay && prev?.senderUid === msg.senderUid;
              const sameAsNext =
                !!next &&
                next.senderUid === msg.senderUid &&
                tsToDate(next.createdAt).toDateString() === dayKey;

              const showAvatarCol = !isOwn && mode === 'group';
              const isSticker = msg.type === 'sticker' && !isDeleted;
              const isMedia = (msg.type === 'image' || msg.type === 'video') && !isDeleted;
              const showName =
                showAvatarCol && !isSticker && (!sameAsPrev || prev?.type === 'sticker');
              const showAvatar = showAvatarCol && !sameAsNext;

              const sender = memberByUid.get(msg.senderUid);
              const senderOffline = sender ? sender.presence !== 'online' : false;
              const senderAvatarKey = sender?.avatarKey || msg.senderAvatarKey || 'svg:1';
              // The diwaniya chat: others' messages in their own colour (mine stay red).
              const tone = !isOwn && mode === 'group' ? colorByUid.get(msg.senderUid) : undefined;

              const readCount = readersOf(msg).length;
              const readByAll = othersCount > 0 && readCount >= othersCount;

              const reactionValues = Object.values(msg.reactions || {});
              const reactionEmojis = Array.from(new Set(reactionValues)).slice(0, 3);

              const animate = !past && knownIds !== null && !knownIds.has(msg.id);

              const timeRow = (
                <span
                  className={`inline-flex items-center gap-1 text-[10.5px] tabular-nums leading-none ${
                    isOwn ? 'text-white/60' : 'text-white/50'
                  }`}
                >
                  {starred[msg.id] && <Star weight="fill" className="h-3 w-3 text-[#D4AF37]" />}
                  {msg.editedAt && !isDeleted && <span>معدّلة ·</span>}
                  {formatTimeArabic(msg.createdAt)}
                  {isOwn && !isDeleted && (
                    <>
                      <Checks
                        weight="bold"
                        className="h-[15px] w-[15px]"
                        color={readByAll ? '#7FD3FF' : 'rgba(255,255,255,0.55)'}
                      />
                    </>
                  )}
                </span>
              );

              const replyBlock = msg.replyToId && !isDeleted ? (
                <div className="mb-1.5 rounded-[10px] border-s-[3px] border-[#D4AF37] bg-black/[0.16] px-2.5 py-1.5">
                  <p className="text-[11.5px] font-extrabold text-[#D4AF37]">{replyNameOf(msg)}</p>
                  <p className="truncate text-[12.5px] text-[#F1E6D4]/75">{names.liveMentions(msg.replyToPreview)}</p>
                </div>
              ) : null;

              const reactionPill =
                reactionValues.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setReactMsg(msg)}
                    aria-label="مين تفاعل"
                    className={`absolute -bottom-3.5 z-[1] inline-flex items-center gap-0.5 rounded-full border border-[#D4AF37]/40 bg-[#2B1D13] px-1.5 py-[1px] text-[13px] leading-5 shadow-[0_2px_6px_rgba(0,0,0,0.4)] ${
                      isOwn ? 'left-2.5' : 'right-2.5'
                    }`}
                  >
                    {reactionEmojis.map((em) => (
                      <span key={em}>{em}</span>
                    ))}
                    <span className="ms-0.5 flex -space-x-1.5 rtl:space-x-reverse">
                      {Object.keys(msg.reactions || {})
                        .slice(0, 2)
                        .map((uid) => {
                          const m = memberByUid.get(uid);
                          return (
                            <span key={uid} className="rounded-full ring-1 ring-[#2B1D13]">
                              <FaceCircle uid={uid} avatarKey={m?.avatarKey || 'svg:5'} name={m?.displayName || ''} size={15} borderClass="border-0" />
                            </span>
                          );
                        })}
                    </span>
                    {reactionValues.length > 2 && (
                      <span className="ms-0.5 text-[11px] font-bold text-[#F1E6D4]/80">
                        {toArabicDigits(reactionValues.length)}
                      </span>
                    )}
                  </button>
                ) : null;

              let content: React.ReactNode = null;
              if (isDeleted) {
                content = (
                  <p className="inline-flex items-center gap-1.5 text-[14px] italic text-[#B9A68A]/80">
                    <Prohibit weight="duotone" className="h-4 w-4 shrink-0" />
                    انحذفت هالرسالة
                  </p>
                );
              } else if (msg.type === 'text') {
                const people = msg.text.includes('@') ? mentionPeopleFor(msg) : [];
                const link = firstLink(msg.text);
                content = (
                  <>
                  {msg.botFace && /^[a-z]{2,16}$/.test(msg.botFace) && (
                    <img
                      src={botFaceSrc(msg.botFace)}
                      alt=""
                      draggable={false}
                      className="mb-1 h-[88px] w-[88px] select-none object-contain"
                      onError={(e) => ((e.currentTarget as HTMLImageElement).style.display = 'none')}
                    />
                  )}
                  <p className="whitespace-pre-wrap break-words text-[15px] leading-[1.45] text-[#F1E6D4]">
                    {people.length === 0
                      ? <LinkifiedText text={msg.text} own={isOwn} />
                      : splitMentions(msg.text, people).map((part, i) => {
                          const who = part.uid ? memberByUid.get(part.uid) : undefined;
                          return who ? (
                            <button
                              key={i}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                memberMenu.open(who);
                              }}
                              onPointerDown={(e) => e.stopPropagation()}
                              className={`inline rounded-[5px] font-extrabold active:opacity-70 ${
                                isOwn
                                  ? 'bg-black/25 px-[3px] text-[#FFD979] [text-shadow:0_1px_0_rgba(0,0,0,0.35)]'
                                  : 'text-[#F0CF7C]'
                              }`}
                            >
                              {`@${nameOf(who.uid, part.text.slice(1))}`}
                            </button>
                          ) : (
                            <React.Fragment key={i}><LinkifiedText text={part.text} own={isOwn} /></React.Fragment>
                          );
                        })}
                  </p>
                  {link && <LinkPreviewCard href={link} own={isOwn} />}
                  {msg.senderUid === BOT_UID && msg.memoryId && !isGuest && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openMemoryWall(msg.memoryId);
                      }}
                      onPointerDown={(e) => e.stopPropagation()}
                      className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#D4AF37]/50 bg-[#D4AF37]/15 py-2 text-[13.5px] font-black text-[#F3D98B] active:bg-[#D4AF37]/30"
                    >
                      🖼️ اضغط هنا وشوف الصورة
                    </button>
                  )}
                  {msg.senderUid === BOT_UID && <BotSpeakButton id={msg.id} text={msg.text} />}
                  </>
                );
              } else if (msg.type === 'poll' && msg.poll && !isDeleted) {
                content = (
                  <PollCard
                    msg={msg}
                    currentUid={currentUid}
                    isAdmin={isAdmin}
                    memberByUid={memberByUid}
                    onVote={(picks) => votePoll(msg, picks)}
                    onClose={() => closePoll(msg)}
                  />
                );
              } else if (msg.type === 'location') {
                content = (
                  <LocationBubble
                    lat={msg.lat}
                    lng={msg.lng}
                    placeName={msg.placeName}
                    onOpen={() => openLocationMessage(msg)}
                  />
                );
              } else if (msg.type === 'file' && msg.mediaId && isVideoName(msg.fileName || msg.text || '')) {
                // A clip that went as a file (older versions did that for anything over ~300 KB): play it.
                content = (
                  <ChatVideoBubble durationSec={0} thumb={localVideoThumb(msg.mediaId)} onOpen={() => openViewer(msg, 'video')} />
                );
              } else if (msg.type === 'file') {
                content = (
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={(e) => {
                      e.stopPropagation();
                      void openFileMessage(msg);
                    }}
                    className="flex max-w-full cursor-pointer items-center gap-2.5 rounded-xl bg-black/[0.16] px-2.5 py-2 active:opacity-80"
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#D4AF37]/15">
                      <FileText weight="duotone" color={GOLD} className="h-5 w-5" />
                    </span>
                    <span className="truncate text-[13.5px] font-bold text-[#F1E6D4]">
                      {msg.fileName || msg.text || 'ملف'}
                    </span>
                  </div>
                );
              } else if (msg.type === 'image' && msg.mediaId) {
                content = (
                  <ChatImageBubble
                    mediaId={msg.mediaId}
                    onOpen={(src) => openGallery(msg, src)}
                  />
                );
              } else if (msg.type === 'video') {
                content = msg.mediaId ? (
                  <ChatVideoBubble
                    durationSec={msg.videoDurationSec || 0}
                    thumb={msg.videoThumb || localVideoThumb(msg.mediaId)}
                    onOpen={() => openViewer(msg, 'video')}
                  />
                ) : (
                  <div className="inline-flex items-center gap-2 px-2 py-1 text-[13px] font-bold text-[#F1E6D4]">
                    <FilmStrip weight="duotone" color={GOLD} className="h-5 w-5" />
                    <span>مقطع ({formatClockSec(msg.videoDurationSec || 0)})</span>
                  </div>
                );
              } else if (msg.type === 'voice' && msg.mediaId) {
                content = (
                  <VoiceWaveformPlayer
                    messageId={msg.id}
                    nextVoiceId={
                      next && next.type === 'voice' && next.mediaId && !next.deleted && next.senderUid === msg.senderUid
                        ? next.id
                        : null
                    }
                    mediaId={msg.mediaId}
                    durationSec={msg.voiceDurationSec}
                    voiceMimeType={msg.voiceMimeType}
                    waveform={msg.waveform || []}
                    isOwn={isOwn}
                  />
                );
              }

              if (isSystemMessage(msg)) {
                // The adhan line: a small dim-gold strip, no bubble, no reactions, no reply.
                return (
                  <React.Fragment key={msg.id}>
                    {newDay && (
                      <div className="my-3 flex justify-center">
                        <span className="rounded-full bg-white/5 px-3 py-1 text-[11.5px] font-medium text-[#B9A68A] backdrop-blur-sm">
                          {dayLabel(date)}
                        </span>
                      </div>
                    )}
                    <div id={`msg-${msg.id}`} className="my-2 flex justify-center px-6" role="note">
                      <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-[#D4AF37]/15 bg-[#D4AF37]/[0.07] px-3 py-1 text-[12px] font-bold text-[#C9A96A]/85">
                        <span className="truncate">{msg.text}</span>
                        <span className="shrink-0 text-[10.5px] font-medium text-[#8E7963]">{formatTimeArabic(msg.createdAt)}</span>
                      </span>
                    </div>
                  </React.Fragment>
                );
              }

              if (msg.type === 'call' && !isDeleted) {
                const missed = msg.text.includes('فائتة');
                return (
                  <React.Fragment key={msg.id}>
                    {newDay && (
                      <div className="my-3 flex justify-center">
                        <span className="rounded-full bg-white/5 px-3 py-1 text-[11.5px] font-medium text-[#B9A68A] backdrop-blur-sm">
                          {dayLabel(date)}
                        </span>
                      </div>
                    )}
                    <div id={`msg-${msg.id}`} className="my-2 flex justify-center">
                      <button
                        type="button"
                        onClick={() =>
                          activePeer && calls.enabled
                            ? calls.startCall(activePeer, msg.text.includes('فيديو') ? 'video' : 'voice')
                            : undefined
                        }
                        className="inline-flex items-center gap-1.5 rounded-full border border-[#D4AF37]/20 bg-[#2B1D13]/90 px-3 py-1.5 text-[12.5px] font-bold text-[#E8DAC6]"
                      >
                        {missed ? (
                          <PhoneSlash weight="duotone" className="h-4 w-4 text-[#E5484D]" />
                        ) : msg.text.includes('فيديو') ? (
                          <VideoCamera weight="duotone" color={GOLD} className="h-4 w-4" />
                        ) : (
                          <Phone weight="duotone" color={GOLD} className="h-4 w-4" />
                        )}
                        <span>{msg.text}</span>
                        <span className="text-[11px] font-medium text-[#8E7963]">{formatTimeArabic(msg.createdAt)}</span>
                      </button>
                    </div>
                  </React.Fragment>
                );
              }

              const press = bubblePressHandlers(msg, isOwn);
              const swipe = swipeReplyHandlers(msg, !isDeleted);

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
                    id={`msg-${msg.id}`}
                    {...swipe}
                    className={`relative flex touch-pan-y items-end gap-1.5 rounded-2xl transition-colors duration-700 ${
                      isOwn ? 'justify-start' : 'flex-row-reverse justify-start'
                    } ${sameAsPrev ? 'mt-[3px]' : 'mt-2.5'} ${
                      reactionPill ? 'mb-4' : ''
                    } ${animate ? 'chat-msg-in' : ''} ${flashId === msg.id ? 'bg-[#D4AF37]/15' : ''}`}
                  >
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute left-[-38px] top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-[#F0CF7C]"
                      style={{ opacity: 'var(--swipe, 0)', transform: 'translateY(-50%) scale(calc(0.6 + var(--swipe, 0) * 0.4))' }}
                    >
                      <ArrowUUpLeft weight="bold" className="h-[18px] w-[18px]" />
                    </span>

                    {showAvatarCol &&
                      (showAvatar ? (
                        <button
                          type="button"
                          onClick={() => sender && memberMenu.open(sender)}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            if (sender) memberMenu.open(sender);
                          }}
                          className="chat-no-callout shrink-0 rounded-full"
                          aria-label={nameOf(msg.senderUid, msg.senderName)}
                        >
                          <FaceCircle
                            uid={msg.senderUid}
                            avatarKey={senderAvatarKey}
                            name={nameOf(msg.senderUid, msg.senderName)}
                            size={30}
                            offline={senderOffline}
                            borderClass="border-[#D4AF37]/60"
                            style={tone ? { borderColor: tone.line, borderWidth: 2 } : undefined}
                          />
                        </button>
                      ) : (
                        <span className="w-[30px] shrink-0" />
                      ))}

                    {isSticker ? (
                      <div
                        {...press}
                        onClick={() => setStickerPreview(msg.text)}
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
                          style={
                            msg.text.startsWith('stk:')
                              ? { filter: 'drop-shadow(0 2px 6px rgba(0,0,0,0.35))' }
                              : {
                                  filter:
                                    'drop-shadow(0 0 1px rgba(255,255,255,0.95)) drop-shadow(0 0 1px rgba(255,255,255,0.95)) drop-shadow(0 0 8px rgba(255,255,255,0.22))',
                                }
                          }
                        >
                          <StickerView value={msg.text} size={STICKER_CHAT_PX} />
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
                            : tone
                              ? { borderColor: tone.line, borderWidth: 1.5, background: tone.bubble }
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
                            onClick={(e) => {
                              if (!sender) return;
                              e.stopPropagation();
                              memberMenu.open(sender);
                            }}
                            className={`text-[12px] font-extrabold leading-5 text-[#D4AF37] ${
                              isMedia ? 'px-2 pt-0.5' : ''
                            }`}
                            style={tone ? { color: tone.line } : undefined}
                          >
                            {nameOf(msg.senderUid, msg.senderName)}
                            {msg.isGuest ? (
                              <span className="font-medium text-[#B9A68A]"> · ضيف</span>
                            ) : null}
                          </p>
                        )}

                        {msg.forwarded && !isDeleted && (
                          <p
                            className={`mb-0.5 inline-flex items-center gap-1 text-[11.5px] italic text-[#F1E6D4]/55 ${
                              isMedia ? 'px-2 pt-0.5' : ''
                            }`}
                          >
                            <ShareFat weight="duotone" className="h-3.5 w-3.5" />
                            محوّلة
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

                    {msg.type === 'voice' && !isDeleted && (
                      <VoiceSideButtons
                        messageId={msg.id}
                        isOwn={isOwn}
                        micDisabled={recording || sending || Boolean(editingMsg) || Boolean(cutHere)}
                        onReply={() => replyWithVoice(msg)}
                      />
                    )}
                  </div>
                </React.Fragment>
              );
            })()))}

            {/* My files on their way */}
            {outgoing.map((up) => (
              <OutgoingBubble key={up.id} up={up} />
            ))}

            {/* What the others are doing here: typing, recording, sending (from the Hub) */}
            {(!past || pastAtEnd) && <ActivityStrip items={activities} memberByUid={memberByUid} nameOf={nameOf} />}

            <div ref={messagesEndRef} />
          </div>

          {/* Reading old messages and something new came in */}
          <div className="relative h-0">
            {(newBelow || past) && (
              <button
                type="button"
                onClick={() => {
                  if (past) return leavePast();
                  stickToBottomRef.current = true;
                  setNewBelow(false);
                  scrollFeedToBottom(true);
                }}
                className="chat-fade-in absolute bottom-2 left-1/2 z-20 -translate-x-1/2 whitespace-nowrap rounded-full border border-[#D4AF37]/50 bg-[#1C130C]/95 px-3.5 py-1.5 text-[12.5px] font-bold text-[#F3D98B] shadow-[0_6px_18px_rgba(0,0,0,0.5)] active:scale-95"
              >
                {newBelow ? '↓ رسالة جديدة' : '↓ آخر الرسايل'}
              </button>
            )}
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
            {editingMsg && (
              <div className="chat-fade-in mx-2.5 mt-2 flex items-center justify-between gap-2 rounded-[14px] border-s-[3px] border-[#D4AF37] bg-[#2B1D13] px-3 py-1.5">
                <div className="min-w-0">
                  <p className="inline-flex items-center gap-1 text-[11.5px] font-extrabold text-[#D4AF37]">
                    <PencilSimple weight="duotone" className="h-3.5 w-3.5" />
                    تعدّل رسالتك
                  </p>
                  <p className="truncate text-[12.5px] text-[#B9A68A]">{editingMsg.text}</p>
                </div>
                <button
                  type="button"
                  onClick={cancelEdit}
                  aria-label="الغ التعديل"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#D4AF37] hover:bg-white/5"
                >
                  <X weight="bold" className="h-4 w-4" />
                </button>
              </div>
            )}
            {replyTo && !editingMsg && (
              <div className="chat-fade-in mx-2.5 mt-2 flex items-center justify-between gap-2 rounded-[14px] border-s-[3px] border-[#D4AF37] bg-[#2B1D13] px-3 py-1.5">
                <div className="min-w-0">
                  <p className="text-[11.5px] font-extrabold text-[#D4AF37]">
                    ترد على {replyTo.senderUid === currentUid ? 'نفسك' : nameOf(replyTo.senderUid, replyTo.senderName)}
                  </p>
                  <p className="truncate text-[12.5px] text-[#B9A68A]">
                    {getPreviewLabel(replyTo.type, replyTo.text, replyTo.fileName, replyTo.voiceDurationSec)}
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

            {/* Attachment menu */}
            {showAttachMenu && (
              <div className="chat-fade-in flex items-start justify-around px-2.5 pt-3">
                {[
                  { label: 'صورة', icon: ImageIcon, onClick: () => imageInputRef.current?.click() },
                  { label: 'مقطع', icon: FilmStrip, onClick: () => videoInputRef.current?.click() },
                  { label: 'ملف', icon: FileText, onClick: () => fileInputRef.current?.click() },
                  {
                    label: 'موقع',
                    icon: MapPin,
                    onClick: () => {
                      setShowAttachMenu(false);
                      setShowLocationPicker(true);
                    },
                  },
                  ...(mode === 'group' && !isGuest
                    ? [
                        {
                          label: 'تصويت',
                          icon: ChartBar,
                          onClick: () => {
                            setShowAttachMenu(false);
                            setShowPollComposer(true);
                          },
                        },
                      ]
                    : []),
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

            {/* @mention picker, right above the input (moves with the keyboard) */}
            {mentionQuery && mentionMatches.length > 0 && !recording && (
              <div
                role="listbox"
                aria-label="منشن"
                className="chat-fade-in mx-2.5 mt-2 max-h-[min(232px,38dvh)] overflow-y-auto overscroll-contain rounded-2xl border border-[#D4AF37]/25 bg-[#24170F] py-1 shadow-[0_-8px_24px_rgba(0,0,0,0.45)]"
              >
                {mentionMatches.map((m) => (
                  <button
                    key={m.uid}
                    type="button"
                    role="option"
                    aria-selected={false}
                    // pointerdown/mousedown would blur the input and drop the keyboard
                    onPointerDown={(e) => e.preventDefault()}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => insertMention(m)}
                    className="flex w-full items-center gap-2.5 px-3 py-2 text-right active:bg-[#D4AF37]/10"
                  >
                    <FaceCircle uid={m.uid} avatarKey={m.avatarKey} name={m.displayName} size={32} />
                    <span className="min-w-0 flex-1 truncate text-[14.5px] font-bold text-[#F1E6D4]">{m.displayName}</span>
                    {m.presence === 'online' && <span className="h-2 w-2 shrink-0 rounded-full bg-[#4ADE80]" />}
                  </button>
                ))}
              </div>
            )}

            {/* The phone cut my recording: send what was recorded, or delete it */}
            {cutHere && (
              <div role="alert" className="chat-fade-in space-y-2.5 px-3 py-3">
                <p className="flex items-center gap-2 text-[13.5px] font-bold text-[#F1E6D4]">
                  <Microphone weight="duotone" color={GOLD} className="h-5 w-5 shrink-0" />
                  <span>انقطع التسجيل لما طفت الشاشة أو طلعت من التطبيق</span>
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setCutVoice(null);
                      sendVoiceNote(cutHere.blob, cutHere.mimeType, cutHere.durationSec);
                    }}
                    style={{ background: GOLD_BUTTON_BG }}
                    className="min-h-[46px] flex-1 rounded-full px-3 text-[14px] font-extrabold text-[#1A110B] transition-transform active:scale-95"
                  >
                    أرسل اللي انسجل (<span className="tabular-nums">{formatClockSec(cutHere.durationSec)}</span>)
                  </button>
                  <button
                    type="button"
                    onClick={() => setCutVoice(null)}
                    className="min-h-[46px] rounded-full border border-red-500/40 px-5 text-[14px] font-bold text-red-300 transition-transform active:scale-95"
                  >
                    احذفه
                  </button>
                </div>
              </div>
            )}

            {/* Composer */}
            <form
              onSubmit={editingMsg ? handleSaveEdit : handleSendText}
              className={cutHere ? 'hidden' : 'flex items-center gap-2 px-2.5 py-2'}
            >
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
                <div className="flex h-[46px] flex-1 items-center justify-between rounded-full border border-red-500/40 bg-[#2B1D13] px-1.5">
                  <button
                    type="button"
                    onPointerDown={() => {
                      trashDownRef.current = true;
                    }}
                    onClick={(e) => {
                      // Only a tap that began on this button deletes (not the click after lifting from the mic).
                      if (trashDownRef.current || e.detail === 0) stopVoiceRecording(true);
                      trashDownRef.current = false;
                    }}
                    aria-label="احذف التسجيل"
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-red-300 transition-transform active:scale-90"
                  >
                    <Trash weight="duotone" className="h-[22px] w-[22px]" />
                  </button>
                  <div className="flex items-center gap-2 text-[14px] font-bold text-[#F1E6D4]">
                    <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.8)]" />
                    <span className="tabular-nums">{formatClockSec(recordSeconds)}</span>
                    <span className="text-[12px] font-medium text-[#B9A68A]">/ 3:00</span>
                  </div>
                  <span className="w-9 shrink-0" aria-hidden="true" />
                </div>
              ) : (
                <div className="flex min-h-[46px] min-w-0 flex-1 items-end rounded-[23px] border border-[#D4AF37]/20 bg-[#2B1D13] px-1 py-[3px] transition-colors focus-within:border-[#D4AF37]/50">
                  <button
                    type="button"
                    onClick={() => {
                      if (!showEmoji) {
                        // Like WhatsApp: the panel takes the keyboard's place.
                        rememberKeyboardHeight();
                        composerInputRef.current?.blur();
                      }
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
                  <textarea
                    ref={composerInputRef}
                    rows={1}
                    enterKeyHint="enter"
                    maxLength={VALIDATION_LIMITS.MESSAGE_MAX}
                    value={draftText}
                    onChange={(e) => handleTextChange(e.target.value, e.target.selectionStart)}
                    onSelect={(e) => trackMention(e.currentTarget.value, e.currentTarget.selectionStart)}
                    onFocus={() => {
                      setShowEmoji(false);
                      // The keyboard takes ~½ s to come up: keep the last message right above it.
                      const feed = messagesEndRef.current?.parentElement;
                      if (!feed) return;
                      if (!inPastRef.current && feed.scrollHeight - feed.scrollTop - feed.clientHeight < 240) {
                        stickToBottomRef.current = true;
                        [60, 300, 650].forEach((ms) => window.setTimeout(() => (feed.scrollTop = feed.scrollHeight), ms));
                      }
                    }}
                    onBlur={() => window.setTimeout(() => {
                      if (document.activeElement !== composerInputRef.current) setMentionQuery(null);
                    }, 150)}
                    placeholder="سولف مع الربع..."
                    className="block max-h-[132px] min-w-0 flex-1 resize-none self-center overflow-hidden bg-transparent px-1 py-[9px] text-[16px] leading-[22px] text-[#F1E6D4] placeholder:text-[#8E7963] focus:outline-none"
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
                  aria-label={editingMsg ? 'احفظ التعديل' : 'أرسل'}
                  style={{ background: GOLD_BUTTON_BG }}
                  className="flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full text-[#1A110B] shadow-[0_4px_12px_rgba(201,154,58,0.35)] transition-transform active:scale-90 disabled:opacity-70"
                >
                  {editingMsg ? (
                    <Check weight="bold" className="h-[22px] w-[22px]" />
                  ) : (
                    /* points right */
                    <PaperPlaneRight weight="duotone" className="h-[22px] w-[22px]" />
                  )}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={sending}
                  onPointerDown={() => {
                    // Press: start at once. A press while already recording is the Send tap.
                    downWhileRecRef.current = recording;
                    if (!recording) void startVoiceRecording();
                  }}
                  onClick={(e) => {
                    const keyboard = e.detail === 0;
                    if (recording && (downWhileRecRef.current || keyboard)) stopVoiceRecording(false);
                    else if (!recording && keyboard) void startVoiceRecording();
                    downWhileRecRef.current = false;
                  }}
                  aria-label={recording ? 'أرسل الفويس' : 'اضغط وسجّل فويس'}
                  style={{ background: GOLD_BUTTON_BG }}
                  className="flex h-[46px] w-[46px] shrink-0 select-none touch-none items-center justify-center rounded-full text-[#1A110B] shadow-[0_4px_12px_rgba(201,154,58,0.35)] transition-transform active:scale-90 disabled:opacity-70"
                >
                  {recording ? (
                    /* points right */
                    <PaperPlaneRight weight="duotone" className="h-[22px] w-[22px]" />
                  ) : (
                    <Microphone weight="duotone" className="h-[22px] w-[22px]" />
                  )}
                </button>
              )}
            </form>

            {/* Stickers: where the keyboard was */}
            {showEmoji && !recording && (
              <StickerPanel
                uid={currentUid}
                isAdmin={isAdmin}
                cloud={!isGuest}
                height={stickerPanelHeight}
                nameOf={(uid) => nameOf(uid)}
                legacyMine={myStickers}
                onRemoveLegacy={(key) => setMyStickers((prev) => prev.filter((k) => k !== key))}
                onSend={(key) => void handleSendSticker(key)}
                onMake={() => setMaker({})}
                onEdit={(st) => setMaker({ edit: st })}
                onManage={() => setShowStickerManager(true)}
              />
            )}
          </div>
        </>
      )}

      {maker && (
        <React.Suspense
          fallback={
            <SheetPortal>
              <div className="fixed inset-0 z-[80] flex items-center justify-center bg-[#120A05] text-[14px] font-bold text-[#B9A68A]">
                نفتح صانع الملصقات…
              </div>
            </SheetPortal>
          }
        >
          <StickerMakerLazy
            uid={currentUid}
            isAdmin={isAdmin}
            initialFile={maker.file}
            edit={maker.edit}
            onClose={() => setMaker(null)}
            onSaved={(r, send) => {
              if (send) void handleSendSticker(r.key);
            }}
          />
        </React.Suspense>
      )}

      {showStickerManager && (
        <React.Suspense fallback={null}>
          <StickerManagerLazy
            uid={currentUid}
            isAdmin={isAdmin}
            nameOf={(uid) => nameOf(uid)}
            legacy={myStickers}
            onLegacyMoved={(key) => setMyStickers((prev) => prev.filter((k) => k !== key))}
            onClose={() => setShowStickerManager(false)}
          />
        </React.Suspense>
      )}

      {stickerPreview && (
        <StickerPreview
          value={stickerPreview}
          uid={currentUid}
          isAdmin={isAdmin}
          nameOf={(uid) => nameOf(uid)}
          isFavorite={stickerPrefs.favorites.includes(stickerPreview)}
          onToggleFavorite={isGuest ? undefined : () => toggleFavoriteSticker(currentUid, stickerPreview)}
          onSend={() => {
            void handleSendSticker(stickerPreview);
            setStickerPreview(null);
          }}
          onClose={() => setStickerPreview(null)}
        />
      )}

      {showLocationPicker && (
        <ChunkBoundary compact>
        <React.Suspense fallback={null}>
          <LocationPickerSheet onSend={handleSendLocation} onClose={() => setShowLocationPicker(false)} />
        </React.Suspense>
        </ChunkBoundary>
      )}

      {/* Long-press menu */}
      {actionTarget && (
        <MessageActionsOverlay
          target={{ el: actionTarget.el, isOwn: actionTarget.isOwn }}
          actions={buildActions(actionTarget.msg, actionTarget.isOwn)}
          myReaction={actionTarget.msg.deleted ? undefined : actionTarget.msg.reactions?.[currentUid]}
          onReact={(emoji) => {
            if (!actionTarget.msg.deleted) toggleReaction(actionTarget.msg, emoji);
            closeActions();
          }}
          onClose={closeActions}
        />
      )}

      {/* Forward picker */}
      {forwardMsg && (
        <SheetPortal>
          <div
            dir="rtl"
            className="chat-fade-in fixed inset-0 z-[60] flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center sm:p-4"
            style={CHAT_FONT}
            onClick={() => setForwardMsg(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className={`w-full rounded-t-[26px] border border-[#D4AF37]/30 bg-[#1E130C] px-4 pt-3 shadow-2xl sm:max-w-md sm:rounded-[26px] ${SHEET_PANEL}`}
            >
              <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-[#D4AF37]/30" />
              <h3 className="mb-1 text-[17px] font-extrabold text-[#D4AF37]">حوّلها لـ...</h3>
              <p className="mb-3 truncate text-[12.5px] text-[#B9A68A]">
                {getPreviewLabel(forwardMsg.type, forwardMsg.text, forwardMsg.fileName)}
              </p>
              <div className="space-y-1.5">
                <button
                  type="button"
                  onClick={() => forwardTo(forwardMsg, 'group')}
                  className="flex min-h-[56px] w-full items-center gap-3 rounded-2xl bg-[#2B1D13] px-3 text-right active:bg-[#352418]"
                >
                  <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[#D4AF37]/15">
                    <UsersThree weight="duotone" color={GOLD} className="h-6 w-6" />
                  </span>
                  <span className="text-[15px] font-extrabold text-[#F1E6D4]">سوالف الربع</span>
                </button>
                {!isGuest &&
                  approvedPeers.map((peer) => (
                    <button
                      key={peer.uid}
                      type="button"
                      onClick={() => forwardTo(forwardMsg, peer)}
                      className="flex min-h-[56px] w-full items-center gap-3 rounded-2xl bg-[#2B1D13] px-3 text-right active:bg-[#352418]"
                    >
                      <FaceCircle
                        uid={peer.uid}
                        avatarKey={peer.avatarKey}
                        name={peer.displayName}
                        size={40}
                        offline={peer.presence !== 'online'}
                      />
                      <span className="text-[15px] font-bold text-[#F1E6D4]">{peer.displayName}</span>
                    </button>
                  ))}
              </div>
            </div>
          </div>
        </SheetPortal>
      )}

      {showPollComposer && <PollComposer onCancel={() => setShowPollComposer(false)} onPublish={publishPoll} />}

      {/* Who reacted, and with what (tap the reaction pill) */}
      {reactMsg && (() => {
        const live = feedMessages.find((m) => m.id === reactMsg.id) || reactMsg;
        const entries = Object.entries(live.reactions || {});
        const mine = live.reactions?.[currentUid];
        return (
          <SheetPortal>
            <div
              dir="rtl"
              className="chat-fade-in fixed inset-0 z-[60] flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center sm:p-4"
              style={CHAT_FONT}
              onClick={() => setReactMsg(null)}
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className={`w-full rounded-t-[26px] border border-[#D4AF37]/30 bg-[#1E130C] px-4 pt-3 shadow-2xl sm:max-w-md sm:rounded-[26px] ${SHEET_PANEL}`}
              >
                <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-[#D4AF37]/30" />
                <h3 className="text-[17px] font-extrabold text-[#D4AF37]">التفاعلات ({toArabicDigits(entries.length)})</h3>
                <div className="mt-2 divide-y divide-white/5">
                  {entries.length === 0 && <p className="py-3 text-[13px] text-[#8E7963]">ما أحد تفاعل للحين</p>}
                  {entries.map(([uid, em]) => {
                    const m = memberByUid.get(uid);
                    const me = uid === currentUid;
                    return (
                      <div key={uid} className="flex items-center justify-between gap-3 py-2">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <FaceCircle uid={uid} avatarKey={m?.avatarKey || 'svg:5'} name={m?.displayName || ''} size={36} />
                          <span className="truncate text-[14.5px] font-bold text-[#F1E6D4]">{me ? 'إنت' : m?.displayName || 'ضيف'}</span>
                        </div>
                        <span className="text-[22px] leading-none">{em}</span>
                      </div>
                    );
                  })}
                </div>
                {!live.deleted && (
                  <div className="mt-3 flex items-center justify-between gap-1 rounded-2xl border border-[#D4AF37]/20 bg-[#140C07] px-2 py-1.5">
                    {QUICK_REACTIONS.map((em) => (
                      <button
                        key={em}
                        type="button"
                        onClick={() => {
                          toggleReaction(live, em);
                          setReactMsg(null);
                        }}
                        aria-label={mine === em ? 'شيل تفاعلي' : `تفاعل ${em}`}
                        className={`flex h-10 w-10 items-center justify-center rounded-full text-[22px] active:scale-90 ${mine === em ? 'bg-[#D4AF37]/25' : ''}`}
                      >
                        {em}
                      </button>
                    ))}
                  </div>
                )}
                <div className="h-3" />
              </div>
            </div>
          </SheetPortal>
        );
      })()}

      {/* Message info: who read it and when */}
      {infoMsg && (
        <SheetPortal>
          <div
            dir="rtl"
            className="chat-fade-in fixed inset-0 z-[60] flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center sm:p-4"
            style={CHAT_FONT}
            onClick={() => setInfoMsg(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className={`w-full rounded-t-[26px] border border-[#D4AF37]/30 bg-[#1E130C] px-4 pt-3 shadow-2xl sm:max-w-md sm:rounded-[26px] ${SHEET_PANEL}`}
            >
              <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-[#D4AF37]/30" />
              <h3 className="text-[17px] font-extrabold text-[#D4AF37]">معلومات الرسالة</h3>
              <p className="mt-1 truncate text-[13px] text-[#F1E6D4]/80">
                {infoMsg.deleted
                  ? 'انحذفت هالرسالة'
                  : getPreviewLabel(infoMsg.type, infoMsg.text, infoMsg.fileName)}
              </p>
              <p className="mt-1 text-[12px] text-[#B9A68A]">
                انرسلت {dayLabel(tsToDate(infoMsg.createdAt))} {formatTimeArabic(infoMsg.createdAt)}
                {infoMsg.editedAt ? ` · انعدلت ${formatTimeArabic(infoMsg.editedAt)}` : ''}
              </p>

              {(() => {
                const readers = readersOf(infoMsg);
                const pending =
                  mode === 'group'
                    ? approvedPeers.filter((m) => !readers.includes(m.uid))
                    : activePeer && !readers.includes(activePeer.uid)
                      ? [activePeer]
                      : [];
                const row = (uid: string, name: string, avatarKey: string, sub: string, read: boolean) => (
                  <div key={uid} className="flex items-center justify-between gap-3 py-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <FaceCircle uid={uid} avatarKey={avatarKey} name={name} size={36} />
                      <span className="truncate text-[14.5px] font-bold text-[#F1E6D4]">{name}</span>
                    </div>
                    <span
                      className={`inline-flex shrink-0 items-center gap-1 text-[12px] tabular-nums ${
                        read ? 'text-[#7FD3FF]' : 'text-[#B9A68A]'
                      }`}
                    >
                      {read && <Checks weight="bold" className="h-4 w-4" />}
                      {sub}
                    </span>
                  </div>
                );
                return (
                  <>
                    <p className="mt-4 text-[12.5px] font-extrabold text-[#B9A68A]">
                      قراها ({toArabicDigits(readers.length)})
                    </p>
                    <div className="divide-y divide-white/5">
                      {readers.length === 0 && (
                        <p className="py-3 text-[13px] text-[#8E7963]">ما أحد قراها للحين</p>
                      )}
                      {readers.map((uid) => {
                        const m = memberByUid.get(uid);
                        const at = infoMsg.readAt?.[uid];
                        // The hub keeps when each member last caught up: exact for the message they stopped at.
                        const mark = hubMarks.get(uid);
                        const exact =
                          !at && mark && infoMsg.createdAt && mark.m === tsToDate(infoMsg.createdAt).getTime() && mark.w
                            ? new Date(mark.w)
                            : null;
                        return row(
                          uid,
                          m?.displayName || 'ضيف',
                          m?.avatarKey || 'svg:5',
                          at
                            ? `${dayLabel(at.toDate())} ${formatTimeArabic(at)}`
                            : exact
                              ? `${dayLabel(exact)} ${formatTimeArabic(exact)}`
                              : 'قراها',
                          true
                        );
                      })}
                    </div>
                    {pending.length > 0 && (
                      <>
                        <p className="mt-4 text-[12.5px] font-extrabold text-[#B9A68A]">
                          ما قراها للحين ({toArabicDigits(pending.length)})
                        </p>
                        <div className="divide-y divide-white/5">
                          {pending.map((m) => row(m.uid, m.displayName, m.avatarKey, '—', false))}
                        </div>
                      </>
                    )}
                  </>
                );
              })()}
            </div>
          </div>
        </SheetPortal>
      )}

      {/* Confirm delete for everyone */}
      {confirmDeleteMsg && (
        <SheetPortal>
          <div
            dir="rtl"
            className="chat-fade-in fixed inset-0 z-[60] flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center sm:p-4"
            style={CHAT_FONT}
            onClick={() => setConfirmDeleteMsg(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className={`w-full rounded-t-[26px] border border-[#D4AF37]/30 bg-[#1E130C] px-4 pt-5 text-center shadow-2xl sm:max-w-sm sm:rounded-[26px] ${SHEET_PANEL}`}
            >
              <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-red-500/15">
                <Trash weight="duotone" color="#FF8A80" className="h-6 w-6" />
              </span>
              <h3 className="mt-3 text-[17px] font-extrabold text-[#F1E6D4]">تحذفها عند الكل؟</h3>
              <p className="mt-1 text-[13px] text-[#B9A68A]">
                بتطلع للكل «انحذفت هالرسالة» وما تقدر ترجعها.
              </p>
              <div className="mt-5 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmDeleteMsg(null)}
                  className="h-12 rounded-2xl bg-[#2B1D13] text-[15px] font-bold text-[#F1E6D4]"
                >
                  لا، خلها
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const m = confirmDeleteMsg;
                    setConfirmDeleteMsg(null);
                    deleteForEveryone(m);
                  }}
                  className="h-12 rounded-2xl bg-[#8F2D2D] text-[15px] font-extrabold text-white"
                >
                  إيه، احذفها
                </button>
              </div>
            </div>
          </div>
        </SheetPortal>
      )}

      {showSearch && (
        <ChatSearch
          key={activeThreadId || 'group'}
          title={inPrivateThread && livePeer ? `سوالف ${livePeer.displayName}` : 'سوالف الديوانية'}
          messages={allHere}
          ready={savedHere !== null}
          hidden={hiddenSet}
          loadOlder={() => loadOlderForSheet(100)}
          reachedAt={
            olderForSheet.thread === (activeThreadId || 'group') && olderForSheet.list[0]?.createdAt
              ? olderForSheet.list[0].createdAt.toMillis()
              : null
          }
          onJump={(id) => {
            setShowSearch(false);
            // Not among the latest ones: the chat opens there, at the message itself.
            if (displayedMessages.some((m) => m.id === id)) setPast(null);
            else openPastAt(id);
            // Not at the bottom any more: the closing keyboard must not pull the feed back down.
            stickToBottomRef.current = false;
            setPendingScrollId(id);
          }}
          nameOf={(uid, saved) => (uid === currentUid ? 'أنت' : nameOf(uid, saved))}
          onClose={() => setShowSearch(false)}
        />
      )}

      {/* Favourites */}
      {showMediaSheet && (
        <ChatMediaSheet
          title={`الوسائط والروابط والملفات · ${inPrivateThread && livePeer ? livePeer.displayName : 'الديوانية'}`}
          messages={[
            ...(olderForSheet.thread === (activeThreadId || 'group') ? olderForSheet.list : []),
            ...displayedMessages,
          ]}
          nameOf={(uid, saved) => nameOf(uid, saved)}
          onClose={() => setShowMediaSheet(false)}
          onOpenMedia={(m) => {
            setShowMediaSheet(false);
            if (m.type === 'image') {
              void fetchMediaDataUrl(m.mediaId).then((src) => src && openViewer(m, 'image', src));
            } else {
              openViewer(m, 'video');
            }
          }}
          onOpenFile={(m) => void openFileMessage(m)}
          onLoadOlder={() => loadOlderForSheet()}
        />
      )}

      {showStarred && (
        <SheetPortal>
          <div
            dir="rtl"
            className="chat-fade-in fixed inset-0 z-[60] flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center sm:p-4"
            style={CHAT_FONT}
            onClick={() => setShowStarred(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className={`w-full rounded-t-[26px] border border-[#D4AF37]/30 bg-[#1E130C] px-4 pt-3 shadow-2xl sm:max-w-md sm:rounded-[26px] ${SHEET_PANEL}`}
            >
              <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-[#D4AF37]/30" />
              <h3 className="mb-3 flex items-center gap-2 text-[17px] font-extrabold text-[#D4AF37]">
                <Star weight="duotone" className="h-5 w-5" />
                الرسائل المفضلة
              </h3>
              {Object.keys(starred).length === 0 && (
                <p className="py-8 text-center text-[13.5px] text-[#8E7963]">
                  ما عندك مفضلة للحين. اضغط مطوّل على أي رسالة واختر «حفظ بالمفضلة».
                </p>
              )}
              <div className="space-y-1.5">
                {Object.entries(starred)
                  .sort((a, b) => b[1].createdAtMs - a[1].createdAtMs)
                  .map(([id, entry]) => (
                    <div key={id} className="flex items-center gap-2 rounded-2xl bg-[#2B1D13] px-3 py-2">
                      <button
                        type="button"
                        onClick={() => {
                          setShowStarred(false);
                          if (entry.threadId === 'group') {
                            openGroup();
                          } else {
                            const peer = members.find((m) => m.uid === entry.peerUid);
                            if (!peer || isGuest) {
                              showToast('ما نقدر نفتح هالسالفة');
                              return;
                            }
                            openPeer(peer);
                          }
                          setPendingScrollId(id);
                        }}
                        className="min-w-0 flex-1 text-right"
                      >
                        <span className="block text-[12px] font-extrabold text-[#D4AF37]">
                          {nameOf(entry.senderUid, entry.senderName)}
                          <span className="font-medium text-[#B9A68A]">
                            {' · '}
                            {dayLabel(new Date(entry.createdAtMs))}
                          </span>
                        </span>
                        <span className="block truncate text-[14px] text-[#F1E6D4]">{entry.preview}</span>
                      </button>
                      <button
                        type="button"
                        aria-label="شيل من المفضلة"
                        onClick={() =>
                          setStarred((prev) => {
                            const next = { ...prev };
                            delete next[id];
                            return next;
                          })
                        }
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full active:bg-white/10"
                      >
                        <X weight="bold" className="h-4 w-4 text-[#B9A68A]" />
                      </button>
                    </div>
                  ))}
              </div>
            </div>
          </div>
        </SheetPortal>
      )}

      {/* Full-screen photo / video */}
      {viewer && <MediaViewer item={viewer} onClose={() => setViewer(null)} onToast={showToast} />}
      {gallery && (
        <ImageGallery
          items={gallery.items}
          startIndex={gallery.start}
          onClose={() => setGallery(null)}
          onToast={showToast}
          onReply={(id) => {
            const m = visibleMessages.find((x) => x.id === id);
            if (m) startReplyTo(m);
          }}
        />
      )}

      {/* Toast */}
      {toast && (
        <SheetPortal>
          <div
            className="pointer-events-none fixed inset-x-0 z-[90] flex justify-center"
            style={{ bottom: 'calc(env(safe-area-inset-bottom) + 150px)', ...CHAT_FONT }}
          >
            <span className="chat-pop-in rounded-full border border-[#D4AF37]/30 bg-[#2B1D13]/95 px-4 py-2 text-[14px] font-bold text-[#F1E6D4] shadow-[0_8px_24px_rgba(0,0,0,0.5)] backdrop-blur-md">
              {toast}
            </span>
          </div>
        </SheetPortal>
      )}
    </div>
  );
};
