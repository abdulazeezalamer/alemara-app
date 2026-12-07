import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowFatDown, ArrowRight, Check, Flag, Lock, Robot, Sword, Target, Timer, Trophy, X } from '@phosphor-icons/react';
import type { Member } from '../../types/diwaniya';
import { FaceCircle } from '../../components/FaceCircle';
import { recordGameResult } from '../gameStats';
import {
  COLS,
  ROWS,
  boxFor,
  botMove,
  canDrop,
  decode,
  drop,
  emptyBoard,
  isFull,
  landed,
  nearestOpen,
  winnerAfter,
  type Board,
  type Kind,
  type Side,
} from './engine';
import {
  ABANDON_SECONDS,
  TURN_SECONDS,
  answer,
  autoPlay,
  challenge,
  claimAbandoned,
  play,
  resign,
  sideOf,
  watchGame,
  watchMyGames,
  type Plot4Game as OnlineGame,
} from './online';

const toAr = (n: number) => n.toLocaleString('ar-EG');

/** How long the boxes a special box hit keep blinking before they go (matches .plot4-blink). */
const BLINK_MS = 950;

const SIDE_STYLE: Record<Side, { face: string; edge: string; panel: string; name: string }> = {
  r: { face: 'linear-gradient(150deg,#F0604F 0%,#C4281F 55%,#8E1414 100%)', edge: '#4F0A0A', panel: 'linear-gradient(150deg,#D2382C,#9C1A17)', name: 'الأحمر' },
  y: { face: 'linear-gradient(150deg,#FFE27A 0%,#F5B421 55%,#C98208 100%)', edge: '#5E3A00', panel: 'linear-gradient(150deg,#F9C53A,#D99410)', name: 'الأصفر' },
};

const KIND_ICON: Partial<Record<Kind, typeof Lock>> = { lock: Lock, arrow: ArrowFatDown, bomb: Target };
const KIND_NAME: Record<Kind, string> = {
  n: 'صندوق عادي',
  lock: 'القفل: يشيل العمود كله',
  arrow: 'السهم: يفجّر آخر صندوق تحت',
  bomb: 'صندوق الدوائر: يفجّر اللي حوله',
};

/** A solid crate: raised bevel, a sunken middle panel and the special box's mark on it. */
function Box(props: { side: Side; kind: Kind; size: number; glow?: boolean; fall?: number; blink?: boolean; dim?: boolean }) {
  const Icon = KIND_ICON[props.kind];
  const st = SIDE_STYLE[props.side];
  const bevel = Math.max(2, Math.round(props.size * 0.09));
  return (
    <span
      className={`relative flex items-center justify-center rounded-[5px] ${props.fall ? 'plot4-drop' : ''} ${props.blink ? 'plot4-blink' : ''}`}
      style={{
        width: props.size,
        height: props.size,
        background: st.face,
        opacity: props.dim ? 0.55 : undefined,
        boxShadow: [
          `inset 0 -${bevel}px 0 ${st.edge}`,
          `inset 0 ${bevel - 1}px 0 rgba(255,255,255,0.45)`,
          `inset ${bevel - 1}px 0 0 rgba(255,255,255,0.18)`,
          `inset -${bevel - 1}px 0 0 rgba(0,0,0,0.22)`,
          '0 2px 3px rgba(0,0,0,0.55)',
          props.glow ? '0 0 0 3px #FFF6C8, 0 0 14px #FFE27A' : '',
        ]
          .filter(Boolean)
          .join(', '),
        ['--plot4-fall' as string]: String(props.fall || 6),
      }}
    >
      <span
        className="absolute rounded-[3px]"
        style={{
          inset: '17%',
          background: st.panel,
          boxShadow: 'inset 0 2px 2px rgba(0,0,0,0.35), inset 0 -1px 0 rgba(255,255,255,0.25)',
        }}
      />
      {Icon && <Icon weight="bold" className="relative h-[56%] w-[56%] text-black/80" />}
    </span>
  );
}

/* ================= The board ================= */

interface Blast {
  /** The board right after the box landed, before its effect. */
  before: Board;
  /** "col:row" of the boxes that blink and then go. */
  hit: Set<string>;
}

/** Works out what a move did, so the hit boxes can blink before the board moves on. */
function blastOf(prev: Board, col: number, side: Side, kind: Kind): { blast: Blast | null; row: number } {
  const res = drop(prev, col, side, kind);
  if (!res) return { blast: null, row: -1 };
  if (res.blown.length === 0) return { blast: null, row: res.row };
  return {
    blast: { before: landed(prev, col, side, kind), hit: new Set(res.blown.map(([c, r]) => `${c}:${r}`)) },
    row: res.row,
  };
}

/** Boxes sit a little loose, not in a perfect grid: a small sideways shift and lean, fixed for each place. */
function tilt(c: number, r: number, cell: number): { dx: number; rot: number } {
  let x = Math.imul(c * 31 + r * 17 + 7, 0x9e3779b1) >>> 0;
  x = Math.imul(x ^ (x >>> 15), 0x85ebca6b) >>> 0;
  const a = (x & 0xffff) / 0xffff - 0.5;
  const b = ((x >>> 16) & 0xffff) / 0xffff - 0.5;
  return { dx: Math.round(a * cell * 0.12 * 10) / 10, rot: Math.round(b * 6 * 10) / 10 };
}

function BoardView(props: {
  board: Board;
  blast: Blast | null;
  fallAt: [number, number] | null;
  winLine: Array<[number, number]> | null;
  /** The box hanging on the rail (null: nothing hangs, e.g. the match is over). */
  hang: { side: Side; kind: Kind; dim?: boolean } | null;
  aim: number;
  setAim: (c: number) => void;
  canPlay: boolean;
  onPlay: (c: number) => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const [cell, setCell] = useState(44);
  useEffect(() => {
    const fit = () => {
      const w = wrapRef.current?.clientWidth || 340;
      // 7 columns: each box + 4px column padding, 4px gaps between columns, 12px frame.
      setCell(Math.max(30, Math.min(56, Math.floor((w - 12 - (COLS - 1) * 4) / COLS) - 4)));
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);

  const pitch = cell + 8;
  const frameW = 12 + COLS * (cell + 4) + (COLS - 1) * 4;
  const shown = props.blast ? props.blast.before : props.board;
  const win = new Set(props.blast ? [] : (props.winLine || []).map(([c, r]) => `${c}:${r}`));
  const live = props.canPlay && !props.blast;

  const colAt = (clientX: number) => {
    const rect = frameRef.current?.getBoundingClientRect();
    if (!rect) return props.aim;
    return Math.max(0, Math.min(COLS - 1, Math.floor((clientX - rect.left - 6) / pitch)));
  };

  const onDown = (e: React.PointerEvent) => {
    if (!live) return;
    dragging.current = true;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    props.setAim(colAt(e.clientX));
  };
  const onMove = (e: React.PointerEvent) => {
    if (dragging.current && live) props.setAim(colAt(e.clientX));
  };
  const onUp = (e: React.PointerEvent) => {
    if (!dragging.current) return;
    dragging.current = false;
    if (!live) return;
    const c = colAt(e.clientX);
    props.setAim(c);
    if (canDrop(props.board, c)) props.onPlay(c);
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (!live) return;
    if (e.key === 'ArrowLeft') props.setAim(Math.max(0, props.aim - 1));
    else if (e.key === 'ArrowRight') props.setAim(Math.min(COLS - 1, props.aim + 1));
    else if ((e.key === 'Enter' || e.key === ' ') && canDrop(props.board, props.aim)) props.onPlay(props.aim);
    else return;
    e.preventDefault();
  };

  const railBox = Math.round(cell * 0.92);
  const hangLeft = 6 + props.aim * pitch + 2 + (cell - railBox) / 2;

  return (
    <div ref={wrapRef} className="w-full">
      <div
        dir="ltr"
        tabIndex={0}
        role="application"
        aria-label={live ? `اسحب الصندوق وفلته. العمود ${toAr(props.aim + 1)}` : 'لوحة Plot4'}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={() => (dragging.current = false)}
        onKeyDown={onKey}
        className="mx-auto select-none outline-none"
        style={{ width: frameW, touchAction: live ? 'none' : 'auto', cursor: live ? 'grab' : 'default' }}
      >
        {/* The rail with the box hanging on it */}
        <div className="relative" style={{ height: railBox + 14 }}>
          <span
            className="absolute left-0 right-0 rounded-full"
            style={{
              top: 7 + railBox / 2 - 5,
              height: 10,
              background: 'linear-gradient(180deg,#C9D3DC 0%,#7C8895 45%,#3E4752 100%)',
              boxShadow: '0 2px 4px rgba(0,0,0,0.6)',
            }}
          />
          {props.hang && (
            <span
              className="absolute flex items-center"
              style={{ top: 7, left: hangLeft, transition: 'left 110ms ease-out' }}
            >
              <span className="h-[18px] w-[5px] rounded-l-[3px]" style={{ background: 'linear-gradient(180deg,#E6ECF1,#7C8895)', marginRight: -1 }} />
              <Box side={props.hang.side} kind={props.hang.kind} size={railBox} dim={props.hang.dim} />
              <span className="h-[18px] w-[5px] rounded-r-[3px]" style={{ background: 'linear-gradient(180deg,#E6ECF1,#7C8895)', marginLeft: -1 }} />
            </span>
          )}
        </div>

        {/* The board */}
        <div
          ref={frameRef}
          className="flex justify-center gap-1 rounded-2xl p-1.5"
          style={{
            background: 'radial-gradient(120% 90% at 50% 20%,#2A2622 0%,#141210 60%,#0A0908 100%)',
            boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.06), inset 0 -10px 18px rgba(0,0,0,0.6)',
          }}
        >
          {shown.map((col, c) => (
            <div
              key={c}
              className="flex flex-col-reverse gap-1 rounded-lg p-0.5 transition-colors"
              style={{ background: live && c === props.aim ? 'rgba(255,255,255,0.07)' : 'transparent' }}
            >
              {Array.from({ length: ROWS }, (_, r) => {
                const it = col[r];
                const t = tilt(c, r, cell);
                return it ? (
                  <span key={r} className="block" style={{ transform: `translateX(${t.dx}px) rotate(${t.rot}deg)` }}>
                    <Box
                      side={it.p}
                      kind={it.k}
                      size={cell}
                      glow={win.has(`${c}:${r}`)}
                      blink={props.blast?.hit.has(`${c}:${r}`)}
                      fall={props.fallAt && props.fallAt[0] === c && props.fallAt[1] === r ? ROWS - r : 0}
                    />
                  </span>
                ) : (
                  <span key={r} className="block rounded-[5px] bg-white/[0.035]" style={{ width: cell, height: cell }} />
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function PlayerChip(props: { name: string; uid?: string; avatarKey?: string; side: Side; next: Kind; active: boolean; bot?: boolean }) {
  return (
    <div className={`flex min-w-0 flex-1 flex-col items-center gap-1 rounded-2xl px-2 py-2 ${props.active ? 'bg-white/[0.07] ring-1 ring-[#D4AF37]/60' : ''}`}>
      <div className="flex items-center gap-1.5">
        {props.bot ? (
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#2B1D13]">
            <Robot weight="duotone" className="h-5 w-5 text-[#D4AF37]" />
          </span>
        ) : (
          <FaceCircle uid={props.uid} avatarKey={props.avatarKey || ''} name={props.name} size={32} />
        )}
        <Box side={props.side} kind={props.next} size={30} />
      </div>
      <span className="max-w-full truncate text-[12.5px] font-bold text-[#F1E6D4]">{props.name}</span>
    </div>
  );
}

function Clock({ left, on }: { left: number; on: boolean }) {
  return (
    <div className={`flex w-14 flex-col items-center justify-center ${on && left <= 2 ? 'text-[#FF6B5E]' : 'text-[#D4AF37]'}`}>
      <Timer weight="duotone" className="h-5 w-5" />
      <span className="font-display text-xl font-extrabold">{on ? toAr(left) : '–'}</span>
    </div>
  );
}

/** Ticks while a turn is running, so the clock can count down. */
function useNow(running: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(t);
  }, [running]);
  return now;
}

/* ================= Against the computer ================= */

function BotMatch({ me, level, onBack }: { me: Member | undefined; level: 'easy' | 'normal'; onBack: () => void }) {
  const [seed, setSeed] = useState(() => Math.floor(Math.random() * 2e9) + 1);
  const [board, setBoard] = useState<Board>(emptyBoard);
  const [moves, setMoves] = useState(0);
  const [fallAt, setFallAt] = useState<[number, number] | null>(null);
  const [blast, setBlast] = useState<Blast | null>(null);
  const [aim, setAim] = useState(3);
  const [startAt, setStartAt] = useState(Date.now());
  const [result, setResult] = useState<{ winner: Side | 'draw'; line: Array<[number, number]> | null } | null>(null);
  const turn: Side = moves % 2 === 0 ? 'r' : 'y';
  const now = useNow(!result && turn === 'r');
  const blastTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(blastTimer.current), []);

  const apply = (c: number, side: Side) => {
    const kind = boxFor(seed, moves);
    const res = drop(board, c, side, kind);
    if (!res) return;
    navigator.vibrate?.(12);
    const b = blastOf(board, c, side, kind);
    setFallAt([c, res.row]);
    if (b.blast) {
      setBlast(b.blast);
      window.clearTimeout(blastTimer.current);
      blastTimer.current = window.setTimeout(() => {
        setBlast(null);
        setFallAt(null);
        setStartAt(Date.now());
      }, BLINK_MS);
      navigator.vibrate?.([20, 60, 20]);
    }
    setBoard(res.board);
    setMoves((m) => m + 1);
    setStartAt(Date.now() + (b.blast ? BLINK_MS : 0));
    const w = winnerAfter(res.board, side);
    if (w) setResult({ winner: w.side, line: w.line });
    else if (isFull(res.board)) setResult({ winner: 'draw', line: null });
  };

  // The computer: slides its box along the rail, then lets go.
  useEffect(() => {
    if (result || blast || turn !== 'y') return;
    const c = botMove(board, 'y', boxFor(seed, moves), boxFor(seed, moves + 1), level);
    if (c < 0) return;
    const t1 = window.setTimeout(() => setAim(c), 380);
    const t2 = window.setTimeout(() => apply(c, 'y'), 820);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turn, result, blast, board]);

  // My time ran out: the box drops where it hangs.
  const left = Math.max(0, Math.min(TURN_SECONDS, Math.ceil(TURN_SECONDS - (now - startAt) / 1000)));
  useEffect(() => {
    if (result || blast || turn !== 'r' || left > 0) return;
    const c = nearestOpen(board, aim);
    if (c >= 0) apply(c, 'r');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [left, result, blast, turn]);

  const restart = () => {
    window.clearTimeout(blastTimer.current);
    setSeed(Math.floor(Math.random() * 2e9) + 1);
    setBoard(emptyBoard());
    setMoves(0);
    setFallAt(null);
    setBlast(null);
    setAim(3);
    setStartAt(Date.now());
    setResult(null);
  };

  return (
    <MatchFrame onBack={onBack} title={level === 'easy' ? 'ضد الكمبيوتر (سهل)' : 'ضد الكمبيوتر'}>
      <div className="flex gap-2">
        <PlayerChip name={me?.displayName || 'أنت'} uid={me?.uid} avatarKey={me?.avatarKey} side="r" next={turn === 'r' ? boxFor(seed, moves) : boxFor(seed, moves + 1)} active={!result && turn === 'r'} />
        <Clock left={left} on={!result && turn === 'r'} />
        <PlayerChip name="الكمبيوتر" side="y" bot next={turn === 'y' ? boxFor(seed, moves) : boxFor(seed, moves + 1)} active={!result && turn === 'y'} />
      </div>
      <NextHint kind={boxFor(seed, moves)} mine={turn === 'r'} />
      <BoardView
        board={board}
        blast={blast}
        fallAt={fallAt}
        winLine={result?.line ?? null}
        hang={result || blast ? null : { side: turn, kind: boxFor(seed, moves) }}
        aim={aim}
        setAim={setAim}
        canPlay={!result && turn === 'r'}
        onPlay={(c) => apply(c, 'r')}
      />
      {result && !blast && (
        <ResultBar
          text={result.winner === 'draw' ? 'تعادل 🤝' : result.winner === 'r' ? 'فزت على الكمبيوتر 🏆' : 'غلبك الكمبيوتر هالمرة'}
          onAgain={restart}
        />
      )}
    </MatchFrame>
  );
}

/* ================= Online match ================= */

function OnlineMatch(props: { id: string; uid: string; members: Member[]; onBack: () => void }) {
  const [g, setG] = useState<OnlineGame | null | undefined>(undefined);
  const [aim, setAim] = useState(3);
  const [blast, setBlast] = useState<Blast | null>(null);
  const [fallAt, setFallAt] = useState<[number, number] | null>(null);
  /** When this phone saw the turn start (the phone's own clock, so a phone set a few seconds off still gets its full 6). */
  const [startAt, setStartAt] = useState(Date.now());
  const autoRef = useRef<string>('');
  const recordedRef = useRef(false);
  const aimRef = useRef(aim);
  aimRef.current = aim;
  const prevRef = useRef<{ id: string; moves: number; board: Board } | null>(null);
  const blastTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(blastTimer.current), []);

  useEffect(() => watchGame(props.id, setG), [props.id]);

  const mySide = g ? sideOf(g, props.uid) : null;
  const board = useMemo(() => decode(g?.cols), [g?.cols]);
  const playing = g?.status === 'playing';
  const now = useNow(Boolean(playing));

  // A new move came in: show the box falling, and if it was a special one, the boxes it hit blinking.
  useEffect(() => {
    if (!g) return;
    const prev = prevRef.current;
    prevRef.current = { id: g.id, moves: g.moves, board };
    if (!prev || prev.id !== g.id || prev.moves === g.moves) return;
    let blinked = false;
    if (g.moves === prev.moves + 1 && g.lastCol >= 0) {
      const mover: Side = (g.moves - 1) % 2 === 0 ? 'r' : 'y';
      const b = blastOf(prev.board, g.lastCol, mover, boxFor(g.seed, g.moves - 1));
      setFallAt(b.row >= 0 ? [g.lastCol, b.row] : null);
      if (b.blast) {
        blinked = true;
        setBlast(b.blast);
        navigator.vibrate?.([20, 60, 20]);
        window.clearTimeout(blastTimer.current);
        blastTimer.current = window.setTimeout(() => {
          setBlast(null);
          setFallAt(null);
        }, BLINK_MS);
      }
    } else {
      setFallAt(null);
    }
    setStartAt(Date.now() + (blinked ? BLINK_MS : 0));
  }, [g, board]);

  // A fresh turn (or the match just started): a full clock.
  useEffect(() => {
    if (playing) setStartAt((s) => Math.max(s, Date.now()));
  }, [playing]);

  const left = Math.max(0, Math.min(TURN_SECONDS, Math.ceil(TURN_SECONDS - (now - startAt) / 1000)));
  const myTurn = Boolean(g && g.status === 'playing' && mySide === g.turn);
  const serverElapsed = g?.turnAt ? Math.max(0, (now - g.turnAt.toMillis()) / 1000) : 0;

  // My time ran out: the box drops where it hangs on the rail (once per move).
  useEffect(() => {
    if (!g || !myTurn || blast || left > 0) return;
    const key = `${g.id}:${g.moves}`;
    if (autoRef.current === key) return;
    autoRef.current = key;
    void autoPlay(g, props.uid, aimRef.current);
  }, [g, myTurn, blast, left, props.uid]);

  // Done: count it once on this phone.
  useEffect(() => {
    if (!g || g.status !== 'done' || !mySide || recordedRef.current) return;
    recordedRef.current = true;
    const flag = `alemara:plot4done:${g.id}`;
    try {
      if (localStorage.getItem(flag)) return;
      localStorage.setItem(flag, '1');
    } catch {
      /* ignore */
    }
    const win = g.winner === mySide;
    void recordGameResult(props.uid, 'plot4', { win, points: win ? 10 : g.winner === 'draw' ? 3 : 1 });
  }, [g, mySide, props.uid]);

  if (g === undefined) return <MatchFrame onBack={props.onBack} title="Plot4"><p className="py-10 text-center text-[#B9A68A]">يحمّل…</p></MatchFrame>;
  if (g === null || !mySide) return <MatchFrame onBack={props.onBack} title="Plot4"><p className="py-10 text-center text-[#B9A68A]">هالمباراة ما عادت موجودة.</p></MatchFrame>;

  const member = (i: 0 | 1) => props.members.find((m) => m.uid === g.players[i]);
  const name = (i: 0 | 1) => member(i)?.displayName || g.names[i] || '…';
  const w = g.status === 'done' && g.winner && g.winner !== 'draw' ? winnerAfter(board, g.winner as Side) : null;

  let resultText = '';
  if (g.status === 'done') {
    if (g.winner === 'draw') resultText = 'تعادل 🤝';
    else if (g.winner === mySide) resultText = g.reason === 'left' ? 'فزت، خصمك طلع 🏆' : 'فزت 🏆';
    else resultText = g.reason === 'left' ? 'خسرت بالانسحاب' : 'خسرت هالمرة';
  }

  return (
    <MatchFrame onBack={props.onBack} title={`Plot4 · ${name(mySide === 'r' ? 1 : 0)}`}>
      {g.status === 'invite' && (
        mySide === 'y' ? (
          <div className="rounded-2xl bg-white/[0.05] p-4 text-center">
            <p className="mb-3 text-[14px] font-bold text-[#F1E6D4]">{name(0)} يتحداك بـ Plot4 ⚔️</p>
            <div className="flex gap-2">
              <button type="button" onClick={() => answer(g, true)} className="flex-1 rounded-2xl bg-[#D4AF37] py-3 font-extrabold text-[#1A110B]">
                <Check weight="bold" className="ml-1 inline h-4 w-4" />أقبل
              </button>
              <button type="button" onClick={() => answer(g, false)} className="flex-1 rounded-2xl border border-[#D4AF37]/40 py-3 font-bold text-[#E8DAC6]">
                <X className="ml-1 inline h-4 w-4" />بعدين
              </button>
            </div>
          </div>
        ) : (
          <p className="rounded-2xl bg-white/[0.05] p-4 text-center text-[13.5px] text-[#E8DAC6]">
            وصله التحدي، ننتظره يقبل…
          </p>
        )
      )}
      {g.status === 'declined' && <p className="rounded-2xl bg-white/[0.05] p-4 text-center text-[13.5px] text-[#E8DAC6]">ما قبل التحدي هالمرة.</p>}

      <div className="flex gap-2">
        <PlayerChip name={name(0)} uid={g.players[0]} avatarKey={member(0)?.avatarKey} side="r" next={boxFor(g.seed, g.moves + (g.turn === 'r' ? 0 : 1))} active={playing && g.turn === 'r'} />
        <Clock left={left} on={playing} />
        <PlayerChip name={name(1)} uid={g.players[1]} avatarKey={member(1)?.avatarKey} side="y" next={boxFor(g.seed, g.moves + (g.turn === 'y' ? 0 : 1))} active={playing && g.turn === 'y'} />
      </div>

      {playing && <NextHint kind={boxFor(g.seed, g.moves)} mine={myTurn} />}

      <BoardView
        board={board}
        blast={blast}
        fallAt={fallAt}
        winLine={w?.line ?? null}
        hang={playing && !blast ? { side: g.turn, kind: boxFor(g.seed, g.moves), dim: !myTurn } : null}
        aim={myTurn ? aim : 3}
        setAim={setAim}
        canPlay={myTurn}
        onPlay={(c) => {
          navigator.vibrate?.(12);
          autoRef.current = `${g.id}:${g.moves}`;
          void play(g.id, props.uid, c);
        }}
      />

      {playing && !myTurn && serverElapsed > ABANDON_SECONDS && (
        <button type="button" onClick={() => claimAbandoned(g, props.uid)} className="w-full rounded-2xl border border-[#D4AF37]/40 py-3 text-[13.5px] font-bold text-[#E8DAC6]">
          خصمك طلع؟ خذ الفوز
        </button>
      )}
      {playing && (
        <button type="button" onClick={() => resign(g, props.uid)} className="mx-auto flex items-center gap-1 py-2 text-[12px] text-[#8E7963]">
          <Flag className="h-4 w-4" /> انسحب
        </button>
      )}
      {g.status === 'done' && !blast && <ResultBar text={resultText} onAgain={props.onBack} againLabel="رجوع" />}
    </MatchFrame>
  );
}

/* ================= Pieces ================= */

function MatchFrame({ title, onBack, children }: { title: string; onBack: () => void; children: React.ReactNode }) {
  return (
    <div dir="rtl" className="space-y-3">
      <div className="flex items-center gap-2">
        <button type="button" onClick={onBack} aria-label="رجوع" className="flex h-10 w-10 items-center justify-center rounded-full text-[#D4AF37] active:bg-white/10">
          <ArrowRight weight="duotone" className="h-5 w-5" />
        </button>
        <h1 className="truncate font-display text-lg font-extrabold text-[#F3D98B]">{title}</h1>
      </div>
      {children}
    </div>
  );
}

function NextHint({ kind, mine }: { kind: Kind; mine: boolean }) {
  if (kind === 'n') return <p className="text-center text-[12.5px] text-[#B9A68A]">{mine ? 'دورك: اسحب الصندوق على السكة وفلته' : 'دور خصمك…'}</p>;
  return (
    <p className="text-center text-[12.5px] font-bold text-[#F0CF7C]">
      {mine ? 'صندوقك: ' : 'صندوقه: '}
      {KIND_NAME[kind]}
    </p>
  );
}

function ResultBar({ text, onAgain, againLabel = 'مرة ثانية' }: { text: string; onAgain: () => void; againLabel?: string }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-2xl bg-[#D4AF37]/15 p-3">
      <span className="flex items-center gap-2 text-[15px] font-extrabold text-[#F3D98B]">
        <Trophy weight="duotone" className="h-5 w-5" />
        {text}
      </span>
      <button type="button" onClick={onAgain} className="rounded-xl bg-[#D4AF37] px-4 py-2 text-[13px] font-extrabold text-[#1A110B]">
        {againLabel}
      </button>
    </div>
  );
}

/* ================= Lobby ================= */

export function Plot4(props: {
  uid: string;
  members: Member[];
  openGameId?: string | null;
  onBack: () => void;
}) {
  const me = props.members.find((m) => m.uid === props.uid);
  const [screen, setScreen] = useState<{ kind: 'lobby' } | { kind: 'bot'; level: 'easy' | 'normal' } | { kind: 'online'; id: string }>(
    props.openGameId ? { kind: 'online', id: props.openGameId } : { kind: 'lobby' }
  );
  const [games, setGames] = useState<OnlineGame[]>([]);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (props.openGameId) setScreen({ kind: 'online', id: props.openGameId });
  }, [props.openGameId]);
  useEffect(() => (screen.kind === 'lobby' ? watchMyGames(props.uid, setGames) : undefined), [screen.kind, props.uid]);

  if (screen.kind === 'bot') return <BotMatch me={me} level={screen.level} onBack={() => setScreen({ kind: 'lobby' })} />;
  if (screen.kind === 'online') return <OnlineMatch id={screen.id} uid={props.uid} members={props.members} onBack={() => setScreen({ kind: 'lobby' })} />;

  const others = props.members.filter((m) => m.uid !== props.uid && m.approvalStatus === 'approved');
  const live = games.filter((g) => g.status === 'invite' || g.status === 'playing');
  const recent = games.filter((g) => g.status === 'done').slice(0, 6);
  const nameOf = (g: OnlineGame, uid: string) =>
    props.members.find((m) => m.uid === uid)?.displayName || g.names[g.players.indexOf(uid)] || '…';

  return (
    <MatchFrame onBack={props.onBack} title="Plot4 ⚔️">
      <p className="text-[12.5px] leading-6 text-[#B9A68A]">
        صفّ أربعة صناديق بلونك ورا بعض (عرضي أو طولي أو مايل). وانتبه للصناديق الخاصة: 🔒 يشيل العمود، ⬇️ يفجّر آخر صندوق تحت، و◎ صندوق الدوائر يفجّر اللي حوله. عندك ٦ ثواني بكل دور، اسحب الصندوق على السكة وفلته فوق العمود اللي تبيه.
      </p>

      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={() => setPicking(true)} className="col-span-2 flex items-center justify-center gap-2 rounded-2xl bg-[#D4AF37] py-3.5 text-[15px] font-extrabold text-[#1A110B]">
          <Sword weight="duotone" className="h-5 w-5" /> تحدّى واحد من الربع
        </button>
        <button type="button" onClick={() => setScreen({ kind: 'bot', level: 'easy' })} className="flex items-center justify-center gap-1.5 rounded-2xl border border-[#D4AF37]/35 py-3 text-[13px] font-bold text-[#E8DAC6]">
          <Robot weight="duotone" className="h-5 w-5 text-[#D4AF37]" /> كمبيوتر سهل
        </button>
        <button type="button" onClick={() => setScreen({ kind: 'bot', level: 'normal' })} className="flex items-center justify-center gap-1.5 rounded-2xl border border-[#D4AF37]/35 py-3 text-[13px] font-bold text-[#E8DAC6]">
          <Robot weight="duotone" className="h-5 w-5 text-[#D4AF37]" /> كمبيوتر قوي
        </button>
      </div>

      {picking && (
        <div className="space-y-1.5 rounded-2xl bg-white/[0.04] p-2">
          <p className="px-1 text-[12.5px] font-bold text-[#D4AF37]">مين تتحدى؟</p>
          {others.length === 0 && <p className="p-3 text-center text-[12.5px] text-[#8E7963]">ما فيه أحد غيرك للحين.</p>}
          {others.map((m) => (
            <button
              key={m.uid}
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const id = await challenge({ uid: props.uid, name: me?.displayName || 'واحد' }, { uid: m.uid, name: m.displayName });
                  setPicking(false);
                  setScreen({ kind: 'online', id });
                } finally {
                  setBusy(false);
                }
              }}
              className="flex w-full items-center gap-2.5 rounded-xl px-2 py-2 active:bg-white/10"
            >
              <FaceCircle uid={m.uid} avatarKey={m.avatarKey} name={m.displayName} size={34} offline={m.presence !== 'online'} />
              <span className="flex-1 truncate text-right text-[14px] font-bold text-[#F1E6D4]">{m.displayName}</span>
              <Sword className="h-4 w-4 text-[#D4AF37]" />
            </button>
          ))}
        </div>
      )}

      {live.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[13px] font-extrabold text-[#F3D98B]">مبارياتك الحين</p>
          {live.map((g) => {
            const opp = g.players[0] === props.uid ? g.players[1] : g.players[0];
            const waitingMe = g.status === 'invite' && g.players[1] === props.uid;
            const myTurn = g.status === 'playing' && sideOf(g, props.uid) === g.turn;
            return (
              <button key={g.id} type="button" onClick={() => setScreen({ kind: 'online', id: g.id })} className="flex w-full items-center gap-2.5 rounded-xl bg-white/[0.05] px-3 py-2.5">
                <FaceCircle uid={opp} avatarKey={props.members.find((m) => m.uid === opp)?.avatarKey || ''} name={nameOf(g, opp)} size={30} />
                <span className="flex-1 truncate text-right text-[13.5px] font-bold text-[#F1E6D4]">{nameOf(g, opp)}</span>
                <span className={`text-[12px] font-bold ${waitingMe || myTurn ? 'text-[#3DDC84]' : 'text-[#B9A68A]'}`}>
                  {waitingMe ? 'يتحداك!' : g.status === 'invite' ? 'ننتظره يقبل' : myTurn ? 'دورك' : 'دوره'}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {recent.length > 0 && (
        <div className="space-y-1">
          <p className="text-[13px] font-extrabold text-[#F3D98B]">آخر المباريات</p>
          {recent.map((g) => {
            const opp = g.players[0] === props.uid ? g.players[1] : g.players[0];
            const mine = sideOf(g, props.uid);
            const res = g.winner === 'draw' ? 'تعادل' : g.winner === mine ? 'فزت' : 'خسرت';
            return (
              <div key={g.id} className="flex items-center justify-between rounded-xl px-3 py-1.5 text-[12.5px] text-[#E8DAC6]">
                <span className="truncate">ضد {nameOf(g, opp)}</span>
                <span className={res === 'فزت' ? 'font-bold text-[#3DDC84]' : 'text-[#B9A68A]'}>{res}</span>
              </div>
            );
          })}
        </div>
      )}
    </MatchFrame>
  );
}
