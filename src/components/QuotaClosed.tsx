import React, { useEffect, useState } from 'react';
import { Crown } from '@phosphor-icons/react';

/**
 * Firestore's free daily quota resets at midnight Pacific time (11:00 or 10:00 in Baghdad,
 * depending on US daylight saving). Returns the ms left until then.
 */
export function msUntilQuotaReset(now: Date = new Date()): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles',
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(now);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const h = get('hour') % 24;
  const elapsed = ((h * 60 + get('minute')) * 60 + get('second')) * 1000;
  return Math.max(0, 24 * 3600 * 1000 - elapsed);
}

export function isQuotaError(message: string | null | undefined): boolean {
  if (!message) return false;
  const m = message.toLowerCase();
  return m.includes('resource-exhausted') || m.includes('quota');
}

function resetClockInBaghdad(msLeft: number): string {
  return new Intl.DateTimeFormat('ar-IQ', {
    timeZone: 'Asia/Baghdad',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(Date.now() + msLeft));
}

const ar = (n: number) => n.toLocaleString('ar-EG').padStart(2, '٠');

export function QuotaClosed({ onRetry }: { onRetry: () => void }) {
  const [left, setLeft] = useState(() => msUntilQuotaReset());

  useEffect(() => {
    const t = window.setInterval(() => {
      const ms = msUntilQuotaReset();
      setLeft(ms);
      // Right after the reset, try again by itself.
      if (ms > 24 * 3600 * 1000 - 60 * 1000) onRetry();
    }, 1000);
    return () => window.clearInterval(t);
  }, [onRetry]);

  const s = Math.floor(left / 1000);
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = s % 60;

  return (
    <div
      dir="rtl"
      role="alert"
      className="min-h-screen bg-[#140C07] flex flex-col items-center justify-center gap-4 p-6 text-center"
    >
      <Crown weight="duotone" className="h-14 w-14 text-[#D4AF37]" />
      <p className="font-display text-2xl font-extrabold text-[#F3D98B]">الديوانية مسكّرة للصيانة 🛠️</p>
      <p className="max-w-sm text-sm leading-7 text-[#E8DAC6]">
        ترجع الساعة {resetClockInBaghdad(left)} بإذن الله، وكل شي محفوظ.
        <br />
        لا تحذف التطبيق ولا تسجّل من جديد.
      </p>
      <p className="font-display text-3xl font-extrabold tracking-wider text-[#D4AF37]" dir="ltr">
        {ar(hh)}:{ar(mm)}:{ar(ss)}
      </p>
      <button
        type="button"
        onClick={onRetry}
        className="min-h-[44px] rounded-2xl border border-[#D4AF37]/50 px-5 text-xs font-bold text-[#E8DAC6]"
      >
        حاول مرة ثانية
      </button>
    </div>
  );
}
