import React, { useMemo, useRef, useState } from 'react';
import { ArrowRight, Plus } from '@phosphor-icons/react';
import { GameDetails, type DetailsGame } from './GameDetails';
import { RetroCover } from './RetroCover';
import { RetroPlayer, type PlayRequest } from './RetroPlayer';
import { getGame, getRom, putGame, updateGame, type RetroGame } from './romStore';
import { fetchSharedRom, sharedLocalId, useSharedGames, type SharedGame } from './sharedGames';
import { isBrokenIOS } from './systems';
import { addFilesToShelf, useShelf } from './useShelf';

/** The phone's record of a shared game (plays, saves), made the first time it's opened. */
async function sharedRecord(sg: SharedGame): Promise<RetroGame> {
  const id = sharedLocalId(sg.id);
  const cur = await getGame(id);
  if (cur) return cur;
  const g: RetroGame = {
    id,
    system: sg.system,
    title: sg.title,
    fileName: sg.fileName,
    crc: sg.crc,
    size: sg.size,
    officialName: sg.officialName,
    year: sg.year,
    addedAt: Date.now(),
    plays: 0,
    sharedId: sg.id,
  };
  await putGame(g);
  return g;
}

/** «الألعاب الفردية»: the console launcher (loaded only when opened). */
const RetroLauncher: React.FC<{
  currentUid?: string;
  isAdmin?: boolean;
  canPlay?: boolean;
  onBack: () => void;
}> = ({ canPlay = false, onBack }) => {
  const { games } = useShelf();
  const shared = useSharedGames(canPlay);
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [openShared, setOpenShared] = useState<SharedGame | null>(null);
  const [playing, setPlaying] = useState<PlayRequest | null>(null);
  const brokenIOS = isBrokenIOS();

  const mine = useMemo(() => games.filter((g) => !g.sharedId).sort((a, b) => b.addedAt - a.addedAt), [games]);
  const openGame: DetailsGame | null = useMemo(() => {
    if (openShared) {
      const local = games.find((g) => g.id === sharedLocalId(openShared.id));
      return {
        ...(local || {
          id: sharedLocalId(openShared.id),
          system: openShared.system,
          title: openShared.title,
          fileName: openShared.fileName,
          crc: openShared.crc,
          size: openShared.size,
          officialName: openShared.officialName,
          year: openShared.year,
          addedAt: 0,
          plays: 0,
        }),
        shared: true,
      };
    }
    return games.find((g) => g.id === openId) || null;
  }, [games, openId, openShared]);

  const onPick = async (files: FileList | null) => {
    const list = Array.from(files || []);
    if (!list.length) return;
    setErrors([]);
    const res = await addFilesToShelf(list, games, setBusy);
    setBusy(null);
    setErrors(res.errors);
    if (res.added.length === 1) setOpenId(res.added[0].id);
  };

  const play = async (game: DetailsGame) => {
    setErrors([]);
    try {
      let rom: Blob | null;
      let record: RetroGame = game;
      if (game.shared && openShared) {
        setBusy('ينزّل اللعبة...');
        rom = await fetchSharedRom(openShared);
        record = await sharedRecord(openShared);
      } else {
        rom = await getRom(game.id);
      }
      setBusy(null);
      if (!rom) throw new Error('ملف اللعبة مو موجود على جوالك.');
      await updateGame(record.id, { plays: (record.plays || 0) + 1, lastPlayedAt: Date.now() });
      setPlaying({ system: record.system, fileName: record.fileName, title: record.title, rom: await rom.arrayBuffer() });
    } catch (e) {
      setBusy(null);
      setErrors([(e as Error).message || 'ما اشتغلت اللعبة.']);
    }
  };

  return (
    <div className="space-y-4 pb-6 max-w-3xl mx-auto">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-[#D4AF37]/30 bg-[#1E130C] px-3 text-xs font-bold text-[#F3D98B]"
        >
          <ArrowRight weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
          <span>كل الألعاب</span>
        </button>
        <button
          type="button"
          disabled={!!busy}
          onClick={() => inputRef.current?.click()}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-2xl bg-[#D4AF37] px-4 text-sm font-extrabold text-[#1A110B] disabled:opacity-60"
        >
          <Plus weight="bold" className="h-4 w-4" />
          أضف لعبة
        </button>
      </div>
      <input
        ref={inputRef}
        type="file"
        hidden
        multiple
        // No "accept": iPhones grey out ROM extensions they don't know (checked after picking).
        onChange={(e) => {
          void onPick(e.target.files);
          e.target.value = '';
        }}
      />
      {brokenIOS && (
        <p className="rounded-2xl border border-amber-500/50 bg-amber-950/40 p-3 text-xs font-bold leading-relaxed text-amber-200">
          حدّث جوالك لـ iOS 18.4 أو أحدث عشان الألعاب تشتغل.
        </p>
      )}
      {busy && <p className="text-xs font-bold text-[#F3D98B]">{busy}</p>}
      {errors.map((e) => (
        <p key={e} className="text-xs font-bold text-red-300">
          {e}
        </p>
      ))}

      {shared.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-display text-sm font-extrabold text-[#F3D98B]">🎁 ألعاب الربع المجانية</h2>
          <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
            {shared.map((g) => (
              <button key={g.id} type="button" onClick={() => setOpenShared(g)} className="text-right">
                <RetroCover system={g.system} title={g.title} officialName={g.officialName} className="rounded-lg" />
                <p className="mt-1 truncate text-[11px] font-bold text-[#E8DAC6]">{g.title}</p>
              </button>
            ))}
          </div>
        </section>
      )}

      <section className="space-y-2">
        <h2 className="font-display text-sm font-extrabold text-[#F3D98B]">🎮 ألعابي</h2>
        {mine.length === 0 ? (
          <p className="py-8 text-center text-xs text-[#8E7963]">
            ما عندك ألعاب للحين. اضغط «أضف لعبة» واختر ملف اللعبة من جوالك — تنحفظ عندك بس.
          </p>
        ) : (
          <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
            {mine.map((g) => (
              <button key={g.id} type="button" onClick={() => setOpenId(g.id)} className="text-right">
                <RetroCover system={g.system} title={g.title} officialName={g.officialName} customCover={g.customCover} className="rounded-lg" />
                <p className="mt-1 truncate text-[11px] font-bold text-[#E8DAC6]">{g.title}</p>
              </button>
            ))}
          </div>
        )}
      </section>

      {openGame && (
        <GameDetails
          game={openGame}
          hasSave={false}
          onPlay={() => void play(openGame)}
          onClose={() => {
            setOpenId(null);
            setOpenShared(null);
          }}
        />
      )}
      {playing && <RetroPlayer game={playing} onExit={() => setPlaying(null)} />}
    </div>
  );
};

export default RetroLauncher;
