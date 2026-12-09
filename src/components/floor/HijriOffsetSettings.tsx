import React, { useState } from 'react';
import { saveHijriOffset, seasonAt, useHijriOffset } from '../../diwaniya/season';
import { toArabicDigits } from '../../utils/memberLocations';

const MONTHS = ['محرم', 'صفر', 'ربيع الأول', 'ربيع الآخر', 'جمادى الأولى', 'جمادى الآخرة', 'رجب', 'شعبان', 'رمضان', 'شوال', 'ذو القعدة', 'ذو الحجة'];

/**
 * Admin only: the phone's Hijri calendar is Umm al-Qura; if Iraq sighted the moon a day apart,
 * shift it here (Ramadan, Eid and Arafah in the diwaniya, and the bot's Eid greeting, follow it).
 */
export const HijriOffsetSettings: React.FC = () => {
  const offset = useHijriOffset();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const s = seasonAt(Date.now(), offset);
  const change = async (d: number) => {
    const v = Math.max(-2, Math.min(2, offset + d));
    if (v === offset) return;
    setBusy(true);
    setErr('');
    const ok = await saveHijriOffset(v);
    setBusy(false);
    if (!ok) setErr('ما انحفظ، جرّب بعدين');
  };
  return (
    <div dir="rtl" className="rounded-2xl border border-[#D4AF37]/25 bg-[#140C07] px-3 py-3">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[13px] font-extrabold text-[#F3D98B]">التاريخ الهجري (للمشرف)</p>
          <p className="mt-0.5 text-[12px] text-[#CDBA9C]">
            اليوم {toArabicDigits(s.hijriDay)} {MONTHS[s.hijriMonth - 1] || ''}
            {offset !== 0 && ` · ${offset > 0 ? 'مقدّم' : 'مأخّر'} ${toArabicDigits(Math.abs(offset))}`}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            disabled={busy || offset <= -2}
            onClick={() => change(-1)}
            className="min-h-[40px] rounded-xl border border-[#D4AF37]/40 px-3 text-[13px] font-bold text-[#F3D98B] disabled:opacity-40 active:scale-95"
          >
            أخّر يوم
          </button>
          <button
            type="button"
            disabled={busy || offset >= 2}
            onClick={() => change(1)}
            className="min-h-[40px] rounded-xl border border-[#D4AF37]/40 px-3 text-[13px] font-bold text-[#F3D98B] disabled:opacity-40 active:scale-95"
          >
            قدّم يوم
          </button>
        </div>
      </div>
      <p className="mt-1.5 text-[11px] leading-relaxed text-[#9C8A70]">
        رمضان والعيد بالديوانية يمشون على هذا التاريخ. لو الرؤية بالعراق فرقت يوم، عدّله هنا ويتعدل عند الكل.
      </p>
      {err && <p className="mt-1 text-[12px] text-[#E88]">{err}</p>}
    </div>
  );
};
