import { useSyncExternalStore } from 'react';
import { auth } from '../firebaseConfig';

/**
 * One WebSocket to the Worker's live hub (a Cloudflare Durable Object). It carries calls, the
 * voice majlis and who's online — things that must be quick and don't need keeping, so they
 * cost Firestore nothing. It reconnects by itself (backoff, back to the app, network back) and
 * sends a tiny "ping" every 25 s, so a dead connection is noticed and replaced.
 */
export type HubMsg = { t: string; [k: string]: unknown };
export type HubStatus = 'off' | 'connecting' | 'open';

const PING_MS = 25_000;
const PONG_WAIT_MS = 8_000;
const CONNECT_WAIT_MS = 12_000;

function hubUrl(): string {
  const raw = ((import.meta.env.VITE_HUB_ENDPOINT as string | undefined) || (import.meta.env.VITE_PUSH_ENDPOINT as string | undefined) || '').trim();
  if (!raw) return '';
  try {
    const u = new URL(raw);
    u.protocol = u.protocol === 'http:' ? 'ws:' : 'wss:';
    u.pathname = '/hub';
    u.search = '';
    return u.toString();
  } catch {
    return '';
  }
}

type TokenGetter = () => Promise<string | null>;
const defaultToken: TokenGetter = async () => (auth.currentUser ? auth.currentUser.getIdToken() : null);

let tokenGetter: TokenGetter = defaultToken;
let ws: WebSocket | null = null;
let status: HubStatus = 'off';
let wanted = false;
let attempt = 0;
let retryTimer = 0;
let pingTimer = 0;
let pongTimer = 0;
let myUid = '';
let online: string[] = [];
/** Which chat each online member has on screen (uid -> push url). */
const views = new Map<string, string>();
/** My own open chat, sent again whenever the line (re)opens. */
let myView = '';

/**
 * «قرأ الرسالة»: how far each member has read each chat, kept by the hub (not Firestore).
 * thread -> uid -> { m: createdAt ms of the newest message they saw, w: when they saw it }.
 */
export interface ReadMark {
  m: number;
  w: number;
}
const reads = new Map<string, Map<string, ReadMark>>();
/** What I read while the line was down, sent again when it opens. */
const pendingReads = new Map<string, number>();
let readsVersion = 0;
const readListeners = new Set<() => void>();
const bumpReads = () => {
  readsVersion += 1;
  readListeners.forEach((fn) => fn());
};

function putRead(thread: string, uid: string, mark: ReadMark): boolean {
  let per = reads.get(thread);
  if (!per) reads.set(thread, (per = new Map()));
  const prev = per.get(uid);
  if (prev && prev.m >= mark.m) return false;
  per.set(uid, mark);
  return true;
}

const listeners = new Map<string, Set<(m: HubMsg) => void>>();
const statusListeners = new Set<(s: HubStatus) => void>();
const onlineListeners = new Set<(uids: string[]) => void>();

function setStatus(s: HubStatus) {
  if (status === s) return;
  status = s;
  statusListeners.forEach((fn) => fn(s));
}

function emit(m: HubMsg) {
  listeners.get(m.t)?.forEach((fn) => {
    try {
      fn(m);
    } catch (e) {
      console.warn('[hub] listener failed', m.t, e);
    }
  });
  listeners.get('*')?.forEach((fn) => fn(m));
}

function clearTimers() {
  window.clearTimeout(retryTimer);
  window.clearInterval(pingTimer);
  window.clearTimeout(pongTimer);
}

function scheduleRetry() {
  if (!wanted) return;
  // Hidden and nothing live: wait until the app is back.
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden' && holds.size === 0) return;
  window.clearTimeout(retryTimer);
  const delay = [500, 1500, 3000, 6000, 10000][Math.min(attempt, 4)];
  attempt += 1;
  retryTimer = window.setTimeout(() => void connect(), delay);
}

/** Each connection attempt has its number; an abandoned one that wakes up late does nothing. */
let connectNo = 0;
let connectAt = 0;
let connectTimer = 0;

async function connect() {
  if (!wanted || status !== 'off') return;
  const base = hubUrl();
  if (!base) return;
  const no = ++connectNo;
  connectAt = Date.now();
  setStatus('connecting');
  // A network that swallows everything leaves this hanging with no error: give up and try again.
  window.clearTimeout(connectTimer);
  connectTimer = window.setTimeout(() => {
    if (no !== connectNo || status !== 'connecting') return;
    const sock = ws;
    ws = null;
    connectNo += 1;
    clearTimers();
    try {
      sock?.close();
    } catch {
      // ignore
    }
    setStatus('off');
    scheduleRetry();
  }, CONNECT_WAIT_MS);
  let token: string | null = null;
  try {
    token = await tokenGetter();
  } catch {
    token = null;
  }
  if (no !== connectNo) return;
  if (!wanted) return setStatus('off');
  if (!token) {
    setStatus('off');
    scheduleRetry();
    return;
  }
  let sock: WebSocket;
  try {
    sock = new WebSocket(`${base}?t=${encodeURIComponent(token)}`);
  } catch {
    setStatus('off');
    scheduleRetry();
    return;
  }
  ws = sock;
  sock.onopen = () => {
    if (ws !== sock) return;
    attempt = 0;
    window.clearInterval(pingTimer);
    pingTimer = window.setInterval(() => {
      if (ws !== sock || sock.readyState !== WebSocket.OPEN) return;
      try {
        sock.send('ping');
      } catch {
        // ignore
      }
      window.clearTimeout(pongTimer);
      // No "pong": the connection is dead (common after the phone sleeps). Start a new one.
      pongTimer = window.setTimeout(() => {
        if (ws === sock) sock.close();
      }, PONG_WAIT_MS);
    }, PING_MS);
  };
  sock.onmessage = (e) => {
    if (ws !== sock) return;
    if (e.data === 'pong') {
      window.clearTimeout(pongTimer);
      return;
    }
    let m: HubMsg;
    try {
      m = JSON.parse(String(e.data)) as HubMsg;
    } catch {
      return;
    }
    if (typeof m.t !== 'string') return;
    if (m.t === 'hello') {
      myUid = String(m.uid || '');
      setLights(m.lights);
      views.clear();
      const vs = m.views as Record<string, unknown> | undefined;
      if (vs && typeof vs === 'object') {
        for (const [u, v] of Object.entries(vs)) if (typeof v === 'string' && v) views.set(u, v);
      }
      const rs = m.reads as Record<string, Record<string, ReadMark>> | undefined;
      if (rs && typeof rs === 'object') {
        for (const [thread, per] of Object.entries(rs)) {
          for (const [u, mk] of Object.entries(per || {})) {
            if (mk && typeof mk.m === 'number') putRead(thread, u, { m: mk.m, w: Number(mk.w) || 0 });
          }
        }
        bumpReads();
      }
      setStatus('open');
      if (myView) hubSend({ t: 'view', v: myView });
      for (const [thread, at] of pendingReads) hubSend({ t: 'read', thread, m: at });
      pendingReads.clear();
    }
    if (m.t === 'read' && typeof m.uid === 'string' && typeof m.thread === 'string' && typeof m.m === 'number') {
      if (putRead(m.thread, m.uid, { m: m.m, w: Number(m.w) || 0 })) bumpReads();
    }
    if (m.t === 'view' && typeof m.uid === 'string') {
      if (typeof m.v === 'string' && m.v) views.set(m.uid, m.v);
      else views.delete(m.uid);
    }
    if (m.t === 'lights') setLights(m);
    if (Array.isArray(m.online)) setOnline(m.online as string[]);
    if (m.t === 'online' && Array.isArray(m.uids)) setOnline(m.uids as string[]);
    emit(m);
  };
  const dropped = () => {
    if (ws !== sock) return;
    ws = null;
    clearTimers();
    setStatus('off');
    setOnline(myUid ? [myUid] : []);
    scheduleRetry();
  };
  sock.onclose = dropped;
  sock.onerror = () => {
    try {
      sock.close();
    } catch {
      // ignore
    }
    dropped();
  };
}

function setOnline(uids: string[]) {
  online = [...new Set(uids.filter((u) => typeof u === 'string'))];
  for (const u of [...views.keys()]) if (!online.includes(u)) views.delete(u);
  onlineListeners.forEach((fn) => fn(online));
}

function poke() {
  if (!wanted) return;
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden' && holds.size === 0 && status === 'off') return;
  if (status === 'open' && ws?.readyState === WebSocket.OPEN) {
    // Back from the background: make sure the line is still alive.
    try {
      ws.send('ping');
    } catch {
      // ignore
    }
    window.clearTimeout(pongTimer);
    const sock = ws;
    pongTimer = window.setTimeout(() => {
      if (ws === sock) sock?.close();
    }, PONG_WAIT_MS);
    return;
  }
  if (status === 'off') {
    attempt = 0;
    window.clearTimeout(retryTimer);
    void connect();
  }
}

/** Drops a dead line at once (its own close can take long without a network) and opens a new one. */
function replaceLine() {
  const sock = ws;
  ws = null;
  connectNo += 1;
  clearTimers();
  try {
    sock?.close();
  } catch {
    // ignore
  }
  setStatus('off');
  attempt = 0;
  void connect();
}

/** A call lost its path: make sure quickly that this line is alive (it usually died with it). */
export function hubCheck() {
  if (!wanted) return;
  if (status === 'connecting') {
    if (Date.now() - connectAt > 6000) replaceLine();
    return;
  }
  if (status === 'off') return poke();
  const sock = ws;
  try {
    sock?.send('ping');
  } catch {
    // ignore
  }
  window.clearTimeout(pongTimer);
  pongTimer = window.setTimeout(() => {
    if (ws === sock) replaceLine();
  }, 3000);
}

/** While a call or the majlis is on, the line stays open even with the app in the background. */
const holds = new Set<string>();
let hideTimer = 0;

/** A call or the majlis is on (the app shouldn't reload itself now). */
export const hubBusy = () => holds.size > 0;

export function hubHold(reason: string, on: boolean) {
  if (on) holds.add(reason);
  else holds.delete(reason);
}

function pause() {
  // App in the background: close the line (shows me offline at once; a call still comes by push).
  if (holds.size > 0 || !ws) return;
  const sock = ws;
  ws = null;
  clearTimers();
  try {
    sock.close(1000, 'hidden');
  } catch {
    // ignore
  }
  setStatus('off');
}

let wired = false;
function wireOnce() {
  if (wired || typeof window === 'undefined') return;
  wired = true;
  document.addEventListener('visibilitychange', () => {
    window.clearTimeout(hideTimer);
    if (document.visibilityState === 'visible') poke();
    else hideTimer = window.setTimeout(pause, 4000);
  });
  window.addEventListener('online', poke);
  window.addEventListener('pageshow', poke);
}

/** Start (and keep) the connection; safe to call again. */
export function hubStart(getToken?: TokenGetter) {
  if (getToken) tokenGetter = getToken;
  wireOnce();
  if (wanted) return poke();
  wanted = true;
  attempt = 0;
  void connect();
}

export function hubStop() {
  wanted = false;
  clearTimers();
  const sock = ws;
  ws = null;
  try {
    sock?.close();
  } catch {
    // ignore
  }
  setStatus('off');
}

export const hubAvailable = () => Boolean(hubUrl());
export const hubStatus = () => status;
export const hubOnline = () => online;

/** Sends now if the line is open; false otherwise. */
export function hubSend(m: HubMsg): boolean {
  if (!ws || ws.readyState !== WebSocket.OPEN || status !== 'open') return false;
  try {
    ws.send(JSON.stringify(m));
    return true;
  } catch {
    return false;
  }
}

/** Tells the others which chat I have open (null when none). Costs nothing in Firestore. */
export function hubReportView(url: string | null) {
  myView = url || '';
  hubSend({ t: 'view', v: myView });
}

/** I have read this chat up to the message created at `at` (ms). Free: no Firestore write. */
export function hubReportRead(thread: string, at: number) {
  if (!thread || !(at > 0) || !myUid) {
    if (thread && at > 0) pendingReads.set(thread, Math.max(pendingReads.get(thread) || 0, at));
    return;
  }
  if (!putRead(thread, myUid, { m: at, w: Date.now() })) return;
  bumpReads();
  if (!hubSend({ t: 'read', thread, m: at })) pendingReads.set(thread, Math.max(pendingReads.get(thread) || 0, at));
}

/** Everyone's read marks for one chat (uid -> mark); `version` changes whenever any of them does. */
export function useHubReads(thread: string | null): { marks: ReadonlyMap<string, ReadMark>; version: number } {
  const version = useSyncExternalStore(
    (fn) => {
      readListeners.add(fn);
      return () => readListeners.delete(fn);
    },
    () => readsVersion
  );
  return { marks: (thread && reads.get(thread)) || EMPTY_READS, version };
}
const EMPTY_READS: ReadonlyMap<string, ReadMark> = new Map();

/** Members who have exactly this chat open right now (a push for it would only annoy them). */
export function hubViewers(url: string): string[] {
  const out: string[] = [];
  for (const [u, v] of views) if (v === url && u !== myUid && online.includes(u)) out.push(u);
  return out;
}

/** Waits (a little) for the line to open. */
export function hubReady(timeoutMs = 6000): Promise<boolean> {
  if (status === 'open') return Promise.resolve(true);
  poke();
  return new Promise((resolve) => {
    const t = window.setTimeout(() => {
      statusListeners.delete(fn);
      resolve(status === 'open');
    }, timeoutMs);
    const fn = (s: HubStatus) => {
      if (s !== 'open') return;
      window.clearTimeout(t);
      statusListeners.delete(fn);
      resolve(true);
    };
    statusListeners.add(fn);
  });
}

export function onHub(type: string, fn: (m: HubMsg) => void): () => void {
  let set = listeners.get(type);
  if (!set) listeners.set(type, (set = new Set()));
  set.add(fn);
  return () => {
    set!.delete(fn);
  };
}

export function onHubStatus(fn: (s: HubStatus) => void): () => void {
  statusListeners.add(fn);
  return () => {
    statusListeners.delete(fn);
  };
}

export function onHubOnline(fn: (uids: string[]) => void): () => void {
  onlineListeners.add(fn);
  fn(online);
  return () => {
    onlineListeners.delete(fn);
  };
}

/* ---- the diwaniya's lights (the bot switches them for everyone: «طفّ النور» / «ولّع») ---- */

let lightsOffUntil = 0;
let lightsBy = '';
const lightsListeners = new Set<() => void>();
let lightsTimer: number | undefined;

function setLights(v: unknown) {
  const l = v as { until?: unknown; by?: unknown } | null | undefined;
  const until = typeof l?.until === 'number' && l.until > Date.now() ? l.until : 0;
  lightsOffUntil = until;
  lightsBy = until && typeof l?.by === 'string' ? l.by : '';
  window.clearTimeout(lightsTimer);
  // Back on by themselves when the time is up (no message needed).
  if (until) lightsTimer = window.setTimeout(() => setLights(null), Math.min(until - Date.now() + 500, 31 * 60_000));
  lightsListeners.forEach((fn) => fn());
}

/** Lights off right now? (and who asked the bot) */
export function useHubLights(): { off: boolean; by: string } {
  const until = useSyncExternalStore(
    (fn) => {
      lightsListeners.add(fn);
      return () => lightsListeners.delete(fn);
    },
    () => lightsOffUntil
  );
  return { off: until > 0, by: lightsBy };
}
