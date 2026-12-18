/**
 * اختبار طاولة التركس أونلاين. شغّلها: npx tsx workers/alemara-push/test/trix.table.test.ts
 */
import assert from 'node:assert/strict';
import * as T from '../src/trix/table';
import { legalPlays } from '../src/trix/engine';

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
const ok = <X>(r: X | string): X => {
  if (typeof r === 'string') throw new Error(r);
  return r;
};
const host = { uid: 'A', name: 'عزيز', avatarKey: '' };
const B = { uid: 'B', name: 'مشاري', avatarKey: '' };

t('فتح وعزيمة وبداية: اللي ما رد يقعد مكانه كمبيوتر', () => {
  let tb = T.openTable({ id: 'x1', host, teams: true, others: [B, null, { uid: 'C', name: 'ضاري', avatarKey: '' }], now: 0 });
  assert.equal(tb.seats.length, 4);
  tb = ok(T.answer(tb, 'B', true, 10));
  tb = ok(T.start(tb, 'A', 20, 5));
  assert.equal(tb.phase, 'play');
  assert.equal(tb.seats[3].status, 'bot');
  assert.deepEqual(T.humans(tb), ['A', 'B']);
  assert.equal(typeof T.start(tb, 'A', 30, 5), 'string');
});

t('ورق الباقين مخفي', () => {
  let tb = T.openTable({ id: 'x2', host, teams: false, others: [B, null, null], now: 0 });
  tb = ok(T.answer(tb, 'B', true, 1));
  tb = ok(T.start(tb, 'A', 2, 9));
  const v = T.viewOf(tb, 'B', 3);
  assert.equal(v.me, 1);
  assert.equal(v.game!.hand.length, 13);
  assert.equal((v.game as unknown as { hands?: unknown }).hands, undefined);
  assert.deepEqual(v.game!.counts, [13, 13, 13, 13]);
});

t('الكراسي: المضيف ينقل، والقرعة', () => {
  let tb = T.openTable({ id: 'x3', host, teams: true, others: [B, null, null], now: 0 });
  tb = ok(T.moveSeat(tb, 'A', 1, 1, 'B'));
  assert.equal(tb.seats[1].uid, 'B');
  tb = ok(T.moveSeat(tb, 'A', 2, 2, 'B'));
  assert.equal(tb.seats[2].uid, 'B');
  tb = ok(T.shuffleSeats(tb, 'A', 3, () => 0.3));
  assert.equal(tb.seats.filter((s) => s.uid).length, 2);
});

t('لعبة كاملة بالمنبّه: اللاعبين غايبين فالكمبيوتر يلعب عنهم، وتخلص', () => {
  let tb = T.openTable({ id: 'x4', host, teams: true, others: [B, null, null], now: 0 });
  tb = ok(T.answer(tb, 'B', true, 1));
  tb = ok(T.start(tb, 'A', 2, 77));
  let now = 2;
  let steps = 0;
  while (tb.phase === 'play' && steps < 5000) {
    tb = T.schedule(tb, now, () => false);
    now = Math.max(now + 1, tb.nextAt);
    tb = T.tick(tb, now);
    steps += 1;
  }
  assert.equal(tb.phase, 'done', `steps ${steps}`);
  assert.equal(tb.game!.history.length, 20);
  assert.equal(T.viewOf(tb, 'A', now).winners.length > 0, true);
});

t('التركس: اللي ما عنده شي يقول باص لحاله', () => {
  let tb = T.openTable({ id: 'x5', host, teams: false, others: [null, null, null], now: 0 });
  tb = ok(T.start(tb, 'A', 0, 3));
  // نوصل لأكلة تركس عند المضيف لو هو صاحب المملكة
  const g = tb.game!;
  if (T.actorOf(g) === 0 && g.phase === 'choose') {
    tb = ok(T.act(tb, 'A', { t: 'choose', contract: 'trix' }, 1));
    const g2 = tb.game!;
    if (!legalPlays(g2, 0).length) {
      tb = T.schedule(tb, 1, () => true);
      assert.ok(tb.nextAt <= 1 + 1300);
      tb = T.tick(tb, tb.nextAt);
      assert.notEqual(T.actorOf(tb.game!), 0);
    }
  }
});

console.log(`✓ ${passed} اختبار لطاولة التركس`);
