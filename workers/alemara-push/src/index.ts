/**
 * alemara-push — Cloudflare Worker for الإمارة (free tier is plenty).
 *
 *   POST /push   send a push (FCM HTTP v1) to members, honouring each one's notifyPref / mutes
 *   POST /turn   short-lived Cloudflare TURN credentials for WebRTC calls  → { iceServers }
 *   POST /bot    «بوت عبدالعزيز»: a member wrote to him (or greeted / called him in the group); he answers in Firestore
 *   GET  /hub    WebSocket to the live hub (calls, voice majlis, who's online), ?t=<Firebase ID token>
 *   cron         every minute: the adhan (push + a line in the group), see runAdhan;
 *                every hour: event reminders (a day before + two hours before) and jamia deadlines
 *
 * Every request needs `Authorization: Bearer <Firebase ID token>`; the Worker verifies it
 * against Google's public keys and checks the caller's membership in Firestore itself
 * (with a service account), so nobody outside the family can send or use TURN.
 */

export interface Env {
  FIREBASE_PROJECT_ID: string;
  FIRESTORE_DATABASE_ID: string;
  ALLOWED_ORIGINS: string;
  BOOTSTRAP_ADMIN_EMAIL?: string;
  BOOTSTRAP_ADMIN_PHONE?: string;
  /** Minutes east of UTC used to read event times typed in the app (Iraq = 180). */
  TZ_OFFSET_MINUTES?: string;
  /** Secrets */
  FIREBASE_SERVICE_ACCOUNT: string;
  TURN_KEY_ID?: string;
  TURN_KEY_API_TOKEN?: string;
  /** Workers KV (free tier): the day's prayer times, subscribers, settings, sent marks. */
  ALEMARA_KV?: KVNamespace;
  /** R2 (free tier, 10 GB): the app's pictures, voice notes, clips, stickers… (see /media). */
  MEDIA?: R2Bucket;
  /** The live hub (Durable Object): calls, the voice majlis and who's online (see hub.ts). */
  HUB?: DurableObjectNamespace;
  /** Secret: Google Gemini API key (free tier) for «بوت عبدالعزيز» (see bot.ts). */
  GEMINI_API_KEY?: string;
  /** Secrets: the bot's free fallbacks when Gemini says no (see ai.ts). Each one is optional. */
  GROQ_API_KEY?: string;
  MISTRAL_API_KEY?: string;
  OPENROUTER_API_KEY?: string;
  /** Workers AI (free daily allowance): the last fallback. Bound by the deploy Action when the token allows it. */
  AI?: { run(model: string, input: unknown): Promise<unknown> };
}

import { askAi } from './ai';
import { WORKER_RELEASE, type Release } from './release';
import { FAMILY_KEY, FAMILY_PREV_KEY, validateFamilyTree } from './family';

export { Hub } from './hub';

type PushType = 'message' | 'mention' | 'call' | 'majlis' | 'event' | 'jamia' | 'approval' | 'story' | 'game' | 'test' | 'adhan';
const PUSH_TYPES: PushType[] = ['message', 'mention', 'call', 'majlis', 'event', 'jamia', 'approval', 'story', 'game', 'test'];

interface PushPayload {
  type: PushType;
  title: string;
  body: string;
  url: string;
  tag?: string;
}

import {
  BOT_AVATAR,
  BOT_DAILY_LIMIT,
  BOT_NAME,
  BOT_UID,
  LINES as BOT_LINES,
  baghdadDay,
  callsBot,
  isGreeting,
  lightsCommand,
  isNight,
  systemPrompt,
  takeFace,
  takeGroup,
  hijriToday,
  EID_LINES,
  type BotFace,
  type Turn,
} from './bot';
import {
  ADHAN_KEYS,
  AdhanKey,
  DayTimes,
  MOSUL,
  PRAYER_KEYS,
  PRAYER_NAMES,
  addDaysKey,
  baghdadDateKey,
  baghdadToMs,
  computeDayTimes,
  isDayTimes,
  looksRight,
  parseAthkarTable,
} from './prayer';

/* ============================== HTTP ============================== */

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const origin = req.headers.get('Origin') || '';
    const cors = corsHeaders(env, origin);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const url = new URL(req.url);
    try {
      if (req.method === 'GET' && url.pathname === '/') {
        return json({ ok: true, service: 'alemara-push', media: Boolean(env.MEDIA) }, 200, cors);
      }
      // Media files are public by an unguessable key, cached for a year at Cloudflare's edge.
      if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname.startsWith('/media/')) {
        return await serveMedia(req, env, url, ctx);
      }
      if (url.pathname === '/hub') return await handleHub(req, env, url, origin, cors);
      if (req.method !== 'POST') return json({ error: 'method' }, 405, cors);
      if (origin && !isAllowedOrigin(env, origin)) return json({ error: 'origin' }, 403, cors);

      const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
      const claims = await verifyIdToken(token, env);
      if (!claims) return json({ error: 'auth' }, 401, cors);

      if (url.pathname === '/media') return await handleMediaUpload(req, env, claims, cors);
      if (url.pathname === '/media/delete') return await handleMediaDelete(req, env, claims, cors);
      if (url.pathname === '/media/boxart') return await handleBoxart(req, env, claims, cors);
      if (url.pathname === '/preview') return await handlePreview(req, claims, cors, ctx);
      if (url.pathname === '/push') return await handlePush(req, env, ctx, claims, cors);
      if (url.pathname === '/turn') return await handleTurn(env, claims, cors);
      if (url.pathname === '/bot') return await handleBot(req, env, claims, cors);
      if (url.pathname === '/hijri') return await handleHijri(req, env, claims, cors);
      if (url.pathname === '/family') return await handleFamily(req, env, claims, cors);
      if (url.pathname === '/poll') return await handlePollResult(req, env, claims, cors);
      if (url.pathname === '/memory') return await handleMemoryAdded(req, env, claims, cors);
      return json({ error: 'not found' }, 404, cors);
    } catch (err) {
      console.error('request failed', err);
      return json({ error: 'server', detail: String((err as Error)?.message || err).slice(0, 300) }, 500, cors);
    }
  },

  async scheduled(event: ScheduledEvent, env: Env, ctx: ExecutionContext) {
    const at = event.scheduledTime || Date.now();
    ctx.waitUntil(runAdhan(env, at).catch((e) => console.error('adhan failed', e)));
    // The cron runs every minute for the adhan; the reminders run once an hour (fewer Firestore reads).
    ctx.waitUntil(botIntroOnce(env).catch((e) => console.error('bot intro failed', e)));
    ctx.waitUntil(botEidGreeting(env).catch((e) => console.error('bot eid failed', e)));
    ctx.waitUntil(announceReleases(env, at).catch((e) => console.error('release note failed', e)));
    ctx.waitUntil(errorReports(env).catch((e) => console.error('error report failed', e)));
    if (new Date(at).getUTCMinutes() === 0) {
      ctx.waitUntil(runReminders(env).catch((e) => console.error('reminders failed', e)));
      ctx.waitUntil(sweepTempMedia(env).catch((e) => console.error('media sweep failed', e)));
    }
  },
};

function json(data: unknown, status: number, headers: Record<string, string>) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function isAllowedOrigin(env: Env, origin: string) {
  const list = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  return list.includes(origin) || /^http:\/\/localhost(:\d+)?$/.test(origin);
}

function corsHeaders(env: Env, origin: string): Record<string, string> {
  const h: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Media-Kind, X-Media-Ttl',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
  if (origin && isAllowedOrigin(env, origin)) h['Access-Control-Allow-Origin'] = origin;
  return h;
}

/* ============================== /hub (WebSocket) ============================== */

async function handleHub(req: Request, env: Env, url: URL, origin: string, cors: Record<string, string>) {
  if (!env.HUB) return json({ error: 'hub off' }, 503, cors);
  if (req.headers.get('Upgrade') !== 'websocket') return json({ error: 'websocket only' }, 426, cors);
  if (origin && !isAllowedOrigin(env, origin)) return json({ error: 'origin' }, 403, cors);
  // A browser WebSocket can't send headers, so the ID token comes in the query.
  const claims = await verifyIdToken(url.searchParams.get('t') || '', env);
  if (!claims) return json({ error: 'auth' }, 401, cors);
  const caller = await loadCaller(env, claims);
  if (!caller.approved) return json({ error: 'not a member' }, 403, cors);
  const headers = new Headers(req.headers);
  headers.set('X-Hub-Uid', caller.uid);
  headers.set('X-Hub-Name', encodeURIComponent(caller.name.slice(0, 60)));
  headers.set('X-Hub-Admin', caller.admin ? '1' : '0');
  const stub = env.HUB.get(env.HUB.idFromName('family'));
  return stub.fetch(new Request(`${url.origin}/hub`, { method: 'GET', headers }));
}

/* ============================== /bot ============================== */

async function kvGet(env: Env, key: string): Promise<string | null> {
  const hit = mem.get(key);
  if (hit) return String(hit.value);
  return env.ALEMARA_KV ? env.ALEMARA_KV.get(key).catch(() => null) : null;
}
async function kvPut(env: Env, key: string, value: string, ttlS: number) {
  mem.set(key, { at: Date.now(), value });
  await env.ALEMARA_KV?.put(key, value, { expirationTtl: Math.max(60, ttlS) }).catch(() => {});
}

/** The diwaniya's lights for everyone (the hub keeps them off 30 minutes at most). */
async function switchLights(env: Env, off: boolean, by: string): Promise<boolean> {
  if (!env.HUB) return false;
  try {
    const res = await env.HUB.get(env.HUB.idFromName('family')).fetch('https://hub/lights', {
      method: 'POST',
      headers: { 'X-Internal': '1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ off, by }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** Anyone in the app besides this member (and the bot)? From the live hub. */
async function othersOnline(env: Env, uid: string): Promise<boolean> {
  if (!env.HUB) return true;
  try {
    const res = await env.HUB.get(env.HUB.idFromName('family')).fetch('https://hub/online', { headers: { 'X-Internal': '1' } });
    const j = (await res.json()) as { online?: string[] };
    return (j.online || []).some((u) => u !== uid && u !== BOT_UID);
  } catch {
    return true;
  }
}

const botId = () => `bot${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;

/** His message: in the group, or in his private chat with `uid` (thread row updated too). */
async function writeBotMessage(env: Env, where: 'group' | 'dm', uid: string, text: string, face: BotFace | null, id = botId(), extra: Record<string, FsValue> = {}) {
  const base: Record<string, FsValue> = {
    senderUid: toValue(BOT_UID),
    senderName: toValue(BOT_NAME),
    type: toValue('text'),
    text: toValue(text.slice(0, 2000)),
    mediaId: toValue(''),
    voiceDurationSec: toValue(0),
    waveform: toValue([]),
    replyToId: toValue(''),
    replyToName: toValue(''),
    replyToPreview: toValue(''),
    readBy: toValue([BOT_UID]),
  };
  if (face) base.botFace = toValue(face);
  Object.assign(base, extra);
  const stamp = [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }];
  if (where === 'group') {
    base.senderAvatarKey = toValue(BOT_AVATAR);
    base.isGuest = toValue(false);
    await commitWrites(env, [{ update: { name: docName(env, `groupMessages/${id}`), fields: base }, currentDocument: { exists: false }, updateTransforms: stamp }]);
    return;
  }
  const participants = [uid, BOT_UID].sort();
  const threadId = participants.join('_');
  await commitWrites(env, [
    {
      update: {
        name: docName(env, `privateThreads/${threadId}`),
        fields: {
          participants: toValue(participants),
          lastMessageText: toValue(text.replace(/\s+/g, ' ').slice(0, 150)),
          lastSenderUid: toValue(BOT_UID),
        },
      },
      updateTransforms: [
        { fieldPath: 'lastMessageAt', setToServerValue: 'REQUEST_TIME' },
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ],
    },
    {
      update: { name: docName(env, `privateThreads/${threadId}/messages/${id}`), fields: base },
      currentDocument: { exists: false },
      updateTransforms: stamp,
    },
  ]);
}

/** His hello in the group, once ever (KV mark; the fixed id makes a second write fail harmlessly). */
async function botIntroOnce(env: Env) {
  if (!env.GEMINI_API_KEY || (await kvGet(env, 'bot:intro'))) return;
  await writeBotMessage(env, 'group', '', BOT_LINES.intro, 'wave', 'bot_intro').catch((e) => {
    if (!/ALREADY_EXISTS|FAILED_PRECONDITION|\b409\b/.test(String((e as Error)?.message || e))) throw e;
  });
  await kvPut(env, 'bot:intro', '1', 3650 * DAY_S);
}

async function handleBot(req: Request, env: Env, claims: Claims, cors: Record<string, string>) {
  const caller = await loadCaller(env, claims);
  if (!caller.approved) return json({ error: 'not a member' }, 403, cors);
  const body = (await req.json().catch(() => null)) as { where?: unknown; text?: unknown; history?: unknown; replyToBot?: unknown } | null;
  const where: 'group' | 'dm' = body?.where === 'group' ? 'group' : 'dm';
  const text = clip(body?.text, 1500);
  if (!text) return json({ error: 'text' }, 400, cors);
  const firstName = caller.name.trim().split(/\s+/)[0] || '';
  const day = baghdadDay();

  if (where === 'group') {
    // A greeting gets «وعليكم السلام» once a day per member (no AI); otherwise he answers only when called.
    // A swipe-reply to one of his messages calls him too.
    const called = callsBot(text) || body?.replyToBot === true;
    if (isGreeting(text) && !called) {
      const k = `bot:salam:${caller.uid}:${day}`;
      if (await kvGet(env, k)) return json({ ok: true, skipped: 'salam' }, 200, cors);
      await kvPut(env, k, '1', 2 * DAY_S);
      await writeBotMessage(env, 'group', caller.uid, BOT_LINES.salam(firstName, text), 'salam');
      return json({ ok: true, did: 'salam' }, 200, cors);
    }
    if (!called) return json({ ok: true, skipped: 'not for him' }, 200, cors);
  }

  // «طفّ النور» / «ولّع»: for everyone, through the hub (no AI, not counted).
  const lights = lightsCommand(text);
  if (lights) {
    const ok = await switchLights(env, lights === 'off', firstName);
    const line = !ok ? BOT_LINES.lightsFail : lights === 'off' ? BOT_LINES.lightsOff(firstName) : BOT_LINES.lightsOn(firstName);
    await writeBotMessage(env, where, caller.uid, line, ok ? (lights === 'off' ? 'sleep' : 'thumbs') : 'shrug');
    return json({ ok: true, did: `lights-${lights}` }, 200, cors);
  }

  const countKey = `bot:n:${caller.uid}:${day}`;
  const used = Number((await kvGet(env, countKey)) || 0);
  if (used >= BOT_DAILY_LIMIT) {
    await writeBotMessage(env, where, caller.uid, BOT_LINES.limit, 'tired');
    return json({ ok: true, did: 'limit' }, 200, cors);
  }

  const history: Turn[] = Array.isArray(body?.history)
    ? (body!.history as unknown[])
        .slice(-10)
        .map((h) => h as { role?: unknown; text?: unknown })
        .filter((h) => typeof h.text === 'string' && h.text.trim())
        .map((h) => ({ role: h.role === 'bot' ? ('bot' as const) : ('user' as const), text: String(h.text).slice(0, 1500) }))
    : [];
  const turns: Turn[] = [...history, { role: 'user', text }];
  const asleep = isNight() && !(await othersOnline(env, caller.uid));
  const names = [...(await listApprovedMembers(env).catch(() => new Map<string, Fields>())).values()]
    .map((m) => String(m.displayName || '').trim())
    .filter(Boolean)
    .slice(0, 30);
  // The admin can have him post in the group from his private chat («اكتب بالقروب…»).
  const canPostGroup = caller.admin && where === 'dm';
  if (canPostGroup) rememberAdmin(env, caller.uid).catch(() => {});
  const { text: answer, by, why } = await askAi(env, systemPrompt(names, caller.name, where, canPostGroup), turns);
  if (!answer) {
    // The admin sees why (in his private chat only); the others just see him tired.
    const note = caller.admin && where === 'dm' && why ? `\n\n(للمشرف: ${why})` : '';
    await writeBotMessage(env, where, caller.uid, BOT_LINES.tired + note, 'tired');
    return json({ ok: true, did: 'tired' }, 200, cors);
  }
  const split = canPostGroup ? takeGroup(answer) : { text: answer, group: '' };
  const { text: reply, face } = takeFace(split.text);
  if (split.group) {
    const g = takeFace(split.group);
    await writeBotMessage(env, 'group', caller.uid, g.text || split.group, g.face || face);
  }
  // The admin sees which brain answered (private chat only).
  const byNote = canPostGroup && by ? `\n\n— ${by}` : '';
  await writeBotMessage(
    env,
    where,
    caller.uid,
    (asleep ? BOT_LINES.wake : '') + (reply || (split.group ? 'أبشر، نزّلتها بالقروب 👍' : '🙂')) + byNote,
    asleep ? 'sleep' : face,
  );
  await kvPut(env, countKey, String(used + 1), 2 * DAY_S);
  return json({ ok: true, did: 'answer' }, 200, cors);
}

/* ============================== «تم التحديث» ============================== */

/** The admin's uid for the bot's update notes: kept in KV when he talks to the bot in private. */
async function rememberAdmin(env: Env, uid: string) {
  if ((await kvGet(env, 'bot:adminUid')) !== uid) await kvPut(env, 'bot:adminUid', uid, 3650 * DAY_S);
}

async function adminUidForNotes(env: Env): Promise<string> {
  const known = await kvGet(env, 'bot:adminUid');
  if (known) return known;
  // Not talked to him yet: the admins collection, at most once an hour.
  const hit = mem.get('bot:adminsList');
  if (hit && Date.now() - hit.at < 3600_000) return String(hit.value || '');
  const first = (await listAdmins(env).catch(() => [] as string[]))[0] || '';
  mem.set('bot:adminsList', { at: Date.now(), value: first });
  return first;
}

/** Tells the admin once per release id. Checked at most every 10 minutes per isolate. */
async function announceOnce(env: Env, slot: 'worker' | 'app', rel: Release) {
  const key = `bot:rel:${slot}`;
  const seen = mem.get(`seen:${key}`);
  if (seen && seen.value === rel.id && Date.now() - seen.at < 600_000) return;
  const stored = env.ALEMARA_KV ? await env.ALEMARA_KV.get(key).catch(() => null) : null;
  mem.set(`seen:${key}`, { at: Date.now(), value: stored });
  if (stored === rel.id || !env.GEMINI_API_KEY) return;
  const admin = await adminUidForNotes(env);
  if (!admin) return; // try again later
  await writeBotMessage(env, 'dm', admin, rel.text, 'party');
  await env.ALEMARA_KV?.put(key, rel.id, { expirationTtl: 400 * DAY_S });
  mem.set(`seen:${key}`, { at: Date.now(), value: rel.id });
}

async function announceReleases(env: Env, at: number) {
  await announceOnce(env, 'worker', WORKER_RELEASE);
  // The app's note comes with its build (/version.json on Vercel), every 5 minutes.
  if (new Date(at).getUTCMinutes() % 5 !== 0) return;
  const origin = (env.ALLOWED_ORIGINS || '').split(',')[0]?.trim();
  if (!origin) return;
  const res = await fetch(`${origin}/version.json?t=${at}`, { cf: { cacheTtl: 0 } } as RequestInit).catch(() => null);
  if (!res?.ok) return;
  const j = (await res.json().catch(() => null)) as { release?: { id?: unknown; text?: unknown } } | null;
  const id = typeof j?.release?.id === 'string' ? j.release.id.slice(0, 80) : '';
  const text = typeof j?.release?.text === 'string' ? j.release.text.slice(0, 1500) : '';
  if (id && text) await announceOnce(env, 'app', { id, text });
}

/* ============================== «مراقبة الأخطاء» ============================== */

interface ErrRec {
  m: string;
  w: string;
  p: string;
  v: string;
  ua: string;
  n: number;
  u: Record<string, number>;
  nm: Record<string, string>;
}

/**
 * Every minute: the Hub hands over new errors that hit two members or more (the bot tells the admin
 * right away), and once a day from 10:00 Baghdad the last 24 hours (sent only if there were any).
 * The errors themselves are kept in the Hub (Durable Object storage), not KV and not Firebase.
 */
async function errorReports(env: Env) {
  if (!env.HUB) return;
  const stub = env.HUB.get(env.HUB.idFromName('family'));
  const res = await stub.fetch(new Request('https://hub/err/tick', { method: 'POST', headers: { 'X-Internal': '1' } }));
  if (!res.ok) return;
  const j = (await res.json().catch(() => null)) as { alerts?: ErrRec[]; summary?: ErrRec[] | null } | null;
  const alerts = j?.alerts || [];
  const summary = j?.summary || [];
  if (!alerts.length && !summary.length) return;
  const admin = await adminUidForNotes(env);
  if (!admin) return;
  const who = (r: ErrRec) => {
    const names = Object.values(r.nm || {}).filter(Boolean);
    return names.length ? names.join(' و') : `${Object.keys(r.u || {}).length} أعضاء`;
  };
  const line = (r: ErrRec) =>
    `• ${r.m}${r.n > 1 ? ` (×${r.n})` : ''}\n  عند: ${who(r)}${r.p ? ` — بـ ${r.p}` : ''}${r.ua ? ` — ${r.ua}` : ''}${r.w ? `\n  وين: ${r.w}` : ''}`;
  if (alerts.length) {
    const text = `🚨 خطأ جديد طاح عند أكثر من واحد:\n\n${alerts.slice(0, 5).map(line).join('\n\n')}`;
    await writeBotMessage(env, 'dm', admin, text, 'confused');
  }
  if (summary.length) {
    const top = summary.slice(0, 8);
    const more = summary.length - top.length;
    const text =
      `🛠️ أخطاء آخر ٢٤ ساعة (${summary.length}):\n\n${top.map(line).join('\n\n')}` +
      (more > 0 ? `\n\nوفيه ${more} غيرها، تلقاها بلوحة المشرف ← «الأخطاء».` : '');
    await writeBotMessage(env, 'dm', admin, text, 'think');
  }
}

/* ============================== /hijri ============================== */

const HIJRI_KEY = 'hijri:offset';
async function hijriOffset(env: Env): Promise<number> {
  // KV, kept 10 minutes in this isolate (the admin changes it maybe twice a year).
  const hit = mem.get(HIJRI_KEY);
  let raw: unknown = hit && Date.now() - hit.at < 600_000 ? hit.value : undefined;
  if (raw === undefined) {
    raw = (env.ALEMARA_KV ? await env.ALEMARA_KV.get(HIJRI_KEY).catch(() => null) : null) || '0';
    mem.set(HIJRI_KEY, { at: Date.now(), value: raw });
  }
  const v = Number(raw);
  return Number.isFinite(v) ? Math.max(-2, Math.min(2, Math.round(v))) : 0;
}

/** POST {}: the admin's Hijri day shift (Iraq's sighting vs Umm al-Qura). POST {offset} (admin): set it. */
async function handleHijri(req: Request, env: Env, claims: Claims, cors: Record<string, string>) {
  const caller = await loadCaller(env, claims);
  if (!caller.approved && !caller.guest) return json({ error: 'not a member' }, 403, cors);
  const body = (await req.json().catch(() => null)) as { offset?: unknown } | null;
  if (body && body.offset !== undefined) {
    if (!caller.admin) return json({ error: 'admin only' }, 403, cors);
    const v = Math.max(-2, Math.min(2, Math.round(Number(body?.offset) || 0)));
    await env.ALEMARA_KV?.put(HIJRI_KEY, String(v));
    mem.set(HIJRI_KEY, { at: Date.now(), value: String(v) });
    return json({ ok: true, offset: v }, 200, cors);
  }
  return json({ offset: await hijriOffset(env) }, 200, { ...cors, 'Cache-Control': 'no-store' });
}

/* ============================== /family ============================== */

/**
 * «نسب الإمارة». POST {}: members get the admin's edited tree (null = the app's built-in one).
 * POST {tree} (admin): save it. KV only; kept 10 minutes in this isolate.
 */
async function handleFamily(req: Request, env: Env, claims: Claims, cors: Record<string, string>) {
  const caller = await loadCaller(env, claims);
  if (!caller.approved) return json({ error: 'not a member' }, 403, cors);
  if (!env.ALEMARA_KV) return json({ error: 'no kv' }, 503, cors);
  const body = (await req.json().catch(() => null)) as { tree?: unknown } | null;
  if (body && body.tree !== undefined) {
    if (!caller.admin) return json({ error: 'admin only' }, 403, cors);
    const checked = validateFamilyTree(body.tree);
    if ('error' in checked) return json({ error: checked.error }, 400, cors);
    const text = JSON.stringify(checked.tree);
    const before = await env.ALEMARA_KV.get(FAMILY_KEY).catch(() => null);
    if (before) await env.ALEMARA_KV.put(FAMILY_PREV_KEY, before);
    await env.ALEMARA_KV.put(FAMILY_KEY, text);
    mem.set(FAMILY_KEY, { at: Date.now(), value: text });
    return json({ ok: true, updatedAt: checked.tree.updatedAt }, 200, cors);
  }
  const hit = mem.get(FAMILY_KEY);
  let text = hit && Date.now() - hit.at < 600_000 ? (hit.value as string | null) : undefined;
  if (text === undefined) {
    text = await env.ALEMARA_KV.get(FAMILY_KEY).catch(() => null);
    mem.set(FAMILY_KEY, { at: Date.now(), value: text });
  }
  return new Response(`{"tree":${text || 'null'}}`, {
    status: 200,
    headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

/* ============================== /poll ============================== */

/**
 * A group poll ended (closed by its owner, or its time ran out): the bot announces the result
 * in the group. Any member's phone may ask; the bot message id comes from the poll id, so it is
 * written once only however many ask. One Firestore read + one write per poll.
 */
async function handlePollResult(req: Request, env: Env, claims: Claims, cors: Record<string, string>) {
  const caller = await loadCaller(env, claims);
  if (!caller.approved) return json({ error: 'not a member' }, 403, cors);
  const body = (await req.json().catch(() => null)) as { id?: unknown } | null;
  const id = typeof body?.id === 'string' ? body.id : '';
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) return json({ error: 'id' }, 400, cors);
  const doneKey = `poll:done:${id}`;
  if (await kvGet(env, doneKey)) return json({ ok: true, already: true }, 200, cors);
  const f = await getDoc(env, `groupMessages/${id}`);
  if (!f || f.type !== 'poll' || f.deleted === true) return json({ error: 'not a poll' }, 404, cors);
  const poll = (f.poll || {}) as { q?: unknown; options?: unknown; closed?: unknown; endsAt?: unknown };
  const endsAt = Number(poll.endsAt) || 0;
  const ended = poll.closed === true || (endsAt > 0 && Date.now() >= endsAt);
  if (!ended) return json({ error: 'still open' }, 409, cors);
  const options = Array.isArray(poll.options) ? poll.options.map((o) => clip(o, 80)) : [];
  const counts = options.map(() => 0);
  const voters = new Set<string>();
  for (const [uid, picks] of Object.entries((f.votes || {}) as Record<string, unknown>)) {
    if (!Array.isArray(picks) || !picks.length) continue;
    voters.add(uid);
    for (const i of picks) if (Number.isInteger(i) && i >= 0 && i < counts.length) counts[i as number] += 1;
  }
  const top = Math.max(0, ...counts);
  const winners = options.filter((_, i) => top > 0 && counts[i] === top);
  const votesWord = (n: number) => (n === 1 ? 'صوت واحد' : n === 2 ? 'صوتين' : `${n} أصوات`);
  const q = clip(poll.q, 200);
  let text: string;
  if (!voters.size) text = `📊 خلص التصويت: «${q}»\nوما أحد صوّت 😅`;
  else if (winners.length === 1) text = `📊 خلص التصويت: «${q}»\n🏆 الفايز: ${winners[0]} (${votesWord(top)})`;
  else text = `📊 خلص التصويت: «${q}»\n🤝 تعادل بين: ${winners.join(' و ')} (${votesWord(top)} لكل واحد)`;
  try {
    await writeBotMessage(env, 'group', '', text, voters.size ? 'party' : 'shrug', `botpoll_${id}`.slice(0, 120));
  } catch {
    // Already written by another phone's request (the id exists): fine.
  }
  await kvPut(env, doneKey, '1', 60 * 60 * 24 * 30);
  return json({ ok: true }, 200, cors);
}

/* ============================== /memory ============================== */

/**
 * جدار الذكريات: اللي أضاف صورة يطلب هالمسار، والبوت يعلن بالقروب «أضاف فلان صورة جديدة…»
 * مع `memoryId` (التطبيق يحط تحت الرسالة زر يفتح الجدار). مرة وحدة لكل صورة (رقم ثابت وعلامة KV).
 * قراءة Firestore وحدة وكتابة وحدة.
 */
async function handleMemoryAdded(req: Request, env: Env, claims: Claims, cors: Record<string, string>) {
  const caller = await loadCaller(env, claims);
  if (!caller.approved) return json({ error: 'not a member' }, 403, cors);
  const body = (await req.json().catch(() => null)) as { id?: unknown } | null;
  const id = typeof body?.id === 'string' ? body.id : '';
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) return json({ error: 'id' }, 400, cors);
  const f = await getDoc(env, `memories/${id}`);
  if (!f || f.uid !== claims.uid) return json({ error: 'not yours' }, 404, cors);
  // البرواز (s<slot>) ينعاد استخدامه لو انحذفت صورته، فالعلامة على البرواز والصورة سوا
  const media = String(f.mediaId || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60);
  const doneKey = `mem:done:${id}:${media}`;
  if (await kvGet(env, doneKey)) return json({ ok: true, already: true }, 200, cors);
  const name = clip(f.name, 40) || 'واحد من الربع';
  const caption = clip(f.caption, 80);
  const text = `🖼️ أضاف ${name} صورة جديدة في ألبوم العائلة${caption ? `: «${caption}»` : ''}\nلمشاهدتها اضغط هنا، أو اضغط على صورة عمي فرحان أبو عيسى في الديوانية.`;
  try {
    await writeBotMessage(env, 'group', '', text, 'love', `botmem_${id}_${media}`.slice(0, 120), { memoryId: toValue(id) });
  } catch {
    // Already written (the id exists): fine.
  }
  await kvPut(env, doneKey, '1', 60 * 60 * 24 * 30);
  return json({ ok: true }, 200, cors);
}

/** First day of each Eid, from 8 am Baghdad: the bot greets the group once (KV mark per Hijri year). */
async function botEidGreeting(env: Env) {
  if (!env.GEMINI_API_KEY) return; // the bot isn't set up
  if (new Date(Date.now() + 3 * 3600_000).getUTCHours() < 8) return;
  const h = hijriToday(await hijriOffset(env));
  if (!h) return;
  const kind = h.month === 10 && h.day === 1 ? 'fitr' : h.month === 12 && h.day === 10 ? 'adha' : null;
  if (!kind) return;
  const mark = `bot:eid:${kind}:${h.year}`;
  if (await kvGet(env, mark)) return;
  await kvPut(env, mark, '1', 400 * DAY_S);
  await writeBotMessage(env, 'group', '', EID_LINES[kind], 'party', `bot_eid_${kind}_${h.year}`).catch((e) => {
    if (!/ALREADY_EXISTS|FAILED_PRECONDITION|\b409\b/.test(String((e as Error)?.message || e))) throw e;
  });
}

/* ============================== Caller ============================== */

interface Claims {
  uid: string;
  email?: string;
  email_verified?: boolean;
  phone_number?: string;
  firebase?: { sign_in_provider?: string };
}

interface Caller {
  uid: string;
  name: string;
  approved: boolean;
  pending: boolean;
  admin: boolean;
  guest: boolean;
}

/** Per-isolate memory: a caller's membership barely changes, so most requests read nothing. */
const callers = new Map<string, { at: number; caller: Caller }>();

async function loadCaller(env: Env, claims: Claims): Promise<Caller> {
  const hit = callers.get(claims.uid);
  if (hit && Date.now() - hit.at < 600_000) return hit.caller;
  const caller = await readCaller(env, claims);
  callers.set(claims.uid, { at: Date.now(), caller });
  return caller;
}

async function readCaller(env: Env, claims: Claims): Promise<Caller> {
  const verified = claims.email_verified === true || claims.firebase?.sign_in_provider === 'phone';
  const [member, adminDoc, guest] = await getDocs(env, [
    `members/${claims.uid}`,
    `admins/${claims.uid}`,
    `guestSessions/${claims.uid}`,
  ]);
  const bootstrap =
    (env.BOOTSTRAP_ADMIN_EMAIL &&
      claims.email?.toLowerCase() === env.BOOTSTRAP_ADMIN_EMAIL.toLowerCase() &&
      claims.email_verified === true) ||
    (env.BOOTSTRAP_ADMIN_PHONE &&
      claims.phone_number === env.BOOTSTRAP_ADMIN_PHONE &&
      claims.firebase?.sign_in_provider === 'phone');
  const admin = verified && Boolean(bootstrap || adminDoc);
  const status = member ? String(member.approvalStatus || '') : '';
  const guestActive =
    !!guest && Number(guest.seatNumber) >= 1 && Number(guest.expiresAtMs || 0) > Date.now();
  return {
    uid: claims.uid,
    name: String(member?.displayName || guest?.guestName || ''),
    approved: verified && (admin || status === 'approved'),
    pending: verified && status === 'pending',
    admin,
    guest: verified && guestActive,
  };
}

/* ============================== /media (R2) ============================== */

const MEDIA_KINDS: Record<string, number> = {
  avatar: 3 << 20,
  portrait: 3 << 20,
  chat_image: 8 << 20,
  chat_voice: 6 << 20,
  chat_video: 25 << 20,
  chat_file: 25 << 20,
  radio_audio: 12 << 20,
  sticker: 600 << 10,
  sticker_src: 8 << 20,
  game_rom: 64 << 20, // the admin's shelf (Game Boy Advance games reach 32 MB)
};

/** Who may upload: approved members and active guests (kept 10 min per uid, so most uploads cost no read). */
const uploaders = new Map<string, { at: number; ok: boolean; admin: boolean }>();

async function canUpload(env: Env, claims: Claims) {
  const hit = uploaders.get(claims.uid);
  if (hit && Date.now() - hit.at < 600_000) return hit;
  const caller = await loadCaller(env, claims);
  const v = { at: Date.now(), ok: caller.approved || caller.guest, admin: caller.admin };
  uploaders.set(claims.uid, v);
  return v;
}

async function handleMediaUpload(req: Request, env: Env, claims: Claims, cors: Record<string, string>) {
  if (!env.MEDIA) return json({ error: 'media off' }, 503, cors);
  const kind = (req.headers.get('X-Media-Kind') || '').trim();
  const max = MEDIA_KINDS[kind];
  if (!max) return json({ error: 'kind' }, 400, cors);
  const who = await canUpload(env, claims);
  if (!who.ok) return json({ error: 'forbidden' }, 403, cors);
  if (kind === 'game_rom' && !who.admin) return json({ error: 'forbidden' }, 403, cors);
  const declared = Number(req.headers.get('Content-Length') || '0');
  if (declared > max) return json({ error: 'too big' }, 413, cors);
  const body = await req.arrayBuffer();
  if (body.byteLength === 0) return json({ error: 'empty' }, 400, cors);
  if (body.byteLength > max) return json({ error: 'too big' }, 413, cors);
  const type = (req.headers.get('Content-Type') || 'application/octet-stream').slice(0, 64);
  // A file that must not live forever (a story): the app says for how long. The Worker removes
  // it itself when the time is up (hourly sweep), and the owner's app can remove it earlier.
  const ttl = Math.floor(Number(req.headers.get('X-Media-Ttl') || '0'));
  const temp = Number.isFinite(ttl) && ttl >= 60;
  const keep = temp ? Math.min(ttl, 172_800) : 0;
  const key = `${temp ? 'tmp_' : ''}${kind}/${crypto.randomUUID()}${crypto.randomUUID().slice(0, 8)}`;
  await env.MEDIA.put(key, body, {
    httpMetadata: { contentType: type, cacheControl: 'public, max-age=31536000, immutable' },
    customMetadata: temp ? { owner: claims.uid, expires: String(Date.now() + keep * 1000) } : { owner: claims.uid },
  });
  return json({ key, size: body.byteLength }, 200, cors);
}

const MEDIA_KEY_RE = /^[a-z_]+\/[0-9a-f-]{36,60}$/;

/**
 * «رف عبدالعزيز»: a game's automatic cover (libretro box art) kept in our R2 once, so his brothers'
 * phones get it from us like his own covers (admin only; libretro's thumbnails only; ≤ 3 MB image).
 */
async function handleBoxart(req: Request, env: Env, claims: Claims, cors: Record<string, string>) {
  if (!env.MEDIA) return json({ error: 'media off' }, 503, cors);
  const who = await canUpload(env, claims);
  if (!who.ok || !who.admin) return json({ error: 'forbidden' }, 403, cors);
  let src = '';
  try {
    src = String(((await req.json()) as { url?: unknown }).url || '');
  } catch {
    return json({ error: 'bad' }, 400, cors);
  }
  if (!/^https:\/\/thumbnails\.libretro\.com\/[^?#]{1,300}\.png$/.test(src)) return json({ error: 'url' }, 400, cors);
  const res = await fetch(src, { cf: { cacheTtl: 86400 } } as RequestInit).catch(() => null);
  if (!res || !res.ok) return json({ error: `boxart ${res?.status || 'fetch'}` }, 404, cors);
  const type = (res.headers.get('Content-Type') || 'image/png').slice(0, 64);
  if (!type.startsWith('image/')) return json({ error: 'not an image' }, 415, cors);
  const body = await res.arrayBuffer();
  if (body.byteLength === 0 || body.byteLength > 3 << 20) return json({ error: 'size' }, 413, cors);
  const key = `chat_image/${crypto.randomUUID()}${crypto.randomUUID().slice(0, 8)}`;
  await env.MEDIA.put(key, body, {
    httpMetadata: { contentType: type, cacheControl: 'public, max-age=31536000, immutable' },
    customMetadata: { owner: claims.uid },
  });
  return json({ key, size: body.byteLength, type }, 200, cors);
}

/** The owner deletes one of their files for good (R2 and this edge's cached copy). */
async function handleMediaDelete(req: Request, env: Env, claims: Claims, cors: Record<string, string>) {
  if (!env.MEDIA) return json({ error: 'media off' }, 503, cors);
  let key = '';
  try {
    key = String(((await req.json()) as { key?: unknown }).key || '');
  } catch {
    return json({ error: 'bad' }, 400, cors);
  }
  if (!MEDIA_KEY_RE.test(key)) return json({ error: 'key' }, 400, cors);
  const head = await env.MEDIA.head(key);
  if (!head) return json({ ok: true, gone: true }, 200, cors);
  if (head.customMetadata?.owner !== claims.uid) return json({ error: 'forbidden' }, 403, cors);
  await env.MEDIA.delete(key);
  try {
    const cache = (caches as unknown as { default: Cache }).default;
    await cache.delete(new Request(new URL(`/media/${key}`, req.url).toString(), { method: 'GET' }));
  } catch {
    // the cached copy expires by itself
  }
  return json({ ok: true }, 200, cors);
}

/** Hourly: removes files whose time is up (stories), even if their owner never opens the app again. */
async function sweepTempMedia(env: Env) {
  if (!env.MEDIA) return;
  const now = Date.now();
  let cursor: string | undefined;
  for (let page = 0; page < 5; page += 1) {
    // `include` is needed for R2 to send the metadata back (older type packages don't list it).
    const opts = { prefix: 'tmp_', limit: 1000, cursor, include: ['customMetadata'] } as R2ListOptions & { include: string[] };
    const l = await env.MEDIA.list(opts);
    const dead = l.objects
      .filter((o) => {
        const at = Number(o.customMetadata?.expires || 0);
        return at > 0 && at < now;
      })
      .map((o) => o.key);
    if (dead.length > 0) await env.MEDIA.delete(dead);
    if (!l.truncated) break;
    cursor = l.cursor;
  }
}

async function serveMedia(req: Request, env: Env, url: URL, ctx: ExecutionContext): Promise<Response> {
  const open: Record<string, string> = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges',
  };
  if (!env.MEDIA) return new Response('media off', { status: 503, headers: open });
  const key = decodeURIComponent(url.pathname.slice('/media/'.length));
  if (!MEDIA_KEY_RE.test(key)) return new Response('not found', { status: 404, headers: open });

  // Whole files come from Cloudflare's edge cache after the first view; ranges go to R2.
  const range = req.headers.get('Range');
  const cache = (caches as unknown as { default: Cache }).default;
  const cacheKey = new Request(url.toString(), { method: 'GET' });
  if (!range && req.method === 'GET') {
    const hit = await cache.match(cacheKey);
    if (hit) return hit;
  }
  const obj = await env.MEDIA.get(key, range ? { range: req.headers } : undefined);
  if (!obj) return new Response('not found', { status: 404, headers: open });
  const headers = new Headers(open);
  obj.writeHttpMetadata(headers);
  headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  headers.set('Accept-Ranges', 'bytes');
  headers.set('ETag', obj.httpEtag);
  const body = 'body' in obj ? (obj as R2ObjectBody).body : null;
  if (range && obj.range) {
    const r = obj.range as { offset?: number; length?: number };
    const start = r.offset ?? 0;
    const len = r.length ?? obj.size - start;
    headers.set('Content-Range', `bytes ${start}-${start + len - 1}/${obj.size}`);
    headers.set('Content-Length', String(len));
    return new Response(req.method === 'HEAD' ? null : body, { status: 206, headers });
  }
  headers.set('Content-Length', String(obj.size));
  const res = new Response(req.method === 'HEAD' ? null : body, { status: 200, headers });
  if (req.method === 'GET') ctx.waitUntil(cache.put(cacheKey, res.clone()).catch(() => {}));
  return res;
}

/* ============================== /preview (link cards) ============================== */

function metaContent(html: string, names: string[]): string | undefined {
  for (const n of names) {
    const re = new RegExp(
      `<meta[^>]+(?:property|name)=["']${n}["'][^>]*content=["']([^"']*)["']|<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${n}["']`,
      'i'
    );
    const m = html.match(re);
    const v = (m?.[1] ?? m?.[2] ?? '').trim();
    if (v) return decodeEntities(v);
  }
  return undefined;
}

function decodeEntities(s: string) {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)));
}

async function oembed(endpoint: string, target: string) {
  const r = await fetch(`${endpoint}?url=${encodeURIComponent(target)}&format=json`, {
    signal: AbortSignal.timeout(4000),
  });
  if (!r.ok) return null;
  const j = (await r.json()) as { title?: string; thumbnail_url?: string; provider_name?: string; author_name?: string };
  return { title: j.title, image: j.thumbnail_url, site: j.provider_name || j.author_name };
}

async function handlePreview(req: Request, claims: Claims, cors: Record<string, string>, ctx: ExecutionContext) {
  if (!claims.uid) return json({ error: 'auth' }, 401, cors);
  const { url: raw } = (await req.json().catch(() => ({}))) as { url?: string };
  let target: URL;
  try {
    target = new URL(String(raw || ''));
  } catch {
    return json({ error: 'url' }, 400, cors);
  }
  if (!/^https?:$/.test(target.protocol)) return json({ error: 'url' }, 400, cors);

  const cache = (caches as unknown as { default: Cache }).default;
  const key = new Request(`https://preview.alemara/${encodeURIComponent(target.toString())}`);
  const hit = await cache.match(key);
  if (hit) return json(await hit.json(), 200, cors);

  let out: { title?: string; image?: string; site?: string; description?: string } = {};
  const host = target.hostname.replace(/^www\.|^m\./, '');
  try {
    if (host === 'youtu.be' || host.endsWith('youtube.com')) {
      out = (await oembed('https://www.youtube.com/oembed', target.toString())) || {};
    } else if (host.endsWith('tiktok.com')) {
      out = (await oembed('https://www.tiktok.com/oembed', target.toString())) || {};
    }
    if (!out.title) {
      const r = await fetch(target.toString(), {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; alemara-preview; +https://alemara-app.vercel.app)', Accept: 'text/html' },
        redirect: 'follow',
        signal: AbortSignal.timeout(5000),
      });
      const type = r.headers.get('content-type') || '';
      if (r.ok && type.includes('text/html')) {
        const html = (await r.text()).slice(0, 300_000);
        const title = metaContent(html, ['og:title', 'twitter:title']) || html.match(/<title[^>]*>([^<]{1,300})<\/title>/i)?.[1]?.trim();
        let image = metaContent(html, ['og:image', 'og:image:url', 'twitter:image']);
        if (image) {
          try {
            image = new URL(image, r.url || target.toString()).toString();
          } catch {
            image = undefined;
          }
        }
        out = {
          title: title ? decodeEntities(title) : out.title,
          image: image || out.image,
          site: metaContent(html, ['og:site_name']) || out.site,
          description: metaContent(html, ['og:description', 'description']),
        };
      }
    }
  } catch {
    /* no card */
  }
  const clean = {
    title: out.title?.slice(0, 200),
    image: out.image && /^https:\/\//.test(out.image) ? out.image.slice(0, 600) : undefined,
    site: out.site?.slice(0, 60),
    description: out.description?.slice(0, 200),
  };
  ctx.waitUntil(
    cache
      .put(key, new Response(JSON.stringify(clean), { headers: { 'Cache-Control': 'public, max-age=86400' } }))
      .catch(() => {})
  );
  return json(clean, 200, cors);
}

/* ============================== /turn ============================== */

let turnCache: { at: number; servers: unknown[] } | null = null;

async function handleTurn(env: Env, claims: Claims, cors: Record<string, string>) {
  const caller = await loadCaller(env, claims);
  if (!caller.approved) return json({ error: 'not a member' }, 403, cors);
  const stun = [{ urls: 'stun:stun.cloudflare.com:3478' }];
  if (!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN) {
    return json({ iceServers: stun, turnError: 'TURN_KEY_ID / TURN_KEY_API_TOKEN not set on the Worker' }, 200, cors);
  }
  // Credentials live 24h; hand out the same set for 30 minutes to save API calls.
  if (!turnCache || Date.now() - turnCache.at > 30 * 60 * 1000) {
    const res = await fetch(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ttl: 86400 }),
      }
    );
    if (!res.ok) {
      const text = await res.text();
      console.error('turn api', res.status, text);
      return json({ iceServers: stun, turnError: `Cloudflare TURN API ${res.status}: ${text.slice(0, 200)}` }, 200, cors);
    }
    const data = (await res.json()) as { iceServers?: unknown };
    const list = (Array.isArray(data.iceServers) ? data.iceServers : data.iceServers ? [data.iceServers] : []) as {
      urls: string | string[];
      username?: string;
      credential?: string;
    }[];
    // Port 53 URLs are blocked by some browsers; drop them (Cloudflare's own advice).
    const cleaned = list
      .map((s) => ({
        ...s,
        urls: (Array.isArray(s.urls) ? s.urls : [s.urls]).filter((u) => !/:53(\?|$)/.test(u)),
      }))
      .filter((s) => s.urls.length > 0);
    if (!cleaned.some((s) => s.urls.some((u) => /^turns?:/.test(u)))) {
      return json({ iceServers: stun, turnError: 'Cloudflare TURN API returned no turn: URLs' }, 200, cors);
    }
    turnCache = { at: Date.now(), servers: cleaned };
  }
  return json({ iceServers: turnCache.servers }, 200, cors);
}

/* ============================== /push ============================== */

async function handlePush(
  req: Request,
  env: Env,
  ctx: ExecutionContext,
  claims: Claims,
  cors: Record<string, string>
) {
  const raw = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!raw || !PUSH_TYPES.includes(raw.type as PushType)) return json({ error: 'bad type' }, 400, cors);
  const payload: PushPayload = {
    type: raw.type as PushType,
    title: clip(raw.title, 80) || 'الإمارة',
    body: clip(raw.body, 180),
    url: typeof raw.url === 'string' && raw.url.startsWith('/') && !raw.url.startsWith('//') ? raw.url.slice(0, 200) : '/',
    tag: clip(raw.tag, 64) || undefined,
  };
  const targets = uidList(raw.targets, 30);
  const exclude = new Set(uidList(raw.exclude, 60));
  const caller = await loadCaller(env, claims);

  let recipients: string[];
  if (payload.type === 'test') {
    recipients = [caller.uid];
  } else if (payload.type === 'approval' && caller.pending) {
    // Someone at the door: tell the admins.
    recipients = await listAdmins(env);
  } else if (payload.type === 'approval') {
    if (!caller.admin || !targets) return json({ error: 'forbidden' }, 403, cors);
    recipients = targets;
  } else if (caller.approved || (caller.guest && payload.type === 'message' && !targets)) {
    const approved = await listApprovedMembers(env);
    recipients = targets ? targets.filter((u) => approved.has(u)) : [...approved.keys()];
  } else {
    return json({ error: 'forbidden' }, 403, cors);
  }

  recipients = [...new Set(recipients)].filter((u) => !exclude.has(u));
  if (payload.type !== 'test') recipients = recipients.filter((u) => u !== caller.uid);
  if (recipients.length === 0) return json({ sent: 0 }, 200, cors);

  if (payload.type === 'test') {
    // The system check wants to see what FCM said, so wait for it.
    const report: FcmResult[] = [];
    const sent = await sendToUsers(env, recipients, payload, { senderUid: null, isGroupBroadcast: false, report });
    return json(
      {
        sent,
        tokens: report.length,
        results: report.map((r) => ({ token: `…${r.token.slice(-8)}`, status: r.status, ok: r.ok, removed: r.dead, error: r.error })),
        note: report.length === 0 ? 'no fcmTokens saved on users/' + caller.uid : undefined,
      },
      200,
      cors
    );
  }

  const isGroupBroadcast = !targets;
  const work = sendToUsers(env, recipients, payload, { senderUid: caller.uid, isGroupBroadcast });
  ctx.waitUntil(work.catch((e) => console.error('send failed', e)));
  return json({ queued: recipients.length }, 202, cors);
}

/** Who wants which push. Defaults to "all". */
function wants(pref: string, type: PushType): boolean {
  if (type === 'test') return true;
  // The adhan has its own switch (members/{uid}.prayerNotify); "none" still means none.
  if (type === 'adhan') return pref !== 'none';
  switch (pref) {
    case 'none':
      return false;
    case 'mentions':
      return type === 'mention' || type === 'call' || type === 'approval' || type === 'game';
    case 'important':
      return type === 'call' || type === 'event' || type === 'jamia' || type === 'approval';
    default:
      return true;
  }
}

async function sendToUsers(
  env: Env,
  uids: string[],
  payload: PushPayload,
  opts: { senderUid: string | null; isGroupBroadcast: boolean; report?: FcmResult[] }
): Promise<number> {
  const users = await userDocs(env, uids);
  const jobs: Promise<void>[] = [];
  let sent = 0;
  users.forEach((u, i) => {
    if (!u) return;
    const uid = uids[i];
    const pref = String(u.notifyPref || 'all');
    if (!wants(pref, payload.type)) return;
    // Muted members: their group messages and stories stay quiet for me.
    const muted = Array.isArray(u.mutedUids) ? (u.mutedUids as string[]) : [];
    if (
      opts.senderUid &&
      muted.includes(opts.senderUid) &&
      ((payload.type === 'message' && opts.isGroupBroadcast) || payload.type === 'story' || payload.type === 'majlis')
    ) {
      return;
    }
    const tokens = Array.isArray(u.fcmTokens) ? (u.fcmTokens as string[]).filter((t) => typeof t === 'string') : [];
    for (const token of tokens) {
      sent += 1;
      jobs.push(
        sendFcm(env, token, payload)
          .catch((e): FcmResult => ({ token, ok: false, status: 0, dead: false, error: String((e as Error)?.message || e).slice(0, 300) }))
          .then(async (r) => {
            opts.report?.push(r);
            if (r.dead) await removeToken(env, uid, token);
          })
      );
    }
  });
  await Promise.allSettled(jobs);
  return sent;
}

interface FcmResult {
  token: string;
  ok: boolean;
  status: number;
  /** The token is gone for good (and was removed from the user doc). */
  dead: boolean;
  error: string | null;
}

async function sendFcm(env: Env, token: string, p: PushPayload): Promise<FcmResult> {
  const access = await googleAccessToken(env);
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/messages:send`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: {
        token,
        // Data-only: the app's service worker (push-sw.js) builds the notification.
        data: {
          type: p.type,
          title: p.title,
          body: p.body,
          url: p.url,
          tag: p.tag || '',
          icon: '/pwa-192x192.png',
        },
        webpush: {
          headers: {
            // A challenge only matters for a minute or so: it goes out at once, and not a day late.
            Urgency: p.type === 'call' || p.type === 'game' ? 'high' : 'normal',
            TTL: p.type === 'call' ? '45' : p.type === 'game' ? '600' : String(24 * 3600),
          },
        },
      },
    }),
  });
  if (res.ok) return { token, ok: true, status: res.status, dead: false, error: null };
  const text = await res.text();
  // Only a token FCM says is unregistered/invalid is dropped. A plain INVALID_ARGUMENT
  // can also be our payload's fault, and must not wipe a good device.
  const dead =
    res.status === 404 ||
    /UNREGISTERED|registration-token-not-registered/.test(text) ||
    (/INVALID_ARGUMENT/.test(text) && /registration token/i.test(text));
  if (!dead) console.error('fcm', res.status, text.slice(0, 300));
  return { token, ok: false, status: res.status, dead, error: text.slice(0, 300) };
}

/* ============================== Reminders (cron) ============================== */

async function runReminders(env: Env) {
  const state = (await getDoc(env, 'pushState/reminders')) || {};
  const sent: Record<string, number> = (state.sent as Record<string, number>) || {};
  const now = Date.now();
  const offsetMin = Number(env.TZ_OFFSET_MINUTES || '180');
  const approved = await listApprovedMembers(env);
  const everyone = [...approved.keys()];
  let changed = false;

  // Events: a day before, and two hours before.
  const events = await runQuery(env, { from: [{ collectionId: 'events' }], limit: 50 });
  for (const ev of events) {
    const when = parseLocalIso(String(ev.data.dateTimeIso || ''), offsetMin);
    if (!when || when < now) continue;
    const left = when - now;
    const title = String(ev.data.title || 'مناسبة');
    const place = String(ev.data.place || '');
    const dayKey = `ev:${ev.id}:day`;
    const soonKey = `ev:${ev.id}:soon`;
    if (left <= 2 * 3600e3 && !sent[soonKey]) {
      sent[soonKey] = now;
      sent[dayKey] = sent[dayKey] || now;
      changed = true;
      await sendToUsers(env, everyone, {
        type: 'event',
        title: `${title} بعد شوي ⏰`,
        body: place ? `في ${place}، لا تتأخر` : 'لا تتأخر',
        url: '/?tab=events',
        tag: `event-${ev.id}`,
      }, { senderUid: null, isGroupBroadcast: false });
    } else if (left <= 24 * 3600e3 && left > 3 * 3600e3 && !sent[dayKey]) {
      sent[dayKey] = now;
      changed = true;
      await sendToUsers(env, everyone, {
        type: 'event',
        title: `تذكير: ${title} بكرة`,
        body: place ? `في ${place}، نشوفك هناك` : 'نشوفك هناك',
        url: '/?tab=events',
        tag: `event-${ev.id}`,
      }, { senderUid: null, isGroupBroadcast: false });
    }
  }

  // Jamia: deadline within a day → remind whoever hasn't paid yet.
  const cols = await runQuery(env, {
    from: [{ collectionId: 'collections' }],
    where: { fieldFilter: { field: { fieldPath: 'status' }, op: 'EQUAL', value: { stringValue: 'open' } } },
    limit: 25,
  });
  for (const c of cols) {
    const deadline = parseLocalIso(String(c.data.deadlineIso || ''), offsetMin, true);
    if (!deadline) continue;
    const left = deadline - now;
    const key = `jm:${c.id}:due`;
    if (left > 0 && left <= 24 * 3600e3 && !sent[key]) {
      sent[key] = now;
      changed = true;
      const contribs = await runQuery(env, { from: [{ collectionId: 'contributions' }], limit: 100 }, `collections/${c.id}`);
      const paid = new Set(contribs.filter((x) => x.data.paid === true).map((x) => x.id));
      const unpaid = everyone.filter((u) => !paid.has(u));
      if (unpaid.length > 0) {
        await sendToUsers(env, unpaid, {
          type: 'jamia',
          title: `باقي يوم على «${String(c.data.title || 'الجمعية')}» 💰`,
          body: 'لا تنسى تدفع حصتك وتأشّر عليها بالتطبيق',
          url: '/?tab=jamia',
          tag: `jamia-${c.id}`,
        }, { senderUid: null, isGroupBroadcast: false });
      }
    }
  }

  // Forget keys older than a week.
  for (const [k, at] of Object.entries(sent)) {
    if (now - at > 7 * 24 * 3600e3) {
      delete sent[k];
      changed = true;
    }
  }
  if (changed) await setDocFields(env, 'pushState/reminders', { sent: toValue(sent) });
}

/* ============================== Adhan (cron, every minute) ============================== */

/** A prayer's adhan is handled within this long after its time (a missed cron minute is fine). */
const ADHAN_WINDOW_MS = 10 * 60_000;
const DAY_S = 24 * 3600;

/** Per-isolate memory in front of KV, so most minutes cost no read at all. */
const mem = new Map<string, { at: number; value: unknown }>();

async function cached<T>(env: Env, key: string, ttlS: number, load: () => Promise<T>): Promise<T> {
  const hit = mem.get(key);
  if (hit && Date.now() - hit.at < Math.min(ttlS, 3600) * 1000) return hit.value as T;
  if (env.ALEMARA_KV) {
    const kv = await env.ALEMARA_KV.get(key, 'json').catch(() => null);
    if (kv !== null) {
      mem.set(key, { at: Date.now(), value: kv });
      return kv as T;
    }
  }
  const value = await load();
  mem.set(key, { at: Date.now(), value });
  if (env.ALEMARA_KV) {
    await env.ALEMARA_KV.put(key, JSON.stringify(value), { expirationTtl: Math.max(60, ttlS) }).catch(() => {});
  }
  return value;
}

/** Today's times: KV → prayerTimes/{date} → the calculation (also saved to Firestore). */
async function dayTimes(env: Env, key: string): Promise<DayTimes> {
  return cached(env, `times:${key}`, 2 * DAY_S, async () => {
    const doc = await getDoc(env, `prayerTimes/${key}`).catch(() => null);
    const stored = doc ? { ...doc, date: key } : null;
    if (isDayTimes(stored, key)) return { ...stored, source: stored.source === 'adhan' ? 'adhan' : 'athkarapp' } as DayTimes;
    const calc = computeDayTimes(key);
    await writePrayerDay(env, calc).catch((e) => console.error('prayerTimes write', e));
    return calc;
  });
}

async function writePrayerDay(env: Env, d: DayTimes) {
  const fields: Record<string, FsValue> = { date: toValue(d.date), source: toValue(d.source) };
  PRAYER_KEYS.forEach((k) => (fields[k] = toValue(d[k])));
  await commitWrites(env, [
    {
      update: { name: docName(env, `prayerTimes/${d.date}`), fields },
      updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
    },
  ]);
}

/**
 * Once a day: read the athkarapp Mosul page and store the days of its table that are
 * today or later; any of the next 7 days still missing is filled from the calculation.
 */
async function scrapePrayerTimes(env: Env, todayKey: string, fetchHtml = fetchAthkar) {
  let scraped: DayTimes[] = [];
  try {
    scraped = parseAthkarTable(await fetchHtml(), todayKey).filter(looksRight);
  } catch (e) {
    console.error('athkarapp scrape', e);
  }
  const want = Array.from({ length: 7 }, (_, i) => addDaysKey(todayKey, i));
  const lastKey = addDaysKey(todayKey, 10);
  const fresh = scraped.filter((d) => d.date >= todayKey && d.date <= lastKey);
  const have = new Set(fresh.map((d) => d.date));
  const existing = await getDocs(env, want.map((k) => `prayerTimes/${k}`));
  const writes = [...fresh];
  want.forEach((k, i) => {
    if (!have.has(k) && !existing[i]) writes.push(computeDayTimes(k));
  });
  for (const d of writes) await writePrayerDay(env, d);
  // The cached day may have changed.
  for (const d of writes) {
    mem.delete(`times:${d.date}`);
    await env.ALEMARA_KV?.delete(`times:${d.date}`).catch(() => {});
  }
  return { scraped: scraped.length, written: writes.map((d) => `${d.date}:${d.source}`) };
}

async function fetchAthkar(): Promise<string> {
  const res = await fetch(MOSUL.source, { headers: { 'User-Agent': 'alemara-push (prayer times)', Accept: 'text/html' } });
  if (!res.ok) throw new Error(`athkarapp ${res.status}`);
  return res.text();
}

interface AdhanSubscriber {
  uid: string;
  prayers: string[] | null;
}

/** Approved members who want the adhan push (on unless they switched it off). */
async function adhanSubscribers(env: Env): Promise<AdhanSubscriber[]> {
  return cached(env, 'adhan:subs', 3 * 3600, async () => {
    const members = await listApprovedMembers(env);
    const out: AdhanSubscriber[] = [];
    members.forEach((m, uid) => {
      const p = (m.prayerNotify || {}) as { enabled?: unknown; prayers?: unknown };
      if (p.enabled === false) return;
      out.push({ uid, prayers: Array.isArray(p.prayers) ? (p.prayers as string[]) : null });
    });
    return out;
  });
}

/** The admin's "رسالة الأذان بالقروب" (on unless switched off). */
async function adhanGroupMessageOn(env: Env): Promise<boolean> {
  return cached(env, 'adhan:groupMsg', 3 * 3600, async () => {
    const s = await getDoc(env, 'diwaniyaSettings/main').catch(() => null);
    return s?.adhanGroupMessage !== false;
  });
}

async function runAdhan(env: Env, nowMs: number, opts: { fetchHtml?: () => Promise<string> } = {}) {
  const todayKey = baghdadDateKey(nowMs);

  // The daily scrape: the first run of the day after 00:05 (Baghdad).
  const minuteOfDay = Math.floor(((nowMs + MOSUL.utcOffsetMin * 60_000) % 86_400_000) / 60_000);
  if (minuteOfDay >= 5) {
    const flag = `scraped:${todayKey}`;
    const done = mem.has(flag) || (env.ALEMARA_KV ? (await env.ALEMARA_KV.get(flag).catch(() => null)) !== null : minuteOfDay !== 5);
    if (!done) {
      mem.set(flag, { at: nowMs, value: 1 });
      await env.ALEMARA_KV?.put(flag, '1', { expirationTtl: 2 * DAY_S }).catch(() => {});
      const r = await scrapePrayerTimes(env, todayKey, opts.fetchHtml).catch((e) => console.error('scrape', e));
      if (r) console.log('prayer times', JSON.stringify(r));
    }
  }

  const times = await dayTimes(env, todayKey);
  const due = ADHAN_KEYS.filter((k) => {
    const at = baghdadToMs(todayKey, times[k]);
    return nowMs >= at && nowMs < at + ADHAN_WINDOW_MS;
  });
  const results: string[] = [];
  for (const k of due) results.push(await announceAdhan(env, todayKey, k));
  return results;
}

/**
 * One prayer, once: the group line and the push each sit behind a create-only write with
 * the fixed id adhan_YYYY-MM-DD_<prayer>, so a second run (or a second isolate) does nothing.
 */
async function announceAdhan(env: Env, dateKey: string, k: AdhanKey): Promise<string> {
  const id = `adhan_${dateKey}_${k}`;
  const doneKey = `done:${id}`;
  if (mem.has(doneKey)) return `${id}: done`;
  if (env.ALEMARA_KV && (await env.ALEMARA_KV.get(doneKey).catch(() => null)) !== null) {
    mem.set(doneKey, { at: Date.now(), value: 1 });
    return `${id}: done`;
  }
  const name = PRAYER_NAMES[k];

  // 1) The line in the group (system, no sender; members can't write these).
  let line = 'off';
  if (await adhanGroupMessageOn(env)) {
    line = (await createOnce(env, `groupMessages/${id}`, {
      type: toValue('system'),
      kind: toValue('adhan'),
      prayer: toValue(k),
      date: toValue(dateKey),
      text: toValue(`🕌 حان وقت صلاة ${name} · ${MOSUL.city}`),
    }))
      ? 'written'
      : 'exists';
  }

  // 2) The push, behind its own lock.
  let push = 'exists';
  if (await createOnce(env, `pushState/${id}`, { prayer: toValue(k), date: toValue(dateKey) })) {
    const subs = (await adhanSubscribers(env)).filter((s) => !s.prayers || s.prayers.includes(k));
    const sent = await sendToUsers(
      env,
      subs.map((s) => s.uid),
      {
        type: 'adhan',
        title: `حان وقت صلاة ${name} · ${MOSUL.city}`,
        body: 'حيّ على الصلاة 🕌',
        url: '/',
        tag: `adhan-${k}`,
      },
      { senderUid: null, isGroupBroadcast: false }
    );
    push = `sent to ${subs.length} members (${sent} devices)`;
  }

  mem.set(doneKey, { at: Date.now(), value: 1 });
  await env.ALEMARA_KV?.put(doneKey, '1', { expirationTtl: 2 * DAY_S }).catch(() => {});
  return `${id}: line ${line}, push ${push}`;
}

/** Create a doc only if it doesn't exist (createdAt = server time). false = it was already there. */
async function createOnce(env: Env, path: string, fields: Record<string, FsValue>): Promise<boolean> {
  try {
    await commitWrites(env, [
      {
        update: { name: docName(env, path), fields },
        currentDocument: { exists: false },
        updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
      },
    ]);
    return true;
  } catch (e) {
    if (/ALREADY_EXISTS|FAILED_PRECONDITION|\b409\b/.test(String((e as Error)?.message || e))) return false;
    throw e;
  }
}

async function commitWrites(env: Env, writes: unknown[]) {
  const res = await fsFetch(env, `${docsBase(env)}:commit`, { method: 'POST', body: JSON.stringify({ writes }) });
  if (!res.ok) throw new Error(`firestore commit ${res.status}: ${(await res.text()).slice(0, 300)}`);
}

/** "2026-12-05T20:00" typed in the app (local time) → epoch ms. */
function parseLocalIso(iso: string, offsetMin: number, endOfDay = false): number | null {
  if (!iso) return null;
  if (/[zZ]|[+-]\d\d:?\d\d$/.test(iso)) {
    const t = Date.parse(iso);
    return Number.isNaN(t) ? null : t;
  }
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
  if (!m) return null;
  const [, y, mo, d, h, mi] = m;
  const hours = h ? Number(h) : endOfDay ? 23 : 0;
  const mins = mi ? Number(mi) : endOfDay ? 59 : 0;
  return Date.UTC(Number(y), Number(mo) - 1, Number(d), hours, mins) - offsetMin * 60_000;
}

/* ============================== Firestore REST ============================== */

type Fields = Record<string, unknown>;

const docsBase = (env: Env) =>
  `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/${encodeURIComponent(
    env.FIRESTORE_DATABASE_ID || '(default)'
  )}/documents`;
const docName = (env: Env, path: string) =>
  `projects/${env.FIREBASE_PROJECT_ID}/databases/${env.FIRESTORE_DATABASE_ID || '(default)'}/documents/${path}`;

async function fsFetch(env: Env, url: string, init?: RequestInit) {
  const access = await googleAccessToken(env);
  return fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json', ...(init?.headers || {}) },
  });
}

async function getDoc(env: Env, path: string): Promise<Fields | null> {
  const res = await fsFetch(env, `${docsBase(env)}/${path}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`firestore get ${path}: ${res.status}`);
  const d = (await res.json()) as { fields?: Record<string, FsValue> };
  return decodeFields(d.fields || {});
}

async function getDocs(env: Env, paths: string[]): Promise<(Fields | null)[]> {
  if (paths.length === 0) return [];
  const names = paths.map((p) => docName(env, p));
  const res = await fsFetch(env, `${docsBase(env)}:batchGet`, {
    method: 'POST',
    body: JSON.stringify({ documents: names }),
  });
  if (!res.ok) throw new Error(`firestore batchGet: ${res.status} ${await res.text()}`);
  const rows = (await res.json()) as { found?: { name: string; fields?: Record<string, FsValue> }; missing?: string }[];
  const byName = new Map<string, Fields>();
  rows.forEach((r) => {
    if (r.found) byName.set(r.found.name, decodeFields(r.found.fields || {}));
  });
  return names.map((n) => byName.get(n) || null);
}

async function runQuery(
  env: Env,
  structuredQuery: Record<string, unknown>,
  parentPath = ''
): Promise<{ id: string; data: Fields }[]> {
  const url = parentPath ? `${docsBase(env)}/${parentPath}:runQuery` : `${docsBase(env)}:runQuery`;
  const res = await fsFetch(env, url, { method: 'POST', body: JSON.stringify({ structuredQuery }) });
  if (!res.ok) throw new Error(`firestore runQuery: ${res.status} ${await res.text()}`);
  const rows = (await res.json()) as { document?: { name: string; fields?: Record<string, FsValue> } }[];
  return rows
    .filter((r) => r.document)
    .map((r) => ({
      id: r.document!.name.split('/').pop() as string,
      data: decodeFields(r.document!.fields || {}),
    }));
}

/** users/{uid} (FCM tokens, notify settings), kept 15 minutes per isolate. */
const userCache = new Map<string, { at: number; doc: Fields | null }>();

async function userDocs(env: Env, uids: string[]): Promise<(Fields | null)[]> {
  const now = Date.now();
  const missing = uids.filter((u) => {
    const hit = userCache.get(u);
    return !hit || now - hit.at > 15 * 60_000;
  });
  if (missing.length > 0) {
    const docs = await getDocs(env, missing.map((u) => `users/${u}`));
    missing.forEach((u, i) => userCache.set(u, { at: now, doc: docs[i] }));
  }
  return uids.map((u) => userCache.get(u)?.doc ?? null);
}

let approvedCache: { at: number; map: Map<string, Fields> } | null = null;

async function listApprovedMembers(env: Env): Promise<Map<string, Fields>> {
  if (approvedCache && Date.now() - approvedCache.at < 10 * 60_000) return approvedCache.map;
  const map = await readApprovedMembers(env);
  approvedCache = { at: Date.now(), map };
  return map;
}

async function readApprovedMembers(env: Env): Promise<Map<string, Fields>> {
  const rows = await runQuery(env, {
    from: [{ collectionId: 'members' }],
    where: { fieldFilter: { field: { fieldPath: 'approvalStatus' }, op: 'EQUAL', value: { stringValue: 'approved' } } },
    limit: 100,
  });
  return new Map(rows.map((r) => [r.id, r.data]));
}

async function listAdmins(env: Env): Promise<string[]> {
  const rows = await runQuery(env, { from: [{ collectionId: 'admins' }], limit: 20 });
  return rows.map((r) => r.id);
}

async function removeToken(env: Env, uid: string, token: string) {
  userCache.delete(uid);
  await fsFetch(env, `${docsBase(env)}:commit`, {
    method: 'POST',
    body: JSON.stringify({
      writes: [
        {
          transform: {
            document: docName(env, `users/${uid}`),
            fieldTransforms: [{ fieldPath: 'fcmTokens', removeAllFromArray: { values: [{ stringValue: token }] } }],
          },
        },
      ],
    }),
  }).catch(() => {});
}

async function setDocFields(env: Env, path: string, fields: Record<string, FsValue>) {
  const mask = Object.keys(fields).map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join('&');
  const res = await fsFetch(env, `${docsBase(env)}/${path}?${mask}`, {
    method: 'PATCH',
    body: JSON.stringify({ fields }),
  });
  if (!res.ok) console.error('firestore patch', path, res.status, await res.text());
}

type FsValue = Record<string, unknown>;

function decodeValue(v: FsValue): unknown {
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return Date.parse(String(v.timestampValue));
  if ('arrayValue' in v) return ((v.arrayValue as { values?: FsValue[] }).values || []).map(decodeValue);
  if ('mapValue' in v) return decodeFields((v.mapValue as { fields?: Record<string, FsValue> }).fields || {});
  return undefined;
}

function decodeFields(f: Record<string, FsValue>): Fields {
  const out: Fields = {};
  for (const [k, v] of Object.entries(f)) out[k] = decodeValue(v);
  return out;
}

function toValue(v: unknown): FsValue {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toValue) } };
  const fields: Record<string, FsValue> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) fields[k] = toValue(x);
  return { mapValue: { fields } };
}

/* ============================== Google auth ============================== */

let accessCache: { token: string; exp: number } | null = null;

async function googleAccessToken(env: Env): Promise<string> {
  if (accessCache && accessCache.exp - 60_000 > Date.now()) return accessCache.token;
  const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT) as { client_email: string; private_key: string; token_uri?: string };
  const now = Math.floor(Date.now() / 1000);
  const tokenUri = sa.token_uri || 'https://oauth2.googleapis.com/token';
  const jwt = await signJwt(
    {
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/firebase.messaging',
      aud: tokenUri,
      iat: now,
      exp: now + 3600,
    },
    sa.private_key
  );
  const res = await fetch(tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${jwt}`,
  });
  if (!res.ok) throw new Error(`google token: ${res.status} ${await res.text()}`);
  const data = (await res.json()) as { access_token: string; expires_in: number };
  accessCache = { token: data.access_token, exp: Date.now() + data.expires_in * 1000 };
  return data.access_token;
}

async function signJwt(payload: Record<string, unknown>, pem: string): Promise<string> {
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify(payload));
  const der = pemToDer(pem);
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${header}.${body}`));
  return `${header}.${body}.${b64urlBytes(new Uint8Array(sig))}`;
}

function pemToDer(pem: string): ArrayBuffer {
  const b64 = pem.replace(/-----[^-]+-----/g, '').replace(/\\n/g, '').replace(/\s+/g, '');
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

/* ============================== Firebase ID token ============================== */

let jwksCache: { keys: Record<string, JsonWebKey>; exp: number } | null = null;

async function getJwks(): Promise<Record<string, JsonWebKey>> {
  if (jwksCache && jwksCache.exp > Date.now()) return jwksCache.keys;
  const res = await fetch('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com');
  if (!res.ok) throw new Error(`jwks ${res.status}`);
  const data = (await res.json()) as { keys: (JsonWebKey & { kid: string })[] };
  const maxAge = Number((res.headers.get('Cache-Control') || '').match(/max-age=(\d+)/)?.[1] || 3600);
  const keys: Record<string, JsonWebKey> = {};
  data.keys.forEach((k) => (keys[k.kid] = k));
  jwksCache = { keys, exp: Date.now() + maxAge * 1000 };
  return keys;
}

async function verifyIdToken(token: string, env: Env): Promise<Claims | null> {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const header = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[0]))) as { alg: string; kid: string };
    const payload = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[1]))) as Record<string, unknown>;
    if (header.alg !== 'RS256') return null;
    const now = Math.floor(Date.now() / 1000);
    const project = env.FIREBASE_PROJECT_ID;
    if (payload.aud !== project) return null;
    if (payload.iss !== `https://securetoken.google.com/${project}`) return null;
    if (typeof payload.exp !== 'number' || payload.exp < now - 30) return null;
    if (typeof payload.iat !== 'number' || payload.iat > now + 300) return null;
    if (typeof payload.sub !== 'string' || !payload.sub) return null;
    let keys = await getJwks();
    if (!keys[header.kid]) {
      jwksCache = null;
      keys = await getJwks();
    }
    const jwk = keys[header.kid];
    if (!jwk) return null;
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      key,
      b64urlDecode(parts[2]),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
    );
    if (!ok) return null;
    return { ...(payload as object), uid: payload.sub } as Claims;
  } catch {
    return null;
  }
}

/* ============================== utils ============================== */

function clip(v: unknown, max: number): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

function uidList(v: unknown, max: number): string[] | null {
  if (!Array.isArray(v)) return null;
  return v.filter((x): x is string => typeof x === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(x)).slice(0, max);
}

function b64url(s: string) {
  return b64urlBytes(new TextEncoder().encode(s));
}
function b64urlBytes(bytes: Uint8Array) {
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlDecode(s: string): Uint8Array<ArrayBuffer> {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}
