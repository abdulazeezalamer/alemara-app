import {
  Timestamp,
  collection,
  doc,
  getDoc,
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
import { clearInvite, freshInviteFrom, gameLink, sendInvite } from '../invites';
import { FULL_BOARD_WINNER, boxFor, decode, drop, encode, isFull, nearestOpen, other, turnFor, winnerAfter, type Side } from './engine';

/**
 * plot4Games/{id}: one match between two members.
 * players[0] is red and moves first. Each move is one transaction (one write, read by both).
 */
export interface Plot4Game {
  id: string;
  /** A rematch asked for after this match ended: the new match's id (see challengeKit). */
  rematch: string;
  players: [string, string];
  names: [string, string];
  status: 'invite' | 'playing' | 'done' | 'declined';
  cols: string[];
  moves: number;
  turn: Side;
  seed: number;
  winner: '' | Side | 'draw';
  reason: '' | 'four' | 'timeout' | 'left' | 'abandoned';
  lastCol: number;
  turnAt: Timestamp | null;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export const TURN_SECONDS = 6;
/** The one whose turn it is has been gone this long: the other one (still there) takes the win. */
export const ABANDON_SECONDS = 30;
/** Nobody moved for this long (both left): the match ends with a point each. */
export const STALE_SECONDS = 180;

export const sideOf = (g: Plot4Game, uid: string): Side | null =>
  g.players[0] === uid ? 'r' : g.players[1] === uid ? 'y' : null;

function toGame(id: string, d: Record<string, unknown>): Plot4Game {
  return {
    id,
    rematch: typeof d.rematch === 'string' ? d.rematch : '',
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

/** A new match id (a rematch claims it on the old match before the match is made). */
export const newMatchId = () => createSafeId('p4');

export async function challenge(
  me: { uid: string; name: string },
  them: { uid: string; name: string },
  id: string = newMatchId()
): Promise<string> {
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
  void sendInvite('plot4', id, me, them.uid);
  sendPush({
    type: 'game',
    title: 'تحدي Plot4 ⚔️',
    body: `${me.name} يتحداك، تقبل؟`,
    url: gameLink('plot4', id),
    targets: [them.uid],
    tag: `plot4-${id}`,
  });
  return id;
}

export async function getGame(id: string): Promise<Plot4Game | null> {
  const s = await getDoc(doc(db, 'plot4Games', id));
  return s.exists() ? toGame(s.id, s.data()) : null;
}

/** «إعادة التحدي»: a new match with the same one. If he just challenged me, that one starts instead. */
export async function rematch(g: Plot4Game, me: { uid: string; name: string }, them: { uid: string; name: string }): Promise<string> {
  void g;
  const theirs = await freshInviteFrom(me.uid, them.uid, 'plot4');
  if (theirs) {
    const fresh = await getGame(theirs).catch(() => null);
    if (fresh && fresh.status === 'invite' && fresh.players[1] === me.uid) {
      await answer(fresh, true);
      return fresh.id;
    }
  }
  return challenge(me, them);
}

export async function answer(g: Plot4Game, accept: boolean) {
  void clearInvite(g.players[1]);
  await updateDoc(doc(db, 'plot4Games', g.id), {
    status: accept ? 'playing' : 'declined',
    turnAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  sendPush({
    type: 'game',
    title: accept ? 'قبل التحدي ⚔️' : 'رفض التحدي',
    body: accept ? `${g.names[1]} جاهز، دورك تبدأ` : `${g.names[1]} ما يقدر الحين`,
    url: gameLink('plot4', g.id),
    targets: [g.players[0]],
    tag: `plot4-${g.id}`,
  });
}

/** Plays a column for `uid` if it's his turn (the transaction makes sure only one move lands). */
export async function play(gameId: string, uid: string, col: number): Promise<boolean> {
  let ended: { players: [string, string]; winnerUid: string | null } | null = null;
  const ok = await runTransaction(db, async (tx) => {
    const ref = doc(db, 'plot4Games', gameId);
    const snap = await tx.get(ref);
    if (!snap.exists()) return false;
    const g = toGame(snap.id, snap.data());
    const side = sideOf(g, uid);
    if (g.status !== 'playing' || !side || g.turn !== side) return false;
    const board = decode(g.cols);
    const res = drop(board, col, side, boxFor(g.seed, g.moves), turnFor(g.seed, g.moves));
    if (!res) return false;
    const w = winnerAfter(res.board, side);
    const done = Boolean(w) || isFull(res.board);
    tx.update(ref, {
      cols: encode(res.board),
      moves: g.moves + 1,
      turn: other(side),
      lastCol: col,
      status: done ? 'done' : 'playing',
      winner: w ? w.side : done ? FULL_BOARD_WINNER : '',
      reason: w ? 'four' : '',
      turnAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    ended = done ? { players: g.players, winnerUid: g.players[(w ? w.side : FULL_BOARD_WINNER) === 'r' ? 0 : 1] } : null;
    return true;
  });
  if (ok && ended) void bumpPair(ended);
  return ok;
}

/* ---------------- The score between two members ---------------- */

export interface Plot4Pair {
  players: [string, string];
  wins: Record<string, number>;
  draws: number;
}

export const pairId = (a: string, b: string) => (a < b ? `${a}_${b}` : `${b}_${a}`);

/** Adds one finished match to the score between the two (by the phone that ended it). */
async function bumpPair(e: { players: [string, string]; winnerUid: string | null }) {
  const [a, b] = [...e.players].sort();
  const ref = doc(db, 'plot4Pairs', pairId(a, b));
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      const d = snap.exists() ? snap.data() : {};
      tx.set(ref, {
        players: [a, b],
        aWins: (Number(d.aWins) || 0) + (e.winnerUid === a ? 1 : 0),
        bWins: (Number(d.bWins) || 0) + (e.winnerUid === b ? 1 : 0),
        draws: (Number(d.draws) || 0) + (e.winnerUid ? 0 : 1),
        updatedAt: serverTimestamp(),
      });
    });
  } catch {
    /* the match still counts on «لوحة الأبطال» */
  }
}

/** Ends a match (one left, or both) and adds it to the score between the two, once. */
async function finish(gameId: string, uid: string, decide: (g: Plot4Game, side: Side) => { winner: Side | 'draw'; reason: Plot4Game['reason'] } | null): Promise<boolean> {
  let ended: { players: [string, string]; winnerUid: string | null } | null = null;
  try {
    await runTransaction(db, async (tx) => {
      const ref = doc(db, 'plot4Games', gameId);
      const snap = await tx.get(ref);
      if (!snap.exists()) return;
      const g = toGame(snap.id, snap.data());
      const side = sideOf(g, uid);
      if (!side || g.status !== 'playing') return;
      const out = decide(g, side);
      if (!out) return;
      tx.update(ref, { status: 'done', winner: out.winner, reason: out.reason, updatedAt: serverTimestamp() });
      ended = { players: g.players, winnerUid: out.winner === 'draw' ? null : g.players[out.winner === 'r' ? 0 : 1] };
    });
    if (ended) void bumpPair(ended);
    return Boolean(ended);
  } catch {
    /* offline: try again next time */
    return false;
  }
}

export function watchPair(a: string, b: string, cb: (p: Plot4Pair | null) => void) {
  const [x, y] = [a, b].sort();
  return onSnapshot(
    doc(db, 'plot4Pairs', pairId(x, y)),
    (s) => {
      if (!s.exists()) return cb({ players: [x, y], wins: { [x]: 0, [y]: 0 }, draws: 0 });
      const d = s.data();
      cb({ players: [x, y], wins: { [x]: Number(d.aWins) || 0, [y]: Number(d.bWins) || 0 }, draws: Number(d.draws) || 0 });
    },
    () => cb(null)
  );
}

/** When the turn's time runs out: the box drops where it hangs on the rail (or the nearest open column). */
export async function autoPlay(g: Plot4Game, uid: string, aim: number) {
  const c = nearestOpen(decode(g.cols), aim);
  if (c < 0) return false;
  return play(g.id, uid, c);
}

/** The other player left (his turn, gone too long): the one waiting takes the win. */
export async function claimAbandoned(g: Plot4Game, uid: string) {
  await finish(g.id, uid, (fresh, side) => {
    if (fresh.turn === side) return null;
    const at = fresh.turnAt?.toMillis() ?? 0;
    if (Date.now() - at < ABANDON_SECONDS * 1000) return null;
    return { winner: side, reason: 'left' };
  });
}

/** I leave the match: it counts as a loss for me. */
export async function resign(g: Plot4Game, uid: string) {
  if (g.status === 'invite') {
    const side = sideOf(g, uid);
    if (!side) return;
    await updateDoc(doc(db, 'plot4Games', g.id), { status: 'declined', updatedAt: serverTimestamp() });
    if (side === 'r') void clearInvite(g.players[1]);
    return;
  }
  const ok = await finish(g.id, uid, (_fresh, side) => ({ winner: other(side), reason: 'left' }));
  const i = g.players[0] === uid ? 0 : 1;
  if (ok) {
    sendPush({
      type: 'game',
      title: 'فزت بـ Plot4 🏆',
      body: `${g.names[i] || 'خصمك'} انسحب من المباراة`,
      url: gameLink('plot4', g.id),
      targets: [g.players[1 - i]],
      tag: `plot4-${g.id}`,
    });
  }
}

/** Nobody has moved for a long time (both left): it ends with a point each. */
export async function closeIfStale(g: Plot4Game, uid: string) {
  if (g.status !== 'playing') return;
  const at = g.turnAt?.toMillis() ?? 0;
  if (!at || Date.now() - at < STALE_SECONDS * 1000) return;
  await finish(g.id, uid, (fresh) => {
    const t = fresh.turnAt?.toMillis() ?? 0;
    if (!t || Date.now() - t < STALE_SECONDS * 1000) return null;
    return { winner: 'draw', reason: 'abandoned' };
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

/** «إعادة التحدي» from the end screen: the finished match points at the new one (one write), so
 * the other phone, already watching it, sees the ask right there. */
/** Claims the rematch on the finished match. Fails if he asked first (rules: first ask wins). */
export async function markRematch(oldId: string, newId: string, uid: string) {
  await updateDoc(doc(db, 'plot4Games', oldId), { rematch: newId, rematchBy: uid, updatedAt: serverTimestamp() });
}
