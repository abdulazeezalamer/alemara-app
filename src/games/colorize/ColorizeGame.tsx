import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Lightning, Robot, SpeakerHigh, SpeakerSlash, Timer, Trophy } from '@phosphor-icons/react';
import type { Member } from '../../types/diwaniya';
import { FaceCircle } from '../../components/FaceCircle';
import { recordGameResult } from '../gameStats';
import { buzz, settings, sfx, unlockAudio } from '../plot4/sfx';
import {
  ATTACK_COST,
  COLS,
  MATCH_SECONDS,
  SHOT_SECONDS,
  VISIBLE,
  attacked,
  botColumn,
  currentShot,
  newBoard,
  rowsLeft,
  shoot,
  spendAttack,
  upcoming,
  type Board,
  type Cell,
  type Row,
  type ShotResult,
} from './engine';

const toAr = (n: number) => n.toLocaleString('ar-EG');

/* ================= Balls (drawn here: colour + its mark) ================= */

const BALL: Array<{ base: string; light: string; dark: string; mark: 'square' | 'plus' | 'diamond' | 'ring' | 'x' | 'none' }> = [
  { base: '#36B437', light: '#9BF08A', dark: '#14601A', mark: 'square' }, // green
  { base: '#E2342F', light: '#FF9A86', dark: '#7A0F0E', mark: 'plus' }, // red
  { base: '#1F6FE5', light: '#8CC2FF', dark: '#0A2E78', mark: 'diamond' }, // blue
  { base: '#8C3FD8', light: '#D2A6FF', dark: '#3E146E', mark: 'ring' }, // purple
  { base: '#F2BE12', light: '#FFF0A0', dark: '#8A5C00', mark: 'x' }, // yellow
  { base: '#DADDE3', light: '#FFFFFF', dark: '#80858F', mark: 'none' }, // white
];

function Mark({ kind }: { kind: (typeof BALL)[number]['mark'] }) {
  const s = { fill: 'none', stroke: 'rgba(255,255,255,0.92)', strokeWidth: 2.6, strokeLinecap: 'round' as const };
  switch (kind) {
    case 'square':
      return <rect x="7.5" y="7.5" width="9" height="9" rx="1.2" {...s} />;
    case 'plus':
      return <path d="M12 6.5v11M6.5 12h11" {...s} />;
    case 'diamond':
      return <path d="M12 6.2 17.8 12 12 17.8 6.2 12Z" {...s} />;
    case 'ring':
      return <circle cx="12" cy="12" r="4.6" {...s} />;
    case 'x':
      return <path d="M7.8 7.8l8.4 8.4M16.2 7.8l-8.4 8.4" {...s} />;
    default:
      return null;
  }
}

function Ball({ c, size, pop }: { c: number; size: number; pop?: boolean }) {
  const b = BALL[c];
  return (
    <span
      className={`relative block rounded-full ${pop ? 'colorize-pop' : ''}`}
      style={{
        width: size,
        height: size,
        background: `radial-gradient(circle at 35% 30%, ${b.light} 0%, ${b.base} 42%, ${b.dark} 100%)`,
        boxShadow: `inset 0 -${size * 0.06}px ${size * 0.1}px rgba(0,0,0,0.35), 0 1px 2px rgba(0,0,0,0.6)`,
      }}
    >
      <svg viewBox="0 0 24 24" className="absolute inset-0 h-full w-full">
        <Mark kind={b.mark} />
      </svg>
    </span>
  );
}

/* ================= Sizes ================= */

function useBox(ref: React.RefObject<HTMLDivElement | null>) {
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
  return box;
}

/* ================= Words that pop over the board ================= */

interface Pop {
  id: number;
  text: string;
  color: string;
}
let popId = 0;

/* ================= The match (you vs the computer) ================= */

function useFaces(members: Member[]) {
  return useMemo(() => {
    const list = members.filter((m) => m.approvalStatus === 'approved');
    return list.length ? list : members;
  }, [members]);
}

function recordOnce(key: string, uid: string, result: 'win' | 'draw' | 'loss') {
  const flag = `alemara:colorizedone:${key}`;
  try {
    if (localStorage.getItem(flag)) return;
    localStorage.setItem(flag, '1');
  } catch {
    /* ignore */
  }
  void recordGameResult(uid, 'colorize', { win: result === 'win', points: result === 'win' ? 10 : result === 'draw' ? 3 : 1 });
}

export function ColorizeMatch({ uid, members, level, onBack }: { uid: string; members: Member[]; level: 'easy' | 'normal'; onBack: () => void }) {
  const faces = useFaces(members);
  const me = members.find((m) => m.uid === uid);
  const [seed, setSeed] = useState(() => Math.floor(Math.random() * 2e9) + 1);
  const [mine, setMine] = useState<Board>(() => newBoard(seed, faces.length));
  const [bot, setBot] = useState<Board>(() => newBoard(seed, faces.length));
  const mineRef = useRef(mine);
  mineRef.current = mine;
  const botRef = useRef(bot);
  botRef.current = bot;

  const rootRef = useRef<HTMLDivElement>(null);
  const shakeRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const box = useBox(rootRef);

  const [aim, setAimState] = useState(4);
  const aimRef = useRef(4);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [shown, setShown] = useState<Row[] | null>(null); // rows to show mid-shot (after the paint)
  const [leaving, setLeaving] = useState<Array<{ row: Row; index: number }>>([]);
  const [painted, setPainted] = useState<Set<string>>(new Set());
  const [freedAt, setFreedAt] = useState<Array<{ key: number; r: number; c: number }>>([]);
  const [bullet, setBullet] = useState<{ key: number; col: number; c: number } | null>(null);
  const [pops, setPops] = useState<Pop[]>([]);
  const [flash, setFlash] = useState(0);
  const [startAt, setStartAt] = useState(Date.now());
  const [shotAt, setShotAt] = useState(Date.now());
  const [now, setNow] = useState(Date.now());
  const [result, setResult] = useState<'win' | 'lose' | 'draw' | null>(null);
  const [askLeave, setAskLeave] = useState(false);
  const [soundOn, setSoundOn] = useState(settings.sound);
  const dragging = useRef(false);
  const timers = useRef<number[]>([]);
  const later = (fn: () => void, ms: number) => {
    timers.current.push(window.setTimeout(fn, ms));
  };
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);

  /* --- sizes --- */
  const cell = Math.max(26, Math.min(44, Math.floor(Math.min((box.w - 12) / COLS, (box.h - 250) / (VISIBLE + 5)))));
  const ballSize = Math.round(cell * 0.9);
  const boardW = cell * COLS;
  const rowTop = (i: number) => (VISIBLE - 1 - i) * cell; // row 0 sits on the red line
  const boardH = VISIBLE * cell;
  const gapH = cell * 2.6;

  const pop = (text: string, color = '#FFF3B0') => {
    const p = { id: ++popId, text, color };
    setPops((x) => [...x, p]);
    later(() => setPops((x) => x.filter((y) => y.id !== p.id)), 1300);
  };
  const shake = (a: number) => {
    if (!settings.shake || !shakeRef.current?.animate) return;
    shakeRef.current.animate(
      [{ transform: 'translate(0,0)' }, { transform: `translate(${a}px,${a * 0.5}px)` }, { transform: `translate(${-a}px,${-a * 0.4}px)` }, { transform: 'translate(0,0)' }],
      { duration: 220, easing: 'ease-out' }
    );
  };

  const playing = !result;

  /* --- the clocks --- */
  useEffect(() => {
    if (!playing) return;
    const t = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(t);
  }, [playing]);
  const matchLeft = Math.max(0, MATCH_SECONDS - Math.floor((now - startAt) / 1000));
  const shotElapsed = busy ? 0 : Math.max(0, now - shotAt);
  const dots = Math.min(4, Math.floor(shotElapsed / 1000));
  const prevDots = useRef(0);
  useEffect(() => {
    if (dots !== prevDots.current && dots > 0 && playing) sfx.tick(dots >= 4);
    prevDots.current = dots;
  }, [dots, playing]);

  /* --- firing --- */
  const fire = (col: number) => {
    if (!playing || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    const before = mineRef.current;
    const c = currentShot(before);
    const { board, res } = shoot(before, col);
    sfx.release();
    setBullet({ key: Date.now(), col, c });
    later(() => {
      setBullet(null);
      sfx.land(0.15);
      buzz(10);
      showShot(before, board, res);
    }, 130);
  };

  const showShot = (before: Board, after: Board, res: ShotResult) => {
    // 1. The paint.
    setShown(res.paintedRows);
    setPainted(new Set(res.painted.map(([r, c]) => `${res.paintedRows[r]?.id}:${c}`)));
    if (res.painted.length > 4) shake(1.5);
    // 2. Faces turn, rows leave like a train, rows drop in.
    later(() => {
      if (res.freed.length) {
        sfx.blink();
        pop(res.freed.length > 1 ? `${res.freed.length}X COMBO` : `+${res.bonus} BONUS`);
        setFreedAt(res.freed.map(([r, c], i) => ({ key: Date.now() + i, r, c })));
        later(() => setFreedAt([]), 600);
      }
      if (res.cleared.length) {
        const gone = res.cleared
          .map((id) => ({ row: res.paintedRows.find((r) => r.id === id)!, index: res.paintedRows.findIndex((r) => r.id === id) }))
          .filter((x) => x.row);
        setLeaving(gone);
        sfx.arrow();
        shake(2 + res.cleared.length * 2);
        buzz([20, 30, 20]);
        if (res.cleared.length > 1) pop(`${res.cleared.length}X COMBO`, '#9BF08A');
        later(() => setLeaving([]), 420);
      }
      if (res.fell) {
        pop(`${res.fell * 4} EXTRA ROWS`, '#FF8A7A');
        sfx.lose();
        shake(5);
        buzz([40, 40, 40]);
      }
      setShown(null);
      setPainted(new Set());
      setMine(after);
      mineRef.current = after;
      later(() => {
        busyRef.current = false;
        setBusy(false);
        setShotAt(Date.now());
        if (rowsLeft(after) === 0) finish('win');
      }, res.cleared.length ? 380 : 120);
    }, 220);
  };

  // Time's up for this ball: it goes where you're aiming.
  useEffect(() => {
    if (!playing || busy || shotElapsed < SHOT_SECONDS * 1000) return;
    fire(aimRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shotElapsed, busy, playing]);

  /* --- attacks --- */
  const sendAttack = () => {
    if (!playing || mineRef.current.score < ATTACK_COST) return;
    const m = spendAttack(mineRef.current);
    setMine(m);
    mineRef.current = m;
    const b = attacked(botRef.current);
    setBot(b);
    botRef.current = b;
    pop('ATTACK SENT', '#8CC2FF');
    sfx.lock();
    buzz(30);
  };

  /* --- the computer plays its own board --- */
  useEffect(() => {
    if (!playing) return;
    const every = level === 'easy' ? 2600 : 1500;
    const t = window.setInterval(() => {
      let b = botRef.current;
      if (b.score >= ATTACK_COST && (level === 'normal' || Math.random() < 0.5)) {
        b = spendAttack(b);
        if (!busyRef.current) {
          const m = attacked(mineRef.current);
          setMine(m);
          mineRef.current = m;
          setFlash((f) => f + 1);
          pop('ATTACK RECEIVED', '#FF8A7A');
          sfx.lock();
          shake(6);
          buzz([30, 30, 60]);
        }
      }
      const { board } = shoot(b, botColumn(b, level));
      botRef.current = board;
      setBot(board);
      if (rowsLeft(board) === 0) finish('lose');
    }, every);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, level]);

  /* --- the end --- */
  const finish = (r: 'win' | 'lose' | 'draw') => {
    setResult((old) => {
      if (old) return old;
      recordOnce(`bot:${seed}`, uid, r === 'win' ? 'win' : r === 'draw' ? 'draw' : 'loss');
      if (r === 'win') sfx.win();
      else if (r === 'lose') sfx.lose();
      return r;
    });
  };
  useEffect(() => {
    if (!playing || matchLeft > 0) return;
    const a = rowsLeft(mineRef.current);
    const b = rowsLeft(botRef.current);
    finish(a < b ? 'win' : a > b ? 'lose' : 'draw');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matchLeft, playing]);

  const restart = () => {
    const s = Math.floor(Math.random() * 2e9) + 1;
    setSeed(s);
    const a = newBoard(s, faces.length);
    const b = newBoard(s, faces.length);
    setMine(a);
    mineRef.current = a;
    setBot(b);
    botRef.current = b;
    setResult(null);
    setStartAt(Date.now());
    setShotAt(Date.now());
    busyRef.current = false;
    setBusy(false);
  };

  /* --- touch: move to aim, let go to fire --- */
  const colAt = (x: number) => {
    const rect = boardRef.current?.getBoundingClientRect();
    if (!rect) return aimRef.current;
    return Math.max(0, Math.min(COLS - 1, Math.floor((x - rect.left) / cell)));
  };
  const setAim = (c: number) => {
    if (c === aimRef.current) return;
    aimRef.current = c;
    setAimState(c);
    sfx.step();
  };
  const onDown = (e: React.PointerEvent) => {
    unlockAudio();
    if ((e.target as HTMLElement).closest('button')) return;
    if (!playing) return;
    dragging.current = true;
    try {
      rootRef.current?.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    setAim(colAt(e.clientX));
  };
  const onMove = (e: React.PointerEvent) => dragging.current && setAim(colAt(e.clientX));
  const onUp = (e: React.PointerEvent) => {
    if (!dragging.current) return;
    dragging.current = false;
    setAim(colAt(e.clientX));
    fire(aimRef.current);
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowLeft') setAim((aimRef.current + COLS - 1) % COLS);
    else if (e.key === 'ArrowRight') setAim((aimRef.current + 1) % COLS);
    else if (e.key === 'Enter' || e.key === ' ') fire(aimRef.current);
    else if (e.key === 'ArrowDown') sendAttack();
    else return;
    e.preventDefault();
  };

  /* --- drawing --- */
  const rows = shown || mine.rows;
  const faceOf = (f: number) => faces[f % Math.max(1, faces.length)];

  const renderCell = (cellv: Cell, rowId: number, c: number) => {
    if (cellv.k === 'f') {
      const m = faceOf(cellv.f);
      return m ? (
        <FaceCircle uid={m.uid} avatarKey={m.avatarKey} name={m.displayName} size={ballSize} />
      ) : (
        <span className="block rounded-full bg-[#2B2B2B]" style={{ width: ballSize, height: ballSize }} />
      );
    }
    return <Ball c={cellv.c} size={ballSize} pop={painted.has(`${rowId}:${c}`)} />;
  };

  const renderRow = (row: Row, i: number, below: Row | undefined, extraClass = '') => (
    <div key={row.id} className={`absolute left-0 ${extraClass}`} style={{ top: rowTop(i), width: boardW, height: cell, transition: 'top 260ms cubic-bezier(.3,.7,.4,1)' }}>
      {/* Joins: same colours touching are stuck together */}
      {row.cells.map((cv, c) => {
        const right = row.cells[c + 1];
        const down = below?.cells[c];
        return (
          <React.Fragment key={`j${c}`}>
            {cv.k === 'b' && right && right.k === 'b' && right.c === cv.c && (
              <span className="absolute" style={{ left: c * cell + cell / 2, top: cell * 0.32, width: cell, height: cell * 0.36, background: BALL[cv.c].base, boxShadow: 'inset 0 -2px 3px rgba(0,0,0,0.35)' }} />
            )}
            {cv.k === 'b' && down && down.k === 'b' && down.c === cv.c && (
              <span className="absolute" style={{ left: c * cell + cell * 0.32, top: cell / 2, width: cell * 0.36, height: cell, background: BALL[cv.c].base, boxShadow: 'inset -2px 0 3px rgba(0,0,0,0.3)' }} />
            )}
          </React.Fragment>
        );
      })}
      {row.cells.map((cv, c) => (
        <span key={c} className="absolute flex items-center justify-center" style={{ left: c * cell, top: 0, width: cell, height: cell, zIndex: 2 }}>
          {renderCell(cv, row.id, c)}
        </span>
      ))}
    </div>
  );

  const myLeft = rowsLeft(mine);
  const botLeft = rowsLeft(bot);
  const nextRow = mine.queue[0];
  const ready = mine.score >= ATTACK_COST;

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
      style={{ background: '#05070D url(/colorize/bg.webp) center bottom / cover no-repeat', touchAction: 'none', paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      <div ref={shakeRef} className="flex h-full flex-col">
        {/* Top bar: rows left (you vs computer), the match clock, your score */}
        <div className="flex shrink-0 items-center justify-between gap-2 bg-black/55 px-3 py-2" dir="ltr">
          <button type="button" onClick={() => (playing ? setAskLeave(true) : onBack())} aria-label="رجوع" className="flex h-9 w-9 items-center justify-center rounded-full text-white/85 active:bg-white/10">
            <ArrowRight weight="bold" className="h-5 w-5 rotate-180" />
          </button>
          <div className="flex items-baseline gap-1.5 font-display font-extrabold">
            <span className="text-[26px] leading-none text-white">{myLeft}</span>
            <span className="text-[13px] text-white/50">vs</span>
            <span className="text-[20px] leading-none text-white/60">{botLeft}</span>
          </div>
          <div className="flex items-center gap-1 text-white/80">
            <Timer weight="bold" className="h-4 w-4" />
            <span className="font-display text-[15px] font-bold tabular-nums">
              {Math.floor(matchLeft / 60)}:{String(matchLeft % 60).padStart(2, '0')}
            </span>
          </div>
          <span className="min-w-[56px] text-right font-display text-[24px] font-extrabold leading-none text-white tabular-nums">{mine.score}</span>
          <button
            type="button"
            aria-label={soundOn ? 'اكتم الصوت' : 'شغّل الصوت'}
            onClick={() => {
              settings.sound = !soundOn;
              setSoundOn(!soundOn);
            }}
            className="flex h-9 w-9 items-center justify-center rounded-full text-white/85 active:bg-white/10"
          >
            {soundOn ? <SpeakerHigh weight="bold" className="h-5 w-5" /> : <SpeakerSlash weight="bold" className="h-5 w-5 opacity-60" />}
          </button>
        </div>

        <div className="flex shrink-0 items-center justify-between px-3 pt-1 text-[11.5px] font-bold text-white/55">
          <span className="flex items-center gap-1">
            <FaceCircle uid={me?.uid} avatarKey={me?.avatarKey || ''} name={me?.displayName || 'أنت'} size={20} />
            {me?.displayName || 'أنت'}
          </span>
          <span className="flex items-center gap-1">
            {level === 'easy' ? 'الكمبيوتر (سهل)' : 'الكمبيوتر'}
            <Robot weight="duotone" className="h-4 w-4" />
          </span>
        </div>

        <div className="relative mx-auto mt-2 shrink-0" style={{ width: boardW }} dir="ltr">
          {/* The next row on its way in */}
          <div className="relative mb-1 rounded-md bg-black/45 ring-1 ring-white/10" style={{ height: cell }}>
            {nextRow &&
              nextRow.cells.map((cv, c) => (
                <span key={c} className="absolute flex items-center justify-center opacity-80" style={{ left: c * cell, width: cell, height: cell }}>
                  {cv.k === 'b' ? <Ball c={cv.c} size={Math.round(ballSize * 0.8)} /> : renderCell(cv, -1, c)}
                </span>
              ))}
          </div>

          {/* The board */}
          <div ref={boardRef} className="relative" style={{ height: boardH + gapH }}>
            <div className="pointer-events-none absolute inset-x-0 top-0 rounded-md" style={{ height: boardH, background: 'linear-gradient(180deg, rgba(0,0,0,0.42), rgba(0,0,0,0.28))' }} />
            {/* Light up the column you're aiming at */}
            {playing && (
              <div
                className="pointer-events-none absolute"
                style={{
                  left: aim * cell + cell * 0.2,
                  width: cell * 0.6,
                  top: boardH,
                  height: gapH,
                  background: 'linear-gradient(0deg, rgba(255,255,255,0.75), rgba(255,255,255,0.12))',
                  filter: 'blur(3px)',
                  transition: 'left 80ms ease-out',
                }}
              />
            )}
            <div className="absolute inset-x-0 top-0" style={{ height: boardH }}>
              {rows.map((row, i) => renderRow(row, i, rows[i - 1]))}
              {leaving.map(({ row, index }) => renderRow({ ...row, id: -row.id }, index, undefined, 'colorize-train'))}
              {freedAt.map((f) => (
                <span
                  key={f.key}
                  className="colorize-burst pointer-events-none absolute rounded-full"
                  style={{ left: f.c * cell - cell * 0.3, top: rowTop(f.r) - cell * 0.3, width: cell * 1.6, height: cell * 1.6, zIndex: 5 }}
                />
              ))}
              {flash > 0 && <span key={flash} className="colorize-flash pointer-events-none absolute inset-0 rounded-md" />}
            </div>
            {/* The red line under the bottom row */}
            <div className="absolute inset-x-0" style={{ top: boardH, height: 2, background: '#FF2A1F', boxShadow: '0 0 6px rgba(255,42,31,0.8)' }} />
            {/* The ball on its way up */}
            {bullet && (
              <span key={bullet.key} className="colorize-shot absolute" style={{ left: bullet.col * cell + (cell - ballSize) / 2, top: boardH + gapH - ballSize, ['--rise' as string]: `${-(gapH - ballSize + cell * 0.1)}px` }}>
                <Ball c={bullet.c} size={ballSize} />
              </span>
            )}
            {/* Words: BONUS, COMBO, ATTACK… */}
            <div className="pointer-events-none absolute inset-x-0 flex flex-col items-center" style={{ top: boardH * 0.3, zIndex: 20 }}>
              {pops.map((p) => (
                <span key={p.id} className="colorize-word font-display text-[24px] font-black" style={{ color: p.color, textShadow: '0 2px 0 #000, 0 0 12px rgba(0,0,0,0.9)' }}>
                  {p.text}
                </span>
              ))}
            </div>
          </div>

          {/* Bottom bar: your ball, the 5-second dots, the next balls, the attack */}
          <div className="mt-1 flex items-center gap-2 rounded-xl bg-black/65 px-2 py-1.5 ring-1 ring-white/10" style={{ height: cell * 1.25 }}>
            <Ball c={currentShot(mine)} size={Math.round(cell * 0.95)} />
            <div className="flex flex-1 items-center gap-1.5">
              {[0, 1, 2, 3].map((d) => (
                <span key={d} className="h-2.5 w-2.5 rounded-full transition-colors" style={{ background: d < dots ? (dots >= 4 ? '#FF5A4A' : '#FFFFFF') : 'rgba(255,255,255,0.22)' }} />
              ))}
            </div>
            {upcoming(mine).map((c, i) => (
              <span key={i} style={{ opacity: i === 0 ? 0.9 : 0.6 }}>
                <Ball c={c} size={Math.round(cell * (i === 0 ? 0.75 : 0.62))} />
              </span>
            ))}
            <button
              type="button"
              onClick={sendAttack}
              aria-label="أرسل هجمة"
              className={`ml-1 flex h-10 w-10 items-center justify-center rounded-full transition ${ready ? 'bg-[#FFD54A] text-black shadow-[0_0_14px_rgba(255,213,74,0.8)]' : 'bg-white/10 text-white/30'}`}
            >
              <Lightning weight="fill" className="h-6 w-6" />
            </button>
          </div>
        </div>
      </div>

      {result && (
        <div className="absolute inset-x-3 top-1/3 z-[95] flex items-center justify-between gap-3 rounded-2xl bg-black/80 p-3 backdrop-blur">
          <span className="flex items-center gap-2 text-[16px] font-extrabold text-[#F3D98B]">
            <Trophy weight="duotone" className="h-6 w-6 shrink-0" />
            {result === 'win' ? 'فزت 🏆' : result === 'draw' ? 'تعادل 🤝' : 'غلبك الكمبيوتر هالمرة'}
          </span>
          <div className="flex gap-2">
            <button type="button" onClick={restart} className="rounded-xl bg-[#D4AF37] px-3 py-2 text-[13px] font-extrabold text-[#1A110B]">
              مرة ثانية
            </button>
            <button type="button" onClick={onBack} className="rounded-xl border border-white/20 px-3 py-2 text-[13px] font-bold text-white/85">
              رجوع
            </button>
          </div>
        </div>
      )}

      {askLeave && (
        <div className="absolute inset-0 z-[99] flex items-center justify-center bg-black/60 p-6">
          <div className="w-full max-w-sm rounded-2xl bg-[#14161C] p-4 text-center">
            <p className="mb-1 text-[15px] font-extrabold text-white">تطلع من المباراة؟</p>
            <p className="mb-4 text-[13px] text-white/60">تنحسب عليك خسارة.</p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  recordOnce(`bot:${seed}`, uid, 'loss');
                  onBack();
                }}
                className="flex-1 rounded-xl bg-[#B3392C] py-2.5 text-[14px] font-extrabold text-white"
              >
                أطلع
              </button>
              <button type="button" onClick={() => setAskLeave(false)} className="flex-1 rounded-xl border border-white/20 py-2.5 text-[14px] font-bold text-white/85">
                أكمّل
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ================= Lobby ================= */

export function Colorize(props: { uid: string; members: Member[]; onBack: () => void }) {
  const [level, setLevel] = useState<'easy' | 'normal' | null>(null);
  if (level) return <ColorizeMatch uid={props.uid} members={props.members} level={level} onBack={() => setLevel(null)} />;
  return (
    <div dir="rtl" className="space-y-3">
      <div className="flex items-center gap-2">
        <button type="button" onClick={props.onBack} aria-label="رجوع" className="flex h-10 w-10 items-center justify-center rounded-full text-[#D4AF37] active:bg-white/10">
          <ArrowRight weight="duotone" className="h-5 w-5" />
        </button>
        <h1 className="font-display text-lg font-extrabold text-[#F3D98B]">Colorize 🔵</h1>
      </div>
      <p className="text-[12.5px] leading-6 text-[#B9A68A]">
        عندك ٢٠ صف كرات ملونة، وبينها وجوه الشباب. اسحب إصبعك تحت للعمود اللي تبيه وفلّت: الكرة تطلع وتلوّن الكرة اللي تضربها وكل الملتصق فيها من نفس لونها.
        صف بلون واحد ينمسح، ووجه محاوط بلون واحد يتحول ويعطيك بونص، ووجه يطيح تحت الخط يجيب لك ٤ صفوف زيادة. كل ٥٠٠ نقطة تفتح لك هجمة ⚡ تلخبط ألوان خصمك. عندك ٥ ثواني لكل كرة، والمباراة ٣ دقايق.
      </p>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={() => setLevel('easy')} className="flex items-center justify-center gap-1.5 rounded-2xl border border-[#D4AF37]/35 py-3 text-[13px] font-bold text-[#E8DAC6]">
          <Robot weight="duotone" className="h-5 w-5 text-[#D4AF37]" /> كمبيوتر سهل
        </button>
        <button type="button" onClick={() => setLevel('normal')} className="flex items-center justify-center gap-1.5 rounded-2xl border border-[#D4AF37]/35 py-3 text-[13px] font-bold text-[#E8DAC6]">
          <Robot weight="duotone" className="h-5 w-5 text-[#D4AF37]" /> كمبيوتر قوي
        </button>
      </div>
      <p className="text-center text-[12px] text-[#8E7963]">التحدي بين الربع جاي بالمرحلة الثانية.</p>
    </div>
  );
}
