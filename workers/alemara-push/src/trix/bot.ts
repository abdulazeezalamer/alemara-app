/**
 * كمبيوتر التركس: يختار الأكلة حسب ورقه، ويقرر الدبل، ويلعب كل أكلة بطريقتها.
 * المستويات: سهل يغلط كثير، وسط يغلط أحياناً، صعب ما يغلط ويحسب الورق اللي طلع.
 */

import {
  apply,
  card,
  CONTRACTS,
  DIAMOND,
  doubleable,
  HEART,
  KING_HEARTS,
  isQueen,
  legalPlays,
  ownerOf,
  partnerOf,
  penaltyOf,
  powerOf,
  remainingContracts,
  suitOf,
  type Action,
  type BotLevel,
  type Card,
  type Contract,
  type GameState,
} from './engine';

const SKILL: Record<BotLevel, { blunder: number; doubleBold: number }> = {
  easy: { blunder: 0.45, doubleBold: 0.3 },
  mid: { blunder: 0.12, doubleBold: 0.1 },
  hard: { blunder: 0, doubleBold: 0 },
};

/** متوسط كل أكلة تقريباً (عشان نقارن: وش الأكلة اللي ورقي فيها أحسن من العادة) */
const AVG: Record<Contract, number> = { king: -18.75, queens: -25, diamonds: -32.5, ltoosh: -48.75, trix: 125 };

const bySuit = (hand: Card[], s: number) => hand.filter((c) => suitOf(c) === s);

/** كم يتوقع ياخذ بكل أكلة بهاليد (تقريبي) */
export function contractValue(hand: Card[], c: Contract): number {
  switch (c) {
    case 'king': {
      const hearts = bySuit(hand, HEART).length;
      if (hand.includes(KING_HEARTS)) return hearts >= 5 ? -8 : hearts === 4 ? -22 : hearts === 3 ? -42 : -68;
      const highHearts = bySuit(hand, HEART).filter((x) => powerOf(x) === 14).length;
      return -14 - highHearts * 10 + (hearts >= 4 ? 6 : 0);
    }
    case 'queens': {
      let v = 0;
      for (let s = 0; s < 4; s += 1) {
        const suit = bySuit(hand, s);
        const hasQ = suit.some(isQueen);
        const low = suit.filter((x) => powerOf(x) <= 7).length;
        if (hasQ) v -= suit.length >= 4 && low >= 2 ? 5 : suit.length >= 3 ? 14 : 24;
        else {
          v -= 5;
          // آص أو شايب بشكل قصير = ممكن ياكل البنت
          v -= suit.filter((x) => powerOf(x) >= 13).length * (suit.length <= 2 ? 9 : 3);
        }
      }
      return v;
    }
    case 'diamonds': {
      const d = bySuit(hand, DIAMOND);
      const high = d.filter((x) => powerOf(x) >= 10).length;
      const low = d.filter((x) => powerOf(x) <= 6).length;
      return -12 - high * 10 + low * 3;
    }
    case 'ltoosh': {
      const highs = hand.filter((x) => powerOf(x) >= 12).length;
      const lows = hand.filter((x) => powerOf(x) <= 5).length;
      return -8 - highs * 12 + lows * 2;
    }
    case 'trix': {
      const dist = hand.reduce((s, x) => s + Math.abs(powerOf(x) - 11), 0) / hand.length;
      const jacks = hand.filter((x) => powerOf(x) === 11).length;
      return 125 + (4 - dist) * 35 + jacks * 10;
    }
    default:
      return 0;
  }
}

function chooseContract(st: GameState, seat: number, level: BotLevel, rand: () => number): Contract {
  const left = remainingContracts(st);
  if (rand() < SKILL[level].blunder) return left[Math.floor(rand() * left.length)];
  const hand = st.hands[seat];
  let best = left[0];
  let bestV = -Infinity;
  left.forEach((c) => {
    const v = contractValue(hand, c) - AVG[c];
    if (v > bestV) {
      bestV = v;
      best = c;
    }
  });
  return best;
}

function chooseDouble(st: GameState, seat: number, level: BotLevel, rand: () => number): Card[] {
  const can = doubleable(st, seat);
  const hand = st.hands[seat];
  const bold = SKILL[level].doubleBold;
  return can.filter((c) => {
    const suit = bySuit(hand, suitOf(c));
    const low = suit.filter((x) => powerOf(x) <= 7).length;
    const safe = suit.length >= 4 && low >= 2;
    if (safe) return true;
    return rand() < bold * (suit.length >= 3 ? 1 : 0.4);
  });
}

/* ------------------------------------------------------------------ اللعب بالأكلات */

/** الورق اللي طلع (أكلات خلصت + اللي على الطاولة) */
function seen(st: GameState): Set<Card> {
  return new Set([...st.taken.flat(), ...st.trick.map((p) => p.card)]);
}

function trickPlay(st: GameState, seat: number, legal: Card[], level: BotLevel): Card {
  const hand = st.hands[seat];
  const contract = st.contract as Contract;
  const out = seen(st);
  const unseenOf = (s: number) => {
    const r: Card[] = [];
    for (let k = 0; k < 13; k += 1) {
      const x = s * 13 + k;
      if (!out.has(x) && !hand.includes(x)) r.push(x);
    }
    return r;
  };
  const dbl = (x: Card) => (st.doubled.some((d) => d.card === x) ? 2 : 1);
  const pen = (x: Card) => penaltyOf(contract, x) * dbl(x);
  const hard = level === 'hard';

  // البداية: أصغر ورقة بشكل فيه ورق أكبر كثير برّه (ما راح تاكل)
  if (!st.trick.length) {
    let best = legal[0];
    let bestScore = -Infinity;
    legal.forEach((x) => {
      const s = suitOf(x);
      const others = unseenOf(s);
      const higher = others.filter((o) => powerOf(o) > powerOf(x)).length;
      const lower = others.filter((o) => powerOf(o) < powerOf(x)).length;
      let score = higher * 2 - lower * 0.7 - powerOf(x) * 0.15;
      // لا تفتح بورقة عليها عقوبة
      score -= pen(x) / 5;
      // بالبنات: لا تفتح شكل بنته عندك وهي مكشوفة
      if (contract === 'queens' && hand.some((h) => isQueen(h) && suitOf(h) === s) && !isQueen(x)) score -= hard ? 1.5 : 0;
      // قصّر الشكل القصير عشان تفضى منه وترمي فيه
      if (hard) score += (4 - bySuit(hand, s).length) * 0.4;
      if (higher === 0) score -= 6;
      if (score > bestScore) {
        bestScore = score;
        best = x;
      }
    });
    return best;
  }

  const led = suitOf(st.trick[0].card);
  let winner = st.trick[0];
  st.trick.forEach((p) => {
    if (suitOf(p.card) === led && powerOf(p.card) > powerOf(winner.card)) winner = p;
  });
  const last = st.trick.length === 3;
  const partnerWinning = st.teams && winner.seat === partnerOf(st, seat);
  const trickPen = contract === 'ltoosh' ? 15 : st.trick.reduce((s, p) => s + pen(p.card), 0);
  const following = legal.every((x) => suitOf(x) === led);

  if (following) {
    const below = legal.filter((x) => powerOf(x) < powerOf(winner.card));
    const safe = legal.filter((x) => pen(x) === 0);
    // آخر واحد والأكلة نظيفة: كُلها بأكبر ورقة نظيفة (تتخلص من الكبار ببلاش)
    if (last && trickPen === 0 && contract !== 'ltoosh' && safe.length && (hard || level === 'mid')) {
      return safe.reduce((a, b) => (powerOf(b) > powerOf(a) ? b : a));
    }
    if (below.length) {
      // تحت الماكل: ارمِ العقوبة (الملك تحت الآص، البنت تحت الشايب) إلا لو الماكل شريكك
      const penal = below.filter((x) => pen(x) > 0);
      if (penal.length && !partnerWinning) return penal.reduce((a, b) => (pen(b) > pen(a) || (pen(b) === pen(a) && powerOf(b) > powerOf(a)) ? b : a));
      const pool = partnerWinning && below.some((x) => pen(x) === 0) ? below.filter((x) => pen(x) === 0) : below;
      return pool.reduce((a, b) => (powerOf(b) > powerOf(a) ? b : a));
    }
    // لازم تاكل: كُل بأكبر ورقة نظيفة، ولو كلها عقوبة فأصغرها
    if (safe.length) {
      // لو مو آخر واحد، فيه أمل غيرك ياكل فوقك: العب أصغر وحدة
      if (!last && hard) return safe.reduce((a, b) => (powerOf(b) < powerOf(a) ? b : a));
      return safe.reduce((a, b) => (powerOf(b) > powerOf(a) ? b : a));
    }
    return legal.reduce((a, b) => (pen(b) < pen(a) ? b : a));
  }

  // ما عندك من الشكل: ارمِ أخطر ورقة (العقوبة أول، وبعدها الكبار)، إلا لو الماكل شريكك
  const danger = (x: Card) => {
    let d = pen(x) * 3 + powerOf(x);
    // بالبنات: الآص والشايب بشكل فيه بنت برّه خطيرين
    if (contract === 'queens' && powerOf(x) >= 13) {
      const qOut = card(12, suitOf(x));
      if (!out.has(qOut) && !hand.includes(qOut)) d += 8;
    }
    // بالملك: الآص الكبة خطير
    if (contract === 'king' && x === card(1, HEART)) d += 20;
    return d;
  };
  if (partnerWinning) {
    const clean = legal.filter((x) => pen(x) === 0);
    if (clean.length) return clean.reduce((a, b) => (powerOf(b) > powerOf(a) ? b : a));
  }
  return legal.reduce((a, b) => (danger(b) > danger(a) ? b : a));
}

/* ------------------------------------------------------------------ التركس */

function trixPlay(st: GameState, seat: number, legal: Card[], level: BotLevel, rand: () => number): Card {
  const hand = st.hands[seat];
  let best = legal[0];
  let bestScore = -Infinity;
  legal.forEach((x) => {
    const s = suitOf(x);
    const p = powerOf(x);
    const mine = bySuit(hand, s).filter((h) => h !== x);
    let score: number;
    if (p === 11) {
      // ولد: يفتح الشكل للكل، فاحسب كم ورقة لي فيه
      score = mine.length * 1.5 - (mine.length ? 0 : 3);
    } else {
      const down = p < 11;
      const beyond = mine.filter((h) => (down ? powerOf(h) < p : powerOf(h) > p));
      const next = down ? p - 1 : p + 1;
      const haveNext = mine.some((h) => powerOf(h) === next);
      score = beyond.length * 2 + (haveNext ? 1.5 : -1);
    }
    if (level !== 'hard') score += (rand() - 0.5) * (level === 'easy' ? 6 : 2);
    if (score > bestScore) {
      bestScore = score;
      best = x;
    }
  });
  return best;
}

/* ------------------------------------------------------------------ الحركة */

/** حركة الكمبيوتر الجاية (أو null لو مو دوره) */
export function botAct(st: GameState, seat: number, level: BotLevel = st.botLevel ?? 'hard', rand: () => number = Math.random): Action | null {
  if (st.phase === 'choose') return seat === ownerOf(st) ? { t: 'choose', contract: chooseContract(st, seat, level, rand) } : null;
  if (st.phase === 'double') return st.doubleQueue[0] === seat ? { t: 'double', cards: chooseDouble(st, seat, level, rand) } : null;
  if (st.phase !== 'play' || st.turn !== seat) return null;
  const legal = legalPlays(st, seat);
  if (!legal.length) return st.contract === 'trix' ? { t: 'pass' } : null;
  if (legal.length === 1) return { t: 'play', card: legal[0] };
  if (rand() < SKILL[level].blunder) return { t: 'play', card: legal[Math.floor(rand() * legal.length)] };
  const c = st.contract === 'trix' ? trixPlay(st, seat, legal, level, rand) : trickPlay(st, seat, legal, level);
  return { t: 'play', card: c };
}

/** يلعب عن الكمبيوتر لين يجي دور إنسان (أو تخلص الأكلة). للتجربة وضد الكمبيوتر. */
export function runBots(st: GameState, isBot: (seat: number) => boolean, rand: () => number = Math.random, max = 400): GameState {
  let cur = st;
  for (let i = 0; i < max; i += 1) {
    if (cur.phase === 'dealEnd' || cur.phase === 'over') return cur;
    const seat = cur.phase === 'choose' ? ownerOf(cur) : cur.phase === 'double' ? cur.doubleQueue[0] : cur.turn;
    if (!isBot(seat)) return cur;
    const a = botAct(cur, seat, cur.botLevel ?? 'hard', rand);
    if (!a) return cur;
    const next = apply(cur, seat, a);
    if (typeof next === 'string') throw new Error(`bot ${seat}: ${next} ${JSON.stringify(a)}`);
    cur = next;
  }
  return cur;
}

export { CONTRACTS };
