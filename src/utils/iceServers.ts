import { auth } from '../firebaseConfig';

/**
 * ICE servers for WebRTC calls. Always Cloudflare's free STUN; plus short-lived TURN
 * credentials from our Worker (VITE_TURN_ENDPOINT) when it's configured. TURN only
 * matters when both phones sit behind strict NATs (most mobile carriers); without it
 * many calls can't connect, so a TURN failure is logged and kept for "فحص النظام".
 */
const STUN: RTCIceServer = { urls: 'stun:stun.cloudflare.com:3478' };
const CACHE_MS = 10 * 60 * 1000;

let cached: { at: number; servers: RTCIceServer[] } | null = null;
let inflight: Promise<RTCIceServer[]> | null = null;

/** Accepts the Worker's bare URL too: "https://x.workers.dev" → "https://x.workers.dev/{path}". */
function workerUrl(raw: string | undefined, path: string): string {
  const v = (raw || '').trim();
  if (!v) return '';
  try {
    const u = new URL(v);
    if (u.pathname === '/' || u.pathname === '') u.pathname = `/${path}`;
    return u.toString();
  } catch {
    return v;
  }
}

export const TURN_ENDPOINT = workerUrl(import.meta.env.VITE_TURN_ENDPOINT as string | undefined, 'turn');

export interface TurnResult {
  ok: boolean;
  /** HTTP status, 0 = network/CORS failure, -1 = not attempted. */
  status: number;
  servers: RTCIceServer[];
  error: string | null;
  at: number;
}

/** Last TURN attempt (for the system check). */
export let lastTurnResult: TurnResult | null = null;

export async function fetchTurn(): Promise<TurnResult> {
  const done = (r: Omit<TurnResult, 'at'>): TurnResult => {
    const res = { ...r, at: Date.now() };
    lastTurnResult = res;
    if (!res.ok) console.warn('[calls] TURN failed:', res.status, res.error);
    return res;
  };
  if (!TURN_ENDPOINT) {
    return done({ ok: false, status: -1, servers: [], error: 'VITE_TURN_ENDPOINT مو موجود بالنسخة' });
  }
  const user = auth.currentUser;
  if (!user) return done({ ok: false, status: -1, servers: [], error: 'مو مسجل دخول' });
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 6000);
  try {
    const token = await user.getIdToken();
    const res = await fetch(TURN_ENDPOINT, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: '{}',
      signal: ctrl.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      return done({ ok: false, status: res.status, servers: [], error: text.slice(0, 200) || res.statusText });
    }
    let json: { iceServers?: RTCIceServer[] | RTCIceServer; turnError?: string } = {};
    try {
      json = JSON.parse(text);
    } catch {
      return done({ ok: false, status: res.status, servers: [], error: 'الرد مو JSON' });
    }
    const list = Array.isArray(json.iceServers) ? json.iceServers : json.iceServers ? [json.iceServers] : [];
    const servers = list.filter((s) => s && s.urls);
    const hasTurn = servers.some((s) =>
      (Array.isArray(s.urls) ? s.urls : [s.urls]).some((u) => /^turns?:/.test(u))
    );
    if (!hasTurn) {
      return done({ ok: false, status: res.status, servers, error: `الـ Worker رجّع بدون TURN${json.turnError ? `: ${json.turnError}` : ' (أسرار TURN ناقصة؟)'}` });
    }
    return done({ ok: true, status: res.status, servers, error: null });
  } catch (err) {
    const aborted = err instanceof DOMException && err.name === 'AbortError';
    return done({
      ok: false,
      status: 0,
      servers: [],
      error: aborted ? 'انتهى الوقت (٦ ثواني)' : `ما وصل الطلب (CORS أو الشبكة): ${String((err as Error)?.message || err)}`,
    });
  } finally {
    window.clearTimeout(timer);
  }
}

export async function getIceServers(opts: { fresh?: boolean } = {}): Promise<RTCIceServer[]> {
  if (!opts.fresh && cached && Date.now() - cached.at < CACHE_MS) return cached.servers;
  if (!inflight) {
    inflight = fetchTurn()
      .then((r) => {
        const extra = r.servers.filter((s) => s !== STUN);
        const servers = [STUN, ...extra];
        // Only cache a good TURN answer; a failure is retried on the next call.
        if (r.ok) cached = { at: Date.now(), servers };
        return servers;
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}
