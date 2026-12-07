import { uploadChunkedBlobAsset } from '../../utils/media';
import { rememberSticker } from '../stickerMedia';
import { addSticker, createPack, nextStickerOrder, updateSticker, type PackType, type Sticker, type StickerPack } from '../stickerStore';

export async function uploadStickerFile(uid: string, blob: Blob, onProgress?: (f: number) => void): Promise<string> {
  // An iPhone can't make WebP and gives a PNG instead: label the file with what it really is.
  const mimeType = /^image\/(webp|png|gif)$/.test(blob.type) ? blob.type : 'image/webp';
  const id = await uploadChunkedBlobAsset({ ownerUid: uid, kind: 'sticker', mimeType, blob, onProgress });
  rememberSticker(id, blob);
  return id;
}

/** The original picture / clip, kept so the sticker can be edited again (best effort). */
export async function uploadStickerSource(uid: string, blob: Blob): Promise<string> {
  if (blob.size > 8.5 * 1024 * 1024) return '';
  try {
    return await uploadChunkedBlobAsset({ ownerUid: uid, kind: 'sticker_src', mimeType: blob.type || 'application/octet-stream', blob });
  } catch {
    return '';
  }
}

export interface PackChoice {
  pack?: StickerPack;
  create?: { name: string; iconRef: string; type: PackType };
}

export async function resolvePack(uid: string, choice: PackChoice): Promise<StickerPack> {
  if (choice.pack) return choice.pack;
  const c = choice.create!;
  const id = await createPack({ uid, name: c.name, iconRef: c.iconRef, type: c.type });
  return {
    id,
    name: c.name,
    iconRef: c.iconRef,
    type: c.type,
    ownerUid: uid,
    visibility: c.type === 'personal' ? 'private' : 'shared',
    order: nextStickerOrder(),
    createdAtMs: Date.now(),
  };
}

export async function saveNewSticker(p: {
  uid: string;
  choice: PackChoice;
  file: Blob;
  thumb?: Blob | null;
  animated: boolean;
  durationMs?: number;
  source?: Blob | null;
  settings: string;
  onProgress?: (f: number) => void;
}): Promise<Sticker> {
  const pack = await resolvePack(p.uid, p.choice);
  const mediaRef = await uploadStickerFile(p.uid, p.file, (f) => p.onProgress?.(f * 0.7));
  const thumbRef = p.thumb ? await uploadStickerFile(p.uid, p.thumb) : '';
  p.onProgress?.(0.8);
  const editSourceRef = p.source ? await uploadStickerSource(p.uid, p.source) : '';
  p.onProgress?.(0.95);
  const s = await addSticker({
    uid: p.uid,
    pack,
    mediaRef,
    thumbRef,
    animated: p.animated,
    durationMs: p.durationMs,
    editSourceRef,
    editSettings: editSourceRef ? p.settings : '',
  });
  p.onProgress?.(1);
  return s;
}

/** Re-edited: new files, same sticker (old chat messages keep the old picture). */
export async function saveEditedSticker(p: {
  uid: string;
  sticker: Sticker;
  file: Blob;
  thumb?: Blob | null;
  animated: boolean;
  durationMs?: number;
  settings: string;
  onProgress?: (f: number) => void;
}) {
  const mediaRef = await uploadStickerFile(p.uid, p.file, (f) => p.onProgress?.(f * 0.8));
  const thumbRef = p.thumb ? await uploadStickerFile(p.uid, p.thumb) : '';
  await updateSticker(p.sticker, {
    mediaRef,
    thumbRef,
    animated: p.animated,
    durationMs: Math.round(p.durationMs || 0),
    editSettings: p.sticker.editSourceRef ? p.settings : '',
  });
  p.onProgress?.(1);
}
