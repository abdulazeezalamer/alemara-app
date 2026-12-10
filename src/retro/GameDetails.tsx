import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Image as ImageIcon, PencilSimple, Play, Star, Trash } from '@phosphor-icons/react';
import { SheetPortal } from '../components/SheetPortal';
import { snapUrl } from './identify';
import { RetroCover } from './RetroCover';
import { deleteGame, updateGame, type RetroGame } from './romStore';
import { markShelfDelete } from './sharedGames';
import { SYSTEMS } from './systems';

/** A picture from the member's photos, made small enough for the shelf (JPEG, ≤ 600 px). */
async function shrinkImage(file: File): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 600 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    const out = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.85));
    return out || file;
  } catch {
    return file;
  }
}

const playsText = (n: number) =>
  n <= 0 ? 'ما لعبتها للحين' : n === 1 ? 'لعبتها مرة' : n === 2 ? 'لعبتها مرتين' : n <= 10 ? `لعبتها ${n} مرات` : `لعبتها ${n} مرة`;

export interface DetailsGame extends RetroGame {
  /** A game from «ألعاب الربع المجانية» (not his to rename or delete). */
  shared?: boolean;
}

/**
 * The page behind a cover: big box art, name, console, year, a picture from the game,
 * how many times he played it, and a big «العب».
 */
export const GameDetails: React.FC<{
  game: DetailsGame;
  hasSave: boolean;
  onPlay: (resume: boolean, from: DOMRect | null) => void;
  onClose: () => void;
  extra?: React.ReactNode;
}> = ({ game, hasSave, onPlay, onClose, extra }) => {
  const sys = SYSTEMS[game.system];
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(game.title);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [snapFailed, setSnapFailed] = useState(false);
  const coverRef = useRef<HTMLDivElement>(null);
  const pickRef = useRef<HTMLInputElement>(null);
  const snap = snapUrl(game.system, game.officialName);

  useEffect(() => setName(game.title), [game.title]);

  const saveName = async () => {
    const t = name.trim().slice(0, 80);
    setEditing(false);
    if (t && t !== game.title) await updateGame(game.id, { title: t });
    else setName(game.title);
  };

  const rect = () => coverRef.current?.getBoundingClientRect() ?? null;

  return (
    <SheetPortal>
      <div dir="rtl" className="fixed inset-0 z-[70] overflow-y-auto bg-[#140C07]" role="dialog" aria-label={game.title}>
        <div
          className="absolute inset-x-0 top-0 h-72 opacity-50"
          style={{ background: `linear-gradient(180deg, ${sys.color} 0%, transparent 100%)` }}
          aria-hidden
        />
        <div className="relative mx-auto max-w-lg px-4 pb-[calc(env(safe-area-inset-bottom)+28px)] pt-[calc(env(safe-area-inset-top)+12px)]">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-black/30 px-3 text-xs font-bold text-[#F3D98B]"
            >
              <ArrowRight className="h-4 w-4" />
              رجوع
            </button>
            {!game.shared && (
              <button
                type="button"
                aria-label={game.favorite ? 'شيلها من المفضلة' : 'حطها بالمفضلة'}
                aria-pressed={!!game.favorite}
                onClick={() => void updateGame(game.id, { favorite: !game.favorite })}
                className="flex h-11 w-11 items-center justify-center rounded-full bg-black/30"
              >
                <Star weight={game.favorite ? 'fill' : 'regular'} className={`h-6 w-6 ${game.favorite ? 'text-[#F3D98B]' : 'text-[#E8DAC6]'}`} />
              </button>
            )}
          </div>

          <div ref={coverRef} className="mx-auto mt-4" style={{ width: sys.boxAspect >= 1 ? '78%' : '56%' }}>
            <RetroCover
              system={game.system}
              title={game.title}
              officialName={game.officialName}
              customCover={game.customCover}
              className="rounded-xl shadow-[0_18px_40px_rgba(0,0,0,0.65)] ring-1 ring-white/10"
            />
          </div>

          <div className="mt-5 text-center">
            {editing ? (
              <input
                autoFocus
                value={name}
                maxLength={80}
                onChange={(e) => setName(e.target.value)}
                onBlur={() => void saveName()}
                onKeyDown={(e) => e.key === 'Enter' && void saveName()}
                className="w-full rounded-xl border border-[#D4AF37]/40 bg-[#1E130C] px-3 py-2 text-center font-display text-lg font-extrabold text-[#F7EFE4] outline-none"
              />
            ) : (
              <h2 className="font-display text-xl font-extrabold text-[#F7EFE4]">{game.title}</h2>
            )}
            <p className="mt-1 text-xs font-bold" style={{ color: sys.brand === 'sega' ? '#7FA8FF' : '#FF7B82' }}>
              {sys.name}
              {game.year ? ` · ${game.year}` : ''}
            </p>
            <p className="mt-1 text-xs text-[#B9A590] tabular-nums">
              {playsText(game.plays)}
            </p>
          </div>

          <div className="mt-5 space-y-2.5">
            {hasSave && (
              <button
                type="button"
                onClick={() => onPlay(true, rect())}
                className="flex min-h-[56px] w-full items-center justify-center gap-2 rounded-2xl bg-[#D4AF37] text-lg font-extrabold text-[#1A110B] shadow-lg active:scale-[0.98]"
              >
                <Play weight="fill" className="h-6 w-6" />
                كمّل من حيث وقفت
              </button>
            )}
            <button
              type="button"
              onClick={() => onPlay(false, rect())}
              className={`flex min-h-[56px] w-full items-center justify-center gap-2 rounded-2xl text-lg font-extrabold shadow-lg active:scale-[0.98] ${
                hasSave ? 'border border-[#D4AF37]/40 bg-[#1E130C] text-[#F3D98B]' : 'bg-[#D4AF37] text-[#1A110B]'
              }`}
            >
              <Play weight="fill" className="h-6 w-6" />
              {hasSave ? 'العب من البداية' : 'العب'}
            </button>
          </div>

          {extra}

          {snap && !snapFailed && (
            <img
              src={snap}
              alt={`صورة من ${game.title}`}
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={() => setSnapFailed(true)}
              className="mt-5 w-full rounded-xl ring-1 ring-white/10 [image-rendering:pixelated]"
            />
          )}

          {!game.shared && (
            <div className="mt-6 grid grid-cols-3 gap-2 text-xs font-bold">
              <button
                type="button"
                onClick={() => setEditing(true)}
                className="flex min-h-[56px] flex-col items-center justify-center gap-1 rounded-2xl bg-[#1E130C] text-[#E8DAC6]"
              >
                <PencilSimple className="h-5 w-5 text-[#D4AF37]" />
                عدّل الاسم
              </button>
              <button
                type="button"
                onClick={() => pickRef.current?.click()}
                className="flex min-h-[56px] flex-col items-center justify-center gap-1 rounded-2xl bg-[#1E130C] text-[#E8DAC6]"
              >
                <ImageIcon className="h-5 w-5 text-[#D4AF37]" />
                {game.customCover ? 'غيّر الغلاف' : 'غلاف من صورك'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="flex min-h-[56px] flex-col items-center justify-center gap-1 rounded-2xl bg-[#1E130C] text-red-300"
              >
                <Trash className="h-5 w-5" />
                احذفها
              </button>
              {game.customCover && (
                <button
                  type="button"
                  onClick={() => void updateGame(game.id, { customCover: undefined })}
                  className="col-span-3 min-h-[40px] rounded-xl text-[#B9A590] underline"
                >
                  رجّع الغلاف الأصلي
                </button>
              )}
              <input
                ref={pickRef}
                type="file"
                accept="image/*"
                hidden
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) await updateGame(game.id, { customCover: await shrinkImage(f) });
                }}
              />
            </div>
          )}

          {confirmDelete && (
            <div className="mt-4 rounded-2xl border border-red-500/40 bg-red-950/40 p-4 text-center">
              <p className="text-sm font-bold text-red-100">تحذف «{game.title}» وحفظاتها من جوالك؟</p>
              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    await deleteGame(game.id);
                    // On the admin's phone: comes off his brothers' shelf too (the next sync).
                    await markShelfDelete(game.id);
                    onClose();
                  }}
                  className="flex-1 rounded-xl bg-red-700 py-2.5 text-sm font-extrabold text-white"
                >
                  احذفها
                </button>
                <button type="button" onClick={() => setConfirmDelete(false)} className="flex-1 rounded-xl bg-[#2B1D13] py-2.5 text-sm font-bold text-[#E8DAC6]">
                  خلها
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </SheetPortal>
  );
};
