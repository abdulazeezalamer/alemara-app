import React, { useEffect, useState } from 'react';
import { PaperPlaneRight, PencilSimple, Star, Trash, X } from '@phosphor-icons/react';
import { SheetPortal } from '../components/SheetPortal';
import { BUILTIN_PACK, builtinLabel, parseStickerKey } from './stickerKeys';
import { StickerView } from './StickerView';
import { getStickerInfo, type Sticker, type StickerPack } from './stickerStore';

/**
 * The big preview: long-press in the panel, or a tap on a sticker in the chat.
 * Shows which pack it is from and who made it, ⭐ for favourites, «أرسله», and
 * edit / delete for its owner (or the admin).
 */
export const StickerPreview: React.FC<{
  value: string;
  /** Already known (from the panel); otherwise read for cloud stickers. */
  sticker?: Sticker | null;
  pack?: StickerPack | null;
  uid: string;
  isAdmin?: boolean;
  isFavorite: boolean;
  nameOf: (uid: string) => string;
  onToggleFavorite?: () => void;
  onSend?: () => void;
  onEdit?: (s: Sticker) => void;
  onDelete?: (s: Sticker) => void;
  /** e.g. «شيله من ملصقاتي» for an old sticker kept on the phone. */
  extra?: { label: string; onClick: () => void } | null;
  onClose: () => void;
}> = ({ value, sticker: given, pack: givenPack, uid, isAdmin, isFavorite, nameOf, onToggleFavorite, onSend, onEdit, onDelete, extra, onClose }) => {
  const ref = parseStickerKey(value);
  const [info, setInfo] = useState<{ sticker: Sticker; pack: StickerPack | null } | null>(
    given ? { sticker: given, pack: givenPack || null } : null
  );
  useEffect(() => {
    if (given || ref?.kind !== 'cloud') return;
    let alive = true;
    getStickerInfo(ref.id).then((r) => alive && setInfo(r));
    return () => {
      alive = false;
    };
  }, [given, ref?.kind, ref?.kind === 'cloud' ? ref.id : '']);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const s = info?.sticker || null;
  const packName =
    ref?.kind === 'builtin' ? BUILTIN_PACK.name : ref?.kind === 'legacy' ? 'ملصقاتي القديمة' : info?.pack?.name || '';
  const by = ref?.kind === 'builtin' ? builtinLabel(value) : s ? `سوّاه ${nameOf(s.createdBy)}` : '';
  const mine = !!s && (s.createdBy === uid || s.ownerUid === uid || !!isAdmin);

  return (
    <SheetPortal>
      <div
        dir="rtl"
        onClick={onClose}
        style={{ fontFamily: "'Tajawal', 'Cairo', sans-serif" }}
        className="chat-fade-in fixed inset-0 z-[70] flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center"
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="w-full max-w-md rounded-t-[26px] border border-[#D4AF37]/30 bg-[#1E130C] px-4 pb-[calc(env(safe-area-inset-bottom)+18px)] pt-3 shadow-2xl sm:rounded-[26px]"
        >
          <div className="flex items-center justify-between">
            <button type="button" onClick={onClose} aria-label="سكّر" className="flex h-9 w-9 items-center justify-center rounded-full text-[#D4AF37]">
              <X weight="bold" className="h-5 w-5" />
            </button>
            <div className="min-w-0 flex-1 px-2 text-center">
              <p className="truncate text-[15px] font-extrabold text-[#F0CF7C]">{packName || 'ملصق'}</p>
              {by && <p className="truncate text-[12px] text-[#B9A68A]">{by}</p>}
            </div>
            <span className="w-9" />
          </div>
          <div className="flex justify-center py-4">
            <StickerView value={value} size={220} forcePlay />
          </div>
          {confirmDelete && s ? (
            <div className="space-y-2">
              <p className="text-center text-[14px] font-bold text-[#F1E6D4]">أكيد تحذف هالملصق؟ الرسايل القديمة يبقى فيها.</p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="h-12 flex-1 rounded-2xl bg-[#2B1D13] text-[14.5px] font-bold text-[#F1E6D4]"
                >
                  لا خلّه
                </button>
                <button
                  type="button"
                  onClick={() => onDelete?.(s)}
                  className="h-12 flex-1 rounded-2xl bg-red-600/90 text-[14.5px] font-extrabold text-white"
                >
                  احذفه
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {onToggleFavorite && (
                <button
                  type="button"
                  onClick={onToggleFavorite}
                  className="flex h-12 flex-1 items-center justify-center gap-1.5 rounded-2xl bg-[#2B1D13] text-[14.5px] font-bold text-[#F1E6D4]"
                >
                  <Star weight={isFavorite ? 'fill' : 'duotone'} className="h-5 w-5 text-[#F0CF7C]" />
                  {isFavorite ? 'شيله من المفضلة' : 'أضف للمفضلة'}
                </button>
              )}
              {onSend && (
                <button
                  type="button"
                  onClick={onSend}
                  style={{ background: 'linear-gradient(145deg,#F3D98B,#C99A3A)' }}
                  className="flex h-12 flex-1 items-center justify-center gap-1.5 rounded-2xl text-[14.5px] font-extrabold text-[#1A110B]"
                >
                  <PaperPlaneRight weight="duotone" className="h-5 w-5 -scale-x-100" />
                  أرسله
                </button>
              )}
              {mine && s && onEdit && (
                <button
                  type="button"
                  onClick={() => onEdit(s)}
                  className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-2xl border border-[#D4AF37]/25 text-[13.5px] font-bold text-[#F1E6D4]"
                >
                  <PencilSimple weight="duotone" className="h-4.5 w-4.5 text-[#D4AF37]" />
                  عدّله
                </button>
              )}
              {extra && (
                <button
                  type="button"
                  onClick={extra.onClick}
                  className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-2xl border border-red-500/30 text-[13.5px] font-bold text-red-300"
                >
                  <Trash weight="duotone" className="h-4.5 w-4.5" />
                  {extra.label}
                </button>
              )}
              {mine && s && onDelete && (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-2xl border border-red-500/30 text-[13.5px] font-bold text-red-300"
                >
                  <Trash weight="duotone" className="h-4.5 w-4.5" />
                  احذفه
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </SheetPortal>
  );
};
