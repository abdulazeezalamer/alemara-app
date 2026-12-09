import React, { useEffect, useState } from 'react';
import { Copy, Check } from '@phosphor-icons/react';
import type { FloorBox } from './DiwaniyaFloor';
import { FloorSlot } from './DiwaniyaFloor';
import { FloorSheet } from './FloorSheet';
import { dhikrOfTheDay } from './dhikrList';
import { seasonLine, useDiwaniyaMood } from '../../diwaniya/season';

const AMIRI = "'Amiri', 'Traditional Arabic', serif";

/** Changes at Baghdad midnight without a reload. */
function useDhikrOfTheDay() {
  const [item, setItem] = useState(() => dhikrOfTheDay());
  useEffect(() => {
    const t = window.setInterval(() => setItem(dhikrOfTheDay()), 60_000);
    return () => window.clearInterval(t);
  }, []);
  return item;
}

/** ذكر / آية اليوم: a carved brass strip under the prayer board. */
export const DhikrLine: React.FC<{ box: FloorBox }> = ({ box }) => {
  const item = useDhikrOfTheDay();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const u = box.u;
  const isAyah = item.kind === 'ayah';
  const shown = isAyah ? `﴿${item.text}﴾` : item.text;
  // Ramadan, Arafah and Eid: the strip says so (tapping still opens the dhikr of the day).
  const special = seasonLine(useDiwaniyaMood().season);

  const copy = async () => {
    const full = `${shown}\n— ${item.source}`;
    try {
      await navigator.clipboard.writeText(full);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = full;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <>
      <FloorSlot box={box} label={isAyah ? 'آية اليوم' : 'ذكر اليوم'} onClick={() => setOpen(true)}>
        <span
          className="flex h-full w-full items-center justify-center gap-[0.5em] overflow-hidden rounded-full px-[1em]"
          style={{
            background: 'linear-gradient(180deg, rgba(58,32,12,0.82), rgba(38,20,7,0.86))',
            border: '1px solid rgba(212,175,55,0.45)',
            boxShadow: 'inset 0 1px 0 rgba(255,226,170,0.18), 0 2px 5px rgba(0,0,0,0.35)',
            fontSize: Math.max(8, 10.5 * u),
          }}
        >
          <span aria-hidden className="shrink-0 text-[#D4AF37]" style={{ fontSize: '0.9em' }}>۞</span>
          <span
            dir="rtl"
            className="min-w-0 truncate text-[#F3D98B]"
            style={{ fontFamily: AMIRI, fontWeight: 700, lineHeight: 1.2 }}
          >
            {special || shown}
          </span>
          <span aria-hidden className="shrink-0 text-[#D4AF37]" style={{ fontSize: '0.9em' }}>۞</span>
        </span>
      </FloorSlot>

      {open && (
        <FloorSheet
          icon="📿"
          title={isAyah ? 'آية اليوم' : 'ذكر اليوم'}
          subtitle="تتغير كل يوم، ونفسها عند كل الربع"
          onClose={() => setOpen(false)}
        >
          <div className="rounded-2xl border border-[#D4AF37]/30 bg-[#140C07] px-4 py-5 text-center">
            <p dir="rtl" className="text-[22px] leading-[1.9] text-[#F7EFE4]" style={{ fontFamily: AMIRI }}>
              {shown}
            </p>
            <p className="mt-3 text-[13px] font-bold text-[#D4AF37]">{item.source}</p>
          </div>
          <button
            type="button"
            onClick={copy}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-b from-[#F0CF7C] to-[#C99A3A] text-[15px] font-extrabold text-[#1A110B] active:scale-[0.98]"
          >
            {copied ? <Check weight="bold" className="h-5 w-5" /> : <Copy weight="bold" className="h-5 w-5" />}
            {copied ? 'انّسخ ✓' : 'انسخ'}
          </button>
        </FloorSheet>
      )}
    </>
  );
};
