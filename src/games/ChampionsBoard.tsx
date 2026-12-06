import React, { useMemo, useState } from 'react';
import { Trophy, X } from '@phosphor-icons/react';
import { FaceCircle } from '../components/FaceCircle';
import { SHEET_PANEL, SheetPortal } from '../components/SheetPortal';
import { useMemberNames } from '../utils/memberNames';
import { CHAMPION_GAMES, rankGame, useGameStats } from './gameStats';

/**
 * «لوحة الأبطال 🏆»: one card per game with its top player (face, name, points).
 * The cards scroll sideways; tapping one opens that game's full ranking.
 * Reads the shared gameStats collection, so any game that records there shows up.
 */
export const ChampionsBoard: React.FC<{
  enabled: boolean;
  games?: Array<{ id: string; title: string; emoji: string }>;
}> = ({ enabled, games = CHAMPION_GAMES }) => {
  const { stats, loaded } = useGameStats(enabled);
  const names = useMemberNames();
  const [openGame, setOpenGame] = useState<string | null>(null);

  const ranked = useMemo(() => {
    const map = new Map<string, ReturnType<typeof rankGame>>();
    games.forEach((g) => map.set(g.id, rankGame(stats, g.id)));
    return map;
  }, [stats, games]);

  const open = games.find((g) => g.id === openGame) || null;
  const openList = open ? ranked.get(open.id) || [] : [];

  return (
    <section aria-label="لوحة الأبطال" className="space-y-2">
      <div className="flex items-center gap-2">
        <Trophy weight="duotone" className="h-5 w-5 text-[#D4AF37]" />
        <h2 className="font-display text-base font-extrabold text-[#F3D98B]">لوحة الأبطال 🏆</h2>
      </div>
      <div
        dir="rtl"
        className="-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {games.map((g) => {
          const top = ranked.get(g.id)?.[0];
          const member = top ? names.memberOf(top.uid) : undefined;
          return (
            <button
              key={g.id}
              type="button"
              onClick={() => setOpenGame(g.id)}
              className="snap-start shrink-0 w-[68%] max-w-[260px] rounded-3xl border border-[#D4AF37]/35 bg-gradient-to-bl from-[#2A1B12] to-[#140C07] p-3.5 text-right shadow-lg active:scale-[0.98] transition-transform"
            >
              <p className="text-[11px] font-bold text-[#B9A590]">
                {g.emoji} {g.title}
              </p>
              {top ? (
                <div className="mt-2 flex items-center gap-2.5">
                  <div className="relative">
                    <FaceCircle avatarKey={member?.avatarKey || ''} uid={top.uid} name={names.getFirstName(top.uid)} size={44} />
                    <span className="absolute -top-2 -left-1 text-base" aria-hidden>
                      👑
                    </span>
                  </div>
                  <div className="min-w-0">
                    <p className="truncate font-display text-sm font-extrabold text-[#F7EFE4]">
                      {names.getFirstName(top.uid, 'واحد من الربع')}
                    </p>
                    <p className="text-xs font-bold text-[#D4AF37] tabular-nums">{top.points} نقطة</p>
                  </div>
                </div>
              ) : (
                <p className="mt-3 mb-1 text-xs text-[#8E7963]">
                  {loaded || !enabled ? 'ما أحد لعب للحين' : '...'}
                </p>
              )}
            </button>
          );
        })}
      </div>

      {open && (
        <SheetPortal>
          <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/60" onClick={() => setOpenGame(null)}>
            <div
              dir="rtl"
              role="dialog"
              aria-label={`ترتيب ${open.title}`}
              onClick={(e) => e.stopPropagation()}
              className={`w-full max-w-lg rounded-t-3xl border-t border-[#D4AF37]/35 bg-[#1E130C] p-4 ${SHEET_PANEL}`}
            >
              <div className="mb-3 flex items-center justify-between">
                <h3 className="font-display text-base font-extrabold text-[#F3D98B]">
                  {open.emoji} ترتيب {open.title}
                </h3>
                <button
                  type="button"
                  aria-label="سكّر"
                  onClick={() => setOpenGame(null)}
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-[#140C07] text-[#F3D98B]"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              {openList.length === 0 ? (
                <p className="py-8 text-center text-sm text-[#8E7963]">ما أحد لعب للحين</p>
              ) : (
                <ol className="space-y-2">
                  {openList.map((s, i) => {
                    const m = names.memberOf(s.uid);
                    return (
                      <li
                        key={s.uid}
                        className={`flex items-center gap-3 rounded-2xl border px-3 py-2 ${
                          i === 0 ? 'border-[#D4AF37]/60 bg-[#2E1A10]' : 'border-[#D4AF37]/15 bg-[#140C07]'
                        }`}
                      >
                        <span className="w-6 text-center text-sm font-extrabold text-[#D4AF37] tabular-nums">
                          {i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : i + 1}
                        </span>
                        <FaceCircle avatarKey={m?.avatarKey || ''} uid={s.uid} name={names.getFirstName(s.uid)} size={36} />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-bold text-[#F7EFE4]">{names.getFirstName(s.uid, 'واحد من الربع')}</p>
                          <p className="text-[11px] text-[#B9A590] tabular-nums">
                            فاز {s.wins} · لعب {s.plays}
                          </p>
                        </div>
                        <span className="text-sm font-extrabold text-[#F3D98B] tabular-nums">{s.points}</span>
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>
          </div>
        </SheetPortal>
      )}
    </section>
  );
};
