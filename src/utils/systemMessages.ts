import type { DocumentData } from 'firebase/firestore';
import type { ChatMessage } from '../types/diwaniya';

/**
 * System lines in the group (only the Worker writes them, e.g. the adhan:
 * { type: 'system', kind: 'adhan', prayer: 'asr', date: '2026-12-06', text, createdAt }).
 * They have no sender, no reactions and no replies, and never count as unread.
 */
export const isSystemMessage = (m: Pick<ChatMessage, 'type'> | null | undefined) => m?.type === 'system';

/** A groupMessages doc as a ChatMessage, filling the fields a system line doesn't carry. */
export function toGroupMessage(id: string, data: DocumentData): ChatMessage {
  if (data?.type === 'system') {
    return {
      id,
      senderUid: '',
      senderName: '',
      type: 'system',
      kind: typeof data.kind === 'string' ? data.kind : '',
      prayer: typeof data.prayer === 'string' ? data.prayer : '',
      date: typeof data.date === 'string' ? data.date : '',
      text: typeof data.text === 'string' ? data.text : '',
      mediaId: '',
      voiceDurationSec: 0,
      waveform: [],
      replyToId: '',
      replyToName: '',
      replyToPreview: '',
      readBy: [],
      createdAt: data.createdAt ?? null,
    };
  }
  return { id, ...(data as Omit<ChatMessage, 'id'>) };
}

const baghdadDay = (ms: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Baghdad' }).format(new Date(ms));

/**
 * The message the chat list shows as "last": the newest one, except that a system line
 * gives way to a real message from the same day.
 * @param newestFirst messages, newest first
 */
export function lastListMessage(newestFirst: ChatMessage[]): ChatMessage | undefined {
  const top = newestFirst[0];
  if (!top || !isSystemMessage(top)) return top;
  const topMs = top.createdAt?.toMillis?.() ?? Date.now();
  const real = newestFirst.find((m) => !isSystemMessage(m));
  if (real && real.createdAt && baghdadDay(real.createdAt.toMillis()) === baghdadDay(topMs)) return real;
  return top;
}
