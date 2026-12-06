import React from 'react';
import { Star } from '@phosphor-icons/react';
import { RetroCover } from './RetroCover';
import type { RetroGame } from './romStore';
import { NINTENDO_RED, SEGA_BLUE, SYSTEMS, type SystemId } from './systems';

/** Shelf height in px: every box keeps its real shape, so widths differ by console. */
const SHELF_H = 148;

/** The console's mark on its shelf (drawn in code, in its colour). */
export const SystemBadge: React.FC<{ system: SystemId }> = ({ system }) => {
  const sys = SYSTEMS[system];
  const sega = sys.brand === 'sega';
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[10px] font-black tracking-wider text-white shadow"
      style={{ background: sega ? SEGA_BLUE : NINTENDO_RED, fontFamily: 'Arial Black, Arial, sans-serif' }}
      dir="ltr"
    >
      <span className={sega ? '' : 'rounded-full border border-white/80 px-1.5'}>{sega ? 'SEGA' : 'Nintendo'}</span>
      <span className="opacity-80">{sys.badge}</span>
    </span>
  );
};

export const ShelfRow: React.FC<{
  title: React.ReactNode;
  games: RetroGame[];
  color?: string;
  onOpen: (g: RetroGame, el: HTMLElement) => void;
  onScrolled?: () => void;
}> = ({ title, games, color = '#D4AF37', onOpen, onScrolled }) => {
  const lastPage = React.useRef(0);
  return (
    <section className="space-y-2">
      <div className="flex items-center gap-2">
        <span className="h-4 w-1 rounded-full" style={{ background: color }} aria-hidden />
        {title}
        <span className="text-[11px] text-[#8E7963] tabular-nums">{games.length}</span>
      </div>
      <div
        dir="rtl"
        className="-mx-4 flex items-end gap-3 overflow-x-auto px-4 pb-3 pt-1 snap-x [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        style={{ background: `linear-gradient(180deg, transparent 70%, ${color}22 100%)` }}
        onScroll={(e) => {
          // A soft click every «page» turned (not on every pixel).
          const page = Math.round(Math.abs(e.currentTarget.scrollLeft) / 120);
          if (page !== lastPage.current) {
            lastPage.current = page;
            onScrolled?.();
          }
        }}
      >
        {games.map((g) => {
          const sys = SYSTEMS[g.system];
          return (
            <button
              key={g.id}
              type="button"
              aria-label={g.title}
              onClick={(e) => onOpen(g, e.currentTarget)}
              className="group relative shrink-0 snap-start text-right transition-transform active:scale-95"
              style={{ width: Math.round(SHELF_H * sys.boxAspect) }}
            >
              <RetroCover
                system={g.system}
                title={g.title}
                officialName={g.officialName}
                customCover={g.customCover}
                className="rounded-md shadow-[0_10px_18px_rgba(0,0,0,0.6),0_2px_0_rgba(255,255,255,0.06)_inset] ring-1 ring-black/40"
              />
              {g.favorite && (
                <Star weight="fill" className="absolute left-1 top-1 h-4 w-4 text-[#F3D98B] drop-shadow" aria-label="مفضلة" />
              )}
              <p className="mt-1.5 truncate text-[11px] font-bold text-[#E8DAC6]">{g.title}</p>
            </button>
          );
        })}
      </div>
    </section>
  );
};
