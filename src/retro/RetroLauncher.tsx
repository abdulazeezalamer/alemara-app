import React, { useRef, useState } from 'react';
import { ArrowRight, Plus } from '@phosphor-icons/react';
import { readRomFile, titleFromFileName } from './romFile';
import { RetroPlayer, type PlayRequest } from './RetroPlayer';
import { ACCEPTED_EXTS, isBrokenIOS } from './systems';

/** «الألعاب الفردية»: the console launcher (loaded only when opened). */
const RetroLauncher: React.FC<{
  currentUid?: string;
  isAdmin?: boolean;
  canPlay?: boolean;
  onBack: () => void;
}> = ({ onBack }) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [playing, setPlaying] = useState<PlayRequest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const brokenIOS = isBrokenIOS();

  const onPick = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setError(null);
    try {
      const rom = await readRomFile(file);
      setPlaying({
        system: rom.system,
        fileName: rom.fileName,
        title: titleFromFileName(rom.fileName),
        rom: rom.bytes.slice().buffer,
      });
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div className="space-y-4 pb-6 max-w-3xl mx-auto">
      <button
        type="button"
        onClick={onBack}
        className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-[#D4AF37]/30 bg-[#1E130C] px-3 text-xs font-bold text-[#F3D98B]"
      >
        <ArrowRight weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
        <span>كل الألعاب</span>
      </button>
      {brokenIOS && (
        <p className="rounded-2xl border border-amber-500/50 bg-amber-950/40 p-3 text-xs font-bold leading-relaxed text-amber-200">
          حدّث جوالك لـ iOS 18.4 أو أحدث عشان الألعاب تشتغل.
        </p>
      )}
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        className="inline-flex min-h-[44px] items-center gap-2 rounded-2xl bg-[#D4AF37] px-4 text-sm font-extrabold text-[#1A110B]"
      >
        <Plus weight="bold" className="h-4 w-4" />
        أضف لعبة
      </button>
      <input
        ref={inputRef}
        type="file"
        hidden
        multiple
        // No "accept": iPhones grey out ROM extensions they don't know (checked after picking).
        data-exts={ACCEPTED_EXTS.join(',')}
        onChange={(e) => {
          void onPick(e.target.files);
          e.target.value = '';
        }}
      />
      {error && <p className="text-xs font-bold text-red-300">{error}</p>}
      {playing && <RetroPlayer game={playing} onExit={() => setPlaying(null)} />}
    </div>
  );
};

export default RetroLauncher;
