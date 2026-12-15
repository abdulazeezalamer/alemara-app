import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Microphone, MicrophoneSlash, Robot, SortAscending, SpeakerHigh, SpeakerSimpleHigh, SpeakerSimpleSlash, SpeakerSlash, X } from '@phosphor-icons/react';
import { useTableVoice, type TableVoice } from './tableVoice';
import { FaceCircle } from '../../components/FaceCircle';
import type { Member } from '../../types/diwaniya';
import { recordGameResult } from '../gameStats';
import { settings, unlockAudio } from '../plot4/sfx';
import { handSfx } from './sfx';
import {
  QUICK_PHRASES, answer, handOnlineStart, leaveTable, openTable, pushInvites, refresh as refreshOnline, say as sayOnline,
  sendAct, startTable, useHandOnline, viewToState, type TableView,
} from './online';
import { HandCard, cardLabel } from './HandCard';
import {
  apply, asMeld, botTurn, cardPoints, isJoker, meldPoints, newGame, partnerOf, rankOf, suitOf, teamOf, winners,
  FINISH_NAMES, OPEN_MIN, ROUNDS, TURN_MS, type Action, type Card, type GameState, type Meld,
} from './engine';

/* ------------------------------------------------------------------ */
/* ثوابت وأدوات                                                         */
/* ------------------------------------------------------------------ */

const SAVE_KEY = 'alemara:hand:solo:v1';
/** ألوان الأدوار السبعة (الحلقة فوق) */
export const ROUND_COLORS = ['#E5484D', '#F5A524', '#F3D98B', '#46A758', '#3E9BDC', '#8E4EC6', '#E93D82'];
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
export const ar = (n: number) => String(n).replace(/\d/g, (d) => AR_DIGITS[Number(d)]).replace('-', '−');

/** ترتيب اليد: بالشكل (وجوه الشكل ورا بعض) أو بالرقم. الجوكر آخر شي. */
function sortCards(cards: Card[], by: 'suit' | 'rank'): Card[] {
  const key = (c: Card) => (isJoker(c) ? 10_000 + c : by === 'suit' ? suitOf(c) * 100 + rankOf(c) : rankOf(c) * 10 + suitOf(c));
  return cards.slice().sort((a, b) => key(a) - key(b));
}

function loadSaved(): GameState | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const st = JSON.parse(raw) as GameState;
    return st && st.v === 1 && Array.isArray(st.seats) ? st : null;
  } catch {
    return null;
  }
}
function save(st: GameState | null) {
  try {
    if (st) localStorage.setItem(SAVE_KEY, JSON.stringify(st));
    else localStorage.removeItem(SAVE_KEY);
  } catch {
    /* ignore */
  }
}

function recordOnce(key: string, uid: string, win: boolean) {
  const flag = `alemara:handdone:${key}`;
  try {
    if (localStorage.getItem(flag)) return;
    localStorage.setItem(flag, '1');
  } catch {
    /* ignore */
  }
  void recordGameResult(uid, 'hand', { win, points: win ? 10 : 1 });
}

function useBoxWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T | null>(null);
  const [w, setW] = useState(360);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

/* ------------------------------------------------------------------ */
/* القطع الصغيرة                                                        */
/* ------------------------------------------------------------------ */

/** حلقة الأدوار السبعة: كل دور قطعة بلونها، والحالي ينبض. */
export const RoundRing: React.FC<{ round: number; size?: number; done: number }> = ({ round, size = 44, done }) => {
  const r = size / 2 - 4;
  const c = size / 2;
  const seg = (Math.PI * 2) / ROUNDS;
  const gap = 0.12;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-label={`الدور ${round} من ${ROUNDS}`}>
      {Array.from({ length: ROUNDS }, (_, i) => {
        const a0 = -Math.PI / 2 + i * seg + gap / 2;
        const a1 = a0 + seg - gap;
        const p = (a: number) => `${c + r * Math.cos(a)} ${c + r * Math.sin(a)}`;
        const current = i === round - 1 && done < round;
        return (
          <path
            key={i}
            d={`M ${p(a0)} A ${r} ${r} 0 0 1 ${p(a1)}`}
            stroke={ROUND_COLORS[i]}
            strokeWidth={5}
            strokeLinecap="round"
            fill="none"
            opacity={i < done ? 1 : current ? 1 : 0.18}
            className={current ? 'hand-pulse' : undefined}
          />
        );
      })}
      <text x={c} y={c + 5} textAnchor="middle" fontSize={15} fontWeight={900} fill="#F3D98B">
        {ar(Math.min(round, ROUNDS))}
      </text>
    </svg>
  );
};

/** صورة اللاعب: وجه العضو، أو الكمبيوتر. حولها دائرة الوقت لما يكون دوره. */
const SeatFace: React.FC<{ seat: GameState['seats'][number]; member?: Member; size: number; turnLeft: number | null; talking?: boolean; micOff?: boolean }> = ({
  seat,
  member,
  size,
  turnLeft,
  talking,
  micOff,
}) => {
  const ring = size + 8;
  const R = ring / 2 - 2;
  const L = 2 * Math.PI * R;
  return (
    <div className="relative shrink-0" style={{ width: ring, height: ring }}>
      {turnLeft !== null && (
        <svg className="absolute inset-0 -rotate-90" width={ring} height={ring}>
          <circle cx={ring / 2} cy={ring / 2} r={R} stroke="rgba(255,255,255,.15)" strokeWidth={3} fill="none" />
          <circle
            cx={ring / 2}
            cy={ring / 2}
            r={R}
            stroke={turnLeft < 0.2 ? '#E5484D' : '#F3D98B'}
            strokeWidth={3}
            fill="none"
            strokeDasharray={L}
            strokeDashoffset={L * (1 - turnLeft)}
            style={{ transition: 'stroke-dashoffset .25s linear' }}
          />
        </svg>
      )}
      <div
        className="absolute rounded-full"
        style={{ inset: 4, boxShadow: talking ? '0 0 0 3px #6FE0A0, 0 0 14px 4px rgba(111,224,160,.7)' : undefined, transition: 'box-shadow .15s' }}
      >
        {seat.bot || !member ? (
          <div className="flex h-full w-full items-center justify-center rounded-full border border-[#8FB8D8]/50 bg-[#10202E] text-[#BFE0FA]">
            <Robot weight="duotone" style={{ width: size * 0.62, height: size * 0.62 }} />
          </div>
        ) : (
          <FaceCircle uid={member.uid} avatarKey={member.avatarKey} name={member.displayName} size={size} />
        )}
      </div>
      {micOff && (
        <span className="absolute -bottom-0.5 -left-0.5 rounded-full bg-black/80 p-0.5 text-[#FF9C8F]">
          <MicrophoneSlash weight="bold" className="h-3 w-3" />
        </span>
      )}
    </div>
  );
};

/** لاعب ثاني على الطاولة: صورته واسمه وكم ورقة معه ونازل ولا لا. */
const Opponent: React.FC<{
  st: GameState;
  i: number;
  member?: Member;
  turnLeft: number | null;
  partner: boolean;
  vertical?: boolean;
  note?: string;
  talking?: boolean;
  micOff?: boolean;
}> = ({ st, i, member, turnLeft, partner, vertical, note, talking, micOff }) => {
  const s = st.seats[i];
  const n = s.hand.length;
  return (
    <div className={`flex items-center gap-1.5 ${vertical ? 'flex-col' : ''}`}>
      <SeatFace seat={s} member={member} size={vertical ? 38 : 40} turnLeft={turnLeft} talking={talking} micOff={micOff} />
      <div className={`min-w-0 ${vertical ? 'text-center' : ''}`}>
        <div className="flex items-center gap-1 text-[12px] font-extrabold text-[#F7EBD3] drop-shadow">
          <span className="max-w-[86px] truncate">{s.name}</span>
          {partner && <span className="rounded-full bg-[#F3D98B]/20 px-1.5 text-[9px] text-[#F3D98B]">معك</span>}
        </div>
        <div className={`mt-0.5 flex items-center gap-1 ${vertical ? 'justify-center' : ''}`}>
          <div className="relative h-[22px]" style={{ width: 14 + Math.min(n, 8) * 3 }} dir="ltr">
            {Array.from({ length: Math.min(n, 8) }, (_, k) => (
              <HandCard key={k} faceDown w={14} className="absolute top-0" style={{ left: k * 3 }} />
            ))}
          </div>
          <span className="text-[11px] font-bold text-[#E8DAC6]">{ar(n)}</span>
          {s.opened && <span className="rounded-full bg-[#46A758]/25 px-1.5 text-[9px] font-extrabold text-[#9BE3A9]">نازل</span>}
        </div>
        {note && <div className="mt-0.5 text-[9.5px] font-bold text-[#BFE0FA]">{note}</div>}
      </div>
    </div>
  );
};

/** بير على الطاولة (ورق صغير متداخل). */
const MeldView: React.FC<{ m: Meld; mine: boolean; ownerName: string; onTap?: () => void; armed: boolean }> = ({ m, mine, ownerName, onTap, armed }) => {
  const w = 30;
  const step = 14;
  return (
    <button
      type="button"
      onClick={onTap}
      disabled={!onTap}
      className={`hand-pop relative shrink-0 rounded-lg p-1 pb-3 text-right transition ${armed ? 'bg-[#F3D98B]/15 ring-1 ring-[#F3D98B]/60' : ''}`}
      aria-label={`بير ${ownerName}`}
    >
      <div className="relative" dir="ltr" style={{ width: w + (m.cards.length - 1) * step, height: w * 1.5 }}>
        {m.cards.map((c, k) => (
          <HandCard key={c} card={c} w={w} className="absolute top-0" style={{ left: k * step }} />
        ))}
      </div>
      <span
        className={`absolute bottom-0 left-1 right-1 truncate text-center text-[8.5px] font-bold ${mine ? 'text-[#F3D98B]' : 'text-[#BFD8EA]'}`}
      >
        {ownerName} · {ar(meldPoints(m))}
      </span>
    </button>
  );
};

/* ------------------------------------------------------------------ */
/* يدي: سحب للترتيب، ضغطة للاختيار                                       */
/* ------------------------------------------------------------------ */

const MyHand: React.FC<{
  cards: Card[];
  selected: Set<Card>;
  fresh: Card | null;
  onToggle: (c: Card) => void;
  onReorder: (next: Card[]) => void;
}> = ({ cards, selected, fresh, onToggle, onReorder }) => {
  const [box, W] = useBoxWidth<HTMLDivElement>();
  const n = cards.length;
  const w = Math.max(46, Math.min(74, W / 6.2));
  const step = n > 1 ? Math.min(w * 0.7, (W - w) / (n - 1)) : 0;
  const total = w + step * Math.max(0, n - 1);
  const left0 = (W - total) / 2;
  const drag = useRef<{ card: Card; x0: number; y0: number; moved: boolean; id: number } | null>(null);
  const [dragX, setDragX] = useState<{ card: Card; x: number } | null>(null);

  const indexAt = (x: number) => Math.max(0, Math.min(n - 1, Math.round((x - left0 - w / 2) / Math.max(1, step))));

  const down = (e: React.PointerEvent, c: Card) => {
    drag.current = { card: c, x0: e.clientX, y0: e.clientY, moved: false, id: e.pointerId };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    if (!d.moved && Math.abs(e.clientX - d.x0) < 9) return;
    d.moved = true;
    const rect = box.current!.getBoundingClientRect();
    const x = e.clientX - rect.left;
    setDragX({ card: d.card, x });
    const to = indexAt(x);
    const from = cards.indexOf(d.card);
    if (to !== from && from >= 0) {
      const next = cards.slice();
      next.splice(from, 1);
      next.splice(to, 0, d.card);
      onReorder(next);
    }
  };
  const up = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    setDragX(null);
    if (!d.moved) onToggle(d.card);
  };

  return (
    <div ref={box} className="relative w-full touch-none" style={{ height: w * 1.5 + 18 }} dir="ltr">
      {cards.map((c, k) => {
        const sel = selected.has(c);
        const dragging = dragX?.card === c;
        const x = dragging ? dragX!.x - w / 2 : left0 + k * step;
        return (
          <div
            key={c}
            onPointerDown={(e) => down(e, c)}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={up}
            className="absolute"
            style={{
              left: x,
              top: sel ? 0 : 16,
              zIndex: dragging ? 50 : k,
              transition: dragging ? 'none' : 'left .18s ease, top .15s ease',
            }}
          >
            <HandCard card={c} w={w} selected={sel} fresh={fresh === c} />
          </div>
        );
      })}
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* الطاولة                                                              */
/* ------------------------------------------------------------------ */

type Sheet = null | 'scores' | 'leave' | 'take' | 'lay' | 'say';

/** الطاولة أونلاين: الحالة من الـ Hub، والحركات تروح له */
export interface RemoteCtl {
  view: TableView;
  /** متى وصلت النسخة (ms) */
  at: number;
  send: (a: Action) => void;
  /** يرجع للقائمة وهو باقي بالطاولة */
  back: () => void;
  /** ينسحب (تنحسب خسارة) */
  leave: () => void;
  say: (k: number) => void;
  lastSay: { from: string; k: number; at: number } | null;
  voice: TableVoice;
}

const HandTable: React.FC<{
  initial: GameState;
  me: number;
  uid: string;
  members: Member[];
  onExit: (st: GameState | null) => void;
  remote?: RemoteCtl;
}> = ({ initial, me, uid, members, onExit, remote }) => {
  const [st, setSt] = useState<GameState>(initial);
  const stRef = useRef(st);
  stRef.current = st;
  /** أونلاين: أرسلنا حركة وننتظر رد الـ Hub (عشان الضغطتين ما يرسلون مرتين) */
  const pending = useRef(0);
  useEffect(() => {
    if (!remote?.view.game) return;
    const n = viewToState(remote.view.game);
    stRef.current = n;
    setSt(n);
    pending.current = 0;
  }, [remote?.view, remote?.at]);
  const [order, setOrder] = useState<Card[]>(() => sortCards(initial.seats[me].hand, 'suit'));
  const [sortBy, setSortBy] = useState<'suit' | 'rank'>('suit');
  const [selected, setSelected] = useState<Set<Card>>(new Set());
  const [staged, setStaged] = useState<Card[][]>([]);
  const [toast, setToast] = useState<{ text: string; bad: boolean; id: number } | null>(null);
  const [banner, setBanner] = useState<{ text: string; kind: string; id: number } | null>(null);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [fresh, setFresh] = useState<Card | null>(null);
  const [sound, setSound] = useState(settings.sound);
  const [now, setNow] = useState(Date.now());
  const turnStart = useRef(Date.now());
  const [autoMe, setAutoMe] = useState(false);
  /** رقم الدور الحالي (يزيد مع كل تغيير دور) عشان خطة الكمبيوتر تنحسب مرة لكل دور */
  const turnNo = useRef(0);

  const memberOf = (i: number) => (st.seats[i].uid ? members.find((m) => m.uid === st.seats[i].uid) : undefined);
  const myHand = st.seats[me].hand;
  const myTurn = st.phase === 'play' && st.turn === me;

  const say = useCallback((text: string, bad = false) => {
    setToast({ text, bad, id: Date.now() });
    if (bad) handSfx.error();
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), toast.bad ? 2600 : 2000);
    return () => window.clearTimeout(t);
  }, [toast]);

  /* حفظ اللعبة بالجوال (تكمّلها بعدين) */
  useEffect(() => {
    if (!remote) save(st.phase === 'over' ? null : st);
  }, [st, remote]);

  /* يدي: نحافظ على ترتيبي، والجديد يجي آخر شي */
  const lastRound = useRef(st.round);
  useEffect(() => {
    if (lastRound.current !== st.round) {
      lastRound.current = st.round;
      setOrder(sortCards(myHand, sortBy));
      setStaged([]);
      setSelected(new Set());
      return;
    }
    setOrder((prev) => {
      const keep = prev.filter((c) => myHand.includes(c));
      const add = myHand.filter((c) => !keep.includes(c));
      // الورقة اللي سحبتها توه تتلوّن
      if (add.length === 1 && prev.length) setFresh(add[0]);
      return [...keep, ...add];
    });
    setStaged((prev) => prev.filter((g) => g.every((c) => myHand.includes(c))));
    setSelected((prev) => new Set([...prev].filter((c) => myHand.includes(c))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myHand.join(','), st.round]);

  /* الساعة */
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(t);
  }, []);
  useEffect(() => {
    turnStart.current = Date.now();
    turnNo.current += 1;
    setAutoMe(false);
    if (st.phase === 'play' && st.turn === me) handSfx.myTurn();
  }, [st.turn, st.round, st.phase, me]);
  const left =
    st.phase !== 'play'
      ? TURN_MS
      : remote
        ? Math.max(0, remote.view.left - (now - remote.at))
        : Math.max(0, TURN_MS - (now - turnStart.current));
  const remoteAuto = !!remote && remote.view.auto.includes(uid);
  const leftSec = Math.ceil(left / 1000);
  const lastTick = useRef(0);
  useEffect(() => {
    if (!myTurn || autoMe) return;
    if (leftSec <= 10 && leftSec > 0 && lastTick.current !== leftSec) {
      lastTick.current = leftSec;
      handSfx.tick(leftSec <= 3);
    }
    if (left <= 0 && remote) {
      setSheet((x) => (x === 'take' || x === 'lay' ? null : x));
      setStaged([]);
      setSelected(new Set());
      return;
    }
    if (left <= 0) {
      setAutoMe(true);
      setSheet((x) => (x === 'take' || x === 'lay' ? null : x));
      setStaged([]);
      setSelected(new Set());
      say('خلص وقتك، الكمبيوتر لعب عنك');
    }
  }, [leftSec, left, myTurn, autoMe, say, remote]);

  /* أصوات وكلام الأحداث */
  const prevHist = useRef(st.history.length);
  useEffect(() => {
    const e = st.last;
    if (!e) return;
    const nm = (i: number) => (i === me ? 'أنت' : st.seats[i].name);
    switch (e.t) {
      case 'deal':
        handSfx.shuffle();
        break;
      case 'draw':
        handSfx.draw();
        if (e.from === 'fire' && e.seat !== me && e.card !== undefined) say(`${nm(e.seat)} سحب من النار ${cardLabel(e.card)}`);
        break;
      case 'untake':
        handSfx.draw();
        if (e.seat !== me) say(`${nm(e.seat)} رجّع ورقة النار`);
        break;
      case 'lay':
        handSfx.lay();
        if (e.opened) say(e.seat === me ? `نزلت بـ${ar(e.points)}` : `${nm(e.seat)} نزل بـ${ar(e.points)}`);
        break;
      case 'add':
        handSfx.add();
        break;
      case 'swap':
        handSfx.swap();
        say(e.seat === me ? 'سحبت الجوكر!' : `${nm(e.seat)} سحب الجوكر`);
        break;
      case 'discard':
        handSfx.discard();
        if (e.seat === me) setFresh(null);
        break;
      case 'reshuffle':
        handSfx.shuffle();
        say('خلص الورق، انخلطت النار');
        break;
      default:
        break;
    }
    if (st.history.length > prevHist.current) {
      const h = st.history[st.history.length - 1];
      handSfx.finish(h.kind);
      const who = h.finisher === me ? 'أنت' : st.seats[h.finisher].name;
      const verb = { khalsa: 'خلّص', hand: 'هنّد!', ajkari: 'أجكري!', amkari: 'أمكري!' }[h.kind];
      const mine = { khalsa: 'خلّصت!', hand: 'هنّدت!', ajkari: 'أجكري!', amkari: 'أمكري!' }[h.kind];
      setBanner({ text: h.finisher === me ? mine : `${who} ${verb}`, kind: h.kind, id: Date.now() });
    }
    prevHist.current = st.history.length;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st.seq, st.round, st.history.length]);
  useEffect(() => {
    if (!banner) return;
    const t = window.setTimeout(() => setBanner(null), banner.kind === 'khalsa' ? 1800 : 3200);
    return () => window.clearTimeout(t);
  }, [banner]);

  /* حركة */
  const act = useCallback(
    (seat: number, a: Action, quiet = false): boolean => {
      if (remote) {
        if (a.t !== 'next') {
          const dry = apply(stRef.current, seat, a);
          if (typeof dry === 'string') {
            if (!quiet) say(dry, true);
            return false;
          }
        }
        if (Date.now() - pending.current < 1500) return false;
        pending.current = Date.now();
        remote.send(a);
        return true;
      }
      const r = apply(stRef.current, seat, a);
      if (typeof r === 'string') {
        if (!quiet) say(r, true);
        return false;
      }
      stRef.current = r;
      setSt(r);
      return true;
    },
    [say, remote]
  );

  /* الكمبيوتر (وأنا لو خلص وقتي): خطة الدور كامل، وحركة وحدة كل شوي */
  const plan = useRef<{ key: string; acts: Action[]; i: number } | null>(null);
  useEffect(() => {
    if (st.phase !== 'play' || remote) return;
    const seat = st.turn;
    const auto = seat !== me || autoMe;
    if (!auto) return;
    const key = `${turnNo.current}:${autoMe}`;
    if (!plan.current || plan.current.key !== key) plan.current = { key, acts: botTurn(st, seat), i: 0 };
    const p = plan.current;
    const first = p.i === 0;
    const t = window.setTimeout(
      () => {
        const a = p.acts[p.i];
        p.i += 1;
        if (a && act(seat, a, true)) return;
        // احتياط: لو الخطة ما مشت، يسحب ويرمي
        const cur = stRef.current;
        if (cur.phase !== 'play' || cur.turn !== seat) return;
        if (!cur.ts.drew) {
          act(seat, { t: 'draw' }, true);
          return;
        }
        if (cur.ts.took !== null && !cur.ts.laid && !cur.ts.added) {
          act(seat, { t: 'untake' }, true);
          return;
        }
        const h = cur.seats[seat].hand;
        const c = h.find((x) => !isJoker(x)) ?? h[0];
        act(seat, { t: 'discard', card: c }, true);
      },
      first ? (seat === me ? 300 : 900) : 650 + Math.random() * 250
    );
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st.seq, st.turn, st.phase, st.round, autoMe, remote]);

  /* اختيار وتجهيز */
  const toggle = (c: Card) => {
    unlockAudio();
    handSfx.select();
    setSelected((prev) => {
      const n = new Set(prev);
      if (n.has(c)) n.delete(c);
      else n.add(c);
      return n;
    });
  };
  const stagedSet = useMemo(() => new Set(staged.flat()), [staged]);
  const handRow = order.filter((c) => !stagedSet.has(c));
  const sel = [...selected].filter((c) => handRow.includes(c));
  const stagedPts = staged.reduce((s, g) => s + meldPoints(asMeld(g)!), 0);
  const opened = st.seats[me].opened;
  const drew = st.ts.drew;

  const makeMeld = () => {
    if (sel.length < 3) return say('البير ٣ ورق أو أكثر', true);
    const m = asMeld(sel);
    if (!m) return say('هالورق ما يصير بير', true);
    // نرتّب ورق البير مثل ما بيطلع على الطاولة
    setStaged((p) => [...p, m.cards.slice()]);
    setSelected(new Set());
    handSfx.add();
  };
  const unstage = (i: number) => setStaged((p) => p.filter((_, k) => k !== i));
  /** «نزّل»: نتأكد إنه يصير، وبعدها نسأله «موافق؟» */
  const layAll = () => {
    if (!staged.length) return;
    if (!opened && stagedPts < OPEN_MIN) return say(`النزول الأول ${ar(OPEN_MIN)}، معك ${ar(stagedPts)}`, true);
    const r = apply(stRef.current, me, { t: 'lay', melds: staged });
    if (typeof r === 'string') return say(r, true);
    setSheet('lay');
  };
  const confirmLay = () => {
    setSheet(null);
    if (act(me, { t: 'lay', melds: staged })) {
      setStaged([]);
      setSelected(new Set());
    }
  };
  const discard = (c?: Card) => {
    const card = c ?? sel[0];
    if (card === undefined) return say('اختر ورقة ترميها', true);
    if (staged.length) return say('نزّل البيرات اللي جهزتها أو رجّعها أول', true);
    if (act(me, { t: 'discard', card })) setSelected(new Set());
  };
  const discard2 = () => {
    if (sel.length !== 2) return;
    if (act(me, { t: 'discard2', cards: [sel[0], sel[1]] })) setSelected(new Set());
  };
  const tapStock = () => {
    unlockAudio();
    if (!myTurn) return say('مو دورك');
    if (drew) return say('سحبت خلاص');
    act(me, { t: 'draw' });
  };
  const tapFire = () => {
    unlockAudio();
    if (!myTurn) return say('مو دورك');
    if (!drew) {
      if (!stRef.current.fire.length) return say('النار فاضية');
      setSheet('take');
      return;
    }
    if (sel.length === 1) discard(sel[0]);
    else say('اختر ورقة وحدة وارمها هنا');
  };
  const tapMeld = (m: Meld) => {
    if (!myTurn || !drew || !sel.length) return;
    if (staged.length) return say('نزّل البيرات اللي جهزتها أول', true);
    const r = apply(stRef.current, me, { t: 'add', meld: m.id, cards: sel });
    if (typeof r !== 'string') {
      act(me, { t: 'add', meld: m.id, cards: sel });
      setSelected(new Set());
      return;
    }
    if (m.cards.some(isJoker)) {
      const r2 = apply(stRef.current, me, { t: 'swap', meld: m.id, cards: sel });
      if (typeof r2 !== 'string') {
        act(me, { t: 'swap', meld: m.id, cards: sel });
        setSelected(new Set());
        return;
      }
      return say(m.kind === 'set' || sel.length > 1 ? r2 : r, true);
    }
    say(r, true);
  };
  const resort = () => {
    const by = sortBy === 'suit' ? 'rank' : 'suit';
    setSortBy(by);
    setOrder(sortCards(myHand, by));
    handSfx.select();
  };

  /* المقاعد: أنا تحت، والدور يمشي لليمين */
  const seatAt = (k: number) => (me + k) % st.players;
  /** صوت الطاولة: مين يتكلم الحين، ومين مايكه مسكّر */
  const voiceOf = (i: number) => {
    const v = remote?.voice;
    const u = st.seats[i]?.uid;
    if (!v || !u) return {};
    const inV = v.inside.find((x) => x.uid === u);
    return { talking: v.speaking.has(u), micOff: !!inV && inV.muted };
  };
  const noteOf = (i: number) => {
    if (!remote) return undefined;
    const x = remote.view.seats[i];
    if (!x?.uid) return undefined;
    if (x.status === 'left') return 'انسحب، يلعب الكمبيوتر';
    if (remote.view.auto.includes(x.uid)) return 'الكمبيوتر يلعب عنه';
    return undefined;
  };
  const turnFrac = (i: number) => (st.phase === 'play' && st.turn === i ? left / TURN_MS : null);
  const myTeam = teamOf(st, me);
  const scoreLine = st.players === 4
    ? [
        { label: 'فريقك', v: st.scores[me], mine: true },
        { label: 'الخصم', v: st.scores[seatAt(1)], mine: false },
      ]
    : [
        { label: 'أنت', v: st.scores[me], mine: true },
        { label: st.seats[seatAt(1)].name, v: st.scores[seatAt(1)], mine: false },
      ];
  const best = Math.min(...scoreLine.map((s) => s.v));
  const fireTop = st.fire[st.fire.length - 1];
  const lastH = st.history[st.history.length - 1];
  const canUntake = myTurn && st.ts.took !== null && !st.ts.laid && !st.ts.added;
  const twoJokers = sel.length === 2 && sel.every(isJoker);

  const hint = !myTurn
    ? st.phase === 'play'
      ? `دور ${st.seats[st.turn].name}…`
      : ''
    : autoMe || remoteAuto
      ? 'الكمبيوتر يلعب عنك…'
      : !drew
        ? 'اسحب من الكومة، أو خذ ورقة النار'
        : staged.length
          ? opened
            ? 'نزّل البيرات'
            : `النزول: ${ar(stagedPts)} من ${ar(OPEN_MIN)}`
          : 'جهّز بير، حشّ على الطاولة، أو ارمِ ورقة للنار';

  const lastSay = remote?.lastSay;
  const sayBubble =
    lastSay && now - lastSay.at < 3500 && QUICK_PHRASES[lastSay.k]
      ? { ...lastSay, name: lastSay.from === uid ? 'أنت' : remote?.view.seats.find((x) => x.uid === lastSay.from)?.name || '' }
      : null;
  useEffect(() => {
    if (lastSay && lastSay.from !== uid && Date.now() - lastSay.at < 1500) handSfx.select();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastSay?.at]);
  const myMelds = (m: Meld) => teamOf(st, m.owner) === myTeam;
  const melds = [...st.melds].sort((a, b) => Number(myMelds(b)) - Number(myMelds(a)) || a.id - b.id);

  return (
    <div className="fixed inset-0 z-[70] flex flex-col overflow-hidden bg-[#0B2A1C] text-[#F7EBD3]" dir="rtl" onPointerDown={unlockAudio}>
      <style>{`
        @keyframes hand-pulse { 0%,100% { opacity: 1 } 50% { opacity: .35 } }
        .hand-pulse { animation: hand-pulse 1.2s ease-in-out infinite }
        @keyframes hand-pop { from { transform: scale(.6); opacity: 0 } to { transform: scale(1); opacity: 1 } }
        .hand-pop { animation: hand-pop .28s cubic-bezier(.2,1.4,.5,1) }
        @keyframes hand-banner { 0% { transform: scale(.4) rotate(-6deg); opacity: 0 } 15% { transform: scale(1.12) rotate(2deg); opacity: 1 } 25% { transform: scale(1) rotate(0) } 85% { opacity: 1 } 100% { opacity: 0; transform: scale(1.05) } }
        .hand-banner { animation: hand-banner var(--d, 3.2s) ease forwards }
        @keyframes hand-toast { from { transform: translateY(8px); opacity: 0 } to { transform: none; opacity: 1 } }
        .hand-toast { animation: hand-toast .2s ease }
      `}</style>
      <img src="/hand/table.webp" alt="" className="pointer-events-none absolute inset-0 h-full w-full object-cover" draggable={false} />
      {/* كل شي داخل القماش الأخضر (الإطار الخشبي برّه) */}
      <div
        className="absolute flex flex-col"
        style={{ top: 'max(4.4%, env(safe-area-inset-top))', bottom: 'max(3.6%, env(safe-area-inset-bottom))', left: '7.6%', right: '7.6%' }}
      >

      {/* فوق: رجوع، النقاط، الأدوار، الصوت */}
      <div className="relative z-10 flex items-center gap-1.5 px-1 pb-1 pt-1.5">
        <button type="button" onClick={() => setSheet('leave')} className="rounded-full bg-black/40 p-2" aria-label="رجوع">
          <ArrowRight className="h-5 w-5" />
        </button>
        <button type="button" onClick={() => setSheet('scores')} className="flex flex-1 items-center justify-center gap-2 rounded-2xl bg-black/40 px-2 py-1">
          {scoreLine.map((s, k) => (
            <React.Fragment key={k}>
              {k === 1 && <RoundRing round={st.round} done={st.history.length} size={42} />}
              <div className={`min-w-0 flex-1 ${k === 0 ? 'text-right' : 'text-left'}`}>
                <div className={`truncate text-[11px] font-bold ${s.mine ? 'text-[#F3D98B]' : 'text-[#BFD8EA]'}`}>
                  {s.v === best && st.history.length > 0 ? '👑 ' : ''}
                  {s.label}
                </div>
                <div className="text-lg font-black leading-tight" dir="ltr">
                  {ar(s.v)}
                </div>
              </div>
            </React.Fragment>
          ))}
        </button>
        {remote && (
          <button type="button" onClick={() => setSheet('say')} className="rounded-full bg-black/40 p-2 text-[17px] leading-none" aria-label="قل للربع">
            💬
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            settings.sound = !sound;
            setSound(!sound);
          }}
          className="rounded-full bg-black/40 p-2"
          aria-label={sound ? 'اسكت' : 'شغّل الصوت'}
        >
          {sound ? <SpeakerHigh className="h-5 w-5" /> : <SpeakerSlash className="h-5 w-5" />}
        </button>
      </div>

      {/* اللاعب اللي قدامي */}
      <div className="relative z-10 flex justify-center pt-1">
        <Opponent note={noteOf(seatAt(st.players === 4 ? 2 : 1))} {...voiceOf(seatAt(st.players === 4 ? 2 : 1))} st={st} i={seatAt(st.players === 4 ? 2 : 1)} member={memberOf(seatAt(st.players === 4 ? 2 : 1))} turnLeft={turnFrac(seatAt(st.players === 4 ? 2 : 1))} partner={st.players === 4} />
      </div>

      {/* الوسط: الجنب (للأربعة)، الكومة والنار، والبيرات */}
      <div className="relative z-10 flex min-h-0 flex-1 gap-1 px-1.5 pt-1">
        {st.players === 4 && (
          <div className="flex w-[62px] shrink-0 flex-col items-center justify-start pt-6">
            <Opponent note={noteOf(seatAt(1))} {...voiceOf(seatAt(1))} st={st} i={seatAt(1)} member={memberOf(seatAt(1))} turnLeft={turnFrac(seatAt(1))} partner={false} vertical />
          </div>
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-center justify-center gap-5 py-1">
            <button type="button" onClick={tapStock} className="relative" aria-label="الكومة">
              <HandCard faceDown w={54} />
              <HandCard faceDown w={54} className="absolute -right-0.5 -top-0.5" />
              <span className="absolute -bottom-2 left-1/2 -translate-x-1/2 rounded-full bg-black/70 px-2 text-[11px] font-bold">{ar(st.stock.length)}</span>
              {myTurn && !drew && <span className="hand-pulse absolute -inset-1 rounded-lg ring-2 ring-[#F3D98B]" />}
            </button>
            <button type="button" onClick={tapFire} className="relative" aria-label="النار">
              {st.fire.length > 1 && <HandCard card={st.fire[st.fire.length - 2]} w={54} dim className="absolute left-1.5 top-1 rotate-6" />}
              {fireTop !== undefined ? (
                <HandCard key={`${fireTop}-${st.fire.length}`} card={fireTop} w={54} className="hand-pop relative" />
              ) : (
                <div className="flex h-[81px] w-[54px] items-center justify-center rounded-md border border-dashed border-white/30 text-[11px] text-white/50">النار</div>
              )}
              <span className="absolute -bottom-2 left-1/2 -translate-x-1/2 rounded-full bg-[#7A1E12]/90 px-2 text-[10px] font-bold">🔥 النار</span>
              {myTurn && drew && sel.length === 1 && <span className="hand-pulse absolute -inset-1 rounded-lg ring-2 ring-[#FF8A4C]" />}
            </button>
          </div>
          <div className="mt-2 min-h-0 flex-1 overflow-y-auto overscroll-contain rounded-2xl bg-black/15 p-1">
            {melds.length === 0 ? (
              <div className="flex h-full items-center justify-center text-center text-[11px] text-white/40">محد نزّل للحين</div>
            ) : (
              <div className="flex flex-wrap content-start justify-center gap-x-1 gap-y-1">
                {melds.map((m) => (
                  <MeldView
                    key={m.id}
                    m={m}
                    mine={myMelds(m)}
                    ownerName={m.owner === me ? 'أنت' : st.seats[m.owner].name}
                    armed={myTurn && drew && sel.length > 0 && opened}
                    onTap={myTurn && drew && sel.length > 0 ? () => tapMeld(m) : undefined}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
        {st.players === 4 && (
          <div className="flex w-[62px] shrink-0 flex-col items-center justify-start pt-6">
            <Opponent note={noteOf(seatAt(3))} {...voiceOf(seatAt(3))} st={st} i={seatAt(3)} member={memberOf(seatAt(3))} turnLeft={turnFrac(seatAt(3))} partner={false} vertical />
          </div>
        )}
      </div>

      {/* تحت: أنا */}
      <div className="relative z-10 px-0.5 pb-1">
        {staged.length > 0 && (
          <div className="mb-1 flex items-end gap-1.5 overflow-x-auto rounded-xl bg-black/30 p-1.5" dir="ltr">
            {staged.map((g, i) => (
              <button key={i} type="button" onClick={() => unstage(i)} className="relative shrink-0" aria-label="رجّع البير ليدك" style={{ width: 34 + (g.length - 1) * 15, height: 51 }}>
                {g.map((c, k) => (
                  <HandCard key={c} card={c} w={34} className="absolute top-0" style={{ left: k * 15 }} />
                ))}
                <X className="absolute -right-1 -top-1 h-4 w-4 rounded-full bg-black/80 p-0.5" />
              </button>
            ))}
            <span className={`ml-auto shrink-0 self-center rounded-full px-2 py-0.5 text-[12px] font-black ${opened || stagedPts >= OPEN_MIN ? 'bg-[#46A758]/30 text-[#B8F0C3]' : 'bg-black/50 text-[#F3D98B]'}`} dir="rtl">
              {opened ? ar(stagedPts) : `${ar(stagedPts)} من ${ar(OPEN_MIN)}`}
            </span>
          </div>
        )}

        <div className="mb-1 flex items-center gap-1.5">
          <SeatFace seat={st.seats[me]} member={memberOf(me)} size={30} turnLeft={turnFrac(me)} {...voiceOf(me)} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[12px] font-bold text-[#F3D98B]">
              {hint}
              {myTurn && !autoMe && !remoteAuto && leftSec <= 10 && <span className="mr-1 text-[#FF8A80]">({ar(leftSec)})</span>}
            </div>
            <div className="text-[10px] text-white/60">
              {opened ? 'نازل' : 'مو نازل'} · ورقك {ar(myHand.length)} · مجموعه {ar(myHand.reduce((s, c) => s + cardPoints(c), 0))}
            </div>
          </div>
          {remote?.voice.on && (
            <>
              <button
                type="button"
                onClick={remote.voice.toggleMute}
                className={`rounded-full p-2 ${remote.voice.muted ? 'bg-[#7A1E12]/90' : 'bg-[#2E6B47]'}`}
                aria-label={remote.voice.muted ? 'افتح المايك' : 'سكّر المايك'}
              >
                {remote.voice.muted ? <MicrophoneSlash weight="bold" className="h-4 w-4" /> : <Microphone weight="bold" className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={remote.voice.toggleDeaf}
                className={`rounded-full p-2 ${remote.voice.deaf ? 'bg-[#7A1E12]/90' : 'bg-black/45'}`}
                aria-label={remote.voice.deaf ? 'شغّل صوت الربع' : 'سكّر صوت الربع'}
              >
                {remote.voice.deaf ? <SpeakerSimpleSlash weight="bold" className="h-4 w-4" /> : <SpeakerSimpleHigh weight="bold" className="h-4 w-4" />}
              </button>
            </>
          )}
          <button type="button" onClick={resort} className="flex items-center gap-1 rounded-full bg-black/45 px-2.5 py-1.5 text-[11px] font-bold" aria-label="رتّب">
            <SortAscending className="h-4 w-4" />
            {sortBy === 'suit' ? 'بالشكل' : 'بالرقم'}
          </button>
        </div>

        {myTurn && !autoMe && !remoteAuto && drew && (sel.length > 0 || staged.length > 0 || canUntake) && (
          <div className="mb-1 flex flex-wrap justify-center gap-1.5">
            {sel.length >= 3 && (
              <button type="button" onClick={makeMeld} className="rounded-full bg-[#2E6B47] px-3.5 py-1.5 text-[13px] font-extrabold shadow">
                جهّز بير ({ar(sel.length)})
              </button>
            )}
            {staged.length > 0 && (
              <button type="button" onClick={layAll} className="rounded-full bg-[#D4AF37] px-4 py-1.5 text-[13px] font-black text-[#1A1206] shadow">
                نزّل
              </button>
            )}
            {sel.length === 1 && !staged.length && (
              <button type="button" onClick={() => discard()} className="rounded-full bg-[#9C2B1C] px-3.5 py-1.5 text-[13px] font-extrabold shadow">
                ارمِ {cardLabel(sel[0])} 🔥
              </button>
            )}
            {twoJokers && !staged.length && (
              <button type="button" onClick={discard2} className="rounded-full bg-[#8E4EC6] px-3.5 py-1.5 text-[13px] font-extrabold shadow">
                ارمِ الجوكرين (أمكري)
              </button>
            )}
            {canUntake && (
              <button type="button" onClick={() => act(me, { t: 'untake' })} className="rounded-full bg-black/55 px-3 py-1.5 text-[12px] font-bold">
                رجّع ورقة النار
              </button>
            )}
            {sel.length > 0 && (
              <button type="button" onClick={() => setSelected(new Set())} className="rounded-full bg-black/40 px-3 py-1.5 text-[12px]">
                إلغاء
              </button>
            )}
          </div>
        )}

        <MyHand
          cards={handRow}
          selected={selected}
          fresh={fresh}
          onToggle={toggle}
          onReorder={(next) => setOrder([...next, ...order.filter((c) => stagedSet.has(c))])}
        />
      </div>

      </div>

      {remote?.voice.note && (
        <div className="hand-toast pointer-events-none absolute inset-x-0 bottom-[30%] z-30 flex justify-center px-6">
          <div className="rounded-2xl bg-black/80 px-4 py-2 text-center text-[12.5px] font-bold">{remote.voice.note}</div>
        </div>
      )}

      {/* عبارة سريعة من واحد بالطاولة */}
      {sayBubble && (
        <div key={sayBubble.at} className="hand-toast pointer-events-none absolute inset-x-0 top-[30%] z-30 flex justify-center px-6">
          <div className="flex items-center gap-2 rounded-2xl border border-[#F3D98B]/50 bg-[#1A120A]/95 px-3 py-2 shadow-xl">
            <span className="text-[12px] font-bold text-[#F3D98B]">{sayBubble.name}:</span>
            <span className="text-[14px] font-extrabold">{QUICK_PHRASES[sayBubble.k]}</span>
          </div>
        </div>
      )}

      {/* رسالة */}
      {toast && (
        <div key={toast.id} className="hand-toast pointer-events-none absolute inset-x-0 top-[42%] z-30 flex justify-center px-6">
          <div className={`rounded-2xl px-4 py-2 text-center text-[13px] font-bold shadow-xl ${toast.bad ? 'bg-[#7A1E12]/95' : 'bg-black/80'}`}>{toast.text}</div>
        </div>
      )}

      {/* فلان هنّد! */}
      {banner && (
        <div className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center">
          <div
            key={banner.id}
            className="hand-banner rounded-3xl border-2 border-[#F3D98B] bg-gradient-to-b from-[#3A2208] to-[#1A0F04] px-8 py-5 text-center shadow-2xl"
            style={{ ['--d' as string]: banner.kind === 'khalsa' ? '1.8s' : '3.2s' }}
          >
            <div className="text-[13px] font-bold text-[#E8DAC6]">{FINISH_NAMES[banner.kind as keyof typeof FINISH_NAMES]}</div>
            <div className={`font-black text-[#F3D98B] ${banner.kind === 'khalsa' ? 'text-2xl' : 'text-4xl'}`}>{banner.text}</div>
          </div>
        </div>
      )}

      {/* نهاية الدور */}
      {(st.phase === 'roundEnd' || st.phase === 'over') && lastH && !banner && (
        <RoundSheet
          st={st}
          me={me}
          uid={uid}
          recKey={remote ? `online:${remote.view.id}` : `solo:${st.seed}`}
          waiting={
            remote && st.phase === 'roundEnd'
              ? {
                  mine: remote.view.ready.includes(uid),
                  left: Math.max(0, Math.ceil((remote.view.nextIn - (now - remote.at)) / 1000)),
                  names: remote.view.seats.filter((x) => x.uid && (x.status === 'host' || x.status === 'in') && !remote.view.ready.includes(x.uid)).map((x) => (x.uid === uid ? 'أنت' : x.name)),
                }
              : null
          }
          onNext={() => act(me, { t: 'next' })}
          onExit={() => (remote ? remote.back() : onExit(null))}
        />
      )}

      {sheet === 'scores' && <ScoresSheet st={st} me={me} onClose={() => setSheet(null)} />}
      {sheet === 'take' && fireTop !== undefined && (
        <Modal onClose={() => setSheet(null)}>
          <div className="flex items-center gap-3">
            <HandCard card={fireTop} w={64} />
            <div className="min-w-0 flex-1">
              <div className="text-base font-extrabold">تسحب {cardLabel(fireTop)} من النار؟</div>
              <p className="mt-1 text-xs leading-relaxed text-[#E8DAC6]">
                {opened
                  ? 'لازم تنزّل أو تحشّي فيها هالدور، ولا ترجّعها وتسحب من الكومة.'
                  : `لازم تنزل فيها هالدور (${ar(OPEN_MIN)} وأكثر، والورقة تنحسب معك)، ولا ترجّعها وتسحب من الكومة.`}
              </p>
            </div>
          </div>
          <div className="mt-4 flex gap-2">
            <button
              type="button"
              onClick={() => {
                setSheet(null);
                act(me, { t: 'take' });
              }}
              className="flex-1 rounded-full bg-[#D4AF37] py-2 font-black text-[#1A1206]"
            >
              اسحبها
            </button>
            <button type="button" onClick={() => setSheet(null)} className="flex-1 rounded-full bg-white/10 py-2 font-bold">
              لا
            </button>
          </div>
        </Modal>
      )}
      {sheet === 'lay' && staged.length > 0 && (
        <Modal onClose={() => setSheet(null)}>
          <div className="text-center text-base font-extrabold">
            {opened ? `تنزّل هالورق بـ${ar(stagedPts)}؟` : `تنزل بـ${ar(stagedPts)}؟`}
          </div>
          {!opened && (
            <p className="mt-1 text-center text-xs text-[#E8DAC6]">
              {handRow.length === 1 ? 'وبعدها ترمي آخر ورقة: هند!' : 'هذا نزولك الأول، وبعده تقدر تحشّي على الطاولة.'}
            </p>
          )}
          <div className="mt-3 flex flex-wrap justify-center gap-2" dir="ltr">
            {staged.map((g, i) => (
              <div key={i} className="relative" style={{ width: 36 + (g.length - 1) * 16, height: 54 }}>
                {g.map((c, k) => (
                  <HandCard key={c} card={c} w={36} className="absolute top-0" style={{ left: k * 16 }} />
                ))}
              </div>
            ))}
          </div>
          <div className="mt-4 flex gap-2">
            <button type="button" onClick={confirmLay} className="flex-1 rounded-full bg-[#D4AF37] py-2 font-black text-[#1A1206]">
              موافق، نزّل
            </button>
            <button type="button" onClick={() => setSheet(null)} className="flex-1 rounded-full bg-white/10 py-2 font-bold">
              رجوع
            </button>
          </div>
        </Modal>
      )}
      {sheet === 'leave' && !remote && (
        <Modal onClose={() => setSheet(null)}>
          <div className="text-center text-base font-extrabold">تطلع من الطاولة؟</div>
          <p className="mt-1 text-center text-xs text-[#E8DAC6]">اللعبة تنحفظ بجوالك، وتكمّلها بعدين من نفس المكان.</p>
          <div className="mt-4 flex gap-2">
            <button type="button" onClick={() => onExit(st)} className="flex-1 rounded-full bg-[#D4AF37] py-2 font-black text-[#1A1206]">
              اطلع
            </button>
            <button type="button" onClick={() => setSheet(null)} className="flex-1 rounded-full bg-white/10 py-2 font-bold">
              كمّل
            </button>
          </div>
        </Modal>
      )}
      {sheet === 'leave' && remote && (
        <Modal onClose={() => setSheet(null)}>
          <div className="text-center text-base font-extrabold">وين رايح؟</div>
          <p className="mt-1 text-center text-xs leading-relaxed text-[#E8DAC6]">
            لو رجعت للقائمة تظل بكرسيك، ولو خلص وقتك الكمبيوتر يلعب عنك. ولو انسحبت الكمبيوتر ياخذ مكانك لآخر اللعبة وتنحسب عليك خسارة.
          </p>
          <div className="mt-4 flex flex-col gap-2">
            <button type="button" onClick={() => setSheet(null)} className="rounded-full bg-[#D4AF37] py-2 font-black text-[#1A1206]">
              كمّل اللعب
            </button>
            <button type="button" onClick={() => remote.back()} className="rounded-full bg-white/10 py-2 font-bold">
              ارجع للقائمة (تظل بالطاولة)
            </button>
            <button
              type="button"
              onClick={() => {
                if (st.phase !== 'over') recordOnce(`online:${remote.view.id}`, uid, false);
                remote.leave();
              }}
              className="rounded-full bg-[#7A1E12] py-2 font-bold"
            >
              انسحب
            </button>
          </div>
        </Modal>
      )}
      {sheet === 'say' && remote && (
        <Modal onClose={() => setSheet(null)}>
          <div className="mb-2 text-center text-base font-extrabold">قل للربع</div>
          <div className="grid grid-cols-2 gap-1.5">
            {QUICK_PHRASES.map((p, k) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  remote.say(k);
                  setSheet(null);
                }}
                className="rounded-2xl bg-white/10 px-2 py-2.5 text-[13px] font-bold hover:bg-white/20"
              >
                {p}
              </button>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* الأوراق (نتيجة الدور، النقاط)                                         */
/* ------------------------------------------------------------------ */

const Modal: React.FC<{ onClose?: () => void; children: React.ReactNode }> = ({ onClose, children }) => (
  <div className="absolute inset-0 z-50 flex items-end justify-center bg-black/60 p-3 sm:items-center" onClick={onClose}>
    <div
      className="hand-pop max-h-[86vh] w-full max-w-md overflow-y-auto rounded-3xl border border-[#D4AF37]/40 bg-[#1A120A] p-4 text-[#F7EBD3] shadow-2xl"
      style={{ marginBottom: 'env(safe-area-inset-bottom)' }}
      onClick={(e) => e.stopPropagation()}
    >
      {children}
    </div>
  </div>
);

const RoundSheet: React.FC<{
  st: GameState;
  me: number;
  uid: string;
  recKey: string;
  /** أونلاين: ننتظر الباقين يضغطون «جاهز» */
  waiting: { mine: boolean; left: number; names: string[] } | null;
  onNext: () => void;
  onExit: () => void;
}> = ({ st, me, uid, recKey, waiting, onNext, onExit }) => {
  const h = st.history[st.history.length - 1];
  const over = st.phase === 'over';
  const win = winners(st);
  const iWon = win.includes(me) || (st.players === 4 && win.includes(partnerOf(st, me)));
  useEffect(() => {
    if (!over) return;
    recordOnce(recKey, uid, iWon);
    if (iWon) handSfx.win();
    else handSfx.lose();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [over]);
  const name = (i: number) => (i === me ? 'أنت' : st.seats[i].name);
  return (
    <Modal>
      {over ? (
        <div className="mb-2 text-center">
          <div className="text-4xl">{iWon ? '🏆' : '🃏'}</div>
          <div className="text-xl font-black text-[#F3D98B]">{iWon ? (st.players === 4 ? 'فزتوا!' : 'فزت!') : 'خسرت هالمرة'}</div>
          <div className="text-xs text-[#E8DAC6]">خلصت الأدوار السبعة، والأقل نقاط فاز</div>
        </div>
      ) : (
        <div className="mb-2 flex items-center justify-between">
          <div>
            <div className="text-xs text-[#E8DAC6]">
              الدور {ar(h.round)} من {ar(ROUNDS)}
            </div>
            <div className="text-lg font-black text-[#F3D98B]">
              {name(h.finisher)} · {FINISH_NAMES[h.kind]}
            </div>
          </div>
          <RoundRing round={st.round} done={st.history.length} size={48} />
        </div>
      )}
      <div className="space-y-1.5">
        {st.seats.map((s, i) => (
          <div key={i} className={`rounded-2xl p-2 ${i === h.finisher ? 'bg-[#46A758]/15' : 'bg-white/5'}`}>
            <div className="flex items-center justify-between text-[13px]">
              <span className="font-bold">
                {name(i)}
                {st.players === 4 && <span className="mr-1 text-[10px] text-white/50">{teamOf(st, i) === teamOf(st, me) ? '(فريقك)' : '(الخصم)'}</span>}
              </span>
              <span className="text-[11px] text-white/60">
                {i === h.finisher ? FINISH_NAMES[h.kind] : h.detail[i].opened ? `نازل · ورقه ${ar(h.detail[i].cards)}` : 'مو نازل'}
              </span>
              <span className={`min-w-[52px] text-left font-black ${h.delta[i] < 0 ? 'text-[#9BE3A9]' : 'text-[#FF9C8F]'}`} dir="ltr">
                {h.delta[i] > 0 ? '+' : ''}
                {ar(h.delta[i])}
              </span>
            </div>
            {s.hand.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-0.5" dir="ltr">
                {s.hand.map((c) => (
                  <HandCard key={c} card={c} w={22} />
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
      <ScoreTable st={st} me={me} />
      <div className="mt-3 flex gap-2">
        {over ? (
          <button type="button" onClick={onExit} className="flex-1 rounded-full bg-[#D4AF37] py-2.5 font-black text-[#1A1206]">
            تمام
          </button>
        ) : (
          waiting?.mine ? (
            <div className="flex-1 rounded-full bg-white/10 py-2.5 text-center text-[13px] font-bold">
              ننتظر {waiting.names.join('، ') || 'الباقين'}… يبدأ بعد {ar(waiting.left)}
            </div>
          ) : (
            <button type="button" onClick={onNext} className="flex-1 rounded-full bg-[#D4AF37] py-2.5 font-black text-[#1A1206]">
              {waiting ? `جاهز للدور ${ar(st.round + 1)} (${ar(waiting.left)})` : `الدور الجاي (${ar(st.round + 1)})`}
            </button>
          )
        )}
      </div>
    </Modal>
  );
};

/** جدول النقاط دور بدور (بالفرق: عمود لكل فريق). */
const ScoreTable: React.FC<{ st: GameState; me: number }> = ({ st, me }) => {
  const cols = st.players === 4 ? [me, (me + 1) % 4] : [me, (me + 1) % 2];
  const head = st.players === 4 ? ['فريقك', 'الخصم'] : ['أنت', st.seats[cols[1]].name];
  return (
    <table className="mt-3 w-full text-center text-[12px]">
      <thead>
        <tr className="text-white/60">
          <th className="py-1 font-bold">الدور</th>
          {head.map((h) => (
            <th key={h} className="truncate py-1 font-bold">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {Array.from({ length: ROUNDS }, (_, r) => {
          const h = st.history[r];
          return (
            <tr key={r} className="border-t border-white/5">
              <td className="py-1">
                <span className="ml-1 inline-block h-2 w-2 rounded-full" style={{ background: ROUND_COLORS[r] }} />
                {ar(r + 1)}
              </td>
              {cols.map((c) => (
                <td key={c} className={`py-1 font-bold ${h ? (h.delta[c] < 0 ? 'text-[#9BE3A9]' : 'text-[#FF9C8F]') : 'text-white/25'}`} dir="ltr">
                  {h ? `${h.delta[c] > 0 ? '+' : ''}${ar(h.delta[c])}${h.finisher === c || (st.players === 4 && h.finisher === partnerOf(st, c)) ? ` ${FINISH_NAMES[h.kind]}` : ''}` : '—'}
                </td>
              ))}
            </tr>
          );
        })}
        <tr className="border-t border-[#D4AF37]/40 text-[14px] font-black text-[#F3D98B]">
          <td className="py-1">المجموع</td>
          {cols.map((c) => (
            <td key={c} dir="ltr">
              {ar(st.scores[c])}
            </td>
          ))}
        </tr>
      </tbody>
    </table>
  );
};

const ScoresSheet: React.FC<{ st: GameState; me: number; onClose: () => void }> = ({ st, me, onClose }) => (
  <Modal onClose={onClose}>
    <div className="flex items-center justify-between">
      <div className="text-lg font-black text-[#F3D98B]">النقاط</div>
      <RoundRing round={st.round} done={st.history.length} size={44} />
    </div>
    <p className="text-[11px] text-white/60">الأقل نقاط يفوز بعد سبعة أدوار. الهند −٦٠، الخالصة −٣٠، الأجكري −١٢٠، الأمكري −٢٤٠.</p>
    <ScoreTable st={st} me={me} />
    <button type="button" onClick={onClose} className="mt-3 w-full rounded-full bg-white/10 py-2 font-bold">
      تمام
    </button>
  </Modal>
);

/* ------------------------------------------------------------------ */
/* البداية                                                              */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* أونلاين: تجهيز الطاولة وغرفة الانتظار                                  */
/* ------------------------------------------------------------------ */

const STATUS_TEXT: Record<string, string> = {
  host: 'المضيف',
  invited: 'ننتظر رده…',
  in: 'جاهز ✓',
  declined: 'رفض، يقعد مكانه كمبيوتر',
  bot: 'كمبيوتر',
  left: 'انسحب',
};

/** المضيف يختار اثنين أو أربعة، ومين بكل كرسي (عضو أو كمبيوتر). */
const TableSetup: React.FC<{ me: Member | undefined; uid: string; members: Member[]; onClose: () => void }> = ({ me, uid, members, onClose }) => {
  const [players, setPlayers] = useState<2 | 4>(2);
  const [pick, setPick] = useState<string[]>(['', '', '']);
  const pool = members.filter((m) => m.uid !== uid && m.approvalStatus === 'approved');
  // الكراسي: ٢ = قدامك. ٤ = ١ ضدك (يمينك)، ٢ معك (قدامك)، ٣ ضدك (يسارك)
  const slots = players === 2 ? [{ k: 0, label: 'ضدك' }] : [{ k: 1, label: 'معك (شريكك)' }, { k: 0, label: 'ضدك (يمينك)' }, { k: 2, label: 'ضدك (يسارك)' }];
  const send = () => {
    const toPick = (u: string) => {
      const m = pool.find((x) => x.uid === u);
      return m ? { uid: m.uid, name: m.displayName, avatarKey: m.avatarKey || '' } : null;
    };
    const others = players === 2 ? [toPick(pick[0])] : [toPick(pick[0]), toPick(pick[1]), toPick(pick[2])];
    if (openTable({ uid, name: me?.displayName || 'المضيف', avatarKey: me?.avatarKey || '' }, players, others)) onClose();
  };
  const someone = slots.some((s) => pick[s.k]);
  return (
    <div className="space-y-3 rounded-3xl border border-[#D4AF37]/40 bg-[#140A06] p-4">
      <div className="flex items-center justify-between">
        <div className="text-base font-black text-[#F3D98B]">طاولة جديدة</div>
        <button type="button" onClick={onClose} aria-label="سكّر" className="rounded-full bg-white/5 p-1.5">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {([2, 4] as const).map((n) => (
          <button
            key={n}
            type="button"
            onClick={() => {
              setPlayers(n);
              setPick(['', '', '']);
            }}
            className={`rounded-2xl py-2 text-sm font-black ${players === n ? 'bg-[#D4AF37] text-[#1A1206]' : 'bg-white/5 text-[#E8DAC6]'}`}
          >
            {n === 2 ? 'اثنين' : 'أربعة (فرق)'}
          </button>
        ))}
      </div>
      {slots.map(({ k, label }) => (
        <label key={k} className="block">
          <span className="mb-1 block text-xs font-bold text-[#B9A590]">{label}</span>
          <select
            value={pick[k]}
            onChange={(e) => setPick((p) => p.map((x, j) => (j === k ? e.target.value : x)))}
            className="w-full rounded-xl border border-[#D4AF37]/30 bg-[#0B0705] px-3 py-2.5 text-sm text-[#F7EBD3]"
          >
            <option value="">🤖 كمبيوتر</option>
            {pool
              .filter((m) => m.uid === pick[k] || !pick.includes(m.uid))
              .map((m) => (
                <option key={m.uid} value={m.uid}>
                  {m.displayName}
                  {m.presence === 'online' ? ' · متصل' : ''}
                </option>
              ))}
          </select>
        </label>
      ))}
      <button type="button" disabled={!someone} onClick={send} className="w-full rounded-full bg-[#D4AF37] py-2.5 font-black text-[#1A1206] disabled:opacity-40">
        ارسل الدعوات
      </button>
      {!someone && <p className="text-center text-[11px] text-[#8E7963]">اختر واحد من الربع على الأقل (ضد الكمبيوتر بس من فوق)</p>}
    </div>
  );
};

/** غرفة الانتظار: مين قبل ومين ننتظره. المضيف يبدأ متى ما بغى، واللي ما رد يقعد مكانه كمبيوتر. */
const WaitingRoom: React.FC<{ v: TableView; uid: string; members: Member[] }> = ({ v, uid, members }) => {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const host = v.host === uid;
  const mine = v.seats.find((s) => s.uid === uid);
  const leftSec = Math.max(0, Math.ceil((v.createdAt + 60_000 - now) / 1000));
  const team = (i: number) => (v.players === 4 ? (i % 2 === 0 ? 'فريق ١' : 'فريق ٢') : '');
  return (
    <div className="space-y-3 rounded-3xl border border-[#46A758]/50 bg-[#0E1A12] p-4">
      <div className="flex items-center justify-between">
        <div className="text-base font-black text-[#B8F0C3]">طاولة {v.seats[0].name}</div>
        <span className="text-xs text-[#E8DAC6]">{v.players === 4 ? 'أربعة' : 'اثنين'}</span>
      </div>
      <div className="space-y-1.5">
        {v.seats.map((s, i) => {
          const m = s.uid ? members.find((x) => x.uid === s.uid) : undefined;
          return (
            <div key={i} className="flex items-center gap-2 rounded-2xl bg-white/5 p-2">
              {s.uid ? (
                <FaceCircle uid={s.uid} avatarKey={m?.avatarKey || s.avatarKey} name={s.name} size={34} />
              ) : (
                <div className="flex h-[34px] w-[34px] items-center justify-center rounded-full bg-[#10202E] text-[#BFE0FA]">
                  <Robot weight="duotone" className="h-5 w-5" />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-bold">{s.uid === uid ? 'أنت' : s.name}</div>
                <div className={`text-[11px] ${s.status === 'in' || s.status === 'host' ? 'text-[#9BE3A9]' : 'text-[#B9A590]'}`}>{STATUS_TEXT[s.status]}</div>
              </div>
              {team(i) && <span className="text-[10px] text-white/50">{team(i)}</span>}
            </div>
          );
        })}
      </div>
      {host ? (
        <>
          <button type="button" onClick={() => startTable(v.id)} className="w-full rounded-full bg-[#D4AF37] py-2.5 font-black text-[#1A1206]">
            ابدأ اللعب
          </button>
          <p className="text-center text-[11px] text-[#B9A590]">
            {v.seats.some((s) => s.status === 'invited') ? `الدعوة تنتهي بعد ${ar(leftSec)} ثانية. اللي ما رد يقعد مكانه كمبيوتر.` : 'كلهم ردوا، ابدأ متى ما بغيت.'}
          </p>
          <button type="button" onClick={() => leaveTable(v.id)} className="w-full rounded-full bg-white/10 py-2 text-sm font-bold">
            سكّر الطاولة
          </button>
        </>
      ) : mine?.status === 'invited' ? (
        <div className="flex gap-2">
          <button type="button" onClick={() => answer(v.id, true)} className="flex-1 rounded-full bg-[#D4AF37] py-2.5 font-black text-[#1A1206]">
            قبول
          </button>
          <button type="button" onClick={() => answer(v.id, false)} className="flex-1 rounded-full bg-white/10 py-2.5 font-bold">
            رفض
          </button>
        </div>
      ) : (
        <>
          <p className="text-center text-sm font-bold text-[#E8DAC6]">ننتظر {v.seats[0].name} يبدأ…</p>
          <button type="button" onClick={() => leaveTable(v.id)} className="w-full rounded-full bg-white/10 py-2 text-sm font-bold">
            اطلع من الطاولة
          </button>
        </>
      )}
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* البداية                                                              */
/* ------------------------------------------------------------------ */

export const HandGame: React.FC<{ uid: string; members: Member[]; onBack: () => void; isAdmin?: boolean; openTableId?: string | null }> = ({
  uid,
  members,
  onBack,
  isAdmin = false,
  openTableId = null,
}) => {
  const [game, setGame] = useState<GameState | null>(null);
  const [saved, setSaved] = useState<GameState | null>(() => loadSaved());
  const [setup, setSetup] = useState(false);
  /** الطاولة اللي طلعت منها للقائمة (تنحفظ عشان الطاولة الخالصة ما ترجع تفتح لحالها) */
  const [away, setAwayState] = useState<string | null>(() => {
    try {
      return sessionStorage.getItem('alemara:hand:away');
    } catch {
      return null;
    }
  });
  const setAway = (id: string | null) => {
    setAwayState(id);
    try {
      if (id) sessionStorage.setItem('alemara:hand:away', id);
      else sessionStorage.removeItem('alemara:hand:away');
    } catch {
      /* ignore */
    }
  };
  const meMember = members.find((m) => m.uid === uid);
  const myName = meMember?.displayName || 'أنت';
  const snap = useHandOnline();
  const v = snap.view;
  const pushed = useRef<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    handOnlineStart();
    refreshOnline();
  }, [openTableId]);
  useEffect(() => {
    if (!snap.err || Date.now() - snap.err.at > 4000) return;
    setErr(snap.err.msg);
    handSfx.error();
    const t = window.setTimeout(() => setErr(null), 3500);
    return () => window.clearTimeout(t);
  }, [snap.err]);
  // المضيف: أول ما تنفتح الطاولة يروح إشعار الدعوة للمعزومين
  useEffect(() => {
    if (v && v.host === uid && v.phase === 'lobby' && pushed.current !== v.id && Date.now() - v.createdAt < 20_000) {
      pushed.current = v.id;
      pushInvites(v, myName);
    }
  }, [v, uid, myName]);

  const seated = !!v && v.me >= 0 && (v.seats[v.me].status === 'host' || v.seats[v.me].status === 'in');
  const atTable = !!v && seated && (v.phase === 'play' || v.phase === 'done') && !!v.game && away !== v.id;
  // صوت الطاولة: شغال وأنت قاعد على طاولة شغالة
  const voice = useTableVoice(v?.id ?? null, uid, atTable && v?.phase === 'play');

  if (atTable && v && v.game) {
    return (
      <HandTable
        key={v.id}
        initial={viewToState(v.game)}
        me={v.me}
        uid={uid}
        members={members}
        onExit={() => setAway(v.id)}
        remote={{
          view: v,
          at: snap.at,
          send: (a) => sendAct(v.id, a),
          back: () => setAway(v.id),
          leave: () => {
            leaveTable(v.id);
            setAway(v.id);
          },
          say: (k) => sayOnline(v.id, k),
          lastSay: snap.say,
          voice,
        }}
      />
    );
  }

  const start = (players: 2 | 4) => {
    unlockAudio();
    const seats =
      players === 2
        ? [
            { name: myName, uid, bot: false },
            { name: 'الكمبيوتر', uid: null, bot: true },
          ]
        : [
            { name: myName, uid, bot: false },
            { name: 'كمبيوتر ١', uid: null, bot: true },
            { name: 'كمبيوتر (معك)', uid: null, bot: true },
            { name: 'كمبيوتر ٢', uid: null, bot: true },
          ];
    const seed = (Date.now() ^ Math.floor(Math.random() * 1e9)) >>> 0;
    setGame(newGame({ players, seats, seed, starter: 0 }));
  };

  if (game) {
    return (
      <HandTable
        key={game.seed}
        initial={game}
        me={0}
        uid={uid}
        members={members}
        onExit={(st) => {
          setSaved(st ?? loadSaved());
          setGame(null);
        }}
      />
    );
  }

  const liveMine = v && v.phase !== 'done' && v.me >= 0 && v.seats[v.me].status !== 'declined' && v.seats[v.me].status !== 'left';

  return (
    <div className="space-y-3" dir="rtl">
      <div className="flex items-center gap-2">
        <button type="button" onClick={onBack} className="rounded-full bg-white/5 p-2" aria-label="رجوع">
          <ArrowRight className="h-5 w-5 text-[#F3D98B]" />
        </button>
        <h1 className="font-display text-xl font-extrabold text-[#F3D98B]">هاند ٧٥</h1>
      </div>
      <img src="/hand/card.webp" alt="" className="block aspect-[16/9] w-full rounded-3xl object-cover" />
      <p className="text-xs leading-relaxed text-[#E8DAC6]">
        ١٤ ورقة، واللي يبدأ ١٥. النزول الأول ٧٥، والجوكر ياخذ قيمة مكانه. سبعة أدوار، والأقل نقاط يفوز.
      </p>

      {err && <div className="rounded-2xl bg-[#7A1E12]/90 px-4 py-2 text-center text-sm font-bold">{err}</div>}

      {/* طاولة الربع */}
      {liveMine && v && v.phase === 'lobby' && <WaitingRoom v={v} uid={uid} members={members} />}
      {liveMine && v && v.phase === 'play' && seated && (
        <button
          type="button"
          onClick={() => {
            unlockAudio();
            setAway(null);
          }}
          className="w-full rounded-3xl border border-[#46A758]/60 bg-[#46A758]/15 p-4 text-right"
        >
          <div className="text-sm font-black text-[#B8F0C3]">{v.seats[0].uid === uid ? 'ارجع لطاولتك' : `ارجع لطاولة ${v.seats[0].name}`}</div>
          <div className="text-xs text-[#E8DAC6]">
            اللعب شغال · الدور {ar(v.game?.round || 1)} من {ar(ROUNDS)}
          </div>
        </button>
      )}
      {!liveMine && isAdmin && !setup && (
        <button
          type="button"
          disabled={!!snap.busy}
          onClick={() => setSetup(true)}
          className="w-full rounded-3xl border border-[#D4AF37]/60 bg-[#D4AF37]/10 p-4 text-right disabled:opacity-50"
        >
          <div className="text-base font-black text-[#F3D98B]">طاولة هاند مع الربع</div>
          <div className="text-xs text-[#E8DAC6]">{snap.busy ? 'فيه طاولة شغالة الحين، انتظرها تخلص' : 'اعزم الشباب، والكرسي الفاضي يقعد فيه كمبيوتر'}</div>
        </button>
      )}
      {!liveMine && setup && <TableSetup me={meMember} uid={uid} members={members} onClose={() => setSetup(false)} />}

      {isAdmin && (
        <>
          {saved && saved.phase !== 'over' && (
            <button
              type="button"
              onClick={() => {
                unlockAudio();
                setGame(saved);
              }}
              className="w-full rounded-3xl border border-[#46A758]/40 bg-white/5 p-4 text-right"
            >
              <div className="text-sm font-black text-[#B8F0C3]">كمّل لعبتك ضد الكمبيوتر</div>
              <div className="text-xs text-[#E8DAC6]">
                {saved.players === 4 ? 'أربعة' : 'اثنين'} · الدور {ar(saved.round)} من {ar(ROUNDS)} · نقاطك {ar(saved.scores[0])}
              </div>
            </button>
          )}
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => start(2)} className="rounded-3xl border border-[#D4AF37]/40 bg-[#140A06] p-4 text-right hover:border-[#D4AF37]">
              <div className="text-base font-black text-[#F3D98B]">أنت والكمبيوتر</div>
              <div className="text-xs text-[#E8DAC6]">اثنين، واحد ضد واحد</div>
            </button>
            <button type="button" onClick={() => start(4)} className="rounded-3xl border border-[#D4AF37]/40 bg-[#140A06] p-4 text-right hover:border-[#D4AF37]">
              <div className="text-base font-black text-[#F3D98B]">أربعة ضد الكمبيوتر</div>
              <div className="text-xs text-[#E8DAC6]">أنت وكمبيوتر معك، ضد كمبيوترين</div>
            </button>
          </div>
        </>
      )}
      {!isAdmin && !liveMine && (
        <div className="rounded-3xl border border-dashed border-[#D4AF37]/25 p-4 text-center text-xs font-bold text-[#8E7963]">
          الطاولة خلصت أو انسكّرت. الهاند للحين تحت التجربة، وتنفتح للكل قريب.
        </div>
      )}
    </div>
  );
};
