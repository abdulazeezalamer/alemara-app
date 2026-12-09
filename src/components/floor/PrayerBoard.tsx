import React, { useEffect, useMemo, useState } from 'react';
import type { FloorBox } from './DiwaniyaFloor';
import { FloorSlot } from './DiwaniyaFloor';
import { FloorSheet } from './FloorSheet';
import { useDiwaniyaMood } from '../../diwaniya/season';
import {
  DayTimes,
  MOSUL_PRAYER_CONFIG,
  PRAYER_KEYS,
  PRAYER_NAMES,
  addDaysKey,
  baghdadDateKey,
  computeDayTimes,
  countdownLabel,
  formatPrayerTime,
  loadDayTimes,
  nextPrayer,
} from '../../utils/prayerTimes';

/** Today's and tomorrow's times, a ticking clock, and the day rolling over at midnight. */
export function usePrayerDay(canRead: boolean) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const todayKey = baghdadDateKey(nowMs);
  const [days, setDays] = useState<{ today: DayTimes; tomorrow: DayTimes }>(() => ({
    today: computeDayTimes(todayKey),
    tomorrow: computeDayTimes(addDaysKey(todayKey, 1)),
  }));

  useEffect(() => {
    const t = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => {
    let dead = false;
    const tomorrowKey = addDaysKey(todayKey, 1);
    Promise.all([loadDayTimes(todayKey, canRead), loadDayTimes(tomorrowKey, canRead)]).then(([today, tomorrow]) => {
      if (!dead) setDays({ today, tomorrow });
    });
    return () => {
      dead = true;
    };
  }, [todayKey, canRead]);

  const next = useMemo(() => nextPrayer(days.today, days.tomorrow, nowMs), [days, nowMs]);
  return { ...days, next, nowMs };
}

/** مواقيت الصلاة: a carved wooden board on the floor. */
export const PrayerBoard: React.FC<{
  box: FloorBox;
  canRead: boolean;
  /** Extra content for the sheet (the adhan notification switch). */
  sheetExtra?: React.ReactNode;
}> = ({ box, canRead, sheetExtra }) => {
  const { today, next, nowMs } = usePrayerDay(canRead);
  const [open, setOpen] = useState(false);
  const u = box.u;
  const nextName = PRAYER_NAMES[next.key];
  const { season } = useDiwaniyaMood();
  // Ramadan: «الفطور بعد…» before maghrib, «الإمساك بعد…» (10 min before fajr) at night.
  const imsakMs = next.atMs - 10 * 60_000;
  const badge = next.now
    ? season.ramadan && next.key === 'maghrib'
      ? 'حان وقت الفطور 🌙'
      : `حان وقت ${nextName}`
    : season.ramadan && next.key === 'maghrib'
      ? `الفطور بعد ${countdownLabel(next.atMs - nowMs)}`
      : season.ramadan && next.key === 'fajr' && nowMs < imsakMs
        ? `الإمساك بعد ${countdownLabel(imsakMs - nowMs)}`
        : `${nextName} بعد ${countdownLabel(next.atMs - nowMs)}`;

  return (
    <>
      <FloorSlot box={box} label={`مواقيت الصلاة · ${MOSUL_PRAYER_CONFIG.city}. ${badge}`} onClick={() => setOpen(true)}>
        <span
          className="floor-wood absolute inset-0 flex flex-col rounded-[10%/16%]"
          style={{ padding: `${4 * u}px ${6 * u}px ${5 * u}px` }}
        >
          {/* Gold inlay frame */}
          <span
            aria-hidden
            className="pointer-events-none absolute rounded-[9%/14%]"
            style={{ inset: 2.5 * u, border: `${Math.max(1, 1.2 * u)}px solid rgba(212,175,55,0.55)` }}
          />
          <span className="relative flex items-center justify-between gap-1" style={{ fontSize: 9.6 * u, lineHeight: 1.1 }}>
            <span className="truncate font-extrabold text-[#F3D98B]">
              مواقيت الصلاة · {MOSUL_PRAYER_CONFIG.city}
            </span>
            <span
              className="shrink-0 rounded-full font-extrabold tabular-nums"
              style={{
                padding: `${1 * u}px ${5 * u}px`,
                background: next.now ? 'linear-gradient(180deg,#F3D98B,#D4AF37)' : 'rgba(20,10,4,0.55)',
                color: next.now ? '#2A170A' : '#F3D98B',
                border: '1px solid rgba(212,175,55,0.6)',
              }}
            >
              {badge}
            </span>
          </span>
          <span className="relative mt-auto grid grid-cols-6" style={{ gap: 2.5 * u }}>
            {PRAYER_KEYS.map((k) => {
              const lit = k === next.key && !next.tomorrow;
              const litTomorrow = k === 'fajr' && next.tomorrow;
              const on = lit || litTomorrow;
              return (
                <span
                  key={k}
                  className="flex flex-col items-center justify-center rounded-[6px] text-center"
                  style={{
                    padding: `${3 * u}px 0`,
                    background: on
                      ? 'linear-gradient(180deg, rgba(243,217,139,0.95), rgba(212,175,55,0.9))'
                      : 'rgba(25,12,4,0.45)',
                    boxShadow: on ? `0 0 ${8 * u}px rgba(243,217,139,0.75)` : 'inset 0 1px 2px rgba(0,0,0,0.45)',
                    opacity: k === 'sunrise' && !on ? 0.75 : 1,
                  }}
                >
                  <span
                    className="font-bold"
                    style={{ fontSize: 8.6 * u, color: on ? '#3A220C' : '#E8DAC6', lineHeight: 1.15 }}
                  >
                    {PRAYER_NAMES[k]}
                  </span>
                  <span
                    className="font-extrabold tabular-nums"
                    style={{ fontSize: 9.6 * u, color: on ? '#24140A' : '#F7EFE4', lineHeight: 1.2 }}
                  >
                    {formatPrayerTime(today[k])}
                  </span>
                </span>
              );
            })}
          </span>
        </span>
      </FloorSlot>

      {open && <PrayerWeekSheet canRead={canRead} onClose={() => setOpen(false)} extra={sheetExtra} />}
    </>
  );
};

const dayLabel = (key: string, i: number) => {
  if (i === 0) return 'اليوم';
  if (i === 1) return 'بكرة';
  const [y, m, d] = key.split('-').map(Number);
  return new Intl.DateTimeFormat('ar-IQ', { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d)));
};

/** The week's times, and (from the parent) the adhan notification switch. */
const PrayerWeekSheet: React.FC<{ canRead: boolean; onClose: () => void; extra?: React.ReactNode }> = ({
  canRead,
  onClose,
  extra,
}) => {
  const todayKey = baghdadDateKey();
  const [week, setWeek] = useState<DayTimes[]>(() =>
    Array.from({ length: 7 }, (_, i) => computeDayTimes(addDaysKey(todayKey, i)))
  );
  useEffect(() => {
    // Today from the stored (scraped) times when there are, the rest calculated the same way.
    loadDayTimes(todayKey, canRead).then((t) => setWeek((w) => [t, ...w.slice(1)]));
  }, [todayKey, canRead]);

  return (
    <FloorSheet
      icon="🕌"
      title={`مواقيت الصلاة · ${MOSUL_PRAYER_CONFIG.city}`}
      subtitle="حسب ديوان الوقف السني بالعراق"
      onClose={onClose}
    >
      <div className="overflow-hidden rounded-2xl border border-[#D4AF37]/25">
        <table className="w-full table-fixed text-center text-[12.5px]">
          <thead className="bg-[#2B1D13] text-[11.5px] text-[#D4AF37]">
            <tr>
              <th className="w-[19%] py-2 font-bold">اليوم</th>
              {PRAYER_KEYS.map((k) => (
                <th key={k} className="py-2 font-bold">
                  {PRAYER_NAMES[k]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {week.map((d, i) => (
              <tr key={d.date} className={i === 0 ? 'bg-[#D4AF37]/12 font-extrabold' : i % 2 ? 'bg-[#140C07]' : 'bg-[#1A110A]'}>
                <td className="py-2 text-[11.5px] font-bold text-[#F3D98B]">{dayLabel(d.date, i)}</td>
                {PRAYER_KEYS.map((k) => (
                  <td key={k} className="py-2 tabular-nums text-[#F7EFE4]">
                    {formatPrayerTime(d[k]).replace(/ [صم]$/, '')}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {extra}
      <p className="text-center text-[11px] text-[#8E7963]">
        بعد الأذان بـ ٢٠ دقيقة تنتقل اللوحة للصلاة اللي بعدها
      </p>
    </FloorSheet>
  );
};
