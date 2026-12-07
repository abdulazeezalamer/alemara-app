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

async function connect() {
  if (!wanted || status !== 'off') return;
  const base = hubUrl();
  if (!base) return;
  setStatus('connecting');
  let token: string | null = null;
  try {
    token = await tokenGetter();
  } catch {
    token = null;
  }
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
      views.clear();
      const vs = m.views as Record<string, unknown> | undefined;
      if (vs && typeof vs === 'object') {
        for (const [u, v] of Object.entries(vs)) if (typeof v === 'string' && v) views.set(u, v);
      }
      setStatus('open');
      if (myView) hubSend({ t: 'view', v: myView });
    }
    if (m.t === 'view' && typeof m.uid === 'string') {
      if (typeof m.v === 'string' && m.v) views.set(m.uid, m.v);
      else views.delete(m.uid);
    }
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

/** While a call or the majlis is on, the line stays open even with the app in the background. */
const holds = new Set<string>();
let hideTimer = 0;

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
