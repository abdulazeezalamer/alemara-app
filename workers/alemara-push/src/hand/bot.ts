/**
 * كمبيوتر الهاند: يلعب بنفس القوانين (engine.ts). يشتغل بالتطبيق (ضد الكمبيوتر) وبالـ Hub (يسد الكراسي).
 * يرجّع حركات دوره وحدة وحدة، والشاشة تمشّيها بفاصل عشان تبان طبيعية.
 */
import {
  apply, asMeld, cardPoints, extendMeld, isJoker, meldPoints, openNeed, partnerOf, rankOf, suitOf, swapJoker,
  OPEN_MIN, type Action, type BotLevel, type Card, type GameState,
} from './engine';

/** كل البيرات الممكنة من هالورق (للبحث). */
export function candidateMelds(hand: Card[]): Card[][] {
  const out: Card[][] = [];
  const jokers = hand.filter(isJoker);
  const nat = hand.filter((c) => !isJoker(c));
  // ثلاثي ورباعي: لكل رقم، ورقة من كل شكل
  const byRank = new Map<number, Map<number, Card[]>>();
  for (const c of nat) {
    const r = rankOf(c);
    const m = byRank.get(r) || new Map<number, Card[]>();
    byRank.set(r, m);
    m.set(suitOf(c), [...(m.get(suitOf(c)) || []), c]);
  }
  for (const suits of byRank.values()) {
    const opts = [...suits.values()].map((cs) => cs[0]); // نسخة وحدة من كل شكل تكفي للبحث
    const k = opts.length;
    for (let mask = 1; mask < 1 << k; mask += 1) {
      const pick = opts.filter((_, i) => mask & (1 << i));
      if (pick.length >= 3) out.push(pick);
      if (pick.length === 2 || pick.length === 3) for (const j of jokers) out.push([...pick, j]);
    }
  }
  // سلاسل: لكل شكل
  // الورق دستين: نبني السلاسل مرة بالنسخة الأولى من كل ورقة ومرة بالثانية، عشان سلسلتين من نفس الشكل (مثل ٥ ٦ ٧ كوبة مرتين) تنشاف
  const seen = new Set<string>();
  for (let s = 0; s < 4; s += 1) {
   const cards = nat.filter((c) => suitOf(c) === s);
   for (const prefer of [0, 1]) {
    const byVal = new Map<number, Card>();
    for (const c of cards) {
      const r = rankOf(c);
      const mine = Math.floor(c / 52) === prefer;
      if (!byVal.has(r) || mine) byVal.set(r, c);
      if (r === 1 && (!byVal.has(14) || mine)) byVal.set(14, c);
    }
    for (let start = 1; start <= 12; start += 1) {
      const seq: Card[] = [];
      let usedJ = 0;
      const js = jokers.slice();
      for (let v = start; v <= 14; v += 1) {
        const c = byVal.get(v);
        if (c !== undefined && !seq.includes(c)) seq.push(c);
        else if (js.length && usedJ < 1 && seq.length) {
          seq.push(js.shift() as Card);
          usedJ += 1;
        } else break;
        if (seq.length >= 3 && !isJoker(seq[seq.length - 1]) && asMeld(seq)) {
          const k = seq.join(',');
          if (!seen.has(k)) {
            seen.add(k);
            out.push(seq.slice());
          }
        }
      }
    }
   }
  }
  return out;
}

/** أفضل تقسيم لورق اليد على بيرات (ما يتكرر الورق). الهدف: أكثر ورق، وبعده أعلى قيمة. */
export function bestPartition(hand: Card[], opts: { keep?: number; runsOnly?: boolean } = {}): { melds: Card[][]; points: number; covered: number } {
  const keep = opts.keep ?? 1;
  const cands = candidateMelds(hand).filter((m) => !opts.runsOnly || asMeld(m)?.kind === 'run')
    .map((m) => ({ m, mask: m.reduce((a, c) => a | (1 << hand.indexOf(c)), 0), pts: meldPoints(asMeld(m)!) }))
    .filter((x) => x.m.every((c) => hand.indexOf(c) >= 0) && new Set(x.m).size === x.m.length);
  const n = hand.length;
  const memo = new Map<number, { score: number; pick: number[] }>();
  const solve = (free: number): { score: number; pick: number[] } => {
    if (free === 0) return { score: 0, pick: [] };
    const hit = memo.get(free);
    if (hit) return hit;
    let low = 0;
    while (!(free & (1 << low))) low += 1;
    // نخلي الورقة هذي برّه البيرات
    let best = solve(free & ~(1 << low));
    for (let i = 0; i < cands.length; i += 1) {
      const c = cands[i];
      if (!(c.mask & (1 << low)) || (c.mask & free) !== c.mask) continue;
      const rest = solve(free & ~c.mask);
      const score = rest.score + c.m.length * 1000 + c.pts;
      if (score > best.score) best = { score, pick: [i, ...rest.pick] };
    }
    memo.set(free, best);
    return best;
  };
  const full = (1 << n) - 1;
  const res = solve(full);
  let melds = res.pick.map((i) => cands[i].m);
  // لازم تخلي ورقة (أو أكثر) للنار: لو غطّى كل شي، نشيل أرخص بير/ورقة
  // كل الورق دخل بيرات ولازم ورقة للنار: نجرب نخلي كل ورقة برّه (الجوكر أول، بعدين الأغلى) ونشوف الباقي يدخل كله
  if (keep === 1 && n - melds.flat().length < 1) {
    const order = hand
      .map((c, i) => ({ c, i }))
      .sort((x, y) => Number(isJoker(y.c)) - Number(isJoker(x.c)) || cardPoints(y.c) - cardPoints(x.c));
    for (const { i } of order) {
      const r = solve(full & ~(1 << i));
      const ms = r.pick.map((k) => cands[k].m);
      if (ms.flat().length === n - 1) {
        return { melds: ms, points: ms.reduce((x, m) => x + meldPoints(asMeld(m)!), 0), covered: n - 1 };
      }
    }
  }
  // وإلا: نشيل ورقة من طرف سلسلة طويلة أو من رباعي، وإلا أرخص بير
  while (n - melds.flat().length < keep && melds.length) {
    const t = trimOne(melds);
    if (t) {
      melds = t;
      continue;
    }
    melds = melds.slice().sort((a, b) => meldPoints(asMeld(a)!) - meldPoints(asMeld(b)!)).slice(1);
  }
  const covered = melds.flat().length;
  return { melds, points: melds.reduce((s, m) => s + meldPoints(asMeld(m)!), 0), covered };
}

/** يشيل ورقة وحدة من بير (طرف سلسلة ٤+ أو من رباعي) والبير يظل صحيح. الجوكر أول (أجكري). */
export function trimOne(melds: Card[][]): Card[][] | null {
  let best: { melds: Card[][]; score: number } | null = null;
  melds.forEach((g, gi) => {
    if (g.length < 4) return;
    const m = asMeld(g);
    if (!m) return;
    const ordered = m.cards;
    const tries = m.kind === 'run' ? [0, ordered.length - 1] : ordered.map((_, i) => i);
    for (const i of tries) {
      const rest = ordered.filter((_, k) => k !== i);
      if (!asMeld(rest)) continue;
      const score = (isJoker(ordered[i]) ? 1000 : 0) + cardPoints(ordered[i]);
      if (!best || score > best.score) best = { melds: melds.map((x, k) => (k === gi ? rest : x)), score };
    }
  });
  return best ? (best as { melds: Card[][] }).melds : null;
}

/** وش يقدر يصير من الورق اللي برّه البيرات (أزواج وجيران)، بقيمتها. */
function potential(rest: Card[]): number {
  let p = 0;
  const seen = new Set<string>();
  for (let i = 0; i < rest.length; i += 1) {
    const a = rest[i];
    if (isJoker(a)) {
      p += 25;
      continue;
    }
    for (let j = i + 1; j < rest.length; j += 1) {
      const b = rest[j];
      if (isJoker(b)) continue;
      const key = `${Math.min(a, b) % 52}-${Math.max(a, b) % 52}`;
      if (seen.has(key)) continue; // نسختين من نفس الورقة ما تفيد مرتين
      seen.add(key);
      const sameRank = rankOf(a) === rankOf(b) && suitOf(a) !== suitOf(b);
      const d = suitOf(a) === suitOf(b) ? Math.abs(rankOf(a) - rankOf(b)) : 99;
      if (sameRank || d === 1) p += 6 + (cardPoints(a) + cardPoints(b)) / 2;
      else if (d === 2) p += 3 + (cardPoints(a) + cardPoints(b)) / 4;
    }
  }
  return p;
}

/** يقيّم اليد: البيرات الجاهزة (قيمتها، وتعدّي الـ ٧٥ للي ما نزّل) + اللي ممكن يصير. */
function evaluate(hand: Card[], opened: boolean): number {
  const p = bestPartition(hand, { keep: 0 });
  const used = new Set(p.melds.flat());
  const rest = hand.filter((c) => !used.has(c));
  const restPenalty = rest.reduce((a, c) => a + cardPoints(c), 0);
  if (opened) return p.covered * 40 + potential(rest) - restPenalty;
  return p.points * 2 + potential(rest) + (p.points >= OPEN_MIN ? 200 : 0);
}

/** وش يغفل عنه كل مستوى (احتمالات). صعب = ما يغفل أبداً، مثل قبل. */
const SKILL: Record<BotLevel, { takeOpen: number; takeAdd: number; ownOnly: boolean; layNow: number; finish: number; add: number; swap: number; discardSlip: number }> = {
  easy: { takeOpen: 0.5, takeAdd: 0.25, ownOnly: true, layNow: 0.4, finish: 0.7, add: 0.45, swap: 0.2, discardSlip: 0.4 },
  mid: { takeOpen: 0.9, takeAdd: 0.7, ownOnly: true, layNow: 0.75, finish: 0.92, add: 0.85, swap: 0.6, discardSlip: 0.15 },
  hard: { takeOpen: 1, takeAdd: 1, ownOnly: false, layNow: 1, finish: 1, add: 1, swap: 1, discardSlip: 0 },
};

function pickDiscard(st: GameState, seat: number, hand: Card[], slip = 0, rand: () => number = Math.random): Card {
  // ما نرمي ورقة تركب على بيرات الأرض (تساعد الخصم)، إلا لو ما فيه غيرها.
  const helpsOthers = (c: Card) => st.melds.some((m) => extendMeld(m, [c]));
  const opts = [...new Set(hand.filter((c) => !isJoker(c)))];
  if (!opts.length) return hand[0];
  const opened = st.seats[seat].opened;
  const ranked = opts
    .map((c) => {
      const rest = hand.slice();
      rest.splice(rest.indexOf(c), 1);
      return { c, score: evaluate(rest, opened) - (helpsOthers(c) ? 30 : 0) + (opened ? cardPoints(c) : 0) };
    })
    .sort((a, b) => b.score - a.score);
  // الأسهل يغلط أحياناً ويرمي وحدة من اللي بعد الأحسن
  if (slip > 0 && ranked.length > 1 && rand() < slip) return ranked[1 + Math.floor(rand() * Math.min(3, ranked.length - 1))].c;
  return ranked[0].c;
}

/** الكمبيوتر يقرر دوره كامل: يرجّع الحركات بالترتيب (كل وحدة صحيحة على الحالة اللي قبلها). */
export function botTurn(state: GameState, seat: number, level: BotLevel = state.botLevel ?? 'hard', rand: () => number = Math.random): Action[] {
  const sk = SKILL[level] ?? SKILL.hard;
  const chance = (p: number) => p >= 1 || rand() < p;
  // ينتبه للورقة/البير مرة وحدة بالدور (ما يعيد الحظ كل لفة)
  const seen = new Map<string, boolean>();
  const notices = (k: string, p: number) => {
    if (!seen.has(k)) seen.set(k, chance(p));
    return seen.get(k) as boolean;
  };
  const actions: Action[] = [];
  let st = state;
  const step = (a: Action) => {
    const r = apply(st, seat, a);
    if (typeof r === 'string') return false;
    st = r;
    actions.push(a);
    return true;
  };
  const me = () => st.seats[seat];

  // ١) السحب: من النار لو تفتح لي نزول/هند، وإلا من المخزون.
  if (!st.ts.drew) {
    const top = st.fire[st.fire.length - 1];
    let take = false;
    if (top !== undefined) {
      const withTop = [...me().hand, top];
      if (!me().opened) {
        const p = bestPartition(withTop);
        // تفتح لي نزول ٧٥، أو تكمّل لي هند (بدون رقم)
        const usesTop = p.melds.flat().includes(top);
        take = usesTop && (p.points >= openNeed(st) || p.covered === withTop.length - 1) && chance(sk.takeOpen);
      } else {
        const p0 = bestPartition(me().hand);
        const p1 = bestPartition(withTop);
        // الصعب يحشّي على أي بير، والباقين على بيرهم (أو بير الشريك) بس
        const mine = (o: number) => o === seat || o === partnerOf(st, seat);
        const fits = st.melds.some((m) => (!sk.ownOnly || mine(m.owner)) && extendMeld(m, [top]));
        take = ((p1.covered > p0.covered + 1 && p1.melds.flat().includes(top)) || fits) && chance(sk.takeAdd);
      }
    }
    if (!(take && step({ t: 'take' }))) step({ t: 'draw' });
  }

  // ٢) الأمكري / الهند / الأجكري (بدون رقم)، والخالصة للنازل: لو كل الورق يدخل بيرات يخلّص بضغطة
  {
    const hand = me().hand;
    const jokers = hand.filter(isJoker);
    const seesFinish = chance(sk.finish);
    if (seesFinish && !me().opened && !st.ts.laid && jokers.length === 2) {
      const nat = hand.filter((c) => !isJoker(c));
      const p = bestPartition(nat, { keep: 0 });
      if (p.covered === nat.length && step({ t: 'out', melds: p.melds, discard: [jokers[0], jokers[1]] })) return actions;
    }
    const p = bestPartition(hand, { keep: 1 });
    if (seesFinish && p.melds.length && p.covered === hand.length - 1) {
      const used = new Set(p.melds.flat());
      const rest = hand.filter((c) => !used.has(c));
      if (step({ t: 'out', melds: p.melds, discard: rest })) return actions;
    }
  }
  // النزول: الأسهل أحياناً يتأخر (بس لو ورقة النار بيده لازم ينزل فيها)
  const mustLay = st.ts.took !== null;
  if (!me().opened) {
    const p = bestPartition(me().hand);
    if (p.points >= openNeed(st) && (mustLay || chance(sk.layNow))) step({ t: 'lay', melds: p.melds });
  } else {
    const p = bestPartition(me().hand);
    if (p.melds.length && (mustLay || chance(sk.layNow))) step({ t: 'lay', melds: p.melds });
  }

  // ٣) التحشية وسحب الجوكر (للنازل)
  if (me().opened) {
    let again = true;
    let guard = 0;
    while (again && guard++ < 30) {
      again = false;
      // سحب جوكر من بير بورقة وحدة (السلاسل) أو بالأشكال الناقصة (الثلاثي)
      for (const m of st.melds) {
        if (!m.cards.some(isJoker) || me().hand.length < 2 || m.owner === seat || !notices(`s${m.id}`, sk.swap)) continue;
        const hand = me().hand.filter((c) => !isJoker(c));
        const tries: Card[][] = hand.map((c) => [c]);
        if (m.kind === 'set') {
          const need = [0, 1, 2, 3].filter((s) => !m.cards.some((c) => !isJoker(c) && suitOf(c) === s));
          const give = need.map((s) => hand.find((c) => rankOf(c) === m.rank && suitOf(c) === s));
          if (give.every((x) => x !== undefined)) tries.push(give as Card[]);
        }
        for (const g of tries) {
          if (me().hand.length - g.length < 1) continue;
          if (swapJoker(m, g) && step({ t: 'swap', meld: m.id, cards: g })) {
            again = true;
            break;
          }
        }
        if (again) break;
      }
      if (again) continue;
      for (const c of me().hand.slice()) {
        if (me().hand.length <= 1) break;
        if (isJoker(c) && me().hand.length <= 2) continue;
        if (c !== st.ts.took && !notices(`a${c}`, sk.add)) continue;
        const target = [...st.melds].sort((a, b) => Number(b.owner === seat || b.owner === partnerOf(st, seat)) - Number(a.owner === seat || a.owner === partnerOf(st, seat))).find((m) => extendMeld(m, [c]));
        if (target && step({ t: 'add', meld: target.id, cards: [c] })) {
          again = true;
          break;
        }
      }
      if (again) {
        // جوكر رجع لليد؟ نحاول ننزّل بير جديد
        const p = bestPartition(me().hand);
        if (p.melds.length) step({ t: 'lay', melds: p.melds });
      }
    }
  }

  // ٤) لو سحب من النار وما ضبط، يرجّعها (ما يصير عادةً لأنه يسحب بس لو يقدر)
  if (st.ts.took !== null && me().hand.includes(st.ts.took)) {
    // ورقة النار ما نزلت: يحاول يحشّيها، ولا يرجّعها
    const took = st.ts.took;
    const target = me().opened ? st.melds.find((m) => extendMeld(m, [took])) : undefined;
    if (!(target && me().hand.length > 1 && step({ t: 'add', meld: target.id, cards: [took] }))) step({ t: 'untake' });
  }

  // ٥) الرمي: الجوكر يترمى بس لو هو آخر ورقة (أجكري لو هند)
  const hand = me().hand;
  const card = hand.length === 1 ? hand[0] : pickDiscard(st, seat, hand, sk.discardSlip, rand);
  step({ t: 'discard', card });
  return actions;
}
