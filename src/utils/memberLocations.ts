/**
 * Members' shared map locations: types, distance / clustering maths, Najdi wording and
 * Arabic area names (Nominatim reverse geocoding, cached, at most one request a second).
 *
 * Firestore: users/{uid} = { uid, locationMode, location?, hiddenUntilMs?, modeBeforeHidden?, updatedAt }
 * location = { lat, lng, updatedAt, mode } is the current spot only; no history is kept.
 */
import type { Timestamp } from 'firebase/firestore';
import { haversineMeters } from './locationPrivacy';

export type LocationMode = 'precise' | 'approx' | 'hidden';
export type SharedMode = 'precise' | 'approx';

export interface SharedLocation {
  lat: number;
  lng: number;
  updatedAt: Timestamp | null;
  mode: SharedMode;
}

export interface UserLocationDoc {
  uid: string;
  locationMode: LocationMode;
  location?: SharedLocation;
  /** Temporary hide: when it ends (ms since epoch). 0 / missing = not temporary. */
  hiddenUntilMs?: number;
  /** The mode to go back to once a temporary hide ends. */
  modeBeforeHidden?: SharedMode;
  updatedAt: Timestamp | null;
}

export const DEFAULT_LOCATION_MODE: LocationMode = 'approx';

export const LOCATION_MODE_LABEL: Record<LocationMode, string> = {
  precise: 'دقيق',
  approx: 'تقريبي',
  hidden: 'مخفي',
};

/** Members within this distance sit together ("المجلس"). */
export const MAJLIS_RADIUS_M = 150;
/** "Near me" filter. */
export const NEAR_ME_RADIUS_M = 10_000;
/** A gathering: this many members… */
export const GATHERING_MIN_MEMBERS = 3;
/** …together for at least this long. */
export const GATHERING_MIN_MS = 10 * 60 * 1000;
/** A location older than this isn't trusted for a gathering. */
export const GATHERING_FRESH_MS = 15 * 60 * 1000;

export const distanceMeters = (
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): number => haversineMeters(a, b);

/** "تقريبي": two decimals (about a kilometre). */
export const roundApprox = (v: number) => Math.round(v * 100) / 100;

export const tsToMs = (ts: Timestamp | null | undefined): number | null => {
  if (!ts) return null;
  try {
    return ts.toMillis();
  } catch {
    return null;
  }
};

/* ---------- Clustering ---------- */

export interface Positioned {
  uid: string;
  lat: number;
  lng: number;
}

/**
 * Single-link grouping: anyone within `radius` of a group member joins that group.
 * Fine for a family-sized list (tens of people).
 */
export function groupByDistance<T extends Positioned>(items: T[], radius: number): T[][] {
  const groups: T[][] = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (seen.has(item.uid)) continue;
    const group: T[] = [item];
    seen.add(item.uid);
    for (let i = 0; i < group.length; i += 1) {
      for (const other of items) {
        if (seen.has(other.uid)) continue;
        if (distanceMeters(group[i], other) <= radius) {
          group.push(other);
          seen.add(other.uid);
        }
      }
    }
    groups.push(group);
  }
  return groups;
}

export const centerOf = (pts: { lat: number; lng: number }[]) => ({
  lat: pts.reduce((s, p) => s + p.lat, 0) / pts.length,
  lng: pts.reduce((s, p) => s + p.lng, 0) / pts.length,
});

/* ---------- Arabic wording ---------- */

const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
export const toArabicDigits = (v: number | string) =>
  String(v).replace(/[0-9]/g, (d) => AR_DIGITS[Number(d)]);

/** "يبعد عنك ١٢ كم" / "يبعد عنك ٣٥٠ متر" / "جنبك". */
export function distanceLabel(meters: number): string {
  if (meters < 60) return 'جنبك';
  if (meters < 1000) return `يبعد عنك ${toArabicDigits(Math.round(meters / 10) * 10)} متر`;
  const km = meters / 1000;
  const shown = km < 10 ? Math.round(km * 10) / 10 : Math.round(km);
  return `يبعد عنك ${toArabicDigits(shown).replace('.', '٫')} كم`;
}

/** "قبل شوي" / "قبل ٥ دقايق" / "قبل ساعتين" / "قبل ٣ أيام". */
export function agoLabel(ms: number | null, now = Date.now()): string {
  if (ms == null) return 'ما ندري متى';
  const diff = Math.max(0, now - ms);
  const min = Math.floor(diff / 60000);
  if (min < 1) return 'قبل شوي';
  if (min === 1) return 'قبل دقيقة';
  if (min === 2) return 'قبل دقيقتين';
  if (min < 11) return `قبل ${toArabicDigits(min)} دقايق`;
  if (min < 60) return `قبل ${toArabicDigits(min)} دقيقة`;
  const h = Math.floor(min / 60);
  if (h === 1) return 'قبل ساعة';
  if (h === 2) return 'قبل ساعتين';
  if (h < 11) return `قبل ${toArabicDigits(h)} ساعات`;
  if (h < 24) return `قبل ${toArabicDigits(h)} ساعة`;
  const d = Math.floor(h / 24);
  if (d === 1) return 'أمس';
  if (d === 2) return 'قبل يومين';
  if (d < 11) return `قبل ${toArabicDigits(d)} أيام`;
  return `قبل ${toArabicDigits(d)} يوم`;
}

/** "٣ من الربع" → number word kept as digits for any count. */
export const countOfFriends = (n: number) => `${toArabicDigits(n)} من الربع`;

/* ---------- Reverse geocoding (area name) ---------- */

const AREA_CACHE_KEY = 'alemara:areaNames:v1';
const AREA_CACHE_MAX = 300;
const areaCache = new Map<string, string>();
const pending = new Map<string, Promise<string | null>>();
let queue: Promise<unknown> = Promise.resolve();
let lastRequestAt = 0;

try {
  const raw = localStorage.getItem(AREA_CACHE_KEY);
  if (raw) {
    for (const [k, v] of JSON.parse(raw) as [string, string][]) areaCache.set(k, v);
  }
} catch {
  // ignore
}

const persistAreas = () => {
  try {
    const entries = [...areaCache.entries()].slice(-AREA_CACHE_MAX);
    localStorage.setItem(AREA_CACHE_KEY, JSON.stringify(entries));
  } catch {
    // ignore
  }
};

/** Cache key: position rounded to ~1 km (neighbourhood level is all we show). */
const areaKey = (lat: number, lng: number) => `${lat.toFixed(2)},${lng.toFixed(2)}`;

export const cachedAreaName = (lat: number, lng: number): string | undefined =>
  areaCache.get(areaKey(lat, lng));

interface NominatimAddress {
  neighbourhood?: string;
  suburb?: string;
  quarter?: string;
  city_district?: string;
  district?: string;
  village?: string;
  town?: string;
  city?: string;
  county?: string;
  state?: string;
  country?: string;
}

/** Arabic area name, e.g. "حي النرجس، الرياض". Nominatim allows one request a second. */
export function fetchAreaName(lat: number, lng: number): Promise<string | null> {
  const key = areaKey(lat, lng);
  const hit = areaCache.get(key);
  if (hit) return Promise.resolve(hit);
  const inFlight = pending.get(key);
  if (inFlight) return inFlight;

  const job = queue.then(async () => {
    const wait = Math.max(0, lastRequestAt + 1100 - Date.now());
    if (wait) await new Promise((r) => setTimeout(r, wait));
    lastRequestAt = Date.now();
    try {
      const [rlat, rlng] = key.split(',');
      const res = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${rlat}&lon=${rlng}&zoom=14&accept-language=ar`,
        { headers: { Accept: 'application/json' } }
      );
      if (!res.ok) return null;
      const data = (await res.json()) as { address?: NominatimAddress; name?: string };
      const a = data.address || {};
      const local =
        a.neighbourhood || a.suburb || a.quarter || a.city_district || a.district || a.village || data.name;
      const city = a.city || a.town || a.county || a.state;
      const parts = [local, city].filter((p, i, arr) => p && arr.indexOf(p) === i) as string[];
      const name = parts.join('، ') || a.country || null;
      if (name) {
        areaCache.set(key, name);
        persistAreas();
      }
      return name;
    } catch {
      return null;
    } finally {
      pending.delete(key);
    }
  });
  queue = job.catch(() => null);
  pending.set(key, job);
  return job;
}

/** Google Maps driving directions to a point. */
export const directionsUrl = (lat: number, lng: number) =>
  `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;

/** «وديني له»: the same point in Waze, Google Maps or Apple Maps (they open the app if it's installed). */
export const NAV_APPS = [
  { id: 'waze', label: 'Waze', url: (lat: number, lng: number) => `https://waze.com/ul?ll=${lat},${lng}&navigate=yes` },
  { id: 'google', label: 'خرائط Google', url: (lat: number, lng: number) => `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=driving` },
  { id: 'apple', label: 'خرائط آبل', url: (lat: number, lng: number) => `https://maps.apple.com/?daddr=${lat},${lng}&dirflg=d` },
] as const;

/** "🔥 ٣ من الربع مجتمعين الحين قرب حي النرجس". */
export const gatheringLabel = (count: number, area?: string | null) =>
  `🔥 ${countOfFriends(count)} مجتمعين الحين${area ? ` قرب ${area}` : ''}`;
