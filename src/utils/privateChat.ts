import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '../firebaseConfig';
import { ChatMessageType, VALIDATION_LIMITS } from '../types/diwaniya';
import { createSafeId } from './media';

export const privateThreadId = (a: string, b: string) => [a, b].sort().join('_');

/**
 * Writes one message into the private chat between `fromUid` and `peerUid`
 * (creating/updating the thread row too). Used for call logs and story replies.
 */
export async function sendPrivateMessage(params: {
  fromUid: string;
  fromName: string;
  peerUid: string;
  type: ChatMessageType;
  text: string;
  preview: string;
  replyToId?: string;
  replyToName?: string;
  replyToPreview?: string;
}): Promise<void> {
  const threadId = privateThreadId(params.fromUid, params.peerUid);
  await setDoc(doc(db, 'privateThreads', threadId), {
    participants: [params.fromUid, params.peerUid].sort(),
    lastMessageText: params.preview.slice(0, 150),
    lastSenderUid: params.fromUid,
    lastMessageAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  await setDoc(doc(db, `privateThreads/${threadId}/messages`, createSafeId('pm')), {
    senderUid: params.fromUid,
    senderName: params.fromName.slice(0, VALIDATION_LIMITS.NAME_MAX),
    type: params.type,
    text: params.text.slice(0, VALIDATION_LIMITS.MESSAGE_MAX),
    mediaId: '',
    voiceDurationSec: 0,
    waveform: [],
    replyToId: (params.replyToId || '').slice(0, 128),
    replyToName: (params.replyToName || '').slice(0, 60),
    replyToPreview: (params.replyToPreview || '').slice(0, 120),
    readBy: [params.fromUid],
    createdAt: serverTimestamp(),
  });
}
