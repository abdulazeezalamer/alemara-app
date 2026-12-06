import { CalculationParameters, Coordinates, Madhab, PrayerTimes } from 'adhan';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../firebaseConfig';
import { toArabicDigits } from './memberLocations';

/**
 * مواقيت الصلاة · الموصل — ديوان الوقف السني (العراق).
 *
 * The Worker scrapes athkarapp.com/prayer-times/ar/iraq/mosul/ daily into
 * prayerTimes/{YYYY-MM-DD}. This is the app's own fallback, with the exact parameters that
 * page uses for "ديوان الوقف السني (العراق)" (its pt.js: adhan, Fajr 18.5°, Isha 17°,
 * Shafi Asr, minute adjustments below, city point 36.335, 43.11889). Checked against the
 * page's 10-day table (17–26 Nov 2026): all 60 times identical to the minute.
 * workers/alemara-push/src/prayer.ts keeps a copy of these numbers; change both together.
 */
export const MOSUL_PRAYER_CONFIG = {
  city: 'الموصل',
  lat: 36.335,
  lng: 43.11889,
  timeZone: 'Asia/Baghdad',
  fajrAngle: 18.5,
  ishaAngle: 17,
  madhab: 'shafi' as const,
  /** Minutes added after the astronomical time. */
  adjustments: { fajr: 3, sunrise: -1, dhuhr: 5, asr: 3, maghrib: 3, isha: -1 },
};

export const PRAYER_KEYS = ['fajr', 'sunrise', 'dhuhr', 'asr', 'maghrib', 'isha'] as const;
export type PrayerKey = (typeof PRAYER_KEYS)[number];
/** The five prayers that have an adhan (no sunrise). */
export const ADHAN_KEYS = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'] as const;
export type AdhanKey = (typeof ADHAN_KEYS)[number];

export const PRAYER_NAMES: Record<PrayerKey, string> = {
  fajr: 'الفجر',
  sunrise: 'الشروق',
  dhuhr: 'الظهر',
  asr: 'العصر',
  maghrib: 'المغرب',
  isha: 'العشاء',
};

/** One day's times as Baghdad wall-clock "HH:mm" (24 h), the shape of prayerTimes/{date}. */
export type DayTimes = Record<PrayerKey, string> & { date: string; source: 'athkarapp' | 'adhan' };

const pad = (n: number) => String(n).padStart(2, '0');

/** "YYYY-MM-DD" of a moment in Baghdad. */
export function baghdadDateKey(ms = Date.now()): string {
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: MOSUL_PRAYER_CONFIG.timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(ms));
  return p; // en-CA → 2026-12-06
}

/** Add days to a "YYYY-MM-DD" key. */
export function addDaysKey(key: string, days: number): string {
  const [y, m, d] = key.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

const hhmmBaghdad = (d: Date) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: MOSUL_PRAYER_CONFIG.timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(d);

/** The fallback: the same calculation as the source page. */
export function computeDayTimes(key: string): DayTimes {
  const c = MOSUL_PRAYER_CONFIG;
  const [y, m, d] = key.split('-').map(Number);
  const params = new CalculationParameters('Other', c.fajrAngle, c.ishaAngle);
  params.madhab = Madhab.Shafi;
  Object.assign(params.adjustments, c.adjustments);
  // adhan reads the calendar day from the Date's local Y/M/D.
  const t = new PrayerTimes(new Coordinates(c.lat, c.lng), new Date(y, m - 1, d), params);
  return {
    date: key,
    source: 'adhan',
    fajr: hhmmBaghdad(t.fajr),
    sunrise: hhmmBaghdad(t.sunrise),
    dhuhr: hhmmBaghdad(t.dhuhr),
    asr: hhmmBaghdad(t.asr),
    maghrib: hhmmBaghdad(t.maghrib),
    isha: hhmmBaghdad(t.isha),
  };
}

/** Baghdad has no DST: UTC+3. "YYYY-MM-DD" + "HH:mm" (Baghdad) → epoch ms. */
export function baghdadToMs(key: string, hhmm: string): number {
  const [y, m, d] = key.split('-').map(Number);
  const [h, min] = hhmm.split(':').map(Number);
  return Date.UTC(y, m - 1, d, h - 3, min);
}

/** "05:21" → "٥:٢١ ص" (12 h, Arabic digits). */
export function formatPrayerTime(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${toArabicDigits(h12)}:${toArabicDigits(pad(m))} ${h < 12 ? 'ص' : 'م'}`;
}

const VALID = /^([01]\d|2[0-3]):[0-5]\d$/;
const isDayTimes = (x: unknown, key: string): x is DayTimes =>
  !!x && typeof x === 'object' && PRAYER_KEYS.every((k) => VALID.test(String((x as Record<string, unknown>)[k]))) &&
  (x as DayTimes).date === key;

const CACHE_PREFIX = 'alemara.prayer.';

/**
 * Today's (or any day's) times: the Worker's prayerTimes/{date} read once and kept on the
 * phone; when there is none (or no access, e.g. a guest), the calculation.
 */
export async function loadDayTimes(key: string, canRead: boolean): Promise<DayTimes> {
  try {
    const cached = JSON.parse(localStorage.getItem(CACHE_PREFIX + key) || 'null');
    if (isDayTimes(cached, key)) return cached;
  } catch {
    /* ignore */
  }
  if (canRead) {
    try {
      const snap = await getDoc(doc(db, 'prayerTimes', key));
      const data = snap.exists() ? { ...snap.data(), date: key } : null;
      if (isDayTimes(data, key)) {
        const day: DayTimes = { ...data, source: 'athkarapp' } as DayTimes;
        try {
          localStorage.setItem(CACHE_PREFIX + key, JSON.stringify(day));
          // Keep only a few days.
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (k?.startsWith(CACHE_PREFIX) && k < CACHE_PREFIX + addDaysKey(key, -3)) localStorage.removeItem(k);
          }
        } catch {
          /* ignore */
        }
        return day;
      }
    } catch {
      /* offline or not allowed: calculate */
    }
  }
  return computeDayTimes(key);
}

/** How long after the adhan a prayer stays "current" before the board moves on. */
export const AFTER_ADHAN_MS = 20 * 60 * 1000;

export interface NextPrayer {
  key: AdhanKey;
  atMs: number;
  /** The adhan has gone (within the 20 minutes after it). */
  now: boolean;
  /** It is tomorrow's Fajr. */
  tomorrow: boolean;
}

/** The prayer the board lights up: the next adhan, or the one that went less than 20 min ago. */
export function nextPrayer(today: DayTimes, tomorrow: DayTimes, nowMs = Date.now()): NextPrayer {
  for (const k of ADHAN_KEYS) {
    const at = baghdadToMs(today.date, today[k]);
    if (nowMs < at + AFTER_ADHAN_MS) return { key: k, atMs: at, now: nowMs >= at, tomorrow: false };
  }
  const at = baghdadToMs(tomorrow.date, tomorrow.fajr);
  return { key: 'fajr', atMs: at, now: false, tomorrow: true };
}

/** "١:٢٣" (hours:minutes) until a time. */
export function countdownLabel(ms: number): string {
  const mins = Math.max(0, Math.ceil(ms / 60000));
  return `${toArabicDigits(Math.floor(mins / 60))}:${toArabicDigits(pad(mins % 60))}`;
}
