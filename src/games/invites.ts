import { deleteDoc, doc, getDoc, onSnapshot, serverTimestamp, setDoc, type Timestamp } from 'firebase/firestore';
import { db } from '../firebaseConfig';

/**
 * gameInvites/{uid}: the last challenge sent to this member, one small doc.
 * It lets the app show «قبول / رفض» over any screen, for one read per challenge.
 */
export type InviteGame = 'plot4' | 'arcane' | 'se2d' | 'colorize';

export interface GameInvite {
  game: InviteGame;
  gameId: string;
  from: string;
  fromName: string;
  /** ms; 0 while the server time is still pending. */
  at: number;
}

/** A challenge nobody answered in this long goes away (and the challenger's wait ends). */
export const INVITE_SECONDS = 60;

export const GAME_TITLES: Record<InviteGame, string> = { plot4: 'Plot4 ⚔️', arcane: 'Arcane Decks 🃏', se2d: 'SE2D 🪙', colorize: 'Colorize 🔵' };

export const gameLink = (game: InviteGame, id: string) => `/?tab=games&${game}=${id}`;

export function sendInvite(game: InviteGame, gameId: string, me: { uid: string; name: string }, to: string) {
  return setDoc(doc(db, 'gameInvites', to), {
    game,
    gameId,
    from: me.uid,
    fromName: me.name.slice(0, 60),
    at: serverTimestamp(),
  }).catch((e) => console.warn('[games] invite write failed', e));
}

function toInvite(d: Record<string, unknown> | undefined): GameInvite | null {
  if (!d || (d.game !== 'plot4' && d.game !== 'arcane' && d.game !== 'se2d' && d.game !== 'colorize') || typeof d.gameId !== 'string') return null;
  const at = d.at as Timestamp | null;
  return {
    game: d.game,
    gameId: d.gameId,
    from: String(d.from || ''),
    fromName: String(d.fromName || ''),
    at: at?.toMillis?.() ?? Date.now(),
  };
}

export function watchInvite(uid: string, cb: (inv: GameInvite | null) => void) {
  return onSnapshot(
    doc(db, 'gameInvites', uid),
    (s) => cb(s.exists() ? toInvite(s.data()) : null),
    () => cb(null)
  );
}

/** The challenged clears his own inbox, or the challenger takes his invite back. */
export function clearInvite(uid: string) {
  return deleteDoc(doc(db, 'gameInvites', uid)).catch(() => {});
}

export const inviteFresh = (inv: GameInvite, now = Date.now()) => now - inv.at < (INVITE_SECONDS + 10) * 1000;

/** Did `from` just challenge me to this game? (Both pressed «إعادة التحدي» at once.) */
export async function freshInviteFrom(me: string, from: string, game: InviteGame): Promise<string | null> {
  try {
    const s = await getDoc(doc(db, 'gameInvites', me));
    const inv = s.exists() ? toInvite(s.data()) : null;
    return inv && inv.from === from && inv.game === game && inviteFresh(inv) ? inv.gameId : null;
  } catch {
    return null;
  }
}
