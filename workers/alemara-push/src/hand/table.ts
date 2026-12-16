/**
 * طاولة الهاند أونلاين: الـ Hub يوزّع ويحكّم (نفس engine.ts)، وكل جوال يشوف ورقه بس.
 * طاولة وحدة شغالة بالمرة (العائلة صغيرة). كل شي بتخزين الـ Hub، صفر Firebase.
 *
 * هالملف منطق بس (بدون سوكتات): ياخذ الطاولة والوقت ويرجّع الطاولة الجديدة.
 * الـ Hub يحفظها ويرسل لكل واحد نسخته (`viewOf`) ويضبط المنبّه (`nextAt`).
 */
import { apply, newGame, viewFor, winners, TURN_MS, type Action, type BotLevel, type GameState, type PlayerView } from './engine';
import { botTurn } from './bot';

export type SeatStatus = 'host' | 'invited' | 'in' | 'declined' | 'bot' | 'left';

export interface TableSeat {
  uid: string | null;
  name: string;
  avatarKey: string;
  status: SeatStatus;
}

export interface HandTable {
  id: string;
  host: string;
  players: 2 | 4;
  /** مستوى الكمبيوتر اللي يسد الكراسي (بدونه = وسط) */
  level?: BotLevel;
  seats: TableSeat[];
  phase: 'lobby' | 'play' | 'done';
  game: GameState | null;
  /** متى بدأ الدور الحالي (ms) */
  turnAt: number;
  /** متى لازم الـ Hub يتحرك (كمبيوتر، وقت خلص، الدور الجاي) — 0 = ما فيه شي */
  nextAt: number;
  /** خطة الكمبيوتر للدور الحالي (حركة وحدة كل مرة عشان تبان طبيعية) */
  plan: { key: string; acts: Action[]; i: number } | null;
  /** لاعبين خلص وقتهم: الكمبيوتر يلعب عنهم لين يرجعون يلعبون */
  auto: string[];
  /** نهاية الدور: مين ضغط «جاهز» */
  ready: string[];
  /** متى خلص الدور (عشان الدور الجاي يبدأ لحاله) */
  endAt: number;
  createdAt: number;
  at: number;
}

export const INVITE_MS = 60_000;
/** اللي مو متصل وقت دوره: ننتظره شوي وبعدين الكمبيوتر يلعب عنه */
export const AWAY_GRACE_MS = 10_000;
/** نهاية الدور: الدور الجاي يبدأ لحاله بعد هالوقت لو ما ضغطوا كلهم «جاهز» */
export const NEXT_ROUND_MS = 25_000;
/** سرعة الكمبيوتر: أول حركة بالدور (يفكّر) وبعدها. الأسهل أبطأ. */
const BOT_MS: Record<BotLevel, [number, number]> = { easy: [2000, 1100], mid: [1500, 950], hard: [1100, 750] };
const levelOf = (t: HandTable): BotLevel => t.level ?? 'mid';
/** طاولة ميتة (محد سوى شي) تنشال */
export const TABLE_IDLE_MS = 2 * 3600_000;

export const isLive = (t: HandTable | null | undefined, now = Date.now()): boolean =>
  !!t && t.phase !== 'done' && now - t.at < TABLE_IDLE_MS;

export const seatOf = (t: HandTable, uid: string) => t.seats.findIndex((s) => s.uid === uid && (s.status === 'host' || s.status === 'in'));
export const humans = (t: HandTable) => t.seats.filter((s) => s.uid && (s.status === 'host' || s.status === 'in')).map((s) => s.uid as string);
/** كل اللي يهمهم خبر الطاولة (المعزومين كمان) */
export const audience = (t: HandTable) => t.seats.filter((s) => s.uid && s.status !== 'declined').map((s) => s.uid as string);

export function openTable(opts: {
  id: string;
  host: { uid: string; name: string; avatarKey: string };
  players: 2 | 4;
  level?: BotLevel;
  /** الكراسي ١.. (null = كمبيوتر) */
  others: Array<{ uid: string; name: string; avatarKey: string } | null>;
  now: number;
}): HandTable {
  const seats: TableSeat[] = [{ ...opts.host, status: 'host' }];
  let bots = 0;
  for (let i = 1; i < opts.players; i += 1) {
    const o = opts.others[i - 1];
    if (o && o.uid !== opts.host.uid && !seats.some((s) => s.uid === o.uid)) seats.push({ ...o, status: 'invited' });
    else {
      bots += 1;
      seats.push({ uid: null, name: opts.players === 4 && i === 2 ? 'كمبيوتر (معك)' : `كمبيوتر ${bots}`, avatarKey: '', status: 'bot' });
    }
  }
  return {
    id: opts.id,
    host: opts.host.uid,
    players: opts.players,
    level: opts.level ?? 'mid',
    seats,
    phase: 'lobby',
    game: null,
    turnAt: 0,
    nextAt: 0,
    plan: null,
    auto: [],
    ready: [],
    endAt: 0,
    createdAt: opts.now,
    at: opts.now,
  };
}

/** المعزوم رد */
export function answer(t: HandTable, uid: string, yes: boolean, now: number): HandTable | string {
  const i = t.seats.findIndex((s) => s.uid === uid);
  if (i < 0) return 'مو معزوم على هالطاولة';
  if (t.phase !== 'lobby') return t.seats[i].status === 'in' ? t : 'الطاولة بدأت';
  if (t.seats[i].status !== 'invited' && t.seats[i].status !== 'in' && t.seats[i].status !== 'declined') return t;
  const n: HandTable = { ...t, seats: t.seats.map((s, k) => (k === i ? { ...s, status: yes ? 'in' : 'declined' } : s)), at: now };
  return n;
}

/** المضيف بدأ: اللي ما رد أو رفض يقعد مكانه كمبيوتر */
export function start(t: HandTable, by: string, now: number, seed: number): HandTable | string {
  if (t.phase !== 'lobby') return 'الطاولة بدأت';
  if (by !== t.host) return 'المضيف بس يبدأ';
  let bots = 0;
  const seats = t.seats.map((s) => {
    if (s.status === 'host' || s.status === 'in' || s.status === 'bot') return s;
    bots += 1;
    return { ...s, status: 'bot' as const, name: `${s.name} (كمبيوتر)` };
  });
  void bots;
  const game = newGame({
    players: t.players,
    seed,
    starter: 0,
    level: levelOf(t),
    seats: seats.map((s) => ({ name: s.name, uid: s.status === 'bot' ? null : s.uid, bot: s.status === 'bot' })),
  });
  return schedule({ ...t, seats, phase: 'play', game, turnAt: now, plan: null, auto: [], ready: [], endAt: 0, at: now }, now, () => true);
}

/** الكرسي هذا يلعبه الكمبيوتر الحين؟ */
function botSeat(t: HandTable, seat: number) {
  const s = t.seats[seat];
  return !s.uid || s.status === 'bot' || s.status === 'left' || t.auto.includes(s.uid);
}

/** يحسب متى الـ Hub يتحرك بعدين. `connected(uid)` = جواله فاتح الخط الحين. */
export function schedule(t: HandTable, now: number, connected: (uid: string) => boolean): HandTable {
  const g = t.game;
  if (!g || t.phase !== 'play') return { ...t, nextAt: 0 };
  if (g.phase === 'roundEnd') return { ...t, nextAt: t.endAt + NEXT_ROUND_MS };
  if (g.phase === 'over') return { ...t, nextAt: 0 };
  const seat = g.turn;
  if (botSeat(t, seat)) {
    const first = !t.plan || t.plan.i === 0;
    const [a, b] = BOT_MS[levelOf(t)] ?? BOT_MS.mid;
    return { ...t, nextAt: now + Math.round(first ? a + Math.random() * 500 : b + Math.random() * 250) };
  }
  const uid = t.seats[seat].uid as string;
  const due = connected(uid) ? t.turnAt + TURN_MS : Math.min(t.turnAt + TURN_MS, Math.max(now, t.turnAt) + AWAY_GRACE_MS);
  return { ...t, nextAt: due };
}

function after(t: HandTable, g: GameState, now: number): HandTable {
  const turnChanged = !t.game || g.turn !== t.game.turn || g.round !== t.game.round || g.phase !== t.game.phase;
  let n: HandTable = { ...t, game: g, at: now };
  // الكمبيوتر يلعب عن اللي خلص وقته بهالدور بس؛ دوره الجاي يرجع له (لو متصل)
  if (turnChanged) n = { ...n, turnAt: now, plan: null, auto: [] };
  if (g.phase === 'roundEnd' && t.game?.phase !== 'roundEnd') n = { ...n, endAt: now, ready: [] };
  if (g.phase === 'over') n = { ...n, phase: 'done', nextAt: 0 };
  return n;
}

/** لاعب سوى حركة */
export function act(t: HandTable, uid: string, a: Action, now: number): HandTable | string {
  const g = t.game;
  if (!g || t.phase !== 'play') return 'الطاولة واقفة';
  const seat = seatOf(t, uid);
  if (seat < 0) return 'مو جالس على الطاولة';
  if (a.t === 'next') return ready(t, uid, now);
  const r = apply(g, seat, a);
  if (typeof r === 'string') return r;
  // رجع يلعب بنفسه: الكمبيوتر يوقف عنه
  const auto = t.auto.filter((x) => x !== uid);
  return after({ ...t, auto }, r, now);
}

/** نهاية الدور: «جاهز». لما يجهزون كلهم يبدأ الدور الجاي */
export function ready(t: HandTable, uid: string, now: number): HandTable | string {
  const g = t.game;
  if (!g || g.phase !== 'roundEnd') return t;
  const list = t.ready.includes(uid) ? t.ready : [...t.ready, uid];
  const n = { ...t, ready: list, at: now };
  const waiting = humans(t).filter((h) => !list.includes(h) && !t.auto.includes(h));
  return waiting.length ? n : nextRound(n, now);
}

function nextRound(t: HandTable, now: number): HandTable {
  const r = apply(t.game as GameState, 0, { t: 'next' });
  if (typeof r === 'string') return t;
  return after({ ...t, ready: [] }, r, now);
}

/** انسحب: الكمبيوتر ياخذ مكانه لين آخر اللعبة. بالانتظار: يطلع من الطاولة */
export function leave(t: HandTable, uid: string, now: number): HandTable | null {
  if (t.phase === 'lobby') {
    if (uid === t.host) return null; // المضيف سكّرها
    return { ...t, seats: t.seats.map((s) => (s.uid === uid ? { ...s, status: 'declined' } : s)), at: now };
  }
  const i = t.seats.findIndex((s) => s.uid === uid);
  if (i < 0) return t;
  const seats = t.seats.map((s, k) => (k === i ? { ...s, status: 'left' as const } : s));
  let n: HandTable = { ...t, seats, at: now };
  if (!humans(n).length) n = { ...n, phase: 'done', nextAt: 0 };
  return n;
}

/** منبّه الـ Hub: كمبيوتر يلعب، أو وقت أحد خلص، أو الدور الجاي */
export function tick(t: HandTable, now: number): HandTable {
  const g = t.game;
  if (!g || t.phase !== 'play' || !t.nextAt || now + 30 < t.nextAt) return t;
  if (g.phase === 'roundEnd') return nextRound(t, now);
  if (g.phase !== 'play') return t;
  const seat = g.turn;
  let n = t;
  if (!botSeat(t, seat)) {
    // خلص وقته (أو مو موجود): الكمبيوتر يكمّل عنه لين يرجع
    const uid = t.seats[seat].uid as string;
    n = { ...t, auto: [...t.auto, uid], plan: null };
  }
  const key = `${g.round}:${seat}:${n.turnAt}`;
  // اللي خلص وقته: الكمبيوتر يلعب عنه بمستوى وسط (ما يظلمه ولا يخرّب على الباقين)
  const lv: BotLevel = t.seats[seat].uid && t.seats[seat].status !== 'left' && t.seats[seat].status !== 'bot' ? 'mid' : levelOf(t);
  let plan = n.plan && n.plan.key === key ? n.plan : { key, acts: botTurn(g, seat, lv), i: 0 };
  let r: GameState | string = 'x';
  while (plan.i < plan.acts.length) {
    r = apply(g, seat, plan.acts[plan.i]);
    plan = { ...plan, i: plan.i + 1 };
    if (typeof r !== 'string') break;
  }
  if (typeof r === 'string') {
    // الخطة ما مشت: يسحب، يرجّع ورقة النار، ولا يرمي أول ورقة
    const fb: Action = !g.ts.drew
      ? { t: 'draw' }
      : g.ts.took !== null && !g.ts.laid && !g.ts.added
        ? { t: 'untake' }
        : { t: 'discard', card: g.seats[seat].hand.find((c) => c < 104) ?? g.seats[seat].hand[0] };
    r = apply(g, seat, fb);
    if (typeof r === 'string') return { ...n, nextAt: now + 5000 };
  }
  return after({ ...n, plan }, r, now);
}

/** اللي يوصل لكل جوال: الطاولة + اللعبة من جهته (ورق الباقين مخفي) */
export interface TableView {
  id: string;
  host: string;
  players: 2 | 4;
  level: BotLevel;
  seats: TableSeat[];
  phase: HandTable['phase'];
  me: number;
  game: PlayerView | null;
  /** كم باقي على الدور (ms)، والجوال يحسبه من وقت وصول الرسالة */
  left: number;
  auto: string[];
  ready: string[];
  /** الدور الجاي يبدأ بعد (ms) */
  nextIn: number;
  createdAt: number;
  winners: number[];
}

export function viewOf(t: HandTable, uid: string, now: number): TableView {
  const me = t.seats.findIndex((s) => s.uid === uid);
  const g = t.game;
  return {
    id: t.id,
    host: t.host,
    players: t.players,
    level: levelOf(t),
    seats: t.seats,
    phase: t.phase,
    me,
    game: g ? viewFor(g, Math.max(0, me)) : null,
    left: g && g.phase === 'play' ? Math.max(0, t.turnAt + TURN_MS - now) : 0,
    auto: t.auto,
    ready: t.ready,
    nextIn: g && g.phase === 'roundEnd' ? Math.max(0, t.endAt + NEXT_ROUND_MS - now) : 0,
    createdAt: t.createdAt,
    winners: g && g.phase === 'over' ? winners(g) : [],
  };
}
