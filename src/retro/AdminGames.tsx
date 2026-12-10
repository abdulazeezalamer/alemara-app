import React, { useRef, useState } from 'react';
import { Plus, Trash } from '@phosphor-icons/react';
import { SHEET_PANEL, SheetPortal } from '../components/SheetPortal';
import { RetroCover } from './RetroCover';
import { deleteSharedGameFully, SHARED_MAX_BYTES, uploadSharedGame, useSharedGames, type SharedGame } from './sharedGames';
import { SYSTEMS } from './systems';

/** Admin panel: «ألعاب الربع المجانية» — add free / homebrew games for everyone. */
const AdminGames: React.FC<{ uid: string }> = ({ uid }) => {
  // Games from his own shelf are managed there (they go up and come off by themselves).
  const games = useSharedGames(true).filter((g) => !g.sourceId);
  const inputRef = useRef<HTMLInputElement>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<SharedGame | null>(null);

  const upload = async (files: FileList | null) => {
    const list = Array.from(files || []);
    if (!list.length) return;
    setError(null);
    for (const [i, f] of list.entries()) {
      if (f.size > SHARED_MAX_BYTES * 2) {
        setError(`${f.name}: أكبر من 64 ميقا.`);
        continue;
      }
      try {
        setBusy(`يرفع ${i + 1} من ${list.length}...`);
        await uploadSharedGame(uid, f, (p) => setBusy(`يرفع ${i + 1} من ${list.length}... ${Math.round(p * 100)}٪`));
      } catch (e) {
        setError(`${f.name}: ${(e as Error).message || 'ما انرفعت'}`);
      }
    }
    setBusy(null);
  };

  return (
    <div className="space-y-3">
      <p className="text-xs text-[#B9A590]">
        ألعاب رفّك تطلع للشباب لحالها بقسم «رف عبدالعزيز». ومن هنا تقدر تضيف أو تحذف لعبة للكل بدون ما تحطها برفّك. وحدها 64 ميقا.
      </p>
      {games.length > 0 && (
        <ul className="grid grid-cols-3 gap-2">
          {games.map((g) => (
            <li key={g.id} className="relative">
              <RetroCover system={g.system} title={g.title} officialName={g.officialName} className="rounded-lg" />
              <p className="mt-1 truncate text-[11px] font-bold text-[#E8DAC6]">{g.title}</p>
              <p className="text-[10px] text-[#8E7963]">{SYSTEMS[g.system].name}</p>
              <button
                type="button"
                aria-label={`احذف ${g.title}`}
                onClick={() => setRemoving(g)}
                className="absolute left-1 top-1 flex h-8 w-8 items-center justify-center rounded-full bg-black/70 text-red-300"
              >
                <Trash className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <button
        type="button"
        disabled={!!busy}
        onClick={() => setConfirming(true)}
        className="flex w-full items-center justify-center gap-2 rounded-2xl border border-[#D4AF37]/30 bg-[#2B1D13] py-3 text-sm font-extrabold text-[#F3D98B] active:bg-[#352418] disabled:opacity-60"
      >
        <Plus weight="bold" className="h-4 w-4" />
        {busy || 'أضف لعبة للكل'}
      </button>
      {error && <p className="text-xs font-bold text-red-300">{error}</p>}
      <input
        ref={inputRef}
        type="file"
        hidden
        multiple
        onChange={(e) => {
          void upload(e.target.files);
          e.target.value = '';
        }}
      />

      {(confirming || removing) && (
        <SheetPortal>
          <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60" onClick={() => (setConfirming(false), setRemoving(null))}>
            <div dir="rtl" role="dialog" onClick={(e) => e.stopPropagation()} className={`w-full max-w-md rounded-t-3xl bg-[#1E130C] p-5 space-y-4 ${SHEET_PANEL}`}>
              {confirming ? (
                <>
                  <p className="font-display text-base font-extrabold text-[#F3D98B]">
                    هذي لعبة مسموح نشرها (مجانية أو homebrew)؟
                  </p>
                  <p className="text-xs leading-relaxed text-[#B9A590]">
                    لا ترفع ألعاب تجارية محمية. اللي ترفعه يقدر كل الربع ينزله ويلعبه.
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setConfirming(false);
                        inputRef.current?.click();
                      }}
                      className="flex-1 rounded-2xl bg-[#D4AF37] py-3 text-sm font-extrabold text-[#1A110B]"
                    >
                      إيه، مسموح
                    </button>
                    <button type="button" onClick={() => setConfirming(false)} className="flex-1 rounded-2xl bg-[#2B1D13] py-3 text-sm font-bold text-[#E8DAC6]">
                      لا
                    </button>
                  </div>
                </>
              ) : removing ? (
                <>
                  <p className="font-display text-base font-extrabold text-[#F3D98B]">تحذف «{removing.title}» من ألعاب الربع؟</p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const g = removing;
                        setRemoving(null);
                        deleteSharedGameFully(g).catch(() => setError('ما انحذفت، جرّب مرة ثانية.'));
                      }}
                      className="flex-1 rounded-2xl bg-red-700 py-3 text-sm font-extrabold text-white"
                    >
                      احذفها
                    </button>
                    <button type="button" onClick={() => setRemoving(null)} className="flex-1 rounded-2xl bg-[#2B1D13] py-3 text-sm font-bold text-[#E8DAC6]">
                      خلها
                    </button>
                  </div>
                </>
              ) : null}
            </div>
          </div>
        </SheetPortal>
      )}
    </div>
  );
};

export default AdminGames;
