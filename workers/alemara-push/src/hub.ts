/**
 * Hub — one Durable Object ("family") that every open app connects to with a WebSocket.
 *
 * It carries what must be fast and doesn't need keeping, so none of it touches Firestore:
 *   - calls:  ring / answer / ICE candidates / decline / end            (call:*)
 *   - majlis: who's inside (join / leave / mute) and each pair's offer, answer, candidates (mj:*)
 *   - who's online right now                                            (online)
 *   - «يكتب…»                                                           (typing)
 *   - which chat each member has open                                   (view)
 *   - «قرأ الرسالة»: how far each member has read each chat               (read)
 *   - one-vs-one game shots (SE2D): kept per match so a phone can catch up (g:*)
 *   - live race-game state (Colorize: rows left, attacks): passed on, not kept (g:rel)
 *   - the diwaniya's lights, switched off by the bot («طفّ النور») for 30 minutes at most (lights)
 *
 * Free-plan friendly: SQLite-backed class, the WebSocket Hibernation API (an idle hub isn't billed),
 * and "ping"→"pong" answered by Cloudflare itself without waking the hub.
 * Who is who comes from the Worker, which checked the Firebase ID token before handing the socket over.
 */
import { DurableObject } from 'cloudflare:workers';

interface Majlis {
  session: string;
  name: string;
  avatarKey: string;
  muted: boolean;
  joinedAt: number;
}

interface Att {
  uid: string;
  name: string;
  mj?: Majlis;
  /** The chat this member has on screen (the same url a chat push carries), or none. */
  view?: string;
}

interface Ring {
  callId: string;
  from: string;
  at: number;
  msg: Record<string, unknown>;
}

type Msg = Record<string, unknown> & { t?: unknown; to?: unknown };

/** How far a member has read one chat: m = createdAt (ms) of the newest message seen, w = when. */
interface ReadMark {
  m: number;
  w: number;
}
type ReadMap = Record<string, ReadMark>;

const GROUP_THREAD = 'group';
const THREAD_MAX = 160;
const READ_KEEP_MS = 90 * 24 * 3600 * 1000;
/** A private chat id is the two uids sorted and joined by "_" — only those two may use it. */
const threadPeer = (thread: string, uid: string): string | null => {
  if (thread.startsWith(`${uid}_`)) return thread.slice(uid.length + 1) || null;
  if (thread.endsWith(`_${uid}`)) return thread.slice(0, thread.length - uid.length - 1) || null;
  return null;
};

/** A match's shots (one-vs-one games), kept so a phone that comes back can catch up. */
interface GameLog {
  players: [string, string];
  shots: unknown[];
  at: number;
}
const GAME_KEEP_MS = 12 * 3600 * 1000;
const GAME_MAX_SHOTS = 400;
const isGameId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(v);

/** A ring is kept this long for a phone that opens the app from the push. */
const RING_KEEP_MS = 45_000;
const MAJLIS_MAX = 6;
const MAX_MSG = 64 * 1024;

const isUid = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(v);

/** Lights off until `until` (ms); they come back on by themselves after this long. */
interface Lights {
  until: number;
  by: string;
}
const LIGHTS_OFF_MS = 30 * 60_000;

export class Hub extends DurableObject {
  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env as never);
    // Keep-alive pings are answered here without waking the object (no duration billed).
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  async fetch(req: Request): Promise<Response> {
    // Internal (only the Worker can reach this object): who's online now.
    if (req.headers.get('X-Internal') === '1' && new URL(req.url).pathname === '/online') {
      return new Response(JSON.stringify({ online: this.online() }), { headers: { 'Content-Type': 'application/json' } });
    }
    // Internal: the bot switches the diwaniya's lights for everyone (only the Worker can call this).
    if (req.headers.get('X-Internal') === '1' && new URL(req.url).pathname === '/lights' && req.method === 'POST') {
      const b = (await req.json().catch(() => null)) as { off?: unknown; by?: unknown } | null;
      const lights: Lights = b?.off === true ? { until: Date.now() + LIGHTS_OFF_MS, by: String(b?.by || '').slice(0, 60) } : { until: 0, by: String(b?.by || '').slice(0, 60) };
      await this.ctx.storage.put('lights', lights);
      this.broadcast({ t: 'lights', ...lights });
      return new Response(JSON.stringify({ ok: true, ...lights }), { headers: { 'Content-Type': 'application/json' } });
    }
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('websocket only', { status: 426 });
    const uid = req.headers.get('X-Hub-Uid') || '';
    let name = '';
    try {
      name = decodeURIComponent(req.headers.get('X-Hub-Name') || '').slice(0, 60);
    } catch {
      // keep it empty
    }
    if (!isUid(uid)) return new Response('who', { status: 400 });

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server, [uid]);
    server.serializeAttachment({ uid, name } satisfies Att);

    const rings = (await this.pendingRings(uid)).map((r) => ({ ...r.msg, queued: true }));
    const reads = await this.readsFor(uid);
    const lit = await this.ctx.storage.get<Lights>('lights');
    const lights = lit && lit.until > Date.now() ? lit : null;
    server.send(JSON.stringify({ t: 'hello', uid, online: this.online(), majlis: this.majlis(), views: this.views(), reads, rings, lights }));
    this.broadcast({ t: 'online', uids: this.online() }, server);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer) {
    if (typeof data !== 'string' || data.length > MAX_MSG) return;
    let m: Msg;
    try {
      m = JSON.parse(data) as Msg;
    } catch {
      return;
    }
    const me = ws.deserializeAttachment() as Att | null;
    if (!me || typeof m.t !== 'string') return;
    const t = m.t;

    /* ---- majlis room ---- */
    if (t === 'mj:join') {
      const inside = this.majlis();
      if (!inside.some((p) => p.uid === me.uid) && inside.length >= MAJLIS_MAX) {
        ws.send(JSON.stringify({ t: 'mj:full' }));
        return;
      }
      const session = typeof m.session === 'string' ? m.session.slice(0, 80) : '';
      if (!session) return;
      // One seat per member: an older socket of mine leaves the room.
      for (const s of this.ctx.getWebSockets(me.uid)) {
        const a = s.deserializeAttachment() as Att | null;
        if (s !== ws && a?.mj) {
          delete a.mj;
          s.serializeAttachment(a);
        }
      }
      me.mj = {
        session,
        name: String(m.name || me.name).slice(0, 60),
        avatarKey: String(m.avatarKey || '').slice(0, 128),
        muted: Boolean(m.muted),
        joinedAt: Date.now(),
      };
      ws.serializeAttachment(me);
      this.broadcastMajlis();
      return;
    }
    if (t === 'mj:leave') {
      if (me.mj) {
        delete me.mj;
        ws.serializeAttachment(me);
        this.broadcastMajlis();
      }
      return;
    }
    if (t === 'mj:mute') {
      if (me.mj) {
        me.mj.muted = Boolean(m.muted);
        ws.serializeAttachment(me);
        this.broadcastMajlis();
      }
      return;
    }

    /* ---- which chat is on screen: kept on the socket, told to everyone else ---- */
    if (t === 'view') {
      const v = typeof m.v === 'string' && m.v.startsWith('/') ? m.v.slice(0, 200) : '';
      if (v) me.view = v;
      else delete me.view;
      ws.serializeAttachment(me);
      this.broadcast({ t: 'view', uid: me.uid, v }, ws);
      return;
    }

    /* ---- «قرأ الرسالة»: kept here (not in Firestore), told to the chat's other members ---- */
    if (t === 'read') {
      const thread = typeof m.thread === 'string' ? m.thread.slice(0, THREAD_MAX) : '';
      const at = typeof m.m === 'number' && Number.isFinite(m.m) ? Math.floor(m.m) : 0;
      if (!thread || at <= 0 || at > Date.now() + 3600_000) return;
      const peer = thread === GROUP_THREAD ? null : threadPeer(thread, me.uid);
      if (thread !== GROUP_THREAD && !peer) return; // not my chat
      const key = `rd:${me.uid}`;
      const mine = (await this.ctx.storage.get<ReadMap>(key)) || {};
      const prev = mine[thread];
      if (prev && prev.m >= at) return; // already at or past this message
      const mark: ReadMark = { m: at, w: Date.now() };
      mine[thread] = mark;
      // Drop chats nobody has touched for a long while, so the record stays small.
      for (const [k, v] of Object.entries(mine)) if (Date.now() - v.w > READ_KEEP_MS) delete mine[k];
      await this.ctx.storage.put(key, mine);
      const out = JSON.stringify({ t: 'read', uid: me.uid, thread, m: mark.m, w: mark.w });
      const targets = peer ? this.ctx.getWebSockets(peer) : this.sockets(ws);
      for (const s of targets) {
        if (s === ws || s.readyState !== WebSocket.OPEN) continue;
        try {
          s.send(out);
        } catch {
          // ignore
        }
      }
      // My other devices learn it too (their unread badge).
      for (const s of this.ctx.getWebSockets(me.uid)) {
        if (s === ws || s.readyState !== WebSocket.OPEN) continue;
        try {
          s.send(out);
        } catch {
          // ignore
        }
      }
      return;
    }

    /* ---- المبخرة: someone is holding the incense burner (on) or let go (off); to everyone else, nothing kept ---- */
    if (t === 'bkh') {
      this.broadcast({ t: 'bkh', from: me.uid, on: m.on === true }, ws);
      return;
    }

    /* ---- «يكتب…»: to everyone else ---- */
    if (t === 'typing') {
      // What he is doing: typing, recording a voice note, or sending a file (with how far it got).
      // A tiny blurred preview of a photo/clip goes along in the group only (never a private chat's).
      const targetId = String(m.targetId || '').slice(0, 160);
      const act = typeof m.act === 'string' && ['type', 'rec', 'image', 'video', 'voice', 'file'].includes(m.act) ? m.act : 'type';
      const out: Record<string, unknown> = { t: 'typing', from: me.uid, name: me.name, targetId, isTyping: Boolean(m.isTyping), act };
      if (typeof m.pct === 'number' && Number.isFinite(m.pct)) out.pct = Math.max(0, Math.min(100, Math.round(m.pct)));
      if (targetId === 'group' && typeof m.thumb === 'string' && m.thumb.startsWith('data:image/') && m.thumb.length <= 4000) out.thumb = m.thumb;
      this.broadcast(out, ws);
      return;
    }

    /* ---- one-vs-one games: the match's shots ---- */
    if (t === 'g:shot' || t === 'g:sync') {
      await this.gameMsg(ws, me, m);
      return;
    }
    // g:rel {gid, to, d}: a small live state passed to the other player as it is (nothing kept;
    // every message carries the whole state, so a lost one is made up by the next).
    if (t === 'g:rel') {
      if (!isGameId(m.gid) || !isUid(m.to) || m.to === me.uid || !m.d || typeof m.d !== 'object' || JSON.stringify(m.d).length > 300) return;
      const out = JSON.stringify({ t: 'g:rel', gid: m.gid, d: m.d, from: me.uid });
      for (const s of this.ctx.getWebSockets(m.to)) {
        try {
          s.send(out);
        } catch {
          // closed under us
        }
      }
      return;
    }

    /* ---- relayed to one member: calls and majlis pairs ---- */
    if (!(t.startsWith('call:') || t.startsWith('mj:')) || !isUid(m.to)) return;
    const to = m.to;
    const out = { ...m, from: me.uid, fromName: me.name };
    delete (out as Msg).to;
    const text = JSON.stringify(out);

    const callId = typeof m.callId === 'string' ? m.callId.slice(0, 80) : '';
    if (t === 'call:ring' && callId) {
      // Kept for a phone whose socket is gone or half-dead: it gets the ring when the app opens.
      await this.keepRing(to, { callId, from: me.uid, at: Date.now(), msg: out });
    } else if (callId && (t === 'call:end' || t === 'call:answer' || t === 'call:decline')) {
      await this.dropRing(to, callId);
      await this.dropRing(me.uid, callId);
    }

    let delivered = 0;
    for (const s of this.ctx.getWebSockets(to)) {
      if (s === ws) continue;
      try {
        s.send(text);
        delivered += 1;
      } catch {
        // closed under us
      }
    }
    if (t === 'call:ring') ws.send(JSON.stringify({ t: 'call:sent', callId, delivered }));
  }

  async webSocketClose(ws: WebSocket, code: number) {
    this.gone(ws);
    try {
      ws.close(code === 1005 ? 1000 : code, 'bye');
    } catch {
      // already closed
    }
  }

  async webSocketError(ws: WebSocket) {
    this.gone(ws);
  }

  /* ---------------- helpers ---------------- */

  private gone(ws: WebSocket) {
    const a = ws.deserializeAttachment() as Att | null;
    this.broadcast({ t: 'online', uids: this.online(ws) }, ws);
    if (a?.mj) this.broadcastMajlis(ws);
  }

  private sockets(except?: WebSocket) {
    return this.ctx.getWebSockets().filter((s) => s !== except && s.readyState === WebSocket.OPEN);
  }

  private online(except?: WebSocket): string[] {
    const set = new Set<string>();
    for (const s of this.sockets(except)) {
      const a = s.deserializeAttachment() as Att | null;
      if (a) set.add(a.uid);
    }
    return [...set];
  }

  /** Everyone's read marks for the group and for the private chats this member is in. */
  private async readsFor(uid: string): Promise<Record<string, ReadMap>> {
    const out: Record<string, ReadMap> = {};
    const all = await this.ctx.storage.list<ReadMap>({ prefix: 'rd:' });
    for (const [key, map] of all) {
      const who = key.slice(3);
      for (const [thread, mark] of Object.entries(map)) {
        if (thread !== GROUP_THREAD && who !== uid && threadPeer(thread, uid) !== who) continue;
        if (thread !== GROUP_THREAD && who === uid && !threadPeer(thread, uid)) continue;
        (out[thread] ||= {})[who] = mark;
      }
    }
    return out;
  }

  private views(except?: WebSocket): Record<string, string> {
    const out: Record<string, string> = {};
    for (const s of this.sockets(except)) {
      const a = s.deserializeAttachment() as Att | null;
      if (a?.view) out[a.uid] = a.view;
    }
    return out;
  }

  private majlis(except?: WebSocket) {
    const byUid = new Map<string, Majlis & { uid: string }>();
    for (const s of this.sockets(except)) {
      const a = s.deserializeAttachment() as Att | null;
      if (!a?.mj) continue;
      const prev = byUid.get(a.uid);
      if (!prev || prev.joinedAt < a.mj.joinedAt) byUid.set(a.uid, { uid: a.uid, ...a.mj });
    }
    return [...byUid.values()].sort((x, y) => x.joinedAt - y.joinedAt);
  }

  private broadcast(m: unknown, except?: WebSocket) {
    const text = JSON.stringify(m);
    for (const s of this.sockets(except)) {
      try {
        s.send(text);
      } catch {
        // ignore
      }
    }
  }

  private broadcastMajlis(except?: WebSocket) {
    this.broadcast({ t: 'mj:state', list: this.majlis(except) }, except);
  }

  /**
   * g:sync {gid}             → g:log {gid, shots}          (the whole list, to me)
   * g:shot {gid, to, n, s}   → g:ok to me, g:shot to him   (only if n is the next number;
   *                            otherwise g:log so I catch up)
   * The first shot of a match sets its two players; nobody else can read or add to it.
   */
  private async gameMsg(ws: WebSocket, me: Att, m: Msg) {
    if (!isGameId(m.gid)) return;
    const gid = m.gid;
    const key = `gm:${gid}`;
    let rec = await this.ctx.storage.get<GameLog>(key);
    if (rec && !rec.players.includes(me.uid)) return;
    const reply = (shots: unknown[]) => {
      try {
        ws.send(JSON.stringify({ t: 'g:log', gid, shots }));
      } catch {
        // gone
      }
    };
    if (m.t === 'g:sync') {
      reply(rec?.shots || []);
      return;
    }
    const to = m.to;
    const n = m.n;
    const shot = m.s;
    if (!isUid(to) || to === me.uid || (rec && !rec.players.includes(to))) return;
    if (typeof n !== 'number' || !shot || typeof shot !== 'object' || JSON.stringify(shot).length > 200) return;
    if (!rec) {
      await this.sweepGames();
      rec = { players: [me.uid, to], shots: [], at: Date.now() };
    }
    if (n !== rec.shots.length || rec.shots.length >= GAME_MAX_SHOTS) {
      reply(rec.shots);
      return;
    }
    rec.shots.push(shot);
    rec.at = Date.now();
    await this.ctx.storage.put(key, rec);
    try {
      ws.send(JSON.stringify({ t: 'g:ok', gid, n }));
    } catch {
      // gone
    }
    const out = JSON.stringify({ t: 'g:shot', gid, n, s: shot, from: me.uid });
    for (const s of [...this.ctx.getWebSockets(to), ...this.ctx.getWebSockets(me.uid)]) {
      if (s === ws) continue;
      try {
        s.send(out);
      } catch {
        // closed under us
      }
    }
  }

  /** Old matches' shots go (checked when a new match starts). */
  private async sweepGames() {
    const all = await this.ctx.storage.list<GameLog>({ prefix: 'gm:' });
    const old = [...all].filter(([, v]) => !v || Date.now() - v.at > GAME_KEEP_MS).map(([k]) => k);
    if (old.length) await this.ctx.storage.delete(old);
  }

  private async pendingRings(uid: string): Promise<Ring[]> {
    const list = ((await this.ctx.storage.get<Ring[]>(`ring:${uid}`)) || []).filter((r) => Date.now() - r.at < RING_KEEP_MS);
    return list;
  }

  private async keepRing(uid: string, ring: Ring) {
    const list = (await this.pendingRings(uid)).filter((r) => r.callId !== ring.callId).slice(-2);
    list.push(ring);
    await this.ctx.storage.put(`ring:${uid}`, list);
  }

  private async dropRing(uid: string, callId: string) {
    const all = (await this.ctx.storage.get<Ring[]>(`ring:${uid}`)) || [];
    if (all.length === 0) return;
    const left = all.filter((r) => r.callId !== callId && Date.now() - r.at < RING_KEEP_MS);
    if (left.length) await this.ctx.storage.put(`ring:${uid}`, left);
    else await this.ctx.storage.delete(`ring:${uid}`);
  }
}
