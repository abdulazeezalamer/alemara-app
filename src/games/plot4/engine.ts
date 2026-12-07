/**
 * Plot4 — «أربعة على خط» on a 7 × 7 board, with special boxes:
 *   🔒 lock  : clears the whole column it lands on, then goes.
 *   ⬇️ arrow : blows up the bottom box of its column (the column drops one place), then goes.
 *   ◎ bomb   : (the box with the circles) blows up the boxes touching it — below, left and right — then goes.
 * A special box always goes after its work (even with nothing to hit), so it never counts in a four.
 * The first two drops of a match are always plain boxes.
 * Four of your colour in a row (across, down or either slant) wins.
 */
export const COLS = 7;
export const ROWS = 7;

export type Side = 'r' | 'y';
export type Kind = 'n' | 'lock' | 'arrow' | 'bomb';
/** How the box came to rest after spinning down: 0 turned left, 1 facing us, 2 turned right. */
export type Turn = 0 | 1 | 2;
export interface Cell {
  p: Side;
  k: Kind;
  o: Turn;
}
/** cols[c][i]: column c from the bottom (i = 0) up. */
export type Board = Cell[][];

const KIND_CODE: Record<Exclude<Kind, 'n'>, string> = { lock: 'l', arrow: 'a', bomb: 'b' };
const CODE_KIND: Record<string, Kind> = { n: 'n', l: 'lock', a: 'arrow', b: 'bomb' };

export const emptyBoard = (): Board => Array.from({ length: COLS }, () => []);

/** A fixed turn for a place, for boards saved before boxes kept their own turn. */
const placeTurn = (c: number, r: number): Turn => ((((c * 7 + r * 3) % 3) + 3) % 3) as Turn;

/**
 * Stored in Firestore as 7 short strings, two letters per box from the bottom up:
 * colour ('r'/'y') + the box's turn ('0' '1' '2'). Older saves used a kind letter instead.
 */
export function encode(b: Board): string[] {
  return b.map((col) => col.map((c) => c.p + (c.k === 'n' ? String(c.o) : KIND_CODE[c.k])).join(''));
}

export function decode(cols: string[] | undefined): Board {
  const b = emptyBoard();
  (cols || []).slice(0, COLS).forEach((s, c) => {
    for (let i = 0; i + 1 < s.length && b[c].length < ROWS; i += 2) {
      const p: Side = s[i] === 'y' ? 'y' : 'r';
      const ch = s[i + 1];
      const r = b[c].length;
      if (ch === '0' || ch === '1' || ch === '2') b[c].push({ p, k: 'n', o: Number(ch) as Turn });
      else b[c].push({ p, k: CODE_KIND[ch] || 'n', o: placeTurn(c, r) });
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

function mix(seed: number, n: number): number {
  let x = (seed ^ Math.imul(n + 1, 0x9e3779b1)) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

/** Same box for both phones: chosen from the game's seed and the move number. */
function rawBox(seed: number, move: number): Kind {
  const r = mix(seed, move);
  // About one special box in ten, the three kinds equally likely.
  if (r < 0.1 / 3) return 'lock';
  if (r < 0.2 / 3) return 'arrow';
  if (r < 0.1) return 'bomb';
  return 'n';
}

/** The first two drops are plain, and a special box is never followed by another one. */
export function boxFor(seed: number, move: number): Kind {
  if (move < 2) return 'n';
  let prev: Kind = 'n';
  let k: Kind = 'n';
  for (let m = 2; m <= move; m += 1) {
    k = prev !== 'n' ? 'n' : rawBox(seed, m);
    prev = k;
  }
  return k;
}

/** If the whole board fills up with no four, the player who started second (yellow) wins. */
export const FULL_BOARD_WINNER: Side = 'y';

/** Where the spin stops for this move (same on both phones). */
export function turnFor(seed: number, move: number): Turn {
  return Math.floor(mix(seed ^ 0x5bd1e995, move) * 3) as Turn;
}

export interface DropResult {
  board: Board;
  /** Where the box landed (before its effect). */
  row: number;
  /** The board right after the box landed, before its effect. */
  landed: Board;
  /** Boxes the special box blew up, as [col, row] on `landed`. */
  blown: Array<[number, number]>;
  /** True when the box was a special one (it goes after its work). */
  special: boolean;
}

export function drop(b0: Board, c: number, side: Side, kind: Kind, o: Turn = 1): DropResult | null {
  if (!canDrop(b0, c)) return null;
  const row = b0[c].length;
  const landed: Board = b0.map((col) => col.slice());
  landed[c].push({ p: side, k: kind, o });
  const b: Board = landed.map((col) => col.slice());
  const blown: Array<[number, number]> = [];
  if (kind === 'lock') {
    for (let i = 0; i < row; i += 1) blown.push([c, i]);
    b[c] = [];
  } else if (kind === 'arrow') {
    b[c].pop();
    if (row > 0) {
      blown.push([c, 0]);
      b[c] = b[c].slice(1);
    }
  } else if (kind === 'bomb') {
    const hit = new Set<string>();
    if (row > 0) hit.add(`${c}:${row - 1}`);
    if (c > 0 && row < b[c - 1].length) hit.add(`${c - 1}:${row}`);
    if (c < COLS - 1 && row < b[c + 1].length) hit.add(`${c + 1}:${row}`);
    hit.add(`${c}:${row}`); // the bomb itself goes too
    hit.forEach((k) => {
      const [cc, rr] = k.split(':').map(Number);
      if (!(cc === c && rr === row)) blown.push([cc, rr]);
    });
    for (let cc = 0; cc < COLS; cc += 1) b[cc] = b[cc].filter((_, rr) => !hit.has(`${cc}:${rr}`));
  }
  return { board: b, row, landed, blown, special: kind !== 'n' };
}

const at = (b: Board, c: number, r: number): Side | null =>
  c >= 0 && c < COLS && r >= 0 && r < b[c].length && b[c][r].k === 'n' ? b[c][r].p : null;

/** The four winning boxes of this side, if any. */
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

/** Who won after `mover` played: the mover first (a special box can also make the other side's four). */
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
