/**
 * Firestore rules suite, run on the emulator before every deploy
 * (.github/workflows/deploy-firestore-rules.yml):
 *   1. The "Dirty Dozen" attack cases listed in /firestore.rules.test.ts — each one
 *      is executed for real (the attack must be denied) next to a positive control
 *      (the honest version must be allowed, so a denial is never just bad test data).
 *      A case listed there without a test here fails the run.
 *   2. Feature tests: calls, المجلس, stories, push settings, call log.
 *
 * Local run (needs Java):  cd tests/rules && npm install && npm test
 */
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  doc, setDoc, getDoc, updateDoc, deleteDoc, collection, query, where, getDocs, limit,
  serverTimestamp, Timestamp, addDoc, deleteField, arrayUnion, orderBy, setLogLevel, writeBatch,
} from 'firebase/firestore';
import type { Firestore } from 'firebase/firestore';
import { DIRTY_DOZEN_CASES } from '../../firestore.rules.test';

// Expected denials would otherwise flood the log.
setLogLevel('silent');

const rulesPath = process.env.RULES_FILE || fileURLToPath(new URL('../../firestore.rules', import.meta.url));
const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8085').split(':');

const env = await initializeTestEnvironment({
  projectId: 'demo-alemara',
  firestore: { rules: readFileSync(rulesPath, 'utf8'), host, port: Number(port) },
});
const tok = { email_verified: true, email: 'x@y.z' };
const A = env.authenticatedContext('alice', tok).firestore();
const B = env.authenticatedContext('bob', tok).firestore();
const P = env.authenticatedContext('pend', tok).firestore();
const G = env.authenticatedContext('guest', tok).firestore();
const NEW = env.authenticatedContext('newbie', tok).firestore();
const ADM = env.authenticatedContext('boss', tok).firestore();

await env.withSecurityRulesDisabled(async (c) => {
  const db = c.firestore();
  const m = (uid: string, st: string) => ({ uid, displayName: uid, seatRole: 'member', seatSide: 'left', seatOrder: 2, avatarKey: 'svg:1', approvalStatus: st, presence: 'online', statusLocation: 'بالبيت', lastSeen: Timestamp.now(), joinedAt: Timestamp.now(), updatedAt: Timestamp.now() });
  await setDoc(doc(db, 'members/alice'), m('alice', 'approved'));
  await setDoc(doc(db, 'members/bob'), m('bob', 'approved'));
  await setDoc(doc(db, 'members/pend'), m('pend', 'pending'));
  await setDoc(doc(db, 'members/carl'), m('carl', 'approved'));
  await setDoc(doc(db, 'members/boss'), m('boss', 'approved'));
  await setDoc(doc(db, 'admins/boss'), { uid: 'boss', createdAt: Timestamp.now() });
  await setDoc(doc(db, 'prayerTimes/2026-12-06'), { date: '2026-12-06', fajr: '05:31', sunrise: '07:01', dhuhr: '12:02', asr: '14:36', maghrib: '16:58', isha: '18:20', source: 'athkarapp', fetchedAt: Timestamp.now() });
  await setDoc(doc(db, 'groupMessages/adhan_2026-12-06_dhuhr'), { type: 'system', kind: 'adhan', prayer: 'dhuhr', date: '2026-12-06', text: '🕌 حان وقت صلاة الظهر · الموصل', createdAt: Timestamp.now() });
  await setDoc(doc(db, 'diwaniyaSettings/main'), { roomTitle: 'الإمارة', portraitLeftMediaKey: 'a', portraitLeftTitle: 'a', portraitRightMediaKey: 'b', portraitRightTitle: 'b', updatedAt: Timestamp.now() });
  await setDoc(doc(db, 'users/bob'), { uid: 'bob', locationMode: 'approx', updatedAt: Timestamp.now() });
  await setDoc(doc(db, 'guestSessions/guest'), { uid: 'guest', inviteId: 'inv1', guestName: 'ضيف', seatNumber: 1, presence: 'online', lastSeen: Timestamp.now(), updatedAt: Timestamp.now() });
  await setDoc(doc(db, 'memberPrivate/bob'), { uid: 'bob', email: 'bob@x.z', phone: '', updatedAt: Timestamp.now() });
  const col = (by: string, status: string) => ({ title: 'جمعية', beneficiary: 'أبو فهد', targetAmountIqd: 100000, deadlineIso: '2027-01-01', note: '', status, createdByUid: by, createdByName: by, createdAt: Timestamp.now(), updatedAt: Timestamp.now() });
  await setDoc(doc(db, 'collections/col1'), col('alice', 'open'));
  await setDoc(doc(db, 'collections/col2'), col('alice', 'open'));
  await setDoc(doc(db, 'collections/closedCol'), col('alice', 'closed'));
  const contrib = { uid: 'alice', memberName: 'alice', avatarKey: 'svg:1', amountIqd: 5000, paid: false, updatedAt: Timestamp.now() };
  await setDoc(doc(db, 'collections/col1/contributions/alice'), contrib);
  await setDoc(doc(db, 'collections/closedCol/contributions/alice'), contrib);
  // Radio: two clips of alice's and one of bob's, a chat voice note of alice's.
  const rm = (owner: string, kind = 'radio_audio') => ({ ownerUid: owner, kind, mimeType: 'audio/mp4', dataUrl: 'chunked', chunkCount: 3, createdAt: Timestamp.now() });
  for (const id of ['rm1', 'rm2', 'rm4', 'rm5', 'rm6']) await setDoc(doc(db, `media/${id}`), rm('alice'));
  await setDoc(doc(db, 'media/rm3'), rm('bob'));
  await setDoc(doc(db, 'media/vn1'), rm('alice', 'chat_voice'));
});

let n = 0;
let bad = 0;
const t = async (name: string, p: Promise<unknown>) => {
  n++;
  try {
    await p;
    console.log('ok  ', name);
  } catch (e) {
    bad++;
    console.log('FAIL', name, String((e as Error)?.message || e).slice(0, 200));
  }
};

/* ---------------- 1. Dirty Dozen ---------------- */

const member = (uid: string, approvalStatus: string) => ({
  uid, displayName: uid, seatRole: 'member', seatSide: 'left', seatOrder: 5, avatarKey: 'svg:2',
  approvalStatus, presence: 'online', statusLocation: 'بالبيت',
  lastSeen: serverTimestamp(), joinedAt: serverTimestamp(), updatedAt: serverTimestamp(),
});
const groupMsg = (senderUid: string, text = 'هلا') => ({
  senderUid, senderName: senderUid, senderAvatarKey: 'svg:1', isGuest: false, type: 'text', text,
  mediaId: '', voiceDurationSec: 0, waveform: [], replyToId: '', replyToName: '', replyToPreview: '',
  readBy: [senderUid], createdAt: serverTimestamp(),
});
const event = (createdAt: unknown) => ({
  title: 'عزيمة', dateTimeIso: '2027-01-01T20:00', place: 'الديوانية', note: '',
  createdByUid: 'alice', createdByName: 'alice', createdAt, updatedAt: serverTimestamp(),
});
const thread = (a: string, b: string, by: string) => ({
  participants: [a, b], lastMessageText: 'هلا', lastSenderUid: by,
  lastMessageAt: serverTimestamp(), updatedAt: serverTimestamp(),
});


/* Radio helpers: a fresh radio/now (playing, or ended a while ago) and q_alice queued. */
const radioItem = (by: string, mediaId: string, extra: Record<string, unknown> = {}) => ({
  mediaId, title: 'قصيدة', addedBy: by, createdAt: serverTimestamp(), durationSec: 120, ...extra,
});
async function seedRadio(o: { playing: boolean; queue?: Array<[string, string, number]> }) {
  await env.withSecurityRulesDisabled(async (c) => {
    const db = c.firestore();
    const old = await getDocs(collection(db, 'radioQueue'));
    for (const d of old.docs) await deleteDoc(d.ref);
    const now = Date.now();
    await setDoc(doc(db, 'radio/now'), {
      mediaId: 'rm1', title: 'الأول', addedBy: 'alice', queueId: 'q_prev', durationSec: 300,
      startedAt: Timestamp.fromMillis(o.playing ? now - 10_000 : now - 1_000_000),
    });
    const queue = o.queue ?? [['q_alice', 'rm2', 1]];
    for (const [id, mediaId, ageSec] of queue) {
      await setDoc(doc(db, `radioQueue/${id}`), {
        mediaId, title: 'قصيدة', addedBy: mediaId === 'rm3' ? 'bob' : 'alice', durationSec: 120,
        createdAt: Timestamp.fromMillis(now - 1_200_000 + ageSec * 1000),
      });
    }
  });
}
/** What any phone does when the clip ends: queue head → radio/now, in one write. */
function promote(db: Firestore, qid: string, startedAt: unknown = serverTimestamp(), alsoDelete: string[] = [], mediaId = 'rm2', addedBy = 'alice') {
  const b = writeBatch(db);
  b.set(doc(db, 'radio/now'), { mediaId, title: 'قصيدة', addedBy, startedAt, durationSec: 120, queueId: qid });
  b.delete(doc(db, `radioQueue/${qid}`));
  for (const id of alsoDelete) b.delete(doc(db, `radioQueue/${id}`));
  return b.commit();
}

/* Sticker helpers */
const pack = (owner: string, type: string, visibility: string, extra: Record<string, unknown> = {}) => ({
  name: 'حزمتي', iconRef: 'emoji:🔥', type, ownerUid: owner, visibility, order: 1,
  createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...extra,
});
const sticker = (packId: string, by: string, owner: string, shared: boolean, extra: Record<string, unknown> = {}) => ({
  packId, mediaRef: 'stm1', animated: false, createdBy: by, ownerUid: owner, shared, order: 1,
  createdAt: serverTimestamp(), ...extra,
});
async function seedStickers() {
  await env.withSecurityRulesDisabled(async (c) => {
    const db = c.firestore();
    const now = Timestamp.now();
    const p = (owner: string, type: string, visibility: string) => ({ name: 'حزمة', iconRef: '', type, ownerUid: owner, visibility, order: 1, createdAt: now, updatedAt: now });
    await setDoc(doc(db, 'stickerPacks/off1'), p('boss', 'official', 'shared'));
    await setDoc(doc(db, 'stickerPacks/alice_private'), p('alice', 'personal', 'private'));
    await setDoc(doc(db, 'stickerPacks/alice_shared'), p('alice', 'community', 'shared'));
    const s = (packId: string, owner: string, shared: boolean) => ({ packId, mediaRef: 'stm1', animated: false, createdBy: owner, ownerUid: owner, shared, order: 1, createdAt: now });
    await setDoc(doc(db, 'stickers/st_alice'), s('alice_shared', 'alice', true));
    await setDoc(doc(db, 'stickers/st_private'), s('alice_private', 'alice', false));
    await setDoc(doc(db, 'stickers/st_off'), s('off1', 'boss', true));
  });
}

const DIRTY: Record<number, () => Promise<void>> = {
  1: async () => {
    await t('#1 control: newcomer asks to join (pending)', assertSucceeds(setDoc(doc(NEW, 'members/newbie'), member('newbie', 'pending'))));
    const SELF = env.authenticatedContext('selfie', tok).firestore();
    await t('#1 attack: newcomer approves himself', assertFails(setDoc(doc(SELF, 'members/selfie'), member('selfie', 'approved'))));
  },
  2: async () => {
    await t('#2 control: member updates own status', assertSucceeds(updateDoc(doc(A, 'members/alice'), { statusLocation: 'بالدوام', updatedAt: serverTimestamp() })));
    await t('#2 attack: ghost field on own member doc', assertFails(updateDoc(doc(A, 'members/alice'), { isAdmin: true, updatedAt: serverTimestamp() })));
  },
  3: async () => {
    const boot = (verified: boolean) =>
      env.authenticatedContext('boot', { email: 'Stararabss@gmail.com', email_verified: verified }).firestore();
    await t('#3 attack: unverified bootstrap email makes itself admin', assertFails(setDoc(doc(boot(false), 'admins/boot'), { uid: 'boot', createdAt: serverTimestamp() })));
    await t('#3 control: verified bootstrap email', assertSucceeds(setDoc(doc(boot(true), 'admins/boot'), { uid: 'boot', createdAt: serverTimestamp() })));
  },
  4: async () => {
    await t('#4 control: owner reads own private doc', assertSucceeds(getDoc(doc(B, 'memberPrivate/bob'))));
    await t("#4 attack: member reads another's private doc", assertFails(getDoc(doc(A, 'memberPrivate/bob'))));
  },
  5: async () => {
    await t('#5 control: member lists events', assertSucceeds(getDocs(query(collection(A, 'events'), limit(10)))));
    await t('#5 attack: guest lists events', assertFails(getDocs(query(collection(G, 'events'), limit(10)))));
  },
  6: async () => {
    await t('#6 control: member reads a جمعية', assertSucceeds(getDoc(doc(A, 'collections/col1'))));
    await t('#6 attack: guest reads a جمعية', assertFails(getDoc(doc(G, 'collections/col1'))));
  },
  7: async () => {
    await t('#7 control: member opens a private thread', assertSucceeds(setDoc(doc(A, 'privateThreads/alice_bob'), thread('alice', 'bob', 'alice'))));
    await t('#7 attack: guest opens a private thread', assertFails(setDoc(doc(G, 'privateThreads/alice_guest'), thread('alice', 'guest', 'guest'))));
  },
  8: async () => {
    await t('#8 control: member sends a group message', assertSucceeds(setDoc(doc(A, 'groupMessages/msg_ok'), groupMsg('alice'))));
    await t('video frame: small JPEG allowed', assertSucceeds(setDoc(doc(A, 'groupMessages/msg_thumb'), { ...groupMsg('alice'), type: 'video', videoThumb: 'data:image/jpeg;base64,' + 'A'.repeat(1000) })));
    await t('video frame: not a JPEG denied', assertFails(setDoc(doc(A, 'groupMessages/msg_thumb2'), { ...groupMsg('alice'), type: 'video', videoThumb: 'data:image/png;base64,AAAA' })));
    await t('video frame: too big denied', assertFails(setDoc(doc(A, 'groupMessages/msg_thumb3'), { ...groupMsg('alice'), type: 'video', videoThumb: 'data:image/jpeg;base64,' + 'A'.repeat(30000) })));
    await t('bot face: short name allowed', assertSucceeds(setDoc(doc(A, 'groupMessages/msg_face'), { ...groupMsg('alice'), botFace: 'wave' })));
    await t('bot face: too long denied', assertFails(setDoc(doc(A, 'groupMessages/msg_face2'), { ...groupMsg('alice'), botFace: 'x'.repeat(40) })));
    await t('#8 attack: message sent in someone else\'s name', assertFails(setDoc(doc(A, 'groupMessages/msg1'), groupMsg('bob'))));

    // «تصويت» in the group
    const poll = (extra: Record<string, unknown> = {}) => ({ q: 'وين نطلع الجمعة؟', options: ['البر', 'المزرعة'], multi: false, endsAt: 0, closed: false, ...extra });
    const pollMsg = (sender: string, extra: Record<string, unknown> = {}) => ({ ...groupMsg(sender, ''), type: 'poll', poll: poll(extra) });
    await t('poll: member creates a poll', assertSucceeds(setDoc(doc(A, 'groupMessages/poll_ok'), pollMsg('alice'))));
    await t('poll attack: one choice only', assertFails(setDoc(doc(A, 'groupMessages/poll_bad1'), pollMsg('alice', { options: ['البر'] }))));
    await t('poll attack: 7 choices', assertFails(setDoc(doc(A, 'groupMessages/poll_bad2'), pollMsg('alice', { options: ['1', '2', '3', '4', '5', '6', '7'] }))));
    await t('poll attack: extra field in the poll', assertFails(setDoc(doc(A, 'groupMessages/poll_bad3'), pollMsg('alice', { winner: 'البر' }))));
    await t('poll attack: a text message carrying a poll', assertFails(setDoc(doc(A, 'groupMessages/poll_bad4'), { ...groupMsg('alice'), poll: poll() })));
    await t('poll attack: a poll message without its poll', assertFails(setDoc(doc(A, 'groupMessages/poll_bad5'), { ...groupMsg('alice', ''), type: 'poll' })));
    await t('poll: bob votes', assertSucceeds(updateDoc(doc(B, 'groupMessages/poll_ok'), { 'votes.bob': [1] })));
    await t('poll: bob changes his vote', assertSucceeds(updateDoc(doc(B, 'groupMessages/poll_ok'), { 'votes.bob': [0] })));
    await t('poll attack: bob votes in alice\'s name', assertFails(updateDoc(doc(B, 'groupMessages/poll_ok'), { 'votes.alice': [0] })));
    await t('poll attack: bob closes alice\'s poll', assertFails(updateDoc(doc(B, 'groupMessages/poll_ok'), { 'poll.closed': true })));
    await t('poll attack: owner rewrites the question', assertFails(updateDoc(doc(A, 'groupMessages/poll_ok'), { 'poll.q': 'سؤال ثاني' })));
    await t('poll attack: vote on a text message', assertFails(updateDoc(doc(B, 'groupMessages/msg_ok'), { 'votes.bob': [0] })));
    await t('poll: owner reacts to his poll', assertSucceeds(updateDoc(doc(A, 'groupMessages/poll_ok'), { 'reactions.alice': '👍' })));
    await t('poll: owner closes one with no votes', assertSucceeds(setDoc(doc(A, 'groupMessages/poll_c2'), pollMsg('alice')).then(() => updateDoc(doc(A, 'groupMessages/poll_c2'), { 'poll.closed': true }))));
    await t('poll: owner closes by writing the whole poll', assertSucceeds(setDoc(doc(A, 'groupMessages/poll_c3'), pollMsg('alice')).then(() => updateDoc(doc(A, 'groupMessages/poll_c3'), { poll: poll({ closed: true }) }))));
    await t('poll: admin closes someone else\'s poll', assertSucceeds(setDoc(doc(A, 'groupMessages/poll_c4'), pollMsg('alice')).then(() => updateDoc(doc(env.authenticatedContext('boss', tok).firestore(), 'groupMessages/poll_c4'), { 'poll.closed': true }))));
    await t('poll: owner closes it', assertSucceeds(updateDoc(doc(A, 'groupMessages/poll_ok'), { 'poll.closed': true })));
    await t('poll attack: vote after it closed', assertFails(updateDoc(doc(B, 'groupMessages/poll_ok'), { 'votes.bob': [1] })));
    await t('poll: one with an end time', assertSucceeds(setDoc(doc(A, 'groupMessages/poll_old'), pollMsg('alice', { endsAt: Date.now() - 60_000 }))));
    await t('poll attack: vote after its time ran out', assertFails(updateDoc(doc(B, 'groupMessages/poll_old'), { 'votes.bob': [0] })));
  },
  9: async () => {
    await t('#9 control: event with server time', assertSucceeds(setDoc(doc(A, 'events/ev_ok'), event(serverTimestamp()))));
    await t('#9 attack: event with forged createdAt', assertFails(setDoc(doc(A, 'events/ev1'), event(Timestamp.fromMillis(Date.now() - 86400000)))));
  },
  10: async () => {
    const upd = { amountIqd: 9000, updatedAt: serverTimestamp() };
    await t('#10 control: contribution change while open', assertSucceeds(updateDoc(doc(A, 'collections/col1/contributions/alice'), upd)));
    await t('#10 attack: contribution change after close', assertFails(updateDoc(doc(A, 'collections/closedCol/contributions/alice'), upd)));
  },
  11: async () => {
    const close = { status: 'closed', updatedAt: serverTimestamp() };
    await t('#11 attack: non-creator closes the جمعية', assertFails(updateDoc(doc(B, 'collections/col2'), close)));
    await t('#11 control: creator closes it', assertSucceeds(updateDoc(doc(A, 'collections/col2'), close)));
  },
  12: async () => {
    await t('#12 attack: 200-char document id', assertFails(setDoc(doc(A, 'groupMessages/' + 'a'.repeat(200)), groupMsg('alice'))));
    await t('#12 attack: id with illegal characters', assertFails(setDoc(doc(A, 'groupMessages/bad$id'), groupMsg('alice'))));
    await t('#12 attack: 2001-char message', assertFails(setDoc(doc(A, 'groupMessages/msg_big'), groupMsg('alice', 'x'.repeat(2001)))));
    await t('#12 control: 2000-char message', assertSucceeds(setDoc(doc(A, 'groupMessages/msg_max'), groupMsg('alice', 'x'.repeat(2000)))));
  },
  13: async () => {
    const BOSS = env.authenticatedContext('boss', tok).firestore();
    const C = env.authenticatedContext('carl', tok).firestore();
    const rename = (displayName: string, fullName?: string) => ({ displayName, ...(fullName ? { fullName } : {}), updatedAt: serverTimestamp() });
    await t('#13 control: admin renames a member', assertSucceeds(updateDoc(doc(BOSS, 'members/carl'), rename('أبو فهد', 'كارل عبدالله'))));
    await t('#13 control: admin renames himself', assertSucceeds(updateDoc(doc(BOSS, 'members/boss'), rename('العزيز', 'عبدالعزيز الأمير'))));
    await t('#13 control: member renames himself', assertSucceeds(updateDoc(doc(C, 'members/carl'), rename('كارل'))));
    await t('#13 attack: member renames another', assertFails(updateDoc(doc(C, 'members/boss'), rename('هههه'))));
    await t("#13 attack: member sets another's full name", assertFails(updateDoc(doc(A, 'members/carl'), { fullName: 'x', updatedAt: serverTimestamp() })));
    await t('#13 attack: guest renames a member', assertFails(updateDoc(doc(G, 'members/carl'), rename('ضيف'))));
  },
  14: async () => {
    const BOSS = env.authenticatedContext('boss', tok).firestore();
    const C = env.authenticatedContext('carl', tok).firestore();
    await t('#14 control: 60-char name, 80-char full name', assertSucceeds(updateDoc(doc(BOSS, 'members/carl'), { displayName: 'x'.repeat(60), fullName: 'y'.repeat(80), updatedAt: serverTimestamp() })));
    await t('#14 attack: admin sets a 61-char name', assertFails(updateDoc(doc(BOSS, 'members/carl'), { displayName: 'x'.repeat(61), updatedAt: serverTimestamp() })));
    await t('#14 attack: admin sets an empty name', assertFails(updateDoc(doc(BOSS, 'members/carl'), { displayName: '', updatedAt: serverTimestamp() })));
    await t('#14 attack: member sets an 81-char full name', assertFails(updateDoc(doc(C, 'members/carl'), { fullName: 'y'.repeat(81), updatedAt: serverTimestamp() })));
  },
  15: async () => {
    const BOSS = env.authenticatedContext('boss', tok).firestore();
    const day = { date: '2026-12-06', fajr: '05:31', sunrise: '07:01', dhuhr: '12:02', asr: '14:36', maghrib: '16:58', isha: '18:20' };
    await t('#15 control: member reads today\'s prayer times', assertSucceeds(getDoc(doc(A, 'prayerTimes/2026-12-06'))));
    await t('#15 attack: member writes prayer times', assertFails(setDoc(doc(A, 'prayerTimes/2026-12-07'), day)));
    await t('#15 attack: admin writes prayer times', assertFails(setDoc(doc(BOSS, 'prayerTimes/2026-12-07'), day)));
    await t('#15 attack: admin edits stored prayer times', assertFails(updateDoc(doc(BOSS, 'prayerTimes/2026-12-06'), { fajr: '04:00' })));
    await t('#15 attack: guest reads prayer times', assertFails(getDoc(doc(G, 'prayerTimes/2026-12-06'))));
    await t('#15 attack: pending member reads prayer times', assertFails(getDoc(doc(P, 'prayerTimes/2026-12-06'))));
  },
  16: async () => {
    const BOSS = env.authenticatedContext('boss', tok).firestore();
    const ann = (uid: string, extra: Record<string, unknown> = {}) => ({ text: 'العشا يوم الخميس', updatedBy: uid, updatedAt: serverTimestamp(), ...extra });
    await t('#16 control: admin pins an announcement', assertSucceeds(setDoc(doc(BOSS, 'diwaniya/announcement'), ann('boss'))));
    await t('#16 control: admin sets a week expiry', assertSucceeds(setDoc(doc(BOSS, 'diwaniya/announcement'), ann('boss', { expiresAt: Timestamp.fromMillis(Date.now() + 7 * 86400000) }))));
    await t('#16 control: member reads it', assertSucceeds(getDoc(doc(A, 'diwaniya/announcement'))));
    await t('#16 attack: member writes it', assertFails(setDoc(doc(A, 'diwaniya/announcement'), ann('alice'))));
    await t('#16 attack: member edits the text', assertFails(updateDoc(doc(A, 'diwaniya/announcement'), { text: 'هههه', updatedBy: 'alice', updatedAt: serverTimestamp() })));
    await t('#16 attack: member deletes it', assertFails(deleteDoc(doc(A, 'diwaniya/announcement'))));
    await t('#16 attack: guest reads it', assertFails(getDoc(doc(G, 'diwaniya/announcement'))));
    await t('#16 attack: 141-char announcement', assertFails(setDoc(doc(BOSS, 'diwaniya/announcement'), { ...ann('boss'), text: 'x'.repeat(141) })));
    await t('#16 attack: admin signs as someone else', assertFails(setDoc(doc(BOSS, 'diwaniya/announcement'), ann('alice'))));
    await t('#16 attack: 30-day expiry', assertFails(setDoc(doc(BOSS, 'diwaniya/announcement'), ann('boss', { expiresAt: Timestamp.fromMillis(Date.now() + 30 * 86400000) }))));
    await t('#16 attack: other doc in diwaniya', assertFails(setDoc(doc(BOSS, 'diwaniya/other'), ann('boss'))));
    await t('#16 control: admin clears it', assertSucceeds(deleteDoc(doc(BOSS, 'diwaniya/announcement'))));
  },
  17: async () => {
    const BOSS = env.authenticatedContext('boss', tok).firestore();
    const line = { type: 'system', kind: 'adhan', prayer: 'asr', date: '2026-12-06', text: '🕌 حان وقت صلاة العصر · الموصل', createdAt: serverTimestamp() };
    const ref = (db: typeof A) => doc(db, 'groupMessages/adhan_2026-12-06_dhuhr');
    await t('#17 control: member reads an adhan line', assertSucceeds(getDoc(ref(A))));
    await t('#17 attack: member writes an adhan line', assertFails(setDoc(doc(A, 'groupMessages/adhan_2026-12-06_asr'), line)));
    await t('#17 attack: admin writes an adhan line', assertFails(setDoc(doc(BOSS, 'groupMessages/adhan_2026-12-06_asr'), line)));
    await t('#17 attack: system line in a normal message shape', assertFails(setDoc(doc(A, 'groupMessages/sys1'), { ...groupMsg('alice'), type: 'system' })));
    await t('#17 attack: member reacts to it', assertFails(updateDoc(ref(A), { 'reactions.alice': '👍' })));
    await t('#17 attack: member marks it read', assertFails(updateDoc(ref(A), { readBy: ['alice'] })));
    await t('#17 attack: member edits its text', assertFails(updateDoc(ref(A), { text: 'هههه' })));
    await t('#17 attack: member deletes it', assertFails(deleteDoc(ref(A))));
    await t('#17 control: admin deletes it', assertSucceeds(deleteDoc(ref(BOSS))));
  },
  18: async () => {
    const C = env.authenticatedContext('carl', tok).firestore();
    const BOSS = env.authenticatedContext('boss', tok).firestore();
    const pn = (prayerNotify: unknown) => ({ prayerNotify, updatedAt: serverTimestamp() });
    await t('#18 control: member saves his adhan setting', assertSucceeds(updateDoc(doc(C, 'members/carl'), pn({ enabled: true, prayers: ['fajr', 'asr'] }))));
    await t('#18 control: member switches it off', assertSucceeds(updateDoc(doc(C, 'members/carl'), pn({ enabled: false, prayers: [] }))));
    await t("#18 attack: member changes another's", assertFails(updateDoc(doc(C, 'members/alice'), pn({ enabled: false, prayers: [] }))));
    await t("#18 attack: admin changes a member's", assertFails(updateDoc(doc(BOSS, 'members/carl'), pn({ enabled: true, prayers: ['asr'] }))));
    await t('#18 attack: sunrise is not an adhan', assertFails(updateDoc(doc(C, 'members/carl'), pn({ enabled: true, prayers: ['sunrise'] }))));
    await t('#18 attack: extra key', assertFails(updateDoc(doc(C, 'members/carl'), pn({ enabled: true, prayers: [], sound: 'x' }))));
    await t('#18 attack: enabled not a bool', assertFails(updateDoc(doc(C, 'members/carl'), pn({ enabled: 'yes', prayers: [] }))));
  },
  19: async () => {
    const BOSS = env.authenticatedContext('boss', tok).firestore();
    await t('#19 control: admin turns the adhan line off', assertSucceeds(updateDoc(doc(BOSS, 'diwaniyaSettings/main'), { adhanGroupMessage: false, updatedAt: serverTimestamp() })));
    await t('#19 control: member reads the setting', assertSucceeds(getDoc(doc(A, 'diwaniyaSettings/main'))));
    await t('#19 attack: member turns it on', assertFails(updateDoc(doc(A, 'diwaniyaSettings/main'), { adhanGroupMessage: true, updatedAt: serverTimestamp() })));
    await t('#19 attack: not a bool', assertFails(updateDoc(doc(BOSS, 'diwaniyaSettings/main'), { adhanGroupMessage: 'off', updatedAt: serverTimestamp() })));
  },
  20: async () => {
    const BOSS = env.authenticatedContext('boss', tok).firestore();
    await seedRadio({ playing: true });
    await t('#20 control: member reads radio/now', assertSucceeds(getDoc(doc(B, 'radio/now'))));
    await t('#20 attack: member stops a playing clip', assertFails(deleteDoc(doc(B, 'radio/now'))));
    await t('#20 control: admin stops it (وقّف)', assertSucceeds(deleteDoc(doc(BOSS, 'radio/now'))));
  },
  21: async () => {
    const BOSS = env.authenticatedContext('boss', tok).firestore();
    await seedRadio({ playing: true });
    await t('#21 attack: member skips a playing clip', assertFails(promote(B, 'q_alice')));
    await t('#21 control: admin skips (تخطّى)', assertSucceeds(promote(BOSS, 'q_alice')));
    await seedRadio({ playing: false });
    await t('#21 control: member moves an ended clip on', assertSucceeds(promote(B, 'q_alice')));
  },
  22: async () => {
    await t('#22 control: member queues a clip', assertSucceeds(setDoc(doc(A, 'radioQueue/q_ok22'), radioItem('alice', 'rm2'))));
    await t('#22 attack: 61-char title', assertFails(setDoc(doc(A, 'radioQueue/q_big'), radioItem('alice', 'rm2', { title: 'x'.repeat(61) }))));
    await t('#22 attack: 601 seconds', assertFails(setDoc(doc(A, 'radioQueue/q_big'), radioItem('alice', 'rm2', { durationSec: 601 }))));
  },
  23: async () => {
    const BOSS = env.authenticatedContext('boss', tok).firestore();
    await seedRadio({ playing: true });
    await t("#23 attack: bob deletes alice's queued clip", assertFails(deleteDoc(doc(B, 'radioQueue/q_alice'))));
    await t('#23 control: alice deletes her own', assertSucceeds(deleteDoc(doc(A, 'radioQueue/q_alice'))));
    await seedRadio({ playing: true });
    await t("#23 control: admin deletes alice's", assertSucceeds(deleteDoc(doc(BOSS, 'radioQueue/q_alice'))));
  },
  24: async () => {
    const BOSS = env.authenticatedContext('boss', tok).firestore();
    await t('#24 control: admin makes an official pack', assertSucceeds(setDoc(doc(BOSS, 'stickerPacks/off_ok'), pack('boss', 'official', 'shared'))));
    await t('#24 attack: member makes an official pack', assertFails(setDoc(doc(A, 'stickerPacks/off_fake'), pack('alice', 'official', 'shared'))));
    await seedStickers();
    await t('#24 attack: member adds to an official pack', assertFails(setDoc(doc(A, 'stickers/st_off_x'), sticker('off1', 'alice', 'boss', true))));
    await t('#24 control: admin adds to it', assertSucceeds(setDoc(doc(BOSS, 'stickers/st_off_ok'), sticker('off1', 'boss', 'boss', true))));
  },
  25: async () => {
    await seedStickers();
    await t('#25 control: owner reads his private pack', assertSucceeds(getDoc(doc(A, 'stickerPacks/alice_private'))));
    await t("#25 attack: bob reads alice's private pack", assertFails(getDoc(doc(B, 'stickerPacks/alice_private'))));
    await t("#25 attack: bob reads a private sticker", assertFails(getDoc(doc(B, 'stickers/st_private'))));
    await t('#25 control: bob reads a shared pack', assertSucceeds(getDoc(doc(B, 'stickerPacks/alice_shared'))));
  },
  26: async () => {
    await seedStickers();
    await t('#26 control: alice adds to her pack', assertSucceeds(setDoc(doc(A, 'stickers/st_ok26'), sticker('alice_shared', 'alice', 'alice', true))));
    await t("#26 attack: bob adds to alice's pack", assertFails(setDoc(doc(B, 'stickers/st_intruder'), sticker('alice_shared', 'bob', 'alice', true))));
    await t('#26 attack: shared flag not matching the pack', assertFails(setDoc(doc(A, 'stickers/st_bad26'), sticker('alice_private', 'alice', 'alice', true))));
  },
  27: async () => {
    const BOSS = env.authenticatedContext('boss', tok).firestore();
    await seedStickers();
    await t("#27 attack: bob deletes alice's sticker", assertFails(deleteDoc(doc(B, 'stickers/st_alice'))));
    await t('#27 control: alice deletes hers', assertSucceeds(deleteDoc(doc(A, 'stickers/st_alice'))));
    await seedStickers();
    await t("#27 control: admin removes a member's shared sticker", assertSucceeds(deleteDoc(doc(BOSS, 'stickers/st_alice'))));
  },
};

console.log('— Dirty Dozen —');
for (const c of DIRTY_DOZEN_CASES) {
  const run = DIRTY[c.id];
  if (!run) {
    n++;
    bad++;
    console.log(`FAIL #${c.id} ${c.name}: listed in firestore.rules.test.ts but has no test here`);
    continue;
  }
  await run();
}

/* ---------------- 2. Features ---------------- */
console.log('— Features —');

// Retired collections (14 Dec 2026): calls, المجلس and «يكتب…» moved to the Hub. Closed to everyone,
// only the admin may delete leftovers.
const offer = { type: 'offer', sdp: 'v=0' };
await env.withSecurityRulesDisabled(async (c) => {
  const db = c.firestore();
  await setDoc(doc(db, 'calls/old1'), { callerUid: 'alice', calleeUid: 'bob', type: 'voice', status: 'ended', offer, createdAt: Timestamp.now() });
  await setDoc(doc(db, 'calls/old1/callerCandidates/x'), { candidate: 'c' });
  await setDoc(doc(db, 'rooms/majlis/participants/alice'), { uid: 'alice' });
  await setDoc(doc(db, 'typingIndicators/alice'), { uid: 'alice', name: 'a', targetId: 'group', isTyping: true, updatedAt: Timestamp.now() });
});
await t('retired: no new call', assertFails(setDoc(doc(A, 'calls/c1'), { callerUid: 'alice', callerName: 'a', callerAvatarKey: 'svg:1', calleeUid: 'bob', type: 'voice', status: 'ringing', offer, createdAt: serverTimestamp() })));
await t('retired: callee cannot read old call', assertFails(getDoc(doc(B, 'calls/old1'))));
await t('retired: no call candidates', assertFails(addDoc(collection(A, 'calls/old1/callerCandidates'), { candidate: 'candidate:1' })));
await t('retired: no majlis join', assertFails(setDoc(doc(A, 'rooms/majlis/participants/alice'), { uid: 'alice', name: 'alice', avatarKey: 'svg:1', session: 's_1', muted: false, lastSeen: serverTimestamp() })));
await t('retired: no majlis list', assertFails(getDocs(query(collection(B, 'rooms/majlis/participants'), limit(12)))));
await t('retired: no typing write', assertFails(setDoc(doc(A, 'typingIndicators/alice'), { uid: 'alice', name: 'a', targetId: 'group', isTyping: true, updatedAt: serverTimestamp() })));
await t('retired: no typing list', assertFails(getDocs(query(collection(B, 'typingIndicators'), limit(20)))));
await t('retired: member cannot delete old call', assertFails(deleteDoc(doc(A, 'calls/old1'))));
await t('retired: admin cleans old call', assertSucceeds(deleteDoc(doc(ADM, 'calls/old1'))));
await t('retired: admin cleans old cand', assertSucceeds(deleteDoc(doc(ADM, 'calls/old1/callerCandidates/x'))));
await t('retired: admin cleans majlis', assertSucceeds(deleteDoc(doc(ADM, 'rooms/majlis/participants/alice'))));
await t('retired: admin cleans typing', assertSucceeds(deleteDoc(doc(ADM, 'typingIndicators/alice'))));

// users prefs
await t('pending saves token', assertSucceeds(setDoc(doc(P, 'users/pend'), { uid: 'pend', fcmTokens: arrayUnion('tok1'), updatedAt: serverTimestamp() }, { merge: true })));
await t('bob token on loc doc', assertSucceeds(setDoc(doc(B, 'users/bob'), { uid: 'bob', fcmTokens: arrayUnion('t'), notifyPref: 'mentions', mutedUids: arrayUnion('alice'), updatedAt: serverTimestamp() }, { merge: true })));
await t('bob location still ok', assertSucceeds(setDoc(doc(B, 'users/bob'), { uid: 'bob', locationMode: 'approx', location: { lat: 1, lng: 2, updatedAt: serverTimestamp(), mode: 'approx' }, updatedAt: serverTimestamp() }, { merge: true })));
await t('bad pref', assertFails(setDoc(doc(B, 'users/bob'), { uid: 'bob', notifyPref: 'loud', updatedAt: serverTimestamp() }, { merge: true })));
await t('not others', assertFails(setDoc(doc(A, 'users/bob'), { uid: 'bob', notifyPref: 'none', updatedAt: serverTimestamp() }, { merge: true })));
await t('pending cannot set location', assertFails(setDoc(doc(P, 'users/pend'), { uid: 'pend', locationMode: 'approx', updatedAt: serverTimestamp() }, { merge: true })));

// private call log
await t('call log msg', assertSucceeds((async () => {
  await setDoc(doc(A, 'privateThreads/alice_bob'), { participants: ['alice', 'bob'], lastMessageText: '📵 مكالمة فائتة', lastSenderUid: 'alice', lastMessageAt: serverTimestamp(), updatedAt: serverTimestamp() });
  await setDoc(doc(A, 'privateThreads/alice_bob/messages/m1'), { senderUid: 'alice', senderName: 'a', type: 'call', text: 'مكالمة فائتة', mediaId: '', voiceDurationSec: 0, waveform: [], replyToId: 'story_x', replyToName: 'ستوري', replyToPreview: 'hi', readBy: ['alice'], createdAt: serverTimestamp() });
})()));

// Collections that had rules but no tests (14 Dec 2026).
// chatPins: the admin pins in the group; in a private chat each side pins his own message.
const pin = (by: string, sender: string) => ({ messageId: 'm1', messageSenderUid: sender, senderName: sender, preview: 'هلا', pinnedByUid: by, pinnedAt: serverTimestamp() });
await t('pin: admin pins in group', assertSucceeds(setDoc(doc(ADM, 'chatPins/group'), pin('boss', 'alice'))));
await t('pin: member cannot pin in group', assertFails(setDoc(doc(A, 'chatPins/group'), pin('alice', 'alice'))));
await t('pin: guest reads group pin', assertSucceeds(getDoc(doc(G, 'chatPins/group'))));
await t('pin: pending cannot read group pin', assertFails(getDoc(doc(P, 'chatPins/group'))));
await t('pin: own message in private', assertSucceeds(setDoc(doc(A, 'chatPins/alice_bob'), pin('alice', 'alice'))));
await t('pin: not his message in private', assertFails(setDoc(doc(B, 'chatPins/alice_bob'), pin('bob', 'alice'))));
await t('pin: outsider cannot read private pin', assertFails(getDoc(doc(env.authenticatedContext('carl', tok).firestore(), 'chatPins/alice_bob'))));
await t('pin: forged pinner', assertFails(setDoc(doc(A, 'chatPins/alice_bob'), pin('bob', 'alice'))));
await t('pin: no listing', assertFails(getDocs(query(collection(A, 'chatPins'), limit(5)))));
await t('pin: other side unpins', assertSucceeds(deleteDoc(doc(B, 'chatPins/alice_bob'))));

// guestInvites: a member opens one, a guest takes it, only the owner or admin manages it.
const inv = (id: string, over: Record<string, unknown> = {}) => ({ inviteId: id, createdByUid: 'alice', createdByName: 'alice', guestUid: '', guestName: '', seatNumber: 1, status: 'open', expiresAtMs: Date.now() + 3600000, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...over });
await t('invite: member creates', assertSucceeds(setDoc(doc(A, 'guestInvites/gi1'), inv('gi1'))));
await t('invite: pending cannot create', assertFails(setDoc(doc(P, 'guestInvites/gi2'), inv('gi2', { createdByUid: 'pend', createdByName: 'pend' }))));
await t('invite: forged owner', assertFails(setDoc(doc(B, 'guestInvites/gi3'), inv('gi3'))));
await t('invite: seat out of range', assertFails(setDoc(doc(A, 'guestInvites/gi4'), inv('gi4', { seatNumber: 5 }))));
await t('invite: newcomer reads it', assertSucceeds(getDoc(doc(NEW, 'guestInvites/gi1'))));
await t('invite: newcomer takes it', assertSucceeds(updateDoc(doc(NEW, 'guestInvites/gi1'), { guestUid: 'newbie', guestName: 'ضيف', status: 'active', updatedAt: serverTimestamp() })));
await t('invite: cannot take a used one', assertFails(updateDoc(doc(G, 'guestInvites/gi1'), { guestUid: 'guest', guestName: 'x', status: 'active', updatedAt: serverTimestamp() })));
await t('invite: other member cannot expire it', assertFails(updateDoc(doc(B, 'guestInvites/gi1'), { status: 'expired', updatedAt: serverTimestamp() })));
await t('invite: owner expires it', assertSucceeds(updateDoc(doc(A, 'guestInvites/gi1'), { status: 'expired', updatedAt: serverTimestamp() })));
await t('invite: owner lists his', assertSucceeds(getDocs(query(collection(A, 'guestInvites'), where('createdByUid', '==', 'alice'), limit(10)))));
await t('invite: member cannot list all', assertFails(getDocs(query(collection(B, 'guestInvites'), limit(10)))));
await t('invite: other member cannot delete', assertFails(deleteDoc(doc(B, 'guestInvites/gi1'))));
await t('invite: admin deletes', assertSucceeds(deleteDoc(doc(ADM, 'guestInvites/gi1'))));

// rsvps: each member answers for himself only, on an event that exists.
const rsvp = (uid: string, response = 'حاضر') => ({ uid, memberName: uid, avatarKey: 'svg:1', response, updatedAt: serverTimestamp() });
await t('rsvp: member answers', assertSucceeds(setDoc(doc(B, 'events/ev_ok/rsvps/bob'), rsvp('bob'))));
await t('rsvp: changes his answer', assertSucceeds(updateDoc(doc(B, 'events/ev_ok/rsvps/bob'), { response: 'يمكن', updatedAt: serverTimestamp() })));
await t('rsvp: not for someone else', assertFails(setDoc(doc(A, 'events/ev_ok/rsvps/bob'), rsvp('bob'))));
await t('rsvp: bad answer', assertFails(setDoc(doc(A, 'events/ev_ok/rsvps/alice'), rsvp('alice', 'أكيد'))));
await t('rsvp: no event', assertFails(setDoc(doc(A, 'events/nope/rsvps/alice'), rsvp('alice'))));
await t('rsvp: pending cannot answer', assertFails(setDoc(doc(P, 'events/ev_ok/rsvps/pend'), rsvp('pend'))));
await t('rsvp: guest cannot read', assertFails(getDocs(query(collection(G, 'events/ev_ok/rsvps'), limit(50)))));
await t('rsvp: members list', assertSucceeds(getDocs(query(collection(A, 'events/ev_ok/rsvps'), limit(50)))));
await t('rsvp: list over 50', assertFails(getDocs(query(collection(A, 'events/ev_ok/rsvps'), limit(51)))));
await t('rsvp: other cannot delete', assertFails(deleteDoc(doc(A, 'events/ev_ok/rsvps/bob'))));
await t('rsvp: own delete', assertSucceeds(deleteDoc(doc(B, 'events/ev_ok/rsvps/bob'))));

// userReads: each member sees and writes only his own unread markers.
await t('reads: own write', assertSucceeds(setDoc(doc(A, 'userReads/alice'), { uid: 'alice', reads: { group: 123 }, updatedAt: serverTimestamp() })));
await t('reads: own read', assertSucceeds(getDoc(doc(A, 'userReads/alice'))));
await t('reads: not others read', assertFails(getDoc(doc(B, 'userReads/alice'))));
await t('reads: not others write', assertFails(setDoc(doc(B, 'userReads/alice'), { uid: 'alice', reads: {}, updatedAt: serverTimestamp() })));
await t('reads: extra field', assertFails(setDoc(doc(A, 'userReads/alice'), { uid: 'alice', reads: {}, x: 1, updatedAt: serverTimestamp() })));
await t('reads: forged time', assertFails(setDoc(doc(A, 'userReads/alice'), { uid: 'alice', reads: {}, updatedAt: Timestamp.now() })));
await t('reads: pending cannot write', assertFails(setDoc(doc(P, 'userReads/pend'), { uid: 'pend', reads: {}, updatedAt: serverTimestamp() })));
await t('reads: no listing', assertFails(getDocs(query(collection(A, 'userReads'), limit(5)))));

// stories
const exp = Timestamp.fromMillis(Date.now() + 24 * 3600 * 1000);
await t('story create', assertSucceeds(setDoc(doc(A, 'stories/st1'), { uid: 'alice', type: 'text', mediaRef: '', mimeType: '', text: 'هلا', bg: 'x', caption: '', durationSec: 5, createdAt: serverTimestamp(), expiresAt: exp })));
const longStory = (durationSec: number) => ({ uid: 'alice', type: 'video', mediaRef: 'mx_long', mimeType: 'video/mp4', text: '', bg: '', caption: '', durationSec, createdAt: serverTimestamp(), expiresAt: exp });
await t('story: a 40 second video', assertSucceeds(setDoc(doc(A, 'stories/st40'), longStory(40))));
await t('story: over the limit fails', assertFails(setDoc(doc(A, 'stories/st60'), longStory(60))));
await t('story: remove the 40 second one', assertSucceeds(deleteDoc(doc(A, 'stories/st40'))));
await t('story for other fails', assertFails(setDoc(doc(B, 'stories/st2'), { uid: 'alice', type: 'text', mediaRef: '', text: 'x', bg: '', caption: '', createdAt: serverTimestamp(), expiresAt: exp })));
await t('stories query', assertSucceeds(getDocs(query(collection(B, 'stories'), where('expiresAt', '>', Timestamp.now()), orderBy('expiresAt', 'asc'), limit(100)))));
await t('pending no stories', assertFails(getDocs(query(collection(P, 'stories'), limit(10)))));
await t('view', assertSucceeds(setDoc(doc(B, 'stories/st1/views/bob'), { uid: 'bob', viewedAt: serverTimestamp() })));
await t('bob cannot list views', assertFails(getDocs(query(collection(B, 'stories/st1/views'), limit(50)))));
await t('owner lists views', assertSucceeds(getDocs(query(collection(A, 'stories/st1/views'), limit(60)))));
await t('bob cannot delete', assertFails(deleteDoc(doc(B, 'stories/st1'))));
await t('owner deletes view + story', assertSucceeds((async () => { await deleteDoc(doc(A, 'stories/st1/views/bob')); await deleteDoc(doc(A, 'stories/st1')); })()));
await t('my stories query', assertSucceeds(getDocs(query(collection(A, 'stories'), where('uid', '==', 'alice'), limit(40)))));

// location messages
const locMsg = (extra: Record<string, unknown>) => ({ ...groupMsg('alice', 'موقع'), type: 'location', ...extra });
await t('group location msg', assertSucceeds(setDoc(doc(A, 'groupMessages/loc_ok'), locMsg({ lat: 33.31, lng: 44.36, placeName: 'الكرادة، بغداد' }))));
await t('old-style location (no coords)', assertSucceeds(setDoc(doc(A, 'groupMessages/loc_old'), locMsg({}))));
await t('lat 91 denied', assertFails(setDoc(doc(A, 'groupMessages/loc_b1'), locMsg({ lat: 91, lng: 44 }))));
await t('lng -181 denied', assertFails(setDoc(doc(A, 'groupMessages/loc_b2'), locMsg({ lat: 1, lng: -181 }))));
await t('string lat denied', assertFails(setDoc(doc(A, 'groupMessages/loc_b3'), locMsg({ lat: '33', lng: 44 }))));
await t('121-char placeName denied', assertFails(setDoc(doc(A, 'groupMessages/loc_b4'), locMsg({ lat: 1, lng: 2, placeName: 'x'.repeat(121) }))));
const pLoc = { senderUid: 'alice', senderName: 'a', type: 'location', text: 'موقع', mediaId: '', voiceDurationSec: 0, waveform: [], replyToId: '', replyToName: '', replyToPreview: '', readBy: ['alice'], createdAt: serverTimestamp() };
await t('private location msg', assertSucceeds(setDoc(doc(A, 'privateThreads/alice_bob/messages/loc1'), { ...pLoc, lat: -33.9, lng: 151.2, placeName: 'سيدني' })));
await t('private lat -91 denied', assertFails(setDoc(doc(A, 'privateThreads/alice_bob/messages/loc2'), { ...pLoc, lat: -91, lng: 1 })));
await t('delete-for-all clears location', assertSucceeds(updateDoc(doc(A, 'groupMessages/loc_ok'), { deleted: true, text: '', mediaId: '', waveform: [], replyToId: '', replyToName: '', replyToPreview: '', lat: deleteField(), lng: deleteField(), placeName: deleteField() })));
// @mentions
await t('group msg with mentions', assertSucceeds(setDoc(doc(A, 'groupMessages/men_ok'), { ...groupMsg('alice', '@bob هلا'), mentions: ['bob'] })));
await t('21 mentions denied', assertFails(setDoc(doc(A, 'groupMessages/men_big'), { ...groupMsg('alice', '@x'), mentions: Array.from({ length: 21 }, (_, i) => `u${i}`) })));
await t('mentions not a list denied', assertFails(setDoc(doc(A, 'groupMessages/men_bad'), { ...groupMsg('alice', '@bob'), mentions: 'bob' })));
await t('private msg with mention', assertSucceeds(setDoc(doc(A, 'privateThreads/alice_bob/messages/men1'), { ...pLoc, type: 'text', text: '@bob تعال', mentions: ['bob'] })));
await t('edit updates mentions', assertSucceeds(updateDoc(doc(A, 'groupMessages/men_ok'), { text: 'هلا والله', mentions: deleteField(), editedAt: serverTimestamp() })));
await t('bob cannot edit alice mentions', assertFails(updateDoc(doc(B, 'groupMessages/men_ok'), { mentions: ['bob'] })));
// names: the admin edits anyone's, a member only his own
const BOSS = env.authenticatedContext('boss', tok).firestore();
const C = env.authenticatedContext('carl', tok).firestore();
await t('admin renames a member', assertSucceeds(updateDoc(doc(BOSS, 'members/carl'), { displayName: 'أبو فهد', fullName: 'كارل عبدالله الأمير', updatedAt: serverTimestamp() })));
await t('admin fullName 81 denied', assertFails(updateDoc(doc(BOSS, 'members/carl'), { fullName: 'x'.repeat(81), updatedAt: serverTimestamp() })));
await t('admin displayName 61 denied', assertFails(updateDoc(doc(BOSS, 'members/carl'), { displayName: 'x'.repeat(61), updatedAt: serverTimestamp() })));
await t('member edits own name', assertSucceeds(updateDoc(doc(C, 'members/carl'), { displayName: 'كارل', fullName: 'كارل الأمير', updatedAt: serverTimestamp() })));
await t('member clears own fullName', assertSucceeds(updateDoc(doc(C, 'members/carl'), { fullName: deleteField(), updatedAt: serverTimestamp() })));
await t('member cannot rename another', assertFails(updateDoc(doc(C, 'members/bob'), { displayName: 'هههه', updatedAt: serverTimestamp() })));
await t('member cannot set another fullName', assertFails(updateDoc(doc(C, 'members/bob'), { fullName: 'x', updatedAt: serverTimestamp() })));
await t('pending cannot rename self', assertFails(updateDoc(doc(P, 'members/pend'), { displayName: 'pend2', updatedAt: serverTimestamp() })));

// radio «شغال الآن»
{
  const BOSS = env.authenticatedContext('boss', tok).firestore();
  await seedRadio({ playing: true });
  await t('pending cannot read radio/now', assertFails(getDoc(doc(P, 'radio/now'))));
  await t('guest cannot read radio/now', assertFails(getDoc(doc(G, 'radio/now'))));
  await t('member lists the queue', assertSucceeds(getDocs(query(collection(B, 'radioQueue'), orderBy('createdAt', 'asc'), limit(11)))));
  await t('guest cannot list the queue', assertFails(getDocs(query(collection(G, 'radioQueue'), limit(11)))));
  await t('queue list over 20 denied', assertFails(getDocs(query(collection(B, 'radioQueue'), limit(50)))));
  await t('queue: 0 seconds denied', assertFails(setDoc(doc(A, 'radioQueue/qx1'), radioItem('alice', 'rm2', { durationSec: 0 }))));
  await t('queue: 1.5 seconds denied', assertFails(setDoc(doc(A, 'radioQueue/qx2'), radioItem('alice', 'rm2', { durationSec: 1.5 }))));
  await t('queue: empty title denied', assertFails(setDoc(doc(A, 'radioQueue/qx3'), radioItem('alice', 'rm2', { title: '' }))));
  await t('queue: 60-char title ok', assertSucceeds(setDoc(doc(A, 'radioQueue/qx4'), radioItem('alice', 'rm2', { title: 'x'.repeat(60) }))));
  await t('queue: for someone else denied', assertFails(setDoc(doc(A, 'radioQueue/qx5'), radioItem('bob', 'rm2'))));
  await t("queue: someone else's media denied", assertFails(setDoc(doc(A, 'radioQueue/qx6'), radioItem('alice', 'rm3'))));
  await t('queue: a chat voice note denied', assertFails(setDoc(doc(A, 'radioQueue/qx7'), radioItem('alice', 'vn1'))));
  await t('queue: forged createdAt denied', assertFails(setDoc(doc(A, 'radioQueue/qx8'), radioItem('alice', 'rm2', { createdAt: Timestamp.fromMillis(1) }))));
  await t('queue: extra field denied', assertFails(setDoc(doc(A, 'radioQueue/qx9'), radioItem('alice', 'rm2', { volume: 11 }))));
  await t('queue: pending denied', assertFails(setDoc(doc(P, 'radioQueue/qx10'), radioItem('pend', 'rm2'))));
  await t('queue: no edits', assertFails(updateDoc(doc(A, 'radioQueue/qx4'), { title: 'غير' })));

  // Moving on when the clip ends.
  await seedRadio({ playing: false });
  await t('ended: promote without removing the queue doc denied', assertFails(setDoc(doc(B, 'radio/now'), { mediaId: 'rm2', title: 'قصيدة', addedBy: 'alice', startedAt: serverTimestamp(), durationSec: 120, queueId: 'q_alice' })));
  await t('ended: promote with another title denied', assertFails((async () => { const b = writeBatch(B); b.set(doc(B, 'radio/now'), { mediaId: 'rm2', title: 'غير', addedBy: 'alice', startedAt: serverTimestamp(), durationSec: 120, queueId: 'q_alice' }); b.delete(doc(B, 'radioQueue/q_alice')); await b.commit(); })()));
  await t('ended: promote with a longer duration denied', assertFails((async () => { const b = writeBatch(B); b.set(doc(B, 'radio/now'), { mediaId: 'rm2', title: 'قصيدة', addedBy: 'alice', startedAt: serverTimestamp(), durationSec: 600, queueId: 'q_alice' }); b.delete(doc(B, 'radioQueue/q_alice')); await b.commit(); })()));
  await t('ended: start in the future denied', assertFails(promote(B, 'q_alice', Timestamp.fromMillis(Date.now() + 60_000))));
  await t('ended: start before the last clip ended denied', assertFails(promote(B, 'q_alice', Timestamp.fromMillis(Date.now() - 1_100_000))));
  await t('ended: pending cannot move it', assertFails(promote(P, 'q_alice')));
  await t('ended: the queue moves on once', assertSucceeds(promote(B, 'q_alice')));
  await t('…and the second phone is refused (now playing)', assertFails(promote(C, 'q_alice')));

  // Catching up after nobody had the app open: q_a passed, q_b should be playing.
  await seedRadio({ playing: false, queue: [['q_a', 'rm4', 1], ['q_b', 'rm5', 2]] });
  await t('catch-up: q_b from when it should have started, q_a dropped', assertSucceeds(promote(C, 'q_b', Timestamp.fromMillis(Date.now() - 1_000_000 + 300_000 + 120_000), ['q_a'], 'rm5')));
  await seedRadio({ playing: false, queue: [['q_a', 'rm4', 1], ['q_b', 'rm5', 2]] });
  await t('catch-up: dropping a later clip than the one moved up denied', assertFails(promote(C, 'q_a', serverTimestamp(), ['q_b'], 'rm4')));

  // Emptied when nothing is left.
  await seedRadio({ playing: false, queue: [] });
  await t('ended + empty queue: member empties radio/now', assertSucceeds(deleteDoc(doc(B, 'radio/now'))));
  await env.withSecurityRulesDisabled(async (c) => {
    await setDoc(doc(c.firestore(), 'radioQueue/q_alice'), { mediaId: 'rm2', title: 'قصيدة', addedBy: 'alice', durationSec: 120, createdAt: Timestamp.now() });
  });
  await t('nothing on: the first clip starts straight away', assertSucceeds(promote(B, 'q_alice')));
  await t('nothing on: no back-dated start', assertFails((async () => {
    await env.withSecurityRulesDisabled(async (c) => {
      await deleteDoc(doc(c.firestore(), 'radio/now'));
      await setDoc(doc(c.firestore(), 'radioQueue/q_x'), { mediaId: 'rm2', title: 'قصيدة', addedBy: 'alice', durationSec: 120, createdAt: Timestamp.now() });
    });
    await promote(B, 'q_x', Timestamp.fromMillis(Date.now() - 30_000));
  })()));
  await t('admin stops: now + queue in one go', assertSucceeds((async () => { const b = writeBatch(BOSS); b.delete(doc(BOSS, 'radioQueue/q_x')); await b.commit(); })()));

  // Clock.
  await t('radioClock: own server time', assertSucceeds(setDoc(doc(B, 'radioClock/bob'), { t: serverTimestamp() })));
  await t('radioClock: read it back', assertSucceeds(getDoc(doc(B, 'radioClock/bob'))));
  await t("radioClock: someone else's denied", assertFails(setDoc(doc(B, 'radioClock/alice'), { t: serverTimestamp() })));
  await t('radioClock: forged time denied', assertFails(setDoc(doc(B, 'radioClock/bob'), { t: Timestamp.fromMillis(1) })));

  // Radio media: up to 24 chunks (10 MB); everything else keeps 20.
  const mediaDoc = (kind: string, chunkCount: number) => ({ ownerUid: 'alice', kind, mimeType: 'audio/aac', dataUrl: 'chunked', chunkCount, createdAt: serverTimestamp() });
  await t('radio media with 24 chunks', assertSucceeds(setDoc(doc(A, 'media/rmbig'), mediaDoc('radio_audio', 24))));
  await t('radio media with 25 chunks denied', assertFails(setDoc(doc(A, 'media/rmbig2'), mediaDoc('radio_audio', 25))));
  await t('voice note with 24 chunks denied', assertFails(setDoc(doc(A, 'media/vnbig'), mediaDoc('chat_voice', 24))));
  const chunk = (index: number) => ({ ownerUid: 'alice', index, data: 'AAAA', createdAt: serverTimestamp() });
  await t('radio chunk #23', assertSucceeds(setDoc(doc(A, 'media/rmbig/voiceChunks/23'), chunk(23))));
  await t('radio chunk #24 denied', assertFails(setDoc(doc(A, 'media/rmbig/voiceChunks/24'), chunk(24))));
  await t('chunk past chunkCount denied', assertFails(setDoc(doc(A, 'media/rm1/voiceChunks/3'), chunk(3))));
  await t('chunk inside chunkCount ok', assertSucceeds(setDoc(doc(A, 'media/rm1/voiceChunks/2'), chunk(2))));

  // Plot4 matches: only the two players.
  const p4 = (extra: Record<string, unknown> = {}) => ({
    players: ['alice', 'bob'], names: ['أليس', 'بوب'], status: 'invite', cols: ['', '', '', '', '', '', ''],
    moves: 0, turn: 'r', seed: 12345, winner: '', reason: '', lastCol: -1,
    turnAt: serverTimestamp(), createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...extra,
  });
  await t('plot4: challenge', assertSucceeds(setDoc(doc(A, 'plot4Games/g1'), p4())));
  await t('plot4: challenge for someone else denied', assertFails(setDoc(doc(B, 'plot4Games/g2'), p4())));
  await t('plot4: the challenged accepts', assertSucceeds(updateDoc(doc(B, 'plot4Games/g1'), { status: 'playing', turnAt: serverTimestamp(), updatedAt: serverTimestamp() })));
  await t('plot4: a move', assertSucceeds(updateDoc(doc(A, 'plot4Games/g1'), { cols: ['rn', '', '', '', '', '', ''], moves: 1, turn: 'y', lastCol: 0, turnAt: serverTimestamp(), updatedAt: serverTimestamp() })));
  await t('plot4: two moves at once denied', assertFails(updateDoc(doc(B, 'plot4Games/g1'), { moves: 3, updatedAt: serverTimestamp() })));
  await t('plot4: seed change denied', assertFails(updateDoc(doc(B, 'plot4Games/g1'), { seed: 1, updatedAt: serverTimestamp() })));
  await t('plot4: players read it', assertSucceeds(getDoc(doc(B, 'plot4Games/g1'))));
  await t('plot4: both left (abandoned)', assertSucceeds(updateDoc(doc(B, 'plot4Games/g1'), { status: 'done', winner: 'draw', reason: 'abandoned', updatedAt: serverTimestamp() })));

  // Arcane Decks between two members.
  const ad = (extra: Record<string, unknown> = {}) => ({ players: ['alice', 'bob'], names: ['A', 'B'], status: 'invite', seed: 7, left: [15, 15], sent: [0, 0], winner: '', reason: '', createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...extra });
  await t('arcane: challenge', assertSucceeds(setDoc(doc(A, 'arcaneGames/a1'), ad())));
  await t('arcane: accept', assertSucceeds(updateDoc(doc(B, 'arcaneGames/a1'), { status: 'playing', updatedAt: serverTimestamp() })));
  await t('arcane: my pairs left', assertSucceeds(updateDoc(doc(A, 'arcaneGames/a1'), { left: [14, 15], updatedAt: serverTimestamp() })));
  await t('arcane: touching his side denied', assertFails(updateDoc(doc(A, 'arcaneGames/a1'), { left: [14, 10], updatedAt: serverTimestamp() })));
  await t('arcane: my attack', assertSucceeds(updateDoc(doc(B, 'arcaneGames/a1'), { sent: [0, 1], updatedAt: serverTimestamp() })));
  await t('arcane: two attacks at once denied', assertFails(updateDoc(doc(B, 'arcaneGames/a1'), { sent: [0, 3], updatedAt: serverTimestamp() })));
  await t('arcane: going back up denied', assertFails(updateDoc(doc(A, 'arcaneGames/a1'), { left: [15, 15], updatedAt: serverTimestamp() })));
  await t('arcane: players read it', assertSucceeds(getDoc(doc(B, 'arcaneGames/a1'))));

  // SE2D between two members (the shots go through the hub, not here).
  const se = (extra: Record<string, unknown> = {}) => ({ players: ['alice', 'bob'], names: ['A', 'B'], status: 'invite', seed: 8, winner: '', reason: '', createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...extra });
  await t('se2d: challenge', assertSucceeds(setDoc(doc(A, 'se2dGames/s1'), se())));
  await t('se2d: challenge in his name denied', assertFails(setDoc(doc(B, 'se2dGames/s2'), se())));
  await t('se2d: challenger accepts his own denied', assertFails(updateDoc(doc(A, 'se2dGames/s1'), { status: 'playing', updatedAt: serverTimestamp() })));
  await t('se2d: winner while invite denied', assertFails(updateDoc(doc(B, 'se2dGames/s1'), { winner: 'p1', updatedAt: serverTimestamp() })));
  await t('se2d: the challenged accepts', assertSucceeds(updateDoc(doc(B, 'se2dGames/s1'), { status: 'playing', updatedAt: serverTimestamp() })));
  await t('se2d: seed change denied', assertFails(updateDoc(doc(A, 'se2dGames/s1'), { seed: 1, updatedAt: serverTimestamp() })));
  await t('se2d: back to invite denied', assertFails(updateDoc(doc(A, 'se2dGames/s1'), { status: 'invite', updatedAt: serverTimestamp() })));
  await t('se2d: players read it', assertSucceeds(getDoc(doc(B, 'se2dGames/s1'))));
  await t('se2d: outsider reads denied', assertFails(getDoc(doc(C, 'se2dGames/s1'))));
  await t('se2d: second match', assertSucceeds(setDoc(doc(A, 'se2dGames/s3'), se())));
  await t('se2d: second match on', assertSucceeds(updateDoc(doc(B, 'se2dGames/s3'), { status: 'playing', updatedAt: serverTimestamp() })));
  await t('se2d: the end', assertSucceeds(updateDoc(doc(A, 'se2dGames/s1'), { status: 'done', winner: 'p0', reason: 'ten', updatedAt: serverTimestamp() })));
  await t('se2d: after the end denied', assertFails(updateDoc(doc(B, 'se2dGames/s1'), { winner: 'p1', updatedAt: serverTimestamp() })));
  await t('se2d: rematch pointer on a finished match', assertSucceeds(updateDoc(doc(B, 'se2dGames/s1'), { rematch: 's9', rematchBy: 'bob', updatedAt: serverTimestamp() })));
  await t('se2d: rematch pointer can\'t carry other changes', assertFails(updateDoc(doc(B, 'se2dGames/s1'), { rematch: 's8', rematchBy: 'bob', winner: 'p1', updatedAt: serverTimestamp() })));
  await t('se2d: outsider rematch pointer denied', assertFails(updateDoc(doc(C, 'se2dGames/s1'), { rematch: 's7', rematchBy: 'carol', updatedAt: serverTimestamp() })));
  await t('se2d: rematch pointer on a match still on denied', assertFails(updateDoc(doc(A, 'se2dGames/s3'), { rematch: 's7', rematchBy: 'alice', updatedAt: serverTimestamp() })));
  await t('se2d: both ask at once, the second ask denied', assertFails(updateDoc(doc(A, 'se2dGames/s1'), { rematch: 's8', rematchBy: 'alice', updatedAt: serverTimestamp() })));
  await t('se2d: rematch in his name denied', assertFails(updateDoc(doc(A, 'se2dGames/s1'), { rematch: 's8', rematchBy: 'bob', updatedAt: serverTimestamp() })));
  await t('se2d: asking again after his no', assertSucceeds(updateDoc(doc(B, 'se2dGames/s1'), { rematch: 's10', rematchBy: 'bob', updatedAt: serverTimestamp() })));
  await t('se2d: invite to the inbox', assertSucceeds(setDoc(doc(A, 'gameInvites/bob'), { game: 'se2d', gameId: 's1', from: 'alice', fromName: 'A', at: serverTimestamp() })));

  // Colorize between two members (the live race goes through the hub).
  const cz = (extra: Record<string, unknown> = {}) => ({ players: ['alice', 'bob'], names: ['A', 'B'], status: 'invite', seed: 5, final: [-1, -1], winner: '', reason: '', startedAt: null, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...extra });
  await t('colorize: challenge', assertSucceeds(setDoc(doc(A, 'colorizeGames/c1'), cz())));
  await t('colorize: challenge in his name denied', assertFails(setDoc(doc(B, 'colorizeGames/c2'), cz())));
  await t('colorize: challenger starts his own denied', assertFails(updateDoc(doc(A, 'colorizeGames/c1'), { status: 'playing', startedAt: serverTimestamp(), updatedAt: serverTimestamp() })));
  await t('colorize: accept without a start time denied', assertFails(updateDoc(doc(B, 'colorizeGames/c1'), { status: 'playing', updatedAt: serverTimestamp() })));
  await t('colorize: the challenged accepts', assertSucceeds(updateDoc(doc(B, 'colorizeGames/c1'), { status: 'playing', startedAt: serverTimestamp(), updatedAt: serverTimestamp() })));
  await t('colorize: start time moved denied', assertFails(updateDoc(doc(A, 'colorizeGames/c1'), { startedAt: serverTimestamp(), updatedAt: serverTimestamp() })));
  await t('colorize: rows at the bell', assertSucceeds(updateDoc(doc(A, 'colorizeGames/c1'), { final: [7, -1], updatedAt: serverTimestamp() })));
  await t('colorize: rows at the bell put twice denied', assertFails(updateDoc(doc(A, 'colorizeGames/c1'), { final: [3, -1], updatedAt: serverTimestamp() })));
  await t('colorize: outsider reads denied', assertFails(getDoc(doc(C, 'colorizeGames/c1'))));
  await t('colorize: the end', assertSucceeds(updateDoc(doc(B, 'colorizeGames/c1'), { final: [7, 9], status: 'done', winner: 'p0', reason: 'time', updatedAt: serverTimestamp() })));
  await t('colorize: after the end denied', assertFails(updateDoc(doc(B, 'colorizeGames/c1'), { winner: 'p1', updatedAt: serverTimestamp() })));
  await t('colorize: rematch pointer', assertSucceeds(updateDoc(doc(A, 'colorizeGames/c1'), { rematch: 'c9', rematchBy: 'alice', updatedAt: serverTimestamp() })));
  await t('colorize: second ask at once denied', assertFails(updateDoc(doc(B, 'colorizeGames/c1'), { rematch: 'c8', rematchBy: 'bob', updatedAt: serverTimestamp() })));
  await t('colorize: invite to the inbox', assertSucceeds(setDoc(doc(A, 'gameInvites/bob'), { game: 'colorize', gameId: 'c1', from: 'alice', fromName: 'A', at: serverTimestamp() })));

  // Challenge inbox: the challenger writes it, the challenged reads and clears it.
  const inv = (extra: Record<string, unknown> = {}) => ({ game: 'arcane', gameId: 'a1', from: 'alice', fromName: 'A', at: serverTimestamp(), ...extra });
  await t('invite: send', assertSucceeds(setDoc(doc(A, 'gameInvites/bob'), inv())));
  await t('invite: in someone else\'s name denied', assertFails(setDoc(doc(B, 'gameInvites/carl'), inv())));
  await t('invite: to myself denied', assertFails(setDoc(doc(A, 'gameInvites/alice'), inv())));
  await t('invite: unknown game denied', assertFails(setDoc(doc(A, 'gameInvites/bob'), inv({ game: 'chess' }))));
  await t('invite: the challenged reads it', assertSucceeds(getDoc(doc(B, 'gameInvites/bob'))));
  await t('invite: others can\'t read it', assertFails(getDoc(doc(A, 'gameInvites/bob'))));
  await t('invite: the challenged clears it', assertSucceeds(deleteDoc(doc(B, 'gameInvites/bob'))));

  // Plot4 score between two members.
  const pair = (extra: Record<string, unknown> = {}) => ({ players: ['alice', 'bob'], aWins: 1, bWins: 0, draws: 0, updatedAt: serverTimestamp(), ...extra });
  await t('plot4 pair: read before it exists', assertSucceeds(getDoc(doc(A, 'plot4Pairs/alice_bob'))));
  await t('plot4 pair: first result', assertSucceeds(setDoc(doc(A, 'plot4Pairs/alice_bob'), pair())));
  await t('plot4 pair: next result', assertSucceeds(setDoc(doc(B, 'plot4Pairs/alice_bob'), pair({ bWins: 1 }))));
  await t('plot4 pair: two at once denied', assertFails(setDoc(doc(B, 'plot4Pairs/alice_bob'), pair({ bWins: 3 }))));
  await t('plot4 pair: lowering denied', assertFails(setDoc(doc(B, 'plot4Pairs/alice_bob'), pair({ aWins: 0, bWins: 1, draws: 1 }))));
  await t('plot4 pair: wrong id denied', assertFails(setDoc(doc(A, 'plot4Pairs/bob_alice'), pair())));

  // Media kept in Cloudflare R2: the doc holds only the key and size.
  const r2Key = 'chat_image/0123456789abcdef-0123-4567-89ab-0123456789ab12345678';
  const r2Doc = (extra: Record<string, unknown> = {}) => ({ ownerUid: 'alice', kind: 'chat_image', mimeType: 'image/jpeg', dataUrl: 'r2file', r2Key, size: 120000, createdAt: serverTimestamp(), ...extra });
  await t('r2 media doc', assertSucceeds(setDoc(doc(A, 'media/r2a'), r2Doc())));
  await t('r2 media: bad key denied', assertFails(setDoc(doc(A, 'media/r2b'), r2Doc({ r2Key: '../etc/passwd-0123456789abcdef0123456789' }))));
  await t('r2 media: r2file without key denied', assertFails(setDoc(doc(A, 'media/r2c'), { ownerUid: 'alice', kind: 'chat_image', mimeType: 'image/jpeg', dataUrl: 'r2file', createdAt: serverTimestamp() })));
  await t('r2 media: with chunkCount denied', assertFails(setDoc(doc(A, 'media/r2d'), r2Doc({ chunkCount: 2 }))));
  await t('r2 sticker ok', assertSucceeds(setDoc(doc(A, 'media/r2e'), r2Doc({ kind: 'sticker', mimeType: 'image/webp', size: 400000 }))));
  await t('r2 sticker too big denied', assertFails(setDoc(doc(A, 'media/r2f'), r2Doc({ kind: 'sticker', mimeType: 'image/webp', size: 900000 }))));
  await t('r2 media: read back', assertSucceeds(getDoc(doc(A, 'media/r2a'))));
}

// stickers
{
  const BOSS = env.authenticatedContext('boss', tok).firestore();
  await seedStickers();
  await t('packs: shared list', assertSucceeds(getDocs(query(collection(B, 'stickerPacks'), where('visibility', '==', 'shared'), limit(100)))));
  await t('packs: my own list', assertSucceeds(getDocs(query(collection(A, 'stickerPacks'), where('ownerUid', '==', 'alice'), limit(100)))));
  await t('packs: list everything denied', assertFails(getDocs(query(collection(B, 'stickerPacks'), limit(100)))));
  await t('packs: guest denied', assertFails(getDocs(query(collection(G, 'stickerPacks'), where('visibility', '==', 'shared'), limit(100)))));
  await t('stickers: shared in a pack', assertSucceeds(getDocs(query(collection(B, 'stickers'), where('packId', '==', 'alice_shared'), where('shared', '==', true), limit(200)))));
  await t('stickers: my private pack', assertSucceeds(getDocs(query(collection(A, 'stickers'), where('packId', '==', 'alice_private'), where('ownerUid', '==', 'alice'), limit(200)))));
  await t("stickers: someone's private pack denied", assertFails(getDocs(query(collection(B, 'stickers'), where('packId', '==', 'alice_private'), limit(200)))));
  await t('pack: name 31 denied', assertFails(setDoc(doc(A, 'stickerPacks/p31'), pack('alice', 'personal', 'private', { name: 'x'.repeat(31) }))));
  await t('pack: personal but shared denied', assertFails(setDoc(doc(A, 'stickerPacks/pmix'), pack('alice', 'personal', 'shared'))));
  await t('pack: for someone else denied', assertFails(setDoc(doc(A, 'stickerPacks/pother'), pack('bob', 'personal', 'private'))));
  await t('pack: pending denied', assertFails(setDoc(doc(P, 'stickerPacks/ppend'), pack('pend', 'personal', 'private'))));
  await t('pack: owner renames + shares it', assertSucceeds(updateDoc(doc(A, 'stickerPacks/alice_private'), { name: 'جديدة', type: 'community', visibility: 'shared', updatedAt: serverTimestamp() })));
  await t("pack: bob renames alice's denied", assertFails(updateDoc(doc(B, 'stickerPacks/alice_shared'), { name: 'هههه', updatedAt: serverTimestamp() })));
  await t('pack: member turns his pack official denied', assertFails(updateDoc(doc(A, 'stickerPacks/alice_shared'), { type: 'official', updatedAt: serverTimestamp() })));
  await t("pack: admin deletes a member's shared pack", assertSucceeds(deleteDoc(doc(BOSS, 'stickerPacks/alice_shared'))));
  await seedStickers();
  await t("pack: bob deletes alice's denied", assertFails(deleteDoc(doc(B, 'stickerPacks/alice_shared'))));
  await t('sticker: animated with thumb + edit source', assertSucceeds(setDoc(doc(A, 'stickers/st_anim'), sticker('alice_shared', 'alice', 'alice', true, { animated: true, thumbRef: 'stt1', durationMs: 3000, editSourceRef: 'src1', editSettings: '{"crop":"circle"}' }))));
  await t('sticker: 11 s denied', assertFails(setDoc(doc(A, 'stickers/st_long'), sticker('alice_shared', 'alice', 'alice', true, { animated: true, durationMs: 11000 }))));
  await t('sticker: settings 4001 denied', assertFails(setDoc(doc(A, 'stickers/st_set'), sticker('alice_shared', 'alice', 'alice', true, { editSettings: 'x'.repeat(4001) }))));
  await t('sticker: extra field denied', assertFails(setDoc(doc(A, 'stickers/st_x'), sticker('alice_shared', 'alice', 'alice', true, { nsfw: false }))));
  await t('sticker: forged createdBy denied', assertFails(setDoc(doc(A, 'stickers/st_y'), sticker('alice_shared', 'bob', 'alice', true))));
  await t('sticker: reorder', assertSucceeds(updateDoc(doc(A, 'stickers/st_alice'), { order: 5, updatedAt: serverTimestamp() })));
  await t('sticker: move to my private pack', assertSucceeds(updateDoc(doc(A, 'stickers/st_alice'), { packId: 'alice_private', shared: false, updatedAt: serverTimestamp() })));
  await t("sticker: move into bob's pack denied", assertFails(updateDoc(doc(A, 'stickers/st_private'), { packId: 'off1', ownerUid: 'boss', shared: true, updatedAt: serverTimestamp() })));
  await t('sticker: pack goes shared, stickers follow (batch)', assertSucceeds((async () => {
    const b = writeBatch(A);
    b.update(doc(A, 'stickerPacks/alice_private'), { type: 'community', visibility: 'shared', updatedAt: serverTimestamp() });
    b.update(doc(A, 'stickers/st_private'), { shared: true, updatedAt: serverTimestamp() });
    b.update(doc(A, 'stickers/st_alice'), { shared: true, updatedAt: serverTimestamp() });
    await b.commit();
  })()));
  await t('sticker media kind', assertSucceeds(setDoc(doc(A, 'media/stmA'), { ownerUid: 'alice', kind: 'sticker', mimeType: 'image/webp', dataUrl: 'chunked', chunkCount: 2, createdAt: serverTimestamp() })));
  await t('sticker media: 3 chunks denied', assertFails(setDoc(doc(A, 'media/stmB'), { ownerUid: 'alice', kind: 'sticker', mimeType: 'image/webp', dataUrl: 'chunked', chunkCount: 3, createdAt: serverTimestamp() })));
  await t('sticker media: not webp denied', assertFails(setDoc(doc(A, 'media/stmC'), { ownerUid: 'alice', kind: 'sticker', mimeType: 'image/png', dataUrl: 'chunked', chunkCount: 1, createdAt: serverTimestamp() })));
  await t('sticker source: a clip of 19 chunks', assertSucceeds(setDoc(doc(A, 'media/stmD'), { ownerUid: 'alice', kind: 'sticker_src', mimeType: 'video/mp4', dataUrl: 'chunked', chunkCount: 19, createdAt: serverTimestamp() })));
  // prefs
  await t('prefs: own', assertSucceeds(setDoc(doc(A, 'users/alice/prefs/stickers'), { recent: ['sticker:coffee'], favorites: [], tabOrder: ['recent', 'fav'], updatedAt: serverTimestamp() })));
  await t('prefs: read own', assertSucceeds(getDoc(doc(A, 'users/alice/prefs/stickers'))));
  await t("prefs: bob reads alice's denied", assertFails(getDoc(doc(B, 'users/alice/prefs/stickers'))));
  await t('prefs: 31 recent denied', assertFails(setDoc(doc(A, 'users/alice/prefs/stickers'), { recent: Array.from({ length: 31 }, (_, i) => `k${i}`), updatedAt: serverTimestamp() })));
  await t('prefs: other doc denied', assertFails(setDoc(doc(A, 'users/alice/prefs/other'), { updatedAt: serverTimestamp() })));
}

// «لوحة الأبطال» (gameStats)
{
  const stat = (db: Firestore, id: string, d: Record<string, unknown>) => setDoc(doc(db, `gameStats/${id}`), { updatedAt: serverTimestamp(), ...d });
  const inc = (db: Firestore, id: string, d: Record<string, unknown>) => updateDoc(doc(db, `gameStats/${id}`), { updatedAt: serverTimestamp(), ...d });
  await t('stats: first round', assertSucceeds(stat(A, 'xo_alice', { gameId: 'xo', uid: 'alice', points: 3, wins: 1, plays: 1 })));
  await t('stats: next round', assertSucceeds(inc(A, 'xo_alice', { gameId: 'xo', uid: 'alice', points: 6, wins: 2, plays: 2 })));
  await t('stats: 21 points denied', assertFails(inc(A, 'xo_alice', { gameId: 'xo', uid: 'alice', points: 27, wins: 2, plays: 3 })));
  await t('stats: plays +2 denied', assertFails(inc(A, 'xo_alice', { gameId: 'xo', uid: 'alice', points: 6, wins: 2, plays: 4 })));
  await t('stats: points down denied', assertFails(inc(A, 'xo_alice', { gameId: 'xo', uid: 'alice', points: 0, wins: 2, plays: 3 })));
  await t("stats: bob writes alice's denied", assertFails(stat(B, 'xo_alice', { gameId: 'xo', uid: 'alice', points: 1, wins: 0, plays: 1 })));
  await t('stats: id must match denied', assertFails(stat(B, 'quiz_alice', { gameId: 'quiz', uid: 'bob', points: 1, wins: 0, plays: 1 })));
  await t('stats: extra field denied', assertFails(stat(B, 'quiz_bob', { gameId: 'quiz', uid: 'bob', points: 1, wins: 0, plays: 1, cheat: true })));
  await t('stats: pending denied', assertFails(stat(P, 'quiz_pend', { gameId: 'quiz', uid: 'pend', points: 1, wins: 0, plays: 1 })));
  await t('stats: bob lists', assertSucceeds(getDocs(query(collection(B, 'gameStats'), limit(500)))));
  await t('stats: pending lists denied', assertFails(getDocs(query(collection(P, 'gameStats'), limit(500)))));
}

// «ألعاب الربع المجانية» (sharedGames + game_rom media)
{
  const BOSS = env.authenticatedContext('boss', tok).firestore();
  const rom = (owner: string, chunkCount = 19) => ({ ownerUid: owner, kind: 'game_rom', mimeType: 'application/octet-stream', dataUrl: 'chunked', chunkCount, createdAt: serverTimestamp() });
  const sg = (mediaId: string, extra: Record<string, unknown> = {}) => ({ title: 'لعبة', system: 'nes', fileName: 'x.nes', crc: '0A1B2C3D', size: 40976, mediaId, addedBy: 'boss', createdAt: serverTimestamp(), ...extra });
  await t('game rom: admin uploads', assertSucceeds(setDoc(doc(BOSS, 'media/grom1'), rom('boss'))));
  await t('game rom: chunk', assertSucceeds(setDoc(doc(BOSS, 'media/grom1/voiceChunks/0'), { ownerUid: 'boss', index: 0, data: 'AAAA', createdAt: serverTimestamp() })));
  await t('game rom: 20 chunks denied', assertFails(setDoc(doc(BOSS, 'media/grom2'), rom('boss', 20))));
  await t('game rom: member denied', assertFails(setDoc(doc(A, 'media/grom3'), rom('alice'))));
  await t('game rom: member reads', assertSucceeds(getDoc(doc(A, 'media/grom1'))));
  await t('game rom: member reads chunks', assertSucceeds(getDocs(query(collection(A, 'media/grom1/voiceChunks'), limit(25)))));
  await t('game rom: guest denied', assertFails(getDoc(doc(G, 'media/grom1'))));
  await t('game rom: guest chunks denied', assertFails(getDocs(query(collection(G, 'media/grom1/voiceChunks'), limit(25)))));
  await t('media: guest still reads other media', assertSucceeds(getDoc(doc(G, 'media/vn1'))));
  await t('shared game: admin adds', assertSucceeds(setDoc(doc(BOSS, 'sharedGames/sg1'), sg('grom1', { officialName: 'Game (World)', year: '1991' }))));
  await t('shared game: member adds denied', assertFails(setDoc(doc(A, 'sharedGames/sg2'), sg('grom1', { addedBy: 'alice' }))));
  await t('shared game: not a game rom denied', assertFails(setDoc(doc(BOSS, 'sharedGames/sg3'), sg('vn1'))));
  await t('shared game: 65 MB denied', assertFails(setDoc(doc(BOSS, 'sharedGames/sg4'), sg('grom1', { size: 65 * 1024 * 1024 }))));
  await t('shared game: 32 MB from his shelf, with a cover', assertSucceeds(setDoc(doc(BOSS, 'sharedGames/sg6'), sg('grom1', { size: 32 * 1024 * 1024, sourceId: 'g_abc-1', coverMediaId: 'grom1', coverSize: 5000 }))));
  await t('shared game: someone else\'s cover denied', assertFails(setDoc(doc(BOSS, 'sharedGames/sg7'), sg('grom1', { coverMediaId: 'vn1', coverSize: 5000 }))));
  await t('shared game: admin changes the cover', assertSucceeds(updateDoc(doc(BOSS, 'sharedGames/sg6'), { coverMediaId: 'grom1', coverSize: 6000 })));
  await t('shared game: admin changes the file denied', assertFails(updateDoc(doc(BOSS, 'sharedGames/sg6'), { size: 1000 })));
  await t('shared game: member changes the cover denied', assertFails(updateDoc(doc(A, 'sharedGames/sg6'), { coverSize: 7000 })));
  await t('game rom: 40 MB in R2', assertSucceeds(setDoc(doc(BOSS, 'media/grom9'), { ownerUid: 'boss', kind: 'game_rom', mimeType: 'application/octet-stream', dataUrl: 'r2file', r2Key: 'game_rom/0123456789abcdef0123456789abcdef0123', size: 40 * 1024 * 1024, createdAt: serverTimestamp() })));
  await t('game rom: 70 MB in R2 denied', assertFails(setDoc(doc(BOSS, 'media/grom8'), { ownerUid: 'boss', kind: 'game_rom', mimeType: 'application/octet-stream', dataUrl: 'r2file', r2Key: 'game_rom/0123456789abcdef0123456789abcdef0124', size: 70 * 1024 * 1024, createdAt: serverTimestamp() })));
  await t('chat file: 30 MB in R2 still denied', assertFails(setDoc(doc(A, 'media/cf9'), { ownerUid: 'alice', kind: 'chat_file', mimeType: 'application/pdf', dataUrl: 'r2file', r2Key: 'chat_file/0123456789abcdef0123456789abcdef0125', size: 30 * 1024 * 1024, createdAt: serverTimestamp() })));
  await t('shared game: bad console denied', assertFails(setDoc(doc(BOSS, 'sharedGames/sg5'), sg('grom1', { system: 'psx' }))));
  await t('shared game: member lists', assertSucceeds(getDocs(query(collection(A, 'sharedGames'), limit(100)))));
  await t('shared game: pending lists denied', assertFails(getDocs(query(collection(P, 'sharedGames'), limit(100)))));
  await t('shared game: guest lists denied', assertFails(getDocs(query(collection(G, 'sharedGames'), limit(100)))));
  await t('shared game: member edits denied', assertFails(updateDoc(doc(A, 'sharedGames/sg1'), { title: 'x' })));
  await t('shared game: member deletes denied', assertFails(deleteDoc(doc(A, 'sharedGames/sg1'))));
  await t('shared game: admin deletes', assertSucceeds(deleteDoc(doc(BOSS, 'sharedGames/sg1'))));
}

// جدار الذكريات (memories): كل صورة ببروازها، والرقم s<slot>
{
  const BOSS = env.authenticatedContext('boss', tok).firestore();
  const img = (owner: string) => ({ ownerUid: owner, kind: 'chat_image', mimeType: 'image/webp', dataUrl: 'r2file', r2Key: 'chat_image/0123456789abcdef0123456789abcdef0abc', size: 120000, createdAt: serverTimestamp() });
  const mem = (uid: string, mediaId: string, slot: number, extra: Record<string, unknown> = {}) => ({ uid, name: uid, mediaId, w: 1200, h: 900, caption: 'طلعة البر', takenAt: 1766000000000, slot, createdAt: serverTimestamp(), ...extra });
  await t('memory: photo uploaded', assertSucceeds(setDoc(doc(A, 'media/memimg1'), img('alice'))));
  await t('memory: bob photo uploaded', assertSucceeds(setDoc(doc(B, 'media/memimg2'), img('bob'))));
  await t('memory: member hangs in frame 0', assertSucceeds(setDoc(doc(A, 'memories/s0'), mem('alice', 'memimg1', 0))));
  await t('memory: frame already taken denied', assertFails(setDoc(doc(B, 'memories/s0'), mem('bob', 'memimg2', 0))));
  await t('memory: owner overwrites his frame denied', assertFails(setDoc(doc(A, 'memories/s0'), mem('alice', 'memimg1', 0, { caption: 'x' }))));
  await t('memory: id not matching slot denied', assertFails(setDoc(doc(B, 'memories/s5'), mem('bob', 'memimg2', 4))));
  await t('memory: no slot denied', assertFails(setDoc(doc(B, 'memories/mem1'), { uid: 'bob', name: 'bob', mediaId: 'memimg2', w: 10, h: 10, caption: '', takenAt: 1766000000000, createdAt: serverTimestamp() })));
  await t('memory: slot too big denied', assertFails(setDoc(doc(B, 'memories/s9000'), mem('bob', 'memimg2', 9000))));
  await t('memory: second wall frame', assertSucceeds(setDoc(doc(B, 'memories/s12'), mem('bob', 'memimg2', 12, { fx: 0.4, fy: 0.25, z: 2.5, fit: 'cover' }))));
  await t("memory: someone else's photo denied", assertFails(setDoc(doc(A, 'memories/s1'), mem('alice', 'memimg2', 1))));
  await t('memory: as someone else denied', assertFails(setDoc(doc(A, 'memories/s2'), mem('bob', 'memimg1', 2))));
  await t('memory: long caption denied', assertFails(setDoc(doc(A, 'memories/s3'), mem('alice', 'memimg1', 3, { caption: 'x'.repeat(81) }))));
  await t('memory: extra field denied', assertFails(setDoc(doc(A, 'memories/s3'), mem('alice', 'memimg1', 3, { pinned: true }))));
  await t('memory: focus out of range denied', assertFails(setDoc(doc(A, 'memories/s3'), mem('alice', 'memimg1', 3, { fx: 1.5 }))));
  await t('memory: zoom too big denied', assertFails(setDoc(doc(A, 'memories/s3'), mem('alice', 'memimg1', 3, { z: 6 }))));
  await t('memory: bad fit denied', assertFails(setDoc(doc(A, 'memories/s3'), mem('alice', 'memimg1', 3, { fit: 'stretch' }))));
  await t('memory: pending denied', assertFails(setDoc(doc(P, 'memories/s4'), mem('pend', 'memimg1', 4))));
  await t('memory: member lists a wall', assertSucceeds(getDocs(query(collection(B, 'memories'), where('slot', '>=', 0), where('slot', '<', 9), orderBy('slot'), limit(9)))));
  await t('memory: member lists newest', assertSucceeds(getDocs(query(collection(B, 'memories'), orderBy('createdAt', 'desc'), limit(9)))));
  await t('memory: list without limit denied', assertFails(getDocs(query(collection(B, 'memories'), orderBy('createdAt', 'desc')))));
  await t('memory: guest lists denied', assertFails(getDocs(query(collection(G, 'memories'), limit(9)))));
  await t('memory: pending reads denied', assertFails(getDoc(doc(P, 'memories/s0'))));
  await t('memory: bob reacts', assertSucceeds(updateDoc(doc(B, 'memories/s0'), { 'reactions.bob': '❤️' })));
  await t("memory: bob sets alice's reaction denied", assertFails(updateDoc(doc(B, 'memories/s0'), { 'reactions.alice': '😂' })));
  await t('memory: bob edits caption denied', assertFails(updateDoc(doc(B, 'memories/s0'), { caption: 'x' })));
  await t('memory: owner edits caption denied', assertFails(updateDoc(doc(A, 'memories/s0'), { caption: 'x' })));
  await t('memory: owner moves slot denied', assertFails(updateDoc(doc(A, 'memories/s0'), { slot: 3 })));
  await t('memory: owner adjusts', assertSucceeds(updateDoc(doc(A, 'memories/s0'), { fx: 0.3, fy: 0.2, z: 3, fit: 'contain' })));
  await t('memory: owner adjusts to edges', assertSucceeds(updateDoc(doc(A, 'memories/s0'), { fx: 0, fy: 1, z: 1, fit: 'cover' })));
  await t('memory: admin adjusts', assertSucceeds(updateDoc(doc(BOSS, 'memories/s0'), { fx: 0.5, fy: 0.5, z: 1.25 })));
  await t("memory: bob adjusts alice's denied", assertFails(updateDoc(doc(B, 'memories/s0'), { fx: 0.1 })));
  await t('memory: adjust out of range denied', assertFails(updateDoc(doc(A, 'memories/s0'), { z: 0.5 })));
  await t('memory: adjust with caption denied', assertFails(updateDoc(doc(A, 'memories/s0'), { fx: 0.2, caption: 'x' })));
  await t('memory: bob removes his reaction', assertSucceeds(updateDoc(doc(B, 'memories/s0'), { 'reactions.bob': deleteField() })));
  await t("memory: bob deletes alice's denied", assertFails(deleteDoc(doc(B, 'memories/s0'))));
  await t('memory: owner deletes', assertSucceeds(deleteDoc(doc(A, 'memories/s0'))));
  await t('memory: frame free again', assertSucceeds(setDoc(doc(B, 'memories/s0'), mem('bob', 'memimg2', 0))));
  await t('memory: admin deletes', assertSucceeds(deleteDoc(doc(BOSS, 'memories/s0'))));
}

// game save backups (users/{uid}/gameSaves)
{
  const gs = (extra: Record<string, unknown> = {}) => ({ key: '0A1B2C3D', system: 'snes', title: 'لعبة', slot: '1', state: 'H4sI', at: serverTimestamp(), ...extra });
  await t('game save: own', assertSucceeds(setDoc(doc(A, 'users/alice/gameSaves/0A1B2C3D_1'), gs())));
  await t('game save: with sram', assertSucceeds(setDoc(doc(A, 'users/alice/gameSaves/0A1B2C3D_auto'), gs({ slot: 'auto', sram: 'H4sI' }))));
  await t('game save: read own', assertSucceeds(getDoc(doc(A, 'users/alice/gameSaves/0A1B2C3D_1'))));
  await t('game save: list own', assertSucceeds(getDocs(query(collection(A, 'users/alice/gameSaves'), where('key', '==', '0A1B2C3D'), limit(4)))));
  await t("game save: bob reads alice's denied", assertFails(getDoc(doc(B, 'users/alice/gameSaves/0A1B2C3D_1'))));
  await t("game save: bob lists alice's denied", assertFails(getDocs(query(collection(B, 'users/alice/gameSaves'), limit(4)))));
  await t("game save: bob writes alice's denied", assertFails(setDoc(doc(B, 'users/alice/gameSaves/0A1B2C3D_2'), gs({ slot: '2' }))));
  await t('game save: too big denied', assertFails(setDoc(doc(A, 'users/alice/gameSaves/0A1B2C3D_2'), gs({ slot: '2', state: 'x'.repeat(700001) }))));
  await t('game save: id must match denied', assertFails(setDoc(doc(A, 'users/alice/gameSaves/0A1B2C3D_3'), gs({ slot: '2' }))));
  await t('game save: slot 4 denied', assertFails(setDoc(doc(A, 'users/alice/gameSaves/0A1B2C3D_4'), gs({ slot: '4' }))));
  await t('game save: delete own', assertSucceeds(deleteDoc(doc(A, 'users/alice/gameSaves/0A1B2C3D_1'))));
}

console.log(`\n${n - bad}/${n} passed`);
await env.cleanup();
process.exit(bad ? 1 : 0);
