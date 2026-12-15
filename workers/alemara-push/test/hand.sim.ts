/** محاكاة: الكمبيوتر ضد الكمبيوتر ألعاب كاملة، ونتأكد إن الورق ما يضيع ولا تعلق اللعبة. */
import assert from 'node:assert/strict';
import { apply, newGame, type GameState } from '../src/hand/engine';
import { botTurn } from '../src/hand/bot';

const count = (st: GameState) => st.stock.length + st.fire.length + st.melds.reduce((a, m) => a + m.cards.length, 0) + st.seats.reduce((a, s) => a + s.hand.length, 0);
const kinds: Record<string, number> = {};
let turns = 0;
const t0 = Date.now();
for (let g = 0; g < Number(process.argv[2] || 40); g += 1) {
  const players = (g % 2 ? 4 : 2) as 2 | 4;
  let st = newGame({ players, seed: 1000 + g, seats: Array.from({ length: players }, (_, i) => ({ name: `b${i}`, uid: null, bot: true })) });
  let guard = 0;
  while (st.phase !== 'over') {
    assert.ok(guard++ < 3000, 'علقت');
    if (st.phase === 'roundEnd') {
      const r = apply(st, 0, { t: 'next' });
      assert.equal(typeof r, 'object');
      st = r as GameState;
      continue;
    }
    assert.equal(count(st), 106, 'ورق ضايع');
    const seat = st.turn;
    const acts = botTurn(st, seat);
    assert.ok(acts.length, 'الكمبيوتر ما سوى شي');
    for (const a of acts) {
      const r = apply(st, seat, a);
      assert.equal(typeof r, 'object', `حركة غلط: ${JSON.stringify(a)} → ${r}`);
      st = r as GameState;
    }
    turns += 1;
    assert.ok(st.turn !== seat || st.phase !== 'play', 'الدور ما انتقل');
  }
  for (const h of st.history) kinds[h.kind] = (kinds[h.kind] || 0) + 1;
  assert.equal(st.history.length, 7);
}
console.log('✓ محاكاة', JSON.stringify(kinds), 'أدوار:', turns, 'ms:', Date.now() - t0);
