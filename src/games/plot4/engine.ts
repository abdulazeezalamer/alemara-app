/**
 * Plot4 — «أربعة على خط» with special boxes (like the old Gedda-Headz game, our own art):
 *   🔒 lock  : dropped on a column, it clears the whole column (itself too).
 *   ⬇️ arrow : blows up the bottom box of its column; the column drops one place.
 *   ◎ bomb   : (the box with the circles) blows up the boxes touching it (sides, above, below, corners).
 * Four of your colour in a row (across, down or slanting) wins.
 */
export const COLS = 7;
export const ROWS = 6;

export type Side = 'r' | 'y';
export type Kind = 'n' | 'lock' | 'arrow' | 'bomb';
export interface Cell {
  p: Side;
  k: Kind;
}
/** cols[c][i]: column c from the bottom (i = 0) up. */
export type Board = Cell[][];

const KIND_CODE: Record<Kind, string> = { n: 'n', lock: 'l', arrow: 'a', bomb: 'b' };
const CODE_KIND: Record<string, Kind> = { n: 'n', l: 'lock', a: 'arrow', b: 'bomb' };

export const emptyBoard = (): Board => Array.from({ length: COLS }, () => []);

/** Stored in Firestore as 7 short strings ("rnyb…": colour + kind per box). */
export function encode(b: Board): string[] {
  return b.map((col) => col.map((c) => c.p + KIND_CODE[c.k]).join(''));
}

export function decode(cols: string[] | undefined): Board {
  const b = emptyBoard();
  (cols || []).slice(0, COLS).forEach((s, c) => {
    for (let i = 0; i + 1 < s.length && b[c].length < ROWS; i += 2) {
      const p = s[i] === 'y' ? 'y' : 'r';
      b[c].push({ p, k: CODE_KIND[s[i + 1]] || 'n' });
    }
  });
  return b;
}

export const other = (s: Side): Side => (s === 'r' ? 'y' : 'r');
export const canDrop = (b: Board, c: number) => c >= 0 && c < COLS && b[c].length < ROWS;
export const validCols = (b: Board) => Array.from({ length: COLS }, (_, c) => c).filter((c) => canDrop(b, c));
export const isFull = (b: Board) => validCols(b).length === 0;

/** The open column closest to `c` (itself if it's open), or -1 when the board is full. */
export function nearestOpen(b: Board, c: number): number {
  for (let d = 0; d < COLS; d += 1) {
    if (canDrop(b, c - d)) return c - d;
    if (canDrop(b, c + d)) return c + d;
  }
  return -1;
}

/** The board right after the box lands, before its effect (for showing what it hits). */
export function landed(b0: Board, c: number, side: Side, kind: Kind): Board {
  const b: Board = b0.map((col) => col.slice());
  if (canDrop(b, c)) b[c].push({ p: side, k: kind });
  return b;
}

/** Same box for both phones: chosen from the game's seed and the move number. */
export function boxFor(seed: number, move: number): Kind {
  if (move < 4) return 'n';
  let x = (seed ^ Math.imul(move + 1, 0x9e3779b1)) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
  const r = ((x ^ (x >>> 16)) >>> 0) / 4294967296;
  if (r < 0.07) return 'lock';
  if (r < 0.15) return 'arrow';
  if (r < 0.22) return 'bomb';
  return 'n';
}

export interface DropResult {
  board: Board;
  /** Where the box landed (before its effect). */
  row: number;
  /** Boxes the effect removed, as [col, row] before gravity. */
  blown: Array<[number, number]>;
}

export function drop(b0: Board, c: number, side: Side, kind: Kind): DropResult | null {
  if (!canDrop(b0, c)) return null;
  const b: Board = b0.map((col) => col.slice());
  const row = b[c].length;
  b[c].push({ p: side, k: kind });
  const blown: Array<[number, number]> = [];
  if (kind === 'lock') {
    for (let i = 0; i < b[c].length; i += 1) blown.push([c, i]);
    b[c] = [];
  } else if (kind === 'arrow') {
    if (b[c].length > 1) {
      blown.push([c, 0]);
      b[c] = b[c].slice(1);
    }
  } else if (kind === 'bomb') {
    const hit = new Set<string>();
    for (let dc = -1; dc <= 1; dc += 1) {
      for (let dr = -1; dr <= 1; dr += 1) {
        if (!dc && !dr) continue;
        const cc = c + dc;
        const rr = row + dr;
        if (cc >= 0 && cc < COLS && rr >= 0 && rr < b[cc].length) hit.add(`${cc}:${rr}`);
      }
    }
    hit.forEach((k) => {
      const [cc, rr] = k.split(':').map(Number);
      blown.push([cc, rr]);
    });
    for (let cc = 0; cc < COLS; cc += 1) {
      b[cc] = b[cc].filter((_, rr) => !hit.has(`${cc}:${rr}`));
    }
  }
  return { board: b, row, blown };
}

const at = (b: Board, c: number, r: number): Side | null =>
  c >= 0 && c < COLS && r >= 0 && r < b[c].length ? b[c][r].p : null;

/** The four (or more) winning boxes of this side, if any. */
export function fourOf(b: Board, side: Side): Array<[number, number]> | null {
  const dirs = [
    [1, 0],
    [0, 1],
    [1, 1],
    [1, -1],
  ];
  for (let c = 0; c < COLS; c += 1) {
    for (let r = 0; r < ROWS; r += 1) {
      if (at(b, c, r) !== side) continue;
      for (const [dc, dr] of dirs) {
        const line: Array<[number, number]> = [[c, r]];
        while (line.length < 4 && at(b, c + dc * line.length, r + dr * line.length) === side) {
          line.push([c + dc * line.length, r + dr * line.length]);
        }
        if (line.length === 4) return line;
      }
    }
  }
  return null;
}

/** Who won after `mover` played: the mover first (a box can also make the other side's four). */
export function winnerAfter(b: Board, mover: Side): { side: Side; line: Array<[number, number]> } | null {
  const mine = fourOf(b, mover);
  if (mine) return { side: mover, line: mine };
  const theirs = fourOf(b, other(mover));
  return theirs ? { side: other(mover), line: theirs } : null;
}

/* ---------------- The computer ---------------- */

function score(b: Board, side: Side): number {
  let s = 0;
  const center = Math.floor(COLS / 2);
  b[center].forEach((cell) => (s += cell.p === side ? 3 : -3));
  const dirs = [
    [1, 0],
    [0, 1],
    [1, 1],
    [1, -1],
  ];
  for (let c = 0; c < COLS; c += 1) {
    for (let r = 0; r < ROWS; r += 1) {
      for (const [dc, dr] of dirs) {
        let mine = 0;
        let theirs = 0;
        let empty = 0;
        for (let i = 0; i < 4; i += 1) {
          const cc = c + dc * i;
          const rr = r + dr * i;
          if (cc < 0 || cc >= COLS || rr < 0 || rr >= ROWS) {
            mine = -99;
            break;
          }
          const v = at(b, cc, rr);
          if (v === side) mine += 1;
          else if (v) theirs += 1;
          else empty += 1;
        }
        if (mine < 0) continue;
        if (theirs === 0) s += mine === 3 ? 6 : mine === 2 ? 2 : 0;
        if (mine === 0) s -= theirs === 3 ? 8 : theirs === 2 ? 2 : 0;
      }
    }
  }
  return s;
}

/** Looks a few moves ahead with plain boxes (the special ones can't be known that far). */
function negamax(b: Board, side: Side, depth: number, alpha: number, beta: number): number {
  const w = fourOf(b, other(side));
  if (w) return -1000 - depth;
  if (depth === 0) return score(b, side);
  const cols = validCols(b).sort((a, c) => Math.abs(a - 3) - Math.abs(c - 3));
  if (cols.length === 0) return 0;
  let best = -Infinity;
  for (const c of cols) {
    const r = drop(b, c, side, 'n')!;
    const v = -negamax(r.board, other(side), depth - 1, -beta, -alpha);
    if (v > best) best = v;
    if (v > alpha) alpha = v;
    if (alpha >= beta) break;
  }
  return best;
}

export function botMove(b: Board, side: Side, myKind: Kind, theirKind: Kind, level: 'easy' | 'normal'): number {
  const cols = validCols(b);
  if (cols.length === 0) return -1;
  const results = cols.map((c) => ({ c, r: drop(b, c, side, myKind)! }));
  // 1. Win now.
  const win = results.find(({ r }) => winnerAfter(r.board, side)?.side === side);
  if (win) return win.c;
  if (level === 'easy' && Math.random() < 0.45) return cols[Math.floor(Math.random() * cols.length)];
  // 2. Don't hand them a win, and don't make theirs.
  const safe = results.filter(({ r }) => {
    if (winnerAfter(r.board, side)?.side === other(side)) return false;
    return !validCols(r.board).some((oc) => {
      const o = drop(r.board, oc, other(side), theirKind);
      return o && winnerAfter(o.board, other(side))?.side === other(side);
    });
  });
  const pool = safe.length > 0 ? safe : results;
  const depth = level === 'easy' ? 0 : 3;
  let best = pool[0];
  let bestScore = -Infinity;
  for (const it of pool) {
    const sc = -negamax(it.r.board, other(side), depth, -Infinity, Infinity) + Math.random() * 1.5;
    if (sc > bestScore) {
      bestScore = sc;
      best = it;
    }
  }
  return best.c;
}
