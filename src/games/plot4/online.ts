import {
  Timestamp,
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from '../../firebaseConfig';
import { createSafeId } from '../../utils/media';
import { sendPush } from '../../utils/push';
import { boxFor, decode, drop, encode, isFull, other, validCols, winnerAfter, type Side } from './engine';

/**
 * plot4Games/{id}: one match between two members.
 * players[0] is red and moves first. Each move is one transaction (one write, read by both).
 */
export interface Plot4Game {
  id: string;
  players: [string, string];
  names: [string, string];
  status: 'invite' | 'playing' | 'done' | 'declined';
  cols: string[];
  moves: number;
  turn: Side;
  seed: number;
  winner: '' | Side | 'draw';
  reason: '' | 'four' | 'timeout' | 'left';
  lastCol: number;
  turnAt: Timestamp | null;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export const TURN_SECONDS = 15;
/** The other player may claim the win if the one whose turn it is has been gone this long. */
export const ABANDON_SECONDS = 45;

export const sideOf = (g: Plot4Game, uid: string): Side | null =>
  g.players[0] === uid ? 'r' : g.players[1] === uid ? 'y' : null;

function toGame(id: string, d: Record<string, unknown>): Plot4Game {
  return {
    id,
    players: (d.players as [string, string]) || ['', ''],
    names: (d.names as [string, string]) || ['', ''],
    status: (d.status as Plot4Game['status']) || 'invite',
    cols: (d.cols as string[]) || [],
    moves: Number(d.moves) || 0,
    turn: d.turn === 'y' ? 'y' : 'r',
    seed: Number(d.seed) || 1,
    winner: (d.winner as Plot4Game['winner']) || '',
    reason: (d.reason as Plot4Game['reason']) || '',
    lastCol: typeof d.lastCol === 'number' ? d.lastCol : -1,
    turnAt: (d.turnAt as Timestamp) || null,
    createdAt: (d.createdAt as Timestamp) || null,
    updatedAt: (d.updatedAt as Timestamp) || null,
  };
}

export async function challenge(me: { uid: string; name: string }, them: { uid: string; name: string }): Promise<string> {
  const id = createSafeId('p4');
  await setDoc(doc(db, 'plot4Games', id), {
    players: [me.uid, them.uid],
    names: [me.name.slice(0, 60), them.name.slice(0, 60)],
    status: 'invite',
    cols: encode(decode([])),
    moves: 0,
    turn: 'r',
    seed: Math.floor(Math.random() * 2_000_000_000) + 1,
    winner: '',
    reason: '',
    lastCol: -1,
    turnAt: serverTimestamp(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  sendPush({
    type: 'game',
    title: 'تحدي Plot4 ⚔️',
    body: `${me.name} يتحداك، تقبل؟`,
    url: `/?tab=games&plot4=${id}`,
    targets: [them.uid],
    tag: `plot4-${id}`,
  });
  return id;
}

export async function answer(g: Plot4Game, accept: boolean) {
  await updateDoc(doc(db, 'plot4Games', g.id), {
    status: accept ? 'playing' : 'declined',
    turnAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  sendPush({
    type: 'game',
    title: accept ? 'قبل التحدي ⚔️' : 'رفض التحدي',
    body: accept ? `${g.names[1]} جاهز، دورك تبدأ` : `${g.names[1]} ما يقدر الحين`,
    url: `/?tab=games&plot4=${g.id}`,
    targets: [g.players[0]],
    tag: `plot4-${g.id}`,
  });
}

/** Plays a column for `uid` if it's his turn (the transaction makes sure only one move lands). */
export async function play(gameId: string, uid: string, col: number): Promise<boolean> {
  return runTransaction(db, async (tx) => {
    const ref = doc(db, 'plot4Games', gameId);
    const snap = await tx.get(ref);
    if (!snap.exists()) return false;
    const g = toGame(snap.id, snap.data());
    const side = sideOf(g, uid);
    if (g.status !== 'playing' || !side || g.turn !== side) return false;
    const board = decode(g.cols);
    const kind = boxFor(g.seed, g.moves);
    const res = drop(board, col, side, kind);
    if (!res) return false;
    const w = winnerAfter(res.board, side);
    const done = Boolean(w) || isFull(res.board);
    tx.update(ref, {
      cols: encode(res.board),
      moves: g.moves + 1,
      turn: other(side),
      lastCol: col,
      status: done ? 'done' : 'playing',
      winner: w ? w.side : done ? 'draw' : '',
      reason: w ? 'four' : '',
      turnAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return true;
  });
}

/** When the turn's time runs out: a random column for whoever's turn it is. */
export async function autoPlay(g: Plot4Game, uid: string) {
  const cols = validCols(decode(g.cols));
  if (cols.length === 0) return false;
  return play(g.id, uid, cols[Math.floor(Math.random() * cols.length)]);
}

/** The other player left: the one waiting takes the win. */
export async function claimAbandoned(g: Plot4Game, uid: string) {
  const side = sideOf(g, uid);
  if (!side || g.turn === side || g.status !== 'playing') return;
  await updateDoc(doc(db, 'plot4Games', g.id), {
    status: 'done',
    winner: side,
    reason: 'left',
    updatedAt: serverTimestamp(),
  });
}

export async function resign(g: Plot4Game, uid: string) {
  const side = sideOf(g, uid);
  if (!side || g.status === 'done') return;
  await updateDoc(doc(db, 'plot4Games', g.id), {
    status: 'done',
    winner: other(side),
    reason: 'left',
    updatedAt: serverTimestamp(),
  });
}

export function watchGame(id: string, cb: (g: Plot4Game | null) => void) {
  return onSnapshot(
    doc(db, 'plot4Games', id),
    (s) => cb(s.exists() ? toGame(s.id, s.data()) : null),
    () => cb(null)
  );
}

/** My recent matches (no order-by: sorted here, so no extra index is needed). */
export function watchMyGames(uid: string, cb: (games: Plot4Game[]) => void) {
  return onSnapshot(
    query(collection(db, 'plot4Games'), where('players', 'array-contains', uid), limit(20)),
    (s) =>
      cb(
        s.docs
          .map((d) => toGame(d.id, d.data()))
          .sort((a, b) => (b.updatedAt?.toMillis() ?? 0) - (a.updatedAt?.toMillis() ?? 0))
      ),
    () => cb([])
  );
}
