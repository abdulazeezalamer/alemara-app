/**
 * مواقيت الصلاة · الموصل for the Worker.
 *
 * A copy of the app's src/utils/prayerTimes.ts numbers (ديوان الوقف السني بالعراق, as
 * athkarapp.com/prayer-times/ar/iraq/mosul/ calculates them): change both together.
 */
import { CalculationParameters, Coordinates, Madhab, PrayerTimes } from 'adhan';

export const MOSUL = {
  city: 'الموصل',
  lat: 36.335,
  lng: 43.11889,
  fajrAngle: 18.5,
  ishaAngle: 17,
  adjustments: { fajr: 3, sunrise: -1, dhuhr: 5, asr: 3, maghrib: 3, isha: -1 },
  /** Baghdad has no DST. */
  utcOffsetMin: 180,
  source: 'https://athkarapp.com/prayer-times/ar/iraq/mosul/',
};

export const PRAYER_KEYS = ['fajr', 'sunrise', 'dhuhr', 'asr', 'maghrib', 'isha'] as const;
export type PrayerKey = (typeof PRAYER_KEYS)[number];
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

/** prayerTimes/{date}: Baghdad wall-clock "HH:mm" (24 h). */
export type DayTimes = Record<PrayerKey, string> & { date: string; source: 'athkarapp' | 'adhan' };

const pad = (n: number) => String(n).padStart(2, '0');
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** "YYYY-MM-DD" in Baghdad. */
export const baghdadDateKey = (ms: number) => new Date(ms + MOSUL.utcOffsetMin * 60_000).toISOString().slice(0, 10);

export function addDaysKey(key: string, days: number): string {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** "YYYY-MM-DD" + "HH:mm" (Baghdad) → epoch ms. */
export function baghdadToMs(key: string, hhmm: string): number {
  const [y, m, d] = key.split('-').map(Number);
  const [h, min] = hhmm.split(':').map(Number);
  return Date.UTC(y, m - 1, d, h, min) - MOSUL.utcOffsetMin * 60_000;
}

const hhmmBaghdad = (d: Date) => {
  const t = new Date(d.getTime() + MOSUL.utcOffsetMin * 60_000);
  return `${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}`;
};

export function computeDayTimes(key: string): DayTimes {
  const [y, m, d] = key.split('-').map(Number);
  const params = new CalculationParameters('Other', MOSUL.fajrAngle, MOSUL.ishaAngle);
  params.madhab = Madhab.Shafi;
  Object.assign(params.adjustments, MOSUL.adjustments);
  // adhan reads the calendar day from the Date's local Y/M/D (UTC on Workers).
  const t = new PrayerTimes(new Coordinates(MOSUL.lat, MOSUL.lng), new Date(y, m - 1, d), params);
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

export const isDayTimes = (x: unknown, key: string): x is DayTimes =>
  !!x &&
  typeof x === 'object' &&
  PRAYER_KEYS.every((k) => HHMM.test(String((x as Record<string, unknown>)[k]))) &&
  (x as { date?: unknown }).date === key;

/* ------------------------------ athkarapp scrape ------------------------------ */

const MONTHS: Record<string, number> = {
  يناير: 1, كانون: 1, فبراير: 2, شباط: 2, مارس: 3, آذار: 3, أبريل: 4, إبريل: 4, ابريل: 4, نيسان: 4,
  مايو: 5, أيار: 5, يونيو: 6, يونيه: 6, حزيران: 6, يوليو: 7, يوليه: 7, تموز: 7, أغسطس: 8, آب: 8,
  سبتمبر: 9, أيلول: 9, أكتوبر: 10, اكتوبر: 10, نوفمبر: 11, ديسمبر: 12,
};

const westernDigits = (s: string) =>
  s.replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x06f0));

/** The year that puts day/month nearest to today. */
function nearestYearKey(day: number, month: number, todayKey: string): string {
  const y = Number(todayKey.slice(0, 4));
  const today = Date.parse(`${todayKey}T00:00:00Z`);
  let best = '';
  let bestDiff = Infinity;
  for (const yy of [y - 1, y, y + 1]) {
    const t = Date.UTC(yy, month - 1, day);
    const diff = Math.abs(t - today);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = new Date(t).toISOString().slice(0, 10);
    }
  }
  return best;
}

/**
 * The page's 10-day table (tbody#pt-weekbody), each row:
 *   <span class="pt-dt pt-dt-g">17 نوفمبر</span> … <td data-label="الفجر">5:18 <span class="pt-mer">ص</span></td> …
 * Returns the days it found. Rows that don't parse are skipped.
 */
export function parseAthkarTable(html: string, todayKey: string): DayTimes[] {
  const body = html.match(/<tbody[^>]*id="pt-weekbody"[^>]*>([\s\S]*?)<\/tbody>/)?.[1];
  if (!body) return [];
  const out: DayTimes[] = [];
  for (const row of body.match(/<tr[\s\S]*?<\/tr>/g) || []) {
    const g = westernDigits(row.match(/pt-dt-g">\s*([^<]+)</)?.[1] || '').trim();
    const gm = g.match(/^(\d{1,2})\s+(\S+)/);
    const month = gm ? MONTHS[gm[2]] : undefined;
    if (!gm || !month) continue;
    const key = nearestYearKey(Number(gm[1]), month, todayKey);
    const day: Partial<DayTimes> = { date: key, source: 'athkarapp' };
    let ok = true;
    for (const k of PRAYER_KEYS) {
      const cell = row.match(new RegExp(`data-label="${PRAYER_NAMES[k]}"[^>]*>([\\s\\S]*?)</td>`))?.[1];
      const t = cell && westernDigits(cell.replace(/<[^>]+>/g, ' ')).match(/(\d{1,2}):(\d{2})\s*(ص|م)?/);
      if (!t) {
        ok = false;
        break;
      }
      let h = Number(t[1]) % 12;
      // No ص/م: before noon only for fajr and sunrise.
      const pm = t[3] ? t[3] === 'م' : k !== 'fajr' && k !== 'sunrise';
      if (pm) h += 12;
      day[k] = `${pad(h)}:${t[2]}`;
    }
    if (ok && isDayTimes(day, key)) out.push(day as DayTimes);
  }
  return out;
}

/** A scraped day is used only if every time is within 15 minutes of the calculation. */
export function looksRight(day: DayTimes): boolean {
  const calc = computeDayTimes(day.date);
  return PRAYER_KEYS.every((k) => Math.abs(baghdadToMs(day.date, day[k]) - baghdadToMs(day.date, calc[k])) <= 15 * 60_000);
}
