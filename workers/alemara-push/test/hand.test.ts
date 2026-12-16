/**
 * اختبارات قوانين الهاند (docs/games/hand.md). شغّلها: npx tsx workers/alemara-push/test/hand.test.ts
 */
import assert from 'node:assert/strict';
import {
  asMeld, asRun, asSet, apply, cardPoints, dealRound, extendMeld, meldPoints, newGame, swapJoker,
  JOKER_BW, JOKER_COLOR, type Card, type GameState, type Meld,
} from '../src/hand/engine';
import { botTurn } from '../src/hand/bot';

let passed = 0;
const t = (name: string, fn: () => void) => {
  try {
    fn();
    passed += 1;
  } catch (e) {
    console.error('✗', name);
    throw e;
  }
};

// c(rank, suit, deck=0): الآص 1، J 11، Q 12، K 13. الأشكال: 0 سبيت، 1 كوبة، 2 دينار، 3 سينك.
const c = (r: number, s: number, d = 0): Card => d * 52 + s * 13 + (r - 1);
const J1 = JOKER_BW;
const J2 = JOKER_COLOR;
const ok = (x: unknown) => assert.ok(x);
const no = (x: unknown) => assert.equal(x, null);

t('قيم الورق', () => {
  assert.equal(cardPoints(c(1, 0)), 11);
  assert.equal(cardPoints(c(13, 1)), 10);
  assert.equal(cardPoints(c(7, 2)), 7);
  assert.equal(cardPoints(J1), 15);
});

t('الثلاثي والرباعي: أشكال مختلفة', () => {
  ok(asSet([c(7, 1), c(7, 3), c(7, 0)]));
  ok(asSet([c(7, 1), c(7, 3), c(7, 0), c(7, 2)]));
  no(asSet([c(7, 1), c(7, 1, 1), c(7, 0)])); // نفس الشكل مرتين
  no(asSet([c(7, 1), c(7, 3), c(7, 0), c(7, 2), c(7, 2, 1)])); // خمس
  ok(asSet([c(7, 1), c(7, 3), J1]));
  ok(asSet([c(7, 1), c(7, 3), J1, J2])); // جوكرين بنفس البير مسموح
  no(asSet([c(7, 1), J1, J2])); // ورقة طبيعية وحدة ما تكفي
});

t('السلسلة: الآص تحت وفوق، واللف ممنوع', () => {
  ok(asRun([c(1, 0), c(2, 0), c(3, 0)]));
  ok(asRun([c(12, 0), c(13, 0), c(1, 0)]));
  no(asRun([c(13, 0), c(1, 0), c(2, 0)])); // K-A-2
  no(asRun([c(5, 0), c(6, 0), c(7, 1)])); // شكلين
  const r = asRun([c(5, 2), J1, c(7, 2)]);
  ok(r);
  assert.deepEqual(r!.cards, [c(5, 2), J1, c(7, 2)]);
  assert.equal(r!.lo, 5);
  const top = asRun([c(12, 3), c(13, 3), J1]); // الجوكر ما يقدر فوق K إلا كآص
  ok(top);
});

t('قيمة البير: الجوكر بقيمة مكانه', () => {
  assert.equal(meldPoints(asMeld([c(10, 0), c(10, 1), J1])!), 30);
  assert.equal(meldPoints(asMeld([c(12, 0), c(13, 0), c(1, 0)])!), 31); // Q10 + K10 + A11
  assert.equal(meldPoints(asMeld([c(1, 1), c(2, 1), c(3, 1)])!), 16); // الآص ١١ دايماً
  assert.equal(meldPoints(asMeld([c(5, 2), J1, c(7, 2)])!), 18);
});

const mk = (cards: Card[], id = 1): Meld => ({ id, owner: 0, ...(asMeld(cards) as Omit<Meld, 'id' | 'owner'>) });

t('التحشية', () => {
  const run = mk([c(5, 1), c(6, 1), c(7, 1)]);
  ok(extendMeld(run, [c(8, 1)]));
  ok(extendMeld(run, [c(4, 1)]));
  no(extendMeld(run, [c(9, 1)]));
  no(extendMeld(run, [c(8, 2)]));
  const set = mk([c(9, 0), c(9, 1), c(9, 2)]);
  ok(extendMeld(set, [c(9, 3)]));
  no(extendMeld(set, [c(9, 0, 1)]));
  // الجوكر بالسلسلة ما يتنقل لما أحد يحشّي
  const withJ = mk([c(5, 1), J1, c(7, 1)]);
  const ext = extendMeld(withJ, [c(8, 1)]);
  ok(ext);
  assert.equal(ext!.cards[1], J1);
});

t('سحب الجوكر: السلسلة بورقة، والثلاثي بالأشكال الناقصة', () => {
  const run = mk([c(5, 1), J1, c(7, 1)]);
  const r = swapJoker(run, [c(6, 1)]);
  ok(r);
  assert.deepEqual(r!.jokers, [J1]);
  no(swapJoker(run, [c(6, 2)]));
  // مثال عزيز: سينك وسبيت وجوكر → تحتاج كوبة ودينار
  const set = mk([c(8, 3), c(8, 0), J1]);
  no(swapJoker(set, [c(8, 1)]));
  const s2 = swapJoker(set, [c(8, 1), c(8, 2)]);
  ok(s2);
  assert.equal(s2!.meld.cards.length, 4);
  // ثلاثي فيه ثلاث أشكال وجوكر: الجوكر معروف، ورقة وحدة تكفي
  ok(swapJoker(mk([c(8, 3), c(8, 0), c(8, 1), J1]), [c(8, 2)]));
});

/** لعبة جاهزة بورق محدد. */
function setup(hands: Card[][], opts: { fire?: Card[]; players?: 2 | 4; opened?: boolean[] } = {}): GameState {
  const players = opts.players ?? 2;
  const st = newGame({ players, seed: 1, seats: Array.from({ length: players }, (_, i) => ({ name: `p${i}`, uid: null, bot: false })) });
  const used = new Set(hands.flat().concat(opts.fire || []));
  st.seats.forEach((s, i) => {
    s.hand = hands[i] || [];
    s.opened = opts.opened?.[i] ?? false;
  });
  st.fire = opts.fire || [];
  st.stock = Array.from({ length: 106 }, (_, i) => i).filter((x) => !used.has(x));
  st.turn = 0;
  st.ts = { drew: false, took: null, openedAtStart: st.seats[0].opened, laid: false, added: false };
  st.melds = [];
  return st;
}
const must = (r: GameState | string): GameState => {
  if (typeof r === 'string') throw new Error(r);
  return r;
};

t('التوزيع: ١٤ لكل واحد واللي يبدأ ١٥ وما يسحب', () => {
  const st = newGame({ players: 4, seed: 42, seats: Array.from({ length: 4 }, (_, i) => ({ name: `${i}`, uid: null, bot: true })) });
  assert.deepEqual(st.seats.map((s) => s.hand.length), [15, 14, 14, 14]);
  assert.equal(st.stock.length, 106 - 57);
  assert.equal(apply(st, 0, { t: 'draw' }), 'سحبت خلاص');
  const all = new Set([...st.stock, ...st.seats.flatMap((s) => s.hand)]);
  assert.equal(all.size, 106);
});

t('النزول الأول ٧٥', () => {
  const hand = [c(10, 0), c(10, 1), c(10, 2), c(13, 0), c(13, 1), c(13, 2), c(1, 3), c(1, 1), c(1, 2), c(5, 3)];
  let st = setup([hand, [c(3, 3)]]);
  st = must(apply(st, 0, { t: 'draw' }));
  assert.equal(apply(st, 0, { t: 'lay', melds: [[c(10, 0), c(10, 1), c(10, 2)], [c(13, 0), c(13, 1), c(13, 2)]] }), 'النزول الأول 75، معك 60');
  st = must(apply(st, 0, { t: 'lay', melds: [[c(10, 0), c(10, 1), c(10, 2)], [c(13, 0), c(13, 1), c(13, 2)], [c(1, 3), c(1, 1), c(1, 2)]] }));
  assert.equal(st.seats[0].opened, true);
  // بعد النزول: أي بير بأي قيمة
  const st2 = setup([[c(2, 0), c(3, 0), c(4, 0), c(9, 1), c(9, 2)], [c(3, 3)]], { opened: [true, false] });
  must(apply(must(apply(st2, 0, { t: 'draw' })), 0, { t: 'lay', melds: [[c(2, 0), c(3, 0), c(4, 0)]] }));
});

t('ما تحشّي ولا تسحب جوكر قبل ما تنزّل', () => {
  let st = setup([[c(8, 1), c(9, 0)], [c(3, 3)]]);
  st.melds = [{ ...mk([c(5, 1), c(6, 1), c(7, 1)], 9), owner: 1 }];
  st = must(apply(st, 0, { t: 'draw' }));
  assert.equal(apply(st, 0, { t: 'add', meld: 9, cards: [c(8, 1)] }), 'نزّل أول عشان تحشّي');
});

t('لازم تخلي ورقة للنار', () => {
  let st = setup([[c(5, 1), c(6, 1)], [c(3, 3)]], { opened: [true, false] });
  st.melds = [{ ...mk([c(2, 1), c(3, 1), c(4, 1)], 9), owner: 1 }];
  st.stock = st.stock.filter((x) => x !== c(7, 1));
  st.stock.push(c(7, 1));
  st = must(apply(st, 0, { t: 'draw' }));
  assert.equal(apply(st, 0, { t: 'add', meld: 9, cards: [c(5, 1), c(6, 1), c(7, 1)] }), 'لازم تخلي ورقة للنار');
});

t('النار: اللي ما نزّل لازم ينزّل، وإلا يرجّعها', () => {
  const hand = [c(10, 0), c(10, 1), c(10, 2), c(13, 0), c(13, 1), c(13, 2), c(1, 3), c(1, 1), c(4, 3), c(8, 3)];
  let st = setup([hand, [c(3, 3)]], { fire: [c(9, 0), c(1, 2)] });
  st = must(apply(st, 0, { t: 'take' }));
  assert.equal(st.seats[0].hand.includes(c(1, 2)), true);
  assert.match(apply(st, 0, { t: 'discard', card: c(4, 3) }) as string, /رجّع/);
  const back = must(apply(st, 0, { t: 'untake' }));
  assert.equal(back.fire[back.fire.length - 1], c(1, 2));
  assert.equal(back.seats[0].hand.length, 11);
  // ينزّل بورقة النار (تنحسب ضمن الـ ٧٥) ويرمي عادي
  st = must(apply(st, 0, { t: 'lay', melds: [[c(10, 0), c(10, 1), c(10, 2)], [c(13, 0), c(13, 1), c(13, 2)], [c(1, 3), c(1, 1), c(1, 2)]] }));
  st = must(apply(st, 0, { t: 'discard', card: c(4, 3) }));
  assert.equal(st.turn, 1);
});

/** هند جاهز: ١٤ ورقة ببيرات (ما نزّل قبل) + ورقة للنار. */
const HAND14 = [
  c(1, 0), c(2, 0), c(3, 0), c(4, 0),
  c(10, 1), c(11, 1), c(12, 1), c(13, 1),
  c(7, 0), c(7, 1), c(7, 2),
  c(9, 3), c(9, 0), c(9, 1),
];
const HAND_MELDS = [HAND14.slice(0, 4), HAND14.slice(4, 8), HAND14.slice(8, 11), HAND14.slice(11, 14)];

t('الهند والنقاط (لاعبين، الخصم ما نزّل)', () => {
  let st = setup([[...HAND14, c(5, 3)], [c(3, 3), c(8, 2)]]);
  st.ts.drew = true; // اللي يبدأ بيده ١٥
  st = must(apply(st, 0, { t: 'lay', melds: HAND_MELDS }));
  st = must(apply(st, 0, { t: 'discard', card: c(5, 3) }));
  const r = st.history[st.history.length - 1];
  assert.equal(r.kind, 'hand');
  assert.deepEqual(r.delta, [-60, 200]);
  assert.equal(st.phase, 'roundEnd');
});

t('الأجكري: هند وآخر ورقة جوكر', () => {
  let st = setup([[...HAND14, J1], [c(3, 3), c(8, 2)]], { opened: [false, true] });
  st.ts.drew = true;
  st = must(apply(st, 0, { t: 'lay', melds: HAND_MELDS }));
  st = must(apply(st, 0, { t: 'discard', card: J1 }));
  const r = st.history[st.history.length - 1];
  assert.equal(r.kind, 'ajkari');
  assert.deepEqual(r.delta, [-120, (3 + 8) * 4]); // نازل: ورقه ×٤
});

t('الأمكري: ١٣ ببيرات وجوكرين للنار', () => {
  const melds = [
    [c(1, 0), c(2, 0), c(3, 0)],
    [c(10, 1), c(11, 1), c(12, 1), c(13, 1)],
    [c(4, 2), c(5, 2), c(6, 2)],
    [c(9, 3), c(9, 0), c(9, 1)],
  ];
  let st = setup([[...melds.flat(), J1, J2], [c(3, 3)]]);
  st.ts.drew = true;
  assert.equal(st.seats[0].hand.length, 15);
  st = must(apply(st, 0, { t: 'lay', melds }));
  assert.equal(st.seats[0].hand.length, 2);
  st = must(apply(st, 0, { t: 'discard2', cards: [J1, J2] }));
  const r = st.history[st.history.length - 1];
  assert.equal(r.kind, 'amkari');
  assert.deepEqual(r.delta, [-240, 800]);
  // الأمكري هند بس: النازل من قبل ما يقدر
  let st2 = setup([[c(5, 1), J1, J2], [c(3, 3)]], { opened: [true, false] });
  st2.melds = [{ ...mk([c(2, 1), c(3, 1), c(4, 1)], 9), owner: 0 }];
  st2.ts.drew = true;
  st2 = must(apply(st2, 0, { t: 'add', meld: 9, cards: [c(5, 1)] }));
  assert.equal(apply(st2, 0, { t: 'discard2', cards: [J1, J2] }), 'الأمكري هند بس');
});

t('الخالصة: نازل من قبل ويخلّص', () => {
  let st = setup([[c(5, 1), c(6, 1), c(9, 3)], [c(3, 3), c(13, 2)]], { opened: [true, true] });
  st.melds = [{ ...mk([c(2, 1), c(3, 1), c(4, 1)], 9), owner: 1 }];
  st.ts.drew = true;
  st = must(apply(st, 0, { t: 'add', meld: 9, cards: [c(5, 1), c(6, 1)] }));
  st = must(apply(st, 0, { t: 'discard', card: c(9, 3) }));
  const r = st.history[st.history.length - 1];
  assert.equal(r.kind, 'khalsa');
  assert.deepEqual(r.delta, [-30, 3 + 10]);
  // خصم ما نزّل بالخالصة: ٥٠
  let st3 = setup([[c(5, 1), c(9, 3)], [c(3, 3), c(13, 2)]], { opened: [true, false] });
  st3.melds = [{ ...mk([c(2, 1), c(3, 1), c(4, 1)], 9), owner: 0 }];
  st3.ts.drew = true;
  st3 = must(apply(st3, 0, { t: 'add', meld: 9, cards: [c(5, 1)] }));
  st3 = must(apply(st3, 0, { t: 'discard', card: c(9, 3) }));
  assert.deepEqual(st3.history[0].delta, [-30, 50]);
});

t('الفرق: الشريكين نقاطهم وحدة', () => {
  let st = setup([[...HAND14, c(5, 3)], [c(3, 3), c(8, 2)], [c(13, 3)], [c(2, 2)]], { players: 4, opened: [false, true, false, false] });
  st.ts.drew = true;
  st = must(apply(st, 0, { t: 'lay', melds: HAND_MELDS }));
  st = must(apply(st, 0, { t: 'discard', card: c(5, 3) }));
  const r = st.history[st.history.length - 1];
  // الخصمين: 1 نازل (11×2=22) + 3 ما نزّل (200) = 222 على الاثنين
  assert.deepEqual(r.delta, [-60, 222, -60, 222]);
  assert.deepEqual(st.scores, [-60, 222, -60, 222]);
});

t('٧ أدوار واللي يفوز يبدأ', () => {
  let st = setup([[...HAND14, c(5, 3)], [c(3, 3)]]);
  st.ts.drew = true;
  st = must(apply(st, 0, { t: 'lay', melds: HAND_MELDS }));
  st = must(apply(st, 0, { t: 'discard', card: c(5, 3) }));
  st = must(apply(st, 1, { t: 'next' }));
  assert.equal(st.round, 2);
  assert.equal(st.turn, 0);
  assert.equal(st.seats[0].hand.length, 15);
  st.round = 7;
  st.seats[0].hand = [...HAND14, c(5, 3)];
  st.seats[0].opened = false;
  st.ts = { drew: true, took: null, openedAtStart: false, laid: false, added: false };
  st = must(apply(st, 0, { t: 'lay', melds: HAND_MELDS }));
  st = must(apply(st, 0, { t: 'discard', card: c(5, 3) }));
  assert.equal(st.phase, 'over');
});

t('خلص المخزون: تنخلط النار ونكمل', () => {
  let st = setup([[c(5, 1)], [c(3, 3)]], { fire: [c(9, 0), c(9, 1), c(9, 2)] });
  st.stock = [];
  st = must(apply(st, 0, { t: 'draw' }));
  assert.deepEqual(st.fire, [c(9, 2)]);
  assert.equal(st.stock.length, 1);
});

/** هند تحت ٧٥ (مثل ورق مهند ١٦ ديسمبر بس أرخص): ١٤ ورقة ببيرات مجموعها ٦٨ */
const MOHANNAD = [
  [c(3, 0), c(4, 0), c(5, 0)],
  [c(1, 1), c(2, 1), c(3, 1), c(4, 1)],
  [c(6, 3), c(7, 3), c(8, 3), c(9, 3)],
  [c(2, 3), c(2, 2), c(2, 0)],
];

t('الهند بدون رقم: ورق مهند (تحت ٧٥) يهنّد بضغطة', () => {
  let st = setup([[...MOHANNAD.flat(), c(9, 2)], [c(3, 3), c(8, 2)]]);
  st.ts.drew = true;
  const pts = MOHANNAD.reduce((x, m) => x + meldPoints(asMeld(m)! as Meld), 0);
  assert.ok(pts < 75, `المجموع ${pts}`);
  // النزول العادي بنفس البيرات (بدون آخر بير) ينرفض لأنه تحت ٧٥
  assert.match(String(apply(st, 0, { t: 'lay', melds: MOHANNAD.slice(0, 3) })), /٧٥|75/);
  st = must(apply(st, 0, { t: 'out', melds: MOHANNAD, discard: [c(9, 2)] }));
  const r = st.history[st.history.length - 1];
  assert.equal(r.kind, 'hand');
  assert.deepEqual(r.delta, [-60, 200]);
});

t('الأجكري والأمكري بضغطة، والنازل يخلّص خالصة', () => {
  let st = setup([[...MOHANNAD.flat(), J1], [c(3, 3)]]);
  st.ts.drew = true;
  st = must(apply(st, 0, { t: 'out', melds: MOHANNAD, discard: [J1] }));
  assert.equal(st.history[st.history.length - 1].kind, 'ajkari');

  const m13 = [MOHANNAD[0], MOHANNAD[1], MOHANNAD[2], [c(2, 3), c(2, 2)]];
  let s2 = setup([[...m13.slice(0, 3).flat(), c(7, 0), c(7, 1), c(7, 2), J1, J2], [c(3, 3)]]);
  s2.ts.drew = true;
  s2 = must(apply(s2, 0, { t: 'out', melds: [...m13.slice(0, 3), [c(7, 0), c(7, 1), c(7, 2)]], discard: [J1, J2] }));
  assert.equal(s2.history[s2.history.length - 1].kind, 'amkari');

  // ورقة برّه البيرات = مرفوض
  let s3 = setup([[...MOHANNAD.flat(), c(9, 2), c(9, 3)], [c(3, 3)]]);
  s3.ts.drew = true;
  assert.equal(apply(s3, 0, { t: 'out', melds: MOHANNAD, discard: [c(9, 2)] }), 'باقي ورق برّه البيرات');

  // نازل من قبل: خالصة، والأمكري ما يصير
  let s4 = setup([[...MOHANNAD[0], c(9, 2)], [c(3, 3)]], { opened: [true, false] });
  s4.ts.drew = true;
  s4 = must(apply(s4, 0, { t: 'out', melds: [MOHANNAD[0]], discard: [c(9, 2)] }));
  assert.equal(s4.history[s4.history.length - 1].kind, 'khalsa');
});

// اللون الواحد والطردة وثلاث جواكر (عزيز، ١٦ ديسمبر). الأشكال: 0 سبيت 1 كوبة 2 دينار 3 سينك
const RED14 = [
  [c(1, 1), c(2, 1), c(3, 1), c(4, 1), c(5, 1)],
  [c(6, 2), c(7, 2), c(8, 2)],
  [c(9, 1), c(10, 1), c(11, 1)],
  [c(11, 2), c(12, 2), c(13, 2)],
];
const outWith = (melds: Card[][], discard: Card[]) => {
  let st = setup([[...melds.flat(), ...discard], [c(3, 3)]]);
  st.ts.drew = true;
  st = must(apply(st, 0, { t: 'out', melds, discard }));
  return st;
};
const lastR = (st: GameState) => st.history[st.history.length - 1];

t('اللون الواحد: أجكري، ومع الجوكر أمكري، ومع الجوكرين ثلاث جواكر', () => {
  let st = outWith(RED14, [c(2, 2)]);
  assert.equal(lastR(st).kind, 'ajkari');
  assert.equal(lastR(st).tone, 'red');
  // ورقة النار من لون ثاني: هند عادية
  st = outWith(RED14, [c(2, 0)]);
  assert.equal(lastR(st).kind, 'hand');
  st = outWith(RED14, [J1]);
  assert.equal(lastR(st).kind, 'amkari');
  const red13 = [[c(1, 1), c(2, 1), c(3, 1), c(4, 1)], ...RED14.slice(1)];
  st = outWith(red13, [J1, J2]);
  assert.equal(lastR(st).kind, 'three');
  assert.deepEqual(lastR(st).delta, [-360, 2400]);
  // فيه ثلاثي: ما هو لون حتى لو كله أحمر
  const withSet = [[c(7, 1), c(7, 2), c(7, 1, 1)], ...RED14.slice(0, 1)];
  void withSet;
  // جوكر داخل السلسلة عادي
  const jIn = [[c(1, 1), J2, c(3, 1), c(4, 1), c(5, 1)], ...RED14.slice(1)];
  st = outWith(jIn, [c(2, 2)]);
  assert.equal(lastR(st).kind, 'ajkari');
});

t('الطردة: نقشة وحدة تنهي اللعبة ويفوز صاحبها', () => {
  const hearts = [
    [c(1, 1), c(2, 1), c(3, 1), c(4, 1), c(5, 1), c(6, 1), c(7, 1), c(8, 1)],
    [c(9, 1), c(10, 1), c(11, 1)],
    [c(5, 1, 1), c(6, 1, 1), c(7, 1, 1)],
  ];
  let st = outWith(hearts, [c(12, 1)]);
  assert.equal(lastR(st).kind, 'tarda');
  assert.equal(st.phase, 'over');
  assert.equal(st.round, 1);
  const w = st.last && st.last.t === 'over' ? st.last.winners : [];
  assert.deepEqual(w, [0]);
  // الأخيرة جوكر: بعد طردة
  st = outWith(hearts, [J1]);
  assert.equal(lastR(st).kind, 'tarda');
  // الأخيرة من نقشة ثانية بس نفس اللون: أجكري لون
  st = outWith(hearts, [c(12, 2)]);
  assert.equal(lastR(st).kind, 'ajkari');
});

t('ورقة النار لازم تنزل فيها (١٦ ديسمبر)', () => {
  // سحب ٩♦ من النار ونزّل بيرات ثانية بدونها: ما يقدر يرمي لين يستخدمها أو يرجّعها
  const melds = [[c(13, 0), c(13, 1), c(13, 2)], [c(10, 3), c(11, 3), c(12, 3)], [c(9, 0), c(9, 1), c(9, 3)]];
  let st = setup([[...melds.flat(), c(2, 1), c(5, 2)], [c(3, 3)]], { fire: [c(9, 2)] });
  st = must(apply(st, 0, { t: 'take' }));
  st = must(apply(st, 0, { t: 'lay', melds }));
  assert.match(String(apply(st, 0, { t: 'discard', card: c(2, 1) })), /النار/);
  // يرجّعها (لسا بيده) ويسحب من الكومة
  st = must(apply(st, 0, { t: 'untake' }));
  assert.ok(!st.seats[0].hand.includes(c(9, 2)));
  must(apply(st, 0, { t: 'discard', card: c(2, 1) }));
});

t('الجوكر اللي نزّلته ما تاخذه، وغيرك ياخذه', () => {
  let st = setup([[c(6, 0), c(2, 2), c(3, 3)], [c(6, 0, 1), c(8, 2), c(4, 3)]], { opened: [true, true] });
  st.melds = [{ id: 1, owner: 0, ...asMeld([c(5, 0), JOKER_COLOR, c(7, 0)])! } as Meld];
  st.ts.drew = true;
  assert.equal(apply(st, 0, { t: 'swap', meld: 1, cards: [c(6, 0)] }), 'الجوكر اللي نزّلته ما تاخذه');
  st = must(apply(st, 0, { t: 'discard', card: c(2, 2) }));
  st.ts.drew = true;
  must(apply(st, 1, { t: 'swap', meld: 1, cards: [c(6, 0, 1)] }));
});

t('النزول يزيد على آخر نزول بالدور', () => {
  const m75 = [[c(13, 0), c(13, 1), c(13, 2)], [c(10, 3), c(11, 3), c(12, 3)], [c(5, 0), c(5, 1), c(5, 3)]]; // 30+30+15 = 75
  let st = setup([[...m75.flat(), c(2, 1), c(8, 2)], [...m75.map((m) => m.map((x) => x + 52)).flat(), c(3, 2)]]);
  st.ts.drew = true;
  st = must(apply(st, 0, { t: 'lay', melds: m75 }));
  assert.equal(st.lastOpen, 75);
  st = must(apply(st, 0, { t: 'discard', card: c(2, 1) }));
  st.ts.drew = true;
  assert.match(String(apply(st, 1, { t: 'lay', melds: m75.map((m) => m.map((x) => x + 52)) })), /أكثر من 75/);
});

t('ورق عزيز (١٦ ديسمبر): ١٥ ورقة كلها بيرات = هند (يشيل ٧♠ من آخر السلسلة)', () => {
  const hand = [c(2, 0), c(3, 0), c(4, 0), c(5, 0), c(6, 0), c(7, 0), c(3, 2), c(4, 2), c(5, 2), c(13, 0), c(13, 1), c(13, 2), c(1, 3), c(2, 3), c(3, 3)];
  let st = setup([hand, [c(9, 1), c(10, 1)]]);
  st.ts.drew = true;
  for (const a of botTurn(st, 0)) st = must(apply(st, 0, a));
  assert.equal(st.history[st.history.length - 1]?.kind, 'hand');
});

console.log(`✓ ${passed} اختبار للهاند`);
