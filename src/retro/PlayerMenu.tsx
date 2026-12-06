import React from 'react';
import {
  ArrowCounterClockwise,
  FastForward,
  FloppyDisk,
  FolderOpen,
  GameController,
  Pause,
  Play,
  SignOut,
} from '@phosphor-icons/react';

export type MenuAction = 'resume' | 'pause' | 'save' | 'load' | 'ff' | 'reset' | 'pad' | 'exit';

/** The small in-game menu (the game is paused while it's open). */
export const PlayerMenu: React.FC<{
  title: string;
  ff: boolean;
  canSave: boolean;
  onAction: (a: MenuAction) => void;
  children?: React.ReactNode;
}> = ({ title, ff, canSave, onAction, children }) => {
  const items: Array<{ a: MenuAction; icon: React.ReactNode; label: string; on?: boolean; disabled?: boolean }> = [
    { a: 'resume', icon: <Play weight="fill" className="h-6 w-6" />, label: 'كمّل اللعب' },
    { a: 'pause', icon: <Pause weight="fill" className="h-6 w-6" />, label: 'إيقاف مؤقت' },
    { a: 'save', icon: <FloppyDisk className="h-6 w-6" />, label: 'حفظ', disabled: !canSave },
    { a: 'load', icon: <FolderOpen className="h-6 w-6" />, label: 'استرجاع', disabled: !canSave },
    { a: 'ff', icon: <FastForward weight={ff ? 'fill' : 'regular'} className="h-6 w-6" />, label: ff ? 'تسريع ×2 شغّال' : 'تسريع ×2', on: ff },
    { a: 'reset', icon: <ArrowCounterClockwise className="h-6 w-6" />, label: 'إعادة' },
    { a: 'pad', icon: <GameController className="h-6 w-6" />, label: 'الأزرار والصوت' },
    { a: 'exit', icon: <SignOut className="h-6 w-6" />, label: 'خروج' },
  ];
  return (
    <div
      dir="rtl"
      className="absolute inset-0 z-[5] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={() => onAction('resume')}
      role="dialog"
      aria-label="قائمة اللعبة"
    >
      <div
        className="max-h-full w-full max-w-sm overflow-y-auto rounded-3xl border border-[#D4AF37]/30 bg-[#1E130C] p-4"
        onClick={(e) => e.stopPropagation()}
      >
        <p className="mb-3 truncate text-center font-display text-base font-extrabold text-[#F3D98B]">{title}</p>
        <div className="grid grid-cols-4 gap-2">
          {items.map((it) => (
            <button
              key={it.a}
              type="button"
              disabled={it.disabled}
              onClick={() => onAction(it.a)}
              className={`flex min-h-[72px] flex-col items-center justify-center gap-1 rounded-2xl text-[11px] font-bold disabled:opacity-40 ${
                it.on ? 'bg-[#D4AF37] text-[#1A110B]' : it.a === 'exit' ? 'bg-red-950/60 text-red-200' : 'bg-[#140C07] text-[#E8DAC6]'
              }`}
            >
              {it.icon}
              {it.label}
            </button>
          ))}
        </div>
        {children}
      </div>
    </div>
  );
};
