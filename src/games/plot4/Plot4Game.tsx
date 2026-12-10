import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowClockwise, ArrowRight, Flag, Robot, SpeakerHigh, SpeakerSlash, Sword, Timer, Trophy, Vibrate } from '@phosphor-icons/react';
import type { Member } from '../../types/diwaniya';
import { FaceCircle } from '../../components/FaceCircle';
import { recordGameResult } from '../gameStats';
import {
  COLS,
  FULL_BOARD_WINNER,
  ROWS,
  boxFor,
  botMove,
  canDrop,
  decode,
  drop,
  emptyBoard,
  isFull,
  nearestOpen,
  turnFor,
  winnerAfter,
  type Board,
  type DropResult,
  type Kind,
  type Side,
  type Turn,
} from './engine';
import {
  ABANDON_SECONDS,
  TURN_SECONDS,
  answer,
  challenge,
  claimAbandoned,
  closeIfStale,
  play,
  rematch,
  resign,
  sideOf,
  watchGame,
  watchMyGames,
  watchPair,
  type Plot4Game as OnlineGame,
  markRematch,
  newMatchId,
} from './online';
import { buzz, settings, sfx, unlockAudio } from './sfx';
import { INVITE_SECONDS } from '../invites';
import { InviteCard, RematchBar, inviteLabel, useLiveMatches } from '../challengeKit';

const toAr = (n: number) => n.toLocaleString('ar-EG');
const sideOfMove = (move: number): Side => (move % 2 === 0 ? 'r' : 'y');

/* ================= Pictures ================= */

const TURN_LETTER = ['l', 's', 'r'] as const;
const crateSrc = (kind: Kind, side: Side, o: Turn) => `/plot4/${kind}-${side}-${TURN_LETTER[o]}.webp`;
const CHUNK_COLOR: Record<Side, string[]> = { r: ['#9A3B2E', '#7A2B21', '#B9503F'], y: ['#F2B640', '#D9962A', '#FFD36B'] };

let preloaded = false;
function preloadPictures() {
  if (preloaded) return;
  preloaded = true;
  const all: string[] = ['/plot4/bg.webp', '/plot4/rail-bar.webp', '/plot4/rail-cap.webp', '/plot4/rail-collar.webp'];
  (['n', 'lock', 'arrow', 'bomb'] as Kind[]).forEach((k) =>
    (['r', 'y'] as Side[]).forEach((s) => ([0, 1, 2] as Turn[]).forEach((o) => all.push(crateSrc(k, s, o))))
  );
  all.forEach((src) => {
    const im = new Image();
    im.src = src;
  });
}

/* ================= Recording points ================= */

/** Matches that ended after this went live are added to «لوحة الأبطال» once per phone. */
const RECORD_FROM = Date.UTC(2026, 11, 7);

function recordOnce(key: string, uid: string, result: 'win' | 'draw' | 'loss' | 'abandoned') {
  const flag = `alemara:plot4done:${key}`;
  try {
    if (localStorage.getItem(flag)) return;
    localStorage.setItem(flag, '1');
  } catch {
    /* ignore */
  }
  const points = result === 'win' ? 10 : result === 'draw' ? 3 : 1;
  void recordGameResult(uid, 'plot4', { win: result === 'win', points });
}

function recordOnline(g: OnlineGame, uid: string) {
  const mine = sideOf(g, uid);
  if (!mine || g.status !== 'done') return;
  const res = g.reason === 'abandoned' ? 'abandoned' : g.winner === 'draw' ? 'draw' : g.winner === mine ? 'win' : 'loss';
  recordOnce(g.id, uid, res);
}

/* ================= Sizes ================= */

interface Layout {
  cell: number; // one column's width
  step: number; // one row's height
  size: number; // the crate picture's size
  railH: number; // the rail zone above the board
  lift: number; // how high the board stands off the floor
  width: number;
  height: number;
}

/** The crate pictures are 192px with the crate ~176px wide, standing 4px off the bottom. */
const CRATE_W = 176 / 192;
const CRATE_FOOT = 4 / 192;
/** The board stands one row above the floor line; the rail hangs three rows above the top row. */
const LIFT_ROWS = 1;
const RAIL_ROWS = 3;

function useLayout(ref: React.RefObject<HTMLDivElement | null>, hudH: number) {
  const [box, setBox] = useState({ w: 360, h: 700 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return useMemo<Layout>(() => {
    const STEP = 0.8; // rows overlap a little: the box above sits on the one below
    const floor = box.h * 0.07;
    const byW = (box.w - 20) / COLS;
    // + the board raised one row off the floor, and the rail three rows higher than the top row.
    const byH = (box.h - hudH - 40 - floor - 24) / (ROWS * STEP + 1.9 + (LIFT_ROWS + RAIL_ROWS) * STEP);
    const cell = Math.max(26, Math.min(70, Math.floor(Math.min(byW, byH))));
    const size = cell / CRATE_W;
    const step = cell * STEP;
    const railH = size * 1.25 + RAIL_ROWS * step;
    const boardH = ROWS * step + (size - step);
    return { cell, step, size, railH, lift: LIFT_ROWS * step, width: cell * COLS, height: railH + boardH };
  }, [box.w, box.h, hudH]);
}

/* ================= Effects ================= */

interface Bit {
  id: number;
  kind: 'dust' | 'chunk' | 'flash';
  x: number;
  y: number;
  s: number;
  dx: number;
  dy: number;
  t: number;
  rot: number;
  color: string;
}
let bitId = 0;

function useBits() {
  const [bits, setBits] = useState<Bit[]>([]);
  const add = useCallback((list: Omit<Bit, 'id'>[]) => {
    const withIds = list.map((b) => ({ ...b, id: ++bitId }));
    setBits((old) => [...old, ...withIds]);
    const ids = new Set(withIds.map((b) => b.id));
    window.setTimeout(() => setBits((old) => old.filter((b) => !ids.has(b.id))), 1100);
  }, []);
  const dust = useCallback(
    (x: number, y: number, power: number, cell: number) => {
      const n = Math.round(3 + power * 16);
      const list: Omit<Bit, 'id'>[] = [];
      for (let i = 0; i < n; i += 1) {
        const dir = i % 2 === 0 ? -1 : 1;
        list.push({
          kind: 'dust',
          x: x + dir * cell * (0.25 + Math.random() * 0.25),
          y: y - Math.random() * 4,
          s: cell * (0.08 + Math.random() * 0.1) * (0.8 + power * 0.6),
          dx: dir * cell * (0.3 + Math.random() * (0.5 + power * 0.9)),
          dy: -cell * (0.1 + Math.random() * (0.25 + power * 0.6)),
          t: 0.45 + Math.random() * 0.35 + power * 0.2,
          rot: 0,
          color: `rgba(${170 + Math.floor(Math.random() * 40)},${160 + Math.floor(Math.random() * 30)},${140 + Math.floor(Math.random() * 30)},0.55)`,
        });
      }
      add(list);
    },
    [add]
  );
  const burst = useCallback(
    (x: number, y: number, side: Side, cell: number, flash: boolean) => {
      const list: Omit<Bit, 'id'>[] = [];
      for (let i = 0; i < 10; i += 1) {
        const a = Math.random() * Math.PI * 2;
        const d = cell * (0.6 + Math.random() * 0.9);
        list.push({
          kind: 'chunk',
          x: x + (Math.random() - 0.5) * cell * 0.5,
          y: y + (Math.random() - 0.5) * cell * 0.5,
          s: cell * (0.1 + Math.random() * 0.14),
          dx: Math.cos(a) * d,
          dy: Math.sin(a) * d + cell * 0.6,
          t: 0.55 + Math.random() * 0.35,
          rot: (Math.random() - 0.5) * 720,
          color: CHUNK_COLOR[side][i % 3],
        });
      }
      for (let i = 0; i < 6; i += 1) {
        const a = Math.random() * Math.PI * 2;
        list.push({
          kind: 'dust',
          x,
          y,
          s: cell * (0.15 + Math.random() * 0.15),
          dx: Math.cos(a) * cell * 0.8,
          dy: Math.sin(a) * cell * 0.6 - cell * 0.3,
          t: 0.7 + Math.random() * 0.3,
          rot: 0,
          color: 'rgba(190,180,165,0.5)',
        });
      }
      if (flash) list.push({ kind: 'flash', x, y, s: cell * 2.4, dx: 0, dy: 0, t: 0.45, rot: 0, color: '' });
      add(list);
    },
    [add]
  );
  return { bits, dust, burst };
}

function Bits({ bits }: { bits: Bit[] }) {
  return (
    <>
      {bits.map((b) =>
        b.kind === 'flash' ? (
          <span key={b.id} className="plot4-flash" style={{ left: b.x - b.s / 2, top: b.y - b.s / 2, width: b.s, height: b.s, zIndex: 70 }} />
        ) : (
          <span
            key={b.id}
            className={b.kind === 'dust' ? 'plot4-dust' : 'plot4-chunk'}
            style={
              {
                left: b.x - b.s / 2,
                top: b.y - b.s / 2,
                width: b.s,
                height: b.s,
                zIndex: 70,
                background: b.color,
                filter: b.kind === 'dust' ? 'blur(1.5px)' : undefined,
                '--dx': `${b.dx}px`,
                '--dy': `${b.dy}px`,
                '--t': `${b.t}s`,
                '--rot': `${b.rot}deg`,
              } as React.CSSProperties
            }
          />
        )
      )}
    </>
  );
}

/* ================= The falling box ================= */

/** Falls from the rail to its place, spinning through its three turns, and stops on `o`. */
function Faller(props: { x: number; from: number; to: number; side: Side; kind: Kind; o: Turn; size: number; onLand: () => void }) {
  const imgRef = useRef<HTMLImageElement>(null);
  const landRef = useRef(props.onLand);
  landRef.current = props.onLand;
  useEffect(() => {
    const dist = Math.max(0, props.to - props.from);
    const dur = 150 + Math.sqrt(dist) * 22;
    const spin: Turn[] = [1, 2, 1, 0];
    let raf = 0;
    const t0 = performance.now();
    let lastFrame = -1;
    let done = false;
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / dur);
      const y = props.from + dist * p * p;
      const el = imgRef.current;
      if (el) {
        el.style.transform = `translate3d(0, ${y - props.size * (1 - CRATE_FOOT)}px, 0)`;
        const f = p >= 1 ? -2 : Math.floor((now - t0) / 65) % 4;
        if (f !== lastFrame) {
          lastFrame = f;
          el.src = crateSrc(props.kind, props.side, p >= 1 ? props.o : spin[f]);
        }
      }
      if (p < 1) raf = requestAnimationFrame(tick);
      else if (!done) {
        done = true;
        landRef.current();
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <img
      ref={imgRef}
      alt=""
      draggable={false}
      src={crateSrc(props.kind, props.side, 1)}
      className="pointer-events-none absolute left-0 top-0"
      style={{
        width: props.size,
        height: props.size,
        marginLeft: props.x - props.size / 2,
        zIndex: 40,
        willChange: 'transform',
        transform: `translate3d(0, ${props.from - props.size * (1 - CRATE_FOOT)}px, 0)`,
      }}
    />
  );
}

/* ================= One match on screen (computer or online) ================= */

interface PlayerInfo {
  name: string;
  uid?: string;
  avatarKey?: string;
  bot?: boolean;
}

interface Anim {
  move: number;
  col: number;
  side: Side;
  kind: Kind;
  o: Turn;
  prev: Board;
  res: DropResult;
  phase: 'fall' | 'blast' | 'settle';
}

interface StageProps {
  title: string;
  board: Board;
  moves: number;
  seed: number;
  playing: boolean;
  turn: Side;
  mySide: Side | null;
  players: Record<Side, PlayerInfo>;
  score: Record<Side, number> | null;
  /** The computer's box sliding along the rail before it lets go. */
  remoteAim?: number | null;
  outcome: { text: string; mine: 'win' | 'lose' | 'draw' } | null;
  winLine: Array<[number, number]> | null;
  onPlay: (col: number) => Promise<boolean> | boolean;
  onBusy?: (busy: boolean) => void;
  onBack: () => void;
  /** Leaving now counts as a loss: ask first, then call this. */
  onLeave?: () => void;
  againLabel?: string;
  onAgain?: () => void;
  /** Online: end the match now (a loss) and stay to see the result. */
  onEnd?: () => void;
  /** Online: «إعادة التحدي» with the same one. */
  onRematch?: () => Promise<void>;
  /** The end screen's rematch row (stays in the game); replaces the plain button. */
  rematchUi?: React.ReactNode;
  children?: React.ReactNode;
}

const HUD = 112;

function Stage(props: StageProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const shakeRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const L = useLayout(rootRef, HUD);
  const LRef = useRef(L);
  LRef.current = L;
  const { bits, dust, burst } = useBits();
  const [aim, setAimState] = useState(3);
  const aimRef = useRef(3);
  const [anim, setAnim] = useState<Anim | null>(null);
  const animRef = useRef<Anim | null>(null);
  animRef.current = anim;
  const [pending, setPending] = useState<{ moves: number; board: Board } | null>(null);
  const [readyAt, setReadyAt] = useState(Date.now());
  const [now, setNow] = useState(Date.now());
  const [askLeave, setAskLeave] = useState<false | 'back' | 'end'>(false);
  const [rematching, setRematching] = useState(false);
  const [soundOn, setSoundOn] = useState(settings.sound);
  const [shakeOn, setShakeOn] = useState(settings.shake);
  const dragging = useRef(false);
  const animated = useRef(new Set<number>());
  const seen = useRef<{ moves: number; board: Board } | null>(null);
  const timers = useRef<number[]>([]);

  useEffect(() => preloadPictures(), []);
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);
  const later = (fn: () => void, ms: number) => {
    timers.current.push(window.setTimeout(fn, ms));
  };

  const busy = Boolean(anim);
  const onBusy = props.onBusy;
  useEffect(() => onBusy?.(busy), [busy, onBusy]);

  const myTurn = props.playing && props.mySide === props.turn;
  const waiting = Boolean(anim) || Boolean(pending && props.moves < pending.moves);
  const live = myTurn && !waiting;

  const setAim = (c: number) => {
    const v = Math.max(0, Math.min(COLS - 1, c));
    if (v === aimRef.current) return;
    aimRef.current = v;
    setAimState(v);
    sfx.step();
    buzz(6);
  };

  /* --- geometry (y is where a crate's foot stands) --- */
  const colX = (c: number) => c * L.cell + L.cell / 2;
  const rowFoot = (r: number) => L.height - r * L.step;
  const hangFoot = L.railH * 0.92;

  const shake = (amp: number) => {
    if (!settings.shake || !shakeRef.current?.animate) return;
    const a = amp;
    shakeRef.current.animate(
      [
        { transform: 'translate(0,0)' },
        { transform: `translate(${a * 0.4}px, ${a}px)` },
        { transform: `translate(${-a * 0.5}px, ${-a * 0.6}px)` },
        { transform: `translate(${a * 0.3}px, ${a * 0.4}px)` },
        { transform: `translate(${-a * 0.2}px, ${-a * 0.2}px)` },
        { transform: 'translate(0,0)' },
      ],
      { duration: 160 + a * 22, easing: 'ease-out' }
    );
  };

  /** Plays one move: the fall, then (for a special box) the blink and the burst, then the boxes settling. */
  const startMove = (prev: Board, move: number, col: number) => {
    if (animated.current.has(move)) return;
    const side = sideOfMove(move);
    const kind = boxFor(props.seed, move);
    const o = turnFor(props.seed, move);
    const res = drop(prev, col, side, kind, o);
    if (!res) return;
    animated.current.add(move);
    setAnim({ move, col, side, kind, o, prev, res, phase: 'fall' });
  };

  const finishMove = () => {
    const a = animRef.current;
    if (a) setPending({ moves: a.move + 1, board: a.res.board });
    setAnim(null);
    setReadyAt(Date.now());
  };

  const boom = (a: Anim) => {
    const G = LRef.current;
    const cx = (c: number) => c * G.cell + G.cell / 2;
    const foot = (r: number) => G.height - r * G.step;
    const all: Array<[number, number]> = [...a.res.blown, [a.col, a.res.row]];
    all.forEach(([c, r], i) => {
      const cell = a.res.landed[c][r];
      if (cell) burst(cx(c), foot(r) - G.step * 0.55, cell.p, G.cell, i === all.length - 1);
    });
    if (a.kind === 'lock') {
      sfx.lock();
      for (let r = 0; r <= a.res.row; r += 1) dust(cx(a.col), foot(r), 0.6, G.cell);
    } else if (a.kind === 'arrow') sfx.arrow();
    else sfx.boom();
    shake(a.kind === 'arrow' ? 7 : 10);
    buzz([30, 30, 60]);
    setAnim((x) => (x ? { ...x, phase: 'settle' } : x));
    later(finishMove, 340);
  };

  const onLand = () => {
    const a = animRef.current;
    if (!a || a.phase !== 'fall') return;
    const power = Math.min(1, (ROWS - a.res.row) / ROWS);
    dust(colX(a.col), rowFoot(a.res.row), power, L.cell);
    shake(2 + power * 5);
    sfx.land(power);
    buzz(12 + Math.round(power * 25));
    if (!a.res.special) {
      setAnim({ ...a, phase: 'settle' });
      later(finishMove, 40);
      return;
    }
    sfx.blink();
    setAnim({ ...a, phase: 'blast' });
    later(() => boom(a), 900);
  };

  /* --- new moves from the parent (the other player, the computer, or mine confirmed) --- */
  useEffect(() => {
    const last = seen.current;
    seen.current = { moves: props.moves, board: props.board };
    if (pending && props.moves >= pending.moves) setPending(null);
    if (!last || props.moves !== last.moves + 1) {
      if (!last || props.moves !== last.moves) {
        animated.current.clear();
        setReadyAt(Date.now());
      }
      return;
    }
    if (animated.current.has(last.moves)) return;
    const col = findCol(last.board, props.board, props.seed, last.moves);
    if (col >= 0) startMove(last.board, last.moves, col);
    else setReadyAt(Date.now());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.moves, props.board]);

  /* --- my release --- */
  const release = (c: number) => {
    if (!live) return;
    const col = canDrop(props.board, c) ? c : nearestOpen(props.board, c);
    if (col < 0) return;
    sfx.release();
    const move = props.moves;
    startMove(props.board, move, col);
    Promise.resolve(props.onPlay(col)).then((good) => {
      if (good === false) {
        animated.current.delete(move);
        setAnim(null);
        setPending(null);
        setReadyAt(Date.now());
      }
    });
  };

  /* --- the clock --- */
  const counting = props.playing && !waiting;
  useEffect(() => {
    if (!counting) return;
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(t);
  }, [counting]);
  const left = counting ? Math.max(0, Math.min(TURN_SECONDS, Math.ceil(TURN_SECONDS - (now - readyAt) / 1000))) : TURN_SECONDS;
  const prevLeft = useRef(left);
  useEffect(() => {
    if (left !== prevLeft.current && counting && myTurn && left > 0) {
      sfx.tick(left <= 2);
      if (left <= 3) buzz(20);
    }
    prevLeft.current = left;
  }, [left, counting, myTurn]);
  // Time's up: the box drops where it hangs.
  const timedOut = useRef(-1);
  useEffect(() => {
    if (!live || left > 0 || timedOut.current === props.moves) return;
    timedOut.current = props.moves;
    release(aimRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [left, live]);

  /* --- the end --- */
  const shownOutcome = props.outcome && !anim ? props.outcome : null;
  const sounded = useRef('');
  useEffect(() => {
    if (!shownOutcome) return;
    const key = `${props.moves}:${shownOutcome.mine}:${shownOutcome.text}`;
    if (sounded.current === key) return;
    sounded.current = key;
    if (shownOutcome.mine === 'win') sfx.win();
    else if (shownOutcome.mine === 'lose') sfx.lose();
  }, [shownOutcome, props.moves]);

  /* --- touch: wherever you touch, the box comes with your finger; let go and it drops --- */
  const colAt = (clientX: number) => {
    const rect = boardRef.current?.getBoundingClientRect();
    if (!rect) return aimRef.current;
    return Math.max(0, Math.min(COLS - 1, Math.floor((clientX - rect.left) / L.cell)));
  };
  const onDown = (e: React.PointerEvent) => {
    unlockAudio();
    if ((e.target as HTMLElement).closest('button')) return;
    if (!live) return;
    dragging.current = true;
    try {
      rootRef.current?.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    setAim(colAt(e.clientX));
  };
  const onMove = (e: React.PointerEvent) => {
    if (dragging.current && live) setAim(colAt(e.clientX));
  };
  const onUp = (e: React.PointerEvent) => {
    if (!dragging.current) return;
    dragging.current = false;
    if (!live) return;
    setAim(colAt(e.clientX));
    release(aimRef.current);
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (!live) return;
    if (e.key === 'ArrowLeft') setAim(aimRef.current - 1);
    else if (e.key === 'ArrowRight') setAim(aimRef.current + 1);
    else if (e.key === 'Enter' || e.key === ' ') release(aimRef.current);
    else return;
    e.preventDefault();
  };

  /* --- what's on the board right now --- */
  const shown: Board = anim
    ? anim.phase === 'fall'
      ? anim.prev
      : anim.phase === 'blast'
        ? anim.res.landed
        : anim.res.board
    : pending && props.moves < pending.moves
      ? pending.board
      : props.board;
  const hit = new Set(anim?.phase === 'blast' ? anim.res.blown.map(([c, r]) => `${c}:${r}`) : []);
  const pulseAt = anim?.phase === 'blast' ? `${anim.col}:${anim.res.row}` : '';
  const settleFall = useMemo(() => {
    const m = new Map<string, number>();
    if (!anim || anim.phase !== 'settle' || !anim.res.special) return m;
    const gone = new Set([...anim.res.blown.map(([c, r]) => `${c}:${r}`), `${anim.col}:${anim.res.row}`]);
    for (let c = 0; c < COLS; c += 1) {
      let i = 0;
      anim.res.landed[c].forEach((_, r) => {
        if (gone.has(`${c}:${r}`)) return;
        if (r > i) m.set(`${c}:${i}`, (r - i) * L.step);
        i += 1;
      });
    }
    return m;
  }, [anim, L.step]);
  const win = new Set(!anim && props.winLine ? props.winLine.map(([c, r]) => `${c}:${r}`) : []);

  const hangSide = props.turn;
  const hangKind = boxFor(props.seed, props.moves);
  const showHang = props.playing && !waiting;
  const hangCol = myTurn ? aim : props.remoteAim ?? 3;
  const landRow = showHang && canDrop(shown, hangCol) ? shown[hangCol].length : -1;

  const crateImg = (c: number, r: number, cell: { p: Side; k: Kind; o: Turn }) => {
    const key = `${c}:${r}`;
    const fall = settleFall.get(key);
    const cls = [
      hit.has(key) ? 'plot4-blink' : '',
      pulseAt === key ? 'plot4-pulse' : '',
      win.has(key) ? 'plot4-glow' : '',
      fall ? 'plot4-settle' : '',
    ].join(' ');
    return (
      <img
        key={`${key}:${cell.p}${cell.k}${cell.o}`}
        alt=""
        draggable={false}
        src={crateSrc(cell.k, cell.p, cell.o)}
        className={`pointer-events-none absolute ${cls}`}
        style={
          {
            width: L.size,
            height: L.size,
            left: colX(c) - L.size / 2,
            top: rowFoot(r) - L.size * (1 - CRATE_FOOT),
            zIndex: 10 + r,
            '--fall': `${fall || 0}px`,
          } as React.CSSProperties
        }
      />
    );
  };

  const railH = L.size * 0.42;

  return (
    <div
      ref={rootRef}
      dir="rtl"
      tabIndex={0}
      onKeyDown={onKey}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={() => (dragging.current = false)}
      className="fixed inset-0 z-[90] select-none overflow-hidden outline-none"
      style={{
        background: '#070707 url(/plot4/bg.webp) center bottom / cover no-repeat',
        touchAction: 'none',
        paddingTop: 'env(safe-area-inset-top)',
        paddingBottom: 'env(safe-area-inset-bottom)',
      }}
    >
      <div ref={shakeRef} className="flex h-full flex-col">
        {/* Top: the two players, the clock and the score */}
        <div className="relative flex shrink-0 items-start justify-between px-3 pt-2" style={{ height: HUD }}>
          <PlayerCorner info={props.players.r} side="r" active={props.playing && props.turn === 'r'} />
          <div className="flex flex-col items-center pt-1">
            <div className="flex items-center gap-1.5" dir="ltr">
              <Timer weight="bold" className={`h-6 w-6 ${counting && left <= 2 ? 'text-[#FF5A4A]' : 'text-[#E9E2D6]'}`} />
              <span
                key={counting ? `${props.moves}:${left}` : 'idle'}
                className={`font-display text-[34px] font-extrabold leading-none ${counting && left <= 2 ? 'plot4-pop-hard text-[#FF5A4A]' : 'plot4-pop text-[#F4EEE4]'}`}
                style={{ minWidth: 28, textAlign: 'center' }}
              >
                {props.playing ? toAr(left) : '–'}
              </span>
            </div>
            {props.score && (
              <div className="mt-1.5 flex items-center gap-2 font-display text-[15px] font-extrabold" dir="ltr">
                <span className="text-[#F2B640]">{toAr(props.score.y)}</span>
                <span className="text-[#8E8577]">–</span>
                <span className="text-[#D25A48]">{toAr(props.score.r)}</span>
              </div>
            )}
          </div>
          <PlayerCorner info={props.players.y} side="y" active={props.playing && props.turn === 'y'} />
        </div>

        {/* Back, sound and shake */}
        <div className="flex shrink-0 items-center justify-between px-2">
          <button
            type="button"
            onClick={() => (props.onLeave ? setAskLeave('back') : props.onBack())}
            aria-label="رجوع"
            className="flex h-10 w-10 items-center justify-center rounded-full text-[#E9E2D6] active:bg-white/10"
          >
            <ArrowRight weight="bold" className="h-5 w-5" />
          </button>
          <span className="truncate px-2 text-[12.5px] font-bold text-[#9C9284]">{props.title}</span>
          <div className="flex items-center">
            {props.playing && props.onLeave && (
              <button
                type="button"
                onClick={() => setAskLeave('end')}
                className="ml-1 flex items-center gap-1 rounded-full border border-white/15 px-2.5 py-1.5 text-[12px] font-bold text-[#E9E2D6] active:bg-white/10"
              >
                <Flag weight="fill" className="h-3.5 w-3.5 text-[#E07A6A]" /> إنهاء
              </button>
            )}
            <button
              type="button"
              aria-label={soundOn ? 'اكتم الصوت' : 'شغّل الصوت'}
              onClick={() => {
                settings.sound = !soundOn;
                setSoundOn(!soundOn);
              }}
              className="flex h-10 w-10 items-center justify-center rounded-full text-[#E9E2D6] active:bg-white/10"
            >
              {soundOn ? <SpeakerHigh weight="bold" className="h-5 w-5" /> : <SpeakerSlash weight="bold" className="h-5 w-5 opacity-60" />}
            </button>
            <button
              type="button"
              aria-label={shakeOn ? 'وقّف هزة الشاشة' : 'شغّل هزة الشاشة'}
              onClick={() => {
                settings.shake = !shakeOn;
                setShakeOn(!shakeOn);
              }}
              className="flex h-10 w-10 items-center justify-center rounded-full text-[#E9E2D6] active:bg-white/10"
            >
              <Vibrate weight="bold" className={`h-5 w-5 ${shakeOn ? '' : 'opacity-40'}`} />
            </button>
          </div>
        </div>

        <div className="flex-1" />

        {/* Rail + board */}
        <div className="relative mx-auto shrink-0" style={{ width: L.width, height: L.height, marginBottom: `calc(7vh + ${L.lift}px)` }} dir="ltr">
          <div ref={boardRef} className="absolute inset-0">
            {/* The rail */}
            <div className="pointer-events-none absolute" style={{ left: -railH * 0.6, right: -railH * 0.6, top: hangFoot - L.size * 0.5 - railH / 2, height: railH, zIndex: 2 }}>
              <div className="absolute inset-y-0" style={{ left: railH * 0.45, right: railH * 0.45, background: 'url(/plot4/rail-bar.webp) center / 100% 100%' }} />
              <img alt="" src="/plot4/rail-cap.webp" className="absolute left-0 top-0 h-full" style={{ width: railH * 0.55 }} draggable={false} />
              <img alt="" src="/plot4/rail-cap.webp" className="absolute right-0 top-0 h-full" style={{ width: railH * 0.55, transform: 'scaleX(-1)' }} draggable={false} />
            </div>
            {/* The box hanging on it, with its two collars */}
            {showHang && (
              <div
                className="pointer-events-none absolute"
                style={{ left: colX(hangCol) - L.size / 2, top: hangFoot - L.size * (1 - CRATE_FOOT), width: L.size, height: L.size, transition: 'left 90ms ease-out', zIndex: 45 }}
              >
                <img alt="" src={crateSrc(hangKind, hangSide, 1)} draggable={false} className="h-full w-full" style={{ opacity: myTurn || props.remoteAim != null ? 1 : 0.6 }} />
                {(['l', 'r'] as const).map((s) => (
                  <img
                    key={s}
                    alt=""
                    src="/plot4/rail-collar.webp"
                    draggable={false}
                    className="absolute"
                    style={{
                      height: railH * 1.08,
                      width: railH * 0.45,
                      top: L.size * 0.5 - railH * 0.54,
                      [s === 'l' ? 'left' : 'right']: L.size * (1 - CRATE_W) * 0.5 - railH * 0.36,
                    }}
                  />
                ))}
              </div>
            )}
            {/* The light showing where it will land */}
            {showHang && myTurn && landRow >= 0 && (
              <>
                <div
                  className="pointer-events-none absolute"
                  style={{
                    left: colX(hangCol) - L.cell * 0.34,
                    width: L.cell * 0.68,
                    top: hangFoot,
                    height: Math.max(0, rowFoot(landRow) - L.step - hangFoot),
                    background: 'linear-gradient(180deg, rgba(255,236,190,0.30), rgba(255,236,190,0.08))',
                    filter: 'blur(2px)',
                    transition: 'left 90ms ease-out, height 90ms ease-out',
                    zIndex: 5,
                  }}
                />
                <div
                  className="pointer-events-none absolute rounded-[6px]"
                  style={{
                    left: colX(hangCol) - L.cell * 0.46,
                    width: L.cell * 0.92,
                    top: rowFoot(landRow) - L.step * 1.12,
                    height: L.step * 1.08,
                    border: '2px solid rgba(255,236,190,0.75)',
                    boxShadow: '0 0 14px rgba(255,226,150,0.55), inset 0 0 12px rgba(255,226,150,0.35)',
                    background: 'rgba(255,236,190,0.08)',
                    transition: 'left 90ms ease-out, top 90ms ease-out',
                    zIndex: 6 + landRow,
                  }}
                />
              </>
            )}
            {/* The boxes */}
            {shown.map((col, c) => col.map((cell, r) => crateImg(c, r, cell)))}
            {anim?.phase === 'blast' && anim.kind === 'arrow' && (
              <div
                className="pointer-events-none absolute"
                style={{
                  left: colX(anim.col) - 3,
                  width: 6,
                  top: rowFoot(anim.res.row) - L.step,
                  height: rowFoot(0) - rowFoot(anim.res.row) + L.step * 0.2,
                  background: 'linear-gradient(180deg, rgba(255,255,255,0.9), rgba(255,230,160,0.4))',
                  boxShadow: '0 0 12px rgba(255,240,200,0.9)',
                  zIndex: 60,
                }}
              />
            )}
            {anim?.phase === 'fall' && (
              <Faller
                key={anim.move}
                x={colX(anim.col)}
                from={hangFoot}
                to={rowFoot(anim.res.row)}
                side={anim.side}
                kind={anim.kind}
                o={anim.o}
                size={L.size}
                onLand={onLand}
              />
            )}
            <Bits bits={bits} />
          </div>
        </div>
      </div>

      {props.children}

      {shownOutcome && (
        <div className="absolute inset-x-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-black/75 p-3 backdrop-blur" style={{ top: HUD + 52, zIndex: 95 }}>
          <span className="flex items-center gap-2 text-[16px] font-extrabold text-[#F3D98B]">
            <Trophy weight="duotone" className="h-6 w-6 shrink-0" />
            {shownOutcome.text}
          </span>
          <div className="flex shrink-0 gap-2">
            {props.onRematch && !props.rematchUi && (
              <button
                type="button"
                disabled={rematching}
                onClick={() => {
                  setRematching(true);
                  props.onRematch!().finally(() => setRematching(false));
                }}
                className="flex items-center gap-1 rounded-xl bg-[#D4AF37] px-3 py-2 text-[13px] font-extrabold text-[#1A110B] disabled:opacity-60"
              >
                <ArrowClockwise weight="bold" className="h-4 w-4" /> {rematching ? '…' : 'إعادة التحدي'}
              </button>
            )}
            <button
              type="button"
              onClick={props.onAgain || props.onBack}
              className={
                props.onRematch || props.rematchUi
                  ? 'rounded-xl border border-white/20 px-3 py-2 text-[13px] font-bold text-white/85'
                  : 'rounded-xl bg-[#D4AF37] px-4 py-2 text-[13px] font-extrabold text-[#1A110B]'
              }
            >
              {props.againLabel || 'مرة ثانية'}
            </button>
          </div>
          {props.rematchUi}
        </div>
      )}

      {askLeave && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/60 p-6" style={{ zIndex: 99 }}>
          <div className="w-full max-w-sm rounded-2xl bg-[#1B1612] p-4 text-center">
            <p className="mb-1 text-[15px] font-extrabold text-[#F1E6D4]">{askLeave === 'end' ? 'تنهي المباراة؟' : 'تطلع من المباراة؟'}</p>
            <p className="mb-4 text-[13px] text-[#B9A68A]">تنحسب عليك خسارة.</p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  const mode = askLeave;
                  setAskLeave(false);
                  if (mode === 'end' && props.onEnd) {
                    // Online: the match ends here and the result shows, with «إعادة التحدي».
                    props.onEnd();
                    return;
                  }
                  props.onLeave?.();
                  props.onBack();
                }}
                className="flex-1 rounded-xl bg-[#B3392C] py-2.5 text-[14px] font-extrabold text-white"
              >
                {askLeave === 'end' ? 'أنهيها' : 'أطلع'}
              </button>
              <button type="button" onClick={() => setAskLeave(false)} className="flex-1 rounded-xl border border-white/20 py-2.5 text-[14px] font-bold text-[#E8DAC6]">
                أكمّل
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Which column the last move went in (the one that turns the old board into the new one). */
function findCol(prev: Board, next: Board, seed: number, move: number): number {
  const side = sideOfMove(move);
  const want = JSON.stringify(next);
  for (let c = 0; c < COLS; c += 1) {
    const res = drop(prev, c, side, boxFor(seed, move), turnFor(seed, move));
    if (res && JSON.stringify(res.board) === want) return c;
  }
  return -1;
}

function PlayerCorner({ info, side, active }: { info: PlayerInfo; side: Side; active: boolean }) {
  return (
    <div className="flex w-[34%] flex-col items-center gap-1">
      <div className="flex items-center gap-1.5">
        {info.bot ? (
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10">
            <Robot weight="duotone" className="h-7 w-7 text-[#E9E2D6]" />
          </span>
        ) : (
          <FaceCircle uid={info.uid} avatarKey={info.avatarKey || ''} name={info.name} size={44} />
        )}
        <img alt="" src={crateSrc('n', side, 1)} className="h-10 w-10" draggable={false} />
      </div>
      <span
        className={`max-w-full truncate text-[13.5px] font-extrabold transition-colors ${active ? 'text-white' : 'text-[#7C7468]'}`}
        style={active ? { textShadow: '0 0 10px rgba(255,255,255,0.35)' } : undefined}
      >
        {info.name}
      </span>
    </div>
  );
}

/* ================= Against the computer ================= */

function BotMatch({ me, uid, level, onBack }: { me: Member | undefined; uid: string; level: 'easy' | 'normal'; onBack: () => void }) {
  const [seed, setSeed] = useState(() => Math.floor(Math.random() * 2e9) + 1);
  const [board, setBoard] = useState<Board>(emptyBoard);
  const [moves, setMoves] = useState(0);
  const [result, setResult] = useState<{ winner: Side | 'draw'; line: Array<[number, number]> | null } | null>(null);
  const [score, setScore] = useState<Record<Side, number>>({ r: 0, y: 0 });
  const [busy, setBusy] = useState(false);
  const [botAim, setBotAim] = useState<number | null>(null);
  const turn = sideOfMove(moves);
  const stateRef = useRef({ board, moves, seed });
  stateRef.current = { board, moves, seed };

  const apply = (c: number, side: Side) => {
    const { board: b, moves: m, seed: s } = stateRef.current;
    if (sideOfMove(m) !== side) return false;
    const res = drop(b, c, side, boxFor(s, m), turnFor(s, m));
    if (!res) return false;
    stateRef.current = { board: res.board, moves: m + 1, seed: s };
    setBoard(res.board);
    setMoves(m + 1);
    const w = winnerAfter(res.board, side);
    const r = w ? { winner: w.side, line: w.line } : isFull(res.board) ? { winner: FULL_BOARD_WINNER, line: null } : null;
    if (r) {
      setResult(r);
      setScore((sc) => ({ ...sc, [r.winner]: sc[r.winner] + 1 }));
      recordOnce(`bot:${s}`, uid, r.winner === 'r' ? 'win' : 'loss');
    }
    return true;
  };

  // The computer slides its box along the rail to its column, then lets go.
  useEffect(() => {
    if (result || busy || turn !== 'y') return;
    const c = botMove(board, 'y', boxFor(seed, moves), boxFor(seed, moves + 1), level);
    if (c < 0) return;
    const ts: number[] = [];
    let at = 3;
    setBotAim(at);
    let t = 380;
    while (at !== c) {
      at += at < c ? 1 : -1;
      const v = at;
      ts.push(
        window.setTimeout(() => {
          setBotAim(v);
          sfx.step();
        }, t)
      );
      t += 120;
    }
    ts.push(
      window.setTimeout(() => {
        sfx.release();
        apply(c, 'y');
        setBotAim(null);
      }, t + 260)
    );
    return () => ts.forEach((x) => window.clearTimeout(x));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turn, result, busy, board]);

  const restart = () => {
    setSeed(Math.floor(Math.random() * 2e9) + 1);
    setBoard(emptyBoard());
    setMoves(0);
    setResult(null);
    setBotAim(null);
  };

  const outcome: StageProps['outcome'] = result
    ? result.winner === 'draw'
      ? { text: 'تعادل 🤝', mine: 'draw' }
      : result.winner === 'r'
        ? { text: 'فزت على الكمبيوتر 🏆', mine: 'win' }
        : { text: result.line ? 'غلبك الكمبيوتر هالمرة' : 'امتلت اللوحة، ويفوز اللي بدأ ثاني', mine: 'lose' }
    : null;

  return (
    <Stage
      key={seed}
      title={level === 'easy' ? 'ضد الكمبيوتر (سهل)' : 'ضد الكمبيوتر'}
      board={board}
      moves={moves}
      seed={seed}
      playing={!result}
      turn={turn}
      mySide="r"
      players={{ r: { name: me?.displayName || 'أنت', uid: me?.uid, avatarKey: me?.avatarKey }, y: { name: 'الكمبيوتر', bot: true } }}
      score={score}
      remoteAim={turn === 'y' ? botAim : null}
      outcome={outcome}
      winLine={result?.line ?? null}
      onPlay={(c) => apply(c, 'r')}
      onBusy={setBusy}
      onBack={onBack}
      onLeave={moves > 0 && !result ? () => recordOnce(`bot:${seed}`, uid, 'loss') : undefined}
      onAgain={restart}
    />
  );
}

/* ================= Online match ================= */

function OnlineMatch(props: { id: string; uid: string; members: Member[]; onBack: () => void; onSwitch: (id: string) => void }) {
  const [g, setG] = useState<OnlineGame | null | undefined>(undefined);
  const [pair, setPair] = useState<Record<string, number> | null>(null);
  const claimed = useRef('');

  useEffect(() => watchGame(props.id, setG), [props.id]);
  const opp = g ? (g.players[0] === props.uid ? g.players[1] : g.players[0]) : '';
  useEffect(() => (opp ? watchPair(props.uid, opp, (p) => setPair(p ? p.wins : null)) : undefined), [opp, props.uid]);

  const mySide = g ? sideOf(g, props.uid) : null;
  const board = useMemo(() => decode(g?.cols), [g?.cols]);
  const playing = g?.status === 'playing';
  const myTurn = Boolean(playing && mySide === g?.turn);

  // The other one's turn, and he's been gone too long: the win is mine.
  useEffect(() => {
    if (!g || !playing || myTurn) return;
    const t = window.setInterval(() => {
      const at = g.turnAt?.toMillis() ?? 0;
      const key = `${g.id}:${g.moves}`;
      if (at && Date.now() - at > ABANDON_SECONDS * 1000 && claimed.current !== key) {
        claimed.current = key;
        void claimAbandoned(g, props.uid);
      }
    }, 2000);
    return () => window.clearInterval(t);
  }, [g, playing, myTurn, props.uid]);

  useEffect(() => {
    if (g && g.status === 'done') recordOnline(g, props.uid);
  }, [g, props.uid]);

  // My challenge nobody answered in a minute: it's taken back.
  const createdMs = g?.createdAt?.toMillis() ?? 0;
  useEffect(() => {
    if (!g || g.status !== 'invite' || mySide !== 'r') return;
    const start = createdMs || Date.now();
    const t = window.setTimeout(() => void resign(g, props.uid), Math.max(0, start + INVITE_SECONDS * 1000 - Date.now()));
    return () => window.clearTimeout(t);
  }, [g?.id, g?.status, createdMs, mySide, props.uid]); // eslint-disable-line react-hooks/exhaustive-deps

  if (g === undefined || g === null || !mySide) {
    return (
      <MatchFrame onBack={props.onBack} title="Plot4">
        <p className="py-10 text-center text-[#B9A68A]">{g === undefined ? 'يحمّل…' : 'هالمباراة ما عادت موجودة.'}</p>
      </MatchFrame>
    );
  }

  const member = (i: 0 | 1) => props.members.find((m) => m.uid === g.players[i]);
  const name = (i: 0 | 1) => member(i)?.displayName || g.names[i] || '…';
  const w = g.status === 'done' && g.winner && g.winner !== 'draw' ? winnerAfter(board, g.winner as Side) : null;

  let outcome: StageProps['outcome'] = null;
  if (g.status === 'done') {
    if (g.reason === 'abandoned') outcome = { text: 'ما كملت، طلعتوا الاثنين (نقطة لكل واحد)', mine: 'draw' };
    else if (g.winner === 'draw') outcome = { text: 'تعادل 🤝', mine: 'draw' };
    else if (g.winner === mySide) outcome = { text: g.reason === 'left' ? 'فزت، خصمك طلع 🏆' : w ? 'فزت 🏆' : 'امتلت اللوحة، وفزت لأنك بديت ثاني 🏆', mine: 'win' };
    else outcome = { text: g.reason === 'left' ? 'خسرت بالانسحاب' : w ? 'خسرت هالمرة' : 'امتلت اللوحة، ويفوز اللي بدأ ثاني', mine: 'lose' };
  }

  const oppIdx: 0 | 1 = mySide === 'r' ? 1 : 0;
  const doRematch = async () => {
    const meIdx: 0 | 1 = oppIdx === 1 ? 0 : 1;
    const id = await rematch(g, { uid: props.uid, name: name(meIdx) }, { uid: g.players[oppIdx], name: name(oppIdx) });
    props.onSwitch(id);
  };

  // Not started yet: a plain card, not the board. Leaving it costs nothing.
  if (g.status === 'invite' || g.status === 'declined') {
    const backOut = () => {
      if (g.status === 'invite' && mySide === 'r') void resign(g, props.uid);
      props.onBack();
    };
    return (
      <InviteCard
        title="Plot4"
        name={name(oppIdx)}
        game={g}
        uid={props.uid}
        onAccept={() => void answer(g, true)}
        onDecline={() => void answer(g, false).then(props.onBack)}
        onCancel={() => void resign(g, props.uid).then(props.onBack)}
        onRematch={() => void doRematch()}
        onBack={backOut}
      />
    );
  }

  const score = pair ? { r: pair[g.players[0]] ?? 0, y: pair[g.players[1]] ?? 0 } : null;

  return (
    <Stage
      title={`Plot4 · ${name(mySide === 'r' ? 1 : 0)}`}
      board={board}
      moves={g.moves}
      seed={g.seed}
      playing={Boolean(playing)}
      turn={g.turn}
      mySide={mySide}
      players={{
        r: { name: name(0), uid: g.players[0], avatarKey: member(0)?.avatarKey },
        y: { name: name(1), uid: g.players[1], avatarKey: member(1)?.avatarKey },
      }}
      score={score}
      outcome={outcome}
      winLine={w?.line ?? null}
      onPlay={(c) => play(g.id, props.uid, c).catch(() => false)}
      onBack={props.onBack}
      onLeave={
        playing
          ? () => {
              recordOnce(g.id, props.uid, 'loss');
              void resign(g, props.uid);
            }
          : undefined
      }
      onEnd={playing ? () => {
        recordOnce(g.id, props.uid, 'loss');
        void resign(g, props.uid);
      } : undefined}
      onRematch={g.status === 'done' ? doRematch : undefined}
      rematchUi={
        g.status === 'done' ? (
          <RematchBar
            old={g}
            uid={props.uid}
            theirName={name(oppIdx)}
            api={{
              watch: watchGame,
              newId: newMatchId,
              create: (id: string) => challenge({ uid: props.uid, name: name(oppIdx === 1 ? 0 : 1) }, { uid: g.players[oppIdx], name: name(oppIdx) }, id),
              mark: markRematch,
              answer,
              cancel: (x) => resign(x, props.uid),
            }}
            onStart={props.onSwitch}
          />
        ) : undefined
      }
      againLabel="رجوع"
      onAgain={props.onBack}
    />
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
  const { live, waitingFor } = useLiveMatches(games, props.uid, (g) => resign(g, props.uid));
  useEffect(() => preloadPictures(), []);

  // Matches nobody finished (both left) end with a point each; finished ones count once.
  useEffect(() => {
    games.forEach((g) => {
      if (g.status === 'playing') void closeIfStale(g, props.uid);
      else if (g.status === 'done' && (g.updatedAt?.toMillis() ?? 0) >= RECORD_FROM) recordOnline(g, props.uid);
    });
  }, [games, props.uid]);

  if (screen.kind === 'bot') return <BotMatch me={me} uid={props.uid} level={screen.level} onBack={() => setScreen({ kind: 'lobby' })} />;
  if (screen.kind === 'online')
    return (
      <OnlineMatch
        key={screen.id}
        id={screen.id}
        uid={props.uid}
        members={props.members}
        onBack={() => setScreen({ kind: 'lobby' })}
        onSwitch={(id) => setScreen({ kind: 'online', id })}
      />
    );

  const others = props.members.filter((m) => m.uid !== props.uid && m.approvalStatus === 'approved');
  const recent = games.filter((g) => g.status === 'done').slice(0, 6);
  const nameOf = (g: OnlineGame, uid: string) =>
    props.members.find((m) => m.uid === uid)?.displayName || g.names[g.players.indexOf(uid)] || '…';

  return (
    <MatchFrame onBack={props.onBack} title="Plot4 ⚔️">
      <p className="text-[12.5px] leading-6 text-[#B9A68A]">
        صفّ أربعة صناديق بلونك ورا بعض (عرضي أو طولي أو درج). المس الشاشة وحرّك إصبعك، والصندوق يمشي معك على السكة، وأول ما تفلت ينزل. عندك ٦ ثواني بكل دور.
        والصناديق الخاصة تشتغل وتختفي: 🔒 يمسح العمود، ⬇️ يفجّر آخر صندوق تحت، و◎ يفجّر اللي تحته ويمينه ويساره.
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
                // Already waiting for him: open that one instead of sending another.
                const open = waitingFor(m.uid);
                if (open) {
                  setPicking(false);
                  setScreen({ kind: 'online', id: open.id });
                  return;
                }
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
                  {g.status === 'invite' ? inviteLabel(g, props.uid) : myTurn ? 'دورك' : 'دوره'}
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
            const res = g.reason === 'abandoned' ? 'ما كملت' : g.winner === 'draw' ? 'تعادل' : g.winner === mine ? 'فزت' : 'خسرت';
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
