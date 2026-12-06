import React, { useEffect, useMemo, useState } from 'react';
import { collection, limit, onSnapshot, query } from 'firebase/firestore';
import { db } from '../../firebaseConfig';
import type { JamiaCollection, JamiaContribution, Member } from '../../types/diwaniya';
import { toArabicDigits } from '../../utils/memberLocations';
import { useMemberNames } from '../../utils/memberNames';
import type { FloorBox } from './DiwaniyaFloor';
import { FloorSlot } from './DiwaniyaFloor';

/** The open جمعية whose payment date is nearest (an open one without a date last). */
export function currentJamia(collections: JamiaCollection[]): JamiaCollection | null {
  const open = collections.filter((c) => c.status === 'open');
  if (open.length === 0) return null;
  const at = (c: JamiaCollection) => {
    const t = new Date(c.deadlineIso).getTime();
    return Number.isNaN(t) ? Infinity : t;
  };
  return [...open].sort((a, b) => at(a) - at(b))[0];
}

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

export function paymentDueLabel(deadlineIso: string, now = new Date()): string | null {
  const d = new Date(deadlineIso);
  if (Number.isNaN(d.getTime())) return null;
  const days = Math.round((startOfDay(d) - startOfDay(now)) / 86400000);
  if (days < 0) return 'فات موعد الدفعة';
  if (days === 0) return 'الدفعة اليوم';
  if (days === 1) return 'الدفعة بكرة';
  if (days === 2) return 'الدفعة بعد يومين';
  if (days <= 10) return `الدفعة بعد ${toArabicDigits(days)} أيام`;
  return `الدفعة بعد ${toArabicDigits(days)} يوم`;
}

/** صندوق الجمعية: a small wooden chest with a gold lock. */
export const JamiaChest: React.FC<{
  box: FloorBox;
  collections: JamiaCollection[];
  members: Member[];
  currentUid: string;
  onOpen: () => void;
}> = ({ box, collections, members, currentUid, onOpen }) => {
  const names = useMemberNames();
  const col = useMemo(() => currentJamia(collections), [collections]);
  const [contribs, setContribs] = useState<JamiaContribution[]>([]);
  useEffect(() => {
    setContribs([]);
    if (!col) return;
    return onSnapshot(
      query(collection(db, 'collections', col.id, 'contributions'), limit(50)),
      (snap) => setContribs(snap.docs.map((d) => d.data() as JamiaContribution)),
      () => setContribs([])
    );
  }, [col?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const u = box.u;
  const approved = members.filter((m) => m.approvalStatus === 'approved');
  const paidUids = new Set(contribs.filter((c) => c.paid && c.amountIqd > 0).map((c) => c.uid));
  const paidCount = approved.filter((m) => paidUids.has(m.uid)).length;
  const iOwe = !!col && approved.some((m) => m.uid === currentUid) && !paidUids.has(currentUid);
  // "الدور على": the beneficiary's full name when he is a member, as written otherwise.
  const turnUid = col ? names.uidByName(col.beneficiary) : undefined;
  const turnName = col ? (turnUid ? names.getFullName(turnUid, col.beneficiary) : col.beneficiary) : '';
  const due = col ? paymentDueLabel(col.deadlineIso) : null;

  const lines = col
    ? [
        <span key="t" className="truncate font-extrabold text-[#FFF1D0]" style={{ fontSize: 8.2 * u }}>
          الدور على {turnName}
        </span>,
        due && (
          <span key="d" className="truncate text-[#F3D98B]" style={{ fontSize: 7.4 * u }}>
            {due}
          </span>
        ),
        <span key="p" className="truncate font-bold tabular-nums text-[#E8DAC6]" style={{ fontSize: 7.4 * u }}>
          دفعوا {toArabicDigits(paidCount)} من {toArabicDigits(approved.length)}
        </span>,
      ]
    : [
        <span key="n" className="font-bold text-[#E8DAC6]" style={{ fontSize: 8.4 * u }}>
          ما فيه جمعية مفتوحة
        </span>,
      ];

  return (
    <FloorSlot
      box={box}
      label={col ? `صندوق الجمعية: الدور على ${turnName}، ${due || ''}، دفعوا ${paidCount} من ${approved.length}` : 'صندوق الجمعية'}
      onClick={onOpen}
      tilt={-1}
    >
      {/* Lid */}
      <span
        className="floor-wood absolute inset-x-0 top-0 rounded-t-[10px]"
        style={{ height: '30%', borderBottom: `${Math.max(1, 1.4 * u)}px solid #C9A04A` }}
      />
      {/* Body */}
      <span
        className="floor-wood absolute inset-x-[2%] bottom-0 flex flex-col items-center justify-center rounded-b-[6px] text-center"
        style={{ top: '30%', padding: `${7 * u}px ${6 * u}px ${3 * u}px`, gap: 1 * u }}
      >
        {/* Brass corner bands */}
        <span aria-hidden className="floor-brass pointer-events-none absolute inset-y-0 left-[9%] opacity-70" style={{ width: 2.2 * u }} />
        <span aria-hidden className="floor-brass pointer-events-none absolute inset-y-0 right-[9%] opacity-70" style={{ width: 2.2 * u }} />
        <span className="relative flex w-full flex-col items-center" style={{ lineHeight: 1.25 }}>
          {lines}
        </span>
      </span>
      {/* Gold lock on the seam */}
      <span
        aria-hidden
        className="floor-brass absolute left-1/2 flex items-center justify-center rounded-[3px] shadow"
        style={{ top: '30%', width: 11 * u, height: 12 * u, marginLeft: -5.5 * u, marginTop: -6 * u, border: '1px solid #7a5a16' }}
      >
        <span className="rounded-full bg-[#3a2a08]" style={{ width: 2.6 * u, height: 4 * u }} />
      </span>
      {iOwe && (
        <span
          className="absolute font-extrabold text-white shadow"
          style={{
            top: 3 * u,
            right: -3 * u,
            fontSize: 7 * u,
            padding: `${1 * u}px ${5 * u}px`,
            background: 'linear-gradient(180deg,#C62828,#8E1B1B)',
            border: '1px solid rgba(255,220,180,0.7)',
            borderRadius: 3,
            transform: 'rotate(6deg)',
          }}
        >
          باقي عليك
        </span>
      )}
    </FloorSlot>
  );
};
