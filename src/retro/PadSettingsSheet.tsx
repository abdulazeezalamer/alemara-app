import React from 'react';
import { ArrowRight } from '@phosphor-icons/react';
import { DEFAULT_PAD_MAP, PAD_BUTTON_NAMES, type PadSettings } from './padSettings';
import { RP, type SystemDef } from './systems';

const DIR_LABELS: Array<{ index: number; label: string }> = [
  { index: RP.UP, label: '⬆️' },
  { index: RP.DOWN, label: '⬇️' },
  { index: RP.LEFT, label: '⬅️' },
  { index: RP.RIGHT, label: '➡️' },
];

/** «الأزرار والصوت»: size, see-through, placement, vibration, pad mapping (and sound). */
export const PadSettingsSheet: React.FC<{
  sys: SystemDef;
  settings: PadSettings;
  onChange: (s: PadSettings) => void;
  onArrange: () => void;
  onReset: () => void;
  onBack: () => void;
  padName: string;
  /** RetroPad index waiting for a pad button («اضغط الزر في اليد»). */
  remapping: number | null;
  onRemap: (index: number | null) => void;
  canVibrate: boolean;
  /** The sound controls (volume, mute, launcher sounds). */
  sound?: React.ReactNode;
}> = ({ sys, settings, onChange, onArrange, onReset, onBack, padName, remapping, onRemap, canVibrate, sound }) => {
  const buttons = [
    ...sys.face,
    ...(sys.shoulders || []),
    ...(sys.select ? [sys.select] : []),
    ...(sys.start ? [sys.start] : []),
    ...DIR_LABELS,
  ];
  const padFor = (index: number) =>
    Object.entries(settings.padMap)
      .filter(([, v]) => v === index)
      .map(([k]) => PAD_BUTTON_NAMES[Number(k)] || `زر ${k}`)
      .join('، ') || '—';

  return (
    <div className="space-y-4 text-right" dir="rtl">
      <button type="button" onClick={onBack} className="inline-flex items-center gap-1 text-xs font-bold text-[#F3D98B]">
        <ArrowRight className="h-4 w-4" />
        رجوع للقائمة
      </button>

      {sound}

      <div className="space-y-3 rounded-2xl bg-[#140C07] p-3">
        <p className="text-xs font-extrabold text-[#F3D98B]">أزرار الشاشة · {sys.name}</p>
        <label className="block text-[11px] text-[#B9A590]">
          الحجم
          <input
            type="range"
            min={0.6}
            max={1.6}
            step={0.05}
            value={settings.scale}
            onChange={(e) => onChange({ ...settings, scale: Number(e.target.value) })}
            className="mt-1 w-full accent-[#D4AF37]"
            aria-label="حجم الأزرار"
          />
        </label>
        <label className="block text-[11px] text-[#B9A590]">
          الشفافية
          <input
            type="range"
            min={0.15}
            max={1}
            step={0.05}
            value={settings.opacity}
            onChange={(e) => onChange({ ...settings, opacity: Number(e.target.value) })}
            className="mt-1 w-full accent-[#D4AF37]"
            aria-label="شفافية الأزرار"
          />
        </label>
        {canVibrate && (
          <label className="flex items-center justify-between text-xs font-bold text-[#E8DAC6]">
            اهتزاز مع الضغط
            <input
              type="checkbox"
              checked={settings.haptics}
              onChange={(e) => onChange({ ...settings, haptics: e.target.checked })}
              className="h-5 w-5 accent-[#D4AF37]"
            />
          </label>
        )}
        <div className="flex gap-2">
          <button type="button" onClick={onArrange} className="flex-1 rounded-xl bg-[#D4AF37] py-2.5 text-xs font-extrabold text-[#1A110B]">
            رتّب أماكنها (اسحبها)
          </button>
          <button type="button" onClick={onReset} className="flex-1 rounded-xl bg-[#2B1D13] py-2.5 text-xs font-bold text-[#E8DAC6]">
            رجّع الافتراضي
          </button>
        </div>
      </div>

      <div className="space-y-2 rounded-2xl bg-[#140C07] p-3">
        <p className="text-xs font-extrabold text-[#F3D98B]">يد التحكم</p>
        <p className="text-[11px] text-[#B9A590]">
          {padName ? `متصلة: ${padName.slice(0, 40)}` : 'وصّل يد بلوتوث واضغط أي زر فيها، وتتعرف لحالها.'}
        </p>
        <ul className="space-y-1">
          {buttons.map((b) => (
            <li key={`${b.index}-${b.label}`} className="flex items-center justify-between gap-2">
              <span className="w-16 text-xs font-black text-white" dir="ltr">
                {b.label}
              </span>
              <button
                type="button"
                onClick={() => onRemap(remapping === b.index ? null : b.index)}
                className={`flex-1 rounded-lg px-2 py-1.5 text-[11px] font-bold ${
                  remapping === b.index ? 'bg-[#D4AF37] text-[#1A110B]' : 'bg-[#2B1D13] text-[#E8DAC6]'
                }`}
              >
                {remapping === b.index ? 'اضغط الزر في اليد...' : padFor(b.index)}
              </button>
            </li>
          ))}
        </ul>
        <button
          type="button"
          onClick={() => onChange({ ...settings, padMap: { ...DEFAULT_PAD_MAP } })}
          className="w-full rounded-xl bg-[#2B1D13] py-2 text-[11px] font-bold text-[#E8DAC6]"
        >
          رجّع أزرار اليد الافتراضية
        </button>
      </div>
    </div>
  );
};
