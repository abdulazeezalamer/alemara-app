import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Microphone, MicrophoneSlash, Robot, SortAscending, SpeakerHigh, SpeakerSimpleHigh, SpeakerSimpleSlash, SpeakerSlash, X } from '@phosphor-icons/react';
import { useTableVoice, type TableVoice } from './tableVoice';
import { TRACKS, playMusic, savedTrack, stopMusic, type TrackId } from './music';
import { FaceCircle } from '../../components/FaceCircle';
import type { Member } from '../../types/diwaniya';
import { recordGameResult } from '../gameStats';
import { buzz, settings, unlockAudio } from '../plot4/sfx';
import { handSfx } from './sfx';
import { PHRASE_VOICE, playVoice, preloadVoices } from './voiceLines';
import { FX_DUR, HandFx, preloadFx } from './HandFx';
import {
  QUICK_PHRASES, answer, endTable, handOnlineStart, leaveTable, openTable, pushInvites, refresh as refreshOnline, say as sayOnline,
  sendAct, startTable, useHandOnline, viewToState, moveSeat, requestSwap, answerSwap, shuffleSeats, type TableView,
} from './online';
import { CORNER_W, HandCard, cardLabel } from './HandCard';
import {
  apply, asMeld, bestPartition, botTurn, cardPoints, classifyOut, trimOne, extendMeld, isJoker, isRed, meldPoints, newGame, openNeed, partnerOf, rankOf, suitOf, swapJoker, teamOf, winners,
  FINISH_NAMES, FINISH_RANK, OPEN_MIN, ROUNDS, TURN_MS, type Action, type BotLevel, type Card, type FinishKind, type GameState, type Meld, type Tone,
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

/** بير باليد مرتب: السلسلة تصاعدي والجوكر بمكانه، والثلاثي بالأشكال والجوكر آخر شي */
function canonGroup(g: Card[]): Card[] {
  const m = asMeld(g);
  if (!m) return g;
  if (m.kind === 'run') return m.cards;
  return [...g.filter((c) => !isJoker(c)).sort((a, b) => suitOf(a) - suitOf(b)), ...g.filter(isJoker)];
}

/** مستوى الكمبيوتر (محفوظ بالجوال) */
const LEVEL_KEY = 'alemara:hand:level';
const LEVELS: { k: BotLevel; label: string; note: string }[] = [
  { k: 'easy', label: 'سهل', note: 'يغفل ويبطّي' },
  { k: 'mid', label: 'وسط', note: 'مثل واحد من الربع' },
  { k: 'hard', label: 'صعب', note: 'ما يفوته شي' },
];
export function savedLevel(): BotLevel {
  try {
    const v = localStorage.getItem(LEVEL_KEY);
    return v === 'easy' || v === 'hard' || v === 'mid' ? v : 'mid';
  } catch {
    return 'mid';
  }
}
export const LevelPicker: React.FC<{ value: BotLevel; onChange: (v: BotLevel) => void }> = ({ value, onChange }) => (
  <div>
    <div className="mb-1 text-xs font-bold text-[#B9A590]">مستوى الكمبيوتر</div>
    <div className="grid grid-cols-3 gap-1.5">
      {LEVELS.map((l) => (
        <button
          key={l.k}
          type="button"
          onClick={() => {
            try {
              localStorage.setItem(LEVEL_KEY, l.k);
            } catch {
              /* ignore */
            }
            onChange(l.k);
          }}
          className={`rounded-2xl px-1 py-1.5 leading-tight ${value === l.k ? 'bg-[#D4AF37] text-[#1A1206]' : 'bg-white/5 text-[#E8DAC6]'}`}
        >
          <div className="text-sm font-black">{l.label}</div>
          <div className="text-[9.5px] font-bold opacity-75">{l.note}</div>
        </button>
      ))}
    </div>
  </div>
);

/** تجربة المشرف: يد جاهزة للأجكري أو الأمكري (أنت تبدأ بـ١٥ ورقة) */
type Practice = 'ajkari' | 'amkari' | 'color' | 'three' | 'tarda';
function rigPractice(st0: GameState, kind: Practice): GameState {
  const st = JSON.parse(JSON.stringify(st0)) as GameState;
  const pool = [...st.seats.flatMap((x) => x.hand), ...st.stock];
  const take = (pred: (c: Card) => boolean) => {
    const i = pool.findIndex(pred);
    return i < 0 ? null : pool.splice(i, 1)[0];
  };
  const run = (su: number, a: number, b: number) => Array.from({ length: b - a + 1 }, (_, k) => [a + k, su] as [number, number]);
  // الأشكال: 0 سبيت، 1 كوبة، 2 دينار، 3 سينك
  const RED: [number, number][] = [...run(1, 1, 4), ...run(2, 6, 8), ...run(1, 9, 11), ...run(2, 11, 13)];
  const want: [number, number][] =
    kind === 'color'
      ? [...RED, [5, 1], [2, 2]] // ١٤ سلاسل حمرا + ٢ دينار للنار
      : kind === 'three'
        ? RED // ١٣ + الجوكرين
        : kind === 'tarda'
          ? [...run(1, 1, 8), ...run(1, 9, 11), ...run(1, 5, 7), [12, 1]] // كله كوبة (الثانية من الدست الثاني)
          : [[2, 0], [3, 0], [4, 0], [7, 1], [8, 1], [9, 1], [10, 2], [11, 2], [12, 2], [13, 2], [6, 0], [6, 1], [6, 3], ...(kind === 'ajkari' ? ([[5, 0]] as [number, number][]) : [])];
  const mine: Card[] = [];
  for (const [r, su] of want) {
    const c = take((x) => !isJoker(x) && rankOf(x) === r && suitOf(x) === su);
    if (c !== null) mine.push(c);
  }
  for (let j = 0; j < (kind === 'amkari' || kind === 'three' ? 2 : kind === 'ajkari' ? 1 : 0); j += 1) {
    const c = take(isJoker);
    if (c !== null) mine.push(c);
  }
  const sizes = st.seats.map((x) => x.hand.length);
  st.seats[st.starter].hand = mine;
  st.seats.forEach((x, i) => {
    if (i !== st.starter) x.hand = pool.splice(0, sizes[i]);
  });
  st.stock = pool;
  st.practice = true;
  return st;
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

export function useBoxWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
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
export const SeatFace: React.FC<{ seat: { bot: boolean }; member?: Member; size: number; turnLeft: number | null; talking?: boolean; micOff?: boolean }> = ({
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
  // ورقه المقلوب مفرود مثل المروحة ورا صورته، والعدد عليه
  const fan = Math.min(n, 9);
  const size = vertical ? 44 : 48;
  return (
    <div className="flex flex-col items-center">
      <div className="relative" style={{ width: size + 46, height: size + 6 }}>
        {/* المروحة تطلع من ورا الصورة لفوق اليمين */}
        <div className="pointer-events-none absolute" style={{ left: size * 0.62, top: -size * 0.3 }}>
          {Array.from({ length: fan }, (_, k) => {
            const a = fan > 1 ? -26 + (k * 70) / (fan - 1) : 10;
            return (
              <HandCard
                key={k}
                faceDown
                w={26}
                className="absolute"
                style={{ left: 0, top: 0, transformOrigin: '50% 115%', transform: `rotate(${a}deg)` }}
              />
            );
          })}
          <span className="absolute left-[20px] top-[24px] z-10 rounded-full bg-black/85 px-1.5 text-[10px] font-black leading-[16px] text-white">{ar(n)}</span>
        </div>
        <div className="absolute left-0 top-[3px]">
          <SeatFace seat={s} member={member} size={size} turnLeft={turnLeft} talking={talking} micOff={micOff} />
        </div>
      </div>
      <div className="-mt-1 flex max-w-[112px] items-center gap-1 rounded-full border border-white/40 bg-black/70 px-2 py-[1px] text-[11px] font-extrabold text-[#F7EBD3]">
        <span className="truncate">{s.name}</span>
        {partner && <span className="shrink-0 text-[9px] text-[#F3D98B]">معك</span>}
        {s.opened && <span className="shrink-0 text-[9px] text-[#9BE3A9]">نازل</span>}
      </div>
      {note && <div className="mt-0.5 text-center text-[9.5px] font-bold text-[#BFE0FA]">{note}</div>}
    </div>
  );
};

/** بير على الطاولة (ورق صغير متداخل). */
const MeldView: React.FC<{
  m: Meld;
  mine: boolean;
  ownerName: string;
  onTap?: () => void;
  armed: boolean;
  w?: number;
  /** أعرض شي يقدر ياخذه (الجنبين ضيقين): يتراكب أكثر، ولو ما كفى ينقسم صفين */
  maxW?: number;
  /** مسكة تكبّر */
  onZoom?: (m: Meld | null) => void;
}> = ({ m, mine, ownerName, onTap, armed, w = 28, maxW, onZoom }) => {
  // الثلاثي يطلع مرتب بالأشكال (السلسلة مرتبة أصلاً من المحرك)
  const shown = m.kind === 'set' ? canonGroup(m.cards) : m.cards;
  const n = shown.length;
  // الزاوية كبيرة أصلاً (CORNER_W)، فيكفي يبين منها هي
  const cs = 1;
  const minStep = w * (CORNER_W + 0.05);
  const room = (maxW ?? Infinity) - 8;
  // كم ورقة تكفي بالصف لو تراكبت لين تبين الزاوية بس
  const fit = Math.max(3, Math.floor((room - w) / minStep) + 1);
  const lines = n > fit ? 2 : 1;
  const perLine = Math.ceil(n / lines);
  const step = perLine > 1 ? Math.min(w * 0.56, Math.max(minStep, (room - w) / (perLine - 1))) : 0;
  const lineH = w * 1.5;
  const lineGap = w * 0.55;
  const press = useRef<{ t: number; fired: boolean } | null>(null);
  const endPress = () => {
    if (press.current) window.clearTimeout(press.current.t);
    if (press.current?.fired) onZoom?.(null);
  };
  return (
    <button
      type="button"
      onClick={() => {
        const fired = press.current?.fired;
        press.current = null;
        if (!fired) onTap?.();
      }}
      onPointerDown={() => {
        if (!onZoom) return;
        const st = { t: 0, fired: false };
        st.t = window.setTimeout(() => {
          st.fired = true;
          onZoom(m);
        }, 380);
        press.current = st;
      }}
      onPointerUp={endPress}
      onPointerCancel={endPress}
      onPointerLeave={endPress}
      onContextMenu={(e) => e.preventDefault()}
      data-meld={m.id}
      className={`hand-pop relative shrink-0 select-none rounded-lg p-1 pb-3 text-right transition ${armed ? 'hand-pulse bg-[#6FE0A0]/20 ring-2 ring-[#6FE0A0]' : ''}`}
      style={{ WebkitTouchCallout: 'none' }}
      aria-label={`بير ${ownerName}`}
    >
      <div className="relative" dir="ltr" style={{ width: w + (perLine - 1) * step, height: lineH + (lines - 1) * lineGap }}>
        {shown.map((c, k) => {
          const line = Math.floor(k / perLine);
          const col = k % perLine;
          return <HandCard key={c} card={c} w={w} cornerScale={cs} className="absolute" style={{ left: col * step, top: line * lineGap }} />;
        })}
      </div>
      <span
        className={`absolute bottom-0 left-1 right-1 truncate text-center text-[8.5px] font-bold ${mine ? 'text-[#F3D98B]' : 'text-[#BFD8EA]'}`}
      >
        {ar(meldPoints(m))}
      </span>
    </button>
  );
};

/* ------------------------------------------------------------------ */
/* يدي: صفين، سحب للترتيب، ضغطة للاختيار، والبيرات المركّبة تتحوّط        */
/* ------------------------------------------------------------------ */

/** ألوان البيرات (علامة الزاوية والإطار) */
const GROUP_COLORS = ['#F3D98B', '#6FE0A0', '#7CC4FF', '#FF9C8F', '#D9A6FF', '#FFC46B'];

/** كم ورقة بالصف الواحد (يتراكب أكثر كل ما زاد، والزاوية تبقى باينة) */
export const ROW_MAX = 11;
export type Rows = [Card[], Card[]];
/** آخر ورقة نزّلها اللاعب، وجنب أي ورقة نزلها (عشان لو التقسيمتين نفس العدد، تروح لقصده) */
export type DropHint = { card: Card; anchor: Card | null } | null;

/** أول الدور أو بعد الترتيب: تقريباً نص فوق ونص تحت، بدون ما ينقسم بير بين الصفين */
export function splitRows(cards: Card[]): Rows {
  const n = cards.length;
  const half = Math.min(ROW_MAX, Math.ceil(n / 2));
  // حدود البيرات بالترتيب (لو كله صف واحد)
  const inside = new Set<number>();
  let i = 0;
  for (const g of partitionRow(cards)) {
    const st = cards.indexOf(g[0], i);
    for (let k = st + 1; k < st + g.length; k += 1) inside.add(k);
    i = st + g.length;
  }
  // أقرب قطع للنص ما يقع داخل بير، وكل صف ما يزيد عن ١١
  let cut = half;
  for (let d = 0; d <= n; d += 1) {
    const cands = [half - d, half + d].filter((c) => c >= Math.max(0, n - ROW_MAX) && c <= Math.min(ROW_MAX, n));
    const ok = cands.find((c) => !inside.has(c));
    if (ok !== undefined) {
      cut = ok;
      break;
    }
  }
  return [cards.slice(0, cut), cards.slice(cut)];
}

/**
 * بيرات صف واحد: الورق المتجاور اللي يكوّن بير (٣ أو أكثر).
 * نختار التقسيمة اللي تدخّل أكثر ورق ببيرات (مو أطول بير من اليسار)، وبعدها الأقل بيرات،
 * وبعدها اللي الورقة اللي نزلتها توه مع الورقة اللي نزلتها جنبها.
 */
export function partitionRow(row: Card[], hint: DropHint = null): Card[][] {
  const n = row.length;
  const best: { s: number; g: [number, number][] }[] = new Array(n + 1);
  best[n] = { s: 0, g: [] };
  for (let i = n - 1; i >= 0; i -= 1) {
    let b = { s: best[i + 1].s, g: best[i + 1].g };
    for (let j = i + 3; j <= n; j += 1) {
      const seg = row.slice(i, j);
      if (!asMeld(seg)) continue;
      let sc = (j - i) * 100 - 2 + best[j].s;
      if (hint && hint.anchor !== null && seg.includes(hint.card) && seg.includes(hint.anchor)) sc += 1;
      if (sc > b.s) b = { s: sc, g: [[i, j], ...best[j].g] };
    }
    best[i] = b;
  }
  return best[0].g.map(([i, j]) => row.slice(i, j));
}

/** البيرات من الصفين (كل صف لحاله: البير ما يكمل من صف للثاني) */
export function groupsFromRows(rows: Rows, hint: DropHint = null): Card[][] {
  return [...partitionRow(rows[0], hint), ...partitionRow(rows[1], hint)];
}

const groupKey = (g: Card[]) => g.slice().sort((x, y) => x - y).join('-');

const MyHand: React.FC<{
  rows: Rows;
  groups: Card[][];
  selected: Set<Card>;
  /** ورقة السحب (ضو يدور حولها لين تلمسها): وردي من الكومة، برتقالي من النار */
  glow: Map<Card, 'draw' | 'fire'>;
  onToggle: (c: Card) => void;
  /** نزّلت الورقة بالصف r قبل الورقة رقم idx (من غير الورقة نفسها)، وجنب anchor */
  onMove: (c: Card, r: 0 | 1, idx: number, anchor: Card | null) => void;
  onTouch: (c: Card) => void;
  /** سحب ورقة وحطها على بير بالطاولة = تحشية */
  onDropMeld?: (c: Card, meldId: number) => void;
  onDragCard?: (c: Card | null) => void;
  /** ضغطتين سريعات على الورقة = للنار */
  onDouble?: (c: Card) => void;
  /** سحبها ونزّلها فوق النار */
  onDropFire?: (c: Card) => void;
  onOverFire?: (on: boolean) => void;
}> = ({ rows, groups, selected, glow, onToggle, onMove, onTouch, onDropMeld, onDragCard, onDouble, onDropFire, onOverFire }) => {
  const [box, W] = useBoxWidth<HTMLDivElement>();
  const w = Math.max(48, Math.min(84, W / 5.2));
  const h = w * 1.5;
  const GAP = Math.max(5, w * 0.1);
  const rowY = [0, h * 0.56];

  const groupOf = new Map<Card, number>();
  groups.forEach((g, gi) => g.forEach((c) => groupOf.set(c, gi)));

  // أماكن الورق: كل صف لحاله، وبين البيرات فراغ صغير
  const pos = new Map<Card, { x: number; y: number; row: 0 | 1 }>();
  const frames: Array<{ gi: number; x: number; y: number; wd: number }> = [];
  const steps: number[] = [0, 0];
  rows.forEach((row, r) => {
    const segs: Card[][] = [];
    for (let i = 0; i < row.length; ) {
      const gi = groupOf.get(row[i]);
      const len = gi !== undefined && groups[gi][0] === row[i] ? groups[gi].length : 1;
      segs.push(row.slice(i, i + len));
      i += len;
    }
    const cnt = row.length;
    if (!cnt) return;
    const gaps = Math.max(0, segs.length - 1) * GAP;
    const step = cnt > 1 ? Math.min(w * 0.74, (W - w - gaps) / (cnt - 1)) : 0;
    steps[r] = step;
    const total = w + step * (cnt - 1) + gaps;
    let x = (W - total) / 2;
    segs.forEach((sg, si) => {
      const x0 = x;
      sg.forEach((c, k) => {
        pos.set(c, { x, y: rowY[r], row: r as 0 | 1 });
        if (k < sg.length - 1) x += step;
      });
      const gi = groupOf.get(sg[0]);
      const lastInRow = si === segs.length - 1;
      if (gi !== undefined && sg.length > 1) frames.push({ gi, x: x0, y: rowY[r], wd: x - x0 + (lastInRow ? w : Math.min(w, step + GAP / 2)) });
      if (si < segs.length - 1) x += step + GAP;
    });
  });

  // بير جديد انركّب: لمعة وصوت (بعد ما تشيل إصبعك بس، لأن الورق ما يتحرك وأنت ساحب)
  const known = useRef<Set<string> | null>(null);
  const [shine, setShine] = useState<Set<string>>(new Set());
  const keys = groups.map(groupKey);
  useEffect(() => {
    const prev = known.current;
    known.current = new Set(keys);
    if (!prev) return;
    const fresh2 = keys.filter((k) => !prev.has(k));
    if (!fresh2.length) return;
    handSfx.meld();
    setShine(new Set(fresh2));
    const t = window.setTimeout(() => setShine(new Set()), 1300);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys.join('|')]);

  const drag = useRef<{ card: Card; x0: number; y0: number; moved: boolean; id: number } | null>(null);
  const lastTap = useRef<{ card: Card; at: number } | null>(null);
  const overFireRef = useRef(false);
  const [dragP, setDragP] = useState<{ card: Card; x: number; y: number } | null>(null);
  /** وين بتنزل: الصف، وقبل أي ورقة، ومكان الخط الذهبي، والورقة اللي جنبها */
  type Target = { row: 0 | 1; idx: number; x: number; anchor: Card | null; full: boolean };
  const [target, setTarget] = useState<Target | null>(null);

  const findTarget = (x: number, y: number, c: Card): Target => {
    const row: 0 | 1 = y < rowY[1] + h * 0.22 ? 0 : 1;
    const others = rows[row].filter((k) => k !== c);
    const full = others.length >= ROW_MAX && !rows[row].includes(c);
    // قبل أول ورقة نصها بعد الإصبع
    const step = Math.max(steps[row], w * 0.3);
    let idx = others.length;
    for (let i = 0; i < others.length; i += 1) {
      const p = pos.get(others[i]);
      if (!p) continue;
      const mid = p.x + Math.min(w, step) / 2;
      if (x < mid) {
        idx = i;
        break;
      }
    }
    const left = idx > 0 ? others[idx - 1] : null;
    const right = idx < others.length ? others[idx] : null;
    const pl = left ? pos.get(left) : null;
    const pr = right ? pos.get(right) : null;
    const lx = pr ? pr.x - 2 : pl ? pl.x + Math.min(w, step) + 2 : W / 2;
    // الورقة اللي جنبها: الأقرب للإصبع
    let anchor: Card | null = left ?? right;
    if (pl && pr) anchor = Math.abs(x - (pl.x + Math.min(w, step) / 2)) <= Math.abs(x - (pr.x + Math.min(w, step) / 2)) ? left : right;
    return { row, idx, x: lx, anchor, full };
  };

  const down = (e: React.PointerEvent, c: Card) => {
    drag.current = { card: c, x0: e.clientX, y0: e.clientY, moved: false, id: e.pointerId };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    if (glow.has(c)) onTouch(c);
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    if (!d.moved && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 9) return;
    if (!d.moved) onDragCard?.(d.card);
    d.moved = true;
    const rect = box.current!.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    setDragP({ card: d.card, x, y });
    // طالع فوق اليد (رايح للطاولة): ما فيه مكان باليد
    setTarget(y < -20 ? null : findTarget(x, y, d.card));
    const fire = y < -20 && document.elementsFromPoint(e.clientX, e.clientY).some((n) => (n as HTMLElement).getAttribute?.('aria-label') === 'النار');
    if (fire !== overFireRef.current) {
      overFireRef.current = fire;
      onOverFire?.(fire);
    }
  };
  const up = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    const t = target;
    setDragP(null);
    setTarget(null);
    if (d.moved) onDragCard?.(null);
    if (!d.moved) {
      // ضغطتين سريعات على نفس الورقة: للنار
      const now = Date.now();
      if (lastTap.current && lastTap.current.card === d.card && now - lastTap.current.at < 330 && onDouble) {
        lastTap.current = null;
        onDouble(d.card);
        return;
      }
      lastTap.current = { card: d.card, at: now };
      onToggle(d.card);
      return;
    }
    if (overFireRef.current) {
      overFireRef.current = false;
      onOverFire?.(false);
      onDropFire?.(d.card);
      return;
    }
    // انحط على بير بالطاولة؟
    const el = document.elementsFromPoint(e.clientX, e.clientY).find((n) => (n as HTMLElement).dataset?.meld);
    if (el && onDropMeld) {
      onDropMeld(d.card, Number((el as HTMLElement).dataset.meld));
      return;
    }
    if (t) onMove(d.card, t.row, t.idx, t.anchor);
  };

  const all = [...rows[0], ...rows[1]];
  return (
    <div ref={box} className="relative w-full touch-none" style={{ height: rowY[1] + h + 14 }} dir="ltr">
      {all.map((c) => {
        const sel = selected.has(c);
        const dragging = dragP?.card === c;
        const p = pos.get(c) || { x: 0, y: 0, row: 0 };
        const k = rows[p.row].indexOf(c);
        const gi = groupOf.get(c);
        const g = glow.get(c);
        return (
          <div
            key={c}
            onPointerDown={(e) => down(e, c)}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={up}
            className="absolute"
            style={{
              left: dragging ? dragP!.x - w / 2 : p.x,
              top: dragging ? dragP!.y - h * 0.95 : p.y + (sel ? 0 : 12),
              zIndex: dragging ? 60 : p.row * 20 + k,
              transition: dragging ? 'none' : 'left .22s cubic-bezier(.2,.8,.3,1), top .2s ease',
              filter: dragging ? 'drop-shadow(0 10px 14px rgba(0,0,0,.55))' : undefined,
              transform: dragging ? 'scale(1.06) rotate(-3deg)' : undefined,
            }}
          >
            {g && (
              <span className="pointer-events-none absolute -inset-[4px] overflow-hidden" style={{ borderRadius: w * 0.11 }}>
                <span className={`hand-runner ${g === 'fire' ? 'hand-runner-fire' : ''}`} />
              </span>
            )}
            <HandCard card={c} w={w} selected={sel} />
            {gi !== undefined && (
              <span
                className="pointer-events-none absolute left-0 top-0"
                style={{
                  width: 0,
                  height: 0,
                  borderTop: `${w * 0.2}px solid ${GROUP_COLORS[gi % GROUP_COLORS.length]}`,
                  borderRight: `${w * 0.2}px solid transparent`,
                  borderTopLeftRadius: w * 0.08,
                }}
              />
            )}
          </div>
        );
      })}
      {/* إطار كل بير مركّب (فوق الورق، ما يمسك اللمس) */}
      {frames.map((f) => {
        const color = GROUP_COLORS[f.gi % GROUP_COLORS.length];
        const shining = shine.has(keys[f.gi]);
        return (
          <div
            key={keys[f.gi]}
            className={`pointer-events-none absolute rounded-[10px] ${shining ? 'hand-meld-new' : ''}`}
            style={{
              left: f.x - 3,
              top: f.y + 12 - 3,
              width: f.wd + 6,
              height: h + 6,
              border: `2px solid ${color}`,
              boxShadow: `0 0 10px ${color}88, inset 0 0 8px ${color}44`,
              zIndex: f.y > 0 ? 39 : 19,
              opacity: dragP ? 0.55 : 1,
              transition: 'opacity .15s',
            }}
          >
            <span className="hand-shine absolute inset-0 overflow-hidden rounded-[8px]" />
          </div>
        );
      })}
      {/* الخط الذهبي: وين بتنزل الورقة */}
      {target && (
        <div
          className="pointer-events-none absolute rounded-full"
          style={{
            left: target.x - 2,
            top: rowY[target.row] + 8,
            width: 4,
            height: target.row === 0 ? rowY[1] + 2 : h,
            zIndex: 61,
            background: target.full ? '#FF6B5A' : '#F3D98B',
            boxShadow: `0 0 10px ${target.full ? '#FF6B5A' : '#F3D98B'}`,
          }}
        />
      )}
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* الطاولة                                                              */
/* ------------------------------------------------------------------ */

type Sheet = null | 'scores' | 'leave' | 'take' | 'lay' | 'say' | 'finish' | 'help' | 'music';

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
  say: (k: number, text?: string) => void;
  lastSay: { from: string; k: number; text?: string; at: number } | null;
  voice: TableVoice;
  /** المضيف بعد ما تخلص: طاولة جديدة بنفس الفرق والكراسي */
  again?: () => void;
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
  const [rows, setRows] = useState<Rows>(() => splitRows(sortCards(initial.seats[me].hand, 'suit')));
  const [dropHint, setDropHint] = useState<DropHint>(null);
  const [sortBy, setSortBy] = useState<'suit' | 'rank'>('suit');
  const [selected, setSelected] = useState<Set<Card>>(new Set());
  const [toast, setToast] = useState<{ text: string; bad: boolean; id: number } | null>(null);
  const [banner, setBanner] = useState<{ text: string; kind: FinishKind; tone: Tone | null; id: number } | null>(null);
  /** «ادعس» تتكلم والمؤثر لسا ما بدأ (عشان ورقة النتيجة ما تطلع بينهم) */
  const [fxWait, setFxWait] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => preloadFx(), []);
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

  /* الموسيقى: تكمّل اللي اختاره آخر مرة (أول لمسة، عشان الجوال يسمح بالصوت) */
  const [track, setTrack] = useState<TrackId>(() => savedTrack());
  const musicOn = useRef(false);
  useEffect(() => {
    const start = () => {
      if (musicOn.current) return;
      musicOn.current = true;
      if (track !== 'off') playMusic(track);
    };
    window.addEventListener('pointerdown', start, { once: true });
    return () => {
      window.removeEventListener('pointerdown', start);
      stopMusic();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const pickTrack = (id: TrackId) => {
    unlockAudio();
    musicOn.current = true;
    setTrack(id);
    playMusic(id);
  };

  /* الشرح يطلع لحاله أول مرة */
  useEffect(() => {
    try {
      if (!localStorage.getItem(HELP_KEY)) {
        localStorage.setItem(HELP_KEY, '1');
        setSheet('help');
      }
    } catch {
      /* ignore */
    }
  }, []);

  /* حفظ اللعبة بالجوال (تكمّلها بعدين) */
  useEffect(() => {
    if (!remote && !st.practice) save(st.phase === 'over' ? null : st);
  }, [st, remote]);

  /* يدي: نحافظ على ترتيبي، والجديد يجي آخر شي */
  const lastRound = useRef(st.round);
  useEffect(() => {
    if (lastRound.current !== st.round) {
      lastRound.current = st.round;
      setRows(splitRows(sortCards(myHand, sortBy)));
      setDropHint(null);
      setFresh(null);
      setSelected(new Set());
      return;
    }
    setRows((prev) => {
      const inHand = new Set(myHand);
      const keep: Rows = [prev[0].filter((c) => inHand.has(c)), prev[1].filter((c) => inHand.has(c))];
      const had = new Set([...keep[0], ...keep[1]]);
      const add = myHand.filter((c) => !had.has(c));
      // الورقة اللي سحبتها توه: ضو يدور حولها، وتروح آخر الصف اللي ورقه أقل
      if (add.length === 1 && had.size) setFresh(add[0]);
      for (const c of add) {
        const r = keep[0].length <= keep[1].length ? 0 : 1;
        (keep[r].length < ROW_MAX ? keep[r] : keep[1 - r]).push(c);
      }
      return keep;
    });
    setSelected((prev) => new Set([...prev].filter((c) => myHand.includes(c))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myHand.join(','), st.round]);

  /* الساعة */
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(t);
  }, []);
  /** آخر دور شفناه: «دورك يالحبيب» بس لو الدور جاني من غيري بنفس الجولة (مو أول اللعبة) */
  const prevTurn = useRef<{ turn: number; round: number } | null>(null);
  useEffect(() => preloadVoices(), []);
  useEffect(() => {
    turnStart.current = Date.now();
    turnNo.current += 1;
    setAutoMe(false);
    const prev = prevTurn.current;
    prevTurn.current = { turn: st.turn, round: st.round };
    if (st.phase === 'play' && st.turn === me) {
      if (prev && prev.round === st.round && prev.turn !== me) {
        playVoice('turn', 0.15);
        buzz(40);
      } else handSfx.myTurn();
    }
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
      setSheet((x) => (x === 'take' || x === 'lay' || x === 'finish' ? null : x));
      setSelected(new Set());
      return;
    }
    if (left <= 0) {
      setAutoMe(true);
      setSheet((x) => (x === 'take' || x === 'lay' || x === 'finish' ? null : x));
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
        // سحب من النار: «أوخذ يا ماخوذ» عند الكل (غير اللي سحب)
        if (e.from === 'fire' && e.seat !== me) playVoice('okhith', 0.15);
        if (e.from === 'fire' && e.seat !== me && e.card !== undefined) say(`${nm(e.seat)} سحب من النار ${cardLabel(e.card)}`);
        break;
      case 'untake':
        handSfx.draw();
        if (e.seat !== me) say(`${nm(e.seat)} رجّع ورقة النار`);
        break;
      case 'lay':
        handSfx.lay();
        // الخصم نزل أول مرة: «اردححح» (يسمعها اللي ضده بس)
        if (e.opened && teamOf(st, e.seat) !== teamOf(st, me)) playVoice('radh', 0.4);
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
      const who = h.finisher === me ? 'أنت' : st.seats[h.finisher].name;
      // «ادعس!» أول، وبعدها بثانية المؤثر وأصواته
      playVoice('daes');
      setFxWait(true);
      const item = { text: who, kind: h.kind, tone: h.tone ?? null, id: Date.now() };
      window.setTimeout(() => {
        setBanner(item);
        setFxWait(false);
      }, 950);
    }
    prevHist.current = st.history.length;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st.seq, st.round, st.history.length]);
  useEffect(() => {
    if (!banner) return;
    // احتياط لو المؤثر ما خلص لحاله
    const t = window.setTimeout(() => setBanner(null), (FX_DUR[banner.kind] + 1.5) * 1000);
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
    if (!plan.current || plan.current.key !== key) plan.current = { key, acts: botTurn(st, seat, seat === me ? 'mid' : st.botLevel ?? 'hard'), i: 0 };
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
      seat === me
        ? first
          ? 300
          : 650
        : first
          ? { easy: 1800, mid: 1300, hard: 900 }[st.botLevel ?? 'hard'] + Math.random() * 600
          : { easy: 1000, mid: 850, hard: 650 }[st.botLevel ?? 'hard'] + Math.random() * 280
    );
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st.seq, st.turn, st.phase, st.round, autoMe, remote]);

  /* اختيار وتجهيز */
  const toggle = (c: Card) => {
    unlockAudio();
    handSfx.select();
    // ورقة وحدة بس: الثانية تبدّل الأولى، ونفس الورقة تنزلها
    setSelected((prev) => (prev.has(c) ? new Set() : new Set([c])));
  };
  const sel = [...selected].filter((c) => myHand.includes(c));
  const opened = st.seats[me].opened;
  const drew = st.ts.drew;

  /* البيرات اللي ركّبها بترتيبه، ومجموعها، ووش باقي برّه */
  const handRows = useMemo((): Rows => {
    const inHand = new Set(myHand);
    return [rows[0].filter((c) => inHand.has(c)), rows[1].filter((c) => inHand.has(c))];
  }, [rows, myHand]);
  const groups = useMemo(() => groupsFromRows(handRows, dropHint), [handRows, dropHint]);
  /** نزّلت ورقة بيدك: تقعد وين حطيتها، ولو ركبت مع بير جديد يترتب هالبير بس (مرة وحدة) */
  const moveCard = (c: Card, r: 0 | 1, idx: number, anchor: Card | null) => {
    const next: Rows = [handRows[0].filter((x) => x !== c), handRows[1].filter((x) => x !== c)];
    if (next[r].length >= ROW_MAX) {
      say('الصف تعبى (١١ ورقة)، حطها بالصف الثاني', true);
      return;
    }
    next[r].splice(Math.min(idx, next[r].length), 0, c);
    const h2: DropHint = { card: c, anchor };
    const before = groups.find((g) => g.includes(c));
    const after = groupsFromRows(next, h2).find((g) => g.includes(c));
    if (after && (!before || groupKey(before) !== groupKey(after))) {
      const row = next[r];
      const start = row.indexOf(after[0]);
      canonGroup(after).forEach((x, k) => {
        row[start + k] = x;
      });
    }
    setDropHint(h2);
    setRows(next);
  };
  const glow = useMemo(() => {
    const m = new Map<Card, 'draw' | 'fire'>();
    if (fresh !== null && myHand.includes(fresh)) m.set(fresh, st.ts.took === fresh ? 'fire' : 'draw');
    return m;
  }, [fresh, myHand, st.ts.took]);
  const groupPts = groups.reduce((x, g) => x + meldPoints(asMeld(g)!), 0);
  const inGroup = new Set(groups.flat());
  const leftover = myHand.filter((c) => !inGroup.has(c));
  /**
   * يخلّص بضغطة؟ هند / أجكري / أمكري (ما نزل قبل)، أو خالصة (نازل).
   * لو كل الورق دخل بيرات وما بقى شي للنار: نشيل ورقة من طرف سلسلة طويلة أو من رباعي (الجوكر أول = أجكري)،
   * ولو ما ضبط نجرب تقسيمة ثانية للورق (مثل ورق عزيز ١٦ ديسمبر: ٢♠ لين ٧♠، فتروح ٧♠ للنار).
   */
  const basePlan = useMemo((): { melds: Card[][]; discard: Card[] } | null => {
    if (!groups.length) return null;
    if (leftover.length === 1) return { melds: groups, discard: leftover };
    if (leftover.length === 2 && leftover.every(isJoker) && !opened) return { melds: groups, discard: leftover };
    if (leftover.length === 0) {
      const t = trimOne(groups);
      if (t) {
        const keep = new Set(t.flat());
        return { melds: t, discard: myHand.filter((c) => !keep.has(c)) };
      }
      const bp = bestPartition(myHand, { keep: 1 });
      if (bp.covered === myHand.length - 1) {
        const used = new Set(bp.melds.flat());
        return { melds: bp.melds, discard: myHand.filter((c) => !used.has(c)) };
      }
    }
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups, leftover.join(','), opened, myHand.join(',')]);
  /** أكبر تخليصة ممكنة بورقك (أمكري، بعدها أجكري) حتى لو ترتيبك ما بيّنها، وتلميح لو قريب */
  /**
   * أكبر تخليصة ممكنة بورقك حتى لو ترتيبك ما بيّنها: طردة، ثلاث جواكر، أمكري، أجكري (بالجوكر أو باللون).
   * ونلمّح لو قريب من وحدة منها.
   */
  type Plan = { melds: Card[][]; discard: Card[] };
  const jokerPlan = useMemo((): { plan: Plan | null; near: null | 'ajkari' | 'amkari' | 'color' | 'tarda' } => {
    if (opened || myHand.length < 4) return { plan: null, near: null };
    const jk = myHand.filter(isJoker);
    const nat = myHand.filter((c) => !isJoker(c));
    const kindOf = (pl: Plan) => classifyOut(pl.melds.map((m) => asMeld(m)!), pl.discard, true).kind;
    let best: Plan | null = null;
    const consider = (pl: Plan) => {
      if (!best || FINISH_RANK[kindOf(pl)] > FINISH_RANK[kindOf(best)]) best = pl;
    };
    // باللون أو النقشة: كل الورق العادي من لون واحد، وكله سلاسل
    const oneColor = nat.length > 0 && nat.every((c) => isRed(c) === isRed(nat[0]));
    const oneSuit = oneColor && nat.every((c) => suitOf(c) === suitOf(nat[0]));
    if (oneColor) {
      const tries: Card[][] = [...(jk.length === 2 ? [jk] : []), ...jk.map((j) => [j]), ...nat.map((c) => [c])];
      for (const d of tries) {
        const rest = myHand.filter((c) => !d.includes(c));
        const p = bestPartition(rest, { keep: 0, runsOnly: true });
        if (p.melds.length && p.covered === rest.length) consider({ melds: p.melds, discard: d });
      }
    }
    // بالجوكر (أي بيرات)
    if (jk.length === 2) {
      const p = bestPartition(nat, { keep: 0 });
      if (p.melds.length && p.covered === nat.length) consider({ melds: p.melds, discard: jk });
    }
    if (jk.length) {
      const rest = myHand.filter((c) => c !== jk[0]);
      const p = bestPartition(rest, { keep: 0 });
      if (p.melds.length && p.covered === rest.length) consider({ melds: p.melds, discard: [jk[0]] });
    }
    // الهند العادية نخليها لترتيبك (basePlan)، هنا بس اللي فوقها
    const found = best as Plan | null;
    if (found && FINISH_RANK[kindOf(found)] >= FINISH_RANK.ajkari) return { plan: found, near: null };
    // قريب؟
    if (oneColor) {
      const miss = nat.length - bestPartition(nat, { keep: 0, runsOnly: true }).covered;
      if (miss <= 2) return { plan: null, near: oneSuit ? 'tarda' : 'color' };
    }
    if (jk.length) {
      const rest = jk.length === 2 ? nat : myHand.filter((c) => c !== jk[0]);
      const miss = rest.length - bestPartition(rest, { keep: 0 }).covered;
      if (miss <= 2) return { plan: null, near: jk.length === 2 ? 'amkari' : 'ajkari' };
    }
    return { plan: null, near: null };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened, myHand.join(',')]);
  const finishPlan = jokerPlan.plan ?? basePlan;
  const finishInfo = !finishPlan
    ? null
    : opened
      ? finishPlan.discard.length === 1
        ? { kind: 'khalsa' as FinishKind, tone: null }
        : null
      : classifyOut(finishPlan.melds.map((m) => asMeld(m)!), finishPlan.discard, true);
  const finishKind: FinishKind | null = finishInfo?.kind ?? null;
  const FINISH_BTN: Record<FinishKind, string> = {
    hand: 'هند 🔥',
    ajkari: 'أجكري 🔥🔥',
    amkari: 'أمكري 🔥🔥🔥',
    three: 'ثلاث جواكر 🃏🃏🃏',
    tarda: 'طردة ⚡',
    khalsa: 'خلّص ✓',
  };
  const canAct = myTurn && !autoMe && !remoteAuto;
  const [chosen, setChosen] = useState<Set<string>>(new Set());

  /** زر «انزل»: لو يقدر يخلّص يفتح التأكيد، وإلا يفتح اختيار البيرات */
  const mainBtn = () => {
    unlockAudio();
    if (!myTurn) return say('مو دورك');
    if (autoMe || remoteAuto) return;
    if (!drew) return say('اسحب أول، من الكومة أو النار');
    if (!groups.length && !finishKind) return say('رتّب ورقك: حط البير جنب بعض لين يتحوّط', true);
    if (finishKind) {
      const r = apply(stRef.current, me, { t: 'out', melds: finishPlan!.melds, discard: finishPlan!.discard });
      if (typeof r === 'string') return say(r, true);
      setSheet('finish');
      return;
    }
    setChosen(new Set(groups.map(groupKey)));
    setSheet('lay');
  };
  /** كم لازم أنزل: ٧٥، أو أكثر من آخر نزول بهالدور */
  const need = openNeed(st);
  const chosenGroups = groups.filter((g) => chosen.has(groupKey(g)));
  const chosenPts = chosenGroups.reduce((x, g) => x + meldPoints(asMeld(g)!), 0);
  const chosenLeaves = myHand.length - chosenGroups.reduce((x, g) => x + g.length, 0);
  const layReady = chosenGroups.length > 0 && chosenLeaves >= 1 && (opened || chosenPts >= need);
  const confirmLay = () => {
    if (!layReady) return;
    setSheet(null);
    if (act(me, { t: 'lay', melds: chosenGroups })) setSelected(new Set());
  };
  const confirmFinish = () => {
    setSheet(null);
    if (finishPlan && act(me, { t: 'out', melds: finishPlan.melds, discard: finishPlan.discard })) setSelected(new Set());
  };
  const discard = (c?: Card) => {
    const card = c ?? sel[0];
    if (card === undefined) return say('اختر ورقة ترميها', true);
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
  /** تحشية: ورقة (أو المختارة) على بير بالطاولة، ولو ما ركبت والبير فيه جوكر يحاول يسحبه */
  const tapMeld = (m: Meld, given?: Card[]) => {
    unlockAudio();
    const cards = given ?? sel;
    if (!cards.length) return say('اختر ورقة من يدك، أو اسحبها على البير');
    if (!myTurn) return say('مو دورك');
    if (!drew) return say('اسحب أول، من الكومة أو النار');
    if (!opened) return say('انزل أول عشان تحشّي', true);
    const r = apply(stRef.current, me, { t: 'add', meld: m.id, cards });
    if (typeof r !== 'string') {
      act(me, { t: 'add', meld: m.id, cards });
      setSelected(new Set());
      return;
    }
    if (m.cards.some(isJoker) && !cards.some(isJoker)) {
      const r2 = apply(stRef.current, me, { t: 'swap', meld: m.id, cards });
      if (typeof r2 !== 'string') {
        act(me, { t: 'swap', meld: m.id, cards });
        setSelected(new Set());
        return;
      }
      if (cards.length === 1) {
        const pr = pairFor(m, cards[0]);
        if (pr) return setPair({ meld: m.id, ...pr });
      }
      return say(m.owner === me || m.kind === 'set' || cards.length > 1 ? r2 : r, true);
    }
    // ورقة وحدة ما ركبت لحالها: لو بيدك ورقة ثانية تكمّلها (سلسلة)، نسألك
    if (cards.length === 1) {
      const pr = pairFor(m, cards[0]);
      if (pr) return setPair({ meld: m.id, ...pr });
    }
    say(r, true);
  };
  /**
   * ورقة وحدة على بير ما تركب لحالها: ندوّر بيدك على ورقة ثانية تكمّلها.
   * بالثلاثي اللي فيه جوكر: الشكلين الناقصين مع بعض (قانون عزيز). وبالسلسلة: الورقة اللي بالنص.
   */
  const pairFor = (m: Meld, c: Card): { cards: Card[]; t: 'add' | 'swap' } | null => {
    const cur = stRef.current;
    for (const o of cur.seats[me].hand) {
      if (o === c) continue;
      const two = [c, o];
      if (typeof apply(cur, me, { t: 'add', meld: m.id, cards: two }) !== 'string') return { cards: two, t: 'add' };
      if (m.owner !== me && m.cards.some(isJoker) && !isJoker(o) && typeof apply(cur, me, { t: 'swap', meld: m.id, cards: two }) !== 'string')
        return { cards: two, t: 'swap' };
    }
    return null;
  };
  const [pair, setPair] = useState<{ meld: number; cards: Card[]; t: 'add' | 'swap' } | null>(null);
  const [dragCard, setDragCard] = useState<Card | null>(null);
  /** مسكة على بير بالطاولة: يطلع كبير لين تشيل إصبعك */
  const [zoomMeld, setZoomMeld] = useState<Meld | null>(null);
  const tableW = typeof window !== 'undefined' ? window.innerWidth : 390;
  const [sayText, setSayText] = useState('');
  const dropOnMeld = (c: Card, id: number) => {
    const m = stRef.current.melds.find((x) => x.id === id);
    if (!m) return;
    tapMeld(m, selected.has(c) ? sel : [c]);
  };
  // أول مرة يجي دورك ويسحب: نعلّمه الطرق الجديدة للرمي (مرة وحدة بس)
  useEffect(() => {
    if (!myTurn || !drew) return;
    try {
      if (localStorage.getItem('alemara:hand:tip:throw')) return;
      localStorage.setItem('alemara:hand:tip:throw', '1');
    } catch {
      return;
    }
    say('ضغطتين على الورقة، أو اسحبها للنار = ترميها 🔥');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myTurn, drew]);
  /** رمي للنار: ضغطتين سريعات على الورقة، أو سحبها فوق النار */
  const [overFire, setOverFire] = useState(false);
  const throwCard = (c: Card) => {
    unlockAudio();
    if (!myTurn) return say('مو دورك');
    if (!drew) return say('اسحب أول، من الكومة أو النار');
    discard(c);
  };
  /** البير يقبل الورق المختار (أو اللي أسحبه)؟ يلمع */
  const probe = dragCard !== null ? (selected.has(dragCard) ? sel : [dragCard]) : sel;
  const accepts = (m: Meld) =>
    canAct &&
    drew &&
    opened &&
    probe.length > 0 &&
    (!!extendMeld(m, probe) ||
      (m.owner !== me && m.cards.some(isJoker) && !probe.some(isJoker) && !!swapJoker(m, probe)) ||
      (dragCard !== null && probe.length === 1 && !!pairFor(m, probe[0])));
  const resort = () => {
    const by = sortBy === 'suit' ? 'rank' : 'suit';
    setSortBy(by);
    setRows(splitRows(sortCards(myHand, by)));
    setDropHint(null);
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

  const hint = !myTurn
    ? st.phase === 'play'
      ? `دور ${st.seats[st.turn].name}…`
      : ''
    : autoMe || remoteAuto
      ? 'الكمبيوتر يلعب عنك…'
      : !drew
        ? 'اسحب من الكومة، أو خذ ورقة النار'
        : finishKind
          ? `ورقك كامل! اضغط «${FINISH_BTN[finishKind]}»`
          : 'انزل، أو حشّ على الطاولة، أو ارمِ ورقة للنار';

  const lastSay = remote?.lastSay;
  const sayBubble =
    lastSay && now - lastSay.at < 4500 && (QUICK_PHRASES[lastSay.k] || lastSay.text)
      ? { ...lastSay, name: lastSay.from === uid ? 'أنت' : remote?.view.seats.find((x) => x.uid === lastSay.from)?.name || '' }
      : null;
  useEffect(() => {
    if (!lastSay || Date.now() - lastSay.at >= 1500) return;
    // العبارة اللي لها صوت يسمعها الكل (حتى اللي قالها)، والباقي «تك» للي ما قالها
    const v = lastSay.k >= 0 ? PHRASE_VOICE[lastSay.k] : undefined;
    if (v) playVoice(v);
    else if (lastSay.from !== uid) handSfx.select();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastSay?.at]);
  const myMelds = (m: Meld) => teamOf(st, m.owner) === myTeam;
  const acrossSeat = seatAt(st.players === 4 ? 2 : 1);
  const meldsOf = (seat: number) => st.melds.filter((m) => m.owner === seat);
  /** بيرات لاعب قدامه: صف (فوق وتحت) أو عمود (الجنب) */
  const meldZone = ({ ms, w, column, label, maxW }: { ms: Meld[]; w: number; column?: boolean; label?: string; maxW?: number }) =>
    ms.length ? (
      <div
        className={`flex shrink-0 justify-center gap-0.5 overflow-auto overscroll-contain ${column ? 'max-h-[34vh] flex-col items-center' : 'max-h-[19vh] flex-wrap content-start py-0.5'}`}
        dir="ltr"
      >
        {ms.map((m) => (
          <MeldView
            key={m.id}
            m={m}
            w={w}
            mine={myMelds(m)}
            ownerName={m.owner === me ? 'أنت' : st.seats[m.owner].name}
            armed={accepts(m)}
            onTap={() => tapMeld(m)}
            maxW={maxW}
            onZoom={setZoomMeld}
          />
        ))}
      </div>
    ) : label ? (
      <div className="py-2 text-center text-[11px] text-white/35">{label}</div>
    ) : null;

  return (
    <div ref={rootRef} className="fixed inset-0 z-[70] flex flex-col overflow-hidden bg-[#0B2A1C] text-[#F7EBD3]" dir="rtl" onPointerDown={unlockAudio}>
      <style>{`
        @keyframes hand-pulse { 0%,100% { opacity: 1 } 50% { opacity: .35 } }
        .hand-pulse { animation: hand-pulse 1.2s ease-in-out infinite }
        @keyframes hand-pop { from { transform: scale(.6); opacity: 0 } to { transform: scale(1); opacity: 1 } }
        .hand-pop { animation: hand-pop .28s cubic-bezier(.2,1.4,.5,1) }
        @keyframes hand-banner { 0% { transform: scale(.4) rotate(-6deg); opacity: 0 } 15% { transform: scale(1.12) rotate(2deg); opacity: 1 } 25% { transform: scale(1) rotate(0) } 85% { opacity: 1 } 100% { opacity: 0; transform: scale(1.05) } }
        .hand-banner { animation: hand-banner var(--d, 3.2s) ease forwards }
        @keyframes hand-run { to { transform: translate(-50%,-50%) rotate(360deg) } }
        .hand-runner { position: absolute; left: 50%; top: 50%; width: 300%; height: 300%; transform: translate(-50%,-50%); background: conic-gradient(from 0deg, transparent 0 62%, rgba(255,61,184,.25) 72%, #FF3DB8 86%, #fff 93%, transparent 96%); animation: hand-run 1.3s linear infinite }
        .hand-runner-fire { background: conic-gradient(from 0deg, transparent 0 62%, rgba(255,110,30,.25) 72%, #FF6A1A 86%, #FFF1B0 93%, transparent 96%) }
        @keyframes hand-quake { 0% { transform: none } 25% { transform: translateY(-9px) rotate(-3deg) } 55% { transform: translateY(3px) rotate(2deg) } 100% { transform: none } }
        .hand-quake [data-meld] { animation: hand-quake .38s cubic-bezier(.3,1.6,.5,1) }
        .hand-quake [data-meld]:nth-child(2n) { animation-duration: .44s; animation-direction: reverse }
        @keyframes hand-toast { from { transform: translateY(8px); opacity: 0 } to { transform: none; opacity: 1 } }
        .hand-toast { animation: hand-toast .2s ease }
        @keyframes hand-meld-new { 0% { transform: scale(1.08); opacity: 0 } 30% { transform: scale(1); opacity: 1 } }
        .hand-meld-new { animation: hand-meld-new .45s ease-out }
        @keyframes hand-shine { from { transform: translateX(-120%) } to { transform: translateX(220%) } }
        .hand-shine::after { content: ''; position: absolute; top: 0; bottom: 0; width: 40%; background: linear-gradient(100deg, transparent, rgba(255,255,255,.35), transparent); transform: translateX(-120%) }
        .hand-meld-new .hand-shine::after { animation: hand-shine 1.1s ease-out }
      `}</style>
      {/* أرضية غامقة، والطاولة الخضرا بالنص (تصميم عزيز، ١٧ ديسمبر) */}
      <div className="pointer-events-none absolute inset-0" style={{ background: 'radial-gradient(ellipse at 50% 42%, #2f2f2f 0%, #1c1c1c 55%, #101010 100%)' }} />
      <div
        className="absolute flex flex-col"
        style={{ top: 'max(8px, env(safe-area-inset-top))', bottom: 'max(6px, env(safe-area-inset-bottom))', left: 6, right: 6 }}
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

      {/* الطاولة: قدامي فوق، والخصمين يمين ويسار بالنص، وبيرات كل واحد قدامه */}
      <div className="relative z-10 mx-1 mb-2 mt-9 flex min-h-0 flex-1 flex-col px-2 pb-2">
        {/* الطاولة: صورة عزيز مقصوصة ٩ قطع (الزوايا ثابتة والباقي يتمدد) عشان تركب على أي جوال */}
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            borderStyle: 'solid',
            borderWidth: 58,
            borderColor: 'transparent',
            borderImage: 'url(/hand/felt.webp) 100 fill / 58px stretch',
            filter: 'drop-shadow(0 10px 18px rgba(0,0,0,.6))',
          }}
        />
        <div className="relative -mt-9 flex justify-center">
          <Opponent note={noteOf(acrossSeat)} {...voiceOf(acrossSeat)} st={st} i={acrossSeat} member={memberOf(acrossSeat)} turnLeft={turnFrac(acrossSeat)} partner={st.players === 4} />
        </div>
        <div className="relative flex min-h-0 flex-1 flex-col">
        {meldZone({ ms: meldsOf(acrossSeat), w: 42, maxW: tableW - 30 })}
        <div className="flex min-h-0 flex-1 items-center gap-1">
          {st.players === 4 && (
            <div className="flex w-[104px] shrink-0 flex-col items-center gap-1 self-stretch justify-center">
              <Opponent note={noteOf(seatAt(1))} {...voiceOf(seatAt(1))} st={st} i={seatAt(1)} member={memberOf(seatAt(1))} turnLeft={turnFrac(seatAt(1))} partner={false} vertical />
              {meldZone({ ms: meldsOf(seatAt(1)), w: 30, column: true, maxW: 100 })}
            </div>
          )}
          <div className="flex min-w-0 flex-1 items-center justify-center gap-5">
            <button type="button" onClick={tapStock} className="relative" aria-label="الكومة">
              <HandCard faceDown w={52} />
              <HandCard faceDown w={52} className="absolute -right-0.5 -top-0.5" />
              <span className="absolute -bottom-2 left-1/2 -translate-x-1/2 rounded-full bg-black/70 px-2 text-[11px] font-bold">{ar(st.stock.length)}</span>
              {myTurn && !drew && <span className="hand-pulse absolute -inset-1 rounded-lg ring-2 ring-[#F3D98B]" />}
            </button>
            <button type="button" onClick={tapFire} className="relative" aria-label="النار">
              {st.fire.length > 1 && <HandCard card={st.fire[st.fire.length - 2]} w={52} dim className="absolute left-1.5 top-1 rotate-6" />}
              {fireTop !== undefined ? (
                <HandCard key={`${fireTop}-${st.fire.length}`} card={fireTop} w={52} className="hand-pop relative" />
              ) : (
                <div className="flex h-[78px] w-[52px] items-center justify-center rounded-md border border-dashed border-white/30 text-[11px] text-white/50">النار</div>
              )}
              <span className="absolute -bottom-2 left-1/2 -translate-x-1/2 rounded-full bg-[#7A1E12]/90 px-2 text-[10px] font-bold">🔥 النار</span>
              {myTurn && drew && (sel.length === 1 || dragCard !== null) && (
                <span className={`absolute -inset-1 rounded-lg ring-2 ring-[#FF8A4C] ${overFire ? 'scale-110 bg-[#FF8A4C]/25 shadow-[0_0_24px_#FF8A4C]' : 'hand-pulse'} transition`} />
              )}
            </button>
          </div>
          {st.players === 4 && (
            <div className="flex w-[104px] shrink-0 flex-col items-center gap-1 self-stretch justify-center">
              <Opponent note={noteOf(seatAt(3))} {...voiceOf(seatAt(3))} st={st} i={seatAt(3)} member={memberOf(seatAt(3))} turnLeft={turnFrac(seatAt(3))} partner={false} vertical />
              {meldZone({ ms: meldsOf(seatAt(3)), w: 30, column: true, maxW: 100 })}
            </div>
          )}
        </div>
        {/* بيراتي قدامي */}
        {meldZone({ ms: meldsOf(me), w: 42, maxW: tableW - 30, label: st.melds.length ? undefined : 'محد نزّل للحين' })}
        </div>
      </div>

      {/* تحت: أنا */}
      <div className="relative z-10 px-0.5 pb-1">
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
          <button type="button" onClick={() => setSheet('help')} className="rounded-full bg-black/45 px-2.5 py-1.5 text-[12px] font-black" aria-label="كيف ألعب">
            ؟
          </button>
        </div>

        {/* شريط المجموع وزر «انزل» (يصير «هند» و«أجكري» و«أمكري» لما يكمل ورقك) */}
        <div className="mb-1 flex items-center gap-1.5">
          <div
            className={`shrink-0 rounded-2xl px-3 py-1.5 text-center leading-tight ${!opened && groupPts >= need ? 'bg-[#46A758]/30' : 'bg-black/45'}`}
          >
            <div className="text-[9.5px] text-white/60">المجموع</div>
            <div className={`text-[15px] font-black ${!opened && groupPts >= need ? 'text-[#B8F0C3]' : 'text-[#F3D98B]'}`}>
              {opened ? ar(groupPts) : `${ar(groupPts)} / ${ar(need)}`}
            </div>
            {!finishKind && jokerPlan.near && (
              <div className="hand-pulse text-[9px] font-black text-[#FFB347]">
                {{ amkari: 'قريب من الأمكري 🔥', ajkari: 'قريب من الأجكري 🔥', color: 'قريب من أجكري اللون 🔥', tarda: 'قريب من الطردة ⚡' }[jokerPlan.near]}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={mainBtn}
            className={`flex-1 rounded-2xl py-2.5 text-[16px] font-black shadow-lg transition ${
              canAct && drew
                ? finishKind
                  ? 'hand-pulse bg-gradient-to-b from-[#FFB347] to-[#E2572B] text-white'
                  : 'bg-gradient-to-b from-[#F3D98B] to-[#C9982E] text-[#1A1206]'
                : 'bg-[#C9982E]/35 text-[#1A1206]/60'
            }`}
          >
            {finishKind ? FINISH_BTN[finishKind] : 'انزل'}
            {canAct && !drew && <span className="block text-[10px] font-bold opacity-80">اسحب أول</span>}
          </button>
        </div>

        {canAct && drew && (sel.length > 0 || canUntake) && (
          <div className="mb-1 flex flex-wrap justify-center gap-1.5">
            {sel.length === 1 && (
              <button type="button" onClick={() => discard()} className="rounded-full bg-[#9C2B1C] px-3.5 py-1.5 text-[13px] font-extrabold shadow">
                ارمِ {cardLabel(sel[0])} 🔥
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
          rows={handRows}
          groups={groups}
          selected={selected}
          glow={glow}
          onToggle={toggle}
          onMove={moveCard}
          onTouch={() => setFresh(null)}
          onDropMeld={dropOnMeld}
          onDragCard={(c) => {
            setDragCard(c);
            if (c === null) setOverFire(false);
          }}
          onDouble={throwCard}
          onDropFire={throwCard}
          onOverFire={setOverFire}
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
            <span className="text-[14px] font-extrabold">{sayBubble.k >= 0 ? QUICK_PHRASES[sayBubble.k] : sayBubble.text}</span>
          </div>
        </div>
      )}

      {/* رسالة */}
      {toast && (
        <div key={toast.id} className="hand-toast pointer-events-none absolute inset-x-0 top-[42%] z-30 flex justify-center px-6">
          <div className={`rounded-2xl px-4 py-2 text-center text-[13px] font-bold shadow-xl ${toast.bad ? 'bg-[#7A1E12]/95' : 'bg-black/80'}`}>{toast.text}</div>
        </div>
      )}

      {/* ورقة وحدة ما تركب لحالها: نقترح الثانية من يدك */}
      {pair && (
        <div className="fixed inset-0 z-[75] flex items-end justify-center bg-black/50" onClick={() => setPair(null)}>
          <div className="hand-pop mb-6 w-[92%] max-w-[380px] rounded-3xl border border-[#F3D98B]/40 bg-[#1A140E] p-4 text-center" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 text-[15px] font-black text-[#F3D98B]">
              {pair.t === 'swap' ? 'تحطهم وتاخذ الجوكر؟' : 'تحطهم مع بعض؟'}
            </div>
            <div className="mb-4 flex justify-center gap-2" dir="ltr">
              {pair.cards.map((c) => (
                <HandCard key={c} card={c} w={58} />
              ))}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  const pr = pair;
                  setPair(null);
                  if (act(me, { t: pr.t, meld: pr.meld, cards: pr.cards })) setSelected(new Set());
                }}
                className="flex-1 rounded-full bg-[#D4AF37] py-2.5 font-black text-[#1A1206]"
              >
                إيه
              </button>
              <button type="button" onClick={() => setPair(null)} className="flex-1 rounded-full bg-white/10 py-2.5 font-bold">
                لا
              </button>
            </div>
          </div>
        </div>
      )}

      {zoomMeld && (
        <div className="pointer-events-none fixed inset-0 z-[80] flex items-center justify-center bg-black/55 px-3">
          <div className="hand-pop rounded-2xl border border-[#F3D98B]/50 bg-[#0E2A1C] p-3 text-center shadow-2xl">
            <div className="mb-1 text-[13px] font-black text-[#F3D98B]">
              بير {zoomMeld.owner === me ? 'أنت' : st.seats[zoomMeld.owner].name} · {ar(meldPoints(zoomMeld))}
            </div>
            <MeldView m={zoomMeld} mine={myMelds(zoomMeld)} ownerName="" armed={false} w={58} maxW={tableW - 48} />
          </div>
        </div>
      )}

      {/* فلان هنّد! (نار، انفجارات، ذهب، قصاصات) */}
      {banner && <HandFx key={banner.id} kind={banner.kind} tone={banner.tone} name={banner.text} root={rootRef.current} onDone={() => setBanner(null)} />}

      {/* نهاية الدور */}
      {(st.phase === 'roundEnd' || st.phase === 'over') && lastH && !banner && !fxWait && (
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
          onAgain={remote?.again}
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
                  : `لازم تنزل فيها هالدور (${ar(need)} وأكثر، والورقة تنحسب معك)، ولا ترجّعها وتسحب من الكومة.`}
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
      {sheet === 'lay' && (
        <Modal onClose={() => setSheet(null)}>
          <div className="text-center text-base font-extrabold">اختر البيرات اللي تنزّلها</div>
          <p className="mt-0.5 text-center text-[11px] text-[#E8DAC6]">اضغط على البير تختاره أو تشيله</p>
          <div className="mt-3 flex flex-wrap justify-center gap-2" dir="ltr">
            {groups.map((g, gi) => {
              const k = groupKey(g);
              const on = chosen.has(k);
              const color = GROUP_COLORS[gi % GROUP_COLORS.length];
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() =>
                    setChosen((p) => {
                      const n2 = new Set(p);
                      if (n2.has(k)) n2.delete(k);
                      else n2.add(k);
                      return n2;
                    })
                  }
                  className={`relative rounded-xl p-1.5 transition ${on ? '' : 'opacity-35'}`}
                  style={{ boxShadow: on ? `0 0 0 2px ${color}, 0 0 10px ${color}88` : undefined }}
                >
                  <div className="relative" style={{ width: 34 + (g.length - 1) * 16, height: 51 }}>
                    {g.map((c, j) => (
                      <HandCard key={c} card={c} w={34} className="absolute top-0" style={{ left: j * 16 }} />
                    ))}
                  </div>
                  <div className="mt-0.5 text-center text-[10px] font-bold text-[#F3D98B]">{ar(meldPoints(asMeld(g)!))}</div>
                </button>
              );
            })}
          </div>
          <div className={`mt-3 text-center text-lg font-black ${opened || chosenPts >= need ? 'text-[#B8F0C3]' : 'text-[#F3D98B]'}`}>
            {opened ? `المجموع ${ar(chosenPts)}` : `المجموع ${ar(chosenPts)} / ${ar(need)}`}
          </div>
          {!opened && chosenPts < need && <div className="text-center text-xs text-[#FF9C8F]">ناقصك {ar(need - chosenPts)}</div>}
          {chosenLeaves < 1 && <div className="text-center text-xs text-[#FF9C8F]">لازم تخلي ورقة للنار</div>}
          <div className="mt-3 flex gap-2">
            <button type="button" disabled={!layReady} onClick={confirmLay} className="flex-1 rounded-full bg-[#D4AF37] py-2.5 font-black text-[#1A1206] disabled:opacity-40">
              انزل
            </button>
            <button type="button" onClick={() => setSheet(null)} className="flex-1 rounded-full bg-white/10 py-2.5 font-bold">
              رجوع
            </button>
          </div>
        </Modal>
      )}
      {sheet === 'finish' && finishKind && (
        <Modal onClose={() => setSheet(null)}>
          <div className="text-center text-xl font-black text-[#FFB347]">
            {{ hand: 'تهنّد؟', ajkari: 'أجكري؟', amkari: 'أمكري؟', three: 'ثلاث جواكر؟', tarda: 'طردة؟', khalsa: 'تخلّص؟' }[finishKind]}
            {finishInfo?.tone && finishKind !== 'tarda' && <span className="ms-1 text-sm">{finishInfo.tone === 'red' ? '(باللون الأحمر)' : '(باللون الأسود)'}</span>}
          </div>
          <p className="mt-1 text-center text-xs text-[#E8DAC6]">
            {finishKind === 'khalsa'
              ? 'تنزّل بيراتك وترمي آخر ورقة، ويخلص الدور.'
              : 'ورقك كله ينكشف للكل، ويخلص الدور. بدون رقم وبدون نزول قبله.'}
          </p>
          <div className="mt-3 flex flex-wrap items-end justify-center gap-2" dir="ltr">
            {(finishPlan?.melds || []).map((g, gi) => (
              <div key={gi} className="rounded-lg p-1" style={{ boxShadow: `0 0 0 2px ${GROUP_COLORS[gi % GROUP_COLORS.length]}` }}>
                <div className="relative" style={{ width: 30 + (g.length - 1) * 14, height: 45 }}>
                  {g.map((c, j) => (
                    <HandCard key={c} card={c} w={30} className="absolute top-0" style={{ left: j * 14 }} />
                  ))}
                </div>
              </div>
            ))}
            <div className="flex items-end gap-1 rounded-lg bg-[#7A1E12]/60 p-1">
              {(finishPlan?.discard || []).map((c) => (
                <HandCard key={c} card={c} w={30} />
              ))}
              <span className="text-[10px]">🔥 للنار</span>
            </div>
          </div>
          <div className="mt-4 flex gap-2">
            <button type="button" onClick={confirmFinish} className="flex-1 rounded-full bg-gradient-to-b from-[#FFB347] to-[#E2572B] py-2.5 font-black text-white">
              {FINISH_BTN[finishKind]}
            </button>
            <button type="button" onClick={() => setSheet(null)} className="flex-1 rounded-full bg-white/10 py-2.5 font-bold">
              رجوع
            </button>
          </div>
        </Modal>
      )}
      {sheet === 'help' && <HelpSheet onClose={() => setSheet(null)} />}
      {sheet === 'music' && (
        <Modal onClose={() => setSheet(null)}>
          <div className="mb-2 text-center text-base font-extrabold">موسيقى بالخلفية 🎵</div>
          <div className="space-y-1.5">
            {[{ id: 'off' as const, name: 'بدون موسيقى' }, ...TRACKS].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => pickTrack(t.id)}
                className={`flex w-full items-center justify-between rounded-2xl px-4 py-3 text-[14px] font-bold ${track === t.id ? 'bg-[#D4AF37] text-[#1A1206]' : 'bg-white/5'}`}
              >
                <span>{t.name}</span>
                {track === t.id && <span>✓</span>}
              </button>
            ))}
          </div>
          <p className="mt-2 text-center text-[11px] text-white/50">تشتغل عندك بس، وتخف لما أحد يتكلم.</p>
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
            <button type="button" onClick={() => onExit(st)} className="flex-1 rounded-full bg-[#D4AF37] py-2 font-black text-[#1A1206]">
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
                className={`rounded-2xl px-2 py-2.5 text-[13px] font-bold ${PHRASE_VOICE[k] ? 'bg-[#D4AF37]/15 text-[#F3D98B] ring-1 ring-[#D4AF37]/40' : 'bg-white/10 hover:bg-white/20'}`}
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

/* ------------------------------------------------------------------ */
/* الأوراق (نتيجة الدور، النقاط)                                         */
/* ------------------------------------------------------------------ */

export const Modal: React.FC<{ onClose?: () => void; children: React.ReactNode }> = ({ onClose, children }) => (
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

const HELP_KEY = 'alemara:hand:help:v1';

/** «كيف ألعب»: الخطوات بالترتيب، والتخليصات، والنقاط. */
const HelpSheet: React.FC<{ onClose: () => void }> = ({ onClose }) => (
  <Modal onClose={onClose}>
    <div className="text-center text-lg font-black text-[#F3D98B]">كيف تلعب الهاند</div>
    <ol className="mt-2 space-y-1.5 text-[13px] leading-relaxed">
      <li>
        <b>١. رتّب ورقك:</b> اسحب الورقة بإصبعك وحطها جنب أخواتها. أول ما يصير ٣ ورق أو أكثر بير صحيح يتحوّط بإطار ملوّن. تقدر ترتب وأنت تنتظر دورك.
      </li>
      <li>
        <b>٢. البير:</b> نفس الرقم بأشكال مختلفة (٧♠ ٧♥ ٧♦)، أو أرقام ورا بعض بنفس الشكل (٤♣ ٥♣ ٦♣). الجوكر ياخذ مكان أي ورقة.
      </li>
      <li>
        <b>٣. بدورك اسحب:</b> من الكومة، أو خذ ورقة النار (بس لو بتنزّل فيها).
      </li>
      <li>
        <b>٤. انزل:</b> أول نزول مجموعه ٧٥ أو أكثر. اضغط «انزل» واختر البيرات.
      </li>
      <li>
        <b>٥. حشّ:</b> بعد ما تنزل، اختر ورقة واضغط على أي بير بالطاولة يركب عليه. وتقدر تسحب الجوكر لو عندك الورقة اللي مكانه.
      </li>
      <li>
        <b>٦. ارمِ:</b> كل دور يخلص بورقة للنار: اختر ورقة واضغط «ارمِ» أو اضغط النار.
      </li>
    </ol>
    <div className="mt-3 rounded-2xl bg-white/5 p-2.5 text-[12.5px] leading-relaxed">
      <b className="text-[#FFB347]">التخليص بضغطة:</b> لو كل ورقك صار بيرات وبقت ورقة وحدة، زر «انزل» يصير:
      <br />• <b>هند</b>: ما نزلت قبل، وآخر ورقة عادية (بدون رقم).
      <br />• <b>أجكري</b>: هند وآخر ورقة جوكر.
      <br />• <b>أمكري</b>: هند وتبقى معك الجوكرين.
      <br />• <b>خلّص</b>: نازل من قبل وكمّلت ورقك.
    </div>
    <div className="mt-2 rounded-2xl bg-white/5 p-2.5 text-[12px] leading-relaxed text-[#E8DAC6]">
      <b className="text-[#F3D98B]">النقاط:</b> سبعة أدوار والأقل يفوز. الفايز: خالصة −٣٠، هند −٦٠، أجكري −١٢٠، أمكري −٢٤٠. اللي ما نزل ينحسب عليه ٥٠ (والهند ٢٠٠، والأجكري ٤٠٠، والأمكري ٨٠٠)، واللي نزل مجموع ورقه (ويتضاعف مع الهند والأجكري والأمكري).
    </div>
    <button type="button" onClick={onClose} className="mt-3 w-full rounded-full bg-[#D4AF37] py-2.5 font-black text-[#1A1206]">
      فهمت
    </button>
  </Modal>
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
  onAgain?: () => void;
}> = ({ st, me, uid, recKey, waiting, onNext, onExit, onAgain }) => {
  const h = st.history[st.history.length - 1];
  const over = st.phase === 'over';
  const win = winners(st);
  const iWon = win.includes(me) || (st.players === 4 && win.includes(partnerOf(st, me)));
  useEffect(() => {
    if (!over) return;
    if (!st.practice) recordOnce(recKey, uid, iWon);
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
          <div className="text-xs text-[#E8DAC6]">
            {st.tarda !== undefined && st.tarda !== null ? (st.tarda === me ? 'انتهت بطردتك ⚡' : `انتهت بطردة ⚡ من ${name(st.tarda)}`) : 'خلصت الأدوار السبعة، والأقل نقاط فاز'}
          </div>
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
          <>
            {onAgain && (
              <button type="button" onClick={onAgain} className="flex-1 rounded-full bg-[#46A758] py-2.5 font-black text-white">
                {st.players === 4 ? 'مرة ثانية، نفس الفرق' : 'مرة ثانية'}
              </button>
            )}
            <button type="button" onClick={onExit} className={`flex-1 rounded-full py-2.5 font-black ${onAgain ? 'bg-white/10' : 'bg-[#D4AF37] text-[#1A1206]'}`}>
              تمام
            </button>
          </>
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

export const STATUS_TEXT: Record<string, string> = {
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
  const [level, setLevel] = useState<BotLevel>(savedLevel);
  const pool = members.filter((m) => m.uid !== uid && m.approvalStatus === 'approved');
  // الكراسي: ٢ = قدامك. ٤ = ١ ضدك (يمينك)، ٢ معك (قدامك)، ٣ ضدك (يسارك)
  const slots = players === 2 ? [{ k: 0, label: 'ضدك' }] : [{ k: 1, label: 'معك (شريكك)' }, { k: 0, label: 'ضدك (يمينك)' }, { k: 2, label: 'ضدك (يسارك)' }];
  const send = () => {
    const toPick = (u: string) => {
      const m = pool.find((x) => x.uid === u);
      return m ? { uid: m.uid, name: m.displayName, avatarKey: m.avatarKey || '' } : null;
    };
    const others = players === 2 ? [toPick(pick[0])] : [toPick(pick[0]), toPick(pick[1]), toPick(pick[2])];
    if (openTable({ uid, name: me?.displayName || 'المضيف', avatarKey: me?.avatarKey || '' }, players, others, level)) onClose();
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
      {slots.some((sl) => !pick[sl.k]) && <LevelPicker value={level} onChange={setLevel} />}
      <button type="button" disabled={!someone} onClick={send} className="w-full rounded-full bg-[#D4AF37] py-2.5 font-black text-[#1A1206] disabled:opacity-40">
        ارسل الدعوات
      </button>
      {!someone && <p className="text-center text-[11px] text-[#8E7963]">اختر واحد من الربع على الأقل (ضد الكمبيوتر بس من فوق)</p>}
    </div>
  );
};

/** غرفة الانتظار: مين قبل ومين ننتظره. المضيف يبدأ متى ما بغى، واللي ما رد يقعد مكانه كمبيوتر. */
/** ألوان الفريقين: فريقي ذهبي، والخصم أخضر */
export const TEAM_RING = ['#D4AF37', '#46C98A'];

/**
 * الانتظار بالأربعة: طاولة صغيرة بأربع كراسي، وأنت دايماً تحت وشريكك قدامك (فوق).
 * كرسي فاضي: تنتقل له. كرسي فيه أحد: تطلب تتبادلون. المضيف: يضغط وجه وبعدين كرسي (ينقل بدون ما يستأذن)، وعنده «قرعة».
 */
const SeatTable: React.FC<{ v: TableView; uid: string; members: Member[] }> = ({ v, uid, members }) => {
  const host = v.host === uid;
  const meIdx = Math.max(0, v.seats.findIndex((x) => x.uid === uid));
  const [pick, setPick] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(t);
  }, []);
  // طلبات التبديل: نحسب الـ ١٥ ثانية من وقت ما وصلت عندي (ساعة الجوال تختلف عن السيرفر)
  const firstSeen = useRef(new Map<string, number>());
  const live = v.swaps.filter((x) => {
    const k = `${x.from}>${x.to}:${x.at}`;
    if (!firstSeen.current.has(k)) firstSeen.current.set(k, Date.now());
    return now - (firstSeen.current.get(k) as number) < 15_000;
  });
  const incoming = live.find((x) => x.to === uid);
  const outgoing = live.find((x) => x.from === uid);
  // القرعة: الوجوه تلف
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
    if (incoming) handSfx.myTurn();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incoming?.from, incoming?.at]);
  useEffect(() => {
    if (!note) return;
    const t = window.setTimeout(() => setNote(null), 2500);
    return () => window.clearTimeout(t);
  }, [note]);

  const seatedHuman = (i: number) => {
    const x = v.seats[i];
    return !!x.uid && (x.status === 'host' || x.status === 'in');
  };
  const iAmIn = seatedHuman(meIdx) || v.seats[meIdx]?.status === 'invited';
  const tap = (i: number) => {
    unlockAudio();
    const x = v.seats[i];
    if (host) {
      if (pick) {
        // المضيف: اخترت واحد، وهذا الكرسي اللي ينتقل له
        if (x.uid !== pick) moveSeat(v.id, i, pick);
        setPick(null);
        return;
      }
      if (x.uid && x.uid !== uid && (x.status === 'in' || x.status === 'invited')) {
        setPick(x.uid);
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

  // مكان كل كرسي من جهتي: أنا تحت، اللي بعدي يمين، وشريكي فوق، واللي قبلي يسار
  const POS = [
    'left-1/2 bottom-1 -translate-x-1/2',
    'right-1 top-1/2 -translate-y-1/2',
    'left-1/2 top-1 -translate-x-1/2',
    'left-1 top-1/2 -translate-y-1/2',
  ];
  return (
    <div className="space-y-2">
      <style>{`@keyframes seat-spin { 0% { transform: rotate(0) scale(1) } 50% { transform: rotate(540deg) scale(.7) } 100% { transform: rotate(720deg) scale(1) } } .seat-spin { animation: seat-spin 1s cubic-bezier(.4,0,.2,1) }`}</style>
      <div className="relative mx-auto aspect-square w-full max-w-[300px]">
        {/* الطاولة */}
        <div className="absolute inset-[22%] rounded-[28%] border-4 border-[#5A3A1C] bg-[radial-gradient(circle_at_50%_40%,#1E6B42,#0B3A22)] shadow-[inset_0_0_30px_rgba(0,0,0,.5)]">
          <div className="absolute inset-0 flex items-center justify-center text-center text-[10px] font-bold leading-tight text-white/45">
            شريكك
            <br />
            اللي قدامك
          </div>
        </div>
        {[0, 1, 2, 3].map((k) => {
          const i = (meIdx + k) % 4;
          const x = v.seats[i];
          const human = !!x.uid && x.status !== 'declined' && x.status !== 'left' && x.status !== 'bot';
          const m = x.uid ? members.find((mm) => mm.uid === x.uid) : undefined;
          const ring = TEAM_RING[k % 2];
          const picked = pick && x.uid === pick;
          const canTap = host || (iAmIn && k !== 0);
          return (
            <button
              key={k}
              type="button"
              onClick={() => tap(i)}
              disabled={!canTap}
              className={`absolute ${POS[k]} flex w-[33%] flex-col items-center gap-0.5`}
            >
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
              <div className={`text-[9.5px] font-bold ${x.status === 'in' || x.status === 'host' ? 'text-[#9BE3A9]' : 'text-[#B9A590]'}`}>
                {human ? STATUS_TEXT[x.status] : 'كمبيوتر · اضغط تقعد'}
              </div>
            </button>
          );
        })}
      </div>
      <div className="flex items-center justify-center gap-3 text-[10.5px] font-bold">
        <span className="flex items-center gap-1"><i className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: TEAM_RING[0] }} /> فريقك</span>
        <span className="flex items-center gap-1"><i className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: TEAM_RING[1] }} /> الخصم</span>
      </div>
      {incoming && (
        <div className="hand-pop rounded-2xl border border-[#FFB347]/60 bg-[#3A2208] p-2.5">
          <div className="mb-2 text-center text-[13px] font-black">
            {v.seats.find((x) => x.uid === incoming.from)?.name} يبي يتبادل معك المكان
          </div>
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
      {outgoing && !incoming && (
        <div className="text-center text-[11px] font-bold text-[#FFB347]">ننتظر {v.seats.find((x) => x.uid === outgoing.to)?.name} يرد على طلبك…</div>
      )}
      {note && <div className="text-center text-[11px] font-bold text-[#E8DAC6]">{note}</div>}
      <p className="text-center text-[10.5px] text-[#B9A590]">
        {host
          ? 'اضغط كرسي فاضي تنتقل له. تبي تنقل أحد؟ اضغط وجهه وبعدين الكرسي.'
          : 'اضغط كرسي فاضي تنتقل له، أو كرسي أحد تطلب تتبادلون.'}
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
        <div className="text-base font-black text-[#B8F0C3]">طاولة {(v.seats.find((x) => x.uid === v.host) ?? v.seats[0]).name}</div>
        <span className="text-xs text-[#E8DAC6]">{v.players === 4 ? 'أربعة' : 'اثنين'}</span>
      </div>
      {v.players === 4 ? (
        <SeatTable v={v} uid={uid} members={members} />
      ) : (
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
      )}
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
          <p className="text-center text-sm font-bold text-[#E8DAC6]">ننتظر {(v.seats.find((x) => x.uid === v.host) ?? v.seats[0]).name} يبدأ…</p>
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
  const [level, setLevel] = useState<BotLevel>(savedLevel);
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
  /** «إنهاء الطاولة»: الضغطة الأولى تسأل (لازم يكون هنا فوق، قبل أي return) */
  const [confirmEnd, setConfirmEnd] = useState(false);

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
          say: (k, text) => sayOnline(v.id, k, text),
          lastSay: snap.say,
          voice,
          // المضيف: نفس الناس بنفس الكراسي (ندوّرها لين يصير هو الأول، والفرق ما تتغيّر)، ويقبلون من جديد
          again:
            v.host === uid
              ? () => {
                  const n = v.seats.length;
                  const hi = Math.max(0, v.seats.findIndex((x) => x.uid === uid));
                  const others = Array.from({ length: n - 1 }, (_, k) => v.seats[(hi + k + 1) % n]).map((x) =>
                    x.uid && (x.status === 'in' || x.status === 'host') ? { uid: x.uid, name: x.name, avatarKey: x.avatarKey } : null
                  );
                  if (openTable({ uid, name: meMember?.displayName || 'المضيف', avatarKey: meMember?.avatarKey || '' }, v.players, others, v.level ?? 'mid')) setAway(null);
                }
              : undefined,
        }}
      />
    );
  }

  const start = (players: 2 | 4, practice?: Practice) => {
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
    const g = newGame({ players, seats, seed, starter: 0, level });
    setGame(practice ? rigPractice(g, practice) : g);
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
          setSaved(st && !st.practice ? st : loadSaved());
          setGame(null);
        }}
      />
    );
  }

  const liveMine = v && v.phase !== 'done' && v.me >= 0 && v.seats[v.me].status !== 'declined' && v.seats[v.me].status !== 'left';
  /** طاولتي (أنا صاحبها) شغالة، حتى لو انسحبت منها */
  const myOwn = !!v && v.phase === 'play' && v.host === uid;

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
          <div className="text-base font-black text-[#F3D98B]">طاولة هاند مع الربع</div>
          <div className="text-xs text-[#E8DAC6]">{snap.busy ? 'فيه طاولة شغالة الحين، انتظرها تخلص' : 'اعزم الشباب، والكرسي الفاضي يقعد فيه كمبيوتر'}</div>
        </button>
      )}
      {!liveMine && !myOwn && setup && <TableSetup me={meMember} uid={uid} members={members} onClose={() => setSetup(false)} />}

      {(
        <>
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
                {saved.players === 4 ? 'أربعة' : 'اثنين'} · الدور {ar(saved.round)} من {ar(ROUNDS)} · نقاطك {ar(saved.scores[0])}
              </div>
            </button>
            </div>
          )}
          <LevelPicker value={level} onChange={setLevel} />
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
          {/* تجربة المشرف: يد جاهزة عشان تشوف المؤثر (ما تنحسب ولا تنحفظ) */}
          {isAdmin && <>
          <div className="text-[11px] font-bold text-[#B9A590]">تجربة المشرف (ما تنحسب):</div>
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                ['ajkari', '🔥 أجكري'],
                ['color', '❤️ أجكري لون'],
                ['amkari', '💥 أمكري'],
                ['three', '🃏 ثلاث جواكر'],
                ['tarda', '⚡ طردة'],
              ] as [Practice, string][]
            ).map(([k, label]) => (
              <button key={k} type="button" onClick={() => start(2, k)} className="rounded-2xl border border-[#E2572B]/40 bg-[#E2572B]/10 px-1 py-2 text-[12px] font-black text-[#FFB347]">
                {label}
              </button>
            ))}
          </div>
          </>}
        </>
      )}
    </div>
  );
};
