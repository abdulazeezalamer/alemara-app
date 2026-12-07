/**
 * SE2D — the table, the discs and the rules (numbers from the original game; the code is ours).
 *
 * The world is 480 × 640. Side 0 starts in the bottom-left corner, side 1 in the top-right
 * (the same three spots, turned round). A shot is one push to one disc; then everything slides,
 * bounces off the walls and knocks into each other until it all stops.
 *
 * Determinism: only + − × ÷ and Math.sqrt are used while discs move (no sin/cos/atan2), and a
 * shot's speed is rounded before it's used, so two phones that get the same shots end up with
 * exactly the same table. That's what lets an online match send the shots only.
 */

export const W = 480;
export const H = 640;
export const R = 20;
/** The manhole: discs whose centre is this close to the middle are "in". */
export const TX = W / 2;
export const TY = H / 2;
export const TR = 120;
const IN2 = TR * TR - R * R;

/** Steps per second while discs move (a little quicker than the old phones, so a shot takes ~3 s). */
export const STEPS_PER_SEC = 75;
/** Each step a moving disc keeps 63/64 of its speed. */
const KEEP = 1 - 1 / 64;
/** Slower than this (per step) and it stops. */
const STOP2 = 0.125 * 0.125;
/** Disc against disc: 95 % of the push comes back. */
const BOUNCE = 0.95;
const MAX_STEPS = 4000;

/** Turn length, seconds. */
export const TURN_SECONDS = 20;
/** First to this many points wins (or the first to get all three discs in). */
export const WIN_POINTS = 10;

/** Push strength: 0..1 on the lever → speed per step (the original's 40..max, ÷ 24). */
const D_MIN = 40;
const D_MAX = 300;
export const speedFor = (p: number) => (D_MIN + (D_MAX - D_MIN) * Math.pow(Math.max(0, Math.min(1, p)), 1.6)) / 24;

/** Where the three discs start: side 0 (bottom-left). Side 1 gets them turned round. */
const START: Array<[number, number]> = [
  [40, 600],
  [30, 530],
  [110, 610],
];

export interface Disc {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Where it was one step ago (for the "did it pass" line). */
  px: number;
  py: number;
  side: 0 | 1;
  inT: boolean;
}

export type Shot = { d: number; vx: number; vy: number } | { skip: true };

export interface TableState {
  discs: Disc[];
  score: [number, number];
  turn: 0 | 1;
  starter: 0 | 1;
  /** Shots played so far. */
  n: number;
  over: null | { winner: 0 | 1; reason: 'all3' | 'ten' };
}

/** What the last turn did (for the words on screen). */
export interface TurnResult {
  side: 0 | 1;
  skipped: boolean;
  passed: boolean;
  gained: number;
}

const q = (v: number) => Math.round(v * 256) / 256;

/** A shot's push, rounded so every phone uses the very same numbers. */
export function makeShot(d: number, angle: number, power: number): Shot {
  const s = speedFor(power);
  return { d, vx: q(Math.cos(angle) * s), vy: q(Math.sin(angle) * s) };
}

export const isIn = (x: number, y: number) => {
  const dx = x - TX;
  const dy = y - TY;
  return dx * dx + dy * dy <= IN2;
};

export function startPos(side: 0 | 1, k: number): [number, number] {
  const [x, y] = START[k];
  return side === 0 ? [x, y] : [W - x, H - y];
}

export function newTable(starter: 0 | 1): TableState {
  const discs: Disc[] = [];
  for (const side of [0, 1] as const) {
    for (let k = 0; k < 3; k += 1) {
      const [x, y] = startPos(side, k);
      discs.push({ x, y, vx: 0, vy: 0, px: x, py: y, side, inT: false });
    }
  }
  return { discs, score: [0, 0], turn: starter, starter, n: 0, over: null };
}

export function cloneTable(s: TableState): TableState {
  return { ...s, discs: s.discs.map((d) => ({ ...d })), score: [s.score[0], s.score[1]], over: s.over ? { ...s.over } : null };
}

/** The discs of one side are put back where they started. */
export function resetSide(s: TableState, side: 0 | 1) {
  for (let k = 0; k < 3; k += 1) {
    const d = s.discs[side * 3 + k];
    const [x, y] = startPos(side, k);
    d.x = d.px = x;
    d.y = d.py = y;
    d.vx = d.vy = 0;
  }
  for (const d of s.discs) d.inT = isIn(d.x, d.y);
}

/** Which way the turn's shooter is and the other two (the gate it must go through). */
export const sideDiscs = (side: 0 | 1) => [side * 3, side * 3 + 1, side * 3 + 2];

/** About how far a push of this power slides on its own (63/64 a step: speed × 63). */
export const travelFor = (p: number) => speedFor(p) * 63;

/**
 * Would disc k of this side, pushed straight along `angle` for `dist`, cross its gate (the line
 * between its two partners)? Straight line only — a bounce off a wall or a disc may still make it.
 */
export function aimPasses(s: TableState, side: 0 | 1, k: number, angle: number, dist: number): boolean {
  const i = side * 3 + k;
  const d = s.discs[i];
  const [p, o] = sideDiscs(side).filter((j) => j !== i);
  const ex = d.x + Math.cos(angle) * dist;
  const ey = d.y + Math.sin(angle) * dist;
  return crosses(d.x, d.y, ex, ey, s.discs[p].x, s.discs[p].y, s.discs[o].x, s.discs[o].y);
}

/** The disc to start a turn with: one that can go straight to the manhole through its gate. */
export function bestDisc(s: TableState, side: 0 | 1): number {
  let best = -1;
  let bestD = Infinity;
  for (let k = 0; k < 3; k += 1) {
    const d = s.discs[side * 3 + k];
    const dist = Math.hypot(TX - d.x, TY - d.y);
    if (dist < 1 || !aimPasses(s, side, k, Math.atan2(TY - d.y, TX - d.x), dist)) continue;
    if (dist < bestD) {
      bestD = dist;
      best = k;
    }
  }
  return best;
}

/* ---------------- one shot, step by step ---------------- */

export interface Sim {
  shooter: number; // -1 for a skipped turn
  /** Steps in which the shot disc crossed the line between its two partners. */
  passes: number;
  steps: number;
  done: boolean;
}

export interface StepEvents {
  /** Strongest disc-on-disc knock this step (0 = none). */
  hit: number;
  /** Strongest wall knock this step (0 = none). */
  wall: number;
}

export function beginShot(s: TableState, shot: Shot): Sim {
  if ('skip' in shot) return { shooter: -1, passes: 0, steps: 0, done: true };
  const k = Math.max(0, Math.min(2, Math.floor(shot.d)));
  const i = s.turn * 3 + k;
  const d = s.discs[i];
  d.vx = shot.vx;
  d.vy = shot.vy;
  return { shooter: i, passes: 0, steps: 0, done: false };
}

/** Which side of the line a→b the point p is on: -1, 0 or 1 (0 also when p lies on the segment). */
function orient(ax: number, ay: number, bx: number, by: number, px: number, py: number): number {
  const v = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
  return v < 0 ? -1 : v > 0 ? 1 : 0;
}

/** Did the segment p1→p2 touch the segment q1→q2? */
function crosses(p1x: number, p1y: number, p2x: number, p2y: number, q1x: number, q1y: number, q2x: number, q2y: number) {
  return (
    orient(p1x, p1y, p2x, p2y, q1x, q1y) * orient(p1x, p1y, p2x, p2y, q2x, q2y) <= 0 &&
    orient(q1x, q1y, q2x, q2y, p1x, p1y) * orient(q1x, q1y, q2x, q2y, p2x, p2y) <= 0 &&
    !(p1x === p2x && p1y === p2y)
  );
}

export function stepSim(s: TableState, sim: Sim): StepEvents {
  const ev: StepEvents = { hit: 0, wall: 0 };
  if (sim.done) return ev;
  const ds = s.discs;
  let moving = false;

  // Slide (and slow down).
  for (const d of ds) {
    d.px = d.x;
    d.py = d.y;
    if (d.vx === 0 && d.vy === 0) continue;
    d.vx *= KEEP;
    d.vy *= KEEP;
    if (d.vx * d.vx + d.vy * d.vy < STOP2) {
      d.vx = 0;
      d.vy = 0;
      continue;
    }
    d.x += d.vx;
    d.y += d.vy;
    moving = true;
  }

  // Walls: straight back.
  for (const d of ds) {
    if (d.x - R < 0) {
      d.x = R;
      ev.wall = Math.max(ev.wall, Math.abs(d.vx));
      d.vx = -d.vx;
    } else if (d.x + R > W) {
      d.x = W - R;
      ev.wall = Math.max(ev.wall, Math.abs(d.vx));
      d.vx = -d.vx;
    }
    if (d.y - R < 0) {
      d.y = R;
      ev.wall = Math.max(ev.wall, Math.abs(d.vy));
      d.vy = -d.vy;
    } else if (d.y + R > H) {
      d.y = H - R;
      ev.wall = Math.max(ev.wall, Math.abs(d.vy));
      d.vy = -d.vy;
    }
  }

  // Disc on disc (all the same weight).
  for (let i = 0; i < ds.length; i += 1) {
    for (let j = i + 1; j < ds.length; j += 1) {
      const a = ds[i];
      const b = ds[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist2 = dx * dx + dy * dy;
      if (dist2 >= 4 * R * R) continue;
      let dist = Math.sqrt(dist2);
      let nx: number;
      let ny: number;
      if (dist === 0) {
        nx = 1;
        ny = 0;
        dist = 0;
      } else {
        nx = dx / dist;
        ny = dy / dist;
      }
      // Push them apart, half each.
      const over = (2 * R - dist) / 2;
      a.x -= nx * over;
      a.y -= ny * over;
      b.x += nx * over;
      b.y += ny * over;
      const vn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
      if (vn >= 0) continue;
      const jmp = (-(1 + BOUNCE) * vn) / 2;
      a.vx -= jmp * nx;
      a.vy -= jmp * ny;
      b.vx += jmp * nx;
      b.vy += jmp * ny;
      ev.hit = Math.max(ev.hit, -vn);
      moving = true;
    }
  }

  for (const d of ds) d.inT = isIn(d.x, d.y);

  // Did the shot disc go through the gate of its two partners?
  if (sim.shooter >= 0) {
    const side = ds[sim.shooter].side;
    const [p, o] = sideDiscs(side).filter((i) => i !== sim.shooter);
    const sd = ds[sim.shooter];
    if (crosses(sd.px, sd.py, sd.x, sd.y, ds[p].x, ds[p].y, ds[o].x, ds[o].y)) sim.passes += 1;
  }

  sim.steps += 1;
  if (!moving || sim.steps >= MAX_STEPS) {
    for (const d of ds) {
      d.vx = 0;
      d.vy = 0;
      d.px = d.x;
      d.py = d.y;
    }
    sim.done = true;
  }
  return ev;
}

/** Everything stopped: score the turn, check for a winner, hand over. */
export function finishTurn(s: TableState, sim: Sim): TurnResult {
  const side = s.turn;
  const skipped = sim.shooter < 0;
  const passed = !skipped && sim.passes > 0;
  if (!passed) resetSide(s, side);
  let gained = 0;
  for (const i of sideDiscs(side)) if (isIn(s.discs[i].x, s.discs[i].y)) gained += 1;
  s.score[side] += gained;
  if (gained >= 3) s.over = { winner: side, reason: 'all3' };
  else if (s.score[0] >= WIN_POINTS || s.score[1] >= WIN_POINTS) {
    const w: 0 | 1 = s.score[0] === s.score[1] ? (s.starter === 0 ? 1 : 0) : s.score[0] > s.score[1] ? 0 : 1;
    s.over = { winner: w, reason: 'ten' };
  }
  s.turn = side === 0 ? 1 : 0;
  s.n += 1;
  return { side, skipped, passed, gained };
}

/** A whole shot at once (for replaying a match and for the computer's thinking). */
export function playShot(s: TableState, shot: Shot): TurnResult {
  const sim = beginShot(s, shot);
  while (!sim.done) stepSim(s, sim);
  return finishTurn(s, sim);
}

/** The table after these shots, from the start. */
export function replay(starter: 0 | 1, shots: Shot[]): { table: TableState; last: TurnResult | null } {
  const t = newTable(starter);
  let last: TurnResult | null = null;
  for (const sh of shots) {
    if (t.over) break;
    last = playShot(t, sh);
  }
  return { table: t, last };
}

/** Checks a shot that came from outside (the hub). */
export function cleanShot(v: unknown): Shot | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (o.skip === true) return { skip: true };
  const d = Number(o.d);
  const vx = Number(o.vx);
  const vy = Number(o.vy);
  if (!Number.isInteger(d) || d < 0 || d > 2 || !Number.isFinite(vx) || !Number.isFinite(vy)) return null;
  const max = speedFor(1) + 0.01;
  if (vx * vx + vy * vy > max * max) return null;
  return { d, vx: q(vx), vy: q(vy) };
}
