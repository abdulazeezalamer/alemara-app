import React, { useEffect, useState } from 'react';
import { ArrowRight } from '@phosphor-icons/react';
import { listSaves, type RetroSave, type SaveSlot } from './romStore';

const fmt = new Intl.DateTimeFormat('ar', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

const SlotShot: React.FC<{ save?: RetroSave }> = ({ save }) => {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!save?.shot) {
      setUrl(null);
      return;
    }
    const u = URL.createObjectURL(save.shot);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [save]);
  return (
    <div className="aspect-[4/3] w-full overflow-hidden rounded-xl bg-black/60 ring-1 ring-white/10">
      {url ? (
        <img src={url} alt="" className="h-full w-full object-cover [image-rendering:pixelated]" />
      ) : (
        <div className="flex h-full items-center justify-center text-[11px] text-[#8E7963]">{save ? '💾' : 'فاضية'}</div>
      )}
    </div>
  );
};

/** The three save slots (and, to load, the automatic one), with picture and time. */
export const SaveSlots: React.FC<{
  gameId: string;
  mode: 'save' | 'load';
  version: number;
  onPick: (slot: SaveSlot, save?: RetroSave) => void;
  onBack: () => void;
}> = ({ gameId, mode, version, onPick, onBack }) => {
  const [saves, setSaves] = useState<RetroSave[] | null>(null);
  useEffect(() => {
    listSaves(gameId)
      .then(setSaves)
      .catch(() => setSaves([]));
  }, [gameId, version]);

  const slots: SaveSlot[] = mode === 'load' ? ['auto', 1, 2, 3] : [1, 2, 3];
  return (
    <div className="mt-4 space-y-3 border-t border-[#D4AF37]/20 pt-3 text-right" dir="rtl">
      <button type="button" onClick={onBack} className="inline-flex items-center gap-1 text-xs font-bold text-[#F3D98B]">
        <ArrowRight className="h-4 w-4" />
        رجوع للقائمة
      </button>
      <p className="text-xs font-extrabold text-[#F3D98B]">{mode === 'save' ? 'احفظ بخانة' : 'استرجع من'}</p>
      <div className={`grid gap-2 ${mode === 'load' ? 'grid-cols-2' : 'grid-cols-3'}`}>
        {slots.map((slot) => {
          const s = saves?.find((x) => x.slot === slot);
          const disabled = mode === 'load' && !s;
          return (
            <button
              key={String(slot)}
              type="button"
              disabled={disabled || saves === null}
              onClick={() => onPick(slot, s)}
              data-slot={String(slot)}
              className="rounded-2xl bg-[#140C07] p-2 text-right disabled:opacity-40 active:bg-[#2B1D13]"
            >
              <SlotShot save={s} />
              <p className="mt-1 text-[11px] font-extrabold text-[#E8DAC6]">{slot === 'auto' ? 'تلقائي' : `خانة ${slot}`}</p>
              <p className="text-[10px] text-[#8E7963]">{s ? fmt.format(s.at) : '—'}</p>
            </button>
          );
        })}
      </div>
    </div>
  );
};
