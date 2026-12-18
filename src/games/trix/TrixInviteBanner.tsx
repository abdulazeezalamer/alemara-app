import { useEffect, useState } from 'react';
import { Check, X } from '@phosphor-icons/react';
import type { Member } from '../../types/diwaniya';
import { FaceCircle } from '../../components/FaceCircle';
import { buzz, sfx, unlockAudio } from '../plot4/sfx';
import { answer, pendingInvite, trixOnlineStart, useTrixOnline } from './online';

/** «فلان يعزمك على طاولة تركس» فوق كل الصفحات. من الـ Hub، صفر Firebase. */
export function TrixInviteBanner(props: { uid: string; members: Member[]; onOpen: (id: string) => void; hidden?: boolean }) {
  const snap = useTrixOnline();
  const [done, setDone] = useState<string[]>([]);
  const [, setTick] = useState(0);
  useEffect(() => trixOnlineStart(), []);
  const inv = pendingInvite(snap.view, props.uid);
  const show = !!inv && !done.includes(inv.id) && !props.hidden;

  useEffect(() => {
    if (!show || !inv) return;
    try {
      sfx.blink();
    } catch {
      // no sound
    }
    buzz([60, 80, 60]);
    const t = window.setTimeout(() => setTick((n) => n + 1), Math.max(1000, inv.createdAt + 75_000 - Date.now()));
    return () => window.clearTimeout(t);
  }, [show, inv?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!show || !inv) return null;
  const host = inv.seats.find((s) => s.uid === inv.host) ?? inv.seats[0];
  const m = props.members.find((x) => x.uid === host.uid);
  const name = m?.displayName || host.name;
  const reply = (yes: boolean) => {
    unlockAudio();
    setDone((d) => [...d, inv.id]);
    answer(inv.id, yes);
    if (yes) props.onOpen(inv.id);
  };
  return (
    <div
      dir="rtl"
      role="alertdialog"
      aria-label={`${name} يعزمك على طاولة تركس`}
      className="game-invite fixed inset-x-3 top-[calc(env(safe-area-inset-top)+10px)] z-[120] mx-auto max-w-md rounded-2xl border border-[#D4AF37]/45 bg-[#1B1612]/95 p-3 shadow-[0_10px_40px_rgba(0,0,0,0.6)] backdrop-blur"
    >
      <div className="flex items-center gap-3">
        <FaceCircle uid={host.uid || undefined} avatarKey={m?.avatarKey || host.avatarKey || ''} name={name} size={44} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-extrabold text-[#F3D98B]">{name} يعزمك على طاولة تركس</p>
          <p className="text-[12.5px] font-bold text-[#B9A68A]">🃏 {inv.teams ? 'اثنين ضد اثنين' : 'أربعة، كل واحد لحاله'}</p>
        </div>
      </div>
      <div className="mt-3 flex gap-2">
        <button type="button" onClick={() => reply(true)} className="flex flex-1 items-center justify-center gap-1 rounded-xl bg-[#D4AF37] py-2.5 text-[14px] font-extrabold text-[#1A110B]">
          <Check weight="bold" className="h-4 w-4" /> قبول
        </button>
        <button type="button" onClick={() => reply(false)} className="flex flex-1 items-center justify-center gap-1 rounded-xl border border-white/20 py-2.5 text-[14px] font-bold text-[#E8DAC6]">
          <X className="h-4 w-4" /> رفض
        </button>
      </div>
    </div>
  );
}
