import React, { useEffect, useMemo, useState } from 'react';
import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '../../firebaseConfig';
import type { EventRsvp, FamilyEvent } from '../../types/diwaniya';
import { toArabicDigits } from '../../utils/memberLocations';
import { FaceCircle } from '../FaceCircle';
import type { FloorBox } from './DiwaniyaFloor';
import { FloorSlot } from './DiwaniyaFloor';

/** dateTimeIso is the datetime-local value ("2026-12-09T19:00"), i.e. local time. */
const parseIso = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
};
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** The nearest event that is today or later (an event stays "today" until midnight). */
export function nextUpcomingEvent(events: FamilyEvent[], now = new Date()): { ev: FamilyEvent; at: Date } | null {
  const today = startOfDay(now);
  let best: { ev: FamilyEvent; at: Date } | null = null;
  for (const ev of events) {
    const at = parseIso(ev.dateTimeIso);
    if (!at || startOfDay(at) < today) continue;
    if (!best || at < best.at) best = { ev, at };
  }
  return best;
}

export function daysLeftLabel(at: Date, now = new Date()): string {
  const days = Math.round((startOfDay(at) - startOfDay(now)) / 86400000);
  if (days <= 0) return 'اليوم!';
  if (days === 1) return 'بكرة';
  if (days === 2) return 'بعد يومين';
  if (days <= 10) return `باقي ${toArabicDigits(days)} أيام`;
  return `باقي ${toArabicDigits(days)} يوم`;
}

const hijri = (d: Date) =>
  new Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura-nu-arab', { day: 'numeric', month: 'long' }).format(d);
const greg = (d: Date) =>
  new Intl.DateTimeFormat('ar-IQ-u-ca-gregory-nu-arab', { weekday: 'long', day: 'numeric', month: 'long' }).format(d);

/** Live "حاضر" list of one event. */
function useAttending(eventId: string | null) {
  const [list, setList] = useState<EventRsvp[]>([]);
  useEffect(() => {
    setList([]);
    if (!eventId) return;
    return onSnapshot(
      query(collection(db, 'events', eventId, 'rsvps'), where('response', '==', 'حاضر'), limit(50)),
      (snap) => setList(snap.docs.map((d) => d.data() as EventRsvp)),
      () => setList([])
    );
  }, [eventId]);
  return list;
}

/** بطاقة المناسبة الجاية: an ivory invitation card with a gold frame, dropped on the floor. */
export const EventInvite: React.FC<{
  box: FloorBox;
  events: FamilyEvent[];
  onOpenEvent: (id: string) => void;
  onCreateEvent: () => void;
}> = ({ box, events, onOpenEvent, onCreateEvent }) => {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);
  const next = useMemo(() => nextUpcomingEvent(events, new Date(nowMs)), [events, nowMs]);
  const attending = useAttending(next?.ev.id ?? null);
  const u = box.u;

  const frame = (
    <>
      <span aria-hidden className="pointer-events-none absolute rounded-[5px]" style={{ inset: 3 * u, border: `${Math.max(1, 1.3 * u)}px solid #C9A04A` }} />
      <span aria-hidden className="pointer-events-none absolute rounded-[3px]" style={{ inset: 5.2 * u, border: `1px solid rgba(201,160,74,0.45)` }} />
    </>
  );

  if (!next) {
    return (
      <FloorSlot box={box} label="ما فيه مناسبات جاية. سوّ مناسبة" onClick={onCreateEvent} tilt={-4}>
        <span className="floor-ivory absolute inset-0 flex flex-col items-center justify-center rounded-[7px] text-center shadow-[0_3px_8px_rgba(0,0,0,0.35)]" style={{ padding: 7 * u }}>
          {frame}
          <span className="relative font-bold text-[#8A6A45]" style={{ fontSize: 9.5 * u, lineHeight: 1.3 }}>
            ما فيه مناسبات جاية
          </span>
          <span
            className="relative mt-[0.4em] rounded-full font-extrabold text-[#2A170A]"
            style={{ fontSize: 8.8 * u, padding: `${2 * u}px ${8 * u}px`, background: 'linear-gradient(180deg,#F0CF7C,#C99A3A)' }}
          >
            ＋ سوّ مناسبة
          </span>
        </span>
      </FloorSlot>
    );
  }

  const { ev, at } = next;
  const left = daysLeftLabel(at, new Date(nowMs));
  const isToday = left === 'اليوم!';
  const faces = attending.slice(0, 3);

  return (
    <FloorSlot box={box} label={`المناسبة الجاية: ${ev.title}، ${left}`} onClick={() => onOpenEvent(ev.id)} tilt={-4}>
      <span
        className="floor-ivory absolute inset-0 flex flex-col rounded-[7px] text-center shadow-[0_3px_8px_rgba(0,0,0,0.35)]"
        style={{ padding: `${7 * u}px ${8 * u}px ${6 * u}px` }}
      >
        {frame}
        <span className="relative truncate font-extrabold text-[#3B2412]" style={{ fontSize: 10.2 * u, lineHeight: 1.25 }}>
          {ev.title}
        </span>
        <span className="relative truncate text-[#7A5A36]" style={{ fontSize: 7.6 * u, lineHeight: 1.35 }}>
          {greg(at)}
        </span>
        <span className="relative truncate text-[#7A5A36]" style={{ fontSize: 7.6 * u, lineHeight: 1.25 }}>
          {hijri(at)}
        </span>
        <span className="relative mt-auto flex items-center justify-between gap-1">
          <span
            className="shrink-0 rounded-full font-extrabold"
            style={{
              fontSize: 8.2 * u,
              padding: `${1.5 * u}px ${6 * u}px`,
              background: isToday ? 'linear-gradient(180deg,#B3261E,#7E1712)' : 'linear-gradient(180deg,#F0CF7C,#C99A3A)',
              color: isToday ? '#FFF6E6' : '#2A170A',
            }}
          >
            {left}
          </span>
          {attending.length > 0 && (
            <span className="flex min-w-0 items-center" aria-label={`${toArabicDigits(attending.length)} أكدوا الحضور`}>
              <span className="flex" style={{ marginInlineEnd: 2 * u }}>
                {faces.map((r, i) => (
                  <FaceCircle
                    key={r.uid}
                    uid={r.uid}
                    avatarKey={r.avatarKey}
                    name={r.memberName}
                    size={Math.round(13 * u)}
                    style={{ marginInlineStart: i ? -4 * u : 0 }}
                    borderClass="border-[#F8F0DE]"
                  />
                ))}
              </span>
              <span className="font-extrabold tabular-nums text-[#5A3A1A]" style={{ fontSize: 8.4 * u }}>
                {toArabicDigits(attending.length)}
              </span>
            </span>
          )}
        </span>
      </span>
    </FloorSlot>
  );
};
