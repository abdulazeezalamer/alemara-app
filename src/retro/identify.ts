import { crc32 } from './crc32';
import { kvGet, kvSet } from './romStore';
import { SYSTEMS, type SystemId } from './systems';

/**
 * Knowing a game from its file: CRC32 → libretro-database (No-Intro .dat for that one
 * console, fetched once and kept in IndexedDB) → official name + year → cover pictures
 * from thumbnails.libretro.com (shown from the web, kept by the browser's cache).
 */

const DB_BASE = 'https://raw.githubusercontent.com/libretro/libretro-database/master/metadat';
const THUMBS = 'https://thumbnails.libretro.com';
const DAT_MAX_AGE = 30 * 24 * 3600 * 1000;

interface DatCache {
  at: number;
  names: Record<string, string>;
  years: Record<string, string>;
}

/** The CRCs to look up, best first (headers some dumps carry are taken off). */
export function romCrcs(system: SystemId, bytes: Uint8Array): string[] {
  const out: string[] = [];
  const add = (b: Uint8Array) => {
    const c = crc32(b);
    if (!out.includes(c)) out.push(c);
  };
  if (system === 'snes' && bytes.length % 1024 === 512) add(bytes.subarray(512));
  if (system === 'md' && bytes.length % 16384 === 512 && bytes[8] === 0xaa && bytes[9] === 0xbb) {
    add(deinterleaveSmd(bytes.subarray(512)));
  }
  add(bytes);
  // NES: the database lists the iNES file (header on) and the bare one.
  if (system === 'nes' && bytes[0] === 0x4e && bytes[1] === 0x45 && bytes[2] === 0x53 && bytes[3] === 0x1a) {
    add(bytes.subarray(16));
  }
  return out;
}

/** .smd (Super Magic Drive) → plain .md: each 16 KB block holds the odd bytes, then the even. */
function deinterleaveSmd(src: Uint8Array): Uint8Array {
  const out = new Uint8Array(src.length);
  for (let base = 0; base + 16384 <= src.length; base += 16384) {
    for (let i = 0; i < 8192; i += 1) {
      out[base + i * 2 + 1] = src[base + i];
      out[base + i * 2] = src[base + 8192 + i];
    }
  }
  return out;
}

export function parseNames(text: string): Record<string, string> {
  const names: Record<string, string> = {};
  let current = '';
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (t.startsWith('name "')) {
      current = t.slice(6, t.lastIndexOf('"'));
    } else if (t.startsWith('rom (') && current) {
      const m = / crc ([0-9A-Fa-f]{8})/.exec(t);
      if (m && !names[m[1].toUpperCase()]) names[m[1].toUpperCase()] = current;
    } else if (t === ')') {
      current = '';
    }
  }
  return names;
}

export function parseYears(text: string): Record<string, string> {
  const years: Record<string, string> = {};
  let year = '';
  let name = '';
  for (const line of text.split('\n')) {
    const t = line.trim();
    const y = /^releaseyear "(\d{4})"/.exec(t);
    const c = /^comment "(.*)"$/.exec(t);
    if (c) name = c[1];
    else if (y) {
      year = y[1];
      // Also by name: the year list doesn't carry every dump's CRC.
      if (name) years[`n:${displayName(name)}`] ??= year;
    } else if (t.startsWith('rom (') && year) {
      const m = /crc ([0-9A-Fa-f]{8})/.exec(t);
      if (m) years[m[1].toUpperCase()] = year;
    } else if (t === ')') {
      year = '';
      name = '';
    }
  }
  return years;
}

const inflight = new Map<string, Promise<DatCache | null>>();

/** The database for one console (downloaded only the first time it's needed). */
async function loadDat(system: SystemId): Promise<DatCache | null> {
  const name = SYSTEMS[system].libretro;
  const key = `dat:${name}`;
  const cached = await kvGet<DatCache>(key).catch(() => undefined);
  if (cached && Date.now() - cached.at < DAT_MAX_AGE) return cached;
  if (inflight.has(key)) return inflight.get(key)!;
  const p = (async () => {
    try {
      const file = encodeURIComponent(name) + '.dat';
      const [names, years] = await Promise.all([
        fetch(`${DB_BASE}/no-intro/${file}`).then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status))))),
        fetch(`${DB_BASE}/releaseyear/${file}`)
          .then((r) => (r.ok ? r.text() : ''))
          .catch(() => ''),
      ]);
      const dat: DatCache = { at: Date.now(), names: parseNames(names), years: parseYears(years) };
      await kvSet(key, dat).catch(() => {});
      return dat;
    } catch {
      return cached ?? null; // offline: an old copy is better than nothing
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, p);
  return p;
}

export interface Identity {
  crc: string;
  /** The console it was found under (a .gb that is really in the Color list, …). */
  system: SystemId;
  officialName?: string;
  year?: string;
}

export async function identifyRom(system: SystemId, bytes: Uint8Array): Promise<Identity> {
  const crcs = romCrcs(system, bytes);
  const tryOn: SystemId[] = [system];
  if (system === 'gb') tryOn.push('gbc');
  if (system === 'gbc') tryOn.push('gb');
  for (const sys of tryOn) {
    const dat = await loadDat(sys);
    if (!dat) continue;
    for (const crc of crcs) {
      const name = dat.names[crc];
      if (name) return { crc, system: sys, officialName: name, year: dat.years[crc] || dat.years[`n:${displayName(name)}`] };
    }
  }
  return { crc: crcs[0], system };
}

/** libretro thumbnails: & * / : ` < > ? \ | become _. */
export const thumbName = (name: string) => name.replace(/[&*/:`<>?\\|]/g, '_');

export function boxartUrl(system: SystemId, officialName?: string): string | null {
  if (!officialName) return null;
  return `${THUMBS}/${encodeURIComponent(SYSTEMS[system].libretro)}/Named_Boxarts/${encodeURIComponent(thumbName(officialName))}.png`;
}

export function snapUrl(system: SystemId, officialName?: string): string | null {
  if (!officialName) return null;
  return `${THUMBS}/${encodeURIComponent(SYSTEMS[system].libretro)}/Named_Snaps/${encodeURIComponent(thumbName(officialName))}.png`;
}

/** "Sonic The Hedgehog (USA, Europe)" → "Sonic The Hedgehog". */
export const displayName = (officialName: string) =>
  officialName.replace(/\s*\([^)]*\)/g, '').replace(/\s*\[[^\]]*\]/g, '').trim() || officialName;
