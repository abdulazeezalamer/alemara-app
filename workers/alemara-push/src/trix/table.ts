/**
 * طاولة التركس أونلاين: الـ Hub يوزّع ويحكّم (نفس engine.ts)، وكل جوال يشوف ورقه بس.
 * طاولة وحدة شغالة بالمرة. كل شي بتخزين الـ Hub (tx:table)، صفر Firebase.
 * منطق بس (بدون سوكتات): ياخذ الطاولة والوقت ويرجّع الطاولة الجديدة.
 */
import { apply, legalPlays, newGame, ownerOf, viewFor, winners, type Action, type BotLevel, type GameState, type PlayerView } from './engine';
import { botAct } from './bot';

export type SeatStatus = 'host' | 'invited' | 'in' | 'declined' | 'bot' | 'left';

export interface TableSeat {
  uid: string | null;
  name: string;
  avatarKey: string;
  status: SeatStatus;
}

export interface TrixTable {
  id: string;
  host: string;
  teams: boolean;
  level?: BotLevel;
  seats: TableSeat[];
  phase: 'lobby' | 'play' | 'done';
  game: GameState | null;
  turnAt: number;
  nextAt: number;
  auto: string[];
  ready: string[];
  endAt: number;
  createdAt: number;
  at: number;
  swaps?: { from: string; to: string; at: number }[];
  shuffledAt?: number;
}

export const INVITE_MS = 60_000;
/** وقت الدور (يختار الأكلة، يدبّل، يلعب ورقة) */
export const TURN_MS = 30_000;
export const AWAY_GRACE_MS = 8_000;
/** نهاية الأكلة: الجاية تبدأ لحالها بعد هالوقت */
export const NEXT_DEAL_MS = 20_000;
export const TABLE_IDLE_MS = 2 * 3600_000;
export const SWAP_MS = 15_000;
/** سرعة الكمبيوتر، والأكلة اللي كملت تبان شوي قبل اللعب الجاي */
const BOT_MS: Record<BotLevel, number> = { easy: 1300, mid: 1000, hard: 800 };
const TRICK_SHOW_MS = 1100;
const levelOf = (t: TrixTable): BotLevel => t.level ?? 'mid';

export const isLive = (t: TrixTable | null | undefined, now = Date.now()): boolean =>
  !!t && t.phase !== 'done' && now - t.at < TABLE_IDLE_MS;

const seated = (s: TableSeat) => !!s.uid && (s.status === 'host' || s.status === 'in');
export const seatOf = (t: TrixTable, uid: string) => t.seats.findIndex((s) => s.uid === uid && seated(s));
export const humans = (t: TrixTable) => t.seats.filter(seated).map((s) => s.uid as string);
export const audience = (t: TrixTable) => t.seats.filter((s) => s.uid && s.status !== 'declined').map((s) => s.uid as string);

export function openTable(opts: {
  id: string;
  host: { uid: string; name: string; avatarKey: string };
  teams: boolean;
  level?: BotLevel;
  others: Array<{ uid: string; name: string; avatarKey: string } | null>;
  now: number;
}): TrixTable {
  const seats: TableSeat[] = [{ ...opts.host, status: 'host' }];
  let bots = 0;
  for (let i = 1; i < 4; i += 1) {
    const o = opts.others[i - 1];
    if (o && o.uid !== opts.host.uid && !seats.some((s) => s.uid === o.uid)) seats.push({ ...o, status: 'invited' });
    else {
      bots += 1;
      seats.push({ uid: null, name: `كمبيوتر ${['١', '٢', '٣'][bots - 1]}`, avatarKey: '', status: 'bot' });
    }
  }
  return {
    id: opts.id,
    host: opts.host.uid,
    teams: opts.teams,
    level: opts.level ?? 'mid',
    seats,
    phase: 'lobby',
    game: null,
    turnAt: 0,
    nextAt: 0,
    auto: [],
    ready: [],
    endAt: 0,
    createdAt: opts.now,
    at: opts.now,
  };
}

/* ------------------------------------------------------------------ الكراسي بالانتظار */

const freshSwaps = (t: TrixTable, now: number) => (t.swaps || []).filter((x) => now - x.at < SWAP_MS);
const swapSeats = (seats: TableSeat[], a: number, b: number) => seats.map((s, k) => (k === a ? seats[b] : k === b ? seats[a] : s));

export function moveSeat(t: TrixTable, by: string, to: number, now: number, who: string = by): TrixTable | string {
  if (t.phase !== 'lobby') return 'الطاولة بدأت';
  if (!Number.isInteger(to) || to < 0 || to >= t.seats.length) return 'كرسي غلط';
  if (who !== by && by !== t.host) return 'المضيف بس ينقل غيره';
  const from = t.seats.findIndex((s) => s.uid === who && (s.status === 'host' || s.status === 'in' || s.status === 'invited'));
  if (from < 0) return 'مو قاعد على هالطاولة';
  if (from === to) return t;
  if (seated(t.seats[to]) && by !== t.host) return 'الكرسي فيه أحد، اطلب منه تتبادلون';
  const moved = [who, t.seats[to].uid].filter(Boolean) as string[];
  return { ...t, seats: swapSeats(t.seats, from, to), swaps: freshSwaps(t, now).filter((x) => !moved.includes(x.from) && !moved.includes(x.to)), at: now };
}

export function requestSwap(t: TrixTable, by: string, to: number, now: number): TrixTable | string {
  if (t.phase !== 'lobby') return 'الطاولة بدأت';
  const me = t.seats.findIndex((s) => s.uid === by && seated(s));
  if (me < 0) return 'اقبل الدعوة أول';
  const target = t.seats[to];
  if (!target || !seated(target)) return moveSeat(t, by, to, now);
  if (target.uid === by) return t;
  const swaps = freshSwaps(t, now).filter((x) => x.from !== by);
  return { ...t, swaps: [...swaps, { from: by, to: target.uid as string, at: now }], at: now };
}

export function answerSwap(t: TrixTable, by: string, from: string, yes: boolean, now: number): TrixTable | string {
  if (t.phase !== 'lobby') return 'الطاولة بدأت';
  const req = freshSwaps(t, now).find((x) => x.from === from && x.to === by);
  if (!req) return 'الطلب انتهى';
  const rest = freshSwaps(t, now).filter((x) => x !== req);
  if (!yes) return { ...t, swaps: rest, at: now };
  const a = t.seats.findIndex((s) => s.uid === from && seated(s));
  const b = t.seats.findIndex((s) => s.uid === by && seated(s));
  if (a < 0 || b < 0) return { ...t, swaps: rest, at: now };
  return { ...t, seats: swapSeats(t.seats, a, b), swaps: rest.filter((x) => x.from !== from && x.to !== from && x.from !== by && x.to !== by), at: now };
}

export function shuffleSeats(t: TrixTable, by: string, now: number, rand: () => number = Math.random): TrixTable | string {
  if (t.phase !== 'lobby') return 'الطاولة بدأت';
  if (by !== t.host) return 'المضيف بس يسوي قرعة';
  const seats = t.seats.slice();
  for (let i = seats.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [seats[i], seats[j]] = [seats[j], seats[i]];
  }
  return { ...t, seats, swaps: [], shuffledAt: now, at: now };
}

export function answer(t: TrixTable, uid: string, yes: boolean, now: number): TrixTable | string {
  const i = t.seats.findIndex((s) => s.uid === uid);
  if (i < 0) return 'مو معزوم على هالطاولة';
  if (t.phase !== 'lobby') return t.seats[i].status === 'in' ? t : 'الطاولة بدأت';
  if (t.seats[i].status !== 'invited' && t.seats[i].status !== 'in' && t.seats[i].status !== 'declined') return t;
  return { ...t, seats: t.seats.map((s, k) => (k === i ? { ...s, status: yes ? 'in' : 'declined' } : s)), at: now };
}

export function start(t: TrixTable, by: string, now: number, seed: number): TrixTable | string {
  if (t.phase !== 'lobby') return 'الطاولة بدأت';
  if (by !== t.host) return 'المضيف بس يبدأ';
  let bots = 0;
  const seats = t.seats.map((s) => {
    if (seated(s)) return s;
    bots += 1;
    if (s.status === 'bot') return { ...s, name: `كمبيوتر ${['١', '٢', '٣'][bots - 1] ?? bots}` };
    return { ...s, status: 'bot' as const, name: `${s.name} (كمبيوتر)` };
  });
  const game = newGame({
    seed,
    teams: t.teams,
    level: levelOf(t),
    seats: seats.map((s) => ({ name: s.name, uid: s.status === 'bot' ? null : s.uid, bot: s.status === 'bot' })),
  });
  return { ...t, seats, phase: 'play', game, turnAt: now, auto: [], ready: [], endAt: 0, at: now, swaps: [] };
}

/* ------------------------------------------------------------------ اللعب */

/** مين لازم يتحرك الحين */
export function actorOf(g: GameState): number {
  if (g.phase === 'choose') return ownerOf(g);
  if (g.phase === 'double') return g.doubleQueue[0];
  return g.turn;
}

function botSeat(t: TrixTable, seat: number) {
  const s = t.seats[seat];
  return !s.uid || s.status === 'bot' || s.status === 'left' || t.auto.includes(s.uid);
}

/** لاعب ما عنده شي يلعبه بالتركس: يقول باص لحاله بعد شوي */
function mustPass(g: GameState, seat: number) {
  return g.phase === 'play' && g.contract === 'trix' && !legalPlays(g, seat).length;
}

export function schedule(t: TrixTable, now: number, connected: (uid: string) => boolean): TrixTable {
  const g = t.game;
  if (!g || t.phase !== 'play') return { ...t, nextAt: 0 };
  if (g.phase === 'dealEnd') return { ...t, nextAt: t.endAt + NEXT_DEAL_MS };
  if (g.phase === 'over') return { ...t, nextAt: 0 };
  const seat = actorOf(g);
  const pause = g.last?.t === 'trick' ? TRICK_SHOW_MS : 0;
  if (botSeat(t, seat)) return { ...t, nextAt: Math.max(now, t.turnAt) + pause + Math.round(BOT_MS[levelOf(t)] + Math.random() * 300) };
  if (mustPass(g, seat)) return { ...t, nextAt: Math.max(now, t.turnAt) + 1200 };
  const uid = t.seats[seat].uid as string;
  const due = connected(uid) ? t.turnAt + TURN_MS + pause : Math.min(t.turnAt + TURN_MS, Math.max(now, t.turnAt) + AWAY_GRACE_MS);
  return { ...t, nextAt: due };
}

function after(t: TrixTable, g: GameState, now: number): TrixTable {
  const prev = t.game;
  const changed = !prev || actorOf(g) !== actorOf(prev) || g.phase !== prev.phase || g.deal !== prev.deal || g.seq !== prev.seq;
  let n: TrixTable = { ...t, game: g, at: now };
  if (changed) n = { ...n, turnAt: now, auto: [] };
  if (g.phase === 'dealEnd' && prev?.phase !== 'dealEnd') n = { ...n, endAt: now, ready: [] };
  if (g.phase === 'over') n = { ...n, phase: 'done', nextAt: 0 };
  return n;
}

export function act(t: TrixTable, uid: string, a: Action, now: number): TrixTable | string {
  const g = t.game;
  if (!g || t.phase !== 'play') return 'الطاولة واقفة';
  const seat = seatOf(t, uid);
  if (seat < 0) return 'مو جالس على الطاولة';
  if (a.t === 'next') return ready(t, uid, now);
  const r = apply(g, seat, a);
  if (typeof r === 'string') return r;
  const auto = t.auto.filter((x) => x !== uid);
  return after({ ...t, auto }, r, now);
}

export function ready(t: TrixTable, uid: string, now: number): TrixTable | string {
  const g = t.game;
  if (!g || g.phase !== 'dealEnd') return t;
  const list = t.ready.includes(uid) ? t.ready : [...t.ready, uid];
  const n = { ...t, ready: list, at: now };
  const waiting = humans(t).filter((h) => !list.includes(h) && !t.auto.includes(h));
  return waiting.length ? n : nextDeal(n, now);
}

function nextDeal(t: TrixTable, now: number): TrixTable {
  const r = apply(t.game as GameState, 0, { t: 'next' });
  if (typeof r === 'string') return t;
  return after({ ...t, ready: [] }, r, now);
}

export function leave(t: TrixTable, uid: string, now: number): TrixTable | null {
  if (t.phase === 'lobby') {
    if (uid === t.host) return null;
    return { ...t, seats: t.seats.map((s) => (s.uid === uid ? { ...s, status: 'declined' } : s)), at: now };
  }
  const i = t.seats.findIndex((s) => s.uid === uid);
  if (i < 0) return t;
  let n: TrixTable = { ...t, seats: t.seats.map((s, k) => (k === i ? { ...s, status: 'left' as const } : s)), at: now };
  if (!humans(n).length) n = { ...n, phase: 'done', nextAt: 0 };
  return n;
}

/** منبّه الـ Hub: كمبيوتر يلعب، أو باص، أو وقت أحد خلص، أو الأكلة الجاية */
export function tick(t: TrixTable, now: number): TrixTable {
  const g = t.game;
  if (!g || t.phase !== 'play' || !t.nextAt || now + 30 < t.nextAt) return t;
  if (g.phase === 'dealEnd') return nextDeal(t, now);
  if (g.phase === 'over') return t;
  const seat = actorOf(g);
  let n = t;
  if (mustPass(g, seat) && !botSeat(t, seat)) {
    const r = apply(g, seat, { t: 'pass' });
    return typeof r === 'string' ? { ...n, nextAt: now + 5000 } : after(n, r, now);
  }
  if (!botSeat(t, seat)) n = { ...t, auto: [...t.auto, t.seats[seat].uid as string] };
  // اللي خلص وقته: الكمبيوتر يلعب عنه بمستوى وسط
  const human = !!t.seats[seat].uid && t.seats[seat].status !== 'left' && t.seats[seat].status !== 'bot';
  const a = botAct(g, seat, human ? 'mid' : levelOf(t));
  if (!a) return { ...n, nextAt: now + 5000 };
  const r = apply(g, seat, a);
  if (typeof r === 'string') return { ...n, nextAt: now + 5000 };
  return after(n, r, now);
}

/* ------------------------------------------------------------------ نسخة كل جوال */

export interface TableView {
  id: string;
  host: string;
  teams: boolean;
  level: BotLevel;
  seats: TableSeat[];
  swaps: { from: string; to: string; at: number }[];
  shuffledAt: number;
  phase: TrixTable['phase'];
  me: number;
  game: PlayerView | null;
  left: number;
  auto: string[];
  ready: string[];
  nextIn: number;
  createdAt: number;
  winners: number[];
}

export function viewOf(t: TrixTable, uid: string, now: number): TableView {
  const me = t.seats.findIndex((s) => s.uid === uid);
  const g = t.game;
  return {
    id: t.id,
    host: t.host,
    teams: t.teams,
    level: levelOf(t),
    seats: t.seats,
    swaps: t.phase === 'lobby' ? freshSwaps(t, now) : [],
    shuffledAt: t.shuffledAt ?? 0,
    phase: t.phase,
    me,
    game: g ? viewFor(g, Math.max(0, me)) : null,
    left: g && g.phase !== 'dealEnd' && g.phase !== 'over' ? Math.max(0, t.turnAt + TURN_MS - now) : 0,
    auto: t.auto,
    ready: t.ready,
    nextIn: g && g.phase === 'dealEnd' ? Math.max(0, t.endAt + NEXT_DEAL_MS - now) : 0,
    createdAt: t.createdAt,
    winners: g && g.phase === 'over' ? winners(g) : [],
  };
}
