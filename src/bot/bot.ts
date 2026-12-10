import { auth } from '../firebaseConfig';
import type { Member } from '../types/diwaniya';

/**
 * «بوت عبدالعزيز» on the app side. He isn't a Firestore member: he's added here to the chat's
 * people list, and his replies are written by the Worker (POST /bot, see workers/.../bot.ts).
 */
export const BOT_UID = 'alemarabot';
export const BOT_NAME = 'بوت عبدالعزيز';
export const BOT_AVATAR = 'bot:abdulaziz';
export const BOT_PROFILE_SRC = '/bot/profile.webp';
export const BOT_SEATED_SRC = '/bot/seated.webp';
export const botFaceSrc = (face: string) => `/bot/r-${face}.webp`;

export const isBotUid = (uid: string | null | undefined) => uid === BOT_UID;

export const BOT_MEMBER = {
  uid: BOT_UID,
  displayName: BOT_NAME,
  avatarKey: BOT_AVATAR,
  approvalStatus: 'approved',
  presence: 'online',
  statusLocation: '',
} as unknown as Member;

/** Night (Baghdad midnight → 8 am) and nobody else around: he's asleep. */
export function botAsleep(onlineUids: string[] | null, myUid: string, now = Date.now()): boolean {
  const hour = new Date(now + 3 * 3600_000).getUTCHours();
  if (hour >= 8) return false;
  if (!onlineUids) return false;
  return !onlineUids.some((u) => u !== myUid && u !== BOT_UID);
}

const GREETING = /(^|\s)(السلام|سلام عليكم|مساء الخير|صباح الخير|مسا الخير|صباح النور|هلا والله|يا هلا|هلا بالربع)/;
const CALLS_BOT = /(بوت|روبوت)/;
/** Worth asking the Worker about a group message? (It decides again; this saves needless calls.) */
export const groupMessageForBot = (text: string) => GREETING.test(text.trim()) || CALLS_BOT.test(text);

function endpoint(): string {
  const raw = ((import.meta.env.VITE_PUSH_ENDPOINT as string | undefined) || '').trim();
  if (!raw) return '';
  try {
    const u = new URL(raw);
    u.pathname = '/bot';
    u.search = '';
    return u.toString();
  } catch {
    return '';
  }
}

export interface BotTurn {
  role: 'user' | 'bot';
  text: string;
}

/** Tells the bot about a message; his answer arrives as a normal chat message. */
export async function askBot(
  where: 'dm' | 'group',
  text: string,
  history: BotTurn[] = [],
  opts: { replyToBot?: boolean } = {}
): Promise<boolean> {
  const url = endpoint();
  const user = auth.currentUser;
  if (!url || !user || !text.trim()) return false;
  try {
    const token = await user.getIdToken();
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ where, text: text.slice(0, 1500), history: history.slice(-10), replyToBot: opts.replyToBot === true }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
