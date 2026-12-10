/**
 * Arcane Decks between two members: arcaneGames/{id}. Both phones get the same layout (seed) and
 * play at the same time; each writes only its own side: pairs left and attacks sent.
 */
import { Timestamp, collection, doc, getDoc, limit, onSnapshot, query, runTransaction, serverTimestamp, setDoc, updateDoc, where } from 'firebase/firestore';
import { db } from '../../firebaseConfig';
import { createSafeId } from '../../utils/media';
import { sendPush } from '../../utils/push';
import { clearInvite, freshInviteFrom, gameLink, sendInvite } from '../invites';

export const ARCANE_PAIRS = 15;

export interface ArcaneGame {
  id: string;
  /** A rematch asked for after this match ended: the new match's id (see challengeKit). */
  rematch: string;
  players: [string, string];
  names: [string, string];
  status: 'invite' | 'playing' | 'done' | 'declined';
  seed: number;
  left: [number, number];
  sent: [number, number];
  winner: '' | 'p0' | 'p1';
  reason: '' | 'cleared' | 'left';
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

const pair = (v: unknown, d: number): [number, number] =>
  Array.isArray(v) && v.length === 2 ? [Number(v[0]) || 0, Number(v[1]) || 0] : [d, d];

function toGame(id: string, d: Record<string, unknown>): ArcaneGame {
  return {
    id,
    rematch: typeof d.rematch === 'string' ? d.rematch : '',
    players: (d.players as [string, string]) || ['', ''],
    names: (d.names as [string, string]) || ['', ''],
    status: (d.status as ArcaneGame['status']) || 'invite',
    seed: Number(d.seed) || 1,
    left: pair(d.left, ARCANE_PAIRS),
    sent: pair(d.sent, 0),
    winner: (d.winner as ArcaneGame['winner']) || '',
    reason: (d.reason as ArcaneGame['reason']) || '',
    createdAt: (d.createdAt as Timestamp) || null,
    updatedAt: (d.updatedAt as Timestamp) || null,
  };
}

export const indexOf = (g: ArcaneGame, uid: string): 0 | 1 | -1 => (g.players[0] === uid ? 0 : g.players[1] === uid ? 1 : -1);

/** A new match id (a rematch claims it on the old match before the match is made). */
export const newMatchId = () => createSafeId('ad');

export async function challenge(
  me: { uid: string; name: string },
  them: { uid: string; name: string },
  id: string = newMatchId()
): Promise<string> {
  await setDoc(doc(db, 'arcaneGames', id), {
    players: [me.uid, them.uid],
    names: [me.name.slice(0, 60), them.name.slice(0, 60)],
    status: 'invite',
    seed: Math.floor(Math.random() * 2e9) + 1,
    left: [ARCANE_PAIRS, ARCANE_PAIRS],
    sent: [0, 0],
    winner: '',
    reason: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  void sendInvite('arcane', id, me, them.uid);
  sendPush({ type: 'game', title: 'تحدي Arcane Decks 🃏', body: `${me.name} يتحداك، تقبل؟`, url: gameLink('arcane', id), targets: [them.uid], tag: `arcane-${id}` });
  return id;
}

export async function getGame(id: string): Promise<ArcaneGame | null> {
  const s = await getDoc(doc(db, 'arcaneGames', id));
  return s.exists() ? toGame(s.id, s.data()) : null;
}

/** «إعادة التحدي»: a new match with the same one. If he just challenged me, that one starts instead. */
export async function rematch(me: { uid: string; name: string }, them: { uid: string; name: string }): Promise<string> {
  const theirs = await freshInviteFrom(me.uid, them.uid, 'arcane');
  if (theirs) {
    const fresh = await getGame(theirs).catch(() => null);
    if (fresh && fresh.status === 'invite' && fresh.players[1] === me.uid) {
      await answer(fresh, true);
      return fresh.id;
    }
  }
  return challenge(me, them);
}

export async function answer(g: ArcaneGame, accept: boolean) {
  void clearInvite(g.players[1]);
  await updateDoc(doc(db, 'arcaneGames', g.id), { status: accept ? 'playing' : 'declined', updatedAt: serverTimestamp() });
  sendPush({
    type: 'game',
    title: accept ? 'قبل التحدي 🃏' : 'رفض التحدي',
    body: accept ? `${g.names[1]} جاهز، يلا` : `${g.names[1]} ما يقدر الحين`,
    url: gameLink('arcane', g.id),
    targets: [g.players[0]],
    tag: `arcane-${g.id}`,
  });
}

/** My pairs left went down (and maybe I just finished). */
export async function reportLeft(gameId: string, me: 0 | 1, left: number) {
  try {
    await runTransaction(db, async (tx) => {
      const ref = doc(db, 'arcaneGames', gameId);
      const s = await tx.get(ref);
      if (!s.exists()) return;
      const g = toGame(s.id, s.data());
      if (g.status !== 'playing' || left >= g.left[me]) return;
      const nl: [number, number] = [...g.left] as [number, number];
      nl[me] = Math.max(0, left);
      const done = nl[me] === 0;
      tx.update(ref, {
        left: nl,
        ...(done ? { status: 'done', winner: me === 0 ? 'p0' : 'p1', reason: 'cleared' } : {}),
        updatedAt: serverTimestamp(),
      });
    });
  } catch {
    /* offline: the next pair sends it again */
  }
}

/** My Shuffle Attack went off. */
export async function sendAttack(gameId: string, me: 0 | 1) {
  try {
    await runTransaction(db, async (tx) => {
      const ref = doc(db, 'arcaneGames', gameId);
      const s = await tx.get(ref);
      if (!s.exists()) return;
      const g = toGame(s.id, s.data());
      if (g.status !== 'playing') return;
      const ns: [number, number] = [...g.sent] as [number, number];
      ns[me] += 1;
      tx.update(ref, { sent: ns, updatedAt: serverTimestamp() });
    });
  } catch {
    /* ignore */
  }
}

/** I leave: the other one wins (or I take back an invite). */
export async function leave(g: ArcaneGame, uid: string) {
  const me = indexOf(g, uid);
  if (me < 0) return;
  let ended: 'invite' | 'playing' | null = null;
  try {
    await runTransaction(db, async (tx) => {
      const ref = doc(db, 'arcaneGames', g.id);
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
      title: 'فزت بـ Arcane Decks 🏆',
      body: `${g.names[me as 0 | 1] || 'خصمك'} انسحب من المباراة`,
      url: gameLink('arcane', g.id),
      targets: [them],
      tag: `arcane-${g.id}`,
    });
  }
}

export function watchGame(id: string, cb: (g: ArcaneGame | null) => void) {
  return onSnapshot(
    doc(db, 'arcaneGames', id),
    (s) => cb(s.exists() ? toGame(s.id, s.data()) : null),
    () => cb(null)
  );
}

export function watchMyGames(uid: string, cb: (list: ArcaneGame[]) => void) {
  return onSnapshot(
    query(collection(db, 'arcaneGames'), where('players', 'array-contains', uid), limit(20)),
    (s) => cb(s.docs.map((d) => toGame(d.id, d.data())).sort((a, b) => (b.updatedAt?.toMillis() ?? 0) - (a.updatedAt?.toMillis() ?? 0))),
    () => cb([])
  );
}

/** «إعادة التحدي» from the end screen: the finished match points at the new one (one write), so
 * the other phone, already watching it, sees the ask right there. */
/** Claims the rematch on the finished match. Fails if he asked first (rules: first ask wins). */
export async function markRematch(oldId: string, newId: string, uid: string) {
  await updateDoc(doc(db, 'arcaneGames', oldId), { rematch: newId, rematchBy: uid, updatedAt: serverTimestamp() });
}
