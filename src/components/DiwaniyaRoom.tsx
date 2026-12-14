import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BOT_MEMBER, botAsleep } from '../bot/bot';
import { BotSeat } from '../bot/BotSeat';
import { DiwaniyaAmbience } from './DiwaniyaAmbience';
import { useDiwaniyaMood } from '../diwaniya/season';
import { useHubLights } from '../realtime/hub';
import {
  Bell,
  CalendarHeart,
  ChatCircleDots,
  GearSix,
  ChatsCircle,
  Check,
  Coffee,
  Copy,
  Crown,
  FilmStrip,
  House,
  Link as LinkIcon,
  MapPin,
  Paperclip,
  PencilSimple,
  Phone,
  ShieldCheck,
  SignOut,
  SpeakerHigh,
  UserCircle,
  MapTrifold,
  UserPlus,
  Users,
  VideoCamera,
  X,
} from '@phosphor-icons/react';
import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebaseConfig';
import {
  CanonicalStatusLocation,
  CharacterId,
  ChatMessage,
  DIWANIYA_CHARACTERS,
  DIWANIYA_ROOM_BG,
  DiwaniyaCharacterSlot,
  FamilyEvent,
  GUEST_SEAT_COORDS,
  GuestSession,
  JamiaCollection,
  Member,
  STATUS_OPTIONS,
  getStatusMeta,
} from '../types/diwaniya';
import { DiwaniyaClock } from './DiwaniyaClock';
import { DiwaniyaTV } from './DiwaniyaTV';
import { FloorObjects } from './floor/FloorObjects';
import { formatRelativeArabic, formatTimeArabic, isTodayIso } from '../utils/arabicTime';
import { markManualStatus, useAreaName, useLocationSharing } from '../utils/LocationSharing';
import { gatheringLabel } from '../utils/memberLocations';
import { LocationSettingsSection } from './LocationSettingsSection';
import { createSafeId, fetchMediaDataUrl } from '../utils/media';
import { getPreloadedCharAspects } from '../utils/preloadAssets';
import { buildMemberByCharacterId } from '../utils/seating';
import { lightHaptic } from '../utils/chatLocal';
import { CharacterAvatar } from './CharacterAvatar';
import { StatusPhosphorIcon, StickerPhosphorIcon } from './DiwaniyaIcons';
import { StickerView } from '../stickers/StickerView';
import { PWAInstallButton } from './PWABanner';
import { SHEET_PANEL, SheetPortal } from './SheetPortal';
import { useCalls } from '../calls/CallProvider';
import { StoriesStrip } from '../stories/StoriesStrip';
import { useStories } from '../stories/StoriesProvider';
import { useMemberMenu } from './MemberActionSheet';
import { NotificationSettings } from './NotificationSettings';
import { NameEditSheet, SavedToast } from './NameEditSheet';
import { useMemberNames } from '../utils/memberNames';
import { toArabicDigits } from '../utils/memberLocations';
import { FamilyTreeViewLazy as FamilyTreeView } from '../lazyParts';
import { ChunkBoundary } from '../utils/lazyChunk';
import { DiwaniyaCat } from './DiwaniyaCat';
import { BakhoorSmoke, Mabkhara } from './DiwaniyaBakhoor';
import { pollEnded } from './Poll';

const ROOM_ASPECT_RATIO = 1080 / 2341;
const BUBBLE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const BUBBLE_FADE_MS = 900;

interface DiwaniyaRoomProps {
  currentUid: string;
  currentMember: Member | null;
  currentGuest: GuestSession | null;
  isAdmin: boolean;
  isGuest: boolean;
  members: Member[];
  guestSessions: GuestSession[];
  groupMessages?: ChatMessage[];
  events: FamilyEvent[];
  collections?: JamiaCollection[];
  onOpenEvent?: (eventId: string | null) => void;
  onNavigateJamia?: () => void;
  onStartPrivateChat: (targetMember: Member) => void;
  onOpenGroupChat: () => void;
  onNavigateEvents: () => void;
  onOpenMap?: () => void;
  onOpenAdminPanel: () => void;
  onSignOut: () => void;
  assetsReady?: boolean;
  /** Who's on the live hub now (null = unknown): «بوت عبدالعزيز» sleeps at night when nobody else is. */
  onlineUids?: string[] | null;
}

interface SelectedSeatInfo {
  slot: DiwaniyaCharacterSlot;
  member: Member | null;
}

interface ActiveBubbleItem {
  key: string;
  message: ChatMessage;
  sentAtMs: number;
  centerX: number;
  headTopPct: number;
  isFading: boolean;
}

function formatDurationShort(sec: number): string {
  const safe = Math.max(0, Math.round(sec || 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function isEmojiOrStickerOnly(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('sticker:')) return true;
  const hasPictographic = /\p{Extended_Pictographic}/u.test(trimmed);
  if (!hasPictographic) return false;
  const stripped = trimmed.replace(
    /[\p{Extended_Pictographic}\uFE0F\u200D\u{1F3FB}-\u{1F3FF}\s]/gu,
    ''
  );
  return stripped.length === 0;
}

const BubbleImageThumb: React.FC<{ mediaId: string }> = ({ mediaId }) => {
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (!mediaId) return;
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
    return (
      <div className="h-[60px] w-[60px] rounded-xl bg-[#E9DFD3] animate-pulse" />
    );
  }

  return (
    <img
      draggable={false}
      src={src}
      alt="صورة"
      decoding="async"
      referrerPolicy="no-referrer"
      className="h-[60px] w-[60px] rounded-xl object-cover border border-black/10"
    />
  );
};

const SeatedGuestSilhouette: React.FC<{
  online: boolean;
  name: string;
}> = ({ online, name }) => (
  <svg
    viewBox="0 0 180 210"
    className={`w-full h-auto block diwaniya-char-img ${
      online ? 'diwaniya-char-online' : 'diwaniya-char-offline'
    }`}
    style={
      online
        ? { animationDuration: '3.7s', animationDelay: '0.9s' }
        : undefined
    }
    role="img"
    aria-label={`الضيف ${name}`}
  >
    <defs>
      <linearGradient id="guestThobe" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#F5EFE6" />
        <stop offset="100%" stopColor="#DDD0BE" />
      </linearGradient>
      <linearGradient id="guestBisht" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#3B2518" />
        <stop offset="100%" stopColor="#23140B" />
      </linearGradient>
    </defs>
    <path
      d="M22 182 C20 154, 48 140, 92 140 C138 140, 162 156, 158 184 C154 202, 128 206, 90 206 C50 206, 24 200, 22 182 Z"
      fill="url(#guestThobe)"
    />
    <path
      d="M42 158 C44 106, 62 90, 92 90 C124 90, 142 106, 144 158 Z"
      fill="url(#guestThobe)"
    />
    <path
      d="M42 158 C44 106, 64 90, 82 90 L76 164 L36 168 Z"
      fill="url(#guestBisht)"
    />
    <path
      d="M144 158 C142 106, 122 90, 106 90 L114 164 L152 168 Z"
      fill="url(#guestBisht)"
    />
    <path d="M80 94 L75 162 M108 94 L114 162" stroke="#D4AF37" strokeWidth="3" />
    <rect x="78" y="72" width="24" height="22" rx="8" fill="#D59E74" />
    <path
      d="M52 54 C50 18, 130 18, 128 54 L138 118 L44 114 Z"
      fill="#FBF6EF"
      stroke="#9B2226"
      strokeWidth="2.5"
      strokeDasharray="5 3"
    />
    <ellipse cx="88" cy="56" rx="22" ry="26" fill="#DDA87E" />
    <path d="M62 34 C66 20, 110 20, 114 34 Z" fill="#FFFFFF" />
    <ellipse cx="88" cy="27" rx="23" ry="5.5" fill="#181210" stroke="#D4AF37" strokeWidth="1" />
    <path
      d="M66 60 C68 77, 77 83, 88 83 C99 83, 108 77, 110 60 C106 68, 98 72, 88 72 C78 72, 70 68, 66 60 Z"
      fill="#231914"
    />
    <circle cx="79" cy="54" r="2.7" fill="#1B120D" />
    <circle cx="96" cy="54" r="2.7" fill="#1B120D" />
    <path d="M74 47 Q79 45 83 47" stroke="#231914" strokeWidth="2.3" fill="none" strokeLinecap="round" />
    <path d="M92 47 Q96 45 101 47" stroke="#231914" strokeWidth="2.3" fill="none" strokeLinecap="round" />
    <path d="M81 67 Q88 71 94 67" stroke="#FFFDF9" strokeWidth="2.2" fill="none" strokeLinecap="round" />
    <circle cx="64" cy="144" r="9" fill="#DDA87E" />
    <rect x="52" y="132" width="12" height="16" rx="3" fill="#A16207" stroke="#F3D98B" strokeWidth="1.4" />
  </svg>
);

/** Activity card: "🔥 ٣ من الربع مجتمعين الحين قرب …". */
const GatheringFeedCard: React.FC<{
  count: number;
  center: { lat: number; lng: number };
  onOpen?: () => void;
}> = ({ count, center, onOpen }) => {
  const area = useAreaName(center.lat, center.lng);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="pointer-events-auto w-full flex items-center justify-between gap-2 rounded-2xl border border-[#D4AF37]/45 bg-gradient-to-l from-[#5A1A12]/90 to-[#140C07]/85 px-3.5 py-2.5 text-right backdrop-blur-md shadow-lg"
    >
      <span className="min-w-0 text-xs font-extrabold leading-snug text-[#FFF1D0]">
        {gatheringLabel(count, area)}
      </span>
      <MapTrifold weight="duotone" className="h-5 w-5 shrink-0 text-[#D4AF37]" />
    </button>
  );
};

/** First name only on the seat labels («ضاري الامير» → «ضاري»): «الامير» is everyone's. */
const seatFirstName = (name: string) => name.trim().split(/\s+/)[0] || name;

/** Seat labels nudged sideways (% of the seat's width) so they clear their neighbours. Only the label moves. */
const SEAT_LABEL_SHIFT_PCT: Partial<Record<string, number>> = { eisa: 28, saqr: 26, mishari: -24 };

/**
 * Seat labels that still overlap after shortening: the higher one is lifted just above the other.
 * Measured on the page (names and seat sizes vary), runs before paint so nothing jumps.
 */
function unstackSeatLabels() {
  const els = Array.from(document.querySelectorAll<HTMLElement>('[data-seat-label]'));
  els.forEach((el) => (el.style.transform = 'translate(-50%, 0px)'));
  // (the sideways nudge is in `left`, so lifting only touches the vertical)
  const items = els
    .map((el) => ({ el, r: el.getBoundingClientRect() }))
    .filter((x) => x.r.width > 0)
    .sort((a, b) => b.r.bottom - a.r.bottom);
  const placed: { left: number; right: number; top: number; bottom: number }[] = [];
  for (const { el, r } of items) {
    let top = r.top;
    const h = r.height;
    for (let pass = 0; pass < 6; pass++) {
      const hit = placed.find((p) => r.left < p.right + 2 && r.right > p.left - 2 && top < p.bottom + 1 && top + h > p.top - 1);
      if (!hit) break;
      top = hit.top - h - 2;
    }
    const lift = Math.round(r.top - top);
    if (lift > 0) el.style.transform = `translate(-50%, -${lift}px)`;
    placed.push({ left: r.left, right: r.right, top, bottom: top + h });
  }
}

export const DiwaniyaRoom: React.FC<DiwaniyaRoomProps> = ({
  currentUid,
  currentMember,
  currentGuest,
  isAdmin,
  isGuest,
  members,
  guestSessions,
  onlineUids = null,
  groupMessages = [],
  events,
  collections = [],
  onOpenEvent,
  onNavigateJamia,
  onStartPrivateChat,
  onOpenGroupChat,
  onNavigateEvents,
  onOpenMap,
  onOpenAdminPanel,
  onSignOut,
  assetsReady = true,
}) => {
  const names = useMemberNames();
  const [selectedSeat, setSelectedSeat] = useState<SelectedSeatInfo | null>(null);
  const calls = useCalls();
  const stories = useStories();
  const memberMenu = useMemberMenu();
  const majlisUids = useMemo(
    () => new Set(calls.majlisParticipants.map((p) => p.uid)),
    [calls.majlisParticipants]
  );

  /* Stories strip placement: it sits under the toolbar and must stay above the heads
     of the back row; if it would cover one, the whole room shifts down just enough. */
  const headerRef = useRef<HTMLElement | null>(null);
  const [headerBottom, setHeaderBottom] = useState(56);
  const [viewport, setViewport] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  useEffect(() => {
    const measure = () => {
      setViewport({ w: window.innerWidth, h: window.innerHeight });
      const el = headerRef.current;
      if (el) {
        const row = el.lastElementChild as HTMLElement | null;
        setHeaderBottom(Math.round((row || el).getBoundingClientRect().bottom));
      }
    };
    measure();
    window.addEventListener('resize', measure);
    window.visualViewport?.addEventListener('resize', measure);
    const ro = typeof ResizeObserver !== 'undefined' && headerRef.current ? new ResizeObserver(measure) : null;
    if (ro && headerRef.current) ro.observe(headerRef.current);
    return () => {
      window.removeEventListener('resize', measure);
      window.visualViewport?.removeEventListener('resize', measure);
      ro?.disconnect();
    };
  }, []);
  const STRIP_HEIGHT = 82;
  const [showStatusPicker, setShowStatusPicker] = useState(false);
  const [selectedGuest, setSelectedGuest] = useState<GuestSession | null>(null);

  // Toolbar sheets
  const [showContactsSheet, setShowContactsSheet] = useState(false);
  const [showAlertsSheet, setShowAlertsSheet] = useState(false);
  const [showProfileSheet, setShowProfileSheet] = useState(false);
  /** «نسب الإمارة» (members only, not guests). */
  const [showFamily, setShowFamily] = useState(false);
  const [showNameEdit, setShowNameEdit] = useState(false);
  const [nameToast, setNameToast] = useState(false);
  useEffect(() => {
    if (!nameToast) return;
    const t = window.setTimeout(() => setNameToast(false), 2200);
    return () => window.clearTimeout(t);
  }, [nameToast]);

  // Exact height ratio per character image to anchor speech bubbles right above name/status pill
  const [charAspectById, setCharAspectById] = useState<Record<string, number>>(() =>
    getPreloadedCharAspects()
  );
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const mood = useDiwaniyaMood();
  const lights = useHubLights();
  // Keep the seat labels from sitting on each other (every render: names, seats and sizes change).
  useLayoutEffect(() => {
    unstackSeatLabels();
  });
  useEffect(() => {
    const onResize = () => unstackSeatLabels();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const showStoriesStrip = stories.enabled && !isGuest;
  const roomShiftPx = useMemo(() => {
    if (!showStoriesStrip) return 0;
    const roomW = Math.max(viewport.w, (viewport.h * 1080) / 2341);
    const roomH = (roomW * 2341) / 1080;
    const backRow: CharacterId[] = ['mishari', 'eisa', 'azeez', 'dhari'];
    let minTop = Infinity;
    for (const char of DIWANIYA_CHARACTERS) {
      if (!backRow.includes(char.id)) continue;
      const ratio = charAspectById[char.id] ?? 1.25;
      const headTopPct = char.feetYPct - char.widthPct * ratio * ROOM_ASPECT_RATIO;
      // Name/status pill sits ~22px above the head.
      minTop = Math.min(minTop, (roomH * headTopPct) / 100 - 24);
    }
    const stripBottom = headerBottom + STRIP_HEIGHT + 4;
    return Math.max(0, Math.ceil(stripBottom - minTop));
  }, [showStoriesStrip, viewport, charAspectById, headerBottom]);

  // Members gathering together (3+ within 150 m for 10+ minutes), from the map.
  const { gatherings } = useLocationSharing();

  // Guest invite modal
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [generatedLink, setGeneratedLink] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);
  const [inviteBusy, setInviteBusy] = useState(false);

  const [linkingBusy, setLinkingBusy] = useState(false);

  const approvedMembers = useMemo(
    () =>
      members
        .filter((m) => m.approvalStatus === 'approved')
        .sort((a, b) => a.seatOrder - b.seatOrder),
    [members]
  );

  const memberByCharacterId = useMemo(
    () => buildMemberByCharacterId(approvedMembers),
    [approvedMembers]
  );

  const activeGuest = useMemo(() => {
    return guestSessions.find((g) => g.expiresAtMs > nowMs) || null;
  }, [guestSessions, nowMs]);

  const todayEvents = useMemo(
    () => events.filter((ev) => isTodayIso(ev.dateTimeIso)),
    [events]
  );

  const onlineCount = useMemo(() => {
    let count = 0;
    for (const char of DIWANIYA_CHARACTERS) {
      const m = memberByCharacterId.get(char.id);
      if (m && m.presence === 'online') count += 1;
    }
    if (activeGuest && activeGuest.presence === 'online') count += 1;
    return count;
  }, [memberByCharacterId, activeGuest]);


  // Build map of each sender's latest group message
  const latestMessageByUid = useMemo(() => {
    const map = new Map<string, { msg: ChatMessage; sentAtMs: number }>();
    for (const msg of groupMessages) {
      if (msg.type === 'system') continue;
      const sentAtMs = msg.createdAt ? msg.createdAt.toMillis() : Date.now();
      const prev = map.get(msg.senderUid);
      if (!prev || sentAtMs >= prev.sentAtMs) {
        map.set(msg.senderUid, { msg, sentAtMs });
      }
    }
    return map;
  }, [groupMessages]);

  // Refresh clock smoothly whenever bubbles are within 10-minute lifecycle
  useEffect(() => {
    if (latestMessageByUid.size === 0) return;
    const currentNow = Date.now();
    // Only catch up when the clock is stale: setting it on every run (nowMs is a dependency)
    // made this effect re-run itself without end while any message was on screen.
    if (currentNow - nowMs > 1000) setNowMs(currentNow);

    let nextWakeMs = 30000;
    latestMessageByUid.forEach(({ sentAtMs }) => {
      const fadeAt = sentAtMs + BUBBLE_TTL_MS - BUBBLE_FADE_MS;
      const expireAt = sentAtMs + BUBBLE_TTL_MS;
      if (fadeAt > currentNow) {
        nextWakeMs = Math.min(nextWakeMs, fadeAt - currentNow + 30);
      } else if (expireAt > currentNow) {
        nextWakeMs = Math.min(nextWakeMs, expireAt - currentNow + 30);
      }
    });

    const timer = window.setTimeout(() => {
      setNowMs(Date.now());
    }, Math.max(250, nextWakeMs));

    return () => window.clearTimeout(timer);
  }, [latestMessageByUid, nowMs]);

  // Compute active comic speech bubbles for seated characters (+ guest seat)
  const activeBubbles = useMemo(() => {
    const list: ActiveBubbleItem[] = [];

    for (const char of DIWANIYA_CHARACTERS) {
      const linkedMember = memberByCharacterId.get(char.id);
      if (!linkedMember) continue;
      const latest = latestMessageByUid.get(linkedMember.uid);
      if (!latest) continue;

      const ageMs = nowMs - latest.sentAtMs;
      if (ageMs >= BUBBLE_TTL_MS) continue;

      const imgRatio = charAspectById[char.id] ?? 1.25;
      const charHeightPct = char.widthPct * imgRatio * ROOM_ASPECT_RATIO;
      const headTopPct = char.feetYPct - charHeightPct;

      list.push({
        key: `${char.id}-${latest.msg.id}`,
        message: latest.msg,
        sentAtMs: latest.sentAtMs,
        centerX: char.leftPct + char.widthPct / 2,
        headTopPct,
        isFading: ageMs >= BUBBLE_TTL_MS - BUBBLE_FADE_MS,
      });
    }

    if (activeGuest) {
      const latest = latestMessageByUid.get(activeGuest.uid);
      if (latest) {
        const ageMs = nowMs - latest.sentAtMs;
        if (ageMs < BUBBLE_TTL_MS) {
          const guestHeightPct =
            GUEST_SEAT_COORDS.widthPct * (210 / 180) * ROOM_ASPECT_RATIO;
          list.push({
            key: `guest-${latest.msg.id}`,
            message: latest.msg,
            sentAtMs: latest.sentAtMs,
            centerX: GUEST_SEAT_COORDS.leftPct + GUEST_SEAT_COORDS.widthPct / 2,
            headTopPct: GUEST_SEAT_COORDS.feetYPct - guestHeightPct,
            isFading: ageMs >= BUBBLE_TTL_MS - BUBBLE_FADE_MS,
          });
        }
      }
    }

    // Sort oldest -> newest so newest renders last with highest z-index
    list.sort((a, b) => a.sentAtMs - b.sentAtMs);
    return list;
  }, [memberByCharacterId, activeGuest, latestMessageByUid, nowMs, charAspectById]);

  /**
   * A reaction in the group chat pops up over the head of whoever reacted (👍 over أمير…), rises and
   * fades in 3 seconds. Found by comparing the group messages we already listen to: no Firebase.
   */
  const [reactionPops, setReactionPops] = useState<{ id: string; uid: string; emoji: string }[]>([]);
  const seenReactionsRef = useRef<Map<string, Record<string, string>> | null>(null);
  useEffect(() => {
    const prev = seenReactionsRef.current;
    const next = new Map<string, Record<string, string>>();
    const fresh: { id: string; uid: string; emoji: string }[] = [];
    for (const msg of groupMessages) {
      const now = msg.reactions || {};
      next.set(msg.id, now);
      const before = prev?.get(msg.id);
      if (!prev || !before) continue;
      for (const [uid, emoji] of Object.entries(now)) {
        if (before[uid] !== emoji) fresh.push({ id: `${msg.id}-${uid}-${emoji}-${Date.now()}`, uid, emoji });
      }
    }
    seenReactionsRef.current = next;
    if (!fresh.length) return;
    setReactionPops((cur) => [...cur, ...fresh].slice(-8));
    const ids = new Set(fresh.map((f) => f.id));
    window.setTimeout(() => setReactionPops((cur) => cur.filter((p) => !ids.has(p.id))), 3300);
  }, [groupMessages]);

  /** The newest open group poll (it takes the TV until it ends). */
  const [pollTick, setPollTick] = useState(0);
  const openPoll = useMemo(() => {
    const now = Date.now();
    for (let i = groupMessages.length - 1; i >= 0; i--) {
      const m = groupMessages[i];
      if (m.type === 'poll' && m.poll && !m.deleted && !pollEnded(m.poll, now)) return m;
    }
    return null;
    // pollTick: re-check when a timed poll runs out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupMessages, pollTick]);
  useEffect(() => {
    const ends = openPoll?.poll?.endsAt || 0;
    if (!ends) return;
    const t = window.setTimeout(() => setPollTick((n) => n + 1), Math.max(0, ends - Date.now()) + 500);
    return () => window.clearTimeout(t);
  }, [openPoll]);

  /** Where a member's head is in the room (his seat, or the guest seat). */
  const headOf = (uid: string): { x: number; top: number } | null => {
    for (const char of DIWANIYA_CHARACTERS) {
      if (memberByCharacterId.get(char.id)?.uid !== uid) continue;
      const ratio = charAspectById[char.id] ?? 1.25;
      return { x: char.leftPct + char.widthPct / 2, top: char.feetYPct - char.widthPct * ratio * ROOM_ASPECT_RATIO };
    }
    if (activeGuest?.uid === uid) {
      const h = GUEST_SEAT_COORDS.widthPct * (210 / 180) * ROOM_ASPECT_RATIO;
      return { x: GUEST_SEAT_COORDS.leftPct + GUEST_SEAT_COORDS.widthPct / 2, top: GUEST_SEAT_COORDS.feetYPct - h };
    }
    return null;
  };

  useEffect(() => {
    if (!currentMember || isGuest) return;
    const raw = currentMember.statusLocation as string;
    if (raw === 'في البيت' || raw === 'في الدوام' || raw === 'خارج') {
      const meta = getStatusMeta(raw);
      updateDoc(doc(db, 'members', currentUid), {
        statusLocation: meta.value,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
  }, [currentMember, currentUid, isGuest]);

  const handleManualStatus = async (status: CanonicalStatusLocation) => {
    if (!currentMember || isGuest) return;
    try {
      await updateDoc(doc(db, 'members', currentUid), {
        statusLocation: status,
        lastSeen: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `members/${currentUid}`);
    }
  };

  const handleCreateGuestInvite = async () => {
    if (!isAdmin || !currentMember) return;
    setShowInviteModal(true);
    setInviteBusy(true);
    setGeneratedLink('');
    setCopiedLink(false);
    try {
      const inviteId = createSafeId('gst');
      const expiresAtMs = Date.now() + 6 * 60 * 60 * 1000;
      await setDoc(doc(db, 'guestInvites', inviteId), {
        inviteId,
        createdByUid: currentUid,
        createdByName: currentMember.displayName,
        guestUid: '',
        guestName: '',
        seatNumber: 1,
        status: 'open',
        expiresAtMs,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setGeneratedLink(`${window.location.origin}/?guest=${inviteId}`);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'guestInvites');
    } finally {
      setInviteBusy(false);
    }
  };

  const handleCopyInvite = async () => {
    if (!generatedLink) return;
    try {
      await navigator.clipboard.writeText(generatedLink);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      // Clipboard fallback ignored cleanly
    }
  };

  const handleAdminLinkCharacter = async (
    charId: CharacterId,
    targetUid: string
  ) => {
    if (!isAdmin) return;
    setLinkingBusy(true);
    try {
      const charKey = `char:${charId}`;
      const previousOwner = approvedMembers.find(
        (m) => m.avatarKey === charKey && m.uid !== targetUid
      );
      if (previousOwner) {
        await updateDoc(doc(db, 'members', previousOwner.uid), {
          avatarKey: 'svg:1',
          updatedAt: serverTimestamp(),
        });
      }
      if (targetUid) {
        await updateDoc(doc(db, 'members', targetUid), {
          avatarKey: charKey,
          updatedAt: serverTimestamp(),
        });
        const nextMember = approvedMembers.find((m) => m.uid === targetUid) || null;
        if (selectedSeat && selectedSeat.slot.id === charId) {
          setSelectedSeat({
            slot: selectedSeat.slot,
            member: nextMember ? { ...nextMember, avatarKey: charKey } : null,
          });
        }
      } else if (selectedSeat && selectedSeat.slot.id === charId) {
        setSelectedSeat({ slot: selectedSeat.slot, member: null });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, 'members');
    } finally {
      setLinkingBusy(false);
    }
  };

  const handleCharacterTap = (slot: DiwaniyaCharacterSlot, linkedMember: Member | null) => {
    if (!isGuest && linkedMember && linkedMember.uid === currentUid) {
      setShowStatusPicker(true);
      return;
    }
    if (linkedMember) {
      memberMenu.open(linkedMember);
      return;
    }
    setSelectedSeat({ slot, member: linkedMember });
  };

  /* ---------- Long-press on a character: the app's own menu ---------- */

  const [charMenu, setCharMenu] = useState<{
    slot: DiwaniyaCharacterSlot;
    member: Member | null;
    rect: DOMRect;
  } | null>(null);
  const [roomToast, setRoomToast] = useState<string | null>(null);
  const charPressTimerRef = useRef<number | null>(null);
  const charPressOriginRef = useRef<{ x: number; y: number } | null>(null);
  const charSuppressClickRef = useRef(false);

  const showRoomToast = (text: string) => {
    setRoomToast(text);
    window.setTimeout(() => setRoomToast((cur) => (cur === text ? null : cur)), 2000);
  };

  const cancelCharPress = () => {
    if (charPressTimerRef.current) window.clearTimeout(charPressTimerRef.current);
    charPressTimerRef.current = null;
    charPressOriginRef.current = null;
  };

  const openCharMenu = (el: HTMLElement, slot: DiwaniyaCharacterSlot, member: Member | null) => {
    lightHaptic();
    if (member) {
      memberMenu.open(member);
      return;
    }
    setCharMenu({ slot, member, rect: el.getBoundingClientRect() });
  };

  const characterPressHandlers = (slot: DiwaniyaCharacterSlot, member: Member | null) => ({
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      cancelCharPress();
      charSuppressClickRef.current = false;
      const el = e.currentTarget;
      charPressOriginRef.current = { x: e.clientX, y: e.clientY };
      charPressTimerRef.current = window.setTimeout(() => {
        charPressTimerRef.current = null;
        charSuppressClickRef.current = true;
        openCharMenu(el, slot, member);
      }, 450);
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      const o = charPressOriginRef.current;
      if (o && Math.hypot(e.clientX - o.x, e.clientY - o.y) > 10) cancelCharPress();
    },
    onPointerUp: cancelCharPress,
    onPointerLeave: cancelCharPress,
    onPointerCancel: cancelCharPress,
    onClickCapture: (e: React.MouseEvent) => {
      if (charSuppressClickRef.current) {
        charSuppressClickRef.current = false;
        e.preventDefault();
        e.stopPropagation();
      }
    },
    onContextMenu: (e: React.MouseEvent<HTMLElement>) => {
      e.preventDefault();
      cancelCharPress();
      openCharMenu(e.currentTarget, slot, member);
    },
  });

  // Phone numbers live in memberPrivate, which only the member himself and the admin can read.
  const handleCallMember = async (member: Member) => {
    try {
      const snap = await getDoc(doc(db, 'memberPrivate', member.uid));
      const phone = snap.exists() ? String(snap.data().phone || '') : '';
      if (!phone) {
        showRoomToast('رقم جواله مو مسجّل');
        return;
      }
      window.location.href = `tel:${phone.replace(/[^\d+]/g, '')}`;
    } catch {
      showRoomToast('رقم جواله مو متاح لك، راسله خاص');
    }
  };

  const renderBubbleContent = (msg: ChatMessage) => {
    switch (msg.type) {
      case 'voice':
        return (
          <span
            dir="rtl"
            className="inline-flex items-center gap-1.5 text-[11px] sm:text-xs font-extrabold text-[#1A110B] tabular-nums whitespace-nowrap"
          >
            <SpeakerHigh weight="duotone" className="h-4 w-4 text-[#B6891B] shrink-0" />
            <span>{formatDurationShort(msg.voiceDurationSec)}</span>
          </span>
        );
      case 'image':
        return <BubbleImageThumb mediaId={msg.mediaId} />;
      case 'video':
        return (
          <span
            dir="rtl"
            className="inline-flex items-center gap-1.5 text-[11px] sm:text-xs font-extrabold text-[#1A110B] tabular-nums whitespace-nowrap"
          >
            <FilmStrip weight="duotone" className="h-4 w-4 text-[#B6891B] shrink-0" />
            <span>
              {formatDurationShort(msg.videoDurationSec ?? msg.voiceDurationSec ?? 0)}
            </span>
          </span>
        );
      case 'file':
        return (
          <span
            dir="rtl"
            className="inline-flex items-center gap-1.5 max-w-full text-[11px] sm:text-xs font-bold text-[#1A110B]"
          >
            <Paperclip weight="duotone" className="h-4 w-4 text-[#B6891B] shrink-0" />
            <span className="truncate">{msg.fileName || msg.text || 'ملف'}</span>
          </span>
        );
      case 'location':
        return (
          <span
            dir="rtl"
            className="inline-flex items-center gap-1 text-[11px] sm:text-xs font-extrabold text-[#1A110B] whitespace-nowrap"
          >
            <MapPin weight="duotone" className="h-4 w-4 text-[#B6891B] shrink-0" />
            <span>موقع</span>
          </span>
        );
      case 'sticker':
        return (
          <span className="flex items-center justify-center py-0.5">
            {msg.text.startsWith('sticker:') ? (
              <StickerPhosphorIcon
                value={msg.text}
                color="#B6891B"
                className="h-8 w-8"
              />
            ) : (
              <StickerView value={msg.text} size={40} />
            )}
          </span>
        );
      case 'text':
      default: {
        if (isEmojiOrStickerOnly(msg.text)) {
          if (msg.text.trim().startsWith('sticker:')) {
            return (
              <span className="flex items-center justify-center py-0.5">
                <StickerPhosphorIcon
                  value={msg.text.trim()}
                  color="#B6891B"
                  className="h-8 w-8"
                />
              </span>
            );
          }
          return (
            <span className="block text-center text-2xl sm:text-3xl leading-none py-0.5">
              {msg.text.trim()}
            </span>
          );
        }
        return (
          <p
            dir="rtl"
            className="text-[11px] sm:text-xs font-bold leading-snug text-[#1A110B] line-clamp-2 break-words text-right"
          >
            {msg.text}
          </p>
        );
      }
    }
  };

  const renderFloorFeedPreview = (msg: ChatMessage) => {
    switch (msg.type) {
      case 'voice':
        return (
          <span className="inline-flex items-center gap-1 text-[#B9A590]">
            <SpeakerHigh weight="duotone" className="h-3.5 w-3.5 text-[#D4AF37]" />
            <span className="tabular-nums">رسالة صوتية {formatDurationShort(msg.voiceDurationSec)}</span>
          </span>
        );
      case 'image':
        return <span className="text-[#B9A590]">أرسل صورة</span>;
      case 'video':
        return (
          <span className="inline-flex items-center gap-1 text-[#B9A590]">
            <FilmStrip weight="duotone" className="h-3.5 w-3.5 text-[#D4AF37]" />
            <span>مقطع فيديو</span>
          </span>
        );
      case 'file':
        return (
          <span className="inline-flex items-center gap-1 text-[#B9A590] truncate">
            <Paperclip weight="duotone" className="h-3.5 w-3.5 text-[#D4AF37] shrink-0" />
            <span className="truncate">{msg.fileName || 'ملف'}</span>
          </span>
        );
      case 'location':
        return (
          <span className="inline-flex items-center gap-1 text-[#B9A590]">
            <MapPin weight="duotone" className="h-3.5 w-3.5 text-[#D4AF37]" />
            <span>موقع</span>
          </span>
        );
      case 'sticker':
        return (
          <span className="inline-flex items-center gap-1 text-[#B9A590]">
            {msg.text.startsWith('sticker:') ? (
              <StickerPhosphorIcon value={msg.text} className="h-3.5 w-3.5" />
            ) : (
              <span className="text-[12px] leading-none">🎨</span>
            )}
            <span>ملصق</span>
          </span>
        );
      default:
        return <span className="truncate text-[#E8DAC6]">{names.liveMentions(msg.text, msg.mentions)}</span>;
    }
  };

  const myDisplayName = currentMember?.displayName || currentGuest?.guestName || 'ضيف';
  /** A message's sender as currently named (the admin may have renamed him). */
  const nameOf = (uid: string, stored: string) => names.getFirstName(uid, stored);

  return (
    <div
      className={`fixed inset-0 overflow-hidden bg-[#140C07] select-none transition-opacity duration-500 ${
        assetsReady ? 'opacity-100' : 'opacity-0'
      }`}
    >
      {/* FULL-SCREEN FIXED DIWANIYA ROOM BOX (1080/2341, width max(100vw, 100dvh * 1080 / 2341), centered horizontally, aligned to top) */}
      <div
        dir="ltr"
        style={{
          aspectRatio: '1080 / 2341',
          width: 'max(100vw, calc(100dvh * 1080 / 2341))',
          left: '50%',
          top: roomShiftPx,
          transform: 'translateX(-50%)',
          transition: 'top 0.3s ease',
        }}
        className="absolute select-none"
      >
        {/* Full-bleed Room Background */}
        <img
          draggable={false}
          src={DIWANIYA_ROOM_BG}
          alt="مجلس ديوانية الإمارة"
          decoding="async"
          referrerPolicy="no-referrer"
          className="block h-full w-full object-cover pointer-events-none"
        />

        {/* Time of day and the Islamic year: light, the window, Ramadan and Eid (drawn in code) */}
        <DiwaniyaAmbience mood={mood} lightsOff={lights.off} />

        {/* Live wall clock (Baghdad time) and the TV, above the background, under everyone */}
        <DiwaniyaClock />
        <DiwaniyaTV members={members} visible={assetsReady} lightsOff={lights.off} poll={openPoll} onOpenPoll={onOpenGroupChat} />

        {/* The two portraits on the back wall open «نسب الإمارة» (measured on diwaniya_bg.webp 1080×2341) */}
        {!isGuest &&
          currentMember?.approvalStatus === 'approved' &&
          [
            { x: 265, w: 158 },
            { x: 670, w: 158 },
          ].map((f) => (
            <button
              key={f.x}
              type="button"
              aria-label="نسب الإمارة"
              onClick={() => {
                lightHaptic();
                setShowFamily(true);
              }}
              className="chat-no-callout absolute rounded-[3px] focus:outline-none active:bg-[#D4AF37]/15"
              style={{
                left: `${(f.x / 1080) * 100}%`,
                top: `${(560 / 2341) * 100}%`,
                width: `${(f.w / 1080) * 100}%`,
                height: `${(213 / 2341) * 100}%`,
              }}
            />
          ))}

        {/* The majlis floor: prayer times, next event, notices, the جمعية box… */}
        <FloorObjects
          currentUid={currentUid}
          currentMember={currentMember}
          isAdmin={isAdmin}
          isGuest={isGuest}
          members={members}
          events={events}
          collections={collections}
          onOpenEvent={(id) => (onOpenEvent ? onOpenEvent(id) : onNavigateEvents())}
          onCreateEvent={() => (onOpenEvent ? onOpenEvent(null) : onNavigateEvents())}
          onNavigateJamia={() => onNavigateJamia?.()}
          roomShiftPx={roomShiftPx}
          raised={lights.off || mood.phase !== 'day'}
        />

        {/* المبخرة between the dalla tray and the head of the majlis (hold it to bakhoor the room) */}
        <Mabkhara raised={lights.off || mood.phase !== 'day'} onPress={() => lightHaptic()} />


        {/* 9 Family Member Characters in exact back-to-front order */}
        {DIWANIYA_CHARACTERS.map((char) => {
          const linkedMember = memberByCharacterId.get(char.id) || null;
          const isOnline = Boolean(linkedMember && linkedMember.presence === 'online');
          const isSelf = Boolean(linkedMember && linkedMember.uid === currentUid);
          const labelName = linkedMember ? linkedMember.displayName : char.name;

          return (
            <button
              key={char.id}
              type="button"
              onClick={() => handleCharacterTap(char, linkedMember)}
              {...characterPressHandlers(char, linkedMember)}
              aria-label={labelName}
              style={{
                left: `${char.leftPct}%`,
                width: `${char.widthPct}%`,
                top: `${char.feetYPct}%`,
                transform: 'translateY(-100%)',
              }}
              className="chat-no-callout group absolute cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37] rounded-xl"
            >
              {/* Name & status pill directly above character's head */}
              <div
                dir="rtl"
                data-seat-label=""
                style={{
                  transition: 'opacity 0.6s ease, border-color 0.6s ease',
                  transform: 'translate(-50%, 0px)',
                  left: `${50 + (SEAT_LABEL_SHIFT_PCT[char.id] || 0)}%`,
                }}
                className={`pointer-events-none absolute -top-[18px] sm:-top-6 z-20 inline-flex items-center gap-[3px] rounded-full px-1.5 py-[1px] ${isSelf ? 'text-[8px] sm:text-[9.5px]' : 'text-[8.5px] sm:text-[10px]'} font-bold leading-tight whitespace-nowrap shadow-md backdrop-blur-sm ${
                  isSelf
                    ? 'border border-[#D4AF37]/80 bg-[#140C07]/95 text-[#F3D98B]'
                    : isOnline
                      ? 'border border-[#D4AF37]/30 bg-[#140C07]/90 text-[#F7EFE4]'
                      : 'border border-white/10 bg-[#120A06]/70 text-[#B9A590] opacity-65'
                }`}
              >
                {linkedMember && (
                  <StatusPhosphorIcon
                    status={linkedMember.statusLocation}
                    className="h-2.5 w-2.5 shrink-0"
                  />
                )}
                <span className="max-w-[58px] sm:max-w-[72px] truncate">
                  {seatFirstName(labelName)}
                </span>
                {linkedMember && majlisUids.has(linkedMember.uid) && (
                  <span aria-label="بالمجلس الصوتي" className="text-[10px] leading-none">🎙</span>
                )}
              </div>

              {/* Soft dark elliptical floor shadow underneath the seated character */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute left-1/2 -translate-x-1/2 bottom-[1%] w-[90%] h-[11%] rounded-full"
                style={{
                  background:
                    'radial-gradient(ellipse at center, rgba(10, 6, 3, 0.72) 0%, rgba(10, 6, 3, 0.32) 55%, transparent 80%)',
                }}
              />

              {/* Cutout Character Image */}
              <img
                src={char.imageSrc}
                alt={labelName}
                decoding="async"
                referrerPolicy="no-referrer"
                draggable={false}
                onLoad={(e) => {
                  const img = e.currentTarget;
                  if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                    const ratio = img.naturalHeight / img.naturalWidth;
                    setCharAspectById((prev) =>
                      prev[char.id] === ratio
                        ? prev
                        : { ...prev, [char.id]: ratio }
                    );
                  }
                }}
                style={
                  isOnline
                    ? {
                        animationDuration: `${char.breathDurationSec}s`,
                        animationDelay: `${char.breathDelaySec}s`,
                      }
                    : undefined
                }
                className={`relative z-10 block w-full h-auto diwaniya-char-img ${
                  isOnline ? 'diwaniya-char-online' : 'diwaniya-char-offline'
                }`}
              />
            </button>
          );
        })}

        {/* FRONT-RIGHT GUEST SEAT (left 77.5%, width 19%, feetY 56.33%) */}
        {activeGuest ? (
          <button
            type="button"
            onClick={() => setSelectedGuest(activeGuest)}
            aria-label={`ضيف: ${activeGuest.guestName}`}
            style={{
              left: `${GUEST_SEAT_COORDS.leftPct}%`,
              width: `${GUEST_SEAT_COORDS.widthPct}%`,
              top: `${GUEST_SEAT_COORDS.feetYPct}%`,
              transform: 'translateY(-100%)',
            }}
            className="group absolute cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37] rounded-xl"
          >
            <div
              dir="rtl"
              data-seat-label=""
              style={{ transition: 'opacity 0.6s ease', transform: 'translate(-50%, 0px)' }}
              className={`pointer-events-none absolute -top-5 sm:-top-6 left-1/2 -translate-x-1/2 z-20 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[9px] sm:text-[10.5px] font-bold leading-tight whitespace-nowrap shadow-md backdrop-blur-sm ${
                activeGuest.uid === currentUid
                  ? 'border border-[#D4AF37] bg-[#140C07]/95 text-[#F3D98B]'
                  : activeGuest.presence === 'online'
                    ? 'border border-[#D4AF37]/35 bg-[#140C07]/90 text-[#F7EFE4]'
                    : 'border border-white/10 bg-[#120A06]/70 text-[#B9A590] opacity-65'
              }`}
            >
              <Coffee weight="duotone" className="h-3 w-3 text-[#D4AF37]" />
              <span>ضيف</span>
            </div>

            <div
              aria-hidden="true"
              className="pointer-events-none absolute left-1/2 -translate-x-1/2 bottom-[1%] w-[90%] h-[11%] rounded-full"
              style={{
                background:
                  'radial-gradient(ellipse at center, rgba(10, 6, 3, 0.72) 0%, rgba(10, 6, 3, 0.32) 55%, transparent 80%)',
              }}
            />

            <SeatedGuestSilhouette
              online={activeGuest.presence === 'online'}
              name={activeGuest.guestName}
            />
          </button>
        ) : (
          <>
          {!isGuest && (
            <BotSeat
              asleep={botAsleep(onlineUids, currentUid, nowMs)}
              lightsOff={lights.off}
              onlineUids={onlineUids}
              currentUid={currentUid}
              members={members}
              onOpen={() => onStartPrivateChat(BOT_MEMBER)}
              style={{
                left: `${GUEST_SEAT_COORDS.leftPct}%`,
                width: `${GUEST_SEAT_COORDS.widthPct}%`,
                top: `${GUEST_SEAT_COORDS.feetYPct}%`,
                transform: 'translateY(-100%)',
              }}
              labelClass={`pointer-events-none absolute -top-[18px] sm:-top-6 left-1/2 z-20 inline-flex items-center gap-[3px] rounded-full px-1.5 py-[1px] text-[8.5px] sm:text-[10px] font-bold leading-tight whitespace-nowrap shadow-md backdrop-blur-sm ${
                botAsleep(onlineUids, currentUid, nowMs)
                  ? 'border border-white/10 bg-[#120A06]/70 text-[#B9A590] opacity-75'
                  : 'border border-[#D4AF37]/35 bg-[#140C07]/90 text-[#F7EFE4]'
              }`}
            />
          )}
          {isAdmin && (
            <button
              type="button"
              onClick={handleCreateGuestInvite}
              aria-label="اعزم ضيف للمقعد الأمامي"
              style={{
                left: `${GUEST_SEAT_COORDS.leftPct}%`,
                width: `${GUEST_SEAT_COORDS.widthPct}%`,
                top: `${GUEST_SEAT_COORDS.feetYPct}%`,
                // Under the bot's feet (he sits on the seat until a guest comes).
                transform: isGuest ? 'translateY(-100%)' : 'translateY(2px)',
              }}
              className={`group absolute z-20 flex flex-col items-center cursor-pointer focus:outline-none ${isGuest ? 'justify-end pb-[8%] pt-[12%]' : ''}`}
            >
              <span
                dir="rtl"
                className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-dashed border-[#D4AF37]/65 bg-[#140C07]/85 px-2 py-1 text-[9px] sm:text-[10px] font-bold text-[#F3D98B] shadow-lg group-hover:bg-[#2A1B12] group-active:scale-95 transition-transform"
              >
                <UserPlus weight="duotone" className="h-3.5 w-3.5 text-[#D4AF37] shrink-0" />
                <span>اعزم ضيف</span>
              </span>
            </button>
          )}
          </>
        )}

        {/* قطو الديوانية: every 10 minutes he walks in front of أمير and in front of the bot (after the seats, under the speech bubbles) */}
        <DiwaniyaCat />

        {/* Bakhoor smoke: a thin thread always, thick and spreading while someone holds the mabkhara */}
        <BakhoorSmoke />

        {/* COMIC-STYLE SPEECH BUBBLES OVERLAY (sorted oldest -> newest so newest sits on top) */}
        {activeBubbles.map((bubble, idx) => {
          let newerNearbyCount = 0;
          for (let j = idx + 1; j < activeBubbles.length; j += 1) {
            const newer = activeBubbles[j];
            if (
              Math.abs(bubble.centerX - newer.centerX) < 34 &&
              Math.abs(bubble.headTopPct - newer.headTopPct) < 18
            ) {
              newerNearbyCount += 1;
            }
          }

          const overlapScale =
            newerNearbyCount > 0 ? Math.max(0.84, 1 - newerNearbyCount * 0.06) : 1;
          const overlapOpacity = bubble.isFading
            ? 0
            : newerNearbyCount > 0
              ? Math.max(0.72, 1 - newerNearbyCount * 0.12)
              : 1;

          const anchorBias =
            bubble.centerX <= 22 ? 20 : bubble.centerX >= 78 ? 80 : 50;

          return (
            <div
              key={bubble.key}
              style={{
                left: `${bubble.centerX}%`,
                top: `calc(${bubble.headTopPct}% - 30px)`,
                maxWidth: '40%',
                zIndex: 30 + idx,
                transform: `translate(-${anchorBias}%, -100%) scale(${overlapScale})`,
                transformOrigin: `${anchorBias}% bottom`,
                opacity: overlapOpacity,
                transition: 'opacity 0.8s ease, transform 0.35s ease',
              }}
              className="absolute pointer-events-auto"
            >
              <button
                type="button"
                onClick={onOpenGroupChat}
                aria-label="افتح السوالف"
                className="comic-bubble-pop relative block w-full rounded-2xl bg-white px-2.5 py-1.5 text-[#1A110B] shadow-[0_6px_18px_rgba(0,0,0,0.45)] border border-black/10 hover:brightness-[0.98] active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37]"
              >
                {renderBubbleContent(bubble.message)}
                <span
                  aria-hidden="true"
                  style={{ left: `${anchorBias}%` }}
                  className="pointer-events-none absolute -bottom-1.5 -translate-x-1/2 h-3 w-3 rotate-45 bg-white border-r border-b border-black/10"
                />
              </button>
            </div>
          );
        })}

        {/* Reactions popping over the head of whoever reacted */}
        {reactionPops.map((p) => {
          const head = headOf(p.uid);
          if (!head) return null;
          return (
            <div
              key={p.id}
              aria-hidden="true"
              className="reaction-rise pointer-events-none absolute z-[60] flex h-9 w-9 items-center justify-center rounded-full border border-[#D4AF37]/60 bg-[#1E130C]/90 text-[20px] shadow-[0_4px_12px_rgba(0,0,0,0.5)]"
              style={{ left: `${head.x}%`, top: `${head.top}%` }}
            >
              {p.emoji}
            </div>
          );
        })}
      </div>

      {/* TRANSPARENT FLOATING TOP TOOLBAR */}
      <header
        ref={headerRef}
        dir="rtl"
        className="fixed top-0 left-0 right-0 z-30 pt-safe px-3 py-2 bg-gradient-to-b from-black/70 via-black/30 to-transparent pointer-events-none"
      >
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-2">
          {/* Right side: Crown "الإمارة" + Online count pill */}
          <div className="pointer-events-auto flex items-center gap-2 min-w-0">
            <div className="inline-flex items-center gap-1.5">
              <Crown weight="duotone" className="h-5 w-5 text-[#D4AF37] shrink-0" />
              <span className="font-display text-base sm:text-lg font-extrabold text-[#F3D98B] drop-shadow whitespace-nowrap">
                الإمارة
              </span>
            </div>

            <button
              type="button"
              onClick={() => setShowContactsSheet(true)}
              aria-label="الربع في الديوانية"
              className="inline-flex items-center gap-1 rounded-full border border-[#D4AF37]/35 bg-[#140C07]/65 px-2.5 py-1 text-[11px] font-bold text-[#F7EFE4] backdrop-blur-md tabular-nums whitespace-nowrap active:scale-95"
            >
              <Users weight="duotone" className="h-3.5 w-3.5 text-[#D4AF37] shrink-0" />
              <span>{onlineCount} متواجد</span>
            </button>
          </div>

          {/* Left side: House status, Phone, Bell, UserCircle حسابي */}
          <div className="pointer-events-auto flex items-center gap-1.5 shrink-0">
            {!isGuest && currentMember && (
              <button
                type="button"
                onClick={() => setShowStatusPicker(true)}
                aria-label="حالتي بالمجلس"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full border border-[#D4AF37]/30 bg-[#140C07]/65 backdrop-blur-md hover:border-[#D4AF37]/70 active:scale-95 transition-transform"
              >
                <House weight="duotone" className="h-5 w-5 text-[#D4AF37]" />
              </button>
            )}

            <button
              type="button"
              onClick={() => (isGuest ? setShowContactsSheet(true) : calls.openMajlis())}
              aria-label={isGuest ? 'تواصل سريع مع الربع' : 'المجلس الصوتي'}
              className={`relative min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full border backdrop-blur-md active:scale-95 transition-transform ${
                calls.inMajlis
                  ? 'border-[#3DDC84]/70 bg-[#0F2A1B]/80'
                  : 'border-[#D4AF37]/30 bg-[#140C07]/65 hover:border-[#D4AF37]/70'
              }`}
            >
              <Phone weight="duotone" className={`h-5 w-5 ${calls.inMajlis ? 'text-[#3DDC84]' : 'text-[#D4AF37]'}`} />
              {!isGuest && calls.majlisParticipants.length > 0 && (
                <span className="absolute -top-1 -left-1 flex h-[17px] min-w-[17px] items-center justify-center rounded-full bg-[#3DDC84] px-1 text-[10px] font-extrabold text-[#0C1A11] ring-2 ring-[#140C07]">
                  {toArabicDigits(calls.majlisParticipants.length)}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setShowAlertsSheet(true)}
              aria-label="التنبيهات"
              className="relative min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full border border-[#D4AF37]/30 bg-[#140C07]/65 backdrop-blur-md hover:border-[#D4AF37]/70 active:scale-95 transition-transform"
            >
              <Bell weight="duotone" className="h-5 w-5 text-[#D4AF37]" />
              {todayEvents.length > 0 && (
                <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-[#D4AF37]" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setShowProfileSheet(true)}
              aria-label="حسابي"
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-full border border-[#D4AF37]/35 bg-[#140C07]/70 px-2.5 backdrop-blur-md text-xs font-bold text-[#F3D98B] hover:border-[#D4AF37] active:scale-95 transition-transform whitespace-nowrap"
            >
              <UserCircle weight="duotone" className="h-5 w-5 text-[#D4AF37] shrink-0" />
              <span>حسابي</span>
            </button>
          </div>
        </div>
        {!isGuest && calls.majlisParticipants.length > 0 && (
          <div className="pointer-events-auto mx-auto mt-1 flex max-w-2xl justify-start">
            <button
              type="button"
              onClick={calls.openMajlis}
              className="inline-flex items-center gap-1 rounded-full border border-[#3DDC84]/40 bg-[#0F2A1B]/70 px-2.5 py-0.5 text-[11px] font-bold text-[#C9F5DA] backdrop-blur-md"
            >
              🎙 بالمجلس الصوتي: {toArabicDigits(calls.majlisParticipants.length)}
            </button>
          </div>
        )}
      </header>

      {showStoriesStrip && (
        <div
          className="fixed left-0 right-0 z-[25] pointer-events-auto"
          style={{
            top: headerBottom,
            background: 'linear-gradient(to bottom, rgba(0,0,0,0.45), rgba(0,0,0,0.12) 70%, transparent)',
          }}
        >
          <StoriesStrip
            currentUid={currentUid}
            myName={myDisplayName}
            myAvatarKey={currentMember?.avatarKey || 'svg:5'}
            variant="room"
            className="mx-auto max-w-2xl py-1.5"
          />
        </div>
      )}

      {/* ACTIVITY FEED CARDS ON THE FLOOR (above bottom navigation) */}
      <div
        dir="rtl"
        className="above-bottom-nav fixed left-0 right-0 z-20 px-3 pointer-events-none"
      >
        <div className="mx-auto max-w-md space-y-1.5">
          {!isGuest &&
            gatherings.slice(0, 1).map((g) => (
              <GatheringFeedCard
                key={g.key}
                count={g.uids.length}
                center={g.center}
                onOpen={onOpenMap}
              />
            ))}


        </div>
      </div>

      {/* STATUS PICKER BOTTOM SHEET */}
      {showStatusPicker && !isGuest && currentMember && (
        <SheetPortal>
        <div
          dir="rtl"
          className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setShowStatusPicker(false)}
        >
          <div
            className={`w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl border border-[#D4AF37]/35 bg-[#1E130C] p-5 shadow-2xl space-y-4 ${SHEET_PANEL}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto h-1.5 w-10 rounded-full bg-[#D4AF37]/30 sm:hidden" />

            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display text-lg font-extrabold text-[#F3D98B]">
                  وش علومك الحين؟
                </h3>
                <p className="text-xs text-[#B9A590]">
                  اختر وضعك الحين أو خلّه يتحدث لحاله من موقعك
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowStatusPicker(false)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#B9A590] hover:text-white"
                aria-label="إغلاق"
              >
                <X weight="duotone" className="h-5 w-5 text-[#D4AF37]" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {STATUS_OPTIONS.map((opt) => {
                const currentMeta = getStatusMeta(currentMember.statusLocation);
                const active = currentMeta.value === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={async () => {
                      markManualStatus(currentUid);
                      await handleManualStatus(opt.value);
                      setShowStatusPicker(false);
                    }}
                    className={`min-h-[48px] flex items-center justify-start gap-2.5 rounded-2xl border px-3.5 text-sm font-bold transition-colors ${
                      active
                        ? 'border-[#D4AF37] bg-[#8B1E1E] text-[#FFF8EB] shadow-md'
                        : 'border-[#D4AF37]/20 bg-[#140C07] text-[#F7EFE4] hover:border-[#D4AF37]/50'
                    }`}
                  >
                    <StatusPhosphorIcon
                      iconKey={opt.iconKey}
                      color={active ? '#F3D98B' : '#D4AF37'}
                      className="h-5 w-5 shrink-0"
                    />
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>

            <p className="flex items-start gap-1.5 rounded-2xl border border-[#D4AF37]/20 bg-[#140C07]/80 p-3 text-[11.5px] leading-relaxed text-[#B9A590]">
              <MapPin weight="duotone" className="mt-0.5 h-4 w-4 shrink-0 text-[#D4AF37]" />
              <span>
                حالتك تتغير لحالها لما تكون بالبيت أو بالدوام أو بالطريق. اللي تختاره بيدك نتركه ساعة.
                احفظ بيتك ودوامك من «حسابي» ← مشاركة الموقع.
              </span>
            </p>
          </div>
        </div>
        </SheetPortal>
      )}

      {/* QUICK CONTACTS SHEET (Phone Button) */}
      {showContactsSheet && (
        <SheetPortal>
        <div
          dir="rtl"
          className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setShowContactsSheet(false)}
        >
          <div
            className={`w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl border border-[#D4AF37]/35 bg-[#1E130C] p-5 shadow-2xl space-y-4 ${SHEET_PANEL}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto h-1.5 w-10 rounded-full bg-[#D4AF37]/30 sm:hidden" />
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Phone weight="duotone" className="h-5 w-5 text-[#D4AF37]" />
                <h3 className="font-display text-lg font-extrabold text-[#F3D98B]">
                  الربع في الديوانية
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowContactsSheet(false)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#B9A590]"
                aria-label="إغلاق"
              >
                <X weight="duotone" className="h-5 w-5 text-[#D4AF37]" />
              </button>
            </div>

            {isAdmin && (
              <button
                type="button"
                onClick={() => {
                  setShowContactsSheet(false);
                  handleCreateGuestInvite();
                }}
                className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-2xl border border-[#D4AF37]/40 bg-[#140C07] text-xs font-bold text-[#F3D98B]"
              >
                <UserPlus weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
                <span>اعزم ضيف للمقعد الأمامي</span>
              </button>
            )}

            <div className="space-y-2">
              {approvedMembers
                .filter((m) => m.uid !== currentUid)
                .map((m) => {
                  const meta = getStatusMeta(m.statusLocation);
                  return (
                    <button
                      key={m.uid}
                      type="button"
                      disabled={isGuest}
                      onClick={() => {
                        setShowContactsSheet(false);
                        onStartPrivateChat(m);
                      }}
                      className="w-full min-h-[56px] flex items-center justify-between gap-3 rounded-2xl border border-[#D4AF37]/20 bg-[#140C07] px-3.5 py-2.5 text-right hover:border-[#D4AF37]/50 disabled:opacity-60"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <CharacterAvatar
                          uid={m.uid}
                          avatarKey={m.avatarKey}
                          name={m.displayName}
                          offline={m.presence !== 'online'}
                          sizeClass="h-11 w-11"
                        />
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-[#F7EFE4] truncate">
                            {m.displayName}
                          </p>
                          <p className="flex items-center gap-1 text-[11px] text-[#B9A590]">
                            <StatusPhosphorIcon iconKey={meta.iconKey} className="h-3.5 w-3.5" />
                            <span>{meta.label}</span>
                            <span>·</span>
                            <span>
                              {m.presence === 'online'
                                ? 'متواجد الحين'
                                : formatRelativeArabic(m.lastSeen)}
                            </span>
                          </p>
                        </div>
                      </div>
                      {!isGuest && (
                        <ChatsCircle weight="duotone" className="h-5 w-5 text-[#D4AF37] shrink-0" />
                      )}
                    </button>
                  );
                })}
            </div>
          </div>
        </div>
        </SheetPortal>
      )}

      {/* ALERTS & ACTIVITY SHEET (Bell Button) */}
      {showAlertsSheet && (
        <SheetPortal>
        <div
          dir="rtl"
          className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setShowAlertsSheet(false)}
        >
          <div
            className={`w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl border border-[#D4AF37]/35 bg-[#1E130C] p-5 shadow-2xl space-y-4 ${SHEET_PANEL}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto h-1.5 w-10 rounded-full bg-[#D4AF37]/30 sm:hidden" />
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Bell weight="duotone" className="h-5 w-5 text-[#D4AF37]" />
                <h3 className="font-display text-lg font-extrabold text-[#F3D98B]">
                  أخبار الديوانية والتنبيهات
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowAlertsSheet(false)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#B9A590]"
                aria-label="إغلاق"
              >
                <X weight="duotone" className="h-5 w-5 text-[#D4AF37]" />
              </button>
            </div>

            {!isGuest && gatherings.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-bold text-[#F3D98B]">تجمعات الربع</p>
                {gatherings.map((g) => (
                  <GatheringFeedCard
                    key={g.key}
                    count={g.uids.length}
                    center={g.center}
                    onOpen={() => {
                      setShowAlertsSheet(false);
                      onOpenMap?.();
                    }}
                  />
                ))}
              </div>
            )}

            {todayEvents.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-bold text-[#F3D98B]">مناسبات اليوم</p>
                {todayEvents.map((ev) => (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => {
                      setShowAlertsSheet(false);
                      onNavigateEvents();
                    }}
                    className="w-full flex items-center justify-between gap-2 rounded-2xl border border-[#D4AF37]/40 bg-[#8B1E1E]/35 px-3.5 py-3 text-right"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-[#F7EFE4] truncate">{ev.title}</p>
                      <p className="text-xs text-[#B9A590] truncate">{ev.place}</p>
                    </div>
                    <CalendarHeart weight="duotone" className="h-5 w-5 text-[#D4AF37] shrink-0" />
                  </button>
                ))}
              </div>
            )}

            <div className="space-y-2">
              <p className="text-xs font-bold text-[#F3D98B]">آخر السوالف</p>
              {groupMessages.filter((m) => m.type !== 'system').slice(0, 5).map((msg) => (
                <button
                  key={msg.id}
                  type="button"
                  onClick={() => {
                    setShowAlertsSheet(false);
                    onOpenGroupChat();
                  }}
                  className="w-full flex items-center justify-between gap-2 rounded-2xl border border-[#D4AF37]/15 bg-[#140C07] px-3.5 py-2.5 text-right"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-[#F3D98B]">
                      {nameOf(msg.senderUid, msg.senderName)} ·{' '}
                      <span className="font-normal text-[#B9A590]">
                        {formatRelativeArabic(msg.createdAt)}
                      </span>
                    </p>
                    <div className="mt-0.5 text-xs truncate">
                      {renderFloorFeedPreview(msg)}
                    </div>
                  </div>
                  <ChatsCircle weight="duotone" className="h-4 w-4 text-[#D4AF37] shrink-0" />
                </button>
              ))}
              {groupMessages.length === 0 && todayEvents.length === 0 && gatherings.length === 0 && (
                <p className="py-6 text-center text-xs text-[#B9A590]">
                  ما فيه تنبيهات جديدة الحين.
                </p>
              )}
            </div>
          </div>
        </div>
        </SheetPortal>
      )}

      {/* MY ACCOUNT SHEET ("حسابي" — Status, Add to Home Screen, Admin Panel for Admin only, Logout) */}
      {showNameEdit && currentMember && (
        <NameEditSheet
          member={currentMember}
          self
          onClose={() => setShowNameEdit(false)}
          onSaved={() => setNameToast(true)}
        />
      )}
      {nameToast && <SavedToast text="انحفظ" />}

      <ChunkBoundary compact>
      <React.Suspense fallback={null}>
      {showFamily && (
        <FamilyTreeView
          currentUid={currentUid}
          isAdmin={isAdmin}
          members={approvedMembers}
          onClose={() => setShowFamily(false)}
          onStartPrivateChat={onStartPrivateChat}
        />
      )}
      </React.Suspense>
      </ChunkBoundary>

      {showProfileSheet && (
        <SheetPortal>
        <div
          dir="rtl"
          className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setShowProfileSheet(false)}
        >
          <div
            className={`w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl border border-[#D4AF37]/35 bg-[#1E130C] p-6 shadow-2xl space-y-5 ${SHEET_PANEL}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto h-1.5 w-10 rounded-full bg-[#D4AF37]/30 sm:hidden" />

            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3.5">
                <CharacterAvatar
                  uid={currentMember?.uid}
                  avatarKey={currentMember?.avatarKey || 'svg:5'}
                  name={myDisplayName}
                  sizeClass="h-16 w-16"
                />
                <div>
                  <h3 className="font-display text-lg font-extrabold text-[#F7EFE4]">
                    {myDisplayName}
                  </h3>
                  <p className="mt-0.5 flex items-center gap-1 text-xs font-bold text-[#D4AF37]">
                    {isAdmin ? (
                      <>
                        <Crown weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
                        <span>مدير الديوانية</span>
                      </>
                    ) : isGuest ? (
                      <>
                        <Coffee weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
                        <span>ضيف بالمجلس</span>
                      </>
                    ) : (
                      <span>عضو بالديوانية</span>
                    )}
                  </p>
                  {currentMember && (
                    <p className="mt-1 flex items-center gap-1 text-xs text-[#B9A590]">
                      <StatusPhosphorIcon
                        status={currentMember.statusLocation}
                        className="h-3.5 w-3.5"
                      />
                      <span>{getStatusMeta(currentMember.statusLocation).label}</span>
                    </p>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowProfileSheet(false)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#B9A590]"
                aria-label="إغلاق"
              >
                <X weight="duotone" className="h-5 w-5 text-[#D4AF37]" />
              </button>
            </div>

            <div className="space-y-2.5">
              {!isGuest && currentMember?.approvalStatus === 'approved' && (
                <button
                  type="button"
                  onClick={() => {
                    setShowProfileSheet(false);
                    setShowNameEdit(true);
                  }}
                  className="w-full min-h-[46px] flex items-center justify-center gap-2 rounded-2xl border border-[#D4AF37]/30 bg-[#140C07] px-4 text-xs font-bold text-[#F7EFE4] hover:border-[#D4AF37]"
                >
                  <PencilSimple weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
                  <span>عدّل اسمي</span>
                </button>
              )}

              {!isGuest && currentMember?.approvalStatus === 'approved' && (
                <button
                  type="button"
                  onClick={() => {
                    setShowProfileSheet(false);
                    setShowFamily(true);
                  }}
                  className="w-full min-h-[46px] flex items-center justify-center gap-2 rounded-2xl border border-[#D4AF37]/30 bg-[#140C07] px-4 text-xs font-bold text-[#F7EFE4] hover:border-[#D4AF37]"
                >
                  <Crown weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
                  <span>نسب الإمارة</span>
                </button>
              )}

              {!isGuest && currentMember && (
                <button
                  type="button"
                  onClick={() => {
                    setShowProfileSheet(false);
                    setShowStatusPicker(true);
                  }}
                  className="w-full min-h-[46px] flex items-center justify-center gap-2 rounded-2xl border border-[#D4AF37]/30 bg-[#140C07] px-4 text-xs font-bold text-[#F7EFE4] hover:border-[#D4AF37]"
                >
                  <House weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
                  <span>تحديث وضعي</span>
                </button>
              )}

              {!isGuest && currentMember && (
                <LocationSettingsSection
                  onAnchorSaved={(kind) =>
                    handleManualStatus(kind === 'home' ? 'بالبيت' : 'بالدوام')
                  }
                />
              )}

              {!isGuest && currentMember && <NotificationSettings uid={currentUid} />}

              {/* Add to Home Screen moved inside حسابي */}
              <PWAInstallButton inProfile />

              {/* Admin Panel inside حسابي — visible to Admin ONLY */}
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    setShowProfileSheet(false);
                    onOpenAdminPanel();
                  }}
                  className="w-full min-h-[46px] flex items-center justify-center gap-2 rounded-2xl border border-[#D4AF37]/45 bg-[#2A1B12] px-4 text-xs font-extrabold text-[#F3D98B] hover:bg-[#382418]"
                >
                  <ShieldCheck weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
                  <span>إدارة الديوانية والأعضاء</span>
                </button>
              )}

              {/* Logout moved inside حسابي */}
              <button
                type="button"
                onClick={() => {
                  setShowProfileSheet(false);
                  onSignOut();
                }}
                className="w-full min-h-[46px] flex items-center justify-center gap-2 rounded-2xl border border-red-500/35 bg-red-950/40 px-4 text-xs font-bold text-red-200 hover:bg-red-950/60"
              >
                <SignOut weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
                <span>تسجيل الخروج</span>
              </button>
            </div>
          </div>
        </div>
        </SheetPortal>
      )}

      {/* OTHER CHARACTER DETAIL BOTTOM SHEET */}
      {selectedSeat && (
        <SheetPortal>
        <div
          dir="rtl"
          className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setSelectedSeat(null)}
        >
          <div
            className={`w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl border border-[#D4AF37]/35 bg-[#1E130C] p-6 shadow-2xl ${SHEET_PANEL}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-4 h-1.5 w-10 rounded-full bg-[#D4AF37]/30 sm:hidden" />

            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-4">
                <CharacterAvatar
                  avatarKey={`char:${selectedSeat.slot.id}`}
                  name={selectedSeat.member?.displayName || selectedSeat.slot.name}
                  offline={!selectedSeat.member || selectedSeat.member.presence !== 'online'}
                  sizeClass="h-20 w-20"
                />
                <div>
                  <h3 className="font-display text-xl font-extrabold text-[#F7EFE4]">
                    {selectedSeat.member?.displayName || selectedSeat.slot.name}
                  </h3>
                  {selectedSeat.slot.isSadr && (
                    <p className="mt-0.5 text-xs font-semibold text-[#D4AF37]">
                      مقعد الصدر
                    </p>
                  )}

                  {selectedSeat.member ? (
                    <>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-[#F3D98B]">
                        <StatusPhosphorIcon
                          status={selectedSeat.member.statusLocation}
                          className="h-4 w-4"
                        />
                        <span>{getStatusMeta(selectedSeat.member.statusLocation).label}</span>
                      </div>
                      <p className="mt-1 text-xs text-[#B9A590]">
                        {selectedSeat.member.presence === 'online'
                          ? 'متواجد الحين'
                          : `آخر ظهور ${formatRelativeArabic(selectedSeat.member.lastSeen)}`}
                      </p>
                      {selectedSeat.member.presence !== 'online' &&
                        selectedSeat.member.lastSeen && (
                          <p className="mt-0.5 text-[11px] text-[#8E7963]">
                            الساعة {formatTimeArabic(selectedSeat.member.lastSeen)}
                          </p>
                        )}
                    </>
                  ) : (
                    <p className="mt-2 text-xs text-[#B9A590]">
                      ما ارتبط بحساب عضو للحين — يطلع غير متواجد
                    </p>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSelectedSeat(null)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#B9A590] hover:text-white"
                aria-label="إغلاق"
              >
                <X weight="duotone" className="h-5 w-5 text-[#D4AF37]" />
              </button>
            </div>

            <div className="mt-5 space-y-3">
              {!isGuest &&
                selectedSeat.member &&
                selectedSeat.member.uid !== currentUid && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = selectedSeat.member!;
                      setSelectedSeat(null);
                      onStartPrivateChat(target);
                    }}
                    className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#D4AF37] text-sm font-extrabold text-[#1A110B] transition-transform active:scale-[0.98]"
                  >
                    <ChatsCircle weight="duotone" className="h-5 w-5 text-[#1A110B]" />
                    <span>رسالة خاصة</span>
                  </button>
                )}
              {!isGuest &&
                calls.enabled &&
                selectedSeat.member &&
                selectedSeat.member.uid !== currentUid && (
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const target = selectedSeat.member!;
                        setSelectedSeat(null);
                        calls.startCall(target, 'voice');
                      }}
                      className="min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl border border-[#D4AF37]/40 bg-[#140C07] text-sm font-extrabold text-[#F3D98B]"
                    >
                      <Phone weight="duotone" className="h-5 w-5 text-[#D4AF37]" />
                      <span>اتصال صوتي</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const target = selectedSeat.member!;
                        setSelectedSeat(null);
                        calls.startCall(target, 'video');
                      }}
                      className="min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl border border-[#D4AF37]/40 bg-[#140C07] text-sm font-extrabold text-[#F3D98B]"
                    >
                      <VideoCamera weight="duotone" className="h-5 w-5 text-[#D4AF37]" />
                      <span>اتصال فيديو</span>
                    </button>
                  </div>
                )}

              {isAdmin && (
                <div className="rounded-2xl border border-[#D4AF37]/25 bg-[#140C07] p-3 space-y-2">
                  <label className="block text-xs font-bold text-[#F3D98B]">
                    اربط شخصية «{selectedSeat.slot.name}» بحساب عضو:
                  </label>
                  <select
                    disabled={linkingBusy}
                    value={selectedSeat.member?.uid || ''}
                    onChange={(e) =>
                      handleAdminLinkCharacter(selectedSeat.slot.id, e.target.value)
                    }
                    className="w-full min-h-[42px] rounded-xl border border-[#D4AF37]/30 bg-[#1E130C] px-3 text-xs text-[#F7EFE4] focus:border-[#D4AF37] focus:outline-none"
                  >
                    <option value="">غير مربوط (يطلع غير متواجد)</option>
                    {approvedMembers.map((m) => (
                      <option key={m.uid} value={m.uid}>
                        {m.displayName}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          </div>
        </div>
        </SheetPortal>
      )}

      {/* GUEST DETAIL SHEET */}
      {selectedGuest && (
        <SheetPortal>
        <div
          dir="rtl"
          className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          onClick={() => setSelectedGuest(null)}
        >
          <div
            className={`w-full max-w-sm rounded-3xl border border-[#D4AF37]/30 bg-[#1E130C] p-6 text-center ${SHEET_PANEL}`}
            onClick={(e) => e.stopPropagation()}
          >
            <CharacterAvatar
              avatarKey="svg:5"
              name={selectedGuest.guestName}
              offline={selectedGuest.presence !== 'online'}
              sizeClass="mx-auto h-20 w-20"
            />
            <h3 className="mt-3 font-display text-lg font-bold text-[#F7EFE4]">
              {selectedGuest.guestName}
            </h3>
            <p className="mt-1 text-xs text-[#D4AF37]">
              ضيف في المجلس · يدخل الديوانية والسوالف بس
            </p>
            <p className="mt-2 text-xs text-[#B9A590]">
              {selectedGuest.presence === 'online'
                ? 'متواجد الحين بالمجلس'
                : `آخر ظهور ${formatRelativeArabic(selectedGuest.lastSeen)}`}
            </p>
            <button
              type="button"
              onClick={() => setSelectedGuest(null)}
              className="mt-5 w-full min-h-[44px] rounded-xl bg-[#2A1B12] text-xs font-bold text-[#F7EFE4]"
            >
              سكّر
            </button>
          </div>
        </div>
        </SheetPortal>
      )}

      {/* GUEST INVITE LINK GENERATOR SHEET */}
      {showInviteModal && (
        <SheetPortal>
        <div
          dir="rtl"
          className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          onClick={() => setShowInviteModal(false)}
        >
          <div
            className={`w-full max-w-md rounded-3xl border border-[#D4AF37]/35 bg-[#1E130C] p-6 ${SHEET_PANEL}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold text-[#F3D98B]">
                عزيمة ضيف للمجلس
              </h3>
              <button
                type="button"
                onClick={() => setShowInviteModal(false)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#B9A590]"
              >
                <X weight="duotone" className="h-5 w-5 text-[#D4AF37]" />
              </button>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-[#B9A590]">
              ارسل هالرابط المؤقت للضيف. يجلس بالمقعد الأمامي ٦ ساعات ويدخل الديوانية والسوالف بس (بدون الجمعية والمناسبات الخاصة).
            </p>

            {inviteBusy ? (
              <p className="mt-5 text-center text-sm text-[#D4AF37]">
                قاعدين نجهز رابط الضيافة...
              </p>
            ) : (
              <div className="mt-4 space-y-3">
                <div className="flex items-center gap-2 rounded-xl border border-[#D4AF37]/25 bg-[#140C07] p-3">
                  <LinkIcon weight="duotone" className="h-4 w-4 text-[#D4AF37] shrink-0" />
                  <input
                    type="text"
                    readOnly
                    dir="ltr"
                    value={generatedLink}
                    className="w-full bg-transparent text-xs text-[#F7EFE4] focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleCopyInvite}
                  className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#D4AF37] text-sm font-extrabold text-[#1A110B]"
                >
                  {copiedLink ? (
                    <>
                      <Check weight="duotone" className="h-5 w-5 text-[#1A110B]" />
                      <span>تم نسخ الرابط</span>
                    </>
                  ) : (
                    <>
                      <Copy weight="duotone" className="h-5 w-5 text-[#1A110B]" />
                      <span>انسخ رابط العزيمة</span>
                    </>
                  )}
                </button>
              </div>
            )}
          </div>
        </div>
        </SheetPortal>
      )}
      {/* LONG-PRESS CHARACTER MENU (the app's own, never the browser's) */}
      {charMenu && (() => {
        const { slot, member, rect } = charMenu;
        const isSelfSeat = !!member && member.uid === currentUid;
        const close = () => setCharMenu(null);
        const items: { key: string; label: string; icon: React.ReactNode; onSelect: () => void }[] = [];
        const ic = (I: React.ElementType) => (
          <I weight="duotone" color="#D4AF37" className="h-[22px] w-[22px]" />
        );
        items.push({
          key: 'profile',
          label: 'الملف',
          icon: ic(UserCircle),
          onSelect: () => {
            close();
            if (isSelfSeat) setShowProfileSheet(true);
            else setSelectedSeat({ slot, member });
          },
        });
        if (member && !isSelfSeat && !isGuest) {
          items.push({
            key: 'dm',
            label: 'رسالة خاصة',
            icon: ic(ChatCircleDots),
            onSelect: () => {
              close();
              onStartPrivateChat(member);
            },
          });
          items.push({
            key: 'call',
            label: 'اتصال',
            icon: ic(Phone),
            onSelect: () => {
              close();
              handleCallMember(member);
            },
          });
        }
        if (isAdmin) {
          items.push({
            key: 'manage',
            label: 'إدارة العضو',
            icon: ic(GearSix),
            onSelect: () => {
              close();
              if (member) onOpenAdminPanel();
              else setSelectedSeat({ slot, member: null });
            },
          });
        }
        const vh = window.visualViewport?.height ?? window.innerHeight;
        const vw = window.visualViewport?.width ?? window.innerWidth;
        const cardW = 240;
        const cardH = 76 + items.length * 48;
        const top = Math.min(Math.max(rect.top + rect.height * 0.3, 16), vh - cardH - 24);
        const left = Math.min(Math.max(rect.left + rect.width / 2 - cardW / 2, 12), vw - cardW - 12);
        return (
          <SheetPortal>
            <div
              dir="rtl"
              className="fixed inset-0 z-[70]"
              onClick={close}
              onContextMenu={(e) => e.preventDefault()}
            >
              <div className="chat-fade-in absolute inset-0 bg-black/55 backdrop-blur-[3px]" />
              <div
                onClick={(e) => e.stopPropagation()}
                style={{ top, left, width: cardW }}
                className="chat-pop-in absolute overflow-hidden rounded-[22px] border border-[#D4AF37]/30 bg-[#2B1D13]/[0.97] shadow-[0_14px_40px_rgba(0,0,0,0.6)] backdrop-blur-md"
              >
                <div className="flex items-center gap-2.5 border-b border-white/[0.06] px-3.5 py-3">
                  <CharacterAvatar
                    uid={member?.uid}
                    avatarKey={member ? member.avatarKey : `char:${slot.id}`}
                    name={member?.displayName || slot.name}
                    offline={!member || member.presence !== 'online'}
                    sizeClass="h-11 w-11 rounded-full"
                  />
                  <div className="min-w-0">
                    <p className="truncate text-[15px] font-extrabold text-[#F3D98B]">
                      {member?.displayName || slot.name}
                    </p>
                    <p className="truncate text-[12px] text-[#B9A590]">
                      {member
                        ? member.presence === 'online'
                          ? 'موجود الحين'
                          : getStatusMeta(member.statusLocation).label
                        : 'المقعد فاضي'}
                    </p>
                  </div>
                </div>
                {items.map((it, i) => (
                  <button
                    key={it.key}
                    type="button"
                    onClick={it.onSelect}
                    className={`flex h-12 w-full items-center justify-between gap-3 px-4 text-[15px] font-bold text-[#F7EFE4] active:bg-white/5 ${
                      i > 0 ? 'border-t border-white/[0.06]' : ''
                    }`}
                  >
                    <span>{it.label}</span>
                    {it.icon}
                  </button>
                ))}
              </div>
            </div>
          </SheetPortal>
        );
      })()}

      {roomToast && (
        <SheetPortal>
          <div
            className="pointer-events-none fixed inset-x-0 z-[90] flex justify-center"
            style={{ bottom: 'calc(env(safe-area-inset-bottom) + 96px)' }}
          >
            <span className="chat-pop-in rounded-full border border-[#D4AF37]/30 bg-[#2B1D13]/95 px-4 py-2 text-[14px] font-bold text-[#F7EFE4] shadow-[0_8px_24px_rgba(0,0,0,0.5)]">
              {roomToast}
            </span>
          </div>
        </SheetPortal>
      )}
    </div>
  );
};
