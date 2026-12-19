import { Timestamp } from 'firebase/firestore';

export type SeatRole = 'sadr_admin' | 'sadr_partner' | 'member';
export type SeatSide = 'center' | 'left' | 'right';
export type ApprovalStatus = 'pending' | 'approved' | 'removed';
export type PresenceState = 'online' | 'offline';
export type StatusLocation =
  | 'بالبيت'
  | 'بالدوام'
  | 'بالطريق'
  | 'نايم'
  | 'بالجامع'
  | 'مسافر'
  | 'مشغول'
  | 'يباوع مباراة'
  | 'في البيت'
  | 'في الدوام'
  | 'خارج';

export type CanonicalStatusLocation =
  | 'بالبيت'
  | 'بالدوام'
  | 'بالطريق'
  | 'نايم'
  | 'بالجامع'
  | 'مسافر'
  | 'مشغول'
  | 'يباوع مباراة';

export type RsvpResponse = 'حاضر' | 'ما اگدر' | 'يمكن';

export type StatusIconKey =
  | 'house'
  | 'briefcase'
  | 'car'
  | 'moon'
  | 'mosque'
  | 'airplane'
  | 'prohibit'
  | 'soccer';

export interface StatusOption {
  value: CanonicalStatusLocation;
  iconKey: StatusIconKey;
  label: string;
}

export const STATUS_OPTIONS: StatusOption[] = [
  { value: 'بالبيت', iconKey: 'house', label: 'بالبيت' },
  { value: 'بالدوام', iconKey: 'briefcase', label: 'بالدوام' },
  { value: 'بالطريق', iconKey: 'car', label: 'بالطريق' },
  { value: 'نايم', iconKey: 'moon', label: 'نايم' },
  { value: 'بالجامع', iconKey: 'mosque', label: 'بالجامع' },
  { value: 'مسافر', iconKey: 'airplane', label: 'مسافر' },
  { value: 'مشغول', iconKey: 'prohibit', label: 'مشغول' },
  { value: 'يباوع مباراة', iconKey: 'soccer', label: 'يتابع مباراة' },
];

export const STICKER_OPTIONS = [
  { id: 'sticker:coffee', label: 'قهوة' },
  { id: 'sticker:crown', label: 'كفو' },
  { id: 'sticker:fire', label: 'حماس' },
  { id: 'sticker:heart', label: 'غلا' },
  { id: 'sticker:pray', label: 'تسلّم' },
  { id: 'sticker:moon', label: 'مساكم الله' },
] as const;

export const STATUS_LOCATIONS: CanonicalStatusLocation[] = STATUS_OPTIONS.map(
  (o) => o.value
);

export function normalizeStatusLocation(
  raw?: string | null
): CanonicalStatusLocation {
  switch (raw) {
    case 'في البيت':
    case 'بالبيت':
      return 'بالبيت';
    case 'في الدوام':
    case 'بالدوام':
      return 'بالدوام';
    case 'خارج':
    case 'بالطريق':
      return 'بالطريق';
    case 'نايم':
      return 'نايم';
    case 'بالجامع':
      return 'بالجامع';
    case 'مسافر':
      return 'مسافر';
    case 'مشغول':
      return 'مشغول';
    case 'يباوع مباراة':
      return 'يباوع مباراة';
    default:
      return 'بالبيت';
  }
}

export function getStatusMeta(raw?: string | null): StatusOption {
  const norm = normalizeStatusLocation(raw);
  return STATUS_OPTIONS.find((o) => o.value === norm) || STATUS_OPTIONS[0];
}

export type CharacterId =
  | 'mishari'
  | 'eisa'
  | 'azeez'
  | 'dhari'
  | 'badr'
  | 'tawari'
  | 'ghazi'
  | 'saqr'
  | 'amir';

export interface DiwaniyaCharacterSlot {
  id: CharacterId;
  name: string;
  imageSrc: string;
  leftPct: number;
  widthPct: number;
  feetYPct: number;
  isSadr?: boolean;
  breathDurationSec: number;
  breathDelaySec: number;
}

export const DIWANIYA_ASSETS_BASE_URL = '/diwaniya';

export const DIWANIYA_ROOM_BG = `${DIWANIYA_ASSETS_BASE_URL}/diwaniya_bg.webp`;

// Exact back-to-front DOM rendering order so foreground characters overlap those behind
export const DIWANIYA_CHARACTERS: DiwaniyaCharacterSlot[] = [
  {
    id: 'mishari',
    name: 'مشاري',
    imageSrc: `${DIWANIYA_ASSETS_BASE_URL}/mishari.webp`,
    leftPct: 20.35,
    widthPct: 13.57,
    feetYPct: 39.16,
    breathDurationSec: 3.4,
    breathDelaySec: 0.2,
  },
  {
    id: 'eisa',
    name: 'عيسى',
    imageSrc: `${DIWANIYA_ASSETS_BASE_URL}/eisa.webp`,
    leftPct: 66.28,
    widthPct: 13.18,
    feetYPct: 39.16,
    breathDurationSec: 4.1,
    breathDelaySec: 1.5,
  },
  {
    id: 'azeez',
    name: 'عبدالعزيز',
    imageSrc: `${DIWANIYA_ASSETS_BASE_URL}/azeez.webp`,
    leftPct: 34.77,
    widthPct: 15.12,
    feetYPct: 39.77,
    isSadr: true,
    breathDurationSec: 3.8,
    breathDelaySec: 0.7,
  },
  {
    id: 'dhari',
    name: 'ضاري',
    // With the bisht (Dec 2026).
    imageSrc: `${DIWANIYA_ASSETS_BASE_URL}/dhari.webp`,
    leftPct: 51.59,
    widthPct: 16.67,
    feetYPct: 39.77,
    isSadr: true,
    breathDurationSec: 4.4,
    breathDelaySec: 2.1,
  },
  {
    id: 'badr',
    name: 'بدر',
    imageSrc: `${DIWANIYA_ASSETS_BASE_URL}/badr.webp`,
    leftPct: 10.27,
    widthPct: 16.67,
    feetYPct: 45.42,
    breathDurationSec: 3.2,
    breathDelaySec: 1.1,
  },
  {
    id: 'tawari',
    name: 'طواري',
    imageSrc: `${DIWANIYA_ASSETS_BASE_URL}/tawari.webp`,
    leftPct: 73.06,
    widthPct: 16.67,
    feetYPct: 45.42,
    breathDurationSec: 3.9,
    breathDelaySec: 2.6,
  },
  {
    id: 'ghazi',
    name: 'غازي',
    imageSrc: `${DIWANIYA_ASSETS_BASE_URL}/ghazi.webp`,
    leftPct: 4.65,
    widthPct: 17.83,
    feetYPct: 50.79,
    breathDurationSec: 4.3,
    breathDelaySec: 0.4,
  },
  {
    id: 'saqr',
    name: 'صقر',
    imageSrc: `${DIWANIYA_ASSETS_BASE_URL}/saqr.webp`,
    leftPct: 77.52,
    widthPct: 17.83,
    feetYPct: 50.79,
    breathDurationSec: 3.6,
    breathDelaySec: 1.9,
  },
  {
    id: 'amir',
    name: 'أمير',
    imageSrc: `${DIWANIYA_ASSETS_BASE_URL}/amir.webp`,
    leftPct: -0.58,
    widthPct: 18.99,
    feetYPct: 56.33,
    breathDurationSec: 4.0,
    breathDelaySec: 2.9,
  },
];

export const DIWANIYA_PRELOAD_URLS: string[] = [
  DIWANIYA_ROOM_BG,
  ...DIWANIYA_CHARACTERS.map((c) => c.imageSrc),
];

export const GUEST_SEAT_COORDS = {
  leftPct: 77.5,
  widthPct: 19,
  feetYPct: 56.33,
};

export const VALIDATION_LIMITS = {
  NAME_MAX: 60,
  ROOM_TITLE_MAX: 60,
  PORTRAIT_TITLE_MAX: 80,
  MESSAGE_MAX: 2000,
  EVENT_TITLE_MAX: 120,
  EVENT_PLACE_MAX: 120,
  EVENT_NOTE_MAX: 600,
  JAMIA_TITLE_MAX: 120,
  JAMIA_BENEFICIARY_MAX: 100,
  JAMIA_NOTE_MAX: 400,
  JAMIA_MAX_AMOUNT: 1000000000,
  MEDIA_DATA_URL_MAX: 440000,
  VOICE_CHUNK_RAW_BYTES: 450 * 1024,
  VOICE_MAX_SECONDS: 180,
};

export interface Member {
  uid: string;
  displayName: string;
  /** Full name (optional; the admin or the member sets it). */
  fullName?: string;
  /** إشعار الأذان: on unless switched off; prayers = which ones (all five when missing). */
  prayerNotify?: { enabled: boolean; prayers: string[] };
  seatRole: SeatRole;
  seatSide: SeatSide;
  seatOrder: number;
  avatarKey: string;
  approvalStatus: ApprovalStatus;
  presence: PresenceState;
  statusLocation: StatusLocation;
  lastSeen: Timestamp | null;
  joinedAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface DiwaniyaSettings {
  roomTitle: string;
  portraitLeftMediaKey: string;
  portraitLeftTitle: string;
  portraitRightMediaKey: string;
  portraitRightTitle: string;
  /** رسالة الأذان بالقروب (on unless false). */
  adhanGroupMessage?: boolean;
  updatedAt: Timestamp | null;
}

export interface GuestInvite {
  inviteId: string;
  createdByUid: string;
  createdByName: string;
  guestUid: string;
  guestName: string;
  seatNumber: number;
  status: 'open' | 'active' | 'expired';
  expiresAtMs: number;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface GuestSession {
  uid: string;
  inviteId: string;
  guestName: string;
  seatNumber: number;
  presence: PresenceState;
  expiresAtMs: number;
  lastSeen: Timestamp | null;
  updatedAt: Timestamp | null;
}

export type ChatMessageType =
  | 'text'
  | 'image'
  | 'voice'
  | 'video'
  | 'file'
  | 'location'
  | 'sticker'
  /** Call log line in a private chat ("مكالمة فائتة", "مكالمة صوتية · ٣:١٢"). */
  | 'call'
  /** A line the Worker writes in the group (the adhan); no sender. */
  | 'system'
  /** «تصويت» in the group chat: the question and choices in `poll`, the picks in `votes`. */
  | 'poll';

export interface PollData {
  q: string;
  options: string[];
  multi: boolean;
  /** When it closes by itself (ms), 0 = only when its owner closes it. */
  endsAt: number;
  closed: boolean;
}

export interface ChatMessage {
  id: string;
  senderUid: string;
  senderName: string;
  senderAvatarKey?: string;
  isGuest?: boolean;
  type: ChatMessageType;
  text: string;
  mediaId: string;
  voiceDurationSec: number;
  voiceMimeType?: string;
  videoDurationSec?: number;
  /** A clip's first frame (small JPEG data URL), shown before the video is downloaded. */
  videoThumb?: string;
  /** «بوت عبدالعزيز»: which reaction picture goes with his message (public/bot/r-<face>.webp). */
  botFace?: string;
  /** جدار الذكريات: إعلان البوت عن صورة جديدة (تحته زر يفتح الجدار). */
  memoryId?: string;
  fileName?: string;
  /** Location messages: the point and (optional) area name. */
  lat?: number;
  lng?: number;
  placeName?: string;
  /** uids @mentioned in a text message. */
  mentions?: string[];
  waveform: number[];
  replyToId: string;
  replyToName: string;
  replyToPreview: string;
  readBy: string[];
  /** uid -> emoji reaction */
  reactions?: Record<string, string>;
  /** uid -> when that member first read the message */
  readAt?: Record<string, Timestamp>;
  editedAt?: Timestamp | null;
  /** Deleted for everyone: content wiped, shown as a tombstone */
  deleted?: boolean;
  forwarded?: boolean;
  /** A group poll, and uid -> the choices he picked. */
  poll?: PollData;
  votes?: Record<string, number[]>;
  /** System lines: what kind ('adhan'), which prayer and which day (YYYY-MM-DD). */
  kind?: string;
  prayer?: string;
  date?: string;
  createdAt: Timestamp | null;
}

/** chatPins/{threadId}: the pinned message of a chat ('group' or a private thread id). */
export interface ChatPin {
  messageId: string;
  messageSenderUid: string;
  senderName: string;
  preview: string;
  pinnedByUid: string;
  pinnedAt: Timestamp | null;
}

export interface PrivateThread {
  id: string;
  participants: string[];
  lastMessageText: string;
  lastSenderUid: string;
  lastMessageAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface TypingIndicator {
  uid: string;
  name: string;
  targetId: string;
  isTyping: boolean;
  updatedAt: Timestamp | null;
}

export interface FamilyEvent {
  id: string;
  title: string;
  dateTimeIso: string;
  place: string;
  note: string;
  createdByUid: string;
  createdByName: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface EventRsvp {
  uid: string;
  memberName: string;
  avatarKey: string;
  response: RsvpResponse;
  updatedAt: Timestamp | null;
}

export interface JamiaCollection {
  id: string;
  title: string;
  beneficiary: string;
  targetAmountIqd: number;
  deadlineIso: string;
  note: string;
  status: 'open' | 'closed';
  createdByUid: string;
  createdByName: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface JamiaContribution {
  uid: string;
  memberName: string;
  avatarKey: string;
  amountIqd: number;
  paid: boolean;
  updatedAt: Timestamp | null;
}
