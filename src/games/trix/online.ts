import { useSyncExternalStore } from 'react';
import { hubSend, onHub, onHubStatus, hubStatus } from '../../realtime/hub';
import { sendPush } from '../../utils/push';
import type { Action, GameState, PlayerView } from './engine';
import type { TableView } from '../../../workers/alemara-push/src/trix/table';

export type { TableView };

/**
 * طاولة التركس أونلاين: كلها عن طريق الـ Hub (tx:*)، صفر Firebase.
 * العبارات الجاهزة نفسها حق الهاند (نفس الأرقام ونفس الأصوات).
 */

interface Snap {
  view: TableView | null;
  at: number;
  busy: { host: string; phase: string } | null;
  err: { msg: string; at: number } | null;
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
export function trixOnlineStart() {
  if (started) return;
  started = true;
  onHub('tx:state', (m) => set({ view: m.v as TableView, at: Date.now(), busy: null, loaded: true }));
  onHub('tx:none', (m) => set({ view: null, busy: (m.busy as Snap['busy']) || null, loaded: true }));
  onHub('tx:closed', (m) => {
    if (m.ended && snap.view && snap.view.id === m.id && snap.view.phase === 'play') set({ err: { msg: 'الطاولة انتهت', at: Date.now() } });
    if (!snap.view || snap.view.id === m.id) set({ view: null });
    refresh();
  });
  onHub('tx:invite', () => refresh());
  onHub('tx:err', (m) => set({ err: { msg: String(m.msg || 'صار خطأ'), at: Date.now() } }));
  onHub('tx:say', (m) => set({ say: { from: String(m.from), k: Number(m.k), text: typeof m.text === 'string' ? m.text : '', at: Date.now() } }));
  onHubStatus((s) => {
    if (s === 'open') refresh();
  });
  if (hubStatus() === 'open') refresh();
}

export function refresh() {
  hubSend({ t: 'tx:get' });
}

export function useTrixOnline(): Snap {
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

export function openTable(me: Pick, teams: boolean, others: Array<Pick | null>, level: 'easy' | 'mid' | 'hard' = 'mid'): boolean {
  const ok = hubSend({ t: 'tx:open', teams, others, level, name: me.name, avatarKey: me.avatarKey });
  if (!ok) {
    set({ err: { msg: 'الخط مقطوع، جرّب بعد شوي', at: Date.now() } });
    return false;
  }
  return true;
}

export function pushInvites(v: TableView, meName: string) {
  const to = v.seats.filter((s) => s.status === 'invited' && s.uid).map((s) => s.uid as string);
  if (!to.length) return;
  sendPush({
    type: 'game',
    title: 'طاولة تركس 🃏',
    body: `${meName} يعزمك على طاولة تركس، تقبل؟`,
    url: `/?tab=games&trix=${v.id}`,
    targets: to,
    tag: `trix-${v.id}`,
  });
}

export const answer = (id: string, yes: boolean) => hubSend({ t: 'tx:answer', id, yes });
export const startTable = (id: string) => hubSend({ t: 'tx:start', id });
export const moveSeat = (id: string, to: number, who?: string) => hubSend({ t: 'tx:seat', id, to, who });
export const requestSwap = (id: string, to: number) => hubSend({ t: 'tx:swap', id, to });
export const answerSwap = (id: string, from: string, yes: boolean) => hubSend({ t: 'tx:swapAns', id, from, yes });
export const shuffleSeats = (id: string) => hubSend({ t: 'tx:shuffle', id });
export const sendAct = (id: string, a: Action) => hubSend({ t: 'tx:act', id, a });
export const leaveTable = (id: string) => hubSend({ t: 'tx:leave', id });
export const endTable = (id: string) => hubSend({ t: 'tx:end', id });
export const say = (id: string, k: number, text?: string) => hubSend({ t: 'tx:say', id, k, text: text ? text.slice(0, 80) : undefined });

/** نسخة الطاولة → شكل اللعبة اللي تفهمه الشاشة (ورق الباقين أماكن فاضية -1) */
export function viewToState(v: PlayerView): GameState {
  const { me, hand, counts, ...rest } = v;
  return {
    ...rest,
    seed: 0,
    hands: counts.map((n, i) => (i === me ? hand.slice() : Array(n).fill(-1))),
  } as GameState;
}

export function pendingInvite(v: TableView | null, uid: string): TableView | null {
  if (!v || v.phase !== 'lobby') return null;
  const s = v.seats.find((x) => x.uid === uid);
  if (!s || s.status !== 'invited') return null;
  return Date.now() - v.createdAt < 75_000 ? v : null;
}
