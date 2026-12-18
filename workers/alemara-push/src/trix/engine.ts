/**
 * التركس — محرّك صافي (بدون DOM ولا Cloudflare)، فنفس الملف يشتغل بالـ Hub وبالتطبيق.
 * القوانين كاملة في docs/games/trix.md. أي قانون يتغير هنا يتغير بالمكانين.
 *
 * الورق نفس ترقيم الهاند (عشان رسمته وحدة): 0..51 = شكل×13 + الرقم-1.
 * الأشكال: 0 سبيت ♠، 1 كوبة ♥، 2 دينار ♦، 3 سينك ♣. الأرقام 1..13 (A=1، J=11، Q=12، K=13).
 * بالتركس الآص أكبر ورقة (قوته ١٤).
 */

import { rng, shuffle } from '../hand/engine';

export { rng, shuffle };

/* ------------------------------------------------------------------ الورق */

export type Card = number;
export const SUIT_NAMES = ['سبيت', 'كوبة', 'دينار', 'سينك'] as const;
export const SUIT_SYMBOLS = ['♠', '♥', '♦', '♣'] as const;
export const SPADE = 0;
export const HEART = 1;
export const DIAMOND = 2;
export const CLUB = 3;

export const rankOf = (c: Card) => (c % 13) + 1;
export const suitOf = (c: Card) => Math.floor((c % 52) / 13);
/** القوة: ٢..١٤ (الآص ١٤) */
export const powerOf = (c: Card) => {
  const r = rankOf(c);
  return r === 1 ? 14 : r;
};
export const card = (rank: number, suit: number): Card => suit * 13 + (rank - 1);
export const KING_HEARTS = card(13, HEART);
export const isQueen = (c: Card) => rankOf(c) === 12;

/** ترتيب اليد: بالأشكال، وكل شكل من الكبير للصغير */
export function sortHand(cards: Card[]): Card[] {
  const order = [SPADE, HEART, CLUB, DIAMOND];
  return cards.slice().sort((a, b) => order.indexOf(suitOf(a)) - order.indexOf(suitOf(b)) || powerOf(b) - powerOf(a));
}

/* ------------------------------------------------------------------ الأكلات */

export type Contract = 'king' | 'queens' | 'diamonds' | 'ltoosh' | 'trix';
export const CONTRACTS: Contract[] = ['king', 'queens', 'diamonds', 'ltoosh', 'trix'];
export const CONTRACT_NAMES: Record<Contract, string> = {
  king: 'ملك الكبة',
  queens: 'البنات',
  diamonds: 'الديناري',
  ltoosh: 'اللطوش',
  trix: 'التركس',
};
export const POINTS = {
  king: 75,
  queen: 25,
  diamond: 10,
  trick: 15,
  /** التركس: الأول، الثاني، الثالث، الرابع */
  trix: [200, 150, 100, 50],
} as const;
/** الأكلات اللي ينفع فيها الدبل */
export const DOUBLE_CONTRACTS: Contract[] = ['king', 'queens'];
export const DEALS = 20;

/* ------------------------------------------------------------------ الحالة */

export type BotLevel = 'easy' | 'mid' | 'hard';

export interface Seat {
  name: string;
  uid: string | null;
  bot: boolean;
}

export interface Play {
  seat: number;
  card: Card;
}

/** عمود من أعمدة التركس: من أصغر قوة لأكبر قوة (يبدأ من الولد ١١) */
export interface Column {
  lo: number;
  hi: number;
}

export interface DealResult {
  deal: number;
  kingdom: number;
  owner: number;
  contract: Contract;
  /** كم انحسب لكل لاعب بهالأكلة */
  delta: number[];
  /** الأوراق المدبّلة ومين دبّلها */
  doubled: { card: Card; seat: number }[];
  /** التركس: ترتيب الخلصان */
  finished?: number[];
}

export interface GameState {
  v: 1;
  seed: number;
  /** فرق: ٠ و٢ ضد ١ و٣ */
  teams: boolean;
  botLevel?: BotLevel;
  practice?: boolean;
  seats: Seat[];
  /** صاحب أول مملكة، والممالك تمشي بعده بالدور */
  firstOwner: number;
  /** ٠..٣ */
  kingdom: number;
  /** رقم الأكلة باللعبة كاملة (٠..١٩) */
  deal: number;
  /** الأكلات اللي لعبها كل صاحب مملكة */
  used: Contract[][];
  phase: 'choose' | 'double' | 'play' | 'dealEnd' | 'over';
  contract: Contract | null;
  hands: Card[][];
  /** الدبل: الورقة ومين دبّلها */
  doubled: { card: Card; seat: number }[];
  /** وقت الدبل: اللي باقي يقررون بالترتيب */
  doubleQueue: number[];
  turn: number;
  /** الأكلة اللي على الطاولة الحين */
  trick: Play[];
  /** آخر أكلة انتهت (للرسم) */
  lastTrick: { plays: Play[]; winner: number } | null;
  /** الأوراق اللي أكلها كل واحد بهالأكلة */
  taken: Card[][];
  tricks: number[];
  /** التركس: الأعمدة بالشكل (null = ما انفتح) */
  columns: (Column | null)[];
  /** التركس: ترتيب اللي خلصوا */
  finished: number[];
  scores: number[];
  history: DealResult[];
  last: GameEvent | null;
  seq: number;
}

export type GameEvent =
  | { t: 'deal'; deal: number; owner: number }
  | { t: 'choose'; seat: number; contract: Contract }
  | { t: 'double'; seat: number; cards: Card[] }
  | { t: 'play'; seat: number; card: Card }
  | { t: 'trick'; winner: number; cards: Card[]; penalty: number }
  | { t: 'pass'; seat: number }
  | { t: 'out'; seat: number; place: number }
  | { t: 'dealEnd'; deal: number }
  | { t: 'over'; winners: number[] };

export type Action =
  | { t: 'choose'; contract: Contract }
  | { t: 'double'; cards: Card[] }
  | { t: 'play'; card: Card }
  | { t: 'pass' }
  | { t: 'next' };

export const nextSeat = (seat: number) => (seat + 1) % 4;
export const teamOf = (st: Pick<GameState, 'teams'>, seat: number) => (st.teams ? seat % 2 : seat);
export const partnerOf = (st: Pick<GameState, 'teams'>, seat: number) => (st.teams ? (seat + 2) % 4 : -1);
export const ownerOf = (st: Pick<GameState, 'firstOwner' | 'kingdom'>) => (st.firstOwner + st.kingdom) % 4;

/* ------------------------------------------------------------------ البداية والتوزيع */

export function newGame(opts: {
  seats: Seat[];
  seed: number;
  teams: boolean;
  firstOwner?: number;
  level?: BotLevel;
}): GameState {
  const rand = rng(opts.seed);
  const st: GameState = {
    v: 1,
    seed: opts.seed,
    teams: opts.teams,
    botLevel: opts.level,
    seats: opts.seats.map((s) => ({ ...s })),
    firstOwner: opts.firstOwner ?? Math.floor(rand() * 4),
    kingdom: 0,
    deal: 0,
    used: [[], [], [], []],
    phase: 'choose',
    contract: null,
    hands: [[], [], [], []],
    doubled: [],
    doubleQueue: [],
    turn: 0,
    trick: [],
    lastTrick: null,
    taken: [[], [], [], []],
    tricks: [0, 0, 0, 0],
    columns: [null, null, null, null],
    finished: [],
    scores: [0, 0, 0, 0],
    history: [],
    last: null,
    seq: 0,
  };
  return dealCards(st);
}

/** توزيع جديد (ورق كل أكلة غير) وصاحب المملكة يختار */
function dealCards(st: GameState): GameState {
  const rand = rng((st.seed ^ Math.imul(st.deal + 1, 0x9e3779b1)) >>> 0);
  const deck = shuffle(
    Array.from({ length: 52 }, (_, i) => i),
    rand
  );
  st.hands = [0, 1, 2, 3].map((i) => sortHand(deck.slice(i * 13, i * 13 + 13)));
  st.phase = 'choose';
  st.contract = null;
  st.doubled = [];
  st.doubleQueue = [];
  st.turn = ownerOf(st);
  st.trick = [];
  st.lastTrick = null;
  st.taken = [[], [], [], []];
  st.tricks = [0, 0, 0, 0];
  st.columns = [null, null, null, null];
  st.finished = [];
  st.last = { t: 'deal', deal: st.deal, owner: ownerOf(st) };
  return st;
}

export function clone(st: GameState): GameState {
  return JSON.parse(JSON.stringify(st)) as GameState;
}

/** الأكلات اللي باقية لصاحب المملكة الحين */
export function remainingContracts(st: GameState): Contract[] {
  const used = st.used[ownerOf(st)];
  return CONTRACTS.filter((c) => !used.includes(c));
}

/** الأوراق اللي ينفع تدبّلها بهالأكلة */
export function doubleable(st: Pick<GameState, 'contract' | 'hands'>, seat: number): Card[] {
  if (st.contract === 'king') return st.hands[seat].includes(KING_HEARTS) ? [KING_HEARTS] : [];
  if (st.contract === 'queens') return st.hands[seat].filter(isQueen);
  return [];
}

/* ------------------------------------------------------------------ الحركات المسموحة */

/** الأوراق اللي يقدر يلعبها (بالأكلات العادية) */
function trickLegal(st: GameState, seat: number): Card[] {
  const hand = st.hands[seat];
  if (!st.trick.length) {
    // البداية: بالملك ما تفتح كوبة، وبالديناري ما تفتح دينار، إلا لو ما عندك غيرها
    const banned = st.contract === 'king' ? HEART : st.contract === 'diamonds' ? DIAMOND : -1;
    if (banned >= 0) {
      const other = hand.filter((c) => suitOf(c) !== banned);
      if (other.length) return other;
    }
    return hand.slice();
  }
  const led = suitOf(st.trick[0].card);
  const follow = hand.filter((c) => suitOf(c) === led);
  if (follow.length) return follow;
  // ما عندك من الشكل: بالملك لازم ترمي الملك لو معك
  if (st.contract === 'king' && hand.includes(KING_HEARTS)) return [KING_HEARTS];
  return hand.slice();
}

/** التركس: الورقة تنحط لو هي ولد شكل ما انفتح، أو جنب العمود */
export function trixFits(columns: (Column | null)[], c: Card): boolean {
  const col = columns[suitOf(c)];
  const p = powerOf(c);
  if (!col) return p === 11;
  return p === col.lo - 1 || p === col.hi + 1;
}

export function legalPlays(st: GameState, seat: number): Card[] {
  if (st.phase !== 'play' || st.turn !== seat) return [];
  if (st.contract === 'trix') return st.hands[seat].filter((c) => trixFits(st.columns, c));
  return trickLegal(st, seat);
}

/* ------------------------------------------------------------------ الحركة */

/** قيمة الورقة اللي تنحسب على اللي ياكلها (بدون الدبل) */
export function penaltyOf(contract: Contract | null, c: Card): number {
  if (contract === 'king') return c === KING_HEARTS ? POINTS.king : 0;
  if (contract === 'queens') return isQueen(c) ? POINTS.queen : 0;
  if (contract === 'diamonds') return suitOf(c) === DIAMOND ? POINTS.diamond : 0;
  return 0;
}

export function apply(prev: GameState, seat: number, a: Action): GameState | string {
  if (a.t === 'next') {
    if (prev.phase !== 'dealEnd') return 'الأكلة ما خلصت';
    const st = clone(prev);
    st.seq += 1;
    return nextDeal(st);
  }
  if (prev.phase === 'over') return 'اللعبة خلصت';

  switch (a.t) {
    case 'choose': {
      if (prev.phase !== 'choose') return 'مو وقت الاختيار';
      if (seat !== ownerOf(prev)) return 'المملكة مو لك';
      if (!remainingContracts(prev).includes(a.contract)) return 'لعبتها قبل';
      const st = clone(prev);
      st.seq += 1;
      st.contract = a.contract;
      st.used[seat].push(a.contract);
      st.last = { t: 'choose', seat, contract: a.contract };
      // الدبل: اللي معه الملك أو البنات يقرر بالترتيب من صاحب المملكة
      const queue: number[] = [];
      if (DOUBLE_CONTRACTS.includes(a.contract)) {
        for (let i = 0; i < 4; i += 1) {
          const s = (seat + i) % 4;
          if (doubleable(st, s).length) queue.push(s);
        }
      }
      if (queue.length) {
        st.phase = 'double';
        st.doubleQueue = queue;
        st.turn = queue[0];
      } else startPlay(st);
      return st;
    }
    case 'double': {
      if (prev.phase !== 'double') return 'مو وقت الدبل';
      if (seat !== prev.doubleQueue[0]) return 'مو دورك';
      const can = doubleable(prev, seat);
      if (!a.cards.every((c) => can.includes(c))) return 'ما تقدر تدبّل هالورقة';
      const st = clone(prev);
      st.seq += 1;
      const uniq = [...new Set(a.cards)];
      uniq.forEach((c) => st.doubled.push({ card: c, seat }));
      st.last = { t: 'double', seat, cards: uniq };
      st.doubleQueue.shift();
      if (st.doubleQueue.length) st.turn = st.doubleQueue[0];
      else startPlay(st);
      return st;
    }
    case 'play': {
      if (prev.phase !== 'play') return 'اللعبة واقفة';
      if (seat !== prev.turn) return 'مو دورك';
      if (!legalPlays(prev, seat).includes(a.card)) return 'ما تقدر تلعب هالورقة';
      const st = clone(prev);
      st.seq += 1;
      st.hands[seat] = st.hands[seat].filter((c) => c !== a.card);
      return prev.contract === 'trix' ? playTrix(st, seat, a.card) : playTrick(st, seat, a.card);
    }
    case 'pass': {
      if (prev.phase !== 'play' || prev.contract !== 'trix') return 'ما فيه باص هنا';
      if (seat !== prev.turn) return 'مو دورك';
      if (legalPlays(prev, seat).length) return 'عندك ورقة تنحط، لازم تلعبها';
      const st = clone(prev);
      st.seq += 1;
      st.last = { t: 'pass', seat };
      st.turn = nextTrixSeat(st, seat);
      return st;
    }
    default:
      return 'حركة غلط';
  }
}

function startPlay(st: GameState) {
  st.phase = 'play';
  st.doubleQueue = [];
  st.turn = ownerOf(st);
  // التركس: لو صاحب المملكة ما عنده ورقة تنحط يبدأ من بعده (الباص يصير بالحركة)
}

function playTrick(st: GameState, seat: number, c: Card): GameState {
  st.trick.push({ seat, card: c });
  st.last = { t: 'play', seat, card: c };
  if (st.trick.length < 4) {
    st.turn = nextSeat(seat);
    return st;
  }
  // الأكلة كملت: أكبر ورقة من الشكل اللي انلعب تاكل
  const led = suitOf(st.trick[0].card);
  let win = st.trick[0];
  st.trick.forEach((p) => {
    if (suitOf(p.card) === led && powerOf(p.card) > powerOf(win.card)) win = p;
  });
  const cards = st.trick.map((p) => p.card);
  st.taken[win.seat].push(...cards);
  st.tricks[win.seat] += 1;
  st.lastTrick = { plays: st.trick, winner: win.seat };
  st.trick = [];
  st.turn = win.seat;
  const penalty =
    st.contract === 'ltoosh'
      ? POINTS.trick
      : cards.reduce((sum, x) => sum + penaltyOf(st.contract, x) * (st.doubled.some((d) => d.card === x) ? 2 : 1), 0);
  st.last = { t: 'trick', winner: win.seat, cards, penalty };
  if (trickDealOver(st)) endDeal(st);
  return st;
}

/** الأكلة تخلص أول ما تنأكل كل العقوبات (أو يخلص الورق) */
function trickDealOver(st: GameState): boolean {
  if (st.hands.every((h) => !h.length)) return true;
  const eaten = st.taken.flat();
  if (st.contract === 'king') return eaten.includes(KING_HEARTS);
  if (st.contract === 'queens') return eaten.filter(isQueen).length === 4;
  if (st.contract === 'diamonds') return eaten.filter((x) => suitOf(x) === DIAMOND).length === 13;
  return false;
}

function playTrix(st: GameState, seat: number, c: Card): GameState {
  const s = suitOf(c);
  const p = powerOf(c);
  const col = st.columns[s];
  st.columns[s] = col ? { lo: Math.min(col.lo, p), hi: Math.max(col.hi, p) } : { lo: p, hi: p };
  st.last = { t: 'play', seat, card: c };
  if (!st.hands[seat].length) {
    st.finished.push(seat);
    st.last = { t: 'out', seat, place: st.finished.length };
  }
  // لما يخلص ثلاثة، الرابع ياخذ آخر مكان
  if (st.finished.length >= 3) {
    const lastOne = [0, 1, 2, 3].find((x) => !st.finished.includes(x));
    if (lastOne !== undefined) st.finished.push(lastOne);
    endDeal(st);
    return st;
  }
  st.turn = nextTrixSeat(st, seat);
  return st;
}

function nextTrixSeat(st: GameState, seat: number): number {
  let s = nextSeat(seat);
  for (let i = 0; i < 4 && !st.hands[s].length; i += 1) s = nextSeat(s);
  return s;
}

/** حساب الأكلة */
export function dealDelta(st: GameState): number[] {
  const d = [0, 0, 0, 0];
  const dbl = (x: Card) => st.doubled.find((q) => q.card === x);
  switch (st.contract) {
    case 'king':
    case 'queens': {
      const unit = st.contract === 'king' ? POINTS.king : POINTS.queen;
      st.taken.forEach((cards, eater) => {
        cards.forEach((x) => {
          if (penaltyOf(st.contract, x) === 0) return;
          const q = dbl(x);
          d[eater] -= unit * (q ? 2 : 1);
          // المدبّل ياخذها موجب لو أكلها غيره
          if (q && q.seat !== eater) d[q.seat] += unit;
        });
      });
      break;
    }
    case 'diamonds':
      st.taken.forEach((cards, eater) => {
        d[eater] -= cards.filter((x) => suitOf(x) === DIAMOND).length * POINTS.diamond;
      });
      break;
    case 'ltoosh':
      st.tricks.forEach((n, eater) => {
        d[eater] -= n * POINTS.trick;
      });
      break;
    case 'trix':
      st.finished.forEach((s, i) => {
        d[s] += POINTS.trix[i] ?? 0;
      });
      break;
    default:
      break;
  }
  return d;
}

function endDeal(st: GameState) {
  const delta = dealDelta(st);
  delta.forEach((x, i) => {
    st.scores[i] += x;
  });
  st.history.push({
    deal: st.deal,
    kingdom: st.kingdom,
    owner: ownerOf(st),
    contract: st.contract as Contract,
    delta,
    doubled: st.doubled.slice(),
    finished: st.contract === 'trix' ? st.finished.slice() : undefined,
  });
  st.phase = st.history.length >= DEALS ? 'over' : 'dealEnd';
  st.last = st.phase === 'over' ? { t: 'over', winners: winners(st) } : { t: 'dealEnd', deal: st.deal };
}

function nextDeal(st: GameState): GameState {
  st.deal += 1;
  if (st.used[ownerOf(st)].length >= CONTRACTS.length) st.kingdom += 1;
  if (st.kingdom >= 4) {
    st.phase = 'over';
    return st;
  }
  return dealCards(st);
}

/** نقاط كل لاعب بالعرض: بالفرق مجموع الشريكين */
export function shownScores(st: Pick<GameState, 'teams' | 'scores'>): number[] {
  if (!st.teams) return st.scores.slice();
  return st.scores.map((_, i) => st.scores[i] + st.scores[(i + 2) % 4]);
}

/** الأعلى نقاط يفوز (وبالفرق: الفريق كامل) */
export function winners(st: Pick<GameState, 'teams' | 'scores'>): number[] {
  const shown = shownScores(st);
  const max = Math.max(...shown);
  return shown.map((s, i) => (s === max ? i : -1)).filter((i) => i >= 0);
}

/* ------------------------------------------------------------------ نسخة اللاعب (أونلاين) */

export interface PlayerView extends Omit<GameState, 'hands' | 'seed'> {
  me: number;
  hand: Card[];
  counts: number[];
}

export function viewFor(st: GameState, me: number): PlayerView {
  const { hands, seed: _seed, ...rest } = st;
  return { ...JSON.parse(JSON.stringify(rest)), me, hand: hands[me].slice(), counts: hands.map((h) => h.length) };
}
