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
 *   - «عدّاد Firebase»: each phone's own Firestore reads/writes by hour and section (use), the admin's charts (use:get)
 *   - «مراقبة الأخطاء»: errors from the phones (err), the admin's list (err:get), the bot's alerts (/err/tick)
 *   - طاولة الهاند: الـ Hub يوزّع ويحكّم ويلعب عن الكمبيوتر (hd:*، والمنبّه alarm())
 *   - طاولة التركس: نفس الشي (tx:*)، والمنبّه واحد للطاولتين (rearm)
 *
 * Free-plan friendly: SQLite-backed class, the WebSocket Hibernation API (an idle hub isn't billed),
 * and "ping"→"pong" answered by Cloudflare itself without waking the hub.
 * Who is who comes from the Worker, which checked the Firebase ID token before handing the socket over.
 */
import { DurableObject } from 'cloudflare:workers';
import * as hand from './hand/table';
import type { Action as HandAction } from './hand/engine';
import * as trix from './trix/table';
import type { Action as TrixAction } from './trix/engine';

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
  /** The Worker said this member is an admin (charts and error list). */
  admin?: boolean;
  mj?: Majlis;
  /** The chat this member has on screen (the same url a chat push carries), or none. */
  view?: string;
  /** صوت طاولة الهاند: الطاولة، والجلسة، والمايك مسكّر */
  hv?: { id: string; session: string; muted: boolean; joinedAt: number };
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

/* ---- «عدّاد Firebase» ---- */
type Pair = [number, number];
/** One Baghdad day: uid → hour ("00"…"23") → section → [reads, writes] */
type UseDay = Record<string, Record<string, Record<string, Pair>>>;
const USE_KEEP_DAYS = 35;
const isHourKey = (v: string) => /^\d{4}-\d{2}-\d{2}T\d{2}$/.test(v);
const isSection = (v: string) => /^[A-Za-z0-9_*/-]{1,60}$/.test(v);
const cleanNum = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(1_000_000, Math.round(v)) : 0);
/** Baghdad (UTC+3, no daylight saving). */
const bgd = (at = Date.now()) => new Date(at + 3 * 3600_000).toISOString();
const dayOf = (at = Date.now()) => bgd(at).slice(0, 10);
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

/* ---- «مراقبة الأخطاء» ---- */
interface ErrRec {
  m: string;
  w: string;
  p: string;
  v: string;
  ua: string;
  /** times, all phones */
  n: number;
  /** first / last time (ms) */
  f: number;
  l: number;
  /** uid → times */
  u: Record<string, number>;
  /** uid → first name */
  nm: Record<string, string>;
  /** the bot already raised the alarm for this one */
  al?: number;
}
const ERR_KEEP_DAYS = 14;
const ERR_KINDS_PER_DAY = 150;
const clipS = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');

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
    // Internal: the Worker's cron (every minute) — new errors to raise now, and the 10am summary.
    if (req.headers.get('X-Internal') === '1' && new URL(req.url).pathname === '/err/tick' && req.method === 'POST') {
      return new Response(JSON.stringify(await this.errTick()), { headers: { 'Content-Type': 'application/json' } });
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
    const admin = req.headers.get('X-Hub-Admin') === '1';

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server, [uid]);
    server.serializeAttachment({ uid, name, admin } satisfies Att);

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

    /* ---- «عدّاد Firebase» and «مراقبة الأخطاء» ---- */
    if (t === 'use') {
      if (await this.keepUse(me, m.d)) this.reply(ws, { t: 'use:ok', id: clipS(m.id, 40) });
      return;
    }
    if (t === 'err') {
      if (await this.keepErrors(me, m.list)) this.reply(ws, { t: 'err:ok', id: clipS(m.id, 40) });
      return;
    }
    if (t === 'use:get') {
      if (me.admin) this.reply(ws, { t: 'use:data', ...(await this.useReport(typeof m.day === 'string' ? m.day : '')) });
      return;
    }
    if (t === 'err:get') {
      if (me.admin) this.reply(ws, { t: 'err:data', list: await this.errList() });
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

    /* ---- طاولة الهاند ---- */
    if (t.startsWith('hd:')) {
      await this.handMsg(ws, me, m);
      return;
    }
    /* ---- طاولة التركس ---- */
    if (t.startsWith('tx:')) {
      await this.trixMsg(ws, me, m);
      return;
    }
    /* ---- صوت طاولة الهاند: مين داخل، والمايك (التوصيل نفسه hv:offer/answer/cand تحت) ---- */
    if (t === 'hv:join' || t === 'hv:leave' || t === 'hv:mute') {
      await this.voiceMsg(ws, me, m);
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
    if (!(t.startsWith('call:') || t.startsWith('mj:') || (t.startsWith('hv:') && me.hv)) || !isUid(m.to)) return;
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

  private reply(ws: WebSocket, m: unknown) {
    try {
      ws.send(JSON.stringify(m));
    } catch {
      // gone
    }
  }

  /** Adds a phone's counts into the day records. False = not taken (bad shape); the phone keeps them. */
  private async keepUse(me: Att, d: unknown): Promise<boolean> {
    if (!d || typeof d !== 'object' || Array.isArray(d)) return false;
    const now = Date.now();
    const oldest = dayOf(now - 4 * 86400_000);
    const newest = bgd(now + 3600_000).slice(0, 13);
    const byDay = new Map<string, Record<string, Record<string, Pair>>>();
    let hours = 0;
    for (const [h, secs] of Object.entries(d as Record<string, unknown>)) {
      if (++hours > 96) break;
      if (!isHourKey(h) || h.slice(0, 10) < oldest || h > newest || !secs || typeof secs !== 'object') continue;
      const day = h.slice(0, 10);
      const hh = h.slice(11, 13);
      const target = byDay.get(day) || {};
      byDay.set(day, target);
      const slot = (target[hh] ||= {});
      let n = 0;
      for (const [sec, pair] of Object.entries(secs as Record<string, unknown>)) {
        if (++n > 80 || !isSection(sec) || !Array.isArray(pair)) continue;
        const r = cleanNum(pair[0]);
        const w = cleanNum(pair[1]);
        if (!r && !w) continue;
        const p = (slot[sec] ||= [0, 0]);
        p[0] += r;
        p[1] += w;
      }
    }
    for (const [day, add] of byDay) {
      const key = `use:${day}`;
      const rec = (await this.ctx.storage.get<UseDay>(key)) || {};
      const mine = (rec[me.uid] ||= {});
      for (const [hh, secs] of Object.entries(add)) {
        const slot = (mine[hh] ||= {});
        for (const [sec, [r, w]] of Object.entries(secs)) {
          const p = (slot[sec] ||= [0, 0]);
          p[0] += r;
          p[1] += w;
        }
      }
      await this.ctx.storage.put(key, rec);
    }
    await this.sweepOld();
    return true;
  }

  /** Once a day: day records older than their keep time go. */
  private async sweepOld() {
    const today = dayOf();
    if ((await this.ctx.storage.get<string>('sweep:day')) === today) return;
    await this.ctx.storage.put('sweep:day', today);
    const useCut = `use:${addDays(today, -USE_KEEP_DAYS)}`;
    const errCut = `err:${addDays(today, -ERR_KEEP_DAYS)}`;
    const uses = await this.ctx.storage.list({ prefix: 'use:' });
    const errs = await this.ctx.storage.list({ prefix: 'err:2' });
    const old = [...[...uses.keys()].filter((k) => k < useCut), ...[...errs.keys()].filter((k) => k < errCut)];
    if (old.length) await this.ctx.storage.delete(old.slice(0, 128));
  }

  /**
   * The admin's charts: every day's totals (35 days), and for one day (default today) its hours,
   * sections and members; plus the current Firebase quota day (it starts at 11:00 Baghdad).
   */
  private async useReport(want: string) {
    const all = await this.ctx.storage.list<UseDay>({ prefix: 'use:' });
    const today = dayOf();
    const day = /^\d{4}-\d{2}-\d{2}$/.test(want) ? want : today;
    const days: Record<string, Pair> = {};
    const hours: Record<string, Pair> = {};
    const sections: Record<string, Pair> = {};
    const members: Record<string, Pair> = {};
    const memberSections: Record<string, Record<string, Pair>> = {};
    const add = (o: Record<string, Pair>, k: string, r: number, w: number) => {
      const p = (o[k] ||= [0, 0]);
      p[0] += r;
      p[1] += w;
    };
    // Quota day: from 11:00 today (or yesterday before 11:00), Baghdad.
    const nowH = bgd().slice(0, 13);
    const qStart = Number(nowH.slice(11, 13)) >= 11 ? `${today}T11` : `${addDays(today, -1)}T11`;
    const quota: Pair = [0, 0];
    for (const [key, rec] of all) {
      const d = key.slice(4);
      for (const [uid, hrs] of Object.entries(rec || {})) {
        for (const [hh, secs] of Object.entries(hrs)) {
          for (const [sec, [r, w]] of Object.entries(secs)) {
            add(days, d, r, w);
            if (`${d}T${hh}` >= qStart) {
              quota[0] += r;
              quota[1] += w;
            }
            if (d !== day) continue;
            add(hours, hh, r, w);
            add(sections, sec, r, w);
            add(members, uid, r, w);
            add((memberSections[uid] ||= {}), sec, r, w);
          }
        }
      }
    }
    return { day, today, days, hours, sections, members, memberSections, quota, quotaSince: qStart };
  }

  /** Errors from one phone (each kind once), into today's record. */
  private async keepErrors(me: Att, list: unknown): Promise<boolean> {
    if (!Array.isArray(list)) return false;
    const key = `err:${dayOf()}`;
    const rec = (await this.ctx.storage.get<Record<string, ErrRec>>(key)) || {};
    const alerts: string[] = [];
    const first = (me.name || '').trim().split(/\s+/)[0] || 'عضو';
    for (const raw of list.slice(0, 25)) {
      if (!raw || typeof raw !== 'object') continue;
      const x = raw as Record<string, unknown>;
      const s = clipS(x.s, 200);
      const m = clipS(x.m, 220);
      if (!s || !m) continue;
      const n = Math.max(1, Math.min(10_000, cleanNum(x.n) || 1));
      const at = typeof x.at === 'number' && Number.isFinite(x.at) && x.at > 0 ? Math.min(Date.now(), Math.round(x.at)) : Date.now();
      let r = rec[s];
      if (!r) {
        if (Object.keys(rec).length >= ERR_KINDS_PER_DAY) continue;
        r = rec[s] = { m, w: clipS(x.w, 160), p: clipS(x.p, 80), v: clipS(x.v, 20), ua: clipS(x.ua, 40), n: 0, f: at, l: at, u: {}, nm: {} };
      }
      r.n += n;
      r.l = Math.max(r.l, at);
      r.v = clipS(x.v, 20) || r.v;
      r.u[me.uid] = (r.u[me.uid] || 0) + n;
      r.nm[me.uid] = first;
      // A new kind of error that hit two members or more: the bot tells the admin right away.
      if (!r.al && Object.keys(r.u).length >= 2) {
        r.al = Date.now();
        alerts.push(s);
      }
    }
    await this.ctx.storage.put(key, rec);
    if (alerts.length) {
      const q = ((await this.ctx.storage.get<{ d: string; s: string }[]>('err:alerts')) || []).slice(-20);
      for (const s of alerts) q.push({ d: dayOf(), s });
      await this.ctx.storage.put('err:alerts', q);
    }
    await this.sweepOld();
    return true;
  }

  /** The admin's list: the last 3 days, newest first. */
  private async errList() {
    const today = dayOf();
    const out: (ErrRec & { s: string; day: string })[] = [];
    for (let i = 0; i < 3; i += 1) {
      const day = addDays(today, -i);
      const rec = (await this.ctx.storage.get<Record<string, ErrRec>>(`err:${day}`)) || {};
      for (const [s, r] of Object.entries(rec)) out.push({ ...r, s, day });
    }
    return out.sort((a, b) => b.l - a.l).slice(0, 60);
  }

  /** For the Worker's cron: alerts to raise now, and (once a day from 10:00 Baghdad) the last 24 hours. */
  private async errTick() {
    const alerts: ErrRec[] = [];
    const q = (await this.ctx.storage.get<{ d: string; s: string }[]>('err:alerts')) || [];
    if (q.length) {
      await this.ctx.storage.delete('err:alerts');
      for (const { d, s } of q) {
        const r = (await this.ctx.storage.get<Record<string, ErrRec>>(`err:${d}`))?.[s];
        if (r) alerts.push(r);
      }
    }
    let summary: ErrRec[] | null = null;
    const today = dayOf();
    if (Number(bgd().slice(11, 13)) >= 10 && (await this.ctx.storage.get<string>('err:sum')) !== today) {
      await this.ctx.storage.put('err:sum', today);
      const since = Date.now() - 24 * 3600_000;
      summary = [];
      for (const day of [addDays(today, -1), today]) {
        const rec = (await this.ctx.storage.get<Record<string, ErrRec>>(`err:${day}`)) || {};
        for (const r of Object.values(rec)) if (r.l >= since) summary.push(r);
      }
      summary.sort((a, b) => Object.keys(b.u).length - Object.keys(a.u).length || b.n - a.n);
    }
    return { alerts, summary };
  }

  private gone(ws: WebSocket) {
    const a = ws.deserializeAttachment() as Att | null;
    this.broadcast({ t: 'online', uids: this.online(ws) }, ws);
    if (a?.mj) this.broadcastMajlis(ws);
    if (a?.hv) void this.voiceState(a.hv.id, ws);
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
  /* ---------------- طاولة الهاند ---------------- */

  private connected(uid: string) {
    return this.ctx.getWebSockets(uid).some((s) => s.readyState === WebSocket.OPEN);
  }

  private async handLoad(): Promise<hand.HandTable | null> {
    return (await this.ctx.storage.get<hand.HandTable>('hd:table')) || null;
  }

  /** يحفظ، ويضبط المنبّه، ويرسل لكل واحد نسخته */
  private async handSave(tb: hand.HandTable, now = Date.now()) {
    const t = hand.schedule(tb, now, (u) => this.connected(u));
    await this.ctx.storage.put('hd:table', t);
    await this.rearm(now);
    this.handPush(t, now);
    return t;
  }

  /** منبّه واحد للطاولتين: أقرب وقت لازم أحد يتحرك فيه */
  private async rearm(now = Date.now()) {
    const h = await this.handLoad();
    const x = await this.trixLoad();
    const due = [h && h.phase === 'play' ? h.nextAt : 0, x && x.phase === 'play' ? x.nextAt : 0].filter((v) => v > 0);
    if (due.length) await this.ctx.storage.setAlarm(Math.max(now + 50, Math.min(...due)));
    else await this.ctx.storage.deleteAlarm();
  }

  private handPush(t: hand.HandTable, now = Date.now()) {
    for (const uid of hand.audience(t)) {
      const text = JSON.stringify({ t: 'hd:state', v: hand.viewOf(t, uid, now) });
      for (const s of this.ctx.getWebSockets(uid)) {
        try {
          s.send(text);
        } catch {
          // closed under us
        }
      }
    }
  }

  private toUids(uids: string[], m: unknown) {
    const text = JSON.stringify(m);
    for (const uid of uids)
      for (const s of this.ctx.getWebSockets(uid)) {
        try {
          s.send(text);
        } catch {
          // closed under us
        }
      }
  }

  async alarm() {
    const now = Date.now();
    const t = await this.handLoad();
    if (t && t.phase === 'play' && t.nextAt && now + 30 >= t.nextAt) await this.handSave(hand.tick(t, now), now);
    const x = await this.trixLoad();
    if (x && x.phase === 'play' && x.nextAt && now + 30 >= x.nextAt) await this.trixSave(trix.tick(x, now), now);
    await this.rearm(now);
  }

  private async handMsg(ws: WebSocket, me: Att, m: Msg) {
    const now = Date.now();
    const err = (msg: string) => this.reply(ws, { t: 'hd:err', msg });
    let t = await this.handLoad();
    if (t && !hand.isLive(t, now) && t.phase !== 'done') t = null;
    const mine = t && t.seats.some((s) => s.uid === me.uid && s.status !== 'declined');
    const sameId = (v: unknown) => !!t && typeof v === 'string' && v === t.id;

    if (m.t === 'hd:get') {
      if (t && mine && (hand.isLive(t, now) || now - t.at < 30 * 60_000)) {
        // رجع وهو بدوره: نعطيه وقته كامل بدل «مو موجود»
        if (t.phase === 'play') t = await this.handSave(t, now);
        else this.reply(ws, { t: 'hd:state', v: hand.viewOf(t, me.uid, now) });
      } else this.reply(ws, { t: 'hd:none', busy: !!t && hand.isLive(t, now) ? { host: t.host, phase: t.phase } : null });
      return;
    }

    if (m.t === 'hd:open') {
      const players = m.players === 4 ? 4 : m.players === 2 ? 2 : 0;
      if (!players || !Array.isArray(m.others) || JSON.stringify(m.others).length > 2000) return err('طلب غلط');
      if (t && hand.isLive(t, now) && !(t.host === me.uid && t.phase === 'lobby')) {
        return err(t.host === me.uid ? 'عندك طاولة شغالة، أنهها أول' : 'فيه طاولة هاند شغالة الحين، انتظرها تخلص');
      }
      const others = (m.others as unknown[]).slice(0, players - 1).map((o) => {
        const x = o as Record<string, unknown> | null;
        if (!x || !isUid(x.uid)) return null;
        return { uid: x.uid, name: clipS(x.name, 40) || 'واحد من الربع', avatarKey: clipS(x.avatarKey, 200) };
      });
      const id = `h${now.toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
      const avatarKey = clipS(m.avatarKey, 200);
      const level = m.level === 'easy' || m.level === 'hard' ? m.level : 'mid';
      const tb = hand.openTable({ id, host: { uid: me.uid, name: clipS(m.name, 40) || me.name || 'المضيف', avatarKey }, players, level, others, now });
      if (t && t.id !== id) this.toUids(hand.audience(t).filter((u) => !hand.audience(tb).includes(u)), { t: 'hd:closed', id: t.id });
      const saved = await this.handSave(tb, now);
      this.toUids(
        saved.seats.filter((s) => s.status === 'invited').map((s) => s.uid as string),
        { t: 'hd:invite', id, from: me.uid, fromName: saved.seats[0].name, players, at: now }
      );
      return;
    }

    if (!t || !sameId(m.id)) return this.reply(ws, { t: 'hd:closed', id: typeof m.id === 'string' ? m.id : '' });

    if (m.t === 'hd:answer') {
      if (t.phase === 'lobby' && now - t.createdAt > hand.INVITE_MS + 15_000 && m.yes === true) return err('الدعوة انتهت');
      const r = hand.answer(t, me.uid, m.yes === true, now);
      if (typeof r === 'string') return err(r);
      await this.handSave(r, now);
      if (m.yes !== true) this.reply(ws, { t: 'hd:closed', id: t.id });
      return;
    }
    if (m.t === 'hd:seat' || m.t === 'hd:swap' || m.t === 'hd:swapAns' || m.t === 'hd:shuffle') {
      // الكراسي بالانتظار (أربعة): انتقال، طلب تبديل، رد، قرعة
      const to = typeof m.to === 'number' ? m.to : -1;
      const r =
        m.t === 'hd:seat'
          ? hand.moveSeat(t, me.uid, to, now, isUid(m.who) ? m.who : me.uid)
          : m.t === 'hd:swap'
            ? hand.requestSwap(t, me.uid, to, now)
            : m.t === 'hd:swapAns'
              ? isUid(m.from)
                ? hand.answerSwap(t, me.uid, m.from, m.yes === true, now)
                : 'طلب غلط'
              : hand.shuffleSeats(t, me.uid, now);
      if (typeof r === 'string') return err(r);
      if (r !== t) await this.handSave(r, now);
      return;
    }
    if (m.t === 'hd:start') {
      const r = hand.start(t, me.uid, now, (Math.random() * 2 ** 32) >>> 0);
      if (typeof r === 'string') return err(r);
      await this.handSave(r, now);
      return;
    }
    if (m.t === 'hd:act') {
      const a = m.a as HandAction | null;
      if (!a || typeof a !== 'object' || typeof (a as { t?: unknown }).t !== 'string' || JSON.stringify(a).length > 1500) return;
      const r = hand.act(t, me.uid, a, now);
      if (typeof r === 'string') return err(r);
      await this.handSave(r, now);
      return;
    }
    if (m.t === 'hd:leave') {
      const r = hand.leave(t, me.uid, now);
      this.reply(ws, { t: 'hd:closed', id: t.id });
      if (!r) {
        this.toUids(hand.audience(t), { t: 'hd:closed', id: t.id });
        await this.ctx.storage.delete('hd:table');
        await this.rearm(now);
        return;
      }
      await this.handSave(r, now);
      return;
    }
    if (m.t === 'hd:end') {
      // صاحب الطاولة (أو المشرف) ينهيها عند الكل، بدون نقاط
      if (me.uid !== t.host && !me.admin) return err('صاحب الطاولة بس ينهيها');
      this.toUids(hand.audience(t), { t: 'hd:closed', id: t.id, ended: true });
      this.reply(ws, { t: 'hd:closed', id: t.id, ended: true });
      await this.ctx.storage.delete('hd:table');
      await this.rearm(now);
      return;
    }
    if (m.t === 'hd:say') {
      // عبارة سريعة: رقمها من القائمة (ما ينحفظ شي)
      // عبارة جاهزة (رقمها) أو كلام يكتبه (لين ٨٠ حرف)
      const k = typeof m.k === 'number' && Number.isInteger(m.k) && m.k >= 0 && m.k < 40 ? m.k : -1;
      const text = typeof m.text === 'string' ? m.text.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
      if ((k < 0 && !text) || !mine) return;
      this.toUids(hand.audience(t), { t: 'hd:say', id: t.id, from: me.uid, k, text: k < 0 ? text : '', at: now });
    }
  }

  /* ---------------- طاولة التركس (نفس الهاند بـ tx:*) ---------------- */

  private async trixLoad(): Promise<trix.TrixTable | null> {
    return (await this.ctx.storage.get<trix.TrixTable>('tx:table')) || null;
  }

  private async trixSave(tb: trix.TrixTable, now = Date.now()) {
    const t = trix.schedule(tb, now, (u) => this.connected(u));
    await this.ctx.storage.put('tx:table', t);
    await this.rearm(now);
    for (const uid of trix.audience(t)) {
      const text = JSON.stringify({ t: 'tx:state', v: trix.viewOf(t, uid, now) });
      for (const s of this.ctx.getWebSockets(uid)) {
        try {
          s.send(text);
        } catch {
          // closed under us
        }
      }
    }
    return t;
  }

  private async trixMsg(ws: WebSocket, me: Att, m: Msg) {
    const now = Date.now();
    const err = (msg: string) => this.reply(ws, { t: 'tx:err', msg });
    let t = await this.trixLoad();
    if (t && !trix.isLive(t, now) && t.phase !== 'done') t = null;
    const mine = t && t.seats.some((s) => s.uid === me.uid && s.status !== 'declined');

    if (m.t === 'tx:get') {
      if (t && mine && (trix.isLive(t, now) || now - t.at < 30 * 60_000)) {
        if (t.phase === 'play') await this.trixSave(t, now);
        else this.reply(ws, { t: 'tx:state', v: trix.viewOf(t, me.uid, now) });
      } else this.reply(ws, { t: 'tx:none', busy: !!t && trix.isLive(t, now) ? { host: t.host, phase: t.phase } : null });
      return;
    }

    if (m.t === 'tx:open') {
      if (!Array.isArray(m.others) || JSON.stringify(m.others).length > 2000) return err('طلب غلط');
      if (t && trix.isLive(t, now) && !(t.host === me.uid && t.phase === 'lobby')) {
        return err(t.host === me.uid ? 'عندك طاولة شغالة، أنهها أول' : 'فيه طاولة تركس شغالة الحين، انتظرها تخلص');
      }
      const others = (m.others as unknown[]).slice(0, 3).map((o) => {
        const x = o as Record<string, unknown> | null;
        if (!x || !isUid(x.uid)) return null;
        return { uid: x.uid, name: clipS(x.name, 40) || 'واحد من الربع', avatarKey: clipS(x.avatarKey, 200) };
      });
      const id = `x${now.toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
      const level = m.level === 'easy' || m.level === 'hard' ? m.level : 'mid';
      const tb = trix.openTable({
        id,
        host: { uid: me.uid, name: clipS(m.name, 40) || me.name || 'المضيف', avatarKey: clipS(m.avatarKey, 200) },
        teams: m.teams === true,
        level,
        others,
        now,
      });
      if (t && t.id !== id) this.toUids(trix.audience(t).filter((u) => !trix.audience(tb).includes(u)), { t: 'tx:closed', id: t.id });
      const saved = await this.trixSave(tb, now);
      this.toUids(
        saved.seats.filter((s) => s.status === 'invited').map((s) => s.uid as string),
        { t: 'tx:invite', id, from: me.uid, fromName: saved.seats[0].name, at: now }
      );
      return;
    }

    if (!t || typeof m.id !== 'string' || m.id !== t.id) return this.reply(ws, { t: 'tx:closed', id: typeof m.id === 'string' ? m.id : '' });

    if (m.t === 'tx:answer') {
      if (t.phase === 'lobby' && now - t.createdAt > trix.INVITE_MS + 15_000 && m.yes === true) return err('الدعوة انتهت');
      const r = trix.answer(t, me.uid, m.yes === true, now);
      if (typeof r === 'string') return err(r);
      await this.trixSave(r, now);
      if (m.yes !== true) this.reply(ws, { t: 'tx:closed', id: t.id });
      return;
    }
    if (m.t === 'tx:seat' || m.t === 'tx:swap' || m.t === 'tx:swapAns' || m.t === 'tx:shuffle') {
      const to = typeof m.to === 'number' ? m.to : -1;
      const r =
        m.t === 'tx:seat'
          ? trix.moveSeat(t, me.uid, to, now, isUid(m.who) ? m.who : me.uid)
          : m.t === 'tx:swap'
            ? trix.requestSwap(t, me.uid, to, now)
            : m.t === 'tx:swapAns'
              ? isUid(m.from)
                ? trix.answerSwap(t, me.uid, m.from, m.yes === true, now)
                : 'طلب غلط'
              : trix.shuffleSeats(t, me.uid, now);
      if (typeof r === 'string') return err(r);
      if (r !== t) await this.trixSave(r, now);
      return;
    }
    if (m.t === 'tx:start') {
      const r = trix.start(t, me.uid, now, (Math.random() * 2 ** 32) >>> 0);
      if (typeof r === 'string') return err(r);
      await this.trixSave(r, now);
      return;
    }
    if (m.t === 'tx:act') {
      const a = m.a as TrixAction | null;
      if (!a || typeof a !== 'object' || typeof (a as { t?: unknown }).t !== 'string' || JSON.stringify(a).length > 500) return;
      const r = trix.act(t, me.uid, a, now);
      if (typeof r === 'string') return err(r);
      await this.trixSave(r, now);
      return;
    }
    if (m.t === 'tx:leave') {
      const r = trix.leave(t, me.uid, now);
      this.reply(ws, { t: 'tx:closed', id: t.id });
      if (!r) {
        this.toUids(trix.audience(t), { t: 'tx:closed', id: t.id });
        await this.ctx.storage.delete('tx:table');
        await this.rearm(now);
        return;
      }
      await this.trixSave(r, now);
      return;
    }
    if (m.t === 'tx:end') {
      if (me.uid !== t.host && !me.admin) return err('صاحب الطاولة بس ينهيها');
      this.toUids(trix.audience(t), { t: 'tx:closed', id: t.id, ended: true });
      this.reply(ws, { t: 'tx:closed', id: t.id, ended: true });
      await this.ctx.storage.delete('tx:table');
      await this.rearm(now);
      return;
    }
    if (m.t === 'tx:say') {
      const k = typeof m.k === 'number' && Number.isInteger(m.k) && m.k >= 0 && m.k < 40 ? m.k : -1;
      const text = typeof m.text === 'string' ? m.text.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
      if ((k < 0 && !text) || !mine) return;
      this.toUids(trix.audience(t), { t: 'tx:say', id: t.id, from: me.uid, k, text: k < 0 ? text : '', at: now });
    }
  }

  /* ---------------- صوت طاولة الهاند ---------------- */

  private voiceList(id: string, except?: WebSocket) {
    const byUid = new Map<string, { uid: string; session: string; muted: boolean; joinedAt: number }>();
    for (const s of this.sockets(except)) {
      const a = s.deserializeAttachment() as Att | null;
      if (!a?.hv || a.hv.id !== id) continue;
      const prev = byUid.get(a.uid);
      if (!prev || prev.joinedAt < a.hv.joinedAt) byUid.set(a.uid, { uid: a.uid, session: a.hv.session, muted: a.hv.muted, joinedAt: a.hv.joinedAt });
    }
    return [...byUid.values()];
  }

  /** الطاولة اللي لها هالرقم (هاند ولا تركس): مين يسمع خبرها، ومين جالس عليها */
  private async tableById(id: unknown): Promise<{ audience: string[]; seated: (uid: string) => boolean; done: boolean } | null> {
    if (typeof id !== 'string') return null;
    const h = await this.handLoad();
    if (h && h.id === id) return { audience: hand.audience(h), seated: (u) => hand.seatOf(h, u) >= 0, done: h.phase === 'done' };
    const x = await this.trixLoad();
    if (x && x.id === id) return { audience: trix.audience(x), seated: (u) => trix.seatOf(x, u) >= 0, done: x.phase === 'done' };
    return null;
  }

  private async voiceState(id: string, except?: WebSocket) {
    const t = await this.tableById(id);
    if (!t) return;
    this.toUids(t.audience, { t: 'hv:state', id, list: this.voiceList(id, except) });
  }

  private async voiceMsg(ws: WebSocket, me: Att, m: Msg) {
    if (m.t === 'hv:leave') {
      const id = me.hv?.id;
      delete me.hv;
      ws.serializeAttachment(me);
      if (id) await this.voiceState(id);
      return;
    }
    if (m.t === 'hv:mute') {
      if (!me.hv) return;
      me.hv.muted = m.muted === true;
      ws.serializeAttachment(me);
      await this.voiceState(me.hv.id);
      return;
    }
    // hv:join: لازم يكون جالس على الطاولة الشغالة
    const t = await this.tableById(m.id);
    const session = typeof m.session === 'string' ? m.session.slice(0, 80) : '';
    if (!t || !session || t.done || !t.seated(me.uid)) {
      this.reply(ws, { t: 'hv:no', id: m.id });
      return;
    }
    // جلسة وحدة لكل عضو: جواله القديم يطلع
    for (const s of this.ctx.getWebSockets(me.uid)) {
      const a = s.deserializeAttachment() as Att | null;
      if (s !== ws && a?.hv) {
        delete a.hv;
        s.serializeAttachment(a);
      }
    }
    me.hv = { id: m.id as string, session, muted: m.muted === true, joinedAt: Date.now() };
    ws.serializeAttachment(me);
    await this.voiceState(m.id as string);
  }

}
