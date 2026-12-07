import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowClockwise, ArrowRight, Check, Flag, Question, Robot, SpeakerHigh, SpeakerSlash, Sword, Trophy, WifiSlash, X } from '@phosphor-icons/react';
import type { Member } from '../../types/diwaniya';
import { FaceCircle } from '../../components/FaceCircle';
import { recordGameResult } from '../gameStats';
import { INVITE_SECONDS } from '../invites';
import { buzz, settings, unlockAudio } from '../plot4/sfx';
import { se2dSfx } from './sfx';
import { thinkShot, type Level } from './ai';
import {
  H,
  R,
  STEPS_PER_SEC,
  TURN_SECONDS,
  TX,
  TY,
  W,
  WIN_POINTS,
  aimPasses,
  beginShot,
  bestDisc,
  finishTurn,
  makeShot,
  newTable,
  replay,
  sideDiscs,
  startPos,
  stepSim,
  travelFor,
  type Shot,
  type Sim,
  type TableState,
  type TurnResult,
} from './engine';
import { answer, challenge, finishGame, indexOf, joinShots, leave, rematch, starterOf, watchGame, watchMyGames, type Se2dGame } from './online';

/**
 * SE2D — three discs each on a street floor with a manhole in the middle (rules and numbers from
 * the old game; the floor and discs are Azeez's drawings, everything else is drawn here).
 *
 * Your turn: tap one of your discs, then hold the lever under the table — sideways turns the arrow,
 * down adds power (green is steady, red shakes), let go and it flies. It must pass between your
 * other two discs or all three go back. Each of your discs in the manhole after your turn is a
 * point; ten points, or all three in at once, wins.
 */

const IMG_SRC = {
  field: '/se2d/field.webp',
  y: '/se2d/disc-y.webp',
  yi: '/se2d/disc-y-in.webp',
  r: '/se2d/disc-r.webp',
  ri: '/se2d/disc-r-in.webp',
};
type ImgKey = keyof typeof IMG_SRC;
const imgCache: Partial<Record<ImgKey, HTMLImageElement>> = {};
function img(k: ImgKey): HTMLImageElement {
  let el = imgCache[k];
  if (!el) {
    el = new Image();
    el.decoding = 'async';
    el.src = IMG_SRC[k];
    imgCache[k] = el;
  }
  return el;
}

/** Lever: sideways turns the arrow (radians per pixel), down pulls the power. */
const TURN_PER_PX = Math.PI / 420;
const DEAD_PX = 10;
/** Above this power the arrow starts to shake. */
const STEADY = 0.75;
const SHAKE_MAX = (12 * Math.PI) / 180;
const AFTER_MS = 1400;
/** Online: his turn ran out and nothing came — my phone plays his empty turn after this grace. */
const CLAIM_GRACE_S = 12;

const shakeAt = (t: number, power: number) => {
  if (power <= STEADY) return 0;
  const amp = ((power - STEADY) / (1 - STEADY)) * SHAKE_MAX;
  return amp * (0.55 * Math.sin(t * 0.0071) + 0.3 * Math.sin(t * 0.0173 + 1.3) + 0.15 * Math.sin(t * 0.031 + 2.1));
};

function recordOnce(key: string, uid: string, win: boolean) {
  const flag = `alemara:se2ddone:${key}`;
  try {
    if (localStorage.getItem(flag)) return;
    localStorage.setItem(flag, '1');
  } catch {
    /* ignore */
  }
  void recordGameResult(uid, 'se2d', { win, points: win ? 10 : 1 });
}

interface Pop {
  id: number;
  text: string;
  color: string;
}
let popId = 0;

type Phase = 'mine' | 'theirs' | 'moving' | 'after' | 'over';

interface OnlineSide {
  gid: string;
  mySide: 0 | 1;
  starter: 0 | 1;
  uid: string;
  name: string;
  avatarKey: string;
  status: Se2dGame['status'];
  /** From the match doc once it's done (null before). */
  iWon: boolean | null;
  reason: Se2dGame['reason'];
  onLeave: () => void;
  onEnd: () => void;
  onRematch: () => Promise<void>;
}

export function Se2dMatch({ uid, members, level, onBack, online }: { uid: string; members: Member[]; level: Level; onBack: () => void; online?: OnlineSide }) {
  const me = members.find((m) => m.uid === uid);
  const mySide: 0 | 1 = online ? online.mySide : 0;
  const flip = mySide === 1;
  const theirSide: 0 | 1 = mySide === 0 ? 1 : 0;

  const [round, setRound] = useState(0);
  const starter = useMemo<0 | 1>(() => (online ? online.starter : Math.random() < 0.5 ? 0 : 1), [online?.starter, round]); // eslint-disable-line react-hooks/exhaustive-deps

  const table = useRef<TableState>(newTable(starter));
  const sim = useRef<Sim | null>(null);
  const phase = useRef<Phase>('theirs');
  const applied = useRef(0); // shots started on this table
  const queue = useRef<Map<number, Shot>>(new Map());
  const sel = useRef(0); // my disc 0..2
  const aim = useRef({ angle: 0, power: 0, holding: false });
  const botAim = useRef<{ d: number; angle: number; power: number } | null>(null);
  const blink = useRef<{ side: 0 | 1; until: number } | null>(null);
  const deadline = useRef(0);
  const lastTick = useRef(0);
  const line = useRef<ReturnType<typeof joinShots> | null>(null);
  /** The gate of the shot on the table: which disc, and a green/red flash. */
  const shotOf = useRef<{ side: 0 | 1; k: number } | null>(null);
  const gateFx = useRef<{ color: 'g' | 'r'; until: number } | null>(null);
  /** Discs sliding back to their corner after a shot that didn't pass. */
  const slide = useRef<{ side: 0 | 1; from: Array<[number, number]>; start: number } | null>(null);
  /** The other side's discs that sat in the manhole before the shot (to tell «طيّرت…»). */
  const beforeIn = useRef<number[]>([]);
  const timers = useRef<number[]>([]);

  const [, setHud] = useState(0);
  // Dev only: lets the browser check read the table (two phones must match exactly).
  if (import.meta.env.DEV) (window as unknown as { __se2d?: () => unknown }).__se2d = () => ({ ...table.current, phase: phase.current, applied: applied.current });
  const redraw = () => setHud((n) => n + 1);
  const [secs, setSecs] = useState(TURN_SECONDS);
  const [pops, setPops] = useState<Pop[]>([]);
  const [result, setResult] = useState<'win' | 'lose' | null>(null);
  const [askLeave, setAskLeave] = useState<false | 'back' | 'end'>(false);
  const [rematching, setRematching] = useState(false);
  const [soundOn, setSoundOn] = useState(settings.sound);
  const [lineOpen, setLineOpen] = useState(true);
  const [lever, setLever] = useState({ dx: 0, dy: 0, power: 0, holding: false });
  // The rules (with the gate drawn) open by themselves the first time, and from «؟» any time.
  const [rulesOpen, setRulesOpen] = useState(() => {
    try {
      return !localStorage.getItem('alemara:se2d:rules');
    } catch {
      return false;
    }
  });
  const rulesRef = useRef(rulesOpen);
  rulesRef.current = rulesOpen;
  const closeRules = () => {
    setRulesOpen(false);
    try {
      localStorage.setItem('alemara:se2d:rules', '1');
    } catch {
      /* ignore */
    }
  };

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const shakeRef = useRef<HTMLDivElement>(null);

  const later = (fn: () => void, ms: number) => {
    const t = window.setTimeout(fn, ms);
    timers.current.push(t);
  };

  const pop = (text: string, color = '#FFF3B0') => {
    const p = { id: ++popId, text, color };
    setPops((x) => [...x, p]);
    window.setTimeout(() => setPops((x) => x.filter((y) => y.id !== p.id)), 1300);
  };
  const shake = (a: number) => {
    if (!settings.shake || !shakeRef.current?.animate) return;
    shakeRef.current.animate([{ transform: 'translate(0,0)' }, { transform: `translate(${a}px,0)` }, { transform: `translate(${-a}px,0)` }, { transform: 'translate(0,0)' }], { duration: 220 });
  };

  /* ---------- view: world ⇄ screen (I always sit bottom-left) ---------- */
  const toScreen = (x: number, y: number): [number, number] => (flip ? [W - x, H - y] : [x, y]);
  const worldAngle = (screenAngle: number) => (flip ? screenAngle + Math.PI : screenAngle);
  const myDisc = (k: number) => table.current.discs[mySide * 3 + k];
  const aimAtMiddle = (k: number) => {
    const d = myDisc(k);
    const [sx, sy] = toScreen(d.x, d.y);
    aim.current.angle = Math.atan2(TY - sy, TX - sx);
  };

  /* ---------- the end ---------- */
  const recKey = online ? online.gid : `bot:${round}:${starter}:${level}`;
  // The loop below keeps the first render's functions, so the key is read from here.
  const recRef = useRef(recKey);
  recRef.current = recKey;
  const finish = useCallback(
    (r: 'win' | 'lose') => {
      setResult((old) => {
        if (old) return old;
        recordOnce(recRef.current, uid, r === 'win');
        if (r === 'win') se2dSfx.win();
        else se2dSfx.lose();
        return r;
      });
    },
    [uid]
  );

  /* ---------- turns ---------- */
  const startTurn = () => {
    const t = table.current;
    if (t.over) {
      phase.current = 'over';
      redraw();
      const won = t.over.winner === mySide;
      if (online) void finishGame(online.gid, t.over.winner, t.over.reason);
      finish(won ? 'win' : 'lose');
      return;
    }
    // A shot already waiting (online) plays right away.
    const next = queue.current.get(applied.current);
    if (next) {
      queue.current.delete(applied.current);
      play(next, false);
      return;
    }
    deadline.current = Date.now() + TURN_SECONDS * 1000;
    lastTick.current = 0;
    if (t.turn === mySide) {
      phase.current = 'mine';
      // Start on a disc that can go straight to the manhole through its gate.
      const best = bestDisc(t, mySide);
      sel.current = best >= 0 ? best : sel.current >= 0 && sel.current <= 2 ? sel.current : 0;
      aimAtMiddle(sel.current);
      aim.current.power = 0;
    } else {
      phase.current = 'theirs';
      botAim.current = null;
      if (!online) {
        const myTable = t;
        const go = () => {
          if (rulesRef.current) return later(go, 400); // waits while the rules are open
          void thinkShot(myTable, level).then((pick) => {
            if (table.current !== myTable || phase.current !== 'theirs') return;
            botAim.current = { d: pick.d, angle: pick.angle, power: pick.power };
            later(() => {
              if (table.current !== myTable || phase.current !== 'theirs') return;
              botAim.current = null;
              play(pick.shot, false);
            }, 650);
          });
        };
        later(go, 500);
      }
    }
    redraw();
  };

  /** Starts a shot on the table (mine, the computer's, or his from the hub). */
  const play = (shot: Shot, fromMe: boolean) => {
    const t = table.current;
    if (t.over) return;
    const n = applied.current;
    applied.current += 1;
    if (fromMe && online) line.current?.send(n, shot);
    aim.current.power = 0;
    const other: 0 | 1 = t.turn === 0 ? 1 : 0;
    beforeIn.current = sideDiscs(other).filter((i) => t.discs[i].inT);
    shotOf.current = 'skip' in shot ? null : { side: t.turn, k: Math.max(0, Math.min(2, Math.floor(shot.d))) };
    gateFx.current = null;
    sim.current = beginShot(t, shot);
    phase.current = 'moving';
    if (!('skip' in shot)) se2dSfx.launch(Math.min(1, Math.hypot(shot.vx, shot.vy) / 12.5));
    redraw();
  };

  const afterTurn = (r: TurnResult) => {
    const mine = r.side === mySide;
    const knocked = beforeIn.current.filter((i) => !table.current.discs[i].inT).length;
    if (r.skipped) pop(mine ? 'خلص وقتك ⏱️ رجعت عملاتك' : 'خلص وقته ⏱️', '#FFB86B');
    else if (!r.passed) {
      pop(mine ? 'ما عدّت من البوابة، رجعت عملاتك' : 'ما عدّت من بوابته، رجعت عملاته', '#FF8A7A');
      se2dSfx.noPass();
      if (mine) buzz([30, 40, 30]);
    }
    if (knocked > 0 && !r.skipped) pop(mine ? `طيّرت ${knocked} من عملاته 💥` : `طيّر ${knocked} من عملاتك 💥`, mine ? '#8CE99A' : '#FF9B8A');
    if (r.skipped || !r.passed) {
      /* said above */
    } else if (r.gained > 0) {
      pop(`+${r.gained}`, mine ? '#FFE27A' : '#FF9B8A');
      se2dSfx.score(r.gained);
      if (mine) buzz(20);
    } else if (knocked === 0) pop('ما فيه نقاط', '#D8CFC2');
    blink.current = r.gained > 0 ? { side: r.side, until: performance.now() + AFTER_MS } : null;
    phase.current = 'after';
    redraw();
    later(() => {
      blink.current = null;
      startTurn();
    }, r.skipped || !r.passed ? 1100 : AFTER_MS);
  };

  /* ---------- online: shots from the hub ---------- */
  const rebuild = (shots: Shot[]) => {
    const { table: t } = replay(starter, shots);
    table.current = t;
    applied.current = Math.min(shots.length, t.n);
    sim.current = null;
    queue.current.clear();
    timers.current.forEach((x) => window.clearTimeout(x));
    timers.current = [];
    startTurn();
  };

  useEffect(() => {
    if (!online) return;
    const l = joinShots(online.gid, online.uid, {
      onLine: (open) => setLineOpen(open),
      onShot: (n, shot) => {
        if (n < applied.current) return;
        if (n > applied.current) {
          queue.current.set(n, shot);
          l.sync();
          return;
        }
        if (phase.current === 'mine' || phase.current === 'theirs') {
          aim.current.holding = false;
          setLever({ dx: 0, dy: 0, power: 0, holding: false });
          play(shot, false);
        } else queue.current.set(n, shot);
      },
      onLog: (shots) => {
        const a = applied.current;
        if (shots.length === a) return;
        if (shots.length < a) {
          if (!l.waiting()) rebuild(shots); // my shot was refused: the hub's table wins
          return;
        }
        if (shots.length === a + 1 && (phase.current === 'mine' || phase.current === 'theirs')) {
          play(shots[a], false);
          return;
        }
        if (shots.length === a + 1) {
          queue.current.set(a, shots[a]);
          return;
        }
        rebuild(shots);
      },
    });
    line.current = l;
    return () => {
      l.stop();
      line.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online?.gid]);

  // The match doc says it's over (he left, or the other phone wrote the end first).
  useEffect(() => {
    if (!online || online.status !== 'done' || online.iWon === null) return;
    const won = online.iWon;
    const end = () => {
      phase.current = 'over';
      sim.current = null;
      redraw();
      finish(won ? 'win' : 'lose');
    };
    if (online.reason === 'left') end();
    // Ended on the other phone: give my table a moment to play the last shot, then show it anyway.
    else if (!table.current.over) later(() => !table.current.over && end(), 6000);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online?.status, online?.iWon, online?.reason]);

  /* ---------- start / restart ---------- */
  useEffect(() => {
    table.current = newTable(starter);
    applied.current = 0;
    deadline.current = 0;
    queue.current.clear();
    sel.current = 0;
    setResult(null);
    if (online) {
      // Online the first turn waits for the hub's list (it may already have shots).
      phase.current = 'theirs';
      later(() => {
        if (applied.current === 0 && phase.current === 'theirs') startTurn();
      }, 300);
    } else startTurn();
    return () => {
      timers.current.forEach((x) => window.clearTimeout(x));
      timers.current = [];
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [starter, round]);

  /* ---------- the clock ---------- */
  useEffect(() => {
    const iv = window.setInterval(() => {
      const p = phase.current;
      if (p !== 'mine' && p !== 'theirs') return;
      const left = Math.max(0, Math.ceil((deadline.current - Date.now()) / 1000));
      setSecs(left);
      if (p === 'mine') {
        if (left <= 5 && left > 0 && left !== lastTick.current) {
          lastTick.current = left;
          se2dSfx.tick(left <= 3);
        }
        if (left <= 0) {
          aim.current.holding = false;
          setLever({ dx: 0, dy: 0, power: 0, holding: false });
          play({ skip: true }, true);
        }
      } else if (online && deadline.current > 0 && Date.now() > deadline.current + CLAIM_GRACE_S * 1000) {
        // His phone went quiet: his turn passes (the hub refuses it if his shot got there first).
        play({ skip: true }, true);
      }
    }, 250);
    return () => window.clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online?.gid]);

  /* ---------- drawing and moving (one loop) ---------- */
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let acc = 0;
    let passFlashed = false;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(100, now - last);
      last = now;
      const s = sim.current;
      if (phase.current === 'moving' && s) {
        acc += (dt / 1000) * STEPS_PER_SEC;
        let n = Math.min(10, Math.floor(acc));
        acc -= n;
        let hit = 0;
        let wall = 0;
        while (n > 0 && !s.done) {
          const ev = stepSim(table.current, s);
          hit = Math.max(hit, ev.hit);
          wall = Math.max(wall, ev.wall);
          n -= 1;
        }
        if (hit > 0.3) {
          se2dSfx.hit(hit);
          if (hit > 5) shake(3);
        }
        if (wall > 0.6) se2dSfx.wall(wall);
        // Through the gate: a green flash and a click, right when it happens.
        if (s.passes > 0 && !passFlashed) {
          passFlashed = true;
          gateFx.current = { color: 'g', until: now + 900 };
          se2dSfx.pass();
        }
        if (s.done) {
          sim.current = null;
          acc = 0;
          passFlashed = false;
          const side = table.current.turn;
          const from = sideDiscs(side).map((i) => [table.current.discs[i].x, table.current.discs[i].y] as [number, number]);
          const r = finishTurn(table.current, s);
          if (!r.passed) {
            // Back to the corner, sliding, while the gate flashes red.
            slide.current = { side, from, start: now };
            if (!r.skipped) gateFx.current = { color: 'r', until: now + 1100 };
          }
          afterTurn(r);
        }
      } else acc = 0;
      draw(now);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Canvas size follows its box.
  useEffect(() => {
    const box = boxRef.current;
    const cv = canvasRef.current;
    if (!box || !cv) return;
    const fit = () => {
      const r = box.getBoundingClientRect();
      const w = Math.max(1, Math.min(r.width, (r.height * W) / H));
      const h = (w * H) / W;
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      cv.style.width = `${w}px`;
      cv.style.height = `${h}px`;
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(box);
    return () => ro.disconnect();
  }, []);

  const draw = (now: number) => {
    const cv = canvasRef.current;
    const ctx = cv?.getContext('2d');
    if (!cv || !ctx) return;
    const k = cv.width / W;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    const field = img('field');
    if (field.complete && field.naturalWidth) ctx.drawImage(field, 0, 0, W, H);
    else {
      ctx.fillStyle = '#8d8d8a';
      ctx.fillRect(0, 0, W, H);
    }
    const t = table.current;
    const p = phase.current;

    // The arrow (mine while aiming, or the computer's a moment before it shoots).
    let arrow: { from: [number, number]; angle: number; power: number; mine: boolean } | null = null;
    if (p === 'mine') {
      const d = myDisc(sel.current);
      const a = aim.current;
      arrow = { from: toScreen(d.x, d.y), angle: a.angle + (a.holding ? shakeAt(now, a.power) : 0), power: a.power, mine: true };
    } else if (p === 'theirs' && botAim.current) {
      const b = botAim.current;
      const d = t.discs[theirSide * 3 + b.d];
      arrow = { from: toScreen(d.x, d.y), angle: flip ? b.angle + Math.PI : b.angle, power: b.power, mine: false };
    }

    // The gate: the line between the shooter's other two discs. While aiming it says (green / red)
    // whether the arrow goes straight through it; while the disc slides it flashes when it does.
    let gate: { side: 0 | 1; k: number; color: string } | null = null;
    const fx = gateFx.current && now < gateFx.current.until ? gateFx.current : null;
    const blinkOn = Math.floor(now / 140) % 2 === 0;
    if (arrow) {
      const side = arrow.mine ? mySide : theirSide;
      const k3 = arrow.mine ? sel.current : botAim.current!.d;
      const wa = arrow.mine ? worldAngle(arrow.angle) : botAim.current!.angle;
      const dist = arrow.power > 0 ? travelFor(arrow.power) : 900;
      const ok = aimPasses(t, side, k3, wa, dist);
      gate = { side, k: k3, color: ok ? 'rgba(80,230,110,0.95)' : 'rgba(255,80,60,0.95)' };
    } else if ((p === 'moving' || p === 'after') && shotOf.current) {
      const c = fx ? (fx.color === 'g' ? (blinkOn ? 'rgba(80,230,110,1)' : 'rgba(80,230,110,0.35)') : blinkOn ? 'rgba(255,80,60,1)' : 'rgba(255,80,60,0.35)') : sim.current && sim.current.passes > 0 ? 'rgba(80,230,110,0.8)' : 'rgba(255,255,255,0.45)';
      if (p === 'moving' || fx) gate = { side: shotOf.current.side, k: shotOf.current.k, color: c };
    }
    if (gate) {
      const sl = slide.current;
      const posOf = (i: number): [number, number] => {
        const d = t.discs[i];
        if (sl && d.side === sl.side) {
          // Use the spot it slid from, so the red line stays where the shot was.
          const f = sl.from[i - sl.side * 3];
          return toScreen(f[0], f[1]);
        }
        return toScreen(d.x, d.y);
      };
      const [i1, i2] = sideDiscs(gate.side).filter((i) => i !== gate!.side * 3 + gate!.k);
      const [ax, ay] = posOf(i1);
      const [bx, by] = posOf(i2);
      ctx.save();
      ctx.setLineDash([9, 6]);
      ctx.lineWidth = 5;
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(0,0,0,0.35)';
      ctx.beginPath();
      ctx.moveTo(ax, ay + 1.5);
      ctx.lineTo(bx, by + 1.5);
      ctx.stroke();
      ctx.strokeStyle = gate.color;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
      ctx.restore();
    }

    // Discs: shadow, picture (with the star when in), blinking ones after points.
    const bl = blink.current && now < blink.current.until ? blink.current : null;
    const off = bl ? Math.floor(now / 150) % 2 === 0 : false;
    for (let i = 0; i < 6; i += 1) {
      const d = t.discs[i];
      let [x, y] = toScreen(d.x, d.y);
      const sl = slide.current;
      if (sl && d.side === sl.side) {
        const u = Math.min(1, (now - sl.start - 350) / 550);
        if (u >= 1 && i === sl.side * 3 + 2) slide.current = null;
        const e = u <= 0 ? 0 : 1 - (1 - u) * (1 - u);
        const f = sl.from[i - sl.side * 3];
        const [tx0, ty0] = startPos(sl.side, i - sl.side * 3);
        [x, y] = toScreen(f[0] + (tx0 - f[0]) * e, f[1] + (ty0 - f[1]) * e);
      }
      if (arrow?.mine && i === mySide * 3 + sel.current && aim.current.holding) {
        // Pulled back a little while the lever is held.
        x -= Math.cos(arrow.angle) * arrow.power * 7;
        y -= Math.sin(arrow.angle) * arrow.power * 7;
      }
      if (bl && off && d.side === bl.side && d.inT) continue;
      ctx.beginPath();
      ctx.ellipse(x + 3, y + 5, R * 0.98, R * 0.92, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      ctx.fill();
      const mine = d.side === mySide;
      const pic = img(mine ? (d.inT ? 'yi' : 'y') : d.inT ? 'ri' : 'r');
      if (pic.complete && pic.naturalWidth) ctx.drawImage(pic, x - R, y - R, R * 2, R * 2);
      else {
        ctx.beginPath();
        ctx.arc(x, y, R, 0, Math.PI * 2);
        ctx.fillStyle = mine ? '#F2B01E' : '#E0301E';
        ctx.fill();
      }
    }

    if (arrow) {
      const [x, y] = arrow.from;
      const len = 42 + 200 * arrow.power;
      const c = Math.cos(arrow.angle);
      const s = Math.sin(arrow.angle);
      const tipX = x + c * len;
      const tipY = y + s * len;
      const half = len / 4;
      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      ctx.lineTo(x - s * half, y + c * half);
      ctx.lineTo(x + s * half, y - c * half);
      ctx.closePath();
      const red = arrow.power > STEADY;
      ctx.fillStyle = red ? 'rgba(255,92,60,0.72)' : arrow.power > 0 ? 'rgba(0,204,0,0.72)' : 'rgba(0,204,0,0.42)';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      ctx.stroke();
    }

    // Halo round my chosen disc.
    if (p === 'mine') {
      const d = myDisc(sel.current);
      const [x, y] = toScreen(d.x, d.y);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(now / 900);
      ctx.setLineDash([5, 6]);
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.beginPath();
      ctx.arc(0, 0, R + 7, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  };

  /* ---------- touch: pick a disc on the table ---------- */
  const onTable = (e: React.PointerEvent<HTMLCanvasElement>) => {
    unlockAudio();
    if (phase.current !== 'mine' || aim.current.holding) return;
    const cv = canvasRef.current!;
    const r = cv.getBoundingClientRect();
    const sx = ((e.clientX - r.left) / r.width) * W;
    const sy = ((e.clientY - r.top) / r.height) * H;
    let best = -1;
    let bestD = (R * 2.4) ** 2;
    for (let k = 0; k < 3; k += 1) {
      const d = myDisc(k);
      const [x, y] = toScreen(d.x, d.y);
      const dd = (x - sx) ** 2 + (y - sy) ** 2;
      if (dd < bestD) {
        bestD = dd;
        best = k;
      }
    }
    if (best >= 0 && best !== sel.current) {
      sel.current = best;
      aimAtMiddle(best);
      redraw();
      se2dSfx.select();
      buzz(8);
    }
  };

  /* ---------- touch: the lever ---------- */
  const grab = useRef<{ x: number; y: number; a0: number; id: number } | null>(null);
  const pullPx = () => Math.max(110, Math.min(170, window.innerHeight * 0.2));
  const leverDown = (e: React.PointerEvent<HTMLDivElement>) => {
    unlockAudio();
    if (phase.current !== 'mine') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    grab.current = { x: e.clientX, y: e.clientY, a0: aim.current.angle, id: e.pointerId };
    aim.current.holding = true;
    setLever({ dx: 0, dy: 0, power: 0, holding: true });
  };
  const lastBuzzMax = useRef(false);
  const leverMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = grab.current;
    if (!g || g.id !== e.pointerId || phase.current !== 'mine') return;
    const dx = e.clientX - g.x;
    const dy = e.clientY - g.y;
    aim.current.angle = g.a0 + dx * TURN_PER_PX;
    const power = Math.max(0, Math.min(1, (dy - DEAD_PX) / pullPx()));
    aim.current.power = power;
    if (power >= 1 && !lastBuzzMax.current) buzz(12);
    lastBuzzMax.current = power >= 1;
    setLever({ dx, dy, power, holding: true });
  };
  const leverUp = (e: React.PointerEvent<HTMLDivElement>, cancel = false) => {
    const g = grab.current;
    if (!g || g.id !== e.pointerId) return;
    grab.current = null;
    const a = aim.current;
    const power = a.power;
    const angle = a.angle + shakeAt(performance.now(), power);
    a.holding = false;
    setLever({ dx: 0, dy: 0, power: 0, holding: false });
    if (cancel || phase.current !== 'mine' || power < 0.02) {
      a.power = 0;
      return;
    }
    play(makeShot(sel.current, worldAngle(angle), power), true);
  };

  /* ---------- restart (computer) ---------- */
  const restart = () => {
    timers.current.forEach((x) => window.clearTimeout(x));
    timers.current = [];
    setRound((r) => r + 1);
  };

  const t = table.current;
  const ph = phase.current;
  const myTurn = ph === 'mine';
  const theirTurn = ph === 'theirs';
  const meName = me?.displayName || 'أنت';
  const themName = online ? online.name : level === 'easy' ? 'الكمبيوتر (سهل)' : 'الكمبيوتر';
  const gateOk = myTurn ? aimPasses(t, mySide, sel.current, worldAngle(aim.current.angle), aim.current.power > 0 ? travelFor(aim.current.power) : 900) : null;
  const knob = { x: Math.max(-46, Math.min(46, lever.dx * 0.5)), y: Math.max(0, Math.min(92, lever.power * 92)) };

  const clock = (on: boolean) =>
    on ? (
      <span className={`rounded-full px-2 py-0.5 font-display text-[13px] font-extrabold ${secs <= 5 ? 'bg-[#B3392C] text-white' : 'bg-white/10 text-white/80'}`}>{secs}</span>
    ) : null;

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-[90] select-none overflow-hidden"
      style={{ background: 'radial-gradient(120% 80% at 50% 30%, #2B2E33 0%, #15171A 60%, #0A0B0C 100%)', paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)', touchAction: 'none' }}
      onPointerDown={() => unlockAudio()}
    >
      <div ref={shakeRef} className="mx-auto flex h-full max-w-md flex-col px-2">
        {/* Top: back, him, end, sound */}
        <div className="flex items-center justify-between gap-2 py-1.5">
          <button type="button" onClick={() => (result ? onBack() : setAskLeave('back'))} aria-label="رجوع" className="flex h-9 w-9 items-center justify-center rounded-full text-[#E9E2D6] active:bg-white/10">
            <ArrowRight weight="bold" className="h-5 w-5" />
          </button>
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {online ? (
              <FaceCircle uid={online.uid} avatarKey={online.avatarKey} name={online.name} size={34} />
            ) : (
              <span className="flex h-[34px] w-[34px] items-center justify-center rounded-full bg-white/10">
                <Robot weight="duotone" className="h-5 w-5 text-white/80" />
              </span>
            )}
            <div className="min-w-0">
              <p className="truncate text-[13px] font-extrabold text-[#F1E6D4]">{themName}</p>
              <p className="text-[11px] font-bold text-[#FF9B8A]">{theirTurn ? (online ? 'يصوّب…' : 'يفكر…') : ' '}</p>
            </div>
            <span className="font-display text-[26px] font-black leading-none text-[#FF7A5C]">{t.score[theirSide]}</span>
            {clock(theirTurn && Boolean(online))}
          </div>
          <div className="flex items-center gap-1">
            <button type="button" aria-label="القوانين" onClick={() => setRulesOpen(true)} className="flex h-9 w-9 items-center justify-center rounded-full text-[#E9E2D6] active:bg-white/10">
              <Question weight="bold" className="h-5 w-5" />
            </button>
            {online && !lineOpen && <WifiSlash weight="bold" className="h-5 w-5 text-[#FFB86B]" aria-label="الخط مقطوع" />}
            {!result && (
              <button type="button" onClick={() => setAskLeave('end')} className="flex items-center gap-1 rounded-full border border-white/15 px-2.5 py-1.5 text-[12px] font-bold text-[#E9E2D6] active:bg-white/10">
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
              className="flex h-9 w-9 items-center justify-center rounded-full text-[#E9E2D6] active:bg-white/10"
            >
              {soundOn ? <SpeakerHigh weight="bold" className="h-5 w-5" /> : <SpeakerSlash weight="bold" className="h-5 w-5 opacity-60" />}
            </button>
          </div>
        </div>

        {/* The table */}
        <div ref={boxRef} className="relative flex min-h-0 flex-1 items-center justify-center">
          <canvas ref={canvasRef} onPointerDown={onTable} className="block rounded-lg shadow-[0_8px_30px_rgba(0,0,0,0.6)]" style={{ touchAction: 'none' }} />
          <div className="pointer-events-none absolute inset-x-0 top-[38%] flex flex-col items-center">
            {pops.map((p) => (
              <span key={p.id} className={`colorize-word max-w-[92%] text-center font-display font-black leading-tight ${p.text.length > 8 ? 'text-[19px]' : 'text-[28px]'}`} style={{ color: p.color, textShadow: '0 2px 0 #000, 0 0 12px rgba(0,0,0,0.9)' }}>
                {p.text}
              </span>
            ))}
          </div>
        </div>

        {/* Me: score and clock */}
        <div className="flex items-center gap-2 pt-1.5">
          <FaceCircle uid={me?.uid} avatarKey={me?.avatarKey || ''} name={meName} size={30} />
          <p className="min-w-0 flex-1 truncate text-[13px] font-extrabold text-[#F1E6D4]">
            {meName}
            <span className="mr-2 text-[11px] font-bold text-[#FFE27A]">{myTurn ? 'دورك' : ''}</span>
          </p>
          {clock(myTurn)}
          <span className="font-display text-[26px] font-black leading-none text-[#FFD23F]">{t.score[mySide]}</span>
          <span className="text-[11px] font-bold text-white/40">/ {WIN_POINTS}</span>
        </div>

        {/* Does the arrow go through the gate? */}
        <p className={`h-5 text-center text-[12px] font-extrabold ${gateOk === null ? 'text-transparent' : gateOk ? 'text-[#5BE07A]' : 'text-[#FF7A66]'}`}>
          {gateOk === null ? '.' : gateOk ? '✓ تعدّي من البوابة' : '✗ ما تعدّي مباشرة، عملاتك بترجع'}
        </p>

        {/* The lever and the power gauge */}
        <div dir="ltr" className="relative flex h-[150px] items-stretch justify-center gap-5 pb-2 pt-1">
          <div className="flex w-[22px] flex-col items-center justify-end">
            <div className="relative h-full w-[16px] overflow-hidden rounded-full border border-white/25">
              <div className="absolute inset-0" style={{ background: `linear-gradient(to top, #1FA44A 0%, #3DDC84 ${STEADY * 100 - 4}%, #FFB020 ${STEADY * 100 + 2}%, #FF3B2F 100%)` }} />
              <div className="absolute inset-x-0 top-0 bg-[#0d0e10]/90" style={{ height: `${(1 - lever.power) * 100}%` }} />
              <div className="absolute inset-x-0 border-t-2 border-white/70" style={{ bottom: `${STEADY * 100}%` }} />
            </div>
          </div>
          <div
            role="slider"
            aria-label="المقبض: يمين ويسار للاتجاه، ولتحت للقوة"
            aria-valuenow={Math.round(lever.power * 100)}
            onPointerDown={leverDown}
            onPointerMove={leverMove}
            onPointerUp={(e) => leverUp(e)}
            onPointerCancel={(e) => leverUp(e, true)}
            className={`relative w-[150px] rounded-3xl border ${myTurn ? 'border-[#D4AF37]/50 bg-white/[0.06]' : 'border-white/10 bg-white/[0.02] opacity-50'}`}
            style={{ touchAction: 'none' }}
          >
            <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 150 140" preserveAspectRatio="none">
              <circle cx="75" cy="24" r="6" fill="#D4AF37" opacity="0.8" />
              {lever.holding && <line x1="75" y1="24" x2={75 + knob.x} y2={24 + knob.y} stroke="#D4AF37" strokeWidth="5" strokeLinecap="round" opacity="0.75" />}
            </svg>
            <div
              className="pointer-events-none absolute flex h-[52px] w-[52px] items-center justify-center rounded-full border-2 border-[#FFE6A6] shadow-[0_4px_14px_rgba(0,0,0,0.6)]"
              style={{ left: 75 - 26 + knob.x, top: 24 - 26 + knob.y, background: 'radial-gradient(circle at 40% 35%, #F7D774, #B8860B)' }}
            >
              <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="#3A2A05" strokeWidth="2.5" strokeLinecap="round">
                <path d="M7 9l5-5 5 5M12 4v12M5 19h14" />
              </svg>
            </div>
          </div>
          <div className="flex w-[22px] items-end" />
        </div>
      </div>

      {result && (
        <div className="absolute inset-x-3 top-1/3 z-[95] flex items-center justify-between gap-3 rounded-2xl bg-black/80 p-3 backdrop-blur">
          <span className="flex items-center gap-2 text-[16px] font-extrabold text-[#F3D98B]">
            <Trophy weight="duotone" className="h-6 w-6 shrink-0" />
            {result === 'win'
              ? online?.reason === 'left'
                ? 'فزت، خصمك طلع 🏆'
                : 'فزت 🏆'
              : online
                ? online.reason === 'left'
                  ? 'خسرت بالانسحاب'
                  : `غلبك ${online.name} هالمرة`
                : 'غلبك الكمبيوتر هالمرة'}
          </span>
          <div className="flex gap-2">
            {!online && (
              <button type="button" onClick={restart} className="rounded-xl bg-[#D4AF37] px-3 py-2 text-[13px] font-extrabold text-[#1A110B]">
                مرة ثانية
              </button>
            )}
            {online && (
              <button
                type="button"
                disabled={rematching}
                onClick={() => {
                  setRematching(true);
                  online.onRematch().finally(() => setRematching(false));
                }}
                className="flex items-center gap-1 rounded-xl bg-[#D4AF37] px-3 py-2 text-[13px] font-extrabold text-[#1A110B] disabled:opacity-60"
              >
                <ArrowClockwise weight="bold" className="h-4 w-4" /> {rematching ? '…' : 'إعادة التحدي'}
              </button>
            )}
            <button type="button" onClick={onBack} className="rounded-xl border border-white/20 px-3 py-2 text-[13px] font-bold text-white/85">
              رجوع
            </button>
          </div>
        </div>
      )}

      {rulesOpen && (
        <div className="absolute inset-0 z-[98] flex items-center justify-center bg-black/70 p-4" onClick={closeRules}>
          <div className="w-full max-w-sm rounded-2xl bg-[#1B1612] p-4" onClick={(e) => e.stopPropagation()}>
            <p className="mb-2 text-center text-[16px] font-extrabold text-[#F3D98B]">قانون البوابة 🚪</p>
            <svg viewBox="0 0 340 190" className="mb-2 w-full" role="img" aria-label="العملة اللي ترميها لازم تعدّي بين عملتيك الثانيتين">
              <rect x="4" y="4" width="160" height="150" rx="10" fill="#8f8f8b" />
              <rect x="176" y="4" width="160" height="150" rx="10" fill="#8f8f8b" />
              <circle cx="136" cy="34" r="22" fill="#5b4532" stroke="#3a2b1f" strokeWidth="3" />
              <circle cx="308" cy="34" r="22" fill="#5b4532" stroke="#3a2b1f" strokeWidth="3" />
              <line x1="44" y1="78" x2="96" y2="134" stroke="#3DDC84" strokeWidth="4" strokeDasharray="7 5" strokeLinecap="round" />
              <line x1="34" y1="128" x2="112" y2="52" stroke="#3DDC84" strokeWidth="3" />
              <path d="M112 52 l-12 2 l8 8 z" fill="#3DDC84" />
              <line x1="214" y1="128" x2="270" y2="134" stroke="#FF5A3C" strokeWidth="4" strokeDasharray="7 5" strokeLinecap="round" />
              <line x1="222" y1="78" x2="286" y2="44" stroke="#FF5A3C" strokeWidth="3" />
              <path d="M286 44 l-12 -1 l5 10 z" fill="#FF5A3C" />
              {[[44, 78], [96, 134], [214, 128], [270, 134]].map(([x, y]) => (
                <circle key={`${x}-${y}`} cx={x} cy={y} r="11" fill="#F2B01E" stroke="#9A6A00" strokeWidth="2" />
              ))}
              <circle cx="34" cy="128" r="11" fill="#F2B01E" stroke="#fff" strokeWidth="3" />
              <circle cx="222" cy="78" r="11" fill="#F2B01E" stroke="#fff" strokeWidth="3" />
              <text x="84" y="178" textAnchor="middle" fill="#5BE07A" fontSize="15" fontWeight="800">تعدّي ✓</text>
              <text x="256" y="178" textAnchor="middle" fill="#FF7A66" fontSize="15" fontWeight="800">ما تعدّي ✗</text>
            </svg>
            <ul className="mb-3 space-y-1.5 text-[13px] leading-6 text-[#E8DAC6]">
              <li>• <b className="text-[#F3D98B]">التحكم:</b> المس عملتك، وامسك المقبض اللي تحت: يمين ويسار يلف السهم، ولتحت تزيد القوة، وفكّه تنطلق. بالأحمر أقوى بس السهم يرجف.</li>
              <li>• العملة اللي ترميها لازم تعدّي من <b className="text-[#F3D98B]">البوابة</b>: الخط المنقّط بين عملتيك الثانيتين.</li>
              <li>• إذا ما عدّت، ترجع عملاتك الثلاث لمكانها وما تاخذ نقاط. بس عملات خصمك اللي طيّرتها تبقى مكانها.</li>
              <li>• وأنت تصوّب: البوابة <b className="text-[#5BE07A]">خضرا</b> يعني تعدّي، و<b className="text-[#FF7A66]">حمرا</b> يعني ما تعدّي مباشرة (الارتداد ممكن يعدّيها).</li>
              <li>• كل عملة لك بالمنهولة بعد ضربتك بنقطة. أول من يوصل {WIN_POINTS} أو يدخّل الثلاث كلها يفوز.</li>
              <li>• أول ضربة: ارمِ اللي بالزاوية.</li>
            </ul>
            <button type="button" onClick={closeRules} className="w-full rounded-xl bg-[#D4AF37] py-2.5 text-[14px] font-extrabold text-[#1A110B]">
              فهمت
            </button>
          </div>
        </div>
      )}

      {askLeave && (
        <div className="absolute inset-0 z-[99] flex items-center justify-center bg-black/60 p-6">
          <div className="w-full max-w-sm rounded-2xl bg-[#1B1612] p-4 text-center">
            <p className="mb-1 text-[15px] font-extrabold text-[#F1E6D4]">{askLeave === 'end' ? 'تنهي المباراة؟' : 'تطلع من المباراة؟'}</p>
            <p className="mb-4 text-[13px] text-[#B9A68A]">تنحسب عليك خسارة.</p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  recordOnce(recKey, uid, false);
                  if (askLeave === 'end' && online) {
                    setAskLeave(false);
                    online.onEnd();
                    return;
                  }
                  online?.onLeave();
                  onBack();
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

/* ================= Online match ================= */

function OnlineSe2d({ id, uid, members, onBack, onSwitch }: { id: string; uid: string; members: Member[]; onBack: () => void; onSwitch: (id: string) => void }) {
  const [g, setG] = useState<Se2dGame | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  useEffect(() => watchGame(id, setG), [id]);

  // My challenge nobody answered in a minute: it's taken back.
  const createdMs = g?.createdAt?.toMillis() ?? 0;
  useEffect(() => {
    if (!g || g.status !== 'invite' || g.players[0] !== uid) return;
    const start = createdMs || Date.now();
    const t = window.setTimeout(() => void leave(g, uid), Math.max(0, start + INVITE_SECONDS * 1000 - Date.now()));
    return () => window.clearTimeout(t);
  }, [g?.id, g?.status, createdMs, uid]); // eslint-disable-line react-hooks/exhaustive-deps

  const doRematch = async () => {
    if (!g) return;
    const i = indexOf(g, uid);
    if (i < 0) return;
    const j = i === 0 ? 1 : 0;
    const meName = members.find((x) => x.uid === uid)?.displayName || g.names[i as 0 | 1] || 'واحد';
    const themName = members.find((x) => x.uid === g.players[j])?.displayName || g.names[j] || '…';
    setBusy(true);
    try {
      onSwitch(await rematch({ uid, name: meName }, { uid: g.players[j], name: themName }));
    } finally {
      setBusy(false);
    }
  };

  if (g === undefined || g === null) {
    return (
      <div dir="rtl" className="py-10 text-center text-[#B9A68A]">
        {g === undefined ? 'يحمّل…' : 'هالمباراة ما عادت موجودة.'}
        <button type="button" onClick={onBack} className="mx-auto mt-4 block rounded-xl border border-white/20 px-4 py-2 text-[13px] font-bold text-[#E8DAC6]">
          رجوع
        </button>
      </div>
    );
  }
  const me = indexOf(g, uid);
  if (me < 0) return null;
  const them = me === 0 ? 1 : 0;
  const m = members.find((x) => x.uid === g.players[them]);
  const name = m?.displayName || g.names[them] || '…';

  if (g.status === 'invite' || g.status === 'declined') {
    return (
      <div dir="rtl" className="space-y-3 py-6">
        <div className="flex items-center gap-2">
          <button type="button" onClick={onBack} aria-label="رجوع" className="flex h-10 w-10 items-center justify-center rounded-full text-[#D4AF37] active:bg-white/10">
            <ArrowRight weight="duotone" className="h-5 w-5" />
          </button>
          <h1 className="font-display text-lg font-extrabold text-[#F3D98B]">SE2D · {name}</h1>
        </div>
        <div className="rounded-2xl bg-white/[0.05] p-4 text-center">
          {g.status === 'declined' ? (
            <>
              <p className="mb-3 text-[14px] text-[#E8DAC6]">{me === 0 ? 'ما رد أو ما قبل هالمرة.' : 'انلغى التحدي.'}</p>
              <div className="flex justify-center gap-2">
                <button type="button" disabled={busy} onClick={() => void doRematch()} className="flex items-center gap-1 rounded-xl bg-[#D4AF37] px-4 py-2 text-[13px] font-extrabold text-[#1A110B] disabled:opacity-60">
                  <ArrowClockwise weight="bold" className="h-4 w-4" /> تحدّه مرة ثانية
                </button>
                <button type="button" onClick={onBack} className="rounded-xl border border-white/20 px-4 py-2 text-[13px] font-bold text-[#E8DAC6]">
                  رجوع
                </button>
              </div>
            </>
          ) : me === 1 ? (
            <>
              <p className="mb-3 text-[15px] font-bold text-[#F1E6D4]">{name} يتحداك بـ SE2D 🪙</p>
              <div className="flex gap-2">
                <button type="button" onClick={() => answer(g, true)} className="flex-1 rounded-2xl bg-[#D4AF37] py-3 font-extrabold text-[#1A110B]">
                  <Check weight="bold" className="ml-1 inline h-4 w-4" />أقبل
                </button>
                <button type="button" onClick={() => answer(g, false)} className="flex-1 rounded-2xl border border-[#D4AF37]/40 py-3 font-bold text-[#E8DAC6]">
                  <X className="ml-1 inline h-4 w-4" />بعدين
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="mb-3 text-[14px] text-[#E8DAC6]">وصله التحدي، ننتظره يقبل… وأول ما يقبل تبدأ المباراة عندكم الاثنين. لو ما رد خلال دقيقة ينلغى.</p>
              <button type="button" onClick={() => void leave(g, uid).then(onBack)} className="rounded-xl border border-white/20 px-4 py-2 text-[13px] font-bold text-[#E8DAC6]">
                إلغاء التحدي
              </button>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <Se2dMatch
      uid={uid}
      members={members}
      level="normal"
      onBack={onBack}
      online={{
        gid: g.id,
        mySide: me as 0 | 1,
        starter: starterOf(g),
        uid: g.players[them],
        name,
        avatarKey: m?.avatarKey || '',
        status: g.status,
        iWon: g.status === 'done' ? g.winner === (me === 0 ? 'p0' : 'p1') : null,
        reason: g.reason,
        onLeave: () => void leave(g, uid),
        onEnd: () => void leave(g, uid),
        onRematch: doRematch,
      }}
    />
  );
}

/* ================= Lobby ================= */

export function Se2d(props: { uid: string; members: Member[]; openGameId?: string | null; onBack: () => void }) {
  const [level, setLevel] = useState<Level | null>(null);
  const [gameId, setGameId] = useState<string | null>(props.openGameId ?? null);
  const [games, setGames] = useState<Se2dGame[]>([]);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const me = props.members.find((m) => m.uid === props.uid);
  useEffect(() => (level || gameId ? undefined : watchMyGames(props.uid, setGames)), [level, gameId, props.uid]);
  // Pictures start loading in the lobby, so the table is ready when the match opens.
  useEffect(() => {
    (Object.keys(IMG_SRC) as ImgKey[]).forEach((k) => img(k));
  }, []);

  if (level) return <Se2dMatch uid={props.uid} members={props.members} level={level} onBack={() => setLevel(null)} />;
  if (gameId) return <OnlineSe2d key={gameId} id={gameId} uid={props.uid} members={props.members} onBack={() => setGameId(null)} onSwitch={setGameId} />;

  const others = props.members.filter((m) => m.uid !== props.uid && m.approvalStatus === 'approved');
  const live = games.filter((g) => g.status === 'invite' || g.status === 'playing');
  const nameOf = (g: Se2dGame, u: string) => props.members.find((m) => m.uid === u)?.displayName || g.names[g.players.indexOf(u)] || '…';

  return (
    <div dir="rtl" className="space-y-3">
      <div className="flex items-center gap-2">
        <button type="button" onClick={props.onBack} aria-label="رجوع" className="flex h-10 w-10 items-center justify-center rounded-full text-[#D4AF37] active:bg-white/10">
          <ArrowRight weight="duotone" className="h-5 w-5" />
        </button>
        <h1 className="font-display text-lg font-extrabold text-[#F3D98B]">SE2D 🪙</h1>
      </div>
      <img src="/se2d/card.webp" alt="" className="block aspect-[16/9] w-full rounded-2xl object-cover" />
      <p className="text-[12.5px] leading-6 text-[#B9A68A]">
        لك ٣ عملات ولخصمك ٣، والمنهولة بالنص. بدورك اختر عملة، وامسك المقبض اللي تحت: يمين ويسار يلف السهم، ولتحت تزيد القوة، وفكّه تنطلق. بالأخضر السهم ثابت، وبالأحمر أقوى بس يرجف. لازم عملتك تعدّي بين عملتيك الثانيتين، وإلا ترجع كلها لمكانها. كل عملة لك بالمنهولة بعد ضربتك بنقطة، واللي يوصل ١٠ أو يدخّل الثلاث كلها يفوز. ولك ٢٠ ثانية للدور.
      </p>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={() => setPicking(true)} className="col-span-2 flex items-center justify-center gap-2 rounded-2xl bg-[#D4AF37] py-3.5 text-[15px] font-extrabold text-[#1A110B]">
          <Sword weight="duotone" className="h-5 w-5" /> تحدّى واحد من الربع
        </button>
        <button type="button" onClick={() => setLevel('easy')} className="flex items-center justify-center gap-1.5 rounded-2xl border border-[#D4AF37]/35 py-3 text-[13px] font-bold text-[#E8DAC6]">
          <Robot weight="duotone" className="h-5 w-5 text-[#D4AF37]" /> كمبيوتر سهل
        </button>
        <button type="button" onClick={() => setLevel('normal')} className="flex items-center justify-center gap-1.5 rounded-2xl border border-[#D4AF37]/35 py-3 text-[13px] font-bold text-[#E8DAC6]">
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
                  setGameId(id);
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
            return (
              <button key={g.id} type="button" onClick={() => setGameId(g.id)} className="flex w-full items-center gap-2.5 rounded-xl bg-white/[0.05] px-3 py-2.5">
                <FaceCircle uid={opp} avatarKey={props.members.find((m) => m.uid === opp)?.avatarKey || ''} name={nameOf(g, opp)} size={30} />
                <span className="flex-1 truncate text-right text-[13.5px] font-bold text-[#F1E6D4]">{nameOf(g, opp)}</span>
                <span className={`text-[12px] font-bold ${waitingMe || g.status === 'playing' ? 'text-[#3DDC84]' : 'text-[#B9A68A]'}`}>
                  {waitingMe ? 'يتحداك!' : g.status === 'invite' ? 'ننتظره يقبل' : 'شغّالة'}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
