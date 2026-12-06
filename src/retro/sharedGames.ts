import { useEffect, useState } from 'react';
import { collection, deleteDoc, doc, limit, onSnapshot, query, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '../firebaseConfig';
import { deleteMediaAsset, fetchChunkedBlobUrl, uploadChunkedBlobAsset } from '../utils/media';
import { identifyRom, displayName } from './identify';
import { readRomFile, titleFromFileName } from './romFile';
import { getRom, putRom } from './romStore';
import { isSystemId, type SystemId } from './systems';

/**
 * «ألعاب الربع المجانية»: games the admin put up for everyone (free / homebrew only).
 * sharedGames/{id} holds the details; the file is a chunked media doc (kind game_rom,
 * at most 8 MB), the same free Firestore storage as voice notes and stories.
 * Only the admin writes; approved members read. A member's phone keeps a copy once
 * it has downloaded it.
 */

export const SHARED_MAX_BYTES = 8 * 1024 * 1024;

export interface SharedGame {
  id: string;
  title: string;
  system: SystemId;
  fileName: string;
  crc: string;
  size: number;
  mediaId: string;
  officialName?: string;
  year?: string;
  addedBy: string;
}

export function useSharedGames(enabled: boolean): SharedGame[] {
  const [list, setList] = useState<SharedGame[]>([]);
  useEffect(() => {
    if (!enabled) return;
    return onSnapshot(
      query(collection(db, 'sharedGames'), limit(100)),
      (snap) =>
        setList(
          snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<SharedGame, 'id'>) }))
            .filter((g) => isSystemId(g.system) && !!g.mediaId)
        ),
      () => setList([])
    );
  }, [enabled]);
  return list;
}

/** Local id of the phone's copy of a shared game. */
export const sharedLocalId = (id: string) => `shared_${id}`;

/** The shared game's file: this phone's copy, or downloaded once and kept. */
export async function fetchSharedRom(g: SharedGame): Promise<Blob> {
  const local = await getRom(sharedLocalId(g.id));
  if (local) return local;
  const url = await fetchChunkedBlobUrl(g.mediaId, 'application/octet-stream');
  if (!url) throw new Error('ما قدرت أنزّل اللعبة.');
  const blob = await (await fetch(url)).blob();
  await putRom(sharedLocalId(g.id), blob).catch(() => {});
  return blob;
}

/** Admin: reads, identifies and uploads one game for everyone. */
export async function uploadSharedGame(
  uid: string,
  file: File,
  onProgress?: (f: number) => void
): Promise<void> {
  const rom = await readRomFile(file);
  if (rom.bytes.length > SHARED_MAX_BYTES) throw new Error('اللعبة أكبر من 8 ميقا.');
  const who = await identifyRom(rom.system, rom.bytes);
  const mediaId = await uploadChunkedBlobAsset({
    ownerUid: uid,
    kind: 'game_rom',
    mimeType: 'application/octet-stream',
    blob: new Blob([rom.bytes]),
    onProgress,
  });
  const id = `sg${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const data: Record<string, unknown> = {
    title: (who.officialName ? displayName(who.officialName) : titleFromFileName(rom.fileName)).slice(0, 80),
    system: who.system,
    fileName: rom.fileName.slice(0, 120),
    crc: who.crc,
    size: rom.bytes.length,
    mediaId,
    addedBy: uid,
    createdAt: serverTimestamp(),
  };
  if (who.officialName) data.officialName = who.officialName.slice(0, 200);
  if (who.year) data.year = who.year;
  try {
    await setDoc(doc(db, 'sharedGames', id), data);
  } catch (e) {
    await deleteMediaAsset(mediaId).catch(() => {});
    throw e;
  }
}

export async function deleteSharedGame(g: SharedGame): Promise<void> {
  await deleteDoc(doc(db, 'sharedGames', g.id));
  await deleteMediaAsset(g.mediaId).catch(() => {});
}
