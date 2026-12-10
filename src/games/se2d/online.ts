/**
 * SE2D between two members.
 *
 * Firestore keeps only the match itself (se2dGames/{id}: who, invite → playing → done, the
 * winner): about four writes a match. The shots go through the live hub (Cloudflare), which
 * keeps the match's list of shots (for 12 hours) so a phone that comes back can catch up — no
 * Firestore at all.
 */
import { Timestamp, collection, doc, getDoc, limit, onSnapshot, query, runTransaction, serverTimestamp, setDoc, updateDoc, where } from 'firebase/firestore';
import { db } from '../../firebaseConfig';
import { createSafeId } from '../../utils/media';
import { sendPush } from '../../utils/push';
import { hubReady, hubSend, onHub, onHubStatus } from '../../realtime/hub';
import { clearInvite, freshInviteFrom, gameLink, sendInvite } from '../invites';
import { cleanShot, type Shot } from './engine';

export interface Se2dGame {
  id: string;
  /** A rematch asked for after this match ended: the new match's id (see challengeKit). */
  rematch: string;
  players: [string, string];
  names: [string, string];
  status: 'invite' | 'playing' | 'done' | 'declined';
  seed: number;
  winner: '' | 'p0' | 'p1';
  reason: '' | 'ten' | 'all3' | 'left';
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

function toGame(id: string, d: Record<string, unknown>): Se2dGame {
  return {
    id,
    rematch: typeof d.rematch === 'string' ? d.rematch : '',
    players: (d.players as [string, string]) || ['', ''],
    names: (d.names as [string, string]) || ['', ''],
    status: (d.status as Se2dGame['status']) || 'invite',
    seed: Number(d.seed) || 1,
    winner: (d.winner as Se2dGame['winner']) || '',
    reason: (d.reason as Se2dGame['reason']) || '',
    createdAt: (d.createdAt as Timestamp) || null,
    updatedAt: (d.updatedAt as Timestamp) || null,
  };
}

export const indexOf = (g: Se2dGame, uid: string): 0 | 1 | -1 => (g.players[0] === uid ? 0 : g.players[1] === uid ? 1 : -1);
/** Who shoots first (the same on both phones). */
export const starterOf = (g: Se2dGame): 0 | 1 => (g.seed % 2 === 0 ? 0 : 1);

const TITLE = 'SE2D 🪙';

/** A new match id (a rematch claims it on the old match before the match is made). */
export const newMatchId = () => createSafeId('se');

export async function challenge(
  me: { uid: string; name: string },
  them: { uid: string; name: string },
  id: string = newMatchId()
): Promise<string> {
  await setDoc(doc(db, 'se2dGames', id), {
    players: [me.uid, them.uid],
    names: [me.name.slice(0, 60), them.name.slice(0, 60)],
    status: 'invite',
    seed: Math.floor(Math.random() * 2e9) + 1,
    winner: '',
    reason: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  void sendInvite('se2d', id, me, them.uid);
  sendPush({ type: 'game', title: `تحدي ${TITLE}`, body: `${me.name} يتحداك، تقبل؟`, url: gameLink('se2d', id), targets: [them.uid], tag: `se2d-${id}` });
  return id;
}

export async function getGame(id: string): Promise<Se2dGame | null> {
  const s = await getDoc(doc(db, 'se2dGames', id));
  return s.exists() ? toGame(s.id, s.data()) : null;
}

/** «إعادة التحدي»: a new match with the same one. If he just challenged me, that one starts instead. */
export async function rematch(me: { uid: string; name: string }, them: { uid: string; name: string }): Promise<string> {
  const theirs = await freshInviteFrom(me.uid, them.uid, 'se2d');
  if (theirs) {
    const fresh = await getGame(theirs).catch(() => null);
    if (fresh && fresh.status === 'invite' && fresh.players[1] === me.uid) {
      await answer(fresh, true);
      return fresh.id;
    }
  }
  return challenge(me, them);
}

export async function answer(g: Se2dGame, accept: boolean) {
  void clearInvite(g.players[1]);
  await updateDoc(doc(db, 'se2dGames', g.id), { status: accept ? 'playing' : 'declined', updatedAt: serverTimestamp() });
  sendPush({
    type: 'game',
    title: accept ? `قبل التحدي ${TITLE}` : 'رفض التحدي',
    body: accept ? `${g.names[1]} جاهز، يلا` : `${g.names[1]} ما يقدر الحين`,
    url: gameLink('se2d', g.id),
    targets: [g.players[0]],
    tag: `se2d-${g.id}`,
  });
}

/** The match ended on the table (both phones know the winner; whoever writes first wins the race). */
export async function finishGame(gameId: string, winner: 0 | 1, reason: 'ten' | 'all3') {
  try {
    await runTransaction(db, async (tx) => {
      const ref = doc(db, 'se2dGames', gameId);
      const s = await tx.get(ref);
      if (!s.exists() || s.data().status !== 'playing') return;
      tx.update(ref, { status: 'done', winner: winner === 0 ? 'p0' : 'p1', reason, updatedAt: serverTimestamp() });
    });
  } catch {
    /* the other phone writes it */
  }
}

/** I leave: the other one wins (or I take back an invite). */
export async function leave(g: Se2dGame, uid: string) {
  const me = indexOf(g, uid);
  if (me < 0) return;
  let ended: 'invite' | 'playing' | null = null;
  try {
    await runTransaction(db, async (tx) => {
      const ref = doc(db, 'se2dGames', g.id);
      const s = await tx.get(ref);
      if (!s.exists()) return;
      const fresh = toGame(s.id, s.data());
      if (fresh.status === 'invite') {
        tx.update(ref, { status: 'declined', updatedAt: serverTimestamp() });
        ended = 'invite';
      } else if (fresh.status === 'playing') {
        tx.update(ref, { status: 'done', winner: me === 0 ? 'p1' : 'p0', reason: 'left', updatedAt: serverTimestamp() });
        ended = 'playing';
      }
    });
  } catch {
    /* ignore */
  }
  const them = g.players[me === 0 ? 1 : 0];
  if (ended === 'invite' && me === 0) void clearInvite(them);
  if (ended === 'playing') {
    sendPush({
      type: 'game',
      title: `فزت بـ ${TITLE} 🏆`,
      body: `${g.names[me as 0 | 1] || 'خصمك'} انسحب من المباراة`,
      url: gameLink('se2d', g.id),
      targets: [them],
      tag: `se2d-${g.id}`,
    });
  }
}

export function watchGame(id: string, cb: (g: Se2dGame | null) => void) {
  return onSnapshot(
    doc(db, 'se2dGames', id),
    (s) => cb(s.exists() ? toGame(s.id, s.data()) : null),
    () => cb(null)
  );
}

export function watchMyGames(uid: string, cb: (list: Se2dGame[]) => void) {
  return onSnapshot(
    query(collection(db, 'se2dGames'), where('players', 'array-contains', uid), limit(20)),
    (s) => cb(s.docs.map((d) => toGame(d.id, d.data())).sort((a, b) => (b.updatedAt?.toMillis() ?? 0) - (a.updatedAt?.toMillis() ?? 0))),
    () => cb([])
  );
}

/* ---------------- the shots, through the hub ---------------- */

export interface ShotLine {
  /** The whole list from the hub (on open, on reconnect, or after a refused shot). */
  onLog: (shots: Shot[]) => void;
  /** One new shot from the other phone. */
  onShot: (n: number, shot: Shot) => void;
  /** The hub line is open / not. */
  onLine: (open: boolean) => void;
}

/**
 * Joins the match's shot line. `send(n, shot)` puts my shot number n on it; a shot sent while the
 * line is down waits and goes when it's back (the hub refuses it if that number is taken).
 */
export function joinShots(gid: string, to: string, cb: ShotLine) {
  let pending: { n: number; shot: Shot } | null = null;
  let sent = false;
  const sync = () => hubSend({ t: 'g:sync', gid });
  const flush = () => {
    if (pending && hubSend({ t: 'g:shot', gid, to, n: pending.n, s: pending.shot })) sent = true;
  };
  // My waiting shot goes first, then the list, so the list already has it.
  const reopen = () => {
    flush();
    sync();
  };
  const offOk = onHub('g:ok', (m) => {
    if (m.gid === gid && pending && m.n === pending.n) pending = null;
  });
  const offLog = onHub('g:log', (m) => {
    if (m.gid !== gid || !Array.isArray(m.shots)) return;
    const shots: Shot[] = [];
    for (const v of m.shots) {
      const s = cleanShot(v);
      if (!s) break;
      shots.push(s);
    }
    // Refused (that number was taken) or already in: either way it's not waiting any more.
    if (pending && (sent || pending.n < shots.length)) pending = null;
    cb.onLog(shots);
  });
  const offShot = onHub('g:shot', (m) => {
    if (m.gid !== gid || typeof m.n !== 'number') return;
    const s = cleanShot(m.s);
    if (s) cb.onShot(m.n, s);
  });
  const offStatus = onHubStatus((s) => {
    cb.onLine(s === 'open');
    if (s === 'open') reopen();
  });
  void hubReady(8000).then((ok) => {
    cb.onLine(ok);
    if (ok) reopen();
  });
  return {
    send(n: number, shot: Shot) {
      pending = { n, shot };
      sent = false;
      flush();
    },
    /** A shot of mine that the hub hasn't confirmed yet. */
    waiting: () => pending !== null,
    sync,
    stop() {
      offOk();
      offLog();
      offShot();
      offStatus();
    },
  };
}

/** «إعادة التحدي» from the end screen: the finished match points at the new one (one write), so
 * the other phone, already watching it, sees the ask right there. */
/** Claims the rematch on the finished match. Fails if he asked first (rules: first ask wins). */
export async function markRematch(oldId: string, newId: string, uid: string) {
  await updateDoc(doc(db, 'se2dGames', oldId), { rematch: newId, rematchBy: uid, updatedAt: serverTimestamp() });
}
