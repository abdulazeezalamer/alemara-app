import { useEffect, useState } from 'react';
import { Check, X } from '@phosphor-icons/react';
import type { Member } from '../types/diwaniya';
import { FaceCircle } from '../components/FaceCircle';
import { GAME_TITLES, INVITE_SECONDS, clearInvite, inviteFresh, watchInvite, type GameInvite, type InviteGame } from './invites';
import * as plot4 from './plot4/online';
import * as arcane from './arcane/online';
import * as se2d from './se2d/online';
import * as colorize from './colorize/online';
import { buzz, sfx, unlockAudio } from './plot4/sfx';

/**
 * «فلان يتحداك» over every screen, with قبول / رفض. One small doc per member (gameInvites/{uid}),
 * so it costs a read only when a challenge comes in.
 */
export function GameInviteBanner(props: {
  uid: string;
  members: Member[];
  /** The match already open on screen (no banner for it). */
  openId?: string | null;
  onOpen: (game: InviteGame, id: string) => void;
}) {
  const [inv, setInv] = useState<GameInvite | null>(null);
  const [handled, setHandled] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [, setTick] = useState(0);

  useEffect(() => watchInvite(props.uid, setInv), [props.uid]);

  const show = Boolean(inv && inviteFresh(inv) && !handled.includes(inv.gameId) && inv.gameId !== props.openId);

  // Ring once when it shows, and hide it when the minute is up.
  useEffect(() => {
    if (!show || !inv) return;
    try {
      sfx.blink();
    } catch {
      // no sound
    }
    buzz([60, 80, 60]);
    const left = Math.max(1000, inv.at + (INVITE_SECONDS + 10) * 1000 - Date.now());
    const t = window.setTimeout(() => setTick((n) => n + 1), left);
    return () => window.clearTimeout(t);
  }, [show, inv?.gameId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!note) return;
    const t = window.setTimeout(() => setNote(''), 3000);
    return () => window.clearTimeout(t);
  }, [note]);

  if (!show || !inv) {
    return note ? (
      <div dir="rtl" className="fixed inset-x-3 top-[calc(env(safe-area-inset-top)+10px)] z-[120] mx-auto max-w-md rounded-2xl bg-[#1B1612]/95 px-4 py-3 text-center text-[13.5px] font-bold text-[#E8DAC6] shadow-xl">
        {note}
      </div>
    ) : null;
  }

  const m = props.members.find((x) => x.uid === inv.from);
  const name = m?.displayName || inv.fromName || 'واحد من الربع';

  const reply = async (accept: boolean) => {
    unlockAudio();
    setBusy(true);
    setHandled((h) => [...h, inv.gameId]);
    void clearInvite(props.uid);
    try {
      if (inv.game === 'plot4') {
        const g = await plot4.getGame(inv.gameId);
        if (!g || g.status !== 'invite' || g.players[1] !== props.uid) return setNote('التحدي انتهى أو انلغى');
        await plot4.answer(g, accept);
      } else if (inv.game === 'colorize') {
        const g = await colorize.getGame(inv.gameId);
        if (!g || g.status !== 'invite' || g.players[1] !== props.uid) return setNote('التحدي انتهى أو انلغى');
        await colorize.answer(g, accept);
      } else if (inv.game === 'se2d') {
        const g = await se2d.getGame(inv.gameId);
        if (!g || g.status !== 'invite' || g.players[1] !== props.uid) return setNote('التحدي انتهى أو انلغى');
        await se2d.answer(g, accept);
      } else {
        const g = await arcane.getGame(inv.gameId);
        if (!g || g.status !== 'invite' || g.players[1] !== props.uid) return setNote('التحدي انتهى أو انلغى');
        await arcane.answer(g, accept);
      }
      if (accept) props.onOpen(inv.game, inv.gameId);
    } catch {
      setNote('ما وصل ردك، جرّب من صفحة اللعبة');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      dir="rtl"
      role="alertdialog"
      aria-label={`${name} يتحداك`}
      className="game-invite fixed inset-x-3 top-[calc(env(safe-area-inset-top)+10px)] z-[120] mx-auto max-w-md rounded-2xl border border-[#D4AF37]/45 bg-[#1B1612]/95 p-3 shadow-[0_10px_40px_rgba(0,0,0,0.6)] backdrop-blur"
    >
      <div className="flex items-center gap-3">
        <FaceCircle uid={inv.from} avatarKey={m?.avatarKey || ''} name={name} size={44} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-extrabold text-[#F3D98B]">{name} يتحداك</p>
          <p className="text-[12.5px] font-bold text-[#B9A68A]">{GAME_TITLES[inv.game]}</p>
        </div>
      </div>
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void reply(true)}
          className="flex flex-1 items-center justify-center gap-1 rounded-xl bg-[#D4AF37] py-2.5 text-[14px] font-extrabold text-[#1A110B] disabled:opacity-60"
        >
          <Check weight="bold" className="h-4 w-4" /> قبول
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void reply(false)}
          className="flex flex-1 items-center justify-center gap-1 rounded-xl border border-white/20 py-2.5 text-[14px] font-bold text-[#E8DAC6] disabled:opacity-60"
        >
          <X className="h-4 w-4" /> رفض
        </button>
      </div>
    </div>
  );
}
