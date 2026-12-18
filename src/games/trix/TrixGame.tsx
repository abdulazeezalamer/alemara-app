import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Microphone, MicrophoneSlash, Robot, SpeakerHigh, SpeakerSimpleHigh, SpeakerSimpleSlash, SpeakerSlash, X } from '@phosphor-icons/react';
import { FaceCircle } from '../../components/FaceCircle';
import type { Member } from '../../types/diwaniya';
import { recordGameResult } from '../gameStats';
import { buzz, settings, unlockAudio } from '../plot4/sfx';
import { handSfx } from '../hand/sfx';
import { PHRASE_VOICE, playVoice, preloadVoices } from '../hand/voiceLines';
import { TRACKS, playMusic, savedTrack, stopMusic, type TrackId } from '../hand/music';
import { useTableVoice, type TableVoice } from '../hand/tableVoice';
import { QUICK_PHRASES } from '../hand/online';
import { HandCard, cardLabel } from '../hand/HandCard';
import { LevelPicker, Modal, STATUS_TEXT, SeatFace, TEAM_RING, ar, savedLevel, useBoxWidth } from '../hand/HandGame';
import {
  CONTRACT_NAMES, CONTRACTS, DEALS, POINTS, SUIT_SYMBOLS, apply, botAct, doubleable, isQueen, legalPlays, newGame, ownerOf, partnerOf,
  remainingContracts, shownScores, sortHand, suitOf, winners, KING_HEARTS, type Action, type BotLevel, type Card, type Contract, type GameState,
} from './engine';
import {
  answer, answerSwap, endTable, leaveTable, moveSeat, openTable, pushInvites, refresh as refreshOnline, requestSwap, say as sayOnline, sendAct,
  shuffleSeats, startTable, trixOnlineStart, useTrixOnline, viewToState, type TableView,
} from './online';

/* ------------------------------------------------------------------ */
/* ثوابت                                                               */
/* ------------------------------------------------------------------ */

const SAVE_KEY = 'alemara:trix:solo:v1';
const HELP_KEY = 'alemara:trix:help:v1';
const CONTRACT_ICON: Record<Contract, string> = { king: '👑', queens: '👸', diamonds: '♦️', ltoosh: '✋', trix: '🃏' };
const CONTRACT_NOTE: Record<Contract, string> = {
  king: `لا تاكل ملك الكبة (−${ar(POINTS.king)})`,
  queens: `لا تاكل البنات (−${ar(POINTS.queen)} لكل وحدة)`,
  diamonds: `لا تاكل الديناري (−${ar(POINTS.diamond)} لكل ورقة)`,
  ltoosh: `لا تاكل أكلات (−${ar(POINTS.trick)} لكل أكلة)`,
  trix: 'خلّص ورقك أول (٢٠٠ / ١٥٠ / ١٠٠ / ٥٠)',
};
/** ترتيب الأعمدة بالتركس */
const TRIX_SUITS = [0, 1, 3, 2];

function loadSaved(): GameState | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const st = JSON.parse(raw) as GameState;
    return st && st.v === 1 && Array.isArray(st.hands) ? st : null;
  } catch {
    return null;
  }
}
function save(st: GameState | null) {
  try {
    if (!st || st.phase === 'over') localStorage.removeItem(SAVE_KEY);
    else localStorage.setItem(SAVE_KEY, JSON.stringify(st));
  } catch {
    /* ignore */
  }
}
function recordOnce(key: string, uid: string, win: boolean) {
  const flag = `alemara:trixdone:${key}`;
  try {
    if (localStorage.getItem(flag)) return;
    localStorage.setItem(flag, '1');
  } catch {
    /* ignore */
  }
  void recordGameResult(uid, 'trix', { win, points: win ? 10 : 1 });
}

/** مين لازم يتحرك الحين */
const actorOf = (st: GameState) => (st.phase === 'choose' ? ownerOf(st) : st.phase === 'double' ? st.doubleQueue[0] : st.turn);

/* ------------------------------------------------------------------ */
/* الطاولة                                                              */
/* ------------------------------------------------------------------ */

export interface RemoteCtl {
  view: TableView;
  at: number;
  send: (a: Action) => void;
  back: () => void;
  leave: () => void;
  say: (k: number, text?: string) => void;
  lastSay: { from: string; k: number; text?: string; at: number } | null;
  voice: TableVoice;
  again?: () => void;
}

type Sheet = null | 'scores' | 'leave' | 'say' | 'help' | 'music';

const TrixTable: React.FC<{
  initial: GameState;
  me: number;
  uid: string;
  members: Member[];
  onExit: (st: GameState | null) => void;
  onAgain?: () => void;
  remote?: RemoteCtl;
}> = ({ initial, me, uid, members, onExit, onAgain, remote }) => {
  const [local, setLocal] = useState<GameState>(initial);
  const st = useMemo(() => (remote && remote.view.game ? viewToState(remote.view.game) : local), [remote, local]);
  const [sheet, setSheet] = useState<Sheet>(() => {
    try {
      return localStorage.getItem(HELP_KEY) ? null : 'help';
    } catch {
      return null;
    }
  });
  const [sel, setSel] = useState<Card | null>(null);
  const [dbl, setDbl] = useState<Card[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [sound, setSound] = useState(settings.sound);
  const [track, setTrack] = useState<TrackId>(savedTrack);
  const [sayText, setSayText] = useState('');
  const [rootRef, W] = useBoxWidth<HTMLDivElement>();
  const [now, setNow] = useState(Date.now());

  const isBot = (i: number) => (remote ? !remote.view.seats[i].uid || remote.view.seats[i].status === 'bot' || remote.view.seats[i].status === 'left' : st.seats[i].bot);
  const memberOf = (i: number) => {
    const u = remote ? remote.view.seats[i].uid : st.seats[i].uid;
    return u ? members.find((m) => m.uid === u) : undefined;
  };
  const nameOf = (i: number) => (i === me ? 'أنت' : st.seats[i].name);
  const seatAt = (k: number) => (me + k) % 4;
  const actor = actorOf(st);
  const myAct = st.phase !== 'dealEnd' && st.phase !== 'over' && actor === me;
  const legal = useMemo(() => (st.phase === 'play' && st.turn === me ? legalPlays(st, me) : []), [st, me]);
  const hand = useMemo(() => sortHand(st.hands[me].filter((c) => c >= 0)), [st, me]);
  const shown = shownScores(st);

  // ساعة للوقت والفقاعات
  useEffect(() => {
    if (!remote) return;
    const t = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(t);
  }, []);
  useEffect(() => preloadVoices(), []);
  useEffect(() => {
    if (track !== 'off' && settings.sound) playMusic(track);
    return () => stopMusic();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------- ضد الكمبيوتر: الحفظ والكمبيوتر ---------- */
  useEffect(() => {
    if (!remote && !local.practice) save(local);
  }, [local, remote]);
  useEffect(() => {
    if (remote) return;
    if (local.phase === 'dealEnd' || local.phase === 'over') return;
    const a = actorOf(local);
    const pause = local.last?.t === 'trick' ? 1150 : 0;
    if (local.seats[a].bot) {
      const t = window.setTimeout(() => {
        const act = botAct(local, a, local.botLevel ?? 'mid');
        if (!act) return;
        const r = apply(local, a, act);
        if (typeof r !== 'string') setLocal(r);
      }, pause + 650 + Math.random() * 450);
      return () => window.clearTimeout(t);
    }
    // أنا وما عندي شي أنزله بالتركس: باص لحاله
    if (local.phase === 'play' && local.contract === 'trix' && a === me && !legalPlays(local, me).length) {
      const t = window.setTimeout(() => {
        const r = apply(local, me, { t: 'pass' });
        if (typeof r !== 'string') setLocal(r);
      }, pause + 900);
      return () => window.clearTimeout(t);
    }
  }, [local, remote, me]);

  /* ---------- الحركة ---------- */
  const send = (a: Action) => {
    if (remote) {
      remote.send(a);
      return;
    }
    const r = apply(local, me, a);
    if (typeof r === 'string') {
      setToast(r);
      handSfx.error();
    } else setLocal(r);
  };
  const play = (c: Card) => {
    if (!legal.includes(c)) {
      handSfx.error();
      setToast(st.contract === 'trix' ? 'هالورقة ما تنحط الحين' : 'لازم تلحق الشكل');
      return;
    }
    setSel(null);
    handSfx.discard();
    send({ t: 'play', card: c });
  };

  /* ---------- الأصوات والرسايل حسب اللي صار ---------- */
  const lastSeq = useRef(st.seq);
  const lastPlayed = useRef<Card | null>(null);
  const lastFrom = useRef(0);
  if (st.last?.t === 'play') {
    lastPlayed.current = st.last.card;
    lastFrom.current = (st.last.seat - me + 4) % 4;
  }
  const prevActor = useRef<{ actor: number; deal: number } | null>(null);
  /** الأكلة الخالصة: تبان شوي، وبعدين تطير للي أكلها (gone = خلص عرضها) */
  const [collect, setCollect] = useState<{ seq: number; gone: boolean } | null>(null);
  // آخر أكلة بالأكلة (الملك مثلاً يخلص أول ما ينأكل) تبان بعد قبل ورقة النتيجة
  const lastTrickSeq =
    (st.last?.t === 'trick' || ((st.last?.t === 'dealEnd' || st.last?.t === 'over') && st.contract !== 'trix')) && !st.trick.length && st.lastTrick ? st.seq : -1;
  const trickShow = lastTrickSeq >= 0 && !(collect && collect.seq === lastTrickSeq && collect.gone) ? st.lastTrick : null;
  const collecting = !!trickShow && !!collect && collect.seq === lastTrickSeq;
  useEffect(() => {
    if (st.seq === lastSeq.current) return;
    lastSeq.current = st.seq;
    const e = st.last;
    if (!e) return;
    switch (e.t) {
      case 'deal':
        handSfx.shuffle();
        setSel(null);
        setDbl([]);
        break;
      case 'choose':
        setToast(`${nameOf(e.seat)} اختار ${CONTRACT_NAMES[e.contract]} ${CONTRACT_ICON[e.contract]}`);
        handSfx.lay();
        break;
      case 'double':
        if (e.cards.length) {
          setToast(`${nameOf(e.seat)} دبّل ${e.cards.map(cardLabel).join(' ')} 🔥`);
          if (e.seat !== me) playVoice('radh', 0.2);
          handSfx.swap();
        }
        break;
      case 'play':
        if (e.seat !== me) handSfx.add();
        break;
      case 'dealEnd':
      case 'over':
        if (st.contract !== 'trix' && st.lastTrick) {
          // آخر أكلة: نفس أصوات أي أكلة
          const cards = st.lastTrick.plays.map((p) => p.card);
          const bad = cards.some((c) => c === KING_HEARTS || (st.contract === 'queens' && isQueen(c)));
          if ((st.contract === 'king' || st.contract === 'queens') && bad && st.lastTrick.winner !== me) playVoice('okhith', 0.3);
        }
        handSfx.lay();
        break;
      case 'trick': {
        handSfx.lay();
        const bad = e.cards.some((c) => c === KING_HEARTS || (st.contract === 'queens' && isQueen(c)));
        if ((st.contract === 'king' || st.contract === 'queens') && bad) {
          if (e.winner !== me) playVoice('okhith', 0.3);
          else buzz([40, 60, 40]);
        }
        if (e.penalty > 0 && st.contract !== 'ltoosh') setToast(`${nameOf(e.winner)} أكل −${ar(e.penalty)}`);
        break;
      }
      case 'pass':
        setToast(`${nameOf(e.seat)}: باص`);
        break;
      case 'out':
        if (e.place === 1) {
          playVoice('daes');
          handSfx.finish('hand');
        } else handSfx.meld();
        setToast(`${nameOf(e.seat)} خلّص ${['', 'الأول 🥇', 'الثاني 🥈', 'الثالث 🥉'][e.place] ?? ''}`);
        break;
      default:
        break;
    }
    // دوري جاني من غيري: «دورك يالحبيب»
    const a = actorOf(st);
    const prev = prevActor.current;
    prevActor.current = { actor: a, deal: st.deal };
    if (st.phase !== 'dealEnd' && st.phase !== 'over' && a === me && prev && prev.actor !== me) {
      if (prev.deal === st.deal) {
        playVoice('turn', 0.15);
        buzz(40);
      } else handSfx.myTurn();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st.seq]);
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 2200);
    return () => window.clearTimeout(t);
  }, [toast]);
  useEffect(() => {
    if (lastTrickSeq < 0) return;
    const seq = lastTrickSeq;
    const a = window.setTimeout(() => setCollect({ seq, gone: false }), 650);
    const b = window.setTimeout(() => setCollect({ seq, gone: true }), 1050);
    return () => {
      window.clearTimeout(a);
      window.clearTimeout(b);
    };
  }, [lastTrickSeq]);

  // العبارات الجاهزة (أونلاين)
  const lastSay = remote?.lastSay ?? null;
  useEffect(() => {
    if (!lastSay || Date.now() - lastSay.at >= 1500) return;
    const v = lastSay.k >= 0 ? PHRASE_VOICE[lastSay.k] : undefined;
    if (v) playVoice(v);
    else if (lastSay.from !== uid) handSfx.select();
  }, [lastSay, uid]);
  const bubbleOf = (i: number) => {
    if (!lastSay || now - lastSay.at > 3500) return null;
    const u = remote?.view.seats[i].uid;
    if (!u || u !== lastSay.from) return null;
    return lastSay.k >= 0 ? QUICK_PHRASES[lastSay.k] : lastSay.text || null;
  };

  // الوقت (أونلاين)
  const turnFrac = (i: number) => {
    if (!remote || i !== actor || st.phase === 'dealEnd' || st.phase === 'over') return null;
    const left = remote.view.left - (now - remote.at);
    return Math.max(0, Math.min(1, left / 30_000));
  };
  const voiceOf = (i: number) => {
    if (!remote) return {};
    const u = remote.view.seats[i].uid;
    const inside = u ? remote.voice.inside.find((x) => x.uid === u) : undefined;
    return { talking: !!u && remote.voice.speaking.has(u), micOff: !!inside && inside.muted };
  };

  /* ---------- نهاية اللعبة ---------- */
  const over = st.phase === 'over';
  const wins = over ? winners(st) : [];
  const iWon = wins.includes(me);
  useEffect(() => {
    if (!over) return;
    if (!st.practice) recordOnce(remote ? `online:${remote.view.id}` : `solo:${st.seed}`, uid, iWon);
    if (iWon) handSfx.win();
    else handSfx.lose();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [over]);

  /* ---------- الرسم ---------- */
  const cardW = Math.min(64, Math.max(44, (W - 12) / 5.4));
  const step = Math.min(cardW * 0.62, (W - 12 - cardW) / Math.max(1, hand.length - 1));
  const handW = cardW + step * Math.max(0, hand.length - 1);
  const center = Math.min(46, Math.max(36, W / 9));
  const lastH = st.history[st.history.length - 1];

  /** شارة اللي أكله كل لاعب بهالأكلة */
  const eatenNote = (i: number) => {
    if (!st.contract) return '';
    if (st.contract === 'trix') {
      const p = st.finished.indexOf(i);
      return p >= 0 ? ['🥇', '🥈', '🥉', '٤'][p] : '';
    }
    if (st.contract === 'ltoosh') return st.tricks[i] ? `✋ ${ar(st.tricks[i])}` : '';
    if (st.contract === 'king') return st.taken[i].includes(KING_HEARTS) ? '👑 أكل الملك' : st.tricks[i] ? `أكلات ${ar(st.tricks[i])}` : '';
    if (st.contract === 'queens') {
      const q = st.taken[i].filter(isQueen).length;
      return q ? `👸 ${ar(q)}` : st.tricks[i] ? `أكلات ${ar(st.tricks[i])}` : '';
    }
    const d = st.taken[i].filter((c) => suitOf(c) === 2).length;
    return d ? `♦ ${ar(d)}` : st.tricks[i] ? `أكلات ${ar(st.tricks[i])}` : '';
  };
  const dblNote = (i: number) => {
    const ds = st.doubled.filter((d) => d.seat === i).map((d) => cardLabel(d.card));
    return ds.length ? `دبّل ${ds.join(' ')}` : '';
  };

  const player = (i: number, side?: boolean) => {
    const b = bubbleOf(i);
    const partner = st.teams && i === partnerOf(st, me);
    return (
      <div className="relative flex flex-col items-center">
        {b && (
          <div className="hand-pop absolute -top-7 z-30 max-w-[140px] whitespace-nowrap rounded-2xl bg-white px-2 py-0.5 text-[11px] font-black text-[#1A1206] shadow-lg">{b}</div>
        )}
        <div className="relative">
          <SeatFace seat={{ bot: isBot(i) }} member={memberOf(i)} size={side ? 40 : 44} turnLeft={turnFrac(i) ?? (actor === i && st.phase !== 'dealEnd' && st.phase !== 'over' ? 1 : null)} {...voiceOf(i)} />
          <span className="absolute -bottom-1 -left-1 rounded-full bg-black/85 px-1.5 text-[10px] font-black leading-[16px] text-white">{ar(st.hands[i].length)}</span>
          {ownerOf(st) === i && <span className="absolute -right-1 -top-1 text-[14px]" title="صاحب المملكة">👑</span>}
        </div>
        <div className="mt-0.5 flex max-w-[110px] items-center gap-1 rounded-full border border-white/40 bg-black/70 px-2 py-[1px] text-[11px] font-extrabold text-[#F7EBD3]">
          <span className="truncate">{nameOf(i)}</span>
          {partner && <span className="shrink-0 text-[9px] text-[#F3D98B]">معك</span>}
        </div>
        <div className="mt-0.5 flex flex-col items-center gap-0.5 text-center text-[9.5px] font-bold leading-tight">
          {eatenNote(i) && <span className="text-[#FFC9A8]">{eatenNote(i)}</span>}
          {dblNote(i) && <span className="rounded-full bg-[#7A1E12]/80 px-1.5 text-[#FFE0B0]">{dblNote(i)}</span>}
        </div>
      </div>
    );
  };

  /** الأكلة بالنص: ورقة كل واحد من جهته */
  const trickView = () => {
    const plays = st.trick.length ? st.trick : trickShow ? trickShow.plays : [];
    const winner = !st.trick.length && trickShow ? trickShow.winner : null;
    // من وين تجي ورقة كل واحد (من جهته)، ووين تروح لما تنجمع الأكلة
    const FROM = [
      [0, 190],
      [170, 0],
      [0, -170],
      [-170, 0],
    ];
    const wk = winner !== null ? (winner - me + 4) % 4 : 0;
    const POS: Record<number, React.CSSProperties> = {
      0: { left: '50%', top: '62%', transform: 'translate(-50%,-50%)' },
      1: { left: '72%', top: '46%', transform: 'translate(-50%,-50%) rotate(-8deg)' },
      2: { left: '50%', top: '30%', transform: 'translate(-50%,-50%)' },
      3: { left: '28%', top: '46%', transform: 'translate(-50%,-50%) rotate(8deg)' },
    };
    return (
      <div className="relative h-full w-full">
        {plays.map((p) => {
          const k = (p.seat - me + 4) % 4;
          const win = winner === p.seat;
          return (
            <div key={`${p.seat}-${p.card}`} className="absolute" style={{ ...POS[k], zIndex: 5 + plays.indexOf(p) }}>
              <div
                className="tx-fly"
                style={
                  {
                    '--fx': `${FROM[k][0]}px`,
                    '--fy': `${FROM[k][1]}px`,
                    transform: collecting ? `translate(${FROM[wk][0] * 0.9}px, ${FROM[wk][1] * 0.9}px) scale(.55)` : undefined,
                    opacity: collecting ? 0 : 1,
                    transition: 'transform .38s cubic-bezier(.4,0,.6,1), opacity .38s ease-in',
                  } as React.CSSProperties
                }
              >
                <HandCard card={p.card} w={center * 1.25} style={win ? { boxShadow: '0 0 0 3px #F3D98B, 0 0 18px #F3D98B' } : undefined} />
              </div>
            </div>
          );
        })}
        {!plays.length && st.phase === 'play' && (
          <div className="absolute inset-0 flex items-center justify-center text-[12px] font-bold text-white/45">
            {actor === me ? 'دورك، العب ورقة' : `دور ${nameOf(actor)}`}
          </div>
        )}
      </div>
    );
  };

  /** التركس: أربع أعمدة تنبني من الولد */
  const trixView = (h: number) => {
    const cw = Math.min(center * 1.05, (W - 140) / 4.6);
    const ch = cw * 1.5;
    return (
      <div className="flex h-full w-full items-center justify-center gap-2">
        {TRIX_SUITS.map((s) => {
          const col = st.columns[s];
          const cards: Card[] = [];
          if (col) for (let p = col.hi; p >= col.lo; p -= 1) cards.push(s * 13 + (p === 14 ? 0 : p - 1));
          const stp = cards.length > 1 ? Math.min(ch * 0.34, (h - ch - 8) / (cards.length - 1)) : 0;
          const red = s === 1 || s === 2;
          return (
            <div key={s} className="relative" style={{ width: cw, height: Math.max(ch, ch + stp * Math.max(0, cards.length - 1)) }}>
              {cards.length ? (
                cards.map((c, k) => {
                  const fresh = st.last?.t === 'play' && st.last.card === c ? (st.last.seat - me + 4) % 4 : st.last?.t === 'out' && lastPlayed.current === c ? lastFrom.current : -1;
                  const F = [
                    [0, 200],
                    [170, 0],
                    [0, -170],
                    [-170, 0],
                  ][Math.max(0, fresh)];
                  return (
                    <div key={c} className={`absolute ${fresh >= 0 ? 'tx-fly' : ''}`} style={{ top: k * stp, left: 0, zIndex: k, ...({ '--fx': `${F[0]}px`, '--fy': `${F[1]}px` } as React.CSSProperties) }}>
                      <HandCard card={c} w={cw} />
                    </div>
                  );
                })
              ) : (
                <div
                  className="flex items-center justify-center rounded-md border-2 border-dashed border-white/30 text-[20px] font-black"
                  style={{ width: cw, height: ch, color: red ? 'rgba(255,140,140,.6)' : 'rgba(255,255,255,.45)' }}
                >
                  J{SUIT_SYMBOLS[s]}
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  /** صاحب المملكة يختار */
  const choosePanel = () => {
    const left = remainingContracts(st);
    return (
      <div className="hand-pop w-full max-w-[330px] rounded-3xl border border-[#D4AF37]/60 bg-black/75 p-3">
        <div className="mb-2 text-center text-[14px] font-black text-[#F3D98B]">مملكتك 👑 اختر الأكلة</div>
        <div className="grid grid-cols-1 gap-1.5">
          {CONTRACTS.map((c) => {
            const ok = left.includes(c);
            return (
              <button
                key={c}
                type="button"
                disabled={!ok}
                onClick={() => send({ t: 'choose', contract: c })}
                className={`flex items-center gap-2 rounded-2xl px-3 py-2 text-right ${ok ? 'bg-[#D4AF37]/15 ring-1 ring-[#D4AF37]/50 active:bg-[#D4AF37]/30' : 'bg-white/5 opacity-40'}`}
              >
                <span className="text-[18px]">{CONTRACT_ICON[c]}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13.5px] font-black">{CONTRACT_NAMES[c]}</span>
                  <span className="block text-[10.5px] text-[#E8DAC6]">{ok ? CONTRACT_NOTE[c] : 'لعبتها بهالمملكة ✓'}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  /** الدبل: اللي معه الملك أو البنات */
  const doublePanel = () => {
    const can = doubleable(st, me);
    return (
      <div className="hand-pop w-full max-w-[330px] rounded-3xl border border-[#E2572B]/60 bg-black/80 p-3 text-center">
        <div className="text-[14px] font-black text-[#FFB347]">تدبّل؟ 🔥</div>
        <p className="mb-2 text-[10.5px] leading-relaxed text-[#E8DAC6]">
          {st.contract === 'king'
            ? `لو أكل الملك غيرك: عليه −${ar(POINTS.king * 2)} ولك +${ar(POINTS.king)}. ولو أكلته أنت: عليك −${ar(POINTS.king * 2)}.`
            : `البنت المدبّلة لو أكلها غيرك: عليه −${ar(POINTS.queen * 2)} ولك +${ar(POINTS.queen)}. ولو أكلتها أنت: عليك −${ar(POINTS.queen * 2)}.`}
        </p>
        <div className="mb-2 flex justify-center gap-2">
          {can.map((c) => {
            const on = dbl.includes(c);
            return (
              <button key={c} type="button" onClick={() => setDbl((d) => (on ? d.filter((x) => x !== c) : [...d, c]))} className="relative">
                <HandCard card={c} w={50} selected={on} />
                {on && <span className="absolute -top-2 left-1/2 -translate-x-1/2 rounded-full bg-[#E2572B] px-1.5 text-[10px] font-black">دبل</span>}
              </button>
            );
          })}
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={!dbl.length}
            onClick={() => {
              send({ t: 'double', cards: dbl });
              setDbl([]);
            }}
            className="flex-1 rounded-full bg-[#E2572B] py-2 text-sm font-black disabled:opacity-40"
          >
            دبّل
          </button>
          <button
            type="button"
            onClick={() => {
              send({ t: 'double', cards: [] });
              setDbl([]);
            }}
            className="flex-1 rounded-full bg-white/10 py-2 text-sm font-bold"
          >
            لا
          </button>
        </div>
      </div>
    );
  };

  /** يدي: صف واحد متراكب. ضغطة تختار، والثانية (أو سحبة لفوق، أو ضغطتين سريعات) تلعب */
  const down = useRef<{ c: Card; y: number; at: number } | null>(null);
  const lastTap = useRef<{ c: Card; at: number } | null>(null);
  const onDown = (e: React.PointerEvent, c: Card) => {
    down.current = { c, y: e.clientY, at: Date.now() };
  };
  const onUp = (e: React.PointerEvent, c: Card) => {
    const d = down.current;
    down.current = null;
    if (!d || d.c !== c) return;
    unlockAudio();
    if (!(st.phase === 'play' && st.turn === me)) {
      setSel(sel === c ? null : c);
      handSfx.select();
      return;
    }
    if (d.y - e.clientY > 45) {
      play(c);
      return;
    }
    const t = Date.now();
    if ((lastTap.current && lastTap.current.c === c && t - lastTap.current.at < 330) || sel === c) {
      lastTap.current = null;
      play(c);
      return;
    }
    lastTap.current = { c, at: t };
    setSel(c);
    handSfx.select();
  };

  const best = Math.max(...shown);
  const scoreLabels = st.teams
    ? [
        { label: 'فريقك', v: shown[me], mine: true },
        { label: 'الخصم', v: shown[seatAt(1)], mine: false },
      ]
    : [0, 1, 2, 3].map((k) => ({ label: k === 0 ? 'أنت' : st.seats[seatAt(k)].name, v: shown[seatAt(k)], mine: k === 0 }));

  return (
    <div ref={rootRef} className="fixed inset-0 z-[70] flex flex-col overflow-hidden bg-[#111] text-[#F7EBD3]" dir="rtl" onPointerDown={unlockAudio}>
      <style>{`
        @keyframes hand-pulse { 0%,100% { opacity: 1 } 50% { opacity: .35 } }
        .hand-pulse { animation: hand-pulse 1.2s ease-in-out infinite }
        @keyframes hand-pop { from { transform: scale(.6); opacity: 0 } to { transform: scale(1); opacity: 1 } }
        .hand-pop { animation: hand-pop .28s cubic-bezier(.2,1.4,.5,1) }
        @keyframes hand-toast { from { transform: translateY(8px); opacity: 0 } to { transform: none; opacity: 1 } }
        @keyframes tx-fly { from { translate: var(--fx) var(--fy); scale: .72; opacity: .4 } 70% { opacity: 1 } to { translate: 0 0; scale: 1; opacity: 1 } }
        .tx-fly { animation: tx-fly .34s cubic-bezier(.2,.8,.3,1) both; will-change: translate, scale }
        .hand-toast { animation: hand-toast .2s ease }
      `}</style>
      <div className="pointer-events-none absolute inset-0" style={{ background: 'radial-gradient(ellipse at 50% 42%, #2f2f2f 0%, #1c1c1c 55%, #101010 100%)' }} />
      <div className="absolute flex flex-col" style={{ top: 'max(8px, env(safe-area-inset-top))', bottom: 'max(6px, env(safe-area-inset-bottom))', left: 6, right: 6 }}>
        {/* فوق: رجوع، النقاط، الأكلة، الصوت */}
        <div className="relative z-10 flex items-center gap-1.5 px-1 pb-1 pt-1.5">
          <button type="button" onClick={() => setSheet('leave')} className="rounded-full bg-black/40 p-2" aria-label="رجوع">
            <ArrowRight className="h-5 w-5" />
          </button>
          <button type="button" onClick={() => setSheet('scores')} className="flex min-w-0 flex-1 items-center justify-center gap-1 rounded-2xl bg-black/40 px-2 py-1">
            {scoreLabels.map((s, k) => (
              <div key={k} className="min-w-0 flex-1 text-center">
                <div className={`truncate text-[10px] font-bold ${s.mine ? 'text-[#F3D98B]' : 'text-[#BFD8EA]'}`}>
                  {s.v === best && st.history.length > 0 ? '👑' : ''}
                  {s.label}
                </div>
                <div className="text-[15px] font-black leading-tight" dir="ltr">
                  {ar(s.v)}
                </div>
              </div>
            ))}
            <div className="shrink-0 rounded-xl bg-black/40 px-1.5 py-0.5 text-center leading-tight">
              <div className="text-[9px] text-white/60">الأكلة</div>
              <div className="text-[12px] font-black">
                {ar(Math.min(st.history.length + (st.phase === 'dealEnd' || over ? 0 : 1), DEALS))}/{ar(DEALS)}
              </div>
            </div>
          </button>
          {remote && (
            <button type="button" onClick={() => setSheet('say')} className="rounded-full bg-black/40 p-2 text-[17px] leading-none" aria-label="قل للربع">
              💬
            </button>
          )}
          <button type="button" onClick={() => setSheet('help')} className="rounded-full bg-black/40 px-2.5 py-1.5 text-[15px] font-black leading-none" aria-label="الشرح">
            ؟
          </button>
          <button type="button" onClick={() => setSheet('music')} className={`rounded-full p-2 text-[16px] leading-none ${track !== 'off' ? 'bg-[#D4AF37]/30' : 'bg-black/40'}`} aria-label="الموسيقى">
            🎵
          </button>
          <button
            type="button"
            onClick={() => {
              settings.sound = !sound;
              setSound(!sound);
              if (sound) stopMusic();
              else if (track !== 'off') playMusic(track);
            }}
            className="rounded-full bg-black/40 p-2"
            aria-label={sound ? 'اسكت' : 'شغّل الصوت'}
          >
            {sound ? <SpeakerHigh className="h-5 w-5" /> : <SpeakerSlash className="h-5 w-5" />}
          </button>
        </div>

        {/* الأكلة الحالية */}
        <div className="relative z-10 mb-1 text-center text-[12px] font-black text-[#F3D98B]">
          {st.contract ? (
            <>
              {CONTRACT_ICON[st.contract]} {CONTRACT_NAMES[st.contract]} <span className="text-white/55">· مملكة {nameOf(ownerOf(st))}</span>
            </>
          ) : (
            <span className="text-white/70">مملكة {nameOf(ownerOf(st))} · {actor === me ? 'اختر الأكلة' : 'يختار الأكلة…'}</span>
          )}
        </div>

        {/* الطاولة */}
        <div className="relative z-10 mx-1 mb-2 mt-7 flex min-h-0 flex-1 flex-col px-2 pb-2">
          <div
            className="pointer-events-none absolute inset-0"
            style={{ borderStyle: 'solid', borderWidth: 58, borderColor: 'transparent', borderImage: 'url(/hand/felt.webp) 100 fill / 58px stretch', filter: 'drop-shadow(0 10px 18px rgba(0,0,0,.6))' }}
          />
          <div className="relative -mt-8 flex justify-center">
            {player(seatAt(2))}
          </div>
          <div className="relative flex min-h-0 flex-1 items-stretch">
            <div className="flex w-[86px] shrink-0 items-center justify-center">
              {player(seatAt(1), true)}
            </div>
            <CenterBox>
              {(h) =>
                st.phase === 'choose' && actor === me ? (
                  <div className="flex h-full items-center justify-center">{choosePanel()}</div>
                ) : st.phase === 'double' && actor === me ? (
                  <div className="flex h-full items-center justify-center">{doublePanel()}</div>
                ) : st.phase === 'choose' || st.phase === 'double' ? (
                  <div className="flex h-full items-center justify-center text-center text-[13px] font-bold text-white/70">
                    {st.phase === 'choose' ? `${nameOf(actor)} يختار الأكلة…` : `${nameOf(actor)} يفكّر يدبّل ولا لا…`}
                  </div>
                ) : st.contract === 'trix' ? (
                  trixView(h)
                ) : (
                  trickView()
                )
              }
            </CenterBox>
            <div className="flex w-[86px] shrink-0 items-center justify-center">
              {player(seatAt(3), true)}
            </div>
          </div>
        </div>

        {/* تحت: أنا */}
        <div className="relative z-10 px-0.5 pb-1">
          <div className="mb-1 flex items-center gap-1.5">
            <SeatFace seat={{ bot: false }} member={memberOf(me)} size={30} turnLeft={turnFrac(me) ?? (myAct ? 1 : null)} {...voiceOf(me)} />
            <div className="min-w-0 flex-1 text-[11.5px] font-bold leading-tight">
              <div className="truncate">
                {myAct
                  ? st.phase === 'play'
                    ? st.contract === 'trix'
                      ? legal.length
                        ? 'دورك: نزّل ورقة جنب العمود أو ولد'
                        : 'ما عندك شي ينحط… باص'
                      : 'دورك: اضغط الورقة مرتين أو اسحبها لفوق'
                    : st.phase === 'choose'
                      ? 'اختر الأكلة من فوق'
                      : 'قرر الدبل من فوق'
                  : 'انتظر دورك'}
              </div>
              <div className="text-[10px] text-white/55">
                {eatenNote(me) || ' '} {dblNote(me)}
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
            {bubbleOf(me) && <div className="rounded-2xl bg-white px-2 py-0.5 text-[11px] font-black text-[#1A1206]">{bubbleOf(me)}</div>}
          </div>
          <div className="relative mx-auto" style={{ width: handW, height: cardW * 1.5 + 16 }} dir="ltr">
            {hand.map((c, k) => {
              const can = legal.includes(c);
              const up = sel === c;
              return (
                <div
                  key={c}
                  onPointerDown={(e) => onDown(e, c)}
                  onPointerUp={(e) => onUp(e, c)}
                  className="absolute touch-none"
                  style={{ left: k * step, top: up ? 0 : 14, transition: 'top .12s, left .28s cubic-bezier(.3,.9,.4,1)', zIndex: k }}
                >
                  <HandCard card={c} w={cardW} selected={up} dim={st.phase === 'play' && st.turn === me && !can} />
                </div>
              );
            })}
          </div>
          {sel !== null && st.phase === 'play' && st.turn === me && legal.includes(sel) && (
            <button type="button" onClick={() => play(sel)} className="hand-pop absolute bottom-[calc(100%+4px)] left-1/2 -translate-x-1/2 rounded-full bg-[#D4AF37] px-5 py-1.5 text-sm font-black text-[#1A1206] shadow-lg">
              العب {cardLabel(sel)}
            </button>
          )}
        </div>
      </div>

      {toast && (
        <div className="pointer-events-none absolute inset-x-0 top-[22%] z-40 flex justify-center">
          <div className="hand-toast rounded-2xl bg-black/85 px-4 py-2 text-center text-[13px] font-bold">{toast}</div>
        </div>
      )}
      {remote?.voice.note && (
        <div className="pointer-events-none absolute inset-x-0 top-[30%] z-40 flex justify-center">
          <div className="rounded-2xl bg-black/80 px-4 py-2 text-center text-[12.5px] font-bold">{remote.voice.note}</div>
        </div>
      )}

      {/* نهاية الأكلة واللعبة */}
      {(st.phase === 'dealEnd' || over) && lastH && !trickShow && (
        <DealSheet
          st={st}
          me={me}
          nameOf={nameOf}
          over={over}
          iWon={iWon}
          waiting={
            remote && !over
              ? {
                  mine: remote.view.ready.includes(uid),
                  left: Math.max(0, Math.ceil((remote.view.nextIn - (now - remote.at)) / 1000)),
                }
              : null
          }
          onNext={() => send({ t: 'next' })}
          onExit={() => (remote ? remote.back() : onExit(null))}
          onAgain={remote ? remote.again : onAgain}
        />
      )}

      {sheet === 'scores' && (
        <Modal onClose={() => setSheet(null)}>
          <div className="mb-2 text-center text-base font-extrabold">النقاط</div>
          <ScoreTable st={st} me={me} nameOf={nameOf} />
          <button type="button" onClick={() => setSheet(null)} className="mt-3 w-full rounded-full bg-white/10 py-2 font-bold">
            تمام
          </button>
        </Modal>
      )}
      {sheet === 'help' && (
        <Modal
          onClose={() => {
            try {
              localStorage.setItem(HELP_KEY, '1');
            } catch {
              /* ignore */
            }
            setSheet(null);
          }}
        >
          <HelpBody
            onClose={() => {
              try {
                localStorage.setItem(HELP_KEY, '1');
              } catch {
                /* ignore */
              }
              setSheet(null);
            }}
          />
        </Modal>
      )}
      {sheet === 'music' && (
        <Modal onClose={() => setSheet(null)}>
          <div className="mb-2 text-center text-base font-extrabold">موسيقى بالخلفية 🎵</div>
          <div className="space-y-1.5">
            {[{ id: 'off' as const, name: 'بدون موسيقى' }, ...TRACKS].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setTrack(t.id);
                  playMusic(t.id);
                }}
                className={`flex w-full items-center justify-between rounded-2xl px-4 py-3 text-[14px] font-bold ${track === t.id ? 'bg-[#D4AF37] text-[#1A1206]' : 'bg-white/5'}`}
              >
                <span>{t.name}</span>
                {track === t.id && <span>✓</span>}
              </button>
            ))}
          </div>
          <button type="button" onClick={() => setSheet(null)} className="mt-3 w-full rounded-full bg-white/10 py-2 font-bold">
            تمام
          </button>
        </Modal>
      )}
      {sheet === 'leave' && !remote && (
        <Modal onClose={() => setSheet(null)}>
          <div className="text-center text-base font-extrabold">تطلع من الطاولة؟</div>
          <p className="mt-1 text-center text-xs text-[#E8DAC6]">اللعبة تنحفظ بجوالك، وتكمّلها بعدين من نفس المكان.</p>
          <div className="mt-4 flex gap-2">
            <button type="button" onClick={() => onExit(local)} className="flex-1 rounded-full bg-[#D4AF37] py-2 font-black text-[#1A1206]">
              اطلع
            </button>
            <button type="button" onClick={() => setSheet(null)} className="flex-1 rounded-full bg-white/10 py-2 font-bold">
              كمّل
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              save(null);
              onExit(null);
            }}
            className="mt-2 w-full rounded-full bg-[#7A1E12] py-2 font-bold"
          >
            إنهاء اللعبة (تنمسح)
          </button>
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
                if (!over) recordOnce(`online:${remote.view.id}`, uid, false);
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
                className={`rounded-2xl px-2 py-2.5 text-[13px] font-bold ${PHRASE_VOICE[k] ? 'bg-[#D4AF37]/15 text-[#F3D98B] ring-1 ring-[#D4AF37]/40' : 'bg-white/10'}`}
              >
                {PHRASE_VOICE[k] && <span aria-hidden>🔊 </span>}
                {p}
              </button>
            ))}
          </div>
          <form
            className="mt-3 flex gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              const t = sayText.trim();
              if (!t) return;
              remote.say(-1, t);
              setSayText('');
              setSheet(null);
            }}
          >
            <input
              value={sayText}
              onChange={(e) => setSayText(e.target.value.slice(0, 80))}
              placeholder="اكتب كلمة للربع…"
              className="min-w-0 flex-1 rounded-full border border-[#D4AF37]/30 bg-black/40 px-3 py-2 text-[14px] text-[#F7EBD3] outline-none"
              maxLength={80}
            />
            <button type="submit" className="rounded-full bg-[#D4AF37] px-4 font-black text-[#1A1206]">
              أرسل
            </button>
          </form>
        </Modal>
      )}
    </div>
  );
};

/** صندوق النص (يقيس طوله عشان أعمدة التركس تركب) */
const CenterBox: React.FC<{ children: (h: number) => React.ReactNode }> = ({ children }) => {
  const ref = useRef<HTMLDivElement | null>(null);
  const [h, setH] = useState(240);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setH(el.clientHeight));
    ro.observe(el);
    setH(el.clientHeight);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={ref} className="relative min-w-0 flex-1">
      {children(h)}
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* الأوراق                                                              */
/* ------------------------------------------------------------------ */

const DealSheet: React.FC<{
  st: GameState;
  me: number;
  nameOf: (i: number) => string;
  over: boolean;
  iWon: boolean;
  waiting: { mine: boolean; left: number } | null;
  onNext: () => void;
  onExit: () => void;
  onAgain?: () => void;
}> = ({ st, me, nameOf, over, iWon, waiting, onNext, onExit, onAgain }) => {
  const h = st.history[st.history.length - 1];
  const shown = shownScores(st);
  const rows = [0, 1, 2, 3].map((k) => (me + k) % 4);
  return (
    <Modal>
      <div className="text-center">
        {over ? (
          <div className="text-xl font-black text-[#F3D98B]">{iWon ? 'مبروك! فزت 🏆' : 'انتهت اللعبة'}</div>
        ) : (
          <div className="text-lg font-black text-[#F3D98B]">
            {CONTRACT_ICON[h.contract]} خلصت {CONTRACT_NAMES[h.contract]}
          </div>
        )}
        <div className="mt-0.5 text-[11px] text-white/60">
          مملكة {nameOf(h.owner)} · الأكلة {ar(st.history.length)} من {ar(DEALS)}
        </div>
      </div>
      <div className="mt-3 space-y-1">
        {rows.map((i) => (
          <div key={i} className={`flex items-center gap-2 rounded-2xl px-3 py-1.5 ${i === me ? 'bg-[#D4AF37]/15' : 'bg-white/5'}`}>
            <span className="min-w-0 flex-1 truncate text-[13px] font-bold">
              {nameOf(i)}
              {st.teams && i === partnerOf(st, me) ? ' (معك)' : ''}
            </span>
            <span className={`w-14 text-center text-[14px] font-black ${h.delta[i] > 0 ? 'text-[#9BE3A9]' : h.delta[i] < 0 ? 'text-[#FF9C8F]' : 'text-white/40'}`} dir="ltr">
              {h.delta[i] > 0 ? '+' : ''}
              {ar(h.delta[i])}
            </span>
            <span className="w-14 text-left text-[13px] font-bold text-white/70" dir="ltr">
              {ar(st.scores[i])}
            </span>
          </div>
        ))}
      </div>
      {st.teams && (
        <div className="mt-2 flex justify-around rounded-2xl bg-black/30 py-1.5 text-center text-[12px] font-bold">
          <div>
            <div className="text-[#F3D98B]">فريقك</div>
            <div className="text-[15px] font-black" dir="ltr">
              {ar(shown[me])}
            </div>
          </div>
          <div>
            <div className="text-[#BFD8EA]">الخصم</div>
            <div className="text-[15px] font-black" dir="ltr">
              {ar(shown[(me + 1) % 4])}
            </div>
          </div>
        </div>
      )}
      {h.doubled.length > 0 && <div className="mt-2 text-center text-[11px] text-[#FFB347]">دبل: {h.doubled.map((d) => `${nameOf(d.seat)} ${cardLabel(d.card)}`).join('، ')}</div>}
      {over ? (
        <div className="mt-4 flex flex-col gap-2">
          {onAgain && (
            <button type="button" onClick={onAgain} className="rounded-full bg-[#D4AF37] py-2.5 font-black text-[#1A1206]">
              مرة ثانية
            </button>
          )}
          <button type="button" onClick={onExit} className="rounded-full bg-white/10 py-2.5 font-bold">
            اطلع
          </button>
        </div>
      ) : waiting ? (
        <button type="button" disabled={waiting.mine} onClick={onNext} className="mt-4 w-full rounded-full bg-[#D4AF37] py-2.5 font-black text-[#1A1206] disabled:opacity-50">
          {waiting.mine ? `ننتظر الباقين… ${ar(waiting.left)}` : `جاهز (${ar(waiting.left)})`}
        </button>
      ) : (
        <button type="button" onClick={onNext} className="mt-4 w-full rounded-full bg-[#D4AF37] py-2.5 font-black text-[#1A1206]">
          الأكلة الجاية
        </button>
      )}
    </Modal>
  );
};

const ScoreTable: React.FC<{ st: GameState; me: number; nameOf: (i: number) => string }> = ({ st, me, nameOf }) => {
  const cols = [0, 1, 2, 3].map((k) => (me + k) % 4);
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-center text-[11.5px]">
        <thead>
          <tr className="text-[#B9A590]">
            <th className="py-1 text-right">الأكلة</th>
            {cols.map((i) => (
              <th key={i} className="max-w-[60px] truncate px-0.5 py-1 font-bold">
                {nameOf(i)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {st.history.map((h) => (
            <tr key={h.deal} className="border-t border-white/5">
              <td className="whitespace-nowrap py-1 text-right">
                {CONTRACT_ICON[h.contract]} <span className="text-[10px] text-white/55">{nameOf(h.owner)}</span>
              </td>
              {cols.map((i) => (
                <td key={i} className={h.delta[i] > 0 ? 'text-[#9BE3A9]' : h.delta[i] < 0 ? 'text-[#FF9C8F]' : 'text-white/30'} dir="ltr">
                  {h.delta[i] ? ar(h.delta[i]) : '·'}
                </td>
              ))}
            </tr>
          ))}
          <tr className="border-t-2 border-[#D4AF37]/40 font-black">
            <td className="py-1 text-right">المجموع</td>
            {cols.map((i) => (
              <td key={i} dir="ltr">
                {ar(st.scores[i])}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
      {!st.history.length && <p className="mt-2 text-center text-xs text-white/50">ما خلصت ولا أكلة للحين</p>}
      {st.teams && <p className="mt-2 text-center text-[11px] text-white/60">بالفرق: نقاطك ونقاط شريكك تنجمع.</p>}
    </div>
  );
};

const HelpBody: React.FC<{ onClose: () => void }> = ({ onClose }) => (
  <div className="space-y-2 text-[12.5px] leading-relaxed">
    <div className="text-center text-base font-extrabold text-[#F3D98B]">التركس باختصار</div>
    <p>أربع ممالك، وكل صاحب مملكة يشوف ورقه ويختار وحدة من الخمس أكلات، وكل أكلة مرة بمملكته. يعني ٢٠ أكلة، والأعلى نقاط يفوز.</p>
    <ul className="space-y-1">
      {CONTRACTS.map((c) => (
        <li key={c}>
          {CONTRACT_ICON[c]} <b>{CONTRACT_NAMES[c]}:</b> {CONTRACT_NOTE[c]}
        </li>
      ))}
    </ul>
    <p>
      <b>اللعب:</b> لازم تلحق الشكل، وأكبر ورقة منه تاكل (الآص أكبر شي). بالملك ما تفتح بكوبة، وبالديناري ما تفتح بدينار، إلا لو ما عندك غيرها. ولو ما عندك الشكل ومعك الملك لازم ترميه.
    </p>
    <p>
      <b>الدبل:</b> اللي معه الملك أو بنت يقدر يدبّلها: لو أكلها غيره عليه الضعف وصاحبها ياخذ نصه موجب.
    </p>
    <p>
      <b>التركس:</b> تبدأ الأعمدة من الولد، وكل مرة تنزّل ورقة جنب العمود أو ولد جديد. لو ما عندك شي ينحط يصير باص.
    </p>
    <p>
      <b>تلعب الورقة:</b> ضغطتين عليها، أو اضغطها وبعدين «العب»، أو اسحبها لفوق.
    </p>
    <button type="button" onClick={onClose} className="mt-2 w-full rounded-full bg-[#D4AF37] py-2.5 font-black text-[#1A1206]">
      فهمت
    </button>
  </div>
);

/* ------------------------------------------------------------------ */
/* الانتظار والدعوات                                                     */
/* ------------------------------------------------------------------ */

const TableSetup: React.FC<{ me: Member | undefined; uid: string; members: Member[]; onClose: () => void }> = ({ me, uid, members, onClose }) => {
  const [teams, setTeams] = useState(true);
  const [pick, setPick] = useState<string[]>(['', '', '']);
  const [level, setLevel] = useState<BotLevel>(savedLevel);
  const pool = members.filter((m) => m.uid !== uid && m.approvalStatus === 'approved');
  // others[0] = يمينك، others[1] = قدامك (شريكك بالفرق)، others[2] = يسارك
  const slots = teams
    ? [
        { k: 1, label: 'معك (شريكك، قدامك)' },
        { k: 0, label: 'ضدك (يمينك)' },
        { k: 2, label: 'ضدك (يسارك)' },
      ]
    : [
        { k: 0, label: 'يمينك' },
        { k: 1, label: 'قدامك' },
        { k: 2, label: 'يسارك' },
      ];
  const send = () => {
    const toPick = (u: string) => {
      const m = pool.find((x) => x.uid === u);
      return m ? { uid: m.uid, name: m.displayName, avatarKey: m.avatarKey || '' } : null;
    };
    if (openTable({ uid, name: me?.displayName || 'المضيف', avatarKey: me?.avatarKey || '' }, teams, pick.map(toPick), level)) onClose();
  };
  const someone = pick.some(Boolean);
  return (
    <div className="space-y-3 rounded-3xl border border-[#D4AF37]/40 bg-[#140A06] p-4">
      <div className="flex items-center justify-between">
        <div className="text-base font-black text-[#F3D98B]">طاولة تركس جديدة</div>
        <button type="button" onClick={onClose} aria-label="سكّر" className="rounded-full bg-white/5 p-1.5">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {[true, false].map((t) => (
          <button key={String(t)} type="button" onClick={() => setTeams(t)} className={`rounded-2xl py-2 text-sm font-black ${teams === t ? 'bg-[#D4AF37] text-[#1A1206]' : 'bg-white/5 text-[#E8DAC6]'}`}>
            {t ? 'اثنين ضد اثنين' : 'فردي'}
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
      {pick.some((p) => !p) && <LevelPicker value={level} onChange={setLevel} />}
      <button type="button" disabled={!someone} onClick={send} className="w-full rounded-full bg-[#D4AF37] py-2.5 font-black text-[#1A1206] disabled:opacity-40">
        ارسل الدعوات
      </button>
      {!someone && <p className="text-center text-[11px] text-[#8E7963]">اختر واحد من الربع على الأقل (ضد الكمبيوتر بس من تحت)</p>}
    </div>
  );
};

/** الكراسي بالانتظار: أنت تحت، واللي قدامك شريكك (بالفرق). المضيف ينقل ويسوي قرعة. */
const SeatTable: React.FC<{ v: TableView; uid: string; members: Member[] }> = ({ v, uid, members }) => {
  const host = v.host === uid;
  const meIdx = Math.max(0, v.seats.findIndex((x) => x.uid === uid));
  const [pickU, setPickU] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [nowT, setNowT] = useState(Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNowT(Date.now()), 500);
    return () => window.clearInterval(t);
  }, []);
  const firstSeen = useRef(new Map<string, number>());
  const live = v.swaps.filter((x) => {
    const k = `${x.from}>${x.to}:${x.at}`;
    if (!firstSeen.current.has(k)) firstSeen.current.set(k, Date.now());
    return nowT - (firstSeen.current.get(k) as number) < 15_000;
  });
  const incoming = live.find((x) => x.to === uid);
  const [spin, setSpin] = useState(false);
  const lastShuffle = useRef(v.shuffledAt);
  useEffect(() => {
    if (v.shuffledAt && v.shuffledAt !== lastShuffle.current) {
      lastShuffle.current = v.shuffledAt;
      setSpin(true);
      handSfx.shuffle();
      const t = window.setTimeout(() => setSpin(false), 1100);
      return () => window.clearTimeout(t);
    }
  }, [v.shuffledAt]);
  useEffect(() => {
    if (!note) return;
    const t = window.setTimeout(() => setNote(null), 2500);
    return () => window.clearTimeout(t);
  }, [note]);
  const seatedHuman = (i: number) => !!v.seats[i].uid && (v.seats[i].status === 'host' || v.seats[i].status === 'in');
  const iAmIn = seatedHuman(meIdx) || v.seats[meIdx]?.status === 'invited';
  const tap = (i: number) => {
    unlockAudio();
    const x = v.seats[i];
    if (host) {
      if (pickU) {
        if (x.uid !== pickU) moveSeat(v.id, i, pickU);
        setPickU(null);
        return;
      }
      if (x.uid && x.uid !== uid && (x.status === 'in' || x.status === 'invited')) {
        setPickU(x.uid);
        setNote(`اختر الكرسي اللي ينتقل له ${x.name}`);
        return;
      }
      if (i !== meIdx) moveSeat(v.id, i);
      return;
    }
    if (!iAmIn || i === meIdx) return;
    if (seatedHuman(i)) {
      requestSwap(v.id, i);
      setNote(`طلبت من ${x.name} تتبادلون`);
    } else moveSeat(v.id, i);
  };
  const POS = ['left-1/2 bottom-1 -translate-x-1/2', 'right-1 top-1/2 -translate-y-1/2', 'left-1/2 top-1 -translate-x-1/2', 'left-1 top-1/2 -translate-y-1/2'];
  return (
    <div className="space-y-2">
      <style>{`@keyframes seat-spin { 0% { transform: rotate(0) scale(1) } 50% { transform: rotate(540deg) scale(.7) } 100% { transform: rotate(720deg) scale(1) } } .seat-spin { animation: seat-spin 1s cubic-bezier(.4,0,.2,1) }`}</style>
      <div className="relative mx-auto aspect-square w-full max-w-[300px]">
        <div className="absolute inset-[22%] rounded-[28%] border-4 border-[#5A3A1C] bg-[radial-gradient(circle_at_50%_40%,#1E6B42,#0B3A22)] shadow-[inset_0_0_30px_rgba(0,0,0,.5)]">
          <div className="absolute inset-0 flex items-center justify-center text-center text-[10px] font-bold leading-tight text-white/45">
            {v.teams ? (
              <>
                شريكك
                <br />
                اللي قدامك
              </>
            ) : (
              'كل واحد لحاله'
            )}
          </div>
        </div>
        {[0, 1, 2, 3].map((k) => {
          const i = (meIdx + k) % 4;
          const x = v.seats[i];
          const human = !!x.uid && x.status !== 'declined' && x.status !== 'left' && x.status !== 'bot';
          const m = x.uid ? members.find((mm) => mm.uid === x.uid) : undefined;
          const ring = v.teams ? TEAM_RING[k % 2] : '#D4AF37';
          const picked = pickU && x.uid === pickU;
          return (
            <button key={k} type="button" onClick={() => tap(i)} disabled={!(host || (iAmIn && k !== 0))} className={`absolute ${POS[k]} flex w-[33%] flex-col items-center gap-0.5`}>
              <div
                className={`relative rounded-full p-[3px] transition ${spin ? 'seat-spin' : ''} ${picked ? 'hand-pulse' : ''}`}
                style={{ background: ring, boxShadow: picked ? '0 0 0 3px #fff' : x.uid === incoming?.from ? '0 0 0 3px #FFB347' : undefined }}
              >
                {human ? (
                  <div className={x.status === 'invited' ? 'opacity-45' : ''}>
                    <FaceCircle uid={x.uid as string} avatarKey={m?.avatarKey || x.avatarKey} name={x.name} size={50} />
                  </div>
                ) : (
                  <div className="flex h-[50px] w-[50px] items-center justify-center rounded-full bg-[#10202E] text-[#BFE0FA]">
                    <Robot weight="duotone" className="h-6 w-6" />
                  </div>
                )}
              </div>
              <div className="max-w-full truncate text-[12px] font-black">{x.uid === uid ? 'أنت' : human ? x.name : 'فاضي'}</div>
              <div className={`text-[9.5px] font-bold ${x.status === 'in' || x.status === 'host' ? 'text-[#9BE3A9]' : 'text-[#B9A590]'}`}>{human ? STATUS_TEXT[x.status] : 'كمبيوتر · اضغط تقعد'}</div>
            </button>
          );
        })}
      </div>
      {v.teams && (
        <div className="flex items-center justify-center gap-3 text-[10.5px] font-bold">
          <span className="flex items-center gap-1">
            <i className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: TEAM_RING[0] }} /> فريقك
          </span>
          <span className="flex items-center gap-1">
            <i className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: TEAM_RING[1] }} /> الخصم
          </span>
        </div>
      )}
      {incoming && (
        <div className="hand-pop rounded-2xl border border-[#FFB347]/60 bg-[#3A2208] p-2.5">
          <div className="mb-2 text-center text-[13px] font-black">{v.seats.find((x) => x.uid === incoming.from)?.name} يبي يتبادل معك المكان</div>
          <div className="flex gap-2">
            <button type="button" onClick={() => answerSwap(v.id, incoming.from, true)} className="flex-1 rounded-full bg-[#D4AF37] py-2 text-sm font-black text-[#1A1206]">
              قبول
            </button>
            <button type="button" onClick={() => answerSwap(v.id, incoming.from, false)} className="flex-1 rounded-full bg-white/10 py-2 text-sm font-bold">
              لا
            </button>
          </div>
        </div>
      )}
      {note && <div className="text-center text-[11px] font-bold text-[#E8DAC6]">{note}</div>}
      <p className="text-center text-[10.5px] text-[#B9A590]">
        {host ? 'اضغط كرسي فاضي تنتقل له. تبي تنقل أحد؟ اضغط وجهه وبعدين الكرسي.' : 'اضغط كرسي فاضي تنتقل له، أو كرسي أحد تطلب تتبادلون.'}
      </p>
      {host && (
        <button type="button" onClick={() => shuffleSeats(v.id)} className="w-full rounded-full border border-[#D4AF37]/50 bg-[#D4AF37]/10 py-2 text-sm font-black text-[#F3D98B]">
          🎲 قرعة على الكراسي
        </button>
      )}
    </div>
  );
};

const WaitingRoom: React.FC<{ v: TableView; uid: string; members: Member[] }> = ({ v, uid, members }) => {
  const [nowT, setNowT] = useState(Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNowT(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const host = v.host === uid;
  const mine = v.seats.find((s) => s.uid === uid);
  const leftSec = Math.max(0, Math.ceil((v.createdAt + 60_000 - nowT) / 1000));
  const hostName = (v.seats.find((x) => x.uid === v.host) ?? v.seats[0]).name;
  return (
    <div className="space-y-3 rounded-3xl border border-[#46A758]/50 bg-[#0E1A12] p-4">
      <div className="flex items-center justify-between">
        <div className="text-base font-black text-[#B8F0C3]">طاولة {hostName}</div>
        <span className="text-xs text-[#E8DAC6]">{v.teams ? 'اثنين ضد اثنين' : 'فردي'}</span>
      </div>
      <SeatTable v={v} uid={uid} members={members} />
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
          <p className="text-center text-sm font-bold text-[#E8DAC6]">ننتظر {hostName} يبدأ…</p>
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

export const TrixGame: React.FC<{ uid: string; members: Member[]; onBack: () => void; openTableId?: string | null }> = ({ uid, members, onBack, openTableId = null }) => {
  const [game, setGame] = useState<GameState | null>(null);
  const [level, setLevel] = useState<BotLevel>(savedLevel);
  const [teams, setTeams] = useState(true);
  const [saved, setSaved] = useState<GameState | null>(() => loadSaved());
  const [setup, setSetup] = useState(false);
  const [away, setAwayState] = useState<string | null>(() => {
    try {
      return sessionStorage.getItem('alemara:trix:away');
    } catch {
      return null;
    }
  });
  const setAway = (id: string | null) => {
    setAwayState(id);
    try {
      if (id) sessionStorage.setItem('alemara:trix:away', id);
      else sessionStorage.removeItem('alemara:trix:away');
    } catch {
      /* ignore */
    }
  };
  const meMember = members.find((m) => m.uid === uid);
  const myName = meMember?.displayName || 'أنت';
  const snap = useTrixOnline();
  const v = snap.view;
  const pushed = useRef<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [confirmEnd, setConfirmEnd] = useState(false);

  useEffect(() => {
    trixOnlineStart();
    refreshOnline();
  }, [openTableId]);
  useEffect(() => {
    if (!snap.err || Date.now() - snap.err.at > 4000) return;
    setErr(snap.err.msg);
    handSfx.error();
    const t = window.setTimeout(() => setErr(null), 3500);
    return () => window.clearTimeout(t);
  }, [snap.err]);
  useEffect(() => {
    if (v && v.host === uid && v.phase === 'lobby' && pushed.current !== v.id && Date.now() - v.createdAt < 20_000) {
      pushed.current = v.id;
      pushInvites(v, myName);
    }
  }, [v, uid, myName]);

  const seated = !!v && v.me >= 0 && (v.seats[v.me].status === 'host' || v.seats[v.me].status === 'in');
  const atTable = !!v && seated && (v.phase === 'play' || v.phase === 'done') && !!v.game && away !== v.id;
  const voice = useTableVoice(v?.id ?? null, uid, atTable && v?.phase === 'play');

  if (atTable && v && v.game) {
    return (
      <TrixTable
        key={v.id}
        initial={viewToState(v.game)}
        me={v.me}
        uid={uid}
        members={members}
        onExit={() => setAway(v.id)}
        remote={{
          view: v,
          at: snap.at,
          send: (a) => {
            const g = viewToState(v.game!);
            if (a.t === 'play' && !legalPlays(g, v.me).includes(a.card)) return;
            sendAct(v.id, a);
          },
          back: () => setAway(v.id),
          leave: () => {
            leaveTable(v.id);
            setAway(v.id);
          },
          say: (k, text) => sayOnline(v.id, k, text),
          lastSay: snap.say,
          voice,
          again:
            v.host === uid
              ? () => {
                  const hi = Math.max(0, v.seats.findIndex((x) => x.uid === uid));
                  const others = [1, 2, 3]
                    .map((k) => v.seats[(hi + k) % 4])
                    .map((x) => (x.uid && (x.status === 'in' || x.status === 'host') ? { uid: x.uid, name: x.name, avatarKey: x.avatarKey } : null));
                  if (openTable({ uid, name: meMember?.displayName || 'المضيف', avatarKey: meMember?.avatarKey || '' }, v.teams, others, v.level ?? 'mid')) setAway(null);
                }
              : undefined,
        }}
      />
    );
  }

  const start = (withTeams: boolean) => {
    unlockAudio();
    const seats = [
      { name: myName, uid, bot: false },
      { name: 'كمبيوتر ١', uid: null, bot: true },
      { name: withTeams ? 'كمبيوتر (معك)' : 'كمبيوتر ٢', uid: null, bot: true },
      { name: withTeams ? 'كمبيوتر ٢' : 'كمبيوتر ٣', uid: null, bot: true },
    ];
    const seed = (Date.now() ^ Math.floor(Math.random() * 1e9)) >>> 0;
    setGame(newGame({ seats, seed, teams: withTeams, level }));
  };

  if (game) {
    return (
      <TrixTable
        key={game.seed}
        initial={game}
        me={0}
        uid={uid}
        members={members}
        onExit={(st) => {
          setSaved(st ?? loadSaved());
          setGame(null);
        }}
        onAgain={() => {
          save(null);
          start(game.teams);
        }}
      />
    );
  }

  const liveMine = v && v.phase !== 'done' && v.me >= 0 && v.seats[v.me].status !== 'declined' && v.seats[v.me].status !== 'left';
  const myOwn = !!v && v.phase === 'play' && v.host === uid;

  return (
    <div className="space-y-3" dir="rtl">
      <div className="flex items-center gap-2">
        <button type="button" onClick={onBack} className="rounded-full bg-white/5 p-2" aria-label="رجوع">
          <ArrowRight className="h-5 w-5 text-[#F3D98B]" />
        </button>
        <h1 className="font-display text-xl font-extrabold text-[#F3D98B]">تركس</h1>
      </div>
      <img src="/trix/card.webp" alt="" className="block aspect-[16/9] w-full rounded-3xl object-cover" />
      <p className="text-xs leading-relaxed text-[#E8DAC6]">أربع ممالك وخمس أكلات: ملك الكبة، والبنات، والديناري، واللطوش، والتركس. فردي أو اثنين ضد اثنين، مع الدبل. والأعلى نقاط يفوز.</p>

      {err && <div className="rounded-2xl bg-[#7A1E12]/90 px-4 py-2 text-center text-sm font-bold">{err}</div>}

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
          <div className="text-sm font-black text-[#B8F0C3]">{v.host === uid ? 'ارجع لطاولتك' : `ارجع لطاولة ${(v.seats.find((x) => x.uid === v.host) ?? v.seats[0]).name}`}</div>
          <div className="text-xs text-[#E8DAC6]">
            اللعب شغال · الأكلة {ar(Math.min(DEALS, (v.game?.history.length ?? 0) + 1))} من {ar(DEALS)}
          </div>
        </button>
      )}
      {myOwn && v && (
        <div className="rounded-3xl border border-[#7A1E12]/70 bg-[#7A1E12]/15 p-3">
          {!seated && <div className="mb-2 text-center text-xs text-[#E8DAC6]">طاولتك للحين شغالة عند الباقين</div>}
          {confirmEnd ? (
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  endTable(v.id);
                  setConfirmEnd(false);
                }}
                className="flex-1 rounded-full bg-[#9C2B1C] py-2 text-sm font-black"
              >
                إيه، أنهها عند الكل
              </button>
              <button type="button" onClick={() => setConfirmEnd(false)} className="flex-1 rounded-full bg-white/10 py-2 text-sm font-bold">
                لا
              </button>
            </div>
          ) : (
            <button type="button" onClick={() => setConfirmEnd(true)} className="w-full rounded-full bg-[#7A1E12] py-2 text-sm font-black">
              إنهاء الطاولة
            </button>
          )}
          {confirmEnd && <div className="mt-1.5 text-center text-[11px] text-[#FF9C8F]">تنتهي عند الكل، وما تنحسب نقاط لأحد</div>}
        </div>
      )}
      {!liveMine && !myOwn && !setup && (
        <button
          type="button"
          disabled={!!snap.busy}
          onClick={() => setSetup(true)}
          className="w-full rounded-3xl border border-[#D4AF37]/60 bg-[#D4AF37]/10 p-4 text-right disabled:opacity-50"
        >
          <div className="text-base font-black text-[#F3D98B]">طاولة تركس مع الربع</div>
          <div className="text-xs text-[#E8DAC6]">{snap.busy ? 'فيه طاولة شغالة الحين، انتظرها تخلص' : 'اعزم الشباب، والكرسي الفاضي يقعد فيه كمبيوتر'}</div>
        </button>
      )}
      {!liveMine && !myOwn && setup && <TableSetup me={meMember} uid={uid} members={members} onClose={() => setSetup(false)} />}

      {saved && saved.phase !== 'over' && (
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              save(null);
              setSaved(null);
            }}
            className="absolute left-2 top-2 z-10 rounded-full bg-black/50 p-1.5"
            aria-label="امسح اللعبة"
          >
            <X className="h-4 w-4" />
          </button>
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
              {saved.teams ? 'اثنين ضد اثنين' : 'فردي'} · الأكلة {ar(Math.min(DEALS, saved.history.length + 1))} من {ar(DEALS)} · نقاطك {ar(shownScores(saved)[0])}
            </div>
          </button>
        </div>
      )}
      <div className="rounded-3xl border border-[#D4AF37]/30 bg-[#140A06] p-3 space-y-3">
        <div className="text-sm font-black text-[#F3D98B]">ضد الكمبيوتر</div>
        <div className="grid grid-cols-2 gap-2">
          {[true, false].map((t) => (
            <button key={String(t)} type="button" onClick={() => setTeams(t)} className={`rounded-2xl py-2 text-sm font-black ${teams === t ? 'bg-[#D4AF37] text-[#1A1206]' : 'bg-white/5 text-[#E8DAC6]'}`}>
              {t ? 'اثنين ضد اثنين' : 'فردي'}
            </button>
          ))}
        </div>
        <LevelPicker value={level} onChange={setLevel} />
        <button type="button" onClick={() => start(teams)} className="w-full rounded-full bg-[#D4AF37] py-2.5 font-black text-[#1A1206]">
          ابدأ ضد الكمبيوتر
        </button>
        <p className="text-center text-[10.5px] text-[#B9A590]">{teams ? 'أنت وكمبيوتر معك (قدامك) ضد كمبيوترين' : 'أنت ضد ثلاث كمبيوترات، كل واحد لحاله'}</p>
      </div>
    </div>
  );
};

export default TrixGame;
