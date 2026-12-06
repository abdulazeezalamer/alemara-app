import React from 'react';
import { Circle, Scissors, Square, TextT, UserFocus, Sparkle } from '@phosphor-icons/react';
import type { CropShape, EditSettings } from './render';

const GOLD = '#D4AF37';
const COLORS = ['#FFFFFF', '#000000', '#F0CF7C', '#EF4444', '#22C55E', '#3B82F6', '#EC4899', '#F97316'];

export type ToolTab = 'crop' | 'text' | 'look';

const Chip: React.FC<{ on: boolean; onClick: () => void; children: React.ReactNode; label?: string }> = ({ on, onClick, children, label }) => (
  <button
    type="button"
    aria-label={label}
    aria-pressed={on}
    onClick={onClick}
    className={`flex h-10 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[13.5px] font-bold transition-colors ${
      on ? 'bg-[#D4AF37]/25 text-[#F0CF7C] ring-1 ring-[#D4AF37]/70' : 'bg-[#2B1D13] text-[#D9C9B2]'
    }`}
  >
    {children}
  </button>
);

const Slider: React.FC<{ label: string; min: number; max: number; step: number; value: number; onChange: (v: number) => void }> = ({
  label,
  min,
  max,
  step,
  value,
  onChange,
}) => (
  <label className="flex items-center gap-3 text-[12.5px] font-bold text-[#B9A68A]">
    <span className="w-12 shrink-0">{label}</span>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      className="h-8 min-w-0 flex-1 accent-[#D4AF37]"
    />
  </label>
);

/** The maker's tools: cut, background, text, outline, zoom and turn. */
export const EditTools: React.FC<{
  s: EditSettings;
  set: (patch: Partial<EditSettings>) => void;
  tab: ToolTab;
  setTab: (t: ToolTab) => void;
  /** Background removal: 'off' while not available for this picture. */
  bgState: 'loading' | 'ready' | 'failed' | 'transparent';
  textMove: boolean;
  setTextMove: (v: boolean) => void;
  /** Animated: square or round only. */
  video?: boolean;
}> = ({ s, set, tab, setTab, bgState, textMove, setTextMove, video }) => {
  const crop = (c: CropShape) => set({ crop: c, ...(c === 'free' ? { lasso: [] } : {}) });
  return (
    <div className="space-y-2.5">
      <div className="flex gap-1.5">
        {(
          [
            ['crop', 'القص', Scissors],
            ['text', 'كتابة', TextT],
            ['look', 'الشكل', Sparkle],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl text-[13.5px] font-extrabold ${
              tab === id ? 'bg-[#D4AF37] text-[#1A110B]' : 'bg-[#2B1D13] text-[#D9C9B2]'
            }`}
          >
            <Icon weight="duotone" className="h-[18px] w-[18px]" />
            {label}
          </button>
        ))}
      </div>

      {tab === 'crop' && (
        <div className="space-y-2">
          <div className="flex gap-1.5 overflow-x-auto [scrollbar-width:none]">
            <Chip on={s.crop === 'square'} onClick={() => crop('square')}>
              <Square weight="duotone" color={GOLD} className="h-4 w-4" /> مربع
            </Chip>
            <Chip on={s.crop === 'circle'} onClick={() => crop('circle')}>
              <Circle weight="duotone" color={GOLD} className="h-4 w-4" /> دائري
            </Chip>
            {!video && (
              <Chip on={s.crop === 'free'} onClick={() => crop('free')}>
                <Scissors weight="duotone" color={GOLD} className="h-4 w-4" /> بإصبعك
              </Chip>
            )}
          </div>
          {s.crop === 'free' && (
            <p className="text-[12px] text-[#B9A68A]">ارسم بإصبعك حول اللي تبيه بالصورة</p>
          )}
          <Slider label="تكبير" min={0.4} max={4} step={0.01} value={s.zoom} onChange={(zoom) => set({ zoom })} />
          <Slider label="تدوير" min={-180} max={180} step={1} value={s.rot} onChange={(rot) => set({ rot })} />
        </div>
      )}

      {tab === 'text' && (
        <div className="space-y-2">
          <input
            value={s.text}
            onChange={(e) => set({ text: e.target.value.slice(0, 40) })}
            placeholder="اكتب شي على الملصق"
            dir="rtl"
            className="h-11 w-full rounded-2xl border border-[#D4AF37]/25 bg-[#2B1D13] px-3 text-[16px] text-[#F1E6D4] placeholder:text-[#8E7963] focus:outline-none"
          />
          <div className="flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none]">
            {COLORS.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`لون ${c}`}
                onClick={() => set({ textColor: c })}
                style={{ background: c }}
                className={`h-8 w-8 shrink-0 rounded-full border-2 ${s.textColor === c ? 'border-[#F0CF7C] scale-110' : 'border-white/20'}`}
              />
            ))}
          </div>
          <div className="flex gap-1.5">
            <Chip on={s.textStroke} onClick={() => set({ textStroke: !s.textStroke })}>
              حدود للكتابة
            </Chip>
            <Chip on={textMove} onClick={() => setTextMove(!textMove)}>
              حرّك الكتابة
            </Chip>
          </div>
          <Slider label="الحجم" min={28} max={110} step={2} value={s.textSize} onChange={(textSize) => set({ textSize })} />
        </div>
      )}

      {tab === 'look' && (
        <div className="flex flex-wrap gap-1.5">
          <Chip
            on={s.removeBg && bgState !== 'failed' && bgState !== 'transparent'}
            onClick={() => bgState !== 'failed' && bgState !== 'transparent' && set({ removeBg: !s.removeBg })}
            label="شيل الخلفية"
          >
            <UserFocus weight="duotone" color={GOLD} className="h-4 w-4" />
            {bgState === 'loading'
              ? 'نشيل الخلفية…'
              : bgState === 'failed'
                ? 'ما قدرنا نشيل الخلفية'
                : bgState === 'transparent'
                  ? 'الخلفية شفافة أصلاً'
                  : 'شيل الخلفية'}
          </Chip>
          <Chip on={s.outline} onClick={() => set({ outline: !s.outline })}>
            إطار أبيض
          </Chip>
        </div>
      )}
    </div>
  );
};
