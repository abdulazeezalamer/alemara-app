import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, MagnifyingGlass, Play, Plus, SpeakerHigh, SpeakerSlash, Star, X } from '@phosphor-icons/react';
import { GameDetails, type DetailsGame } from './GameDetails';
import { RetroCover } from './RetroCover';
import { RetroPlayer, type LaunchFrom, type PlayRequest } from './RetroPlayer';
import { setUiSounds, soundFlip, soundOpen, uiSoundsOn } from './retroSounds';
import { getGame, getRom, listSaves, putGame, updateGame, type RetroGame, type RetroSave } from './romStore';
import { backupOn, listBackups, restoreBackups, setBackupOn, type BackupEntry } from './saveBackup';
import { fetchSharedRom, sharedLocalId, syncShelf, useSharedCovers, useSharedGamesState, type SharedGame } from './sharedGames';
import { ShelfRow, SystemBadge } from './Shelf';
import { isBrokenIOS, SYSTEM_ORDER, SYSTEMS } from './systems';
import { addFilesToShelf, useShelf } from './useShelf';

type SortMode = 'recent' | 'az' | 'most';
const SORT_KEY = 'alemara.retro.sort';
const SORT_LABEL: Record<SortMode, string> = { recent: 'آخر لعب', az: 'أ-ي', most: 'الأكثر لعب' };

const collator = new Intl.Collator('ar', { sensitivity: 'base', numeric: true });

function sortGames(list: RetroGame[], mode: SortMode): RetroGame[] {
  const out = [...list];
  if (mode === 'az') out.sort((a, b) => collator.compare(a.title, b.title));
  else if (mode === 'most') out.sort((a, b) => b.plays - a.plays || (b.lastPlayedAt || 0) - (a.lastPlayedAt || 0));
  else out.sort((a, b) => (b.lastPlayedAt || b.addedAt) - (a.lastPlayedAt || a.addedAt));
  return out;
}

/** The phone's record of a shared game (plays, saves), made the first time it's played. */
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

const sharedAsGame = (sg: SharedGame, local?: RetroGame): RetroGame =>
  local || {
    id: sharedLocalId(sg.id),
    system: sg.system,
    title: sg.title,
    fileName: sg.fileName,
    crc: sg.crc,
    size: sg.size,
    officialName: sg.officialName,
    year: sg.year,
    addedAt: 0,
    plays: 0,
    sharedId: sg.id,
  };

/** «كمّل من حيث وقفت»: the last game, with the picture from its last save. */
const ContinueCard: React.FC<{ game: RetroGame; save?: RetroSave; onPlay: (el: HTMLElement) => void }> = ({ game, save, onPlay }) => {
  const [shot, setShot] = useState<string | null>(null);
  useEffect(() => {
    if (!save?.shot) {
      setShot(null);
      return;
    }
    const u = URL.createObjectURL(save.shot);
    setShot(u);
    return () => URL.revokeObjectURL(u);
  }, [save]);
  const sys = SYSTEMS[game.system];
  return (
    <button
      type="button"
      onClick={(e) => onPlay(e.currentTarget)}
      className="relative flex w-full items-center gap-3 overflow-hidden rounded-3xl border border-[#D4AF37]/35 p-3 text-right shadow-xl active:scale-[0.99] transition-transform"
      style={{ background: `linear-gradient(120deg, ${sys.color}55, #1E130C 55%)` }}
    >
      <div className="w-[44%] shrink-0 overflow-hidden rounded-xl bg-black ring-1 ring-white/10" style={{ aspectRatio: sys.screenAspect }}>
        {shot ? (
          <img src={shot} alt="" className="h-full w-full object-cover [image-rendering:pixelated]" />
        ) : (
          <RetroCover system={game.system} title={game.title} officialName={game.officialName} customCover={game.customCover} className="h-full w-full" style={{ aspectRatio: 'auto' }} />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-[11px] font-bold text-[#D4AF37]">كمّل من حيث وقفت</p>
        <p className="mt-0.5 truncate font-display text-base font-extrabold text-[#F7EFE4]">{game.title}</p>
        <p className="text-[11px] text-[#B9A590]">{sys.name}</p>
        <span className="mt-2 inline-flex items-center gap-1 rounded-full bg-[#D4AF37] px-3 py-1.5 text-xs font-extrabold text-[#1A110B]">
          <Play weight="fill" className="h-3.5 w-3.5" />
          {save ? 'كمّل' : 'العب'}
        </span>
      </div>
    </button>
  );
};

/**
 * «نسخة احتياطية للحفظ» (optional): small saves also go to his account, and on a new
 * phone they can be brought back for the same game.
 */
const BackupBox: React.FC<{ uid?: string; game: RetroGame }> = ({ uid, game }) => {
  const [on, setOn] = useState(backupOn);
  const [found, setFound] = useState<BackupEntry[] | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    setFound(null);
    setMsg(null);
    if (!on || !uid) return;
    let alive = true;
    listBackups(uid, game).then((list) => alive && setFound(list));
    return () => {
      alive = false;
    };
  }, [on, uid, game.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="mt-5 space-y-2 rounded-2xl bg-[#1E130C] p-3 text-right">
      <label className="flex items-center justify-between gap-3 text-xs font-bold text-[#E8DAC6]">
        <span>
          نسخة احتياطية للحفظ
          <span className="block text-[10px] font-normal text-[#8E7963]">الحفظات الصغيرة تنحفظ بحسابك عشان لو غيّرت جوالك.</span>
        </span>
        <input
          type="checkbox"
          checked={on}
          onChange={(e) => {
            setBackupOn(e.target.checked);
            setOn(e.target.checked);
          }}
          className="h-5 w-5 shrink-0 accent-[#D4AF37]"
        />
      </label>
      {on && found && found.length > 0 && (
        <button
          type="button"
          onClick={async () => {
            const n = await restoreBackups(game, found, await listSaves(game.id));
            setMsg(n ? `رجّعت ${n} حفظ ✅` : 'حفظاتك اللي على الجوال أحدث.');
          }}
          className="w-full rounded-xl bg-[#2B1D13] py-2.5 text-xs font-bold text-[#F3D98B]"
        >
          رجّع حفظاتك من النسخة الاحتياطية ({found.length})
        </button>
      )}
      {msg && <p className="text-[11px] text-[#B9A590]">{msg}</p>}
    </div>
  );
};

/** «الألعاب الفردية»: the console launcher (loaded only when opened). */
const RetroLauncher: React.FC<{
  currentUid?: string;
  isAdmin?: boolean;
  canPlay?: boolean;
  onBack: () => void;
}> = ({ currentUid, isAdmin = false, canPlay = false, onBack }) => {
  const { games, saves, loaded } = useShelf();
  const { list: sharedAll, ready: sharedReady } = useSharedGamesState(canPlay);
  const covers = useSharedCovers(sharedAll);
  const [syncNote, setSyncNote] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [openSharedId, setOpenSharedId] = useState<string | null>(null);
  const [playing, setPlaying] = useState<PlayRequest | null>(null);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<SortMode>(() => {
    try {
      const v = localStorage.getItem(SORT_KEY);
      return v === 'az' || v === 'most' ? v : 'recent';
    } catch {
      return 'recent';
    }
  });
  const brokenIOS = isBrokenIOS();
  const [sounds, setSounds] = useState(uiSoundsOn);

  const setSortMode = (m: SortMode) => {
    setSort(m);
    try {
      localStorage.setItem(SORT_KEY, m);
    } catch {
      /* ignore */
    }
  };

  const byId = useMemo(() => new Map(games.map((g) => [g.id, g])), [games]);
  // On the admin's phone his own games are already on his shelf: don't show them twice.
  const shared = useMemo(
    () => sharedAll.filter((sg) => !(isAdmin && sg.sourceId && sg.addedBy === currentUid && byId.has(sg.sourceId))),
    [sharedAll, isAdmin, currentUid, byId]
  );
  const sharedGames = useMemo(
    () =>
      shared.map((sg) => {
        const g = sharedAsGame(sg, byId.get(sharedLocalId(sg.id)));
        const cover = covers.get(sg.id);
        return cover ? { ...g, customCover: cover } : g;
      }),
    [shared, byId, covers]
  );
  const q = search.trim().toLowerCase();
  const match = (g: RetroGame) =>
    !q || g.title.toLowerCase().includes(q) || (g.officialName || '').toLowerCase().includes(q) || SYSTEMS[g.system].name.includes(q);

  const mine = useMemo(() => games.filter((g) => !g.sharedId), [games]);

  // «رف عبدالعزيز»: the admin's shelf goes up for everyone by itself (new games, covers, deletions).
  const [syncErrors, setSyncErrors] = useState<string[]>([]);
  const runSync = () => {
    if (!isAdmin || !currentUid || !loaded || !sharedReady) return;
    void syncShelf(currentUid, mine, sharedAll, setSyncNote).then((errs) => {
      if (errs.length) setSyncErrors(errs);
    });
  };
  useEffect(runSync, [isAdmin, currentUid, loaded, sharedReady, mine, sharedAll]); // eslint-disable-line react-hooks/exhaustive-deps
  const upCount = mine.filter((g) => sharedAll.some((s) => s.sourceId === g.id)).length;
  const notUp = mine.filter((g) => !sharedAll.some((s) => s.sourceId === g.id));
  const visible = useMemo(() => sortGames(mine.filter(match), sort), [mine, sort, q]); // eslint-disable-line react-hooks/exhaustive-deps
  const favorites = visible.filter((g) => g.favorite);
  const sharedVisible = sortGames(sharedGames.filter(match), sort);

  // The last game played (his own or a shared one that's still there).
  const last = useMemo(() => {
    const played = games
      .filter((g) => g.lastPlayedAt && (!g.sharedId || shared.some((s) => s.id === g.sharedId)))
      .sort((a, b) => (b.lastPlayedAt || 0) - (a.lastPlayedAt || 0));
    return played[0] || null;
  }, [games, shared]);

  const openShared = shared.find((s) => s.id === openSharedId) || null;
  const openGame: DetailsGame | null = openShared
    ? { ...sharedAsGame(openShared, byId.get(sharedLocalId(openShared.id))), shared: true }
    : (openId && byId.get(openId)) || null;

  const onPick = async (files: FileList | null) => {
    const list = Array.from(files || []);
    if (!list.length) return;
    setErrors([]);
    const res = await addFilesToShelf(list, games, setBusy);
    setBusy(null);
    setErrors(res.errors);
    if (res.added.length === 1) setOpenId(res.added[0].id);
  };

  const open = (g: RetroGame) => {
    if (g.sharedId) setOpenSharedId(g.sharedId);
    else setOpenId(g.id);
  };

  const play = async (game: RetroGame, resume: boolean, from: DOMRect | null) => {
    setErrors([]);
    try {
      let rom: Blob | null;
      let record: RetroGame = game;
      const sg = game.sharedId ? shared.find((s) => s.id === game.sharedId) : null;
      if (sg) {
        setBusy('ينزّل اللعبة...');
        rom = await fetchSharedRom(sg);
        record = await sharedRecord(sg);
      } else {
        rom = await getRom(game.id);
      }
      setBusy(null);
      if (!rom) throw new Error('ملف اللعبة مو موجود على جوالك.');
      const save = resume ? saves.get(record.id) : undefined;
      await updateGame(record.id, { plays: (record.plays || 0) + 1, lastPlayedAt: Date.now() });
      const launch: LaunchFrom | null = from
        ? { rect: from, system: record.system, title: record.title, officialName: record.officialName, customCover: record.customCover }
        : null;
      soundOpen();
      setPlaying({
        gameId: record.id,
        record,
        system: record.system,
        fileName: record.fileName,
        title: record.title,
        rom: await rom.arrayBuffer(),
        resumeFrom: save ?? null,
        launch,
      });
    } catch (e) {
      setBusy(null);
      setErrors([(e as Error).message || 'ما اشتغلت اللعبة.']);
    }
  };

  const systemsWithGames = SYSTEM_ORDER.filter((id) => visible.some((g) => g.system === id));
  const nothing = loaded && mine.length === 0 && shared.length === 0;

  return (
    <div className="space-y-5 pb-6 max-w-3xl mx-auto">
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
          aria-label={sounds ? 'طفّ أصوات اللانشر' : 'شغّل أصوات اللانشر'}
          aria-pressed={sounds}
          onClick={() => {
            setUiSounds(!sounds);
            setSounds(!sounds);
          }}
          className="mr-auto flex h-11 w-11 items-center justify-center rounded-xl border border-[#D4AF37]/30 bg-[#1E130C] text-[#F3D98B]"
        >
          {sounds ? <SpeakerHigh className="h-5 w-5" /> : <SpeakerSlash className="h-5 w-5" />}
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
        data-testid="retro-add-input"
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
      {/* The admin's view of «رف عبدالعزيز»: how much of his shelf his brothers have */}
      {isAdmin && loaded && mine.length > 0 && (
        <div className="rounded-2xl border border-[#D4AF37]/30 bg-[#1E130C] p-3 text-right">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-extrabold text-[#F3D98B]">
              {!sharedReady
                ? '⏳ رفّك عند الشباب: ينتظر رد السيرفر…'
                : upCount === mine.length
                  ? `✅ رفّك كامل عند الشباب (${mine.length})`
                  : `رفّك عند الشباب: ${upCount} من ${mine.length}`}
            </p>
            {sharedReady && upCount < mine.length && !syncNote && (
              <button
                type="button"
                onClick={runSync}
                className="shrink-0 rounded-xl bg-[#D4AF37] px-3 py-1.5 text-xs font-extrabold text-[#1A110B]"
              >
                ارفع الحين
              </button>
            )}
          </div>
          {syncNote && <p className="mt-1.5 text-[11px] font-bold text-[#B9A590]">⬆️ {syncNote}</p>}
          {!syncNote && notUp.length > 0 && sharedReady && (
            <p className="mt-1.5 text-[11px] text-[#B9A590]">ما ارتفعت: {notUp.map((g) => g.title).join('، ')}</p>
          )}
          {syncErrors.map((e) => (
            <p key={e} className="mt-1 text-[11px] font-bold text-red-300">
              {e}
            </p>
          ))}
        </div>
      )}
      {errors.map((e) => (
        <p key={e} className="text-xs font-bold text-red-300">
          {e}
        </p>
      ))}

      {last && !q && (
        <ContinueCard
          game={last}
          save={saves.get(last.id)}
          onPlay={(el) => void play(last, !!saves.get(last.id), el.getBoundingClientRect())}
        />
      )}

      {(mine.length > 0 || shared.length > 0) && (
        <div className="space-y-2">
          <label className="flex items-center gap-2 rounded-2xl border border-[#D4AF37]/25 bg-[#1E130C] px-3">
            <MagnifyingGlass className="h-4 w-4 shrink-0 text-[#B9A590]" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="دوّر على لعبة..."
              className="min-h-[44px] w-full bg-transparent text-sm text-[#F7EFE4] outline-none placeholder:text-[#8E7963]"
            />
            {search && (
              <button type="button" aria-label="امسح البحث" onClick={() => setSearch('')} className="p-1 text-[#B9A590]">
                <X className="h-4 w-4" />
              </button>
            )}
          </label>
          <div className="flex items-center gap-1.5" role="radiogroup" aria-label="الترتيب">
            <span className="text-[11px] text-[#8E7963]">رتّب:</span>
            {(Object.keys(SORT_LABEL) as SortMode[]).map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={sort === m}
                onClick={() => setSortMode(m)}
                className={`min-h-[32px] rounded-full px-3 text-[11px] font-bold ${
                  sort === m ? 'bg-[#D4AF37] text-[#1A110B]' : 'bg-[#1E130C] text-[#B9A590]'
                }`}
              >
                {SORT_LABEL[m]}
              </button>
            ))}
          </div>
        </div>
      )}

      {favorites.length > 0 && (
        <ShelfRow
          title={
            <h2 className="inline-flex items-center gap-1 font-display text-sm font-extrabold text-[#F3D98B]">
              <Star weight="fill" className="h-4 w-4" /> المفضلة
            </h2>
          }
          games={favorites}
          onOpen={open}
          onScrolled={soundFlip}
        />
      )}

      {systemsWithGames.map((id) => (
        <ShelfRow
          key={id}
          title={
            <h2 className="flex items-center gap-2">
              <SystemBadge system={id} />
              <span className="font-display text-sm font-extrabold text-[#F7EFE4]">{SYSTEMS[id].name}</span>
            </h2>
          }
          color={SYSTEMS[id].color}
          games={visible.filter((g) => g.system === id)}
          onOpen={open}
          onScrolled={soundFlip}
        />
      ))}

      {sharedVisible.length > 0 && (
        <ShelfRow
          title={<h2 className="font-display text-sm font-extrabold text-[#F3D98B]">🎮 رف عبدالعزيز</h2>}
          games={sharedVisible}
          onOpen={open}
          onScrolled={soundFlip}
        />
      )}

      {q && visible.length === 0 && sharedVisible.length === 0 && (
        <p className="py-6 text-center text-xs text-[#8E7963]">ما لقيت لعبة بهالاسم.</p>
      )}

      {nothing && (
        <div className="rounded-3xl border border-dashed border-[#D4AF37]/30 p-6 text-center">
          <p className="font-display text-base font-extrabold text-[#F3D98B]">الرف فاضي</p>
          <p className="mt-2 text-xs leading-relaxed text-[#B9A590]">
            اضغط «أضف لعبة» واختر ملف اللعبة من جوالك (‎.md ‎.sms ‎.gg ‎.nes ‎.sfc ‎.gb ‎.gbc ‎.gba أو ‎.zip). تنحفظ على جوالك بس وما تنرفع لأي مكان.
          </p>
        </div>
      )}

      {openGame && (
        <GameDetails
          game={openGame}
          hasSave={saves.has(openGame.id)}
          onPlay={(resume, from) => void play(openGame, resume, from)}
          extra={canPlay ? <BackupBox uid={currentUid} game={openGame} /> : null}
          onClose={() => {
            setOpenId(null);
            setOpenSharedId(null);
          }}
        />
      )}
      {playing && <RetroPlayer game={playing} uid={canPlay ? currentUid : undefined} onExit={() => setPlaying(null)} />}
    </div>
  );
};

export default RetroLauncher;
