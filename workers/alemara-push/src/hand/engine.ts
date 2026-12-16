/**
 * الهاند — قوانين الإمارة (docs/games/hand.md). محرّك صافي: بدون DOM ولا Cloudflare، فنفس الملف
 * يشتغل بالـ Hub (يوزّع ويحكم أونلاين) وبالتطبيق (ضد الكمبيوتر). أي قانون يتغير هنا يتغير بالمكانين.
 *
 * الورق أرقام: 0..103 = دستتين (دستة×52 + شكل×13 + الرقم-1)، 104 = الجوكر الأسود والأبيض، 105 = الملوّن.
 * الأشكال: 0 سبيت ♠، 1 كوبة ♥، 2 دينار ♦، 3 سينك ♣. الأرقام 1..13 (A=1، J=11، Q=12، K=13).
 */

/* ------------------------------------------------------------------ الورق */

export type Card = number;
export const JOKER_BW = 104;
export const JOKER_COLOR = 105;
export const DECK_SIZE = 106;
export const SUIT_NAMES = ['سبيت', 'كوبة', 'دينار', 'سينك'] as const;
export const SUIT_SYMBOLS = ['♠', '♥', '♦', '♣'] as const;

export const isJoker = (c: Card) => c >= 104;
export const rankOf = (c: Card) => (isJoker(c) ? 0 : (c % 13) + 1);
export const suitOf = (c: Card) => (isJoker(c) ? -1 : Math.floor((c % 52) / 13));
export const isRed = (c: Card) => {
  const s = suitOf(c);
  return s === 1 || s === 2;
};
/** قيمة الورقة: الآص ١١، والصور ١٠، والأرقام بقيمتها، والجوكر ١٥ (لو ظل باليد). */
export const cardPoints = (c: Card) => {
  if (isJoker(c)) return 15;
  const r = rankOf(c);
  if (r === 1) return 11;
  return r >= 10 ? 10 : r;
};
/** قيمة مكان بالسلسلة (١..١٤، والـ ١٤ = الآص بعد K). */
const valuePoints = (v: number) => (v === 1 || v === 14 ? 11 : v >= 10 ? 10 : v);

/* ------------------------------------------------------------------ عشوائي ثابت */

/** mulberry32: نفس البذرة = نفس الخلط (الـ Hub يعطيها). */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(arr: T[], rand: () => number): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/* ------------------------------------------------------------------ البيرات */

export interface Meld {
  id: number;
  owner: number;
  kind: 'set' | 'run';
  /** السلسلة مرتبة من الصغير للكبير والجوكر بمكانه. الثلاثي بأي ترتيب. */
  cards: Card[];
  /** السلسلة: قيمة أول مكان (١..١٣). */
  lo?: number;
  suit?: number;
  rank?: number;
}

/** ثلاثي أو رباعي: نفس الرقم، أشكال مختلفة، والجوكر يسد. */
export function asSet(cards: Card[]): Omit<Meld, 'id' | 'owner'> | null {
  if (cards.length < 3 || cards.length > 4) return null;
  const nat = cards.filter((c) => !isJoker(c));
  if (nat.length < 2) return null; // ورقتين طبيعية على الأقل (غير كذا ما يُعرف وش هو)
  const r = rankOf(nat[0]);
  if (!nat.every((c) => rankOf(c) === r)) return null;
  const suits = new Set(nat.map(suitOf));
  if (suits.size !== nat.length) return null;
  return { kind: 'set', cards: [...nat, ...cards.filter(isJoker)], rank: r };
}

/**
 * سلسلة: نفس الشكل، متتالية، ٣ ورقات أو أكثر. الآص تحت (A-2-3) أو فوق (Q-K-A)، وK-A-2 ما يركب.
 * الجوكر يسد الفراغات، والزايد يروح فوق (ولو ما فيه مكان فوق يروح تحت).
 */
export function asRun(cards: Card[], preferLo?: number): Omit<Meld, 'id' | 'owner'> | null {
  if (cards.length < 3 || cards.length > 14) return null;
  const nat = cards.filter((c) => !isJoker(c));
  const jokers = cards.filter(isJoker);
  if (nat.length < 2) return null;
  const s = suitOf(nat[0]);
  if (!nat.every((c) => suitOf(c) === s)) return null;
  const ranks = nat.map(rankOf);
  if (new Set(ranks).size !== ranks.length) return null;
  const tryWith = (aceHigh: boolean) => {
    const vals = nat.map((c) => (rankOf(c) === 1 && aceHigh ? 14 : rankOf(c)));
    const order = nat.map((c, i) => ({ c, v: vals[i] })).sort((a, b) => a.v - b.v);
    const min = order[0].v;
    const max = order[order.length - 1].v;
    const span = max - min + 1;
    const gaps = span - order.length;
    if (gaps > jokers.length) return null;
    const extra = jokers.length - gaps;
    const len = span + extra;
    const top = aceHigh ? 14 : 13;
    // أين نبدأ: لو اللاعب حدد بداية نحاول نحترمها، وإلا الزايد فوق قدر المستطاع.
    let lo = Math.max(1, Math.min(min, top - len + 1));
    if (!aceHigh && lo < 1) return null;
    if (preferLo !== undefined && preferLo <= min && preferLo >= 1 && preferLo + len - 1 <= top && preferLo + len - 1 >= max) lo = preferLo;
    if (lo > min || lo + len - 1 < max || lo + len - 1 > top || lo < 1) return null;
    if (aceHigh && lo === 1) return null; // ما يصير الآص فوق وتحت بنفس السلسلة
    const out: Card[] = [];
    const jk = jokers.slice();
    for (let v = lo; v < lo + len; v += 1) {
      const hit = order.find((o) => o.v === v);
      if (hit) out.push(hit.c);
      else {
        const j = jk.shift();
        if (j === undefined) return null;
        out.push(j);
      }
    }
    return { kind: 'run' as const, cards: out, lo, suit: s };
  };
  const hasAce = ranks.includes(1);
  // الآص: جرّب تحت أول (A-2-3)، ولو ما ركب جرّب فوق (Q-K-A).
  return tryWith(false) || (hasAce ? tryWith(true) : null);
}

export function asMeld(cards: Card[]): Omit<Meld, 'id' | 'owner'> | null {
  return asSet(cards) || asRun(cards);
}

/** قيمة البير للنزول الأول (الجوكر بقيمة مكانه). */
export function meldPoints(m: Omit<Meld, 'id' | 'owner'>): number {
  if (m.kind === 'set') return m.cards.length * valuePoints(m.rank || 0);
  let sum = 0;
  for (let i = 0; i < m.cards.length; i += 1) sum += valuePoints((m.lo || 1) + i);
  return sum;
}

/** قيمة مكان الجوكر بالبير (للعرض: «الجوكر = ٧ كوبة»). */
export function jokerStandsFor(m: Meld, index: number): { rank: number; suit: number | null } | null {
  if (!isJoker(m.cards[index])) return null;
  if (m.kind === 'run') {
    const v = (m.lo || 1) + index;
    return { rank: v === 14 ? 1 : v, suit: m.suit ?? null };
  }
  return { rank: m.rank || 0, suit: null };
}

/** تضيف ورق على بير (تحشية): لازم يظل بير صحيح. */
export function extendMeld(m: Meld, add: Card[]): Meld | null {
  const all = [...m.cards, ...add];
  if (m.kind === 'set') {
    const s = asSet(all);
    return s ? { ...m, ...s } : null;
  }
  // السلسلة: الجوكر اللي فيها يحافظ على مكانه، فنجرب البداية القديمة والبدايات الأقرب.
  const nat = add.filter((c) => !isJoker(c));
  if (nat.some((c) => suitOf(c) !== m.suit)) return null;
  const candidates = [m.lo || 1, (m.lo || 1) - add.length, ...Array.from({ length: add.length }, (_, i) => (m.lo || 1) - i)];
  for (const lo of candidates) {
    const r = asRun(all, lo);
    if (r && jokersKeepPlace(m, r)) return { ...m, ...r };
  }
  return null;
}

/** الجوكر اللي على الأرض ما يتنقل من مكانه لما أحد يحشّي (إلا لما ينسحب بالتبديل). */
function jokersKeepPlace(before: Meld, after: Omit<Meld, 'id' | 'owner'>): boolean {
  if (before.kind !== 'run' || after.kind !== 'run') return true;
  for (let i = 0; i < before.cards.length; i += 1) {
    const c = before.cards[i];
    if (!isJoker(c)) continue;
    const v = (before.lo || 1) + i;
    const j = after.cards.indexOf(c);
    if (j < 0 || (after.lo || 1) + j !== v) return false;
  }
  return true;
}

/**
 * سحب الجوكر: تعطي الورقة الطبيعية اللي مكانه وتاخذه.
 * السلسلة: ورقة وحدة (نفس الشكل والرقم اللي يمثله).
 * الثلاثي: الجوكر مو معروف أي شكل، فلازم تعطي **كل الأشكال الناقصة** (مثال عزيز: سينك وسبيت وجوكر = تعطي كوبة ودينار).
 */
export function swapJoker(m: Meld, give: Card[]): { meld: Meld; jokers: Card[] } | null {
  if (give.length < 1 || give.some(isJoker)) return null;
  const jokerIdx = m.cards.map((c, i) => (isJoker(c) ? i : -1)).filter((i) => i >= 0);
  if (!jokerIdx.length) return null;
  if (m.kind === 'run') {
    if (give.length !== 1) return null;
    const g = give[0];
    if (suitOf(g) !== m.suit) return null;
    for (const i of jokerIdx) {
      const v = (m.lo || 1) + i;
      const want = v === 14 ? 1 : v;
      if (rankOf(g) === want) {
        const cards = m.cards.slice();
        const j = cards[i];
        cards[i] = g;
        return { meld: { ...m, cards }, jokers: [j] };
      }
    }
    return null;
  }
  const nat = m.cards.filter((c) => !isJoker(c));
  const have = new Set(nat.map(suitOf));
  const missing = [0, 1, 2, 3].filter((s) => !have.has(s));
  const giveSuits = give.map(suitOf);
  if (give.some((c) => rankOf(c) !== m.rank)) return null;
  if (new Set(giveSuits).size !== give.length) return null;
  if (giveSuits.length !== missing.length || !missing.every((s) => giveSuits.includes(s))) return null;
  const jokers = m.cards.filter(isJoker);
  return { meld: { ...m, cards: [...nat, ...give] }, jokers };
}

/* ------------------------------------------------------------------ اللعبة */

export type FinishKind = 'khalsa' | 'hand' | 'ajkari' | 'amkari' | 'three' | 'tarda';
export const FINISH_NAMES: Record<FinishKind, string> = { khalsa: 'خالصة', hand: 'هند', ajkari: 'أجكري', amkari: 'أمكري', three: 'ثلاث جواكر', tarda: 'طردة' };
/** الترتيب من الأصغر للأكبر */
export const FINISH_RANK: Record<FinishKind, number> = { khalsa: 0, hand: 1, ajkari: 2, amkari: 3, three: 4, tarda: 5 };
export type Tone = 'red' | 'black';

/**
 * نوع التخليصة (عزيز، ١٦ ديسمبر). كله لما يخلّص مرة وحدة بدون نزول قبل (هند):
 * - عادية + ورقة = هند، + جوكر = أجكري، + جوكرين = أمكري.
 * - لون واحد (كل البيرات سلاسل، وكل الورق العادي فيها وبالنار من لون واحد):
 *   + ورقة من نفس اللون = أجكري، + جوكر = أمكري، + جوكرين = ثلاث جواكر.
 * - نقشة وحدة (نفس الشي من نقشة وحدة): طردة، تنهي اللعبة ويفوز.
 * ورقة النار من لون ثاني = ما ينحسب لون.
 */
export function classifyOut(melds: { kind: 'run' | 'set'; cards: Card[] }[], discard: Card[], hand: boolean): { kind: FinishKind; tone: Tone | null } {
  if (!hand) return { kind: 'khalsa', tone: null };
  const jokers = discard.filter(isJoker).length;
  const plain: FinishKind = jokers === 2 ? 'amkari' : jokers === 1 ? 'ajkari' : 'hand';
  if (!melds.length || !melds.every((m) => m.kind === 'run')) return { kind: plain, tone: null };
  const nat = [...melds.flatMap((m) => m.cards), ...discard].filter((c) => !isJoker(c));
  if (!nat.length) return { kind: plain, tone: null };
  const red = isRed(nat[0]);
  if (!nat.every((c) => isRed(c) === red)) return { kind: plain, tone: null };
  const tone: Tone = red ? 'red' : 'black';
  if (nat.every((c) => suitOf(c) === suitOf(nat[0]))) return { kind: 'tarda', tone };
  return { kind: jokers === 2 ? 'three' : jokers === 1 ? 'amkari' : 'ajkari', tone };
}
/** الفايز بالناقص، وكل خصم مو نازل بالزايد، والنازل مجموع ورقه × المضاعف. */
export const SCORE_TABLE: Record<FinishKind, { winner: number; unopened: number; mult: number }> = {
  khalsa: { winner: -30, unopened: 50, mult: 1 },
  hand: { winner: -60, unopened: 200, mult: 2 },
  ajkari: { winner: -120, unopened: 400, mult: 4 },
  amkari: { winner: -240, unopened: 800, mult: 8 },
  // ثلاث مرات الأجكري للفايز، وثلاث مرات الأمكري على اللي مو نازل (عزيز)
  three: { winner: -360, unopened: 2400, mult: 12 },
  // الطردة تنهي اللعبة ويفوز صاحبها مهما كانت النقاط (الحساب نفس ثلاث جواكر عشان الجدول)
  tarda: { winner: -360, unopened: 2400, mult: 12 },
};
export const OPEN_MIN = 75;
/** كم لازم ينزل الحين: ٧٥، ولو أحد نزل قبل بهالدور لازم يزيد عليه (عزيز، ١٦ ديسمبر) */
export const openNeed = (st: Pick<GameState, 'lastOpen'>) => Math.max(OPEN_MIN, (st.lastOpen || 0) + 1);
export const ROUNDS = 7;
export const TURN_MS = 50_000;

export interface Seat {
  name: string;
  /** عضو (uid) أو كمبيوتر */
  uid: string | null;
  bot: boolean;
  hand: Card[];
  opened: boolean;
}

export interface RoundResult {
  round: number;
  finisher: number;
  kind: FinishKind;
  /** لو خلّص باللون الواحد (أحمر/أسود) */
  tone?: Tone | null;
  /** لكل لاعب: كم انحسب عليه بهالدور */
  delta: number[];
  /** لكل لاعب: نازل ولا لا، ومجموع ورقه */
  detail: { opened: boolean; cards: number }[];
}

export interface TurnState {
  drew: boolean;
  /** الورقة اللي سحبها من النار (لو سحب منها) */
  took: Card | null;
  openedAtStart: boolean;
  /** نزّل ولا حشّى ولا بدّل جوكر بهالدور */
  laid: boolean;
  added: boolean;
}

/** مستوى الكمبيوتر: سهل يغفل ويبطّي، وسط مثل لاعب عادي، صعب ما يفوته شي */
export type BotLevel = 'easy' | 'mid' | 'hard';

export interface GameState {
  v: 1;
  /** مستوى الكمبيوتر (بدونه = صعب، مثل قبل) */
  botLevel?: BotLevel;
  /** لعبة تجربة (ما تنحسب نقاطها) */
  practice?: boolean;
  /** اللي سوى طردة (اللعبة انتهت عليها) */
  tarda?: number | null;
  seed: number;
  players: 2 | 4;
  seats: Seat[];
  stock: Card[];
  fire: Card[];
  melds: Meld[];
  nextMeldId: number;
  round: number;
  starter: number;
  turn: number;
  /** play = بالدور، roundEnd = يعرض نتيجة الدور، over = خلصت السبعة */
  phase: 'play' | 'roundEnd' | 'over';
  ts: TurnState;
  /** نقاط كل لاعب (بالفرق: الشريكين نفس الرقم) */
  scores: number[];
  history: RoundResult[];
  /** آخر حدث (للأصوات والرسايل) */
  last: GameEvent | null;
  /** أعلى نزول أول بهالدور (اللي بعده لازم يزيد عليه). 0 = ما أحد نزل */
  lastOpen?: number;
  seq: number;
}

export type GameEvent =
  | { t: 'deal'; round: number; starter: number }
  | { t: 'draw'; seat: number; from: 'stock' | 'fire'; card?: Card }
  | { t: 'untake'; seat: number }
  | { t: 'lay'; seat: number; melds: number[]; opened: boolean; points: number }
  | { t: 'add'; seat: number; meld: number; cards: Card[] }
  | { t: 'swap'; seat: number; meld: number; jokers: Card[] }
  | { t: 'discard'; seat: number; cards: Card[] }
  | { t: 'reshuffle'; seat: number }
  | { t: 'finish'; seat: number; kind: FinishKind }
  | { t: 'over'; winners: number[] };

export type Action =
  | { t: 'draw' }
  | { t: 'take' }
  | { t: 'untake' }
  | { t: 'lay'; melds: Card[][] }
  | { t: 'add'; meld: number; cards: Card[] }
  | { t: 'swap'; meld: number; cards: Card[] }
  | { t: 'discard'; card: Card }
  | { t: 'discard2'; cards: [Card, Card] }
  /** يخلّص بضغطة: ينزّل بيراته ويرمي الباقي (ورقة، أو الجوكرين). ما نزل قبل = هند/أجكري/أمكري بدون رقم. نازل = خالصة. */
  | { t: 'out'; melds: Card[][]; discard: Card[] }
  | { t: 'next' };

export const teamOf = (state: Pick<GameState, 'players'>, seat: number) => (state.players === 4 ? seat % 2 : seat);
export const partnerOf = (state: Pick<GameState, 'players'>, seat: number) => (state.players === 4 ? (seat + 2) % 4 : -1);
export const nextSeat = (state: Pick<GameState, 'players'>, seat: number) => (seat + 1) % state.players;

const freshTurn = (opened: boolean): TurnState => ({ drew: false, took: null, openedAtStart: opened, laid: false, added: false });

export function newGame(opts: { players: 2 | 4; seats: { name: string; uid: string | null; bot: boolean }[]; seed: number; starter?: number; level?: BotLevel }): GameState {
  const st: GameState = {
    v: 1,
    ...(opts.level ? { botLevel: opts.level } : {}),
    seed: opts.seed >>> 0,
    players: opts.players,
    seats: opts.seats.slice(0, opts.players).map((s) => ({ ...s, hand: [], opened: false })),
    stock: [],
    fire: [],
    melds: [],
    nextMeldId: 1,
    round: 0,
    starter: opts.starter ?? 0,
    turn: 0,
    phase: 'play',
    ts: freshTurn(false),
    scores: Array(opts.players).fill(0),
    history: [],
    last: null,
    seq: 0,
  };
  return dealRound(st, opts.starter ?? 0);
}

/** دور جديد: كل واحد ١٤، واللي يبدأ ١٥ (يبدأ يرمي). */
export function dealRound(prev: GameState, starter: number): GameState {
  const st = clone(prev);
  st.round += 1;
  const deck = shuffle(Array.from({ length: DECK_SIZE }, (_, i) => i), rng(st.seed + st.round * 7919));
  for (const s of st.seats) {
    s.hand = deck.splice(0, 14);
    s.opened = false;
  }
  st.seats[starter].hand.push(deck.pop() as Card);
  st.stock = deck;
  st.fire = [];
  st.melds = [];
  st.lastOpen = 0;
  st.starter = starter;
  st.turn = starter;
  st.phase = 'play';
  st.ts = { ...freshTurn(false), drew: true }; // اللي بيده ١٥ ما يسحب
  st.last = { t: 'deal', round: st.round, starter };
  st.seq += 1;
  return st;
}

export function clone(st: GameState): GameState {
  return JSON.parse(JSON.stringify(st)) as GameState;
}

const removeCards = (hand: Card[], cards: Card[]): Card[] | null => {
  const h = hand.slice();
  for (const c of cards) {
    const i = h.indexOf(c);
    if (i < 0) return null;
    h.splice(i, 1);
  }
  return h;
};

/** يطبّق حركة لاعب. يرجّع الحالة الجديدة، أو رسالة الخطأ بالعربي. */
export function apply(prev: GameState, seat: number, a: Action): GameState | string {
  if (a.t === 'next') {
    if (prev.phase !== 'roundEnd') return 'الدور ما خلص';
    const winner = prev.history[prev.history.length - 1]?.finisher ?? prev.starter;
    return dealRound(prev, winner);
  }
  if (prev.phase !== 'play') return 'اللعبة واقفة';
  if (seat !== prev.turn) return 'مو دورك';
  const st = clone(prev);
  const me = st.seats[seat];
  const ts = st.ts;
  st.seq += 1;

  switch (a.t) {
    case 'draw': {
      if (ts.drew) return 'سحبت خلاص';
      if (!st.stock.length) reshuffle(st, seat);
      const c = st.stock.pop();
      if (c === undefined) return 'ما بقى ورق';
      me.hand.push(c);
      ts.drew = true;
      st.last = { t: 'draw', seat, from: 'stock' };
      return st;
    }
    case 'take': {
      if (ts.drew) return 'سحبت خلاص';
      const c = st.fire.pop();
      if (c === undefined) return 'النار فاضية';
      me.hand.push(c);
      ts.drew = true;
      ts.took = c;
      st.last = { t: 'draw', seat, from: 'fire', card: c };
      return st;
    }
    case 'untake': {
      if (ts.took === null) return 'ما سحبت من النار';
      if (!me.hand.includes(ts.took)) return 'نزّلت بورقة النار خلاص';
      const h = removeCards(me.hand, [ts.took]);
      if (!h) return 'الورقة مو عندك';
      me.hand = h;
      st.fire.push(ts.took);
      ts.took = null;
      if (!st.stock.length) reshuffle(st, seat);
      const c = st.stock.pop();
      if (c === undefined) return 'ما بقى ورق';
      me.hand.push(c);
      st.last = { t: 'untake', seat };
      return st;
    }
    case 'lay': {
      if (!ts.drew) return 'اسحب أول';
      if (!a.melds.length) return 'اختر ورق';
      const all = a.melds.flat();
      if (new Set(all).size !== all.length) return 'ورقة مكررة';
      const h = removeCards(me.hand, all);
      if (!h) return 'الورق مو عندك';
      if (h.length < 1) return 'لازم تخلي ورقة للنار';
      const built: Omit<Meld, 'id' | 'owner'>[] = [];
      for (const cards of a.melds) {
        const m = asMeld(cards);
        if (!m) return 'فيه بير مو صحيح';
        built.push(m);
      }
      const points = built.reduce((s, m) => s + meldPoints(m), 0);
      const opening = !me.opened;
      const need = openNeed(st);
      if (opening && points < need)
        return need > OPEN_MIN ? `لازم تنزل أكثر من ${need - 1} (آخر نزول)، معك ${points}` : `النزول الأول ${OPEN_MIN}، معك ${points}`;
      if (opening) st.lastOpen = Math.max(st.lastOpen || 0, points);
      const ids: number[] = [];
      for (const m of built) {
        const id = st.nextMeldId++;
        st.melds.push({ ...m, id, owner: seat });
        ids.push(id);
      }
      me.hand = h;
      me.opened = true;
      ts.laid = true;
      st.last = { t: 'lay', seat, melds: ids, opened: opening, points };
      return st;
    }
    case 'add': {
      if (!ts.drew) return 'اسحب أول';
      if (!me.opened) return 'نزّل أول عشان تحشّي';
      const m = st.melds.find((x) => x.id === a.meld);
      if (!m) return 'البير مو موجود';
      const h = removeCards(me.hand, a.cards);
      if (!h) return 'الورق مو عندك';
      if (h.length < 1) return 'لازم تخلي ورقة للنار';
      const nm = extendMeld(m, a.cards);
      if (!nm) return 'ما يركب على هالبير';
      Object.assign(m, nm);
      me.hand = h;
      ts.added = true;
      st.last = { t: 'add', seat, meld: m.id, cards: a.cards };
      return st;
    }
    case 'swap': {
      if (!ts.drew) return 'اسحب أول';
      if (!me.opened) return 'نزّل أول عشان تسحب الجوكر';
      const m = st.melds.find((x) => x.id === a.meld);
      if (!m) return 'البير مو موجود';
      if (m.owner === seat) return 'الجوكر اللي نزّلته ما تاخذه';
      const h = removeCards(me.hand, a.cards);
      if (!h) return 'الورق مو عندك';
      const r = swapJoker(m, a.cards);
      if (!r) {
        if (m.kind === 'set' && a.cards.length === 1) return 'الجوكر بالثلاثي يبيله الأشكال الناقصة كلها';
        return 'ما تقدر تسحب الجوكر بهالورق';
      }
      Object.assign(m, r.meld);
      me.hand = [...h, ...r.jokers];
      ts.added = true;
      st.last = { t: 'swap', seat, meld: m.id, jokers: r.jokers };
      return st;
    }
    case 'discard': {
      if (!ts.drew) return 'اسحب أول';
      const err = takeRule(st, seat);
      if (err) return err;
      const h = removeCards(me.hand, [a.card]);
      if (!h) return 'الورقة مو عندك';
      me.hand = h;
      st.fire.push(a.card);
      st.last = { t: 'discard', seat, cards: [a.card] };
      if (!h.length) return finishRound(st, seat, [a.card]);
      return endTurn(st);
    }
    case 'out': {
      if (!ts.drew) return 'اسحب أول';
      if (!Array.isArray(a.melds) || !a.melds.length || !Array.isArray(a.discard)) return 'رتّب بيراتك أول';
      if (ts.took !== null && a.discard.includes(ts.took)) return 'ورقة النار لازم تنزل فيها، ما ترميها';
      const all = [...a.melds.flat(), ...a.discard];
      if (new Set(all).size !== all.length) return 'ورقة مكررة';
      const h = removeCards(me.hand, all);
      if (!h) return 'الورق مو عندك';
      if (h.length) return 'باقي ورق برّه البيرات';
      const two = a.discard.length === 2;
      if (a.discard.length !== 1 && !two) return 'ترمي ورقة وحدة (أو الجوكرين بالأمكري)';
      if (two && (!isJoker(a.discard[0]) || !isJoker(a.discard[1]))) return 'الأمكري جوكرين للنار';
      // الهند (والأجكري والأمكري) بدون رقم: ما نزل قبل ولا بهالدور
      const hand = !ts.openedAtStart && !ts.laid && !ts.added && !me.opened;
      if (two && !hand) return 'الأمكري هند بس';
      const built: Omit<Meld, 'id' | 'owner'>[] = [];
      for (const cards of a.melds) {
        const m = asMeld(cards);
        if (!m) return 'فيه بير مو صحيح';
        built.push(m);
      }
      const points = built.reduce((x, m) => x + meldPoints(m), 0);
      const ids: number[] = [];
      for (const m of built) {
        const id = st.nextMeldId++;
        st.melds.push({ ...m, id, owner: seat });
        ids.push(id);
      }
      const opening = !me.opened;
      me.hand = [];
      me.opened = true;
      ts.laid = true;
      st.fire.push(...a.discard);
      st.last = { t: 'lay', seat, melds: ids, opened: opening, points };
      return finishRound(st, seat, a.discard);
    }
    case 'discard2': {
      if (!ts.drew) return 'اسحب أول';
      const [x, y] = a.cards;
      if (!isJoker(x) || !isJoker(y) || x === y) return 'الأمكري جوكرين للنار';
      if (me.hand.length !== 2) return 'الأمكري تنزّل ١٣ وترمي الجوكرين';
      if (!isHandTurn(st, seat)) return 'الأمكري هند بس';
      const h = removeCards(me.hand, [x, y]);
      if (!h) return 'الجوكرين مو عندك';
      me.hand = h;
      st.fire.push(x, y);
      st.last = { t: 'discard', seat, cards: [x, y] };
      return finishRound(st, seat, [x, y]);
    }
  }
  return 'حركة مو معروفة';
}

/** «تسحب من النار إذا تبي تنزّل أو تهنّد»: اللي ما نزّل لازم ينزّل، والنازل لازم ينزّل أو يحشّي. */
function takeRule(st: GameState, seat: number): string | null {
  const ts = st.ts;
  if (ts.took === null) return null;
  // ورقة وحدة من النار، ولازم تنزل فيها أو تحشّي فيها بنفس الدور، وإلا ترجّعها
  if (st.seats[seat].hand.includes(ts.took)) return 'سحبت من النار: نزّل فيها أو حشّ فيها، ولا رجّعها';
  return null;
}

/** هند: ما كان نازل أول الدور، ونزّل كل ورقه ببيراته هو (بدون تحشية ولا تبديل جوكر). */
function isHandTurn(st: GameState, seat: number): boolean {
  return !st.ts.openedAtStart && st.ts.laid && !st.ts.added && st.seats[seat].opened;
}

function reshuffle(st: GameState, seat: number) {
  if (st.fire.length < 2) return;
  const top = st.fire.pop() as Card;
  st.stock = shuffle(st.fire, rng(st.seed + st.seq * 31 + st.round));
  st.fire = [top];
  st.last = { t: 'reshuffle', seat };
}

function endTurn(st: GameState): GameState {
  st.turn = nextSeat(st, st.turn);
  st.ts = freshTurn(st.seats[st.turn].opened);
  return st;
}

function finishRound(st: GameState, seat: number, discard: Card[]): GameState {
  const hand = isHandTurn(st, seat);
  // بالهند كل البيرات نزلت بهالدور (ما كان نازل قبل)
  const { kind, tone } = classifyOut(hand ? st.melds.filter((m) => m.owner === seat) : [], discard, hand);
  const sc = SCORE_TABLE[kind];
  const n = st.players;
  const delta = Array(n).fill(0) as number[];
  const detail = st.seats.map((s) => ({ opened: s.opened, cards: s.hand.reduce((a, c) => a + cardPoints(c), 0) }));
  const winTeam = teamOf(st, seat);
  for (let i = 0; i < n; i += 1) {
    if (teamOf(st, i) === winTeam) continue;
    delta[i] = st.seats[i].opened ? detail[i].cards * sc.mult : sc.unopened;
  }
  if (n === 4) {
    // الفريق نقاطه وحدة: الفايز وشريكه −، والخصمين مجموعهم على الاثنين.
    const lose = delta.reduce((a, b) => a + b, 0);
    for (let i = 0; i < n; i += 1) delta[i] = teamOf(st, i) === winTeam ? sc.winner : lose;
  } else {
    delta[seat] = sc.winner;
  }
  for (let i = 0; i < n; i += 1) st.scores[i] += delta[i];
  st.history.push({ round: st.round, finisher: seat, kind, tone, delta, detail });
  st.last = { t: 'finish', seat, kind };
  // الطردة تنهي اللعبة كلها
  if (kind === 'tarda') st.tarda = seat;
  st.phase = st.round >= ROUNDS || kind === 'tarda' ? 'over' : 'roundEnd';
  if (st.phase === 'over') st.last = { t: 'over', winners: winners(st) };
  return st;
}

/** الأقل نقاط يفوز (وبالفرق: الفريق كامل). */
export function winners(st: GameState): number[] {
  // الطردة: صاحبها (وشريكه) يفوزون مهما كانت النقاط
  if (st.tarda !== undefined && st.tarda !== null) {
    const team = teamOf(st, st.tarda);
    return st.scores.map((_, i) => (teamOf(st, i) === team ? i : -1)).filter((i) => i >= 0);
  }
  const min = Math.min(...st.scores);
  return st.scores.map((s, i) => (s === min ? i : -1)).filter((i) => i >= 0);
}

/** نسخة اللاعب: ورقه هو بس، وعدد ورق الباقين (أونلاين، عشان ما أحد يشوف ورق غيره). */
export interface SeatView extends Omit<Seat, 'hand'> {
  hand: Card[] | null;
  count: number;
}
export interface PlayerView extends Omit<GameState, 'seats' | 'stock' | 'seed'> {
  me: number;
  seats: SeatView[];
  stockCount: number;
}
export function viewFor(st: GameState, me: number): PlayerView {
  const { seats, stock, seed: _seed, ...rest } = st;
  return {
    ...rest,
    me,
    stockCount: stock.length,
    seats: seats.map((s, i) => ({ ...s, hand: i === me || st.phase !== 'play' ? s.hand.slice() : null, count: s.hand.length })),
  };
}
