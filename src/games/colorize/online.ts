/**
 * Colorize between two members: a race, each on his own board at the same time.
 *
 * Firestore keeps only the match (colorizeGames/{id}: invite → playing → done, when it started,
 * the rows each had left at the bell, the winner): about five writes a match. While it runs, the
 * live bits (my rows left, how many attacks I've sent) go to the other phone through the hub's
 * g:rel — each message carries the whole state, so a lost one is made up by the next.
 */
import { Timestamp, collection, doc, getDoc, limit, onSnapshot, query, runTransaction, serverTimestamp, setDoc, updateDoc, where } from 'firebase/firestore';
import { db } from '../../firebaseConfig';
import { createSafeId } from '../../utils/media';
import { sendPush } from '../../utils/push';
import { hubReady, hubSend, onHub, onHubStatus } from '../../realtime/hub';
import { clearInvite, gameLink, sendInvite } from '../invites';

export interface ColorizeGame {
  id: string;
  /** A rematch asked for after this match ended: the new match's id (see challengeKit). */
  rematch: string;
  players: [string, string];
  names: [string, string];
  status: 'invite' | 'playing' | 'done' | 'declined';
  seed: number;
  /** Rows each had left when the 3 minutes ran out (-1 = not yet). */
  final: [number, number];
  winner: '' | 'p0' | 'p1' | 'draw';
  reason: '' | 'cleared' | 'time' | 'left';
  /** When it started (set when the challenge was accepted): both clocks count from here. */
  startedAt: Timestamp | null;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

function toGame(id: string, d: Record<string, unknown>): ColorizeGame {
  const f = Array.isArray(d.final) ? (d.final as number[]) : [-1, -1];
  return {
    id,
    rematch: typeof d.rematch === 'string' ? d.rematch : '',
    players: (d.players as [string, string]) || ['', ''],
    names: (d.names as [string, string]) || ['', ''],
    status: (d.status as ColorizeGame['status']) || 'invite',
    seed: Number(d.seed) || 1,
    final: [Number(f[0] ?? -1), Number(f[1] ?? -1)],
    winner: (d.winner as ColorizeGame['winner']) || '',
    reason: (d.reason as ColorizeGame['reason']) || '',
    startedAt: (d.startedAt as Timestamp) || null,
    createdAt: (d.createdAt as Timestamp) || null,
    updatedAt: (d.updatedAt as Timestamp) || null,
  };
}

export const indexOf = (g: ColorizeGame, uid: string): 0 | 1 | -1 => (g.players[0] === uid ? 0 : g.players[1] === uid ? 1 : -1);
const TITLE = 'Colorize 🔵';
const ref = (id: string) => doc(db, 'colorizeGames', id);

/** A new match id (a rematch claims it on the old match before the match is made). */
export const newMatchId = () => createSafeId('cz');

export async function challenge(
  me: { uid: string; name: string },
  them: { uid: string; name: string },
  id: string = newMatchId()
): Promise<string> {
  await setDoc(ref(id), {
    players: [me.uid, them.uid],
    names: [me.name.slice(0, 60), them.name.slice(0, 60)],
    status: 'invite',
    seed: Math.floor(Math.random() * 2e9) + 1,
    final: [-1, -1],
    winner: '',
    reason: '',
    startedAt: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  void sendInvite('colorize', id, me, them.uid);
  sendPush({ type: 'game', title: `تحدي ${TITLE}`, body: `${me.name} يتحداك، تقبل؟`, url: gameLink('colorize', id), targets: [them.uid], tag: `colorize-${id}` });
  return id;
}

export async function getGame(id: string): Promise<ColorizeGame | null> {
  const s = await getDoc(ref(id));
  return s.exists() ? toGame(s.id, s.data()) : null;
}

export async function answer(g: ColorizeGame, accept: boolean) {
  void clearInvite(g.players[1]);
  await updateDoc(ref(g.id), accept ? { status: 'playing', startedAt: serverTimestamp(), updatedAt: serverTimestamp() } : { status: 'declined', updatedAt: serverTimestamp() });
  sendPush({
    type: 'game',
    title: accept ? `قبل التحدي ${TITLE}` : 'رفض التحدي',
    body: accept ? `${g.names[1]} جاهز، يلا` : `${g.names[1]} ما يقدر الحين`,
    url: gameLink('colorize', g.id),
    targets: [g.players[0]],
    tag: `colorize-${g.id}`,
  });
}

const decide = (f: [number, number]): ColorizeGame['winner'] => (f[0] === f[1] ? 'draw' : f[0] < f[1] ? 'p0' : 'p1');

/** I cleared all my rows: I win. */
export async function finishCleared(gameId: string, me: 0 | 1) {
  try {
    await runTransaction(db, async (tx) => {
      const s = await tx.get(ref(gameId));
      if (!s.exists() || s.data().status !== 'playing') return;
      tx.update(ref(gameId), { status: 'done', winner: me === 0 ? 'p0' : 'p1', reason: 'cleared', updatedAt: serverTimestamp() });
    });
  } catch {
    /* he wrote first */
  }
}

/**
 * The bell: I put my rows left. The second one to put his decides the match (fewer rows wins).
 * `theirs` (his last count from the hub) is used only when he never put his (phone gone).
 */
export async function reportFinal(gameId: string, me: 0 | 1, left: number, theirs?: number) {
  try {
    await runTransaction(db, async (tx) => {
      const s = await tx.get(ref(gameId));
      if (!s.exists()) return;
      const g = toGame(s.id, s.data());
      if (g.status !== 'playing') return;
      const f: [number, number] = [g.final[0], g.final[1]];
      if (f[me] < 0) f[me] = Math.max(0, Math.min(99, Math.round(left)));
      const other = me === 0 ? 1 : 0;
      if (f[other] < 0 && theirs !== undefined) f[other] = Math.max(0, Math.min(99, Math.round(theirs)));
      if (f[0] >= 0 && f[1] >= 0) tx.update(ref(gameId), { final: f, status: 'done', winner: decide(f), reason: 'time', updatedAt: serverTimestamp() });
      else tx.update(ref(gameId), { final: f, updatedAt: serverTimestamp() });
    });
  } catch {
    /* tried again by the grace timer */
  }
}

/** I leave: he wins (or I take back an invite). */
export async function leave(g: ColorizeGame, uid: string) {
  const me = indexOf(g, uid);
  if (me < 0) return;
  let ended: 'invite' | 'playing' | null = null;
  try {
    await runTransaction(db, async (tx) => {
      const s = await tx.get(ref(g.id));
      if (!s.exists()) return;
      const fresh = toGame(s.id, s.data());
      if (fresh.status === 'invite') {
        tx.update(ref(g.id), { status: 'declined', updatedAt: serverTimestamp() });
        ended = 'invite';
      } else if (fresh.status === 'playing') {
        tx.update(ref(g.id), { status: 'done', winner: me === 0 ? 'p1' : 'p0', reason: 'left', updatedAt: serverTimestamp() });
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
      url: gameLink('colorize', g.id),
      targets: [them],
      tag: `colorize-${g.id}`,
    });
  }
}

export function watchGame(id: string, cb: (g: ColorizeGame | null) => void) {
  return onSnapshot(
    ref(id),
    (s) => cb(s.exists() ? toGame(s.id, s.data()) : null),
    () => cb(null)
  );
}

export function watchMyGames(uid: string, cb: (list: ColorizeGame[]) => void) {
  return onSnapshot(
    query(collection(db, 'colorizeGames'), where('players', 'array-contains', uid), limit(20)),
    (s) => cb(s.docs.map((d) => toGame(d.id, d.data())).sort((a, b) => (b.updatedAt?.toMillis() ?? 0) - (a.updatedAt?.toMillis() ?? 0))),
    () => cb([])
  );
}

/** «إعادة التحدي» from the end screen (see challengeKit's RematchBar). */
/** Claims the rematch on the finished match. Fails if he asked first (rules: first ask wins). */
export async function markRematch(oldId: string, newId: string, uid: string) {
  await updateDoc(ref(oldId), { rematch: newId, rematchBy: uid, updatedAt: serverTimestamp() });
}

/* ---------------- the live line (hub) ---------------- */

export interface LiveState {
  /** My rows left. */
  left: number;
  /** Attacks I've sent so far (a count, so a lost message loses nothing). */
  atk: number;
}

export function joinLive(gid: string, to: string, onState: (s: LiveState) => void, onLine: (open: boolean) => void) {
  let last: LiveState | null = null;
  const push = () => last && hubSend({ t: 'g:rel', gid, to, d: last });
  const offRel = onHub('g:rel', (m) => {
    if (m.gid !== gid || !m.d || typeof m.d !== 'object') return;
    const d = m.d as Record<string, unknown>;
    const left = Number(d.left);
    const atk = Number(d.atk);
    if (Number.isFinite(left) && Number.isFinite(atk)) onState({ left: Math.max(0, Math.round(left)), atk: Math.max(0, Math.round(atk)) });
  });
  const offStatus = onHubStatus((s) => {
    onLine(s === 'open');
    if (s === 'open') push();
  });
  void hubReady(8000).then((ok) => onLine(ok));
  // Every few seconds the whole state again (the other one may have just come back).
  const beat = window.setInterval(push, 3000);
  return {
    send(s: LiveState) {
      last = s;
      push();
    },
    stop() {
      offRel();
      offStatus();
      window.clearInterval(beat);
    },
  };
}
