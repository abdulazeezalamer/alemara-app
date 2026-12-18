/**
 * اختبارات قوانين التركس (docs/games/trix.md). شغّلها: npx tsx workers/alemara-push/test/trix.test.ts
 */
import assert from 'node:assert/strict';
import {
  apply, card, clone, dealDelta, DIAMOND, HEART, KING_HEARTS, legalPlays, newGame, ownerOf, powerOf, shownScores,
  SPADE, CLUB, trixFits, winners, type Action, type GameState,
} from '../src/trix/engine';
import { botAct, runBots } from '../src/trix/bot';
import { rng } from '../src/hand/engine';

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
const seats = [0, 1, 2, 3].map((i) => ({ name: `p${i}`, uid: null, bot: true }));
const game = (teams = false, seed = 7) => newGame({ seats, seed, teams, firstOwner: 0 });
const act = (st: GameState, seat: number, a: Action) => {
  const r = apply(st, seat, a);
  if (typeof r === 'string') throw new Error(r);
  return r;
};
/** حالة جاهزة بأيدي معروفة */
const rig = (contract: GameState['contract'], hands: number[][], extra: Partial<GameState> = {}): GameState => {
  const st = clone(game());
  st.phase = 'play';
  st.contract = contract;
  st.hands = hands;
  st.turn = 0;
  st.used[0] = [contract!];
  return Object.assign(st, extra);
};

t('التوزيع: ١٣ لكل واحد ودست كامل', () => {
  const st = game();
  assert.equal(st.hands.flat().length, 52);
  assert.equal(new Set(st.hands.flat()).size, 52);
  st.hands.forEach((h) => assert.equal(h.length, 13));
  assert.equal(st.phase, 'choose');
  assert.equal(ownerOf(st), 0);
});

t('صاحب المملكة بس يختار، وكل أكلة مرة', () => {
  const st = game();
  assert.equal(typeof apply(st, 1, { t: 'choose', contract: 'trix' }), 'string');
  const s2 = act(st, 0, { t: 'choose', contract: 'ltoosh' });
  assert.equal(s2.phase, 'play');
  assert.deepEqual(s2.used[0], ['ltoosh']);
});

t('لازم تلحق الشكل', () => {
  const st = rig('ltoosh', [[card(5, SPADE), card(9, HEART)], [card(3, SPADE), card(2, HEART)], [card(4, CLUB)], [card(6, CLUB)]]);
  const s1 = act(st, 0, { t: 'play', card: card(5, SPADE) });
  assert.deepEqual(legalPlays(s1, 1), [card(3, SPADE)]);
  assert.equal(typeof apply(s1, 1, { t: 'play', card: card(2, HEART) }), 'string');
});

t('أكبر ورقة من الشكل تاكل، والآص أكبر شي', () => {
  let st = rig('ltoosh', [[card(5, SPADE)], [card(1, SPADE)], [card(13, SPADE)], [card(13, HEART)]]);
  st = act(st, 0, { t: 'play', card: card(5, SPADE) });
  st = act(st, 1, { t: 'play', card: card(1, SPADE) });
  st = act(st, 2, { t: 'play', card: card(13, SPADE) });
  st = act(st, 3, { t: 'play', card: card(13, HEART) });
  assert.equal(st.lastTrick?.winner, 1);
  assert.equal(powerOf(card(1, SPADE)), 14);
});

t('الملك: ما تفتح كوبة إلا لو ما عندك غيرها', () => {
  const st = rig('king', [[card(5, HEART), card(3, CLUB)], [], [], []]);
  assert.deepEqual(legalPlays(st, 0), [card(3, CLUB)]);
  const only = rig('king', [[card(5, HEART)], [], [], []]);
  assert.deepEqual(legalPlays(only, 0), [card(5, HEART)]);
});

t('الملك: ما عندك الشكل ومعك الملك = لازم ترميه', () => {
  let st = rig('king', [[card(5, SPADE)], [KING_HEARTS, card(2, CLUB)], [card(9, SPADE)], [card(3, SPADE)]]);
  st = act(st, 0, { t: 'play', card: card(5, SPADE) });
  assert.deepEqual(legalPlays(st, 1), [KING_HEARTS]);
});

t('الملك: −٧٥ على اللي ياكله والأكلة تخلص على طول', () => {
  let st = rig('king', [[card(5, SPADE), card(2, SPADE)], [KING_HEARTS, card(2, CLUB)], [card(9, SPADE), card(3, CLUB)], [card(3, SPADE), card(4, CLUB)]]);
  st = act(st, 0, { t: 'play', card: card(5, SPADE) });
  st = act(st, 1, { t: 'play', card: KING_HEARTS });
  st = act(st, 2, { t: 'play', card: card(9, SPADE) });
  st = act(st, 3, { t: 'play', card: card(3, SPADE) });
  assert.equal(st.phase, 'dealEnd');
  assert.deepEqual(st.history[0].delta, [0, 0, -75, 0]);
});

t('الدبل بالملك: −١٥٠ على الماكل و+٧٥ للمدبّل', () => {
  const st = rig('king', [[], [], [], []], { doubled: [{ card: KING_HEARTS, seat: 1 }] });
  st.taken[2] = [KING_HEARTS];
  assert.deepEqual(dealDelta(st), [0, 75, -150, 0]);
  // أكل ملكه المدبّل بنفسه: −١٥٠ بس
  st.taken = [[], [KING_HEARTS], [], []];
  assert.deepEqual(dealDelta(st), [0, -150, 0, 0]);
});

t('البنات: −٢٥ لكل وحدة، والمدبّلة −٥٠ و+٢٥', () => {
  const st = rig('queens', [[], [], [], []], { doubled: [{ card: card(12, SPADE), seat: 3 }] });
  st.taken[0] = [card(12, SPADE), card(12, HEART)];
  st.taken[1] = [card(12, CLUB), card(12, DIAMOND)];
  assert.deepEqual(dealDelta(st), [-75, -50, 0, 25]);
});

t('الديناري −١٠ لكل ورقة، واللطوش −١٥ لكل أكلة', () => {
  const d = rig('diamonds', [[], [], [], []]);
  d.taken[2] = [card(2, DIAMOND), card(9, DIAMOND), card(4, CLUB)];
  assert.deepEqual(dealDelta(d), [0, 0, -20, 0]);
  const l = rig('ltoosh', [[], [], [], []]);
  l.tricks = [3, 4, 6, 0];
  assert.deepEqual(dealDelta(l), [-45, -60, -90, 0]);
});

t('الديناري: ما تفتح دينار إلا لو ما عندك غيره', () => {
  const st = rig('diamonds', [[card(5, DIAMOND), card(3, CLUB)], [], [], []]);
  assert.deepEqual(legalPlays(st, 0), [card(3, CLUB)]);
});

t('البنات تخلص لما تنأكل الأربع', () => {
  let st = rig('queens', [
    [card(12, SPADE), card(2, CLUB)],
    [card(12, HEART), card(3, CLUB)],
    [card(12, DIAMOND), card(4, CLUB)],
    [card(12, CLUB), card(5, CLUB)],
  ]);
  st = act(st, 0, { t: 'play', card: card(12, SPADE) });
  st = act(st, 1, { t: 'play', card: card(12, HEART) });
  st = act(st, 2, { t: 'play', card: card(12, DIAMOND) });
  st = act(st, 3, { t: 'play', card: card(12, CLUB) });
  assert.equal(st.phase, 'dealEnd');
  assert.deepEqual(st.history[0].delta, [-100, 0, 0, 0]);
});

t('التركس: يبدأ من الولد وينبني جنبه', () => {
  const cols = [null, null, null, null] as GameState['columns'];
  assert.ok(trixFits(cols, card(11, HEART)));
  assert.ok(!trixFits(cols, card(10, HEART)));
  cols[HEART] = { lo: 11, hi: 11 };
  assert.ok(trixFits(cols, card(10, HEART)));
  assert.ok(trixFits(cols, card(12, HEART)));
  assert.ok(!trixFits(cols, card(9, HEART)));
  cols[HEART] = { lo: 11, hi: 13 };
  assert.ok(trixFits(cols, card(1, HEART)), 'الآص بعد الشايب');
});

t('التركس: الباص بس لو ما عندك شي، والخلصان ٢٠٠/١٥٠/١٠٠/٥٠', () => {
  let st = rig('trix', [[card(11, HEART)], [card(5, CLUB), card(10, HEART)], [card(12, HEART)], [card(13, HEART)]]);
  st = act(st, 0, { t: 'play', card: card(11, HEART) });
  assert.deepEqual(st.finished, [0]);
  assert.equal(typeof apply(st, 1, { t: 'pass' }), 'string', 'عنده ١٠ كبة تنحط');
  st = act(st, 1, { t: 'play', card: card(10, HEART) });
  st = act(st, 2, { t: 'play', card: card(12, HEART) });
  st = act(st, 3, { t: 'play', card: card(13, HEART) });
  assert.equal(st.phase, 'dealEnd');
  assert.deepEqual(st.history[0].finished, [0, 2, 3, 1]);
  assert.deepEqual(st.history[0].delta, [200, 50, 150, 100]);
});

t('الدبل: اللي معه الورقة يقرر بالترتيب', () => {
  const st0 = game();
  const holder = st0.hands.findIndex((h) => h.includes(KING_HEARTS));
  let st = act(st0, 0, { t: 'choose', contract: 'king' });
  assert.equal(st.phase, 'double');
  assert.deepEqual(st.doubleQueue, [holder]);
  assert.equal(typeof apply(st, (holder + 1) % 4, { t: 'double', cards: [] }), 'string');
  st = act(st, holder, { t: 'double', cards: [KING_HEARTS] });
  assert.equal(st.phase, 'play');
  assert.deepEqual(st.doubled, [{ card: KING_HEARTS, seat: holder }]);
});

t('الفرق: نقاط الشريكين تنجمع', () => {
  const st = game(true);
  st.scores = [100, -50, 20, 10];
  assert.deepEqual(shownScores(st), [120, -40, 120, -40]);
  assert.deepEqual(winners(st), [0, 2]);
});

t('لعبة كاملة: ٢٠ أكلة، كل مملكة خمس، وكل أكلة مجموعها صح', () => {
  for (let seed = 1; seed <= 30; seed += 1) {
    const rand = rng(seed * 31);
    let st = newGame({ seats, seed, teams: seed % 2 === 0, level: (['easy', 'mid', 'hard'] as const)[seed % 3] });
    let guard = 0;
    while (st.phase !== 'over' && guard++ < 100) {
      st = runBots(st, () => true, rand);
      if (st.phase === 'dealEnd') st = act(st, 0, { t: 'next' });
    }
    assert.equal(st.phase, 'over');
    assert.equal(st.history.length, 20);
    st.used.forEach((u) => assert.equal(new Set(u).size, 5));
    const TOTAL = { king: -75, queens: -100, diamonds: -130, ltoosh: -195, trix: 500 } as const;
    st.history.forEach((h) => {
      const sum = h.delta.reduce((a, b) => a + b, 0);
      // كل مدبّلة تنأكل من غير صاحبها تزيد المجموع: الماكل −٢× والمدبّل +١× (والأساس −١×)
      if (!h.doubled.length) assert.equal(sum, TOTAL[h.contract], `${h.contract} ${JSON.stringify(h.delta)}`);
    });
    assert.equal(st.scores.reduce((a, b) => a + b, 0) - 0 === 0 || st.history.some((h) => h.doubled.length), true);
  }
});

t('الكمبيوتر الصعب يغلب السهل بالمتوسط', () => {
  let hardTotal = 0;
  let easyTotal = 0;
  for (let seed = 100; seed < 160; seed += 1) {
    const rand = rng(seed);
    let st = newGame({ seats, seed, teams: false });
    // ٠ و٢ صعب، ١ و٣ سهل
    let guard = 0;
    while (st.phase !== 'over' && guard++ < 100) {
      for (let i = 0; i < 400 && st.phase !== 'dealEnd' && st.phase !== 'over'; i += 1) {
        const seat = st.phase === 'choose' ? ownerOf(st) : st.phase === 'double' ? st.doubleQueue[0] : st.turn;
        const a = botAct(st, seat, seat % 2 === 0 ? 'hard' : 'easy', rand)!;
        st = act(st, seat, a);
      }
      if (st.phase === 'dealEnd') st = act(st, 0, { t: 'next' });
    }
    hardTotal += st.scores[0] + st.scores[2];
    easyTotal += st.scores[1] + st.scores[3];
  }
  console.log(`  صعب ${Math.round(hardTotal / 120)} / سهل ${Math.round(easyTotal / 120)} (متوسط اللاعب باللعبة)`);
  assert.ok(hardTotal > easyTotal);
});

console.log(`✓ ${passed} قانون للتركس`);
