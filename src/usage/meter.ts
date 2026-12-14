/**
 * «عدّاد Firebase» — every phone counts its own Firestore reads and writes, by section and hour
 * (Baghdad time), and hands them to the Hub now and then (src/usage/report.ts). Zero Firebase.
 *
 * The numbers are close to Google's, not the same: a listener that comes back within 30 minutes is
 * counted again in full, and the rules' get()/exists() reads can't be seen from the phone.
 *
 * No imports on purpose: src/usage/firestore.ts (which every Firestore call goes through) uses this,
 * and anything here that pulled Firebase in would loop.
 */

/** [reads, writes] */
export type Pair = [number, number];
/** hour ("2026-12-14T16", Baghdad) → section ("groupMessages", "privateThreads/messages") → [r, w] */
export type Buckets = Record<string, Record<string, Pair>>;

const KEY = 'alemara.usage.v1';
const KEEP_HOURS = 72; // a phone that stays offline for days doesn't grow this forever
let buckets: Buckets = load();
let dirty = false;
let saveTimer = 0;

function load(): Buckets {
  try {
    const raw = localStorage.getItem(KEY);
    const b = raw ? (JSON.parse(raw) as Buckets) : {};
    return b && typeof b === 'object' ? b : {};
  } catch {
    return {};
  }
}

function save() {
  saveTimer = 0;
  try {
    const hours = Object.keys(buckets).sort();
    for (const h of hours.slice(0, Math.max(0, hours.length - KEEP_HOURS))) delete buckets[h];
    localStorage.setItem(KEY, JSON.stringify(buckets));
  } catch {
    // private mode / full: the counts stay in memory
  }
}

/** "YYYY-MM-DDTHH" in Baghdad (UTC+3, no daylight saving). */
export function baghdadHour(at = Date.now()): string {
  return new Date(at + 3 * 3600_000).toISOString().slice(0, 13);
}

/** The collection ids of a path: "privateThreads/ab/messages/x" → "privateThreads/messages". */
export function sectionOf(path: string): string {
  const parts = path.split('/').filter(Boolean);
  const ids: string[] = [];
  for (let i = 0; i < parts.length; i += 2) ids.push(parts[i]);
  return ids.join('/').slice(0, 60) || 'other';
}

export function count(section: string, reads: number, writes: number) {
  if (!(reads > 0) && !(writes > 0)) return;
  const h = baghdadHour();
  const hour = (buckets[h] ||= {});
  const p = (hour[section] ||= [0, 0]);
  p[0] += Math.max(0, Math.round(reads || 0));
  p[1] += Math.max(0, Math.round(writes || 0));
  dirty = true;
  if (!saveTimer) saveTimer = window.setTimeout(save, 3000);
}

/** What hasn't been handed over yet (a copy). */
export function pending(): Buckets {
  return JSON.parse(JSON.stringify(buckets)) as Buckets;
}

export const hasPending = () => dirty || Object.keys(buckets).length > 0;

/** The Hub kept `sent`: take exactly those numbers off (anything counted since stays). */
export function settle(sent: Buckets) {
  for (const [h, secs] of Object.entries(sent)) {
    const hour = buckets[h];
    if (!hour) continue;
    for (const [s, [r, w]] of Object.entries(secs)) {
      const p = hour[s];
      if (!p) continue;
      p[0] -= r;
      p[1] -= w;
      if (p[0] <= 0 && p[1] <= 0) delete hour[s];
    }
    if (Object.keys(hour).length === 0) delete buckets[h];
  }
  dirty = false;
  save();
}
