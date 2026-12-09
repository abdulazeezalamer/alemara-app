import { useEffect, useState } from 'react';
import { auth } from '../firebaseConfig';
import { addDaysKey, baghdadDateKey, baghdadToMs, computeDayTimes, loadDayTimes, type DayTimes } from '../utils/prayerTimes';

/**
 * The diwaniya lives the time of day and the Islamic year — all worked out on the phone
 * (clock, prayer times, the phone's Hijri calendar). Nothing is read from Firestore.
 *
 * The Hijri calendar is Umm al-Qura; Iraq's moon sighting can differ by a day, so the admin can
 * shift it (−2…+2) from the admin panel. That shift lives in the Worker's KV (`/hijri`), not Firebase.
 */

export type DayPhase = 'fajr' | 'day' | 'maghrib' | 'night';

export interface Season {
  hijriMonth: number;
  hijriDay: number;
  ramadan: boolean;
  /** 'fitr' (1–3 Shawwal) or 'adha' (10–13 Dhul-Hijjah). */
  eid: 'fitr' | 'adha' | null;
  /** 9 Dhul-Hijjah. */
  arafah: boolean;
}

export interface Mood {
  phase: DayPhase;
  season: Season;
}

const OFFSET_KEY = 'alemara.hijriOffset.v1';
const OFFSET_TTL_MS = 6 * 3600_000;

let hijriFmt: Intl.DateTimeFormat | null = null;
function hijriFormatter(): Intl.DateTimeFormat | null {
  if (hijriFmt) return hijriFmt;
  for (const cal of ['islamic-umalqura', 'islamic-civil', 'islamic']) {
    try {
      const f = new Intl.DateTimeFormat(`en-u-ca-${cal}-nu-latn`, {
        day: 'numeric',
        month: 'numeric',
        timeZone: 'Asia/Baghdad',
      });
      if (f.resolvedOptions().calendar.startsWith('islamic')) return (hijriFmt = f);
    } catch {
      /* try the next one */
    }
  }
  return null;
}

/** Hijri month/day for a moment, shifted by the admin's day offset. */
export function hijriDate(ms: number, offsetDays: number): { month: number; day: number } | null {
  const f = hijriFormatter();
  if (!f) return null;
  const parts = f.formatToParts(new Date(ms + offsetDays * 86_400_000));
  const month = Number(parts.find((p) => p.type === 'month')?.value);
  const day = Number(parts.find((p) => p.type === 'day')?.value);
  return Number.isFinite(month) && Number.isFinite(day) ? { month, day } : null;
}

export function seasonAt(ms: number, offsetDays: number): Season {
  const h = hijriDate(ms, offsetDays);
  const month = h?.month ?? 0;
  const day = h?.day ?? 0;
  return {
    hijriMonth: month,
    hijriDay: day,
    ramadan: month === 9,
    eid: month === 10 && day <= 3 ? 'fitr' : month === 12 && day >= 10 && day <= 13 ? 'adha' : null,
    arafah: month === 12 && day === 9,
  };
}

/** fajr → sunrise: fajr; sunrise → 30 min before maghrib: day; → isha: maghrib; isha → fajr: night. */
export function phaseAt(ms: number, today: DayTimes): DayPhase {
  const key = today.date;
  const at = (k: keyof DayTimes) => baghdadToMs(key, String(today[k]));
  const fajr = at('fajr');
  const sunrise = at('sunrise');
  const maghrib = at('maghrib');
  const isha = at('isha');
  if (ms >= fajr && ms < sunrise) return 'fajr';
  if (ms >= sunrise && ms < maghrib - 30 * 60_000) return 'day';
  if (ms >= maghrib - 30 * 60_000 && ms < isha) return 'maghrib';
  return 'night';
}

/* ---- the admin's Hijri day shift (Worker KV) ---- */

function workerUrl(path: string): string {
  const raw = ((import.meta.env.VITE_PUSH_ENDPOINT as string | undefined) || '').trim();
  if (!raw) return '';
  try {
    const u = new URL(raw);
    u.pathname = path;
    u.search = '';
    return u.toString();
  } catch {
    return '';
  }
}

function cachedOffset(): { value: number; at: number } | null {
  try {
    const v = JSON.parse(localStorage.getItem(OFFSET_KEY) || 'null');
    return v && typeof v.value === 'number' ? v : null;
  } catch {
    return null;
  }
}
const listeners = new Set<(n: number) => void>();

export function useHijriOffset(): number {
  const [offset, setOffset] = useState(() => cachedOffset()?.value ?? 0);
  useEffect(() => {
    listeners.add(setOffset);
    const c = cachedOffset();
    if (!c || Date.now() - c.at > OFFSET_TTL_MS) void refreshHijriOffset();
    return () => {
      listeners.delete(setOffset);
    };
  }, []);
  return offset;
}

async function authedFetch(path: string, init?: RequestInit): Promise<Response | null> {
  const url = workerUrl(path);
  const user = auth.currentUser;
  if (!url || !user) return null;
  try {
    const token = await user.getIdToken();
    return await fetch(url, {
      ...init,
      headers: { ...(init?.headers || {}), Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    });
  } catch {
    return null;
  }
}

function keepOffset(value: number) {
  try {
    localStorage.setItem(OFFSET_KEY, JSON.stringify({ value, at: Date.now() }));
  } catch {
    /* ignore */
  }
  listeners.forEach((f) => f(value));
}

export async function refreshHijriOffset(): Promise<number | null> {
  const res = await authedFetch('/hijri', { method: 'POST', body: '{}' });
  if (!res?.ok) return null;
  const j = (await res.json().catch(() => null)) as { offset?: number } | null;
  const value = Math.max(-2, Math.min(2, Math.round(Number(j?.offset) || 0)));
  keepOffset(value);
  return value;
}

/** Admin only (the Worker checks). */
export async function saveHijriOffset(value: number): Promise<boolean> {
  const v = Math.max(-2, Math.min(2, Math.round(value)));
  const res = await authedFetch('/hijri', { method: 'POST', body: JSON.stringify({ offset: v }) });
  if (!res?.ok) return false;
  keepOffset(v);
  return true;
}

/** Today's phase and season, re-checked every minute. `?mood=night&season=ramadan` previews them (testing). */
export function useDiwaniyaMood(): Mood {
  const offset = useHijriOffset();
  const [nowMs, setNowMs] = useState(() => Date.now());
  const key = baghdadDateKey(nowMs);
  const [today, setToday] = useState<DayTimes>(() => computeDayTimes(key));
  useEffect(() => {
    const t = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);
  useEffect(() => {
    let dead = false;
    // Cached times only (the prayer board already fetched them); otherwise computed. No reads here.
    loadDayTimes(key, false).then((d) => !dead && setToday(d));
    return () => {
      dead = true;
    };
  }, [key]);

  let phase = phaseAt(nowMs, today);
  let season = seasonAt(nowMs, offset);
  const q = typeof location !== 'undefined' ? new URLSearchParams(location.search) : null;
  const pm = q?.get('mood');
  if (pm === 'fajr' || pm === 'day' || pm === 'maghrib' || pm === 'night') phase = pm;
  const ps = q?.get('season');
  if (ps === 'ramadan') season = { ...season, ramadan: true, eid: null, arafah: false };
  if (ps === 'fitr' || ps === 'adha') season = { ...season, ramadan: false, eid: ps, arafah: false };
  if (ps === 'arafah') season = { ...season, ramadan: false, eid: null, arafah: true };
  return { phase, season };
}

/** Line under the prayer board on special days (replaces the dhikr of the day). */
export function seasonLine(season: Season): string | null {
  if (season.eid === 'fitr') return 'عيدكم مبارك 🎉 وعساكم من عوّاده';
  if (season.eid === 'adha') return 'عيدكم مبارك 🐑 وكل عام وأنتم بخير';
  if (season.arafah) return 'يوم عرفة 🤲 لا تنسون الصيام والدعاء';
  if (season.ramadan) return 'رمضان كريم 🌙 الله يتقبل منا ومنكم';
  return null;
}

export { addDaysKey };
