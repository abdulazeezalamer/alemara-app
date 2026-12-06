/**
 * Per-user, on-device chat state (never leaves the phone):
 * - messages deleted "for me"
 * - starred (favourite) messages
 * - "my stickers" made from images / videos / stickers in the chat
 * plus helpers to save / share media files.
 */
import { useCallback, useEffect, useState } from 'react';

const key = (uid: string, name: string) => `alemara:${uid}:${name}`;

function readJson<T>(k: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(k);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(k: string, value: unknown) {
  try {
    localStorage.setItem(k, JSON.stringify(value));
  } catch {
    // storage full / private mode: ignore
  }
}

/** React state mirrored into localStorage under alemara:<uid>:<name>. */
export function useLocalList<T>(uid: string, name: string, fallback: T) {
  const storageKey = key(uid, name);
  const [value, setValue] = useState<T>(() => readJson(storageKey, fallback));

  useEffect(() => {
    setValue(readJson(storageKey, fallback));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  const update = useCallback(
    (fn: (prev: T) => T) => {
      setValue((prev) => {
        const next = fn(prev);
        writeJson(storageKey, next);
        return next;
      });
    },
    [storageKey]
  );

  return [value, update] as const;
}

export interface StarredEntry {
  threadId: string;
  /** For private threads: the other member's uid, to reopen the chat. */
  peerUid?: string;
  /** Shown by the live name; senderName is the fallback (older entries have no uid). */
  senderUid?: string;
  senderName: string;
  preview: string;
  createdAtMs: number;
}

/* ---------- Save / share media ---------- */

const EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
};

export async function mediaSrcToFile(src: string, baseName: string): Promise<File> {
  const res = await fetch(src);
  const blob = await res.blob();
  const mime = blob.type || (src.startsWith('data:') ? src.slice(5, src.indexOf(';')) : '');
  const ext = EXT_BY_MIME[mime] || mime.split('/')[1] || 'bin';
  return new File([blob], `${baseName}.${ext}`, { type: mime || 'application/octet-stream' });
}

const isIOS = () =>
  typeof navigator !== 'undefined' &&
  (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

const canShareFile = (file: File) =>
  typeof navigator !== 'undefined' &&
  typeof navigator.canShare === 'function' &&
  navigator.canShare({ files: [file] });

/**
 * Save a photo / video to the phone. On iPhone the share sheet is the only way to reach
 * "Save Image" / "Save Video", so we open it there; elsewhere we download the file.
 * Returns 'shared' | 'downloaded' | 'cancelled'.
 */
export async function saveMediaToDevice(
  src: string,
  baseName: string
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const file = await mediaSrcToFile(src, baseName);
  if (isIOS() && canShareFile(file)) {
    try {
      await navigator.share({ files: [file] });
      return 'shared';
    } catch {
      return 'cancelled';
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  return 'downloaded';
}

/** Open the system share sheet with the file. Returns false if sharing isn't supported. */
export async function shareMediaFile(src: string, baseName: string): Promise<boolean | 'cancelled'> {
  const file = await mediaSrcToFile(src, baseName);
  if (!canShareFile(file)) return false;
  try {
    await navigator.share({ files: [file] });
    return true;
  } catch {
    return 'cancelled';
  }
}

export const lightHaptic = () => {
  try {
    navigator.vibrate?.(12);
  } catch {
    // not supported
  }
};
