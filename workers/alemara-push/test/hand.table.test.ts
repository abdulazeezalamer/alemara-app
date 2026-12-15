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
console.log('✓ طاولة الهاند أونلاين', steps, 'خطوة');
