/** Pieces of the diwaniya room used by DiwaniyaRoom.tsx and its sheets (split 14 Dec 2026). */
import React, { useEffect, useState } from 'react';
import { MapTrifold } from '@phosphor-icons/react';
import { ChatMessage, DiwaniyaCharacterSlot, Member } from '../types/diwaniya';
import { useAreaName } from '../utils/LocationSharing';
import { gatheringLabel } from '../utils/memberLocations';
import { fetchMediaDataUrl } from '../utils/media';
export const ROOM_ASPECT_RATIO = 1080 / 2341;
export const BUBBLE_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const BUBBLE_FADE_MS = 900;


export interface SelectedSeatInfo {
  slot: DiwaniyaCharacterSlot;
  member: Member | null;
}

export interface ActiveBubbleItem {
  key: string;
  message: ChatMessage;
  sentAtMs: number;
  centerX: number;
  headTopPct: number;
  isFading: boolean;
}

export function formatDurationShort(sec: number): string {
  const safe = Math.max(0, Math.round(sec || 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function isEmojiOrStickerOnly(text: string): boolean {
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

export const BubbleImageThumb: React.FC<{ mediaId: string }> = ({ mediaId }) => {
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

export const SeatedGuestSilhouette: React.FC<{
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
export const GatheringFeedCard: React.FC<{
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
export const seatFirstName = (name: string) => name.trim().split(/\s+/)[0] || name;

/** Seat labels nudged sideways (% of the seat's width) so they clear their neighbours. Only the label moves. */
export const SEAT_LABEL_SHIFT_PCT: Partial<Record<string, number>> = { eisa: 28, saqr: 26, mishari: -24 };

/**
 * Seat labels that still overlap after shortening: the higher one is lifted just above the other.
 * Measured on the page (names and seat sizes vary), runs before paint so nothing jumps.
 */
export function unstackSeatLabels() {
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
