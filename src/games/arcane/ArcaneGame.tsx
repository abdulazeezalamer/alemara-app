import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowClockwise, ArrowRight, Flag, Lightning, Robot, SpeakerHigh, SpeakerSlash, Trophy } from '@phosphor-icons/react';
import type { Member } from '../../types/diwaniya';
import { FaceCircle } from '../../components/FaceCircle';
import { recordGameResult } from '../gameStats';
import { buzz, settings, sfx, unlockAudio } from '../plot4/sfx';
import { answer, challenge, indexOf, leave, rematch, reportLeft, sendAttack, watchGame, watchMyGames, type ArcaneGame } from './online';
import { INVITE_SECONDS } from '../invites';
import { Check, Sword, X } from '@phosphor-icons/react';

/**
 * Arcane Decks — our own memory race (rules only; our drawings and our family's faces).
 * 30 cards (5 × 6), 15 pairs: 9 of the family + 6 diwaniya things. Both players get the same
 * layout and play at the same time; the first to match all 15 pairs wins. Every pair charges
 * the Shuffle Attack, every miss drains it a little; at 100 % it goes off by itself and swaps
 * the other player's face-down cards around.
 */

const COLS = 5;
const ROWS = 6;
const PAIRS = 15;
const MEMBER_CARDS = 9;
const CHARGE_PER_PAIR = 350; // out of 1000
const CHARGE_PER_MISS = 40;
const ATTACK_SWAPS = 8;
const MISS_SHOW_MS = 1000;

/* ================= The cards (drawn here) ================= */

const G = '#FFE6A6';
const RL = 'stroke-linecap="round" stroke-linejoin="round"';
const bg = (id: string, a: string, b: string) =>
  `<defs><radialGradient id="${id}" cx="50%" cy="38%" r="75%"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></radialGradient></defs><rect width="120" height="156" fill="url(#${id})"/>`;
const FRAME = `<rect x="7" y="7" width="106" height="142" rx="9" fill="none" stroke="#ffffff55" stroke-width="1.5"/>`;

const THINGS: Array<{ name: string; svg: string }> = [
  {
    name: 'التاج',
    svg:
      bg('ad-crown', '#7B2CBF', '#2E0B52') +
      `<g fill="${G}" stroke="#8A5A00" stroke-width="2" ${RL}><path d="M28 98 L24 56 L44 76 L60 46 L76 76 L96 56 L92 98 Z"/><rect x="28" y="98" width="64" height="12" rx="3"/></g><circle cx="60" cy="88" r="5" fill="#E23B4A"/><g fill="#3FB6FF"><circle cx="42" cy="90" r="3.5"/><circle cx="78" cy="90" r="3.5"/></g><g fill="${G}" stroke="#8A5A00" stroke-width="2"><circle cx="24" cy="54" r="4.5"/><circle cx="60" cy="43" r="5"/><circle cx="96" cy="54" r="4.5"/></g>`,
  },
  {
    name: 'الدلة',
    svg:
      bg('ad-dalla', '#D98A1E', '#6B3A05') +
      `<g fill="${G}" stroke="#7A4A00" stroke-width="2" ${RL}><path d="M44 118 Q40 96 50 84 Q54 74 52 66 L68 66 Q66 74 70 84 Q80 96 76 118 Z"/><path d="M52 66 Q60 50 68 66"/><circle cx="60" cy="50" r="4"/><path d="M50 84 Q34 78 28 62 Q24 52 18 50 L22 46 Q32 50 34 60 Q38 72 51 76"/><path d="M71 76 Q90 74 88 96 Q86 104 76 106" fill="none" stroke-width="4"/></g><rect x="42" y="116" width="36" height="5" rx="2" fill="#7A4A00"/>`,
  },
  {
    name: 'الفنجال',
    svg:
      bg('ad-cup', '#1E9E6A', '#0A4A31') +
      `<g fill="#fff" stroke="#0A4A31" stroke-width="2" ${RL}><path d="M40 82 L80 82 L74 112 Q60 118 46 112 Z"/><path d="M40 82 Q60 88 80 82" fill="#8B5A2B"/></g><path d="M43 95 L77 95" stroke="#2FB37F" stroke-width="3"/><ellipse cx="60" cy="118" rx="28" ry="5" fill="#fff" stroke="#0A4A31" stroke-width="2"/><g fill="none" stroke="#ffffffcc" stroke-width="3" ${RL}><path d="M52 72 Q46 64 52 56 Q58 48 52 40"/><path d="M66 72 Q60 64 66 56 Q72 48 66 40"/></g>`,
  },
  {
    name: 'المبخرة',
    svg:
      bg('ad-incense', '#C2410C', '#5A1704') +
      `<g fill="${G}" stroke="#7A3A00" stroke-width="2" ${RL}><path d="M36 74 L84 74 L78 92 L42 92 Z"/><rect x="52" y="92" width="16" height="12"/><path d="M38 104 L82 104 L86 120 L34 120 Z"/></g><g fill="#7A3A00"><circle cx="48" cy="112" r="2.5"/><circle cx="60" cy="112" r="2.5"/><circle cx="72" cy="112" r="2.5"/></g><g fill="none" stroke="#ffffffcc" stroke-width="3" ${RL}><path d="M60 72 Q50 62 60 52 Q70 42 60 30"/><path d="M48 70 Q42 62 48 54"/><path d="M72 70 Q78 62 72 54"/></g>`,
  },
  {
    name: 'السيف',
    svg:
      bg('ad-sword', '#2563EB', '#0B2266') +
      `<g transform="rotate(-35 60 78)" ${RL}><path d="M58 26 Q72 60 62 104 L56 104 Q64 62 54 28 Z" fill="#E9EEF5" stroke="#55606E" stroke-width="2"/><rect x="42" y="102" width="34" height="7" rx="3" fill="${G}" stroke="#7A5200" stroke-width="2"/><rect x="55" y="109" width="8" height="20" rx="3" fill="#6B3A1E" stroke="#3A1E0E" stroke-width="2"/><circle cx="59" cy="132" r="5" fill="${G}" stroke="#7A5200" stroke-width="2"/></g>`,
  },
  {
    name: 'النخلة',
    svg:
      bg('ad-palm', '#65A30D', '#254205') +
      `<g ${RL}><path d="M58 128 Q54 100 60 70 L66 70 Q62 100 66 128 Z" fill="#9A6431" stroke="#4A2C10" stroke-width="2"/><g stroke="#4A2C10" stroke-width="1.5"><path d="M56 118 L66 116"/><path d="M57 106 L66 104"/><path d="M58 94 L66 92"/><path d="M59 82 L66 80"/></g><g fill="${G}" stroke="#4A6A10" stroke-width="2"><path d="M62 70 Q40 52 18 64 Q42 58 62 74 Z"/><path d="M62 70 Q84 52 104 64 Q80 58 62 74 Z"/><path d="M62 70 Q48 40 30 36 Q50 48 60 72 Z"/><path d="M62 70 Q76 40 94 36 Q74 48 64 72 Z"/><path d="M62 70 Q62 42 60 26 Q66 44 64 70 Z"/></g><g fill="#B8401A"><circle cx="56" cy="78" r="3.5"/><circle cx="62" cy="80" r="3.5"/><circle cx="68" cy="78" r="3.5"/></g></g>`,
  },
];

const BACK =
  `<defs><linearGradient id="ad-bk" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3A1E12"/><stop offset="1" stop-color="#140A06"/></linearGradient><pattern id="ad-pt" width="16" height="16" patternUnits="userSpaceOnUse"><path d="M8 0 L16 8 L8 16 L0 8 Z" fill="none" stroke="#D4AF3730" stroke-width="1"/></pattern></defs>` +
  `<rect width="120" height="156" fill="url(#ad-bk)"/><rect width="120" height="156" fill="url(#ad-pt)"/><rect x="8" y="8" width="104" height="140" rx="8" fill="none" stroke="#D4AF37" stroke-width="2"/><rect x="13" y="13" width="94" height="130" rx="6" fill="none" stroke="#D4AF3766" stroke-width="1"/><circle cx="60" cy="78" r="26" fill="#140A06" stroke="#D4AF37" stroke-width="2"/><g fill="#D4AF37"><path d="M44 86 L42 66 L52 76 L60 62 L68 76 L78 66 L76 86 Z"/><rect x="44" y="86" width="32" height="5" rx="1.5"/></g>`;

/** A colour of its own for each of the family's cards. */
const MEMBER_BG: Array<[string, string]> = [
  ['#E85D75', '#7A1F33'],
  ['#0EA5A4', '#064E4D'],
  ['#F59E0B', '#7A4A02'],
  ['#6366F1', '#26286E'],
  ['#EF4444', '#6E1414'],
  ['#22C55E', '#0D4D24'],
  ['#EC4899', '#6E1342'],
  ['#3B82F6', '#132F66'],
  ['#A16207', '#4A2B02'],
];

/** Static, our own drawings (no outside text goes in here). */
function Svg({ html }: { html: string }) {
  return <svg viewBox="0 0 120 156" className="absolute inset-0 h-full w-full" dangerouslySetInnerHTML={{ __html: html + FRAME }} />;
}

/* ================= The board ================= */

interface Card {
  face: number; // 0..14 — 0..8 family, 9..14 things
  matched: boolean;
}

class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0 || 1;
  }
  int(n: number) {
    let x = (this.s += 0x6d2b79f5);
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return Math.floor((((x ^ (x >>> 14)) >>> 0) / 4294967296) * n);
  }
}

function newDeck(seed: number): Card[] {
  const rng = new Rng(seed);
  const faces = Array.from({ length: PAIRS * 2 }, (_, i) => i >> 1);
  for (let i = faces.length - 1; i > 0; i -= 1) {
    const j = rng.int(i + 1);
    [faces[i], faces[j]] = [faces[j], faces[i]];
  }
  return faces.map((face) => ({ face, matched: false }));
}

/** The Shuffle Attack: swaps the places of face-down cards. */
function shuffleAttack(deck: Card[], swaps: number): { deck: Card[]; moved: number[] } {
  const d = deck.map((c) => ({ ...c }));
  const free = d.map((c, i) => (c.matched ? -1 : i)).filter((i) => i >= 0);
  const moved: number[] = [];
  for (let k = 0; k < swaps && free.length >= 2; k += 1) {
    const a = free.splice(Math.floor(Math.random() * free.length), 1)[0];
    const b = free.splice(Math.floor(Math.random() * free.length), 1)[0];
    [d[a], d[b]] = [d[b], d[a]];
    moved.push(a, b);
  }
  return { deck: d, moved };
}

const pairsLeft = (d: Card[]) => PAIRS - d.filter((c) => c.matched).length / 2;

function recordOnce(key: string, uid: string, win: boolean) {
  const flag = `alemara:arcanedone:${key}`;
  try {
    if (localStorage.getItem(flag)) return;
    localStorage.setItem(flag, '1');
  } catch {
    /* ignore */
  }
  void recordGameResult(uid, 'arcane', { win, points: win ? 10 : 1 });
}

/* ================= The match against the computer ================= */

interface Pop {
  id: number;
  text: string;
  color: string;
}
let popId = 0;

interface Opponent {
  key: string;
  seed: number;
  name: string;
  uid: string;
  avatarKey: string;
  left: number;
  sent: number;
  status: ArcaneGame['status'];
  iWon: boolean | null;
  reason: ArcaneGame['reason'];
  onLeft: (left: number) => void;
  onAttack: () => void;
  onLeave: () => void;
  onEnd: () => void;
  onRematch: () => Promise<void>;
}

function ArcaneMatch({ uid, members, level, onBack, opponent }: { uid: string; members: Member[]; level: 'easy' | 'normal'; onBack: () => void; opponent?: Opponent }) {
  const family = useMemo(() => {
    const list = members.filter((m) => m.approvalStatus === 'approved');
    return (list.length ? list : members).slice(0, MEMBER_CARDS);
  }, [members]);
  const me = members.find((m) => m.uid === uid);

  const [seed, setSeed] = useState(() => opponent?.seed ?? Math.floor(Math.random() * 2e9) + 1);
  const [mine, setMine] = useState<Card[]>(() => newDeck(seed));
  const [open, setOpen] = useState<number[]>([]); // my face-up, not yet matched
  const [charge, setCharge] = useState(0);
  const [moved, setMoved] = useState<Set<number>>(new Set());
  const [botLeft, setBotLeft] = useState(PAIRS);
  const [botCharge, setBotCharge] = useState(0);
  const [pops, setPops] = useState<Pop[]>([]);
  const [hitFlash, setHitFlash] = useState(0);
  const [result, setResult] = useState<'win' | 'lose' | null>(null);
  const [askLeave, setAskLeave] = useState<false | 'back' | 'end'>(false);
  const [rematching, setRematching] = useState(false);
  const [soundOn, setSoundOn] = useState(settings.sound);
  const mineRef = useRef(mine);
  mineRef.current = mine;
  const missTimer = useRef(0);
  const shakeRef = useRef<HTMLDivElement>(null);

  // The computer's own board and what it remembers.
  const bot = useRef<{ deck: Card[]; memory: Map<number, number>; charge: number }>({ deck: newDeck(seed), memory: new Map(), charge: 0 });

  const pop = (text: string, color = '#FFF3B0') => {
    const p = { id: ++popId, text, color };
    setPops((x) => [...x, p]);
    window.setTimeout(() => setPops((x) => x.filter((y) => y.id !== p.id)), 1300);
  };
  const shake = (a: number) => {
    if (!settings.shake || !shakeRef.current?.animate) return;
    shakeRef.current.animate([{ transform: 'translate(0,0)' }, { transform: `translate(${a}px,0)` }, { transform: `translate(${-a}px,0)` }, { transform: 'translate(0,0)' }], { duration: 240 });
  };

  const recKey = opponent ? opponent.key : `bot:${seed}`;
  const finish = (r: 'win' | 'lose') => {
    setResult((old) => {
      if (old) return old;
      recordOnce(recKey, uid, r === 'win');
      if (r === 'win') sfx.win();
      else sfx.lose();
      return r;
    });
  };

  /* --- my taps --- */
  const tap = (i: number) => {
    unlockAudio();
    if (result) return;
    const d = mineRef.current;
    if (d[i].matched || open.includes(i)) return;
    // A third card turns the two misses back at once.
    let cur = open;
    if (cur.length === 2) {
      window.clearTimeout(missTimer.current);
      cur = [];
    }
    const next = [...cur, i];
    sfx.step();
    if (next.length < 2) {
      setOpen(next);
      return;
    }
    const [a, b] = next;
    if (d[a].face === d[b].face) {
      const nd = d.map((c, k) => (k === a || k === b ? { ...c, matched: true } : c));
      setMine(nd);
      mineRef.current = nd;
      setOpen([]);
      sfx.land(0.2);
      buzz(15);
      let ch = charge + CHARGE_PER_PAIR;
      if (ch >= 1000) {
        ch = 0;
        if (opponent) opponent.onAttack();
        else {
          const hit = shuffleAttack(bot.current.deck, ATTACK_SWAPS);
          bot.current.deck = hit.deck;
          hit.moved.forEach((p) => bot.current.memory.delete(p));
        }
        pop('ATTACK SENT', '#8CC2FF');
        sfx.lock();
      }
      setCharge(ch);
      opponent?.onLeft(pairsLeft(nd));
      if (pairsLeft(nd) === 0) finish('win');
    } else {
      setOpen(next);
      setCharge((c) => Math.max(0, c - CHARGE_PER_MISS));
      sfx.tick(false);
      missTimer.current = window.setTimeout(() => setOpen([]), MISS_SHOW_MS);
    }
  };

  /** The other side's Shuffle Attack lands on my face-down cards. */
  const attacked = () => {
    const hit = shuffleAttack(mineRef.current, ATTACK_SWAPS);
    window.clearTimeout(missTimer.current);
    setOpen([]);
    setMine(hit.deck);
    mineRef.current = hit.deck;
    setMoved(new Set(hit.moved));
    window.setTimeout(() => setMoved(new Set()), 700);
    setHitFlash((f) => f + 1);
    pop('ATTACK RECEIVED', '#FF8A7A');
    sfx.lock();
    shake(6);
    buzz([30, 30, 60]);
  };

  /* --- online: attacks from the other phone, and the end --- */
  const seenSent = useRef(opponent?.sent ?? 0);
  useEffect(() => {
    if (!opponent) return;
    if (opponent.sent > seenSent.current && !result) {
      for (let k = seenSent.current; k < opponent.sent; k += 1) attacked();
    }
    seenSent.current = opponent.sent;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opponent?.sent]);
  useEffect(() => {
    if (opponent?.status === 'done' && opponent.iWon !== null) finish(opponent.iWon ? 'win' : 'lose');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opponent?.status, opponent?.iWon]);

  /* --- the computer plays its own board --- */
  useEffect(() => {
    if (result || opponent) return;
    const remember = level === 'easy' ? 0.45 : 0.85;
    const t = window.setInterval(() => {
      const B = bot.current;
      const unmatched = B.deck.map((c, i) => (c.matched ? -1 : i)).filter((i) => i >= 0);
      if (!unmatched.length) return;
      const known = (face: number, not: number) => [...B.memory.entries()].find(([p, f]) => f === face && p !== not && !B.deck[p].matched)?.[0];
      // A pair it already knows?
      let a = -1;
      let b = -1;
      for (const [p, f] of B.memory) {
        if (B.deck[p].matched) continue;
        const q = known(f, p);
        if (q !== undefined) {
          a = p;
          b = q;
          break;
        }
      }
      if (a < 0) {
        const unseen = unmatched.filter((i) => !B.memory.has(i));
        a = (unseen.length ? unseen : unmatched)[Math.floor(Math.random() * (unseen.length ? unseen.length : unmatched.length))];
        const q = known(B.deck[a].face, a);
        if (q !== undefined) b = q;
        else {
          const rest = unmatched.filter((i) => i !== a && !B.memory.has(i));
          const pool = rest.length ? rest : unmatched.filter((i) => i !== a);
          b = pool[Math.floor(Math.random() * pool.length)];
        }
      }
      if (b < 0 || b === undefined) return;
      if (B.deck[a].face === B.deck[b].face) {
        B.deck[a].matched = true;
        B.deck[b].matched = true;
        B.memory.delete(a);
        B.memory.delete(b);
        B.charge += CHARGE_PER_PAIR;
        if (B.charge >= 1000) {
          B.charge = 0;
          attacked();
        }
      } else {
        B.charge = Math.max(0, B.charge - CHARGE_PER_MISS);
        if (Math.random() < remember) B.memory.set(a, B.deck[a].face);
        if (Math.random() < remember) B.memory.set(b, B.deck[b].face);
      }
      setBotCharge(B.charge);
      const left = pairsLeft(B.deck);
      setBotLeft(left);
      if (left === 0) finish('lose');
    }, level === 'easy' ? 1700 : 1100);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result, level, seed]);

  const restart = () => {
    const s = Math.floor(Math.random() * 2e9) + 1;
    setSeed(s);
    const d = newDeck(s);
    setMine(d);
    mineRef.current = d;
    bot.current = { deck: newDeck(s), memory: new Map(), charge: 0 };
    setOpen([]);
    setCharge(0);
    setBotLeft(PAIRS);
    setBotCharge(0);
    setResult(null);
  };

  const face = (f: number) => {
    if (f < MEMBER_CARDS) {
      const m = family[f];
      const [c1, c2] = MEMBER_BG[f % MEMBER_BG.length];
      return (
        <span className="absolute inset-0 flex flex-col items-center justify-center gap-1" style={{ background: `radial-gradient(circle at 50% 38%, ${c1}, ${c2})` }}>
          {m ? (
            <>
              <FaceCircle uid={m.uid} avatarKey={m.avatarKey} name={m.displayName} size={46} />
              <span className="max-w-[90%] truncate rounded bg-black/35 px-1 text-[10px] font-extrabold text-white">{m.displayName.split(' ')[0]}</span>
            </>
          ) : (
            <span className="text-[22px] font-black text-white/90">{f + 1}</span>
          )}
          <span className="pointer-events-none absolute inset-[4px] rounded-[8px] border border-white/30" />
        </span>
      );
    }
    return <Svg html={THINGS[f - MEMBER_CARDS].svg} />;
  };

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-[90] select-none overflow-hidden"
      style={{ background: 'radial-gradient(120% 80% at 50% 20%, #2A1A10 0%, #120A06 60%, #070403 100%)', paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' }}
      onPointerDown={() => unlockAudio()}
    >
      <div ref={shakeRef} className="mx-auto flex h-full max-w-md flex-col px-3">
        {/* Top: pairs left, the attack charge, back and sound */}
        <div className="flex items-center justify-between gap-2 py-2">
          <button type="button" onClick={() => (result ? onBack() : setAskLeave('back'))} aria-label="رجوع" className="flex h-9 w-9 items-center justify-center rounded-full text-[#E9E2D6] active:bg-white/10">
            <ArrowRight weight="bold" className="h-5 w-5" />
          </button>
          <div className="flex items-baseline gap-1.5 font-display font-extrabold" dir="ltr">
            <span className="text-[26px] leading-none text-white">{pairsLeft(mine)}</span>
            <span className="text-[13px] text-white/50">vs</span>
            <span className="text-[20px] leading-none text-white/60">{opponent ? opponent.left : botLeft}</span>
          </div>
          <div className="flex items-center gap-1">
          {!result && (
            <button
              type="button"
              onClick={() => setAskLeave('end')}
              className="flex items-center gap-1 rounded-full border border-white/15 px-2.5 py-1.5 text-[12px] font-bold text-[#E9E2D6] active:bg-white/10"
            >
              <Flag weight="fill" className="h-3.5 w-3.5 text-[#E07A6A]" /> إنهاء
            </button>
          )}
          <button
            type="button"
            aria-label={soundOn ? 'اكتم الصوت' : 'شغّل الصوت'}
            onClick={() => {
              settings.sound = !soundOn;
              setSoundOn(!soundOn);
            }}
            className="flex h-9 w-9 items-center justify-center rounded-full text-[#E9E2D6] active:bg-white/10"
          >
            {soundOn ? <SpeakerHigh weight="bold" className="h-5 w-5" /> : <SpeakerSlash weight="bold" className="h-5 w-5 opacity-60" />}
          </button>
          </div>
        </div>
        <div className="flex items-center justify-between text-[11.5px] font-bold text-white/55">
          <span className="flex items-center gap-1">
            <FaceCircle uid={me?.uid} avatarKey={me?.avatarKey || ''} name={me?.displayName || 'أنت'} size={20} />
            {me?.displayName || 'أنت'}
          </span>
          {opponent ? (
            <span className="flex items-center gap-1">
              {opponent.name}
              <FaceCircle uid={opponent.uid} avatarKey={opponent.avatarKey} name={opponent.name} size={20} />
            </span>
          ) : (
            <span className="flex items-center gap-1">
              {level === 'easy' ? 'الكمبيوتر (سهل)' : 'الكمبيوتر'} <Robot weight="duotone" className="h-4 w-4" />
            </span>
          )}
        </div>
        {/* Shuffle Attack charge: mine and the computer's */}
        <div className="mt-2 space-y-1">
          <div className="flex items-center gap-2">
            <Lightning weight="fill" className="h-4 w-4 text-[#FFD54A]" />
            <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-white/10">
              <div className="h-full rounded-full bg-gradient-to-l from-[#FFE27A] to-[#F2A900] transition-all duration-300" style={{ width: `${charge / 10}%` }} />
            </div>
            <span className="w-9 text-left font-display text-[12px] font-bold text-[#FFE27A]">{Math.round(charge / 10)}٪</span>
          </div>
          <div className={`flex items-center gap-2 opacity-60 ${opponent ? 'hidden' : ''}`}>
            <Robot weight="duotone" className="h-4 w-4 text-white" />
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
              <div className="h-full rounded-full bg-[#FF8A7A] transition-all duration-300" style={{ width: `${botCharge / 10}%` }} />
            </div>
            <span className="w-9" />
          </div>
        </div>

        {/* The cards */}
        <div className="relative mt-3 flex flex-1 items-start justify-center">
          <div className="grid w-full gap-1.5" style={{ gridTemplateColumns: `repeat(${COLS}, minmax(0, 1fr))`, maxWidth: 'min(100%, calc((100dvh - 210px) * 0.77 * 5 / 6))' }} dir="ltr">
            {mine.map((c, i) => {
              const up = c.matched || open.includes(i);
              return (
                <button
                  key={i}
                  type="button"
                  onClick={() => tap(i)}
                  aria-label={up ? 'مقلوبة' : 'ورقة'}
                  className={`arcane-card relative w-full ${moved.has(i) ? 'arcane-moved' : ''}`}
                  style={{ aspectRatio: '120 / 156' }}
                >
                  <span className={`arcane-inner ${up ? 'arcane-up' : ''}`}>
                    <span className="arcane-side overflow-hidden rounded-[10px]">
                      <Svg html={BACK} />
                    </span>
                    <span className={`arcane-side arcane-front overflow-hidden rounded-[10px] ${c.matched ? 'arcane-done' : ''}`}>{face(c.face)}</span>
                  </span>
                </button>
              );
            })}
          </div>
          {hitFlash > 0 && <span key={hitFlash} className="colorize-flash pointer-events-none absolute inset-0 rounded-xl" />}
          <div className="pointer-events-none absolute inset-x-0 top-1/3 flex flex-col items-center">
            {pops.map((p) => (
              <span key={p.id} className="colorize-word font-display text-[24px] font-black" style={{ color: p.color, textShadow: '0 2px 0 #000, 0 0 12px rgba(0,0,0,0.9)' }}>
                {p.text}
              </span>
            ))}
          </div>
        </div>
      </div>

      {result && (
        <div className="absolute inset-x-3 top-1/3 z-[95] flex items-center justify-between gap-3 rounded-2xl bg-black/80 p-3 backdrop-blur">
          <span className="flex items-center gap-2 text-[16px] font-extrabold text-[#F3D98B]">
            <Trophy weight="duotone" className="h-6 w-6 shrink-0" />
            {result === 'win'
              ? opponent?.reason === 'left'
                ? 'فزت، خصمك طلع 🏆'
                : 'فزت 🏆'
              : opponent
                ? opponent.reason === 'left'
                  ? 'خسرت بالانسحاب'
                  : `سبقك ${opponent.name} هالمرة`
                : 'سبقك الكمبيوتر هالمرة'}
          </span>
          <div className="flex gap-2">
            {!opponent && (
              <button type="button" onClick={restart} className="rounded-xl bg-[#D4AF37] px-3 py-2 text-[13px] font-extrabold text-[#1A110B]">
                مرة ثانية
              </button>
            )}
            {opponent && (
              <button
                type="button"
                disabled={rematching}
                onClick={() => {
                  setRematching(true);
                  opponent.onRematch().finally(() => setRematching(false));
                }}
                className="flex items-center gap-1 rounded-xl bg-[#D4AF37] px-3 py-2 text-[13px] font-extrabold text-[#1A110B] disabled:opacity-60"
              >
                <ArrowClockwise weight="bold" className="h-4 w-4" /> {rematching ? '…' : 'إعادة التحدي'}
              </button>
            )}
            <button type="button" onClick={onBack} className="rounded-xl border border-white/20 px-3 py-2 text-[13px] font-bold text-white/85">
              رجوع
            </button>
          </div>
        </div>
      )}

      {askLeave && (
        <div className="absolute inset-0 z-[99] flex items-center justify-center bg-black/60 p-6">
          <div className="w-full max-w-sm rounded-2xl bg-[#1B1612] p-4 text-center">
            <p className="mb-1 text-[15px] font-extrabold text-[#F1E6D4]">{askLeave === 'end' ? 'تنهي المباراة؟' : 'تطلع من المباراة؟'}</p>
            <p className="mb-4 text-[13px] text-[#B9A68A]">تنحسب عليك خسارة.</p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  recordOnce(recKey, uid, false);
                  if (askLeave === 'end' && opponent) {
                    // Online: the match ends here and the result shows, with «إعادة التحدي».
                    setAskLeave(false);
                    opponent.onEnd();
                    return;
                  }
                  opponent?.onLeave();
                  onBack();
                }}
                className="flex-1 rounded-xl bg-[#B3392C] py-2.5 text-[14px] font-extrabold text-white"
              >
                {askLeave === 'end' ? 'أنهيها' : 'أطلع'}
              </button>
              <button type="button" onClick={() => setAskLeave(false)} className="flex-1 rounded-xl border border-white/20 py-2.5 text-[14px] font-bold text-[#E8DAC6]">
                أكمّل
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ================= Online match ================= */

function OnlineArcane({ id, uid, members, onBack, onSwitch }: { id: string; uid: string; members: Member[]; onBack: () => void; onSwitch: (id: string) => void }) {
  const [g, setG] = useState<ArcaneGame | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  useEffect(() => watchGame(id, setG), [id]);

  // My challenge nobody answered in a minute: it's taken back.
  const createdMs = g?.createdAt?.toMillis() ?? 0;
  useEffect(() => {
    if (!g || g.status !== 'invite' || g.players[0] !== uid) return;
    const start = createdMs || Date.now();
    const t = window.setTimeout(() => void leave(g, uid), Math.max(0, start + INVITE_SECONDS * 1000 - Date.now()));
    return () => window.clearTimeout(t);
  }, [g?.id, g?.status, createdMs, uid]); // eslint-disable-line react-hooks/exhaustive-deps

  const doRematch = async () => {
    if (!g) return;
    const i = indexOf(g, uid);
    if (i < 0) return;
    const j = i === 0 ? 1 : 0;
    const meName = members.find((x) => x.uid === uid)?.displayName || g.names[i as 0 | 1] || 'واحد';
    const themName = members.find((x) => x.uid === g.players[j])?.displayName || g.names[j] || '…';
    setBusy(true);
    try {
      onSwitch(await rematch({ uid, name: meName }, { uid: g.players[j], name: themName }));
    } finally {
      setBusy(false);
    }
  };

  if (g === undefined || g === null) {
    return (
      <div dir="rtl" className="py-10 text-center text-[#B9A68A]">
        {g === undefined ? 'يحمّل…' : 'هالمباراة ما عادت موجودة.'}
        <button type="button" onClick={onBack} className="mx-auto mt-4 block rounded-xl border border-white/20 px-4 py-2 text-[13px] font-bold text-[#E8DAC6]">
          رجوع
        </button>
      </div>
    );
  }
  const me = indexOf(g, uid);
  if (me < 0) return null;
  const them = me === 0 ? 1 : 0;
  const m = members.find((x) => x.uid === g.players[them]);
  const name = m?.displayName || g.names[them] || '…';

  if (g.status === 'invite' || g.status === 'declined') {
    return (
      <div dir="rtl" className="space-y-3 py-6">
        <div className="flex items-center gap-2">
          <button type="button" onClick={onBack} aria-label="رجوع" className="flex h-10 w-10 items-center justify-center rounded-full text-[#D4AF37] active:bg-white/10">
            <ArrowRight weight="duotone" className="h-5 w-5" />
          </button>
          <h1 className="font-display text-lg font-extrabold text-[#F3D98B]">Arcane Decks · {name}</h1>
        </div>
        <div className="rounded-2xl bg-white/[0.05] p-4 text-center">
          {g.status === 'declined' ? (
            <>
              <p className="mb-3 text-[14px] text-[#E8DAC6]">{me === 0 ? 'ما رد أو ما قبل هالمرة.' : 'انلغى التحدي.'}</p>
              <div className="flex justify-center gap-2">
                <button type="button" disabled={busy} onClick={() => void doRematch()} className="flex items-center gap-1 rounded-xl bg-[#D4AF37] px-4 py-2 text-[13px] font-extrabold text-[#1A110B] disabled:opacity-60">
                  <ArrowClockwise weight="bold" className="h-4 w-4" /> تحدّه مرة ثانية
                </button>
                <button type="button" onClick={onBack} className="rounded-xl border border-white/20 px-4 py-2 text-[13px] font-bold text-[#E8DAC6]">
                  رجوع
                </button>
              </div>
            </>
          ) : me === 1 ? (
            <>
              <p className="mb-3 text-[15px] font-bold text-[#F1E6D4]">{name} يتحداك بـ Arcane Decks 🃏</p>
              <div className="flex gap-2">
                <button type="button" onClick={() => answer(g, true)} className="flex-1 rounded-2xl bg-[#D4AF37] py-3 font-extrabold text-[#1A110B]">
                  <Check weight="bold" className="ml-1 inline h-4 w-4" />أقبل
                </button>
                <button type="button" onClick={() => answer(g, false)} className="flex-1 rounded-2xl border border-[#D4AF37]/40 py-3 font-bold text-[#E8DAC6]">
                  <X className="ml-1 inline h-4 w-4" />بعدين
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="mb-3 text-[14px] text-[#E8DAC6]">وصله التحدي، ننتظره يقبل… وأول ما يقبل تبدأ المباراة عندكم الاثنين. لو ما رد خلال دقيقة ينلغى.</p>
              <button type="button" onClick={() => void leave(g, uid).then(onBack)} className="rounded-xl border border-white/20 px-4 py-2 text-[13px] font-bold text-[#E8DAC6]">
                إلغاء التحدي
              </button>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <ArcaneMatch
      uid={uid}
      members={members}
      level="normal"
      onBack={onBack}
      opponent={{
        key: g.id,
        seed: g.seed,
        name,
        uid: g.players[them],
        avatarKey: m?.avatarKey || '',
        left: g.left[them],
        sent: g.sent[them],
        status: g.status,
        iWon: g.status === 'done' ? g.winner === (me === 0 ? 'p0' : 'p1') : null,
        reason: g.reason,
        onLeft: (left) => void reportLeft(g.id, me as 0 | 1, left),
        onAttack: () => void sendAttack(g.id, me as 0 | 1),
        onLeave: () => void leave(g, uid),
        onEnd: () => void leave(g, uid),
        onRematch: doRematch,
      }}
    />
  );
}

/* ================= Lobby ================= */

export function ArcaneDecks(props: { uid: string; members: Member[]; openGameId?: string | null; onBack: () => void }) {
  const [level, setLevel] = useState<'easy' | 'normal' | null>(null);
  const [gameId, setGameId] = useState<string | null>(props.openGameId ?? null);
  const [games, setGames] = useState<ArcaneGame[]>([]);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const me = props.members.find((m) => m.uid === props.uid);
  useEffect(() => (level || gameId ? undefined : watchMyGames(props.uid, setGames)), [level, gameId, props.uid]);

  if (level) return <ArcaneMatch uid={props.uid} members={props.members} level={level} onBack={() => setLevel(null)} />;
  if (gameId) return <OnlineArcane key={gameId} id={gameId} uid={props.uid} members={props.members} onBack={() => setGameId(null)} onSwitch={setGameId} />;

  const others = props.members.filter((m) => m.uid !== props.uid && m.approvalStatus === 'approved');
  const live = games.filter((g) => g.status === 'invite' || g.status === 'playing');
  const nameOf = (g: ArcaneGame, u: string) => props.members.find((m) => m.uid === u)?.displayName || g.names[g.players.indexOf(u)] || '…';

  return (
    <div dir="rtl" className="space-y-3">
      <div className="flex items-center gap-2">
        <button type="button" onClick={props.onBack} aria-label="رجوع" className="flex h-10 w-10 items-center justify-center rounded-full text-[#D4AF37] active:bg-white/10">
          <ArrowRight weight="duotone" className="h-5 w-5" />
        </button>
        <h1 className="font-display text-lg font-extrabold text-[#F3D98B]">Arcane Decks 🃏</h1>
      </div>
      <p className="text-[12.5px] leading-6 text-[#B9A68A]">
        ٣٠ ورقة: وجوه ٩ من الشباب و٦ من أغراض الديوانية، كل وحدة مرتين. اقلب ورقتين وطابقها، واللي يخلص الـ١٥ زوج قبل خصمه يفوز. كل زوج يعبّي عداد الهجمة ⚡، وكل غلطة تنقّص منه شوي. أول ما يوصل ١٠٠٪ تنطلق الهجمة لحالها وتخربط أماكن أوراق خصمك المقلوبة.
      </p>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={() => setPicking(true)} className="col-span-2 flex items-center justify-center gap-2 rounded-2xl bg-[#D4AF37] py-3.5 text-[15px] font-extrabold text-[#1A110B]">
          <Sword weight="duotone" className="h-5 w-5" /> تحدّى واحد من الربع
        </button>
        <button type="button" onClick={() => setLevel('easy')} className="flex items-center justify-center gap-1.5 rounded-2xl border border-[#D4AF37]/35 py-3 text-[13px] font-bold text-[#E8DAC6]">
          <Robot weight="duotone" className="h-5 w-5 text-[#D4AF37]" /> كمبيوتر سهل
        </button>
        <button type="button" onClick={() => setLevel('normal')} className="flex items-center justify-center gap-1.5 rounded-2xl border border-[#D4AF37]/35 py-3 text-[13px] font-bold text-[#E8DAC6]">
          <Robot weight="duotone" className="h-5 w-5 text-[#D4AF37]" /> كمبيوتر قوي
        </button>
      </div>

      {picking && (
        <div className="space-y-1.5 rounded-2xl bg-white/[0.04] p-2">
          <p className="px-1 text-[12.5px] font-bold text-[#D4AF37]">مين تتحدى؟</p>
          {others.length === 0 && <p className="p-3 text-center text-[12.5px] text-[#8E7963]">ما فيه أحد غيرك للحين.</p>}
          {others.map((m) => (
            <button
              key={m.uid}
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const id = await challenge({ uid: props.uid, name: me?.displayName || 'واحد' }, { uid: m.uid, name: m.displayName });
                  setPicking(false);
                  setGameId(id);
                } finally {
                  setBusy(false);
                }
              }}
              className="flex w-full items-center gap-2.5 rounded-xl px-2 py-2 active:bg-white/10"
            >
              <FaceCircle uid={m.uid} avatarKey={m.avatarKey} name={m.displayName} size={34} offline={m.presence !== 'online'} />
              <span className="flex-1 truncate text-right text-[14px] font-bold text-[#F1E6D4]">{m.displayName}</span>
              <Sword className="h-4 w-4 text-[#D4AF37]" />
            </button>
          ))}
        </div>
      )}

      {live.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[13px] font-extrabold text-[#F3D98B]">مبارياتك الحين</p>
          {live.map((g) => {
            const opp = g.players[0] === props.uid ? g.players[1] : g.players[0];
            const waitingMe = g.status === 'invite' && g.players[1] === props.uid;
            return (
              <button key={g.id} type="button" onClick={() => setGameId(g.id)} className="flex w-full items-center gap-2.5 rounded-xl bg-white/[0.05] px-3 py-2.5">
                <FaceCircle uid={opp} avatarKey={props.members.find((m) => m.uid === opp)?.avatarKey || ''} name={nameOf(g, opp)} size={30} />
                <span className="flex-1 truncate text-right text-[13.5px] font-bold text-[#F1E6D4]">{nameOf(g, opp)}</span>
                <span className={`text-[12px] font-bold ${waitingMe || g.status === 'playing' ? 'text-[#3DDC84]' : 'text-[#B9A68A]'}`}>
                  {waitingMe ? 'يتحداك!' : g.status === 'invite' ? 'ننتظره يقبل' : 'شغّالة'}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
