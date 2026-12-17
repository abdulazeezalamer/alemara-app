import { useSyncExternalStore } from 'react';
import { hubSend, onHub, onHubStatus, hubStatus } from '../../realtime/hub';
import { sendPush } from '../../utils/push';
import type { Action, GameState, PlayerView } from './engine';
import type { TableView } from '../../../workers/alemara-push/src/hand/table';

export type { TableView };

/**
 * طاولة الهاند أونلاين: كلها عن طريق الـ Hub (hd:*)، صفر Firebase.
 * الـ Hub يوزّع ويحكّم، والجوال يرسل حركته ويستقبل نسخته من الطاولة (ورق الباقين مخفي).
 */

export const QUICK_PHRASES = [
  'السلام عليكم',
  'يا هلا والله',
  'بسرعة الله يرضى عليك',
  'هنّد يا رجال!',
  'عطني ورقة زينة 😅',
  'الله لا يهينك',
  'ما عندك سالفة 😂',
  'الحين أهنّد عليكم',
  'زين زين',
  'خلها علي',
  'حظ أوفر',
  'مبروك عليك',
  // بصوت (١٧ ديسمبر): الأرقام ثابتة، أي جديدة تنضاف آخر القائمة
  'استعجل يا ولد',
  'أوخذ يا ماخوذ',
];

interface Snap {
  view: TableView | null;
  /** متى وصلت (عشان الوقت الباقي) */
  at: number;
  /** فيه طاولة شغالة لغيري (ما أقدر أفتح) */
  busy: { host: string; phase: string } | null;
  err: { msg: string; at: number } | null;
  /** آخر عبارة سريعة */
  say: { from: string; k: number; text?: string; at: number } | null;
  loaded: boolean;
}

let snap: Snap = { view: null, at: 0, busy: null, err: null, say: null, loaded: false };
const subs = new Set<() => void>();
const set = (p: Partial<Snap>) => {
  snap = { ...snap, ...p };
  subs.forEach((f) => f());
};

let started = false;
export function handOnlineStart() {
  if (started) return;
  started = true;
  onHub('hd:state', (m) => set({ view: m.v as TableView, at: Date.now(), busy: null, loaded: true }));
  onHub('hd:none', (m) => set({ view: null, busy: (m.busy as Snap['busy']) || null, loaded: true }));
  onHub('hd:closed', (m) => {
    if (m.ended && snap.view && snap.view.id === m.id && snap.view.phase === 'play') set({ err: { msg: 'الطاولة انتهت', at: Date.now() } });
    if (!snap.view || snap.view.id === m.id) set({ view: null });
    refresh();
  });
  onHub('hd:invite', () => refresh());
  onHub('hd:err', (m) => set({ err: { msg: String(m.msg || 'صار خطأ'), at: Date.now() } }));
  onHub('hd:say', (m) => set({ say: { from: String(m.from), k: Number(m.k), text: typeof m.text === 'string' ? m.text : '', at: Date.now() } }));
  onHubStatus((s) => {
    if (s === 'open') refresh();
  });
  if (hubStatus() === 'open') refresh();
}

export function refresh() {
  hubSend({ t: 'hd:get' });
}

export function useHandOnline(): Snap {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => snap
  );
}

export interface Pick {
  uid: string;
  name: string;
  avatarKey: string;
}

export function openTable(me: Pick, players: 2 | 4, others: Array<Pick | null>, level: 'easy' | 'mid' | 'hard' = 'mid'): boolean {
  const ok = hubSend({ t: 'hd:open', players, others, level, name: me.name, avatarKey: me.avatarKey });
  if (!ok) {
    set({ err: { msg: 'الخط مقطوع، جرّب بعد شوي', at: Date.now() } });
    return false;
  }
  return true;
}

/** إشعار الدعوة (بعد ما الـ Hub يفتح الطاولة ونعرف رقمها) */
export function pushInvites(v: TableView, meName: string) {
  const to = v.seats.filter((s) => s.status === 'invited' && s.uid).map((s) => s.uid as string);
  if (!to.length) return;
  sendPush({
    type: 'game',
    title: 'طاولة هاند 🃏',
    body: `${meName} يعزمك على طاولة هاند، تقبل؟`,
    url: `/?tab=games&hand=${v.id}`,
    targets: to,
    tag: `hand-${v.id}`,
  });
}

export const answer = (id: string, yes: boolean) => hubSend({ t: 'hd:answer', id, yes });
export const startTable = (id: string) => hubSend({ t: 'hd:start', id });
/** الانتظار (أربعة): انتقل لكرسي فاضي (المضيف ينقل غيره بـ who)، اطلب تبديل، رد، قرعة */
export const moveSeat = (id: string, to: number, who?: string) => hubSend({ t: 'hd:seat', id, to, who });
export const requestSwap = (id: string, to: number) => hubSend({ t: 'hd:swap', id, to });
export const answerSwap = (id: string, from: string, yes: boolean) => hubSend({ t: 'hd:swapAns', id, from, yes });
export const shuffleSeats = (id: string) => hubSend({ t: 'hd:shuffle', id });
export const sendAct = (id: string, a: Action) => hubSend({ t: 'hd:act', id, a });
export const leaveTable = (id: string) => hubSend({ t: 'hd:leave', id });
/** صاحب الطاولة ينهيها عند الكل (بدون نقاط) */
export const endTable = (id: string) => hubSend({ t: 'hd:end', id });
export const say = (id: string, k: number, text?: string) => hubSend({ t: 'hd:say', id, k, text: text ? text.slice(0, 80) : undefined });

/** نسخة الطاولة → شكل اللعبة اللي تفهمه الشاشة (ورق الباقين أماكن فاضية) */
export function viewToState(v: PlayerView): GameState {
  const { me: _me, stockCount, seats, ...rest } = v;
  return {
    ...rest,
    v: 1,
    seed: 0,
    stock: Array(stockCount).fill(-1),
    seats: seats.map((s) => ({ name: s.name, uid: s.uid, bot: s.bot, opened: s.opened, hand: s.hand ?? Array(s.count).fill(-1) })),
  } as GameState;
}

/** أنا معزوم على طاولة الحين وما رديت؟ */
export function pendingInvite(v: TableView | null, uid: string): TableView | null {
  if (!v || v.phase !== 'lobby') return null;
  const s = v.seats.find((x) => x.uid === uid);
  if (!s || s.status !== 'invited') return null;
  return Date.now() - v.createdAt < 75_000 ? v : null;
}
