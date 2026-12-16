/** طاولة الأونلاين: دعوة، قبول، بداية، والـ Hub يكمّل بالمنبّه لين آخر اللعبة. */
import assert from 'node:assert/strict';
import * as hand from '../src/hand/table';
import { botTurn } from '../src/hand/bot';

let now = 1_000_000;
let t = hand.openTable({
  id: 'h1', host: { uid: 'aziz', name: 'عزيز', avatarKey: '' }, players: 4,
  others: [{ uid: 'mishari', name: 'مشاري', avatarKey: '' }, { uid: 'dari', name: 'ضاري', avatarKey: '' }, null], now,
});
assert.deepEqual(t.seats.map((s) => s.status), ['host', 'invited', 'invited', 'bot']);
let r = hand.answer(t, 'mishari', true, now);
assert.equal(typeof r, 'object'); t = r as hand.HandTable;
r = hand.answer(t, 'dari', false, now); t = r as hand.HandTable;
assert.equal(hand.start(t, 'mishari', now, 5), 'المضيف بس يبدأ');
t = hand.start(t, 'aziz', now, 5) as hand.HandTable;
assert.deepEqual(t.seats.map((s) => s.status), ['host', 'in', 'bot', 'bot']);
assert.equal(t.game!.seats[2].bot, true);

// المشاهدة: ورقي يبان، وورق الباقين لا
const v = hand.viewOf(t, 'mishari', now);
assert.equal(v.me, 1);
assert.equal(v.game!.seats[1].hand!.length, 14);
assert.equal(v.game!.seats[0].hand, null);

// عزيز (متصل) يلعب بنفسه، ومشاري مو متصل: الكمبيوتر يلعب عنه بعد المهلة
const connected = (u: string) => u === 'aziz';
let steps = 0;
let mishariAuto = 0;
while (t.phase === 'play' && steps < 20000) {
  steps += 1;
  t = hand.schedule(t, now, connected);
  const g = t.game!;
  if (g.phase === 'play' && g.turn === 0) {
    for (const a of botTurn(g, 0)) {
      const x = hand.act(t, 'aziz', a, now);
      assert.equal(typeof x, 'object', String(x));
      t = x as hand.HandTable;
    }
    continue;
  }
  if (g.phase === 'roundEnd') {
    t = hand.ready(t, 'aziz', now) as hand.HandTable;
  }
  assert.ok(t.nextAt > 0 || t.phase !== 'play', 'ما فيه منبّه');
  if (g.phase === 'play' && g.turn === 1 && t.plan === null && !t.auto.includes('mishari')) {
    assert.ok(t.nextAt - Math.max(now, t.turnAt) <= hand.AWAY_GRACE_MS, 'مشاري مو متصل: المهلة قصيرة');
    mishariAuto += 1;
  }
  now = Math.max(now, t.nextAt);
  t = hand.tick(t, now);
}
assert.equal(t.phase, 'done');
assert.equal(t.game!.history.length, 7);
assert.ok(mishariAuto > 0);
const fin = hand.viewOf(t, 'aziz', now);
assert.ok(fin.winners.length >= 1);

// الانسحاب بالانتظار، والمضيف يسكّر
let l = hand.openTable({ id: 'h2', host: { uid: 'aziz', name: 'عزيز', avatarKey: '' }, players: 2, others: [{ uid: 'mishari', name: 'مشاري', avatarKey: '' }], now });
assert.equal(hand.leave(l, 'aziz', now), null);
l = hand.leave(l, 'mishari', now)!;
assert.equal(l.seats[1].status, 'declined');
// الكراسي بالأربعة: انتقال لكرسي فاضي، طلب تبديل، المضيف ينقل، قرعة
{
  const P = (uid: string, name: string) => ({ uid, name, avatarKey: '' });
  let q = hand.openTable({ id: 'h4', host: P('aziz', 'عزيز'), players: 4, others: [P('mishari', 'مشاري'), null, P('dari', 'ضاري')], now });
  // شريك عزيز (الكرسي ٢) كمبيوتر. مشاري (١) ما قبل للحين
  assert.equal(typeof hand.requestSwap(q, 'mishari', 2, now), 'string', 'لازم يقبل أول');
  q = hand.answer(q, 'mishari', true, now) as hand.HandTable;
  q = hand.answer(q, 'dari', true, now) as hand.HandTable;
  // مشاري ينتقل للكرسي الفاضي قدام عزيز (يصير شريكه)
  q = hand.moveSeat(q, 'mishari', 2, now) as hand.HandTable;
  assert.equal(q.seats[2].uid, 'mishari');
  assert.equal(q.seats[1].status, 'bot');
  // ضاري يبي يقعد مكان مشاري: ما يصير بدون موافقة
  assert.equal(typeof hand.moveSeat(q, 'dari', 2, now), 'string');
  q = hand.requestSwap(q, 'dari', 2, now) as hand.HandTable;
  assert.equal(hand.viewOf(q, 'mishari', now).swaps.length, 1);
  // انتهى الطلب بعد ١٥ ثانية
  assert.equal(typeof hand.answerSwap(q, 'mishari', 'dari', true, now + hand.SWAP_MS + 1), 'string');
  q = hand.answerSwap(q, 'mishari', 'dari', true, now + 1000) as hand.HandTable;
  assert.equal(q.seats[2].uid, 'dari');
  assert.equal(q.seats[3].uid, 'mishari');
  // الرفض ما يغيّر شي
  q = hand.requestSwap(q, 'mishari', 2, now) as hand.HandTable;
  const q2 = hand.answerSwap(q, 'dari', 'mishari', false, now) as hand.HandTable;
  assert.equal(q2.seats[2].uid, 'dari');
  assert.equal(q2.swaps!.length, 0);
  // المضيف ينقل بدون استئذان، وغيره ما يقدر ينقل غيره
  assert.equal(typeof hand.moveSeat(q2, 'dari', 1, now, 'mishari'), 'string');
  const q3 = hand.moveSeat(q2, 'aziz', 1, now, 'mishari') as hand.HandTable;
  assert.equal(q3.seats[1].uid, 'mishari');
  // قرعة: المضيف بس، والناس نفسهم
  assert.equal(typeof hand.shuffleSeats(q3, 'dari', now), 'string');
  const q4 = hand.shuffleSeats(q3, 'aziz', now) as hand.HandTable;
  assert.deepEqual(q4.seats.map((x) => x.uid).sort(), q3.seats.map((x) => x.uid).sort());
  // البداية: الكمبيوتر اسمه عادي، واللعبة بنفس ترتيب الكراسي
  const st = hand.start(q3, 'aziz', now, 7) as hand.HandTable;
  assert.equal(st.game!.seats[1].uid, 'mishari');
  assert.ok(st.seats.filter((x) => x.status === 'bot').every((x) => !x.name.includes('معك')));
  assert.equal(typeof hand.moveSeat(st, 'aziz', 0, now), 'string');
}

console.log('✓ طاولة الهاند أونلاين', steps, 'خطوة');
