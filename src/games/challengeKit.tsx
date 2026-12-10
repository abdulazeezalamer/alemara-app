import React, { useEffect, useRef, useState } from 'react';
import { ArrowClockwise, ArrowRight, Check, X } from '@phosphor-icons/react';
import type { Timestamp } from 'firebase/firestore';
import { INVITE_SECONDS } from './invites';

/**
 * One way for every one-vs-one game (Plot4, Arcane, SE2D) to handle challenges:
 *  - a challenge lives one minute; after that it's gone from the lists, even if nobody closed it;
 *  - my own old challenges get closed once when I open the game (one write each, once);
 *  - one challenge per person: challenging him again opens the one already waiting;
 *  - a match left «on» for hours (both gone) drops off the list;
 *  - the waiting screen is a simple card (never the game board), and leaving it costs nothing.
 */

interface MatchLike {
  id: string;
  players: [string, string];
  status: string;
  createdAt: Timestamp | null;
  updatedAt?: Timestamp | null;
}

/** A match «on» with nothing written for this long was left by both: it's dropped from the list. */
const DEAD_PLAYING_MS = 6 * 3600 * 1000;
const deadPlaying = (g: MatchLike, now: number) => {
  const at = g.updatedAt?.toMillis?.() ?? g.createdAt?.toMillis?.() ?? 0;
  return g.status === 'playing' && at > 0 && now - at > DEAD_PLAYING_MS;
};

/** A little longer than the minute, so the challenger's own timer gets there first. */
const GRACE_MS = 5000;

/** ms left on a challenge (a challenge whose time isn't on the server yet counts as new). */
export function inviteLeftMs(g: Pick<MatchLike, 'createdAt'>, now = Date.now()): number {
  const at = g.createdAt?.toMillis?.() ?? 0;
  if (!at) return INVITE_SECONDS * 1000;
  return at + INVITE_SECONDS * 1000 - now;
}

export const inviteExpired = (g: MatchLike, now = Date.now()) => g.status === 'invite' && inviteLeftMs(g, now) < -GRACE_MS;

/** Re-renders every second while `on` (for the countdowns). */
export function useSecondTick(on: boolean) {
  const [, set] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t = window.setInterval(() => set((n) => n + 1), 1000);
    return () => window.clearInterval(t);
  }, [on]);
}

/**
 * The lobby's «مبارياتك الحين»: matches on, plus challenges still inside their minute — the newest
 * one per person only. Also closes my own old challenges (once each) with the game's `cancel`.
 */
export function useLiveMatches<G extends MatchLike>(games: G[], uid: string, cancel: (g: G) => unknown) {
  const closed = useRef(new Set<string>());
  const now = Date.now();
  useEffect(() => {
    for (const g of games) {
      if (g.players[0] !== uid || !inviteExpired(g) || closed.current.has(g.id)) continue;
      closed.current.add(g.id);
      void Promise.resolve(cancel(g)).catch(() => {});
    }
  }, [games, uid]); // eslint-disable-line react-hooks/exhaustive-deps

  const seen = new Set<string>();
  const live = games
    .filter((g) => (g.status === 'playing' && !deadPlaying(g, now)) || (g.status === 'invite' && !inviteExpired(g, now)))
    .sort((a, b) => (b.createdAt?.toMillis?.() ?? Date.now()) - (a.createdAt?.toMillis?.() ?? Date.now()))
    .filter((g) => {
      if (g.status !== 'invite') return true;
      const key = `${g.players[0]}>${g.players[1]}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  useSecondTick(live.some((g) => g.status === 'invite'));

  /** My challenge to this one that's still waiting (open it instead of sending another). */
  const waitingFor = (them: string) => live.find((g) => g.status === 'invite' && g.players[0] === uid && g.players[1] === them);
  return { live, waitingFor };
}

/** «ننتظره يقبل · ٤٠ث» / «يتحداك! · ٤٠ث» for a lobby row. */
export function inviteLabel(g: MatchLike, uid: string): string {
  const s = Math.max(0, Math.ceil(inviteLeftMs(g) / 1000));
  return `${g.players[1] === uid ? 'يتحداك!' : 'ننتظره يقبل'} · ${s.toLocaleString('ar')}ث`;
}

/** The screen of a challenge that hasn't started (waiting, declined or run out). Leaving it costs nothing. */
export function InviteCard(props: {
  title: string;
  name: string;
  game: MatchLike;
  uid: string;
  busy?: boolean;
  onAccept: () => void;
  onDecline: () => void;
  onCancel: () => void;
  onRematch: () => void;
  onBack: () => void;
}) {
  const { game: g, uid } = props;
  const challenger = g.players[0] === uid;
  const expired = g.status === 'invite' && inviteLeftMs(g) <= 0;
  useSecondTick(g.status === 'invite' && !expired);
  const secs = Math.max(0, Math.ceil(inviteLeftMs(g) / 1000));
  const over = g.status === 'declined' || expired;

  return (
    <div dir="rtl" className="space-y-3 py-6">
      <div className="flex items-center gap-2">
        <button type="button" onClick={props.onBack} aria-label="رجوع" className="flex h-10 w-10 items-center justify-center rounded-full text-[#D4AF37] active:bg-white/10">
          <ArrowRight weight="duotone" className="h-5 w-5" />
        </button>
        <h1 className="font-display text-lg font-extrabold text-[#F3D98B]">
          {props.title} · {props.name}
        </h1>
      </div>
      <div className="rounded-2xl bg-white/[0.05] p-4 text-center">
        {over ? (
          <>
            <p className="mb-3 text-[14px] text-[#E8DAC6]">{challenger ? 'ما رد أو ما قبل هالمرة.' : 'انتهى التحدي.'}</p>
            <div className="flex justify-center gap-2">
              <button
                type="button"
                disabled={props.busy}
                onClick={props.onRematch}
                className="flex items-center gap-1 rounded-xl bg-[#D4AF37] px-4 py-2 text-[13px] font-extrabold text-[#1A110B] disabled:opacity-60"
              >
                <ArrowClockwise weight="bold" className="h-4 w-4" /> {challenger ? 'تحدّه مرة ثانية' : 'تحدّه أنت'}
              </button>
              <button type="button" onClick={props.onBack} className="rounded-xl border border-white/20 px-4 py-2 text-[13px] font-bold text-[#E8DAC6]">
                رجوع
              </button>
            </div>
          </>
        ) : challenger ? (
          <>
            <p className="mb-1 text-[14px] text-[#E8DAC6]">وصله التحدي، ننتظره يقبل… وأول ما يقبل تبدأ المباراة عندكم الاثنين.</p>
            <p className="mb-3 font-display text-[22px] font-black text-[#F3D98B]">{secs.toLocaleString('ar')}ث</p>
            <button
              type="button"
              disabled={props.busy}
              onClick={props.onCancel}
              className="rounded-xl border border-white/20 px-4 py-2 text-[13px] font-bold text-[#E8DAC6] disabled:opacity-60"
            >
              إلغاء التحدي
            </button>
          </>
        ) : (
          <>
            <p className="mb-3 text-[15px] font-bold text-[#F1E6D4]">
              {props.name} يتحداك بـ {props.title} <span className="text-[13px] text-[#B9A68A]">· {secs.toLocaleString('ar')}ث</span>
            </p>
            <div className="flex gap-2">
              <button type="button" disabled={props.busy} onClick={props.onAccept} className="flex-1 rounded-2xl bg-[#D4AF37] py-3 font-extrabold text-[#1A110B] disabled:opacity-60">
                <Check weight="bold" className="ml-1 inline h-4 w-4" />
                أقبل
              </button>
              <button type="button" disabled={props.busy} onClick={props.onDecline} className="flex-1 rounded-2xl border border-[#D4AF37]/40 py-3 font-bold text-[#E8DAC6] disabled:opacity-60">
                <X className="ml-1 inline h-4 w-4" />
                بعدين
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/* ---------------- «إعادة التحدي» without leaving the end screen ---------------- */

interface RematchMatch extends MatchLike {
  rematch: string;
}

export interface RematchApi<G extends RematchMatch> {
  watch: (id: string, cb: (g: G | null) => void) => () => void;
  /** A fresh match id, claimed on the old match before the match is made. */
  newId: () => string;
  /** A new challenge from me to him with that id (sends the banner and the push too). */
  create: (id: string) => Promise<string>;
  /** Points the finished match at the new one; fails if he asked first (first ask wins). */
  mark: (oldId: string, newId: string, uid: string) => Promise<void>;
  answer: (g: G, accept: boolean) => Promise<void>;
  cancel: (g: G) => Promise<void>;
}

/**
 * The end screen's rematch row. Asking writes one line on the finished match, which both phones
 * already watch, so he sees «يبي إعادة» right on his end screen (plus the usual banner and push if
 * he's left). Once he accepts, both move to the new match with `onStart` — nobody leaves the game.
 */
export function RematchBar<G extends RematchMatch>(props: { old: G; uid: string; theirName: string; api: RematchApi<G>; onStart: (id: string) => void }) {
  const { old, uid, api } = props;
  const [mine, setMine] = useState('');
  const [busy, setBusy] = useState(false);
  const [next, setNext] = useState<G | null>(null);
  const [tooSoon, setTooSoon] = useState(false);
  // His ask (on the old match) wins over mine if we both pressed at once.
  const id = old.rematch && old.rematch !== mine ? old.rematch : mine || old.rematch;

  useEffect(() => {
    setNext(null);
    if (!id) return;
    return api.watch(id, setNext);
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Both asked at once: mine is called off, his stands.
  useEffect(() => {
    if (mine && old.rematch && old.rematch !== mine) {
      const stale = mine;
      setMine('');
      const off = api.watch(stale, (g) => {
        off();
        if (g && g.status === 'invite') void api.cancel(g).catch(() => {});
      });
    }
  }, [old.rematch]); // eslint-disable-line react-hooks/exhaustive-deps

  const started = useRef('');
  useEffect(() => {
    if (next && next.status === 'playing' && started.current !== next.id) {
      started.current = next.id;
      props.onStart(next.id);
    }
  }, [next?.status, next?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const waiting = next && next.status === 'invite' && inviteLeftMs(next) > 0;
  useSecondTick(Boolean(waiting));
  const secs = next ? Math.max(0, Math.ceil(inviteLeftMs(next) / 1000)) : 0;

  // Claim first, then make the match: if we both press at once the server keeps only the first
  // claim, so only one match (and one banner, one push) ever exists. The loser sees «يبي إعادة».
  const ask = async () => {
    setBusy(true);
    setTooSoon(false);
    try {
      const nid = api.newId();
      try {
        await api.mark(old.id, nid, uid);
      } catch {
        // He asked first: his ask shows here on its own. Otherwise it's just too soon after his.
        setTooSoon(true);
        return;
      }
      setMine(nid);
      await api.create(nid);
    } finally {
      setBusy(false);
    }
  };

  const btn = 'flex items-center gap-1 rounded-xl px-3 py-2 text-[13px] font-extrabold disabled:opacity-60';
  const gold = `${btn} bg-[#D4AF37] text-[#1A110B]`;
  const plain = `${btn} border border-white/20 font-bold text-white/85`;
  const row = (text: React.ReactNode, buttons: React.ReactNode) => (
    <div className="flex w-full items-center justify-between gap-2 border-t border-white/10 pt-2">
      <span className="text-[13px] font-bold text-[#E8DAC6]">{text}</span>
      <div className="flex shrink-0 gap-2">{buttons}</div>
    </div>
  );

  // His ask, on my end screen.
  if (waiting && next!.players[1] === uid) {
    return row(
      <>
        {props.theirName} يبي إعادة! <span className="text-[#B9A68A]">· {secs}ث</span>
      </>,
      <>
        <button type="button" disabled={busy} className={gold} onClick={() => void api.answer(next!, true)}>
          أقبل
        </button>
        <button type="button" disabled={busy} className={plain} onClick={() => void api.answer(next!, false)}>
          لا
        </button>
      </>
    );
  }
  // My ask, waiting.
  if (waiting && next!.players[0] === uid) {
    return row(
      <>
        طلبت إعادة من {props.theirName}… <span className="text-[#B9A68A]">{secs}ث</span>
      </>,
      <button type="button" disabled={busy} className={plain} onClick={() => void api.cancel(next!)}>
        إلغاء
      </button>
    );
  }
  const refused = next && next.players[0] === uid && (next.status === 'declined' || next.status === 'invite');
  return row(
    refused ? 'ما قبل هالمرة' : tooSoon ? 'استنّ شوي وحاول مرة ثانية' : '',
    <button type="button" disabled={busy} className={gold} onClick={() => void ask()}>
      <ArrowClockwise weight="bold" className="h-4 w-4" /> {busy ? '…' : refused ? 'اطلب مرة ثانية' : 'إعادة التحدي'}
    </button>
  );
}
