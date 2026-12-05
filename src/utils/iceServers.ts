import { auth } from '../firebaseConfig';

/**
 * ICE servers for WebRTC calls. Always Cloudflare's free STUN; plus short-lived TURN
 * credentials from our Worker (VITE_TURN_ENDPOINT) when it's configured. TURN only
 * matters when both phones sit behind strict NATs (some mobile carriers); without it
 * most calls still connect through STUN.
 */
const STUN: RTCIceServer = { urls: 'stun:stun.cloudflare.com:3478' };
const CACHE_MS = 10 * 60 * 1000;

let cached: { at: number; servers: RTCIceServer[] } | null = null;
let inflight: Promise<RTCIceServer[]> | null = null;

const TURN_ENDPOINT = (import.meta.env.VITE_TURN_ENDPOINT as string | undefined)?.trim();

async function fetchTurn(): Promise<RTCIceServer[]> {
  if (!TURN_ENDPOINT) return [];
  const user = auth.currentUser;
  if (!user) return [];
  const token = await user.getIdToken();
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 5000);
  try {
    const res = await fetch(TURN_ENDPOINT, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: '{}',
      signal: ctrl.signal,
    });
    if (!res.ok) return [];
    const json = (await res.json()) as { iceServers?: RTCIceServer[] | RTCIceServer };
    const list = Array.isArray(json.iceServers)
      ? json.iceServers
      : json.iceServers
        ? [json.iceServers]
        : [];
    return list.filter((s) => s && s.urls);
  } finally {
    window.clearTimeout(timer);
  }
}

export async function getIceServers(): Promise<RTCIceServer[]> {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.servers;
  if (!inflight) {
    inflight = fetchTurn()
      .catch(() => [] as RTCIceServer[])
      .then((turn) => {
        const servers = [STUN, ...turn];
        // Only cache a successful TURN answer; retry next call otherwise.
        if (turn.length > 0 || !TURN_ENDPOINT) cached = { at: Date.now(), servers };
        return servers;
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}
