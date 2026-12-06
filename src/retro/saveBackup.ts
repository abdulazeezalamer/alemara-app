import { collection, deleteDoc, doc, getDocs, limit, query, serverTimestamp, setDoc, where } from 'firebase/firestore';
import { db } from '../firebaseConfig';
import { putSave, type RetroGame, type RetroSave, type SaveSlot } from './romStore';

/**
 * Optional: a copy of small saves (< 512 KB packed) in Firestore under the member's
 * own account — users/{uid}/gameSaves/{crc}_{slot} — so they come back on a new
 * phone. Only he reads or writes them. Off unless he switches it on.
 */

const KEY = 'alemara.retro.backup';
export const BACKUP_MAX_BYTES = 512 * 1024;

export const backupOn = () => {
  try {
    return localStorage.getItem(KEY) === 'on';
  } catch {
    return false;
  }
};
export const setBackupOn = (on: boolean) => {
  try {
    localStorage.setItem(KEY, on ? 'on' : 'off');
  } catch {
    /* ignore */
  }
};

function toB64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromB64(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i += 1) out[i] = s.charCodeAt(i);
  return out;
}

async function pack(blob: Blob | null): Promise<string | null> {
  if (!blob) return null;
  const { gzipSync } = await import('fflate');
  return toB64(gzipSync(new Uint8Array(await blob.arrayBuffer()), { level: 6 }));
}
async function unpack(b64: string): Promise<Blob> {
  const { gunzipSync } = await import('fflate');
  return new Blob([gunzipSync(fromB64(b64)) as Uint8Array<ArrayBuffer>]);
}

/** The key a save is known by on any phone: the game's CRC (same file → same game). */
const backupKey = (g: RetroGame) => g.crc || g.id;
const docId = (g: RetroGame, slot: SaveSlot) => `${backupKey(g)}_${slot}`.replace(/[^A-Za-z0-9_-]/g, '_');

/** Copies one save up, if switched on and small enough. Silent on failure. */
export async function backupSave(uid: string | undefined, g: RetroGame, s: RetroSave): Promise<boolean> {
  if (!uid || !backupOn()) return false;
  try {
    const state = await pack(s.state);
    const sram = await pack(s.sram);
    if (!state || state.length * 0.75 > BACKUP_MAX_BYTES || (sram && sram.length > 180000)) return false;
    const data: Record<string, unknown> = {
      key: backupKey(g),
      system: g.system,
      title: g.title.slice(0, 80),
      slot: String(s.slot),
      state,
      at: serverTimestamp(),
    };
    if (sram) data.sram = sram;
    await setDoc(doc(db, 'users', uid, 'gameSaves', docId(g, s.slot)), data);
    return true;
  } catch {
    return false;
  }
}

export interface BackupEntry {
  id: string;
  slot: SaveSlot;
  state: string;
  sram?: string;
  atMs: number;
}

/** This game's saves in the backup. */
export async function listBackups(uid: string | undefined, g: RetroGame): Promise<BackupEntry[]> {
  if (!uid) return [];
  try {
    const snap = await getDocs(query(collection(db, 'users', uid, 'gameSaves'), where('key', '==', backupKey(g)), limit(4)));
    return snap.docs.map((d) => {
      const v = d.data() as { slot: string; state: string; sram?: string; at?: { toMillis?: () => number } };
      const slot: SaveSlot = v.slot === 'auto' ? 'auto' : (Number(v.slot) as 1 | 2 | 3);
      return { id: d.id, slot, state: v.state, sram: v.sram, atMs: v.at?.toMillis?.() ?? Date.now() };
    });
  } catch {
    return [];
  }
}

/** Puts the backed-up saves on this phone (slots it doesn't have, or older ones). */
export async function restoreBackups(g: RetroGame, entries: BackupEntry[], local: RetroSave[]): Promise<number> {
  let n = 0;
  for (const e of entries) {
    const cur = local.find((s) => s.slot === e.slot);
    if (cur && cur.at >= e.atMs) continue;
    await putSave({
      gameId: g.id,
      slot: e.slot,
      state: await unpack(e.state),
      sram: e.sram ? await unpack(e.sram) : null,
      shot: null,
      at: e.atMs,
    });
    n += 1;
  }
  return n;
}

export async function deleteBackup(uid: string, id: string) {
  await deleteDoc(doc(db, 'users', uid, 'gameSaves', id)).catch(() => {});
}
