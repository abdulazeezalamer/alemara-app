/**
 * Colorize — our own version of the old colour game (rules only; our code and drawings).
 *
 * Each player has 20 rows of 10 balls in 6 colours, with 25 faces (the family) hidden among them.
 * 7 rows show at once; the bottom one sits on the red line. You fire a ball up a column: the
 * bottom ball it hits, and every ball of the same colour joined to it, take the ball's colour.
 *  - A row that becomes one colour clears (more rows in one shot = more points).
 *  - A face whose touching balls (8 around it) are all one colour turns into that colour (bonus).
 *  - A face that reaches the bottom row falls: -300 points and 4 extra rows.
 *  - Every 500 points buys an attack that recolours all the other player's balls.
 * Clear all your rows first — or have fewer left when the 3 minutes end — to win.
 */

export const COLS = 10;
export const COLORS = 6;
export const TOTAL_ROWS = 20;
export const FACES = 25;
export const VISIBLE = 7;
export const PREVIEW = 2;
export const PENALTY_ROWS = 4;
export const SHOT_SECONDS = 5;
export const MATCH_SECONDS = 180;
export const ATTACK_COST = 500;
export const FALL_PENALTY = 300;

/** A ball (colour 0..5) or a face (index into the match's list of faces). */
export type Cell = { k: 'b'; c: number } | { k: 'f'; f: number };
export interface Row {
  id: number;
  cells: Cell[];
}

/** Small seeded random numbers, the same on both sides of a match. */
export class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0 || 1;
  }
  next(): number {
    let x = (this.s += 0x6d2b79f5);
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  }
  int(n: number): number {
    return Math.floor(this.next() * n);
  }
}

export interface Board {
  /** Showing rows, bottom (on the red line) first. */
  rows: Row[];
  /** Rows still to come in from the top. */
  queue: Row[];
  /** Balls you will fire, in order. */
  shots: number[];
  shotIndex: number;
  score: number;
  rng: Rng;
  nextRowId: number;
}

const ball = (c: number): Cell => ({ k: 'b', c });

function randomRow(b: { rng: Rng; nextRowId: number }): Row {
  return { id: b.nextRowId++, cells: Array.from({ length: COLS }, () => ball(b.rng.int(COLORS))) };
}

/** Fire order: first 12 random, then colours seen less in the last 12 come more; never the same twice running. */
function makeShots(rng: Rng): number[] {
  const out: number[] = [];
  const seen = new Array(COLORS).fill(0);
  for (let i = 0; i < 100; i += 1) {
    let c: number;
    if (i < 12) c = rng.int(COLORS);
    else {
      const pool: number[] = [];
      for (let k = 0; k < COLORS; k += 1) for (let j = 0; j < Math.max(0, 4 - seen[k]); j += 1) pool.push(k);
      c = pool.length ? pool[rng.int(pool.length)] : rng.int(COLORS);
    }
    while (i > 0 && c === out[i - 1]) c = rng.int(COLORS);
    seen[c] += 1;
    if (i >= 12) seen[out[i - 12]] -= 1;
    out.push(c);
  }
  return out;
}

export function newBoard(seed: number, faceCount: number): Board {
  const rng = new Rng(seed);
  const b = { rng, nextRowId: 1 };
  const all: Row[] = Array.from({ length: TOTAL_ROWS }, () => randomRow(b));
  // 25 faces in random places (the first row stays plain, so none falls on the first shot).
  let placed = 0;
  let guard = 0;
  while (placed < FACES && guard < 5000) {
    guard += 1;
    const r = 1 + rng.int(TOTAL_ROWS - 1);
    const c = rng.int(COLS);
    if (all[r].cells[c].k === 'f') continue;
    all[r].cells[c] = { k: 'f', f: placed % Math.max(1, faceCount) };
    placed += 1;
  }
  return {
    rows: all.slice(0, VISIBLE),
    queue: all.slice(VISIBLE),
    shots: makeShots(rng),
    shotIndex: 0,
    score: 0,
    rng,
    nextRowId: b.nextRowId,
  };
}

export const rowsLeft = (b: Board) => b.rows.length + b.queue.length;
export const currentShot = (b: Board) => b.shots[b.shotIndex % b.shots.length];
export const upcoming = (b: Board, n = PREVIEW) => Array.from({ length: n }, (_, i) => b.shots[(b.shotIndex + 1 + i) % b.shots.length]);

const cellAt = (rows: Row[], r: number, c: number): Cell | null => (r >= 0 && r < rows.length && c >= 0 && c < COLS ? rows[r].cells[c] : null);

/** What one shot did, step by step, so the screen can show it. */
export interface ShotResult {
  /** The rows right after the paint, before faces turned or rows cleared (for the screen). */
  paintedRows: Row[];
  /** Balls that took the new colour, as [row, col] in the rows before anything cleared. */
  painted: Array<[number, number]>;
  /** Faces that turned into balls: [row, col, colour]. */
  freed: Array<[number, number, number]>;
  /** Row ids that cleared. */
  cleared: number[];
  /** Faces that fell (penalty). */
  fell: number;
  points: number;
  bonus: number;
}

function deepRows(rows: Row[]): Row[] {
  return rows.map((r) => ({ id: r.id, cells: r.cells.map((c) => ({ ...c })) }));
}

/** Fires the current ball up column `col`. Returns a new board and what happened. */
export function shoot(b0: Board, col: number): { board: Board; res: ShotResult } {
  const b: Board = { ...b0, rows: deepRows(b0.rows), queue: b0.queue, rng: b0.rng };
  const res: ShotResult = { paintedRows: [], painted: [], freed: [], cleared: [], fell: 0, points: 0, bonus: 0 };
  const color = currentShot(b);
  b.shotIndex = b0.shotIndex + 1;

  // 1. Paint: the bottom ball in that column and the same-colour group joined to it.
  const hit = cellAt(b.rows, 0, col);
  if (hit && hit.k === 'b' && hit.c !== color) {
    const from = hit.c;
    const stack: Array<[number, number]> = [[0, col]];
    const seen = new Set<string>();
    while (stack.length) {
      const [r, c] = stack.pop()!;
      const key = `${r}:${c}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const cell = cellAt(b.rows, r, c);
      if (!cell || cell.k !== 'b' || cell.c !== from) continue;
      cell.c = color;
      res.painted.push([r, c]);
      stack.push([r, c - 1], [r, c + 1], [r - 1, c], [r + 1, c]);
    }
  }

  res.paintedRows = deepRows(b.rows);
  settle(b, res);
  return { board: b, res };
}

/** After any change: free surrounded faces, clear one-colour rows, bring rows in, drop faces that reached the bottom. */
function settle(b: Board, res: ShotResult) {
  for (let loop = 0; loop < 6; loop += 1) {
    let changed = false;

    // Faces surrounded by one colour turn into it.
    const freedNow: Array<[number, number, number]> = [];
    b.rows.forEach((row, r) =>
      row.cells.forEach((cell, c) => {
        if (cell.k !== 'f') return;
        let colour = -1;
        let ok = true;
        let any = false;
        for (let dr = -1; dr <= 1 && ok; dr += 1)
          for (let dc = -1; dc <= 1 && ok; dc += 1) {
            if (!dr && !dc) continue;
            const n = cellAt(b.rows, r + dr, c + dc);
            if (!n || n.k !== 'b') continue;
            any = true;
            if (colour === -1) colour = n.c;
            else if (colour !== n.c) ok = false;
          }
        if (ok && any && colour >= 0) freedNow.push([r, c, colour]);
      })
    );
    if (freedNow.length) {
      freedNow.forEach(([r, c, colour]) => (b.rows[r].cells[c] = ball(colour)));
      const n = freedNow.length;
      const pts = Math.round((n * 50 * Math.pow(3, n - 1)) / Math.pow(2, n - 1));
      res.bonus += pts;
      res.points += pts;
      res.freed.push(...freedNow);
      changed = true;
    }

    // Rows of one colour clear.
    const full = b.rows.filter((row) => row.cells.every((c) => c.k === 'b' && c.c === (row.cells[0] as { c: number }).c));
    if (full.length) {
      const n = full.length;
      res.points += Math.round((n * 20 * Math.pow(3, n - 1)) / Math.pow(2, n - 1));
      res.cleared.push(...full.map((r) => r.id));
      const gone = new Set(full.map((r) => r.id));
      b.rows = b.rows.filter((r) => !gone.has(r.id));
      changed = true;
    }

    // Rows come in from the top to fill the screen.
    if (b.rows.length < VISIBLE && b.queue.length) {
      const need = VISIBLE - b.rows.length;
      b.rows = [...b.rows, ...b.queue.slice(0, need)];
      b.queue = b.queue.slice(need);
      changed = true;
    }

    // A face on the bottom row falls: it becomes a ball, -300 points, and extra rows join the queue.
    if (b.rows.length > 1) {
      const bottom = b.rows[0];
      let fell = 0;
      bottom.cells.forEach((cell, c) => {
        if (cell.k !== 'f') return;
        const avoid = new Set<number>();
        [cellAt(b.rows, 0, c - 1), cellAt(b.rows, 0, c + 1), cellAt(b.rows, 1, c)].forEach((n) => n && n.k === 'b' && avoid.add(n.c));
        let colour = b.rng.int(COLORS);
        for (let t = 0; t < 20 && avoid.has(colour); t += 1) colour = b.rng.int(COLORS);
        bottom.cells[c] = ball(colour);
        fell += 1;
      });
      if (fell) {
        res.fell += fell;
        res.points -= fell * FALL_PENALTY;
        const extra: Row[] = [];
        for (let i = 0; i < fell * PENALTY_ROWS; i += 1) extra.push(randomRow(b));
        b.queue = [...b.queue, ...extra];
        changed = true;
      }
    }

    if (!changed) break;
  }
  b.score = Math.max(0, b.score + res.points);
}

/** Being attacked: every ball showing gets a new random colour (faces stay). */
export function attacked(b0: Board): Board {
  const b: Board = { ...b0, rows: deepRows(b0.rows) };
  b.rows.forEach((row) => row.cells.forEach((cell, c) => cell.k === 'b' && (row.cells[c] = ball(b.rng.int(COLORS)))));
  const res: ShotResult = { paintedRows: [], painted: [], freed: [], cleared: [], fell: 0, points: 0, bonus: 0 };
  settle(b, res);
  return b;
}

export const spendAttack = (b: Board): Board => ({ ...b, score: b.score - ATTACK_COST });

/* ---------------- The computer ---------------- */

/** Picks a column: tries all ten and keeps the one that clears, frees or joins the most. */
export function botColumn(b: Board, level: 'easy' | 'normal'): number {
  const scored = Array.from({ length: COLS }, (_, col) => {
    const { board, res } = shoot(b, col);
    let s = res.cleared.length * 1000 + res.freed.length * 400 + res.points - res.fell * 600 + res.painted.length * 6;
    // Rows closer to one colour are better.
    board.rows.slice(0, 3).forEach((row) => {
      const counts = new Array(COLORS).fill(0);
      row.cells.forEach((c) => c.k === 'b' && (counts[c.c] += 1));
      s += Math.max(...counts) * 4;
    });
    return { col, s: s + Math.random() * 3 };
  }).sort((a, z) => z.s - a.s);
  if (level === 'easy') return scored[Math.min(scored.length - 1, Math.floor(Math.random() * 4))].col;
  return scored[0].col;
}
