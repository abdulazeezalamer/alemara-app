import { STICKER_OPTIONS } from '../types/diwaniya';

/**
 * A sticker message carries everything needed to draw it in its text, so a chat with
 * fifty stickers costs no extra reads:
 *   stk:<stickerId>:<mediaRef>:<thumbRef>:<durationMs>   (cloud sticker; thumbRef set = animated)
 *   sticker:coffee …                                        (the built-in pack «الإمارة»)
 *   media:<id> / video:<id>                                 (old «ملصقاتي» made from a chat photo/video)
 */

export type StickerRef =
  | { kind: 'builtin'; key: string; id: string }
  | { kind: 'legacy'; key: string; mediaId: string; video: boolean }
  | { kind: 'cloud'; key: string; id: string; mediaRef: string; thumbRef: string; animated: boolean; durationMs: number };

const SAFE = /^[A-Za-z0-9_-]{1,128}$/;

export function stickerKey(s: { id: string; mediaRef: string; thumbRef?: string; durationMs?: number }): string {
  return `stk:${s.id}:${s.mediaRef}:${s.thumbRef || ''}:${Math.max(0, Math.round(s.durationMs || 0))}`;
}

export function parseStickerKey(raw: string | null | undefined): StickerRef | null {
  const key = (raw || '').trim();
  if (!key) return null;
  if (key.startsWith('stk:')) {
    const [, id, mediaRef, thumbRef = '', dur = '0'] = key.split(':');
    if (!SAFE.test(id || '') || !SAFE.test(mediaRef || '') || (thumbRef && !SAFE.test(thumbRef))) return null;
    return { kind: 'cloud', key, id, mediaRef, thumbRef, animated: !!thumbRef, durationMs: Number(dur) || 0 };
  }
  if (key.startsWith('media:') || key.startsWith('video:')) {
    const mediaId = key.slice(key.indexOf(':') + 1);
    if (!SAFE.test(mediaId)) return null;
    return { kind: 'legacy', key, mediaId, video: key.startsWith('video:') };
  }
  if (key.startsWith('sticker:')) return { kind: 'builtin', key, id: key };
  return null;
}

export const isStickerKey = (v: string) => parseStickerKey(v) !== null;

/* ---------------- The built-in pack «الإمارة» ---------------- */

export const BUILTIN_PACK_ID = 'builtin_alemara';
export const BUILTIN_PACK = {
  id: BUILTIN_PACK_ID,
  name: 'الإمارة',
  icon: 'sticker:crown',
  stickers: STICKER_OPTIONS.map((o) => ({ key: o.id as string, label: o.label as string })),
};
export const builtinLabel = (key: string) => BUILTIN_PACK.stickers.find((s) => s.key === key)?.label || 'ملصق';

/* ---------------- Limits (same as WhatsApp) ---------------- */

export const STICKER_PX = 512;
export const STICKER_STATIC_MAX = 100 * 1024;
export const STICKER_ANIMATED_MAX = 500 * 1024;
export const STICKER_MAX_DURATION_MS = 10_000;
export const STICKER_CHAT_PX = 160;
