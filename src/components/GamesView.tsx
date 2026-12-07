import React, { useEffect, useRef, useState } from 'react';
import { ChampionsBoard } from '../games/ChampionsBoard';
import { recordGameResult } from '../games/gameStats';
import { Plot4 } from '../games/plot4/Plot4Game';
import { Colorize } from '../games/colorize/ColorizeGame';
import { ArcaneDecks } from '../games/arcane/ArcaneGame';
import { Se2d } from '../games/se2d/Se2dGame';
import type { Member } from '../types/diwaniya';

const RetroLauncher = React.lazy(() => import('../retro/RetroLauncher'));
import {
  ArrowCounterClockwise,
  ArrowRight,
  Brain,
  Check,
  Coffee,
  Coins,
  Compass,
  Crown,
  Fire,
  GameController,
  GridFour,
  MoonStars,
  Mosque,
  Question,
  Trophy,
  Users,
  X,
} from '@phosphor-icons/react';

type ActiveGame = 'hub' | 'quiz' | 'xo' | 'memory' | 'retro' | 'plot4' | 'colorize' | 'arcane' | 'se2d';

interface QuizQuestion {
  id: string;
  question: string;
  options: string[];
  answerIndex: number;
  note: string;
}

const NAJDI_QUESTIONS: QuizQuestion[] = [
  {
    id: 'q1',
    question: 'أكمل المثل الشعبي: اللي ما يعرف الصقر...',
    options: ['يشويه', 'يبيعه', 'يطيره', 'يخاف منه'],
    answerIndex: 0,
    note: 'يُضرب للي ما يقدّر قيمة الشيء الثمين.',
  },
  {
    id: 'q2',
    question: 'أكمل المثل: مدّ رجولك على قد...',
    options: ['سفرك', 'لحافك', 'خطوتك', 'بيتك'],
    answerIndex: 1,
    note: 'يعني الواحد يعيش ويمشي على قد حاله وإمكاناته.',
  },
  {
    id: 'q3',
    question: 'لغز: شيء إذا شرب الماء مات، وش هو؟',
    options: ['السحاب', 'النار', 'الجمل', 'الرمل'],
    answerIndex: 1,
    note: 'النار تنطفي أول ما يجيها الماء.',
  },
  {
    id: 'q4',
    question: 'أكمل المثل النجدي: الطيب ما يضيع عند...',
    options: ['الأجاويد', 'الغريب', 'البعيد', 'السوق'],
    answerIndex: 0,
    note: 'أهل الكرم والمروءة يردّون المعروف.',
  },
  {
    id: 'q5',
    question: 'وش يسمى الفنجال الأول في مجلس القهوة العربية؟',
    options: ['فنجال السيف', 'فنجال الهيف', 'فنجال الكيف', 'فنجال الضيف'],
    answerIndex: 1,
    note: 'فنجال الهيف يشربه المضيف قبل ضيوفه عشان يطمنهم إن القهوة طيبة.',
  },
  {
    id: 'q6',
    question: 'أكمل المثل: الصبر مفتاح...',
    options: ['الخير', 'الفرج', 'الرزق', 'المجلس'],
    answerIndex: 1,
    note: 'الصبر يفتح كل باب مسدود.',
  },
  {
    id: 'q7',
    question: 'لغز: أمشي بدون رجلين وأبكي بدون عيون، من أنا؟',
    options: ['الريح', 'السحابة', 'الليل', 'النجمة'],
    answerIndex: 1,
    note: 'السحابة تمشي بالهواء وتمطر.',
  },
  {
    id: 'q8',
    question: 'أكمل المثل: الجار قبل...',
    options: ['السفر', 'الدار', 'الضيف', 'الطريق'],
    answerIndex: 1,
    note: 'الواحد يتخير الجيران الطيبين قبل ما يشتري البيت.',
  },
];

function playTone(freq: number, durationSec = 0.08) {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.06, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + durationSec);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + durationSec);
    setTimeout(() => ctx.close().catch(() => {}), durationSec * 1000 + 80);
  } catch {
    // Ignore audio context restriction gracefully
  }
}

/** One group on the games tab (الورق / التحديات / الألعاب الفردية). */
const GamesSection: React.FC<{ emoji: string; title: string; hint?: string; children?: React.ReactNode }> = ({
  emoji,
  title,
  hint,
  children,
}) => (
  <section className="space-y-2.5">
    <h2 className="font-display text-base font-extrabold text-[#F3D98B]">
      <span aria-hidden>{emoji}</span> {title}
    </h2>
    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
      {children}
      {hint && (
        <div className="rounded-3xl border border-dashed border-[#D4AF37]/25 bg-[#140C07]/60 p-5 text-center text-xs font-bold text-[#8E7963]">
          {hint}
        </div>
      )}
    </div>
  </section>
);

/* ---------------- GAME 1: NAJDI PROVERBS & RIDDLES ---------------- */
const NajdiQuizGame: React.FC<{ onBack: () => void; uid?: string }> = ({ onBack, uid }) => {
  const [phase, setPhase] = useState<'MENU' | 'PLAYING' | 'ROUND_SUMMARY'>('MENU');
  const [idx, setIdx] = useState(0);
  const [score, setScore] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);

  const currentQ = NAJDI_QUESTIONS[idx];

  const handleStart = () => {
    setIdx(0);
    setScore(0);
    setPicked(null);
    setPhase('PLAYING');
  };

  const handlePick = (optIdx: number) => {
    if (picked !== null) return;
    setPicked(optIdx);
    const correct = optIdx === currentQ.answerIndex;
    if (correct) {
      setScore((s) => s + 1);
      playTone(620, 0.11);
    } else {
      playTone(240, 0.12);
    }
  };

  const handleNext = () => {
    if (idx + 1 >= NAJDI_QUESTIONS.length) {
      setPhase('ROUND_SUMMARY');
      void recordGameResult(uid, 'quiz', { points: score, win: score >= 6 });
    } else {
      setIdx((i) => i + 1);
      setPicked(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-[#D4AF37]/30 bg-[#1E130C] px-3 text-xs font-bold text-[#F3D98B]"
        >
          <ArrowRight weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
          <span>كل الألعاب</span>
        </button>
        <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[#F3D98B] tabular-nums">
          <Trophy weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
          <span>النقاط: {score}</span>
        </div>
      </div>

      {phase === 'MENU' && (
        <div className="rounded-3xl border border-[#D4AF37]/30 bg-[#1E130C] p-6 text-center space-y-4 shadow-xl">
          <Question weight="duotone" className="mx-auto h-14 w-14 text-[#D4AF37]" />
          <h2 className="font-display text-xl font-extrabold text-[#F3D98B]">
            ألغاز وأمثال نجدية
          </h2>
          <p className="text-xs leading-relaxed text-[#B9A590]">
            اختبر معرفتك بالأمثال الشعبية وألغاز المجالس — ٨ أسئلة سريعة تتحدى فيها الربع.
          </p>
          <button
            type="button"
            onClick={handleStart}
            className="w-full min-h-[48px] rounded-2xl bg-[#D4AF37] text-sm font-extrabold text-[#1A110B]"
          >
            ابدأ التحدي
          </button>
        </div>
      )}

      {phase === 'PLAYING' && (
        <div className="rounded-3xl border border-[#D4AF37]/30 bg-[#1E130C] p-5 space-y-4 shadow-xl">
          <div className="flex items-center justify-between text-xs text-[#B9A590] tabular-nums">
            <span>سؤال {idx + 1} من {NAJDI_QUESTIONS.length}</span>
            <span>النتيجة: {score}</span>
          </div>

          <h3 className="font-display text-lg font-extrabold text-[#F7EFE4] leading-relaxed">
            {currentQ.question}
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {currentQ.options.map((opt, optIdx) => {
              const isPicked = picked === optIdx;
              const isRight = optIdx === currentQ.answerIndex;
              let btnStyle =
                'border-[#D4AF37]/25 bg-[#140C07] text-[#F7EFE4] hover:border-[#D4AF37]';
              if (picked !== null) {
                if (isRight) {
                  btnStyle = 'border-emerald-500 bg-emerald-950/60 text-emerald-200';
                } else if (isPicked) {
                  btnStyle = 'border-red-500 bg-red-950/60 text-red-200';
                } else {
                  btnStyle = 'border-[#D4AF37]/10 bg-[#140C07]/50 text-[#8E7963]';
                }
              }

              return (
                <button
                  key={opt}
                  type="button"
                  disabled={picked !== null}
                  onClick={() => handlePick(optIdx)}
                  className={`min-h-[48px] flex items-center justify-between rounded-2xl border px-4 text-sm font-bold transition-colors ${btnStyle}`}
                >
                  <span>{opt}</span>
                  {picked !== null && isRight && (
                    <Check weight="duotone" className="h-4 w-4 text-emerald-400" />
                  )}
                  {picked !== null && isPicked && !isRight && (
                    <X weight="duotone" className="h-4 w-4 text-red-400" />
                  )}
                </button>
              );
            })}
          </div>

          {picked !== null && (
            <div className="rounded-2xl border border-[#D4AF37]/25 bg-[#140C07] p-3.5 space-y-3">
              <p className="text-xs leading-relaxed text-[#E8DAC6]">{currentQ.note}</p>
              <button
                type="button"
                onClick={handleNext}
                className="w-full min-h-[44px] rounded-xl bg-[#D4AF37] text-xs font-extrabold text-[#1A110B]"
              >
                {idx + 1 >= NAJDI_QUESTIONS.length ? 'شوف النتيجة' : 'السؤال اللي بعده'}
              </button>
            </div>
          )}
        </div>
      )}

      {phase === 'ROUND_SUMMARY' && (
        <div className="rounded-3xl border border-[#D4AF37]/40 bg-[#1E130C] p-6 text-center space-y-4 shadow-xl">
          <Crown weight="duotone" className="mx-auto h-14 w-14 text-[#D4AF37]" />
          <h2 className="font-display text-xl font-extrabold text-[#F3D98B]">
            كفو والله!
          </h2>
          <p className="text-sm font-bold text-[#F7EFE4] tabular-nums">
            جبت {score} من {NAJDI_QUESTIONS.length}
          </p>
          <p className="text-xs text-[#B9A590]">
            {score >= 6
              ? 'راعي سوالف وأمثال ما شاء الله عليك.'
              : 'ممتاز، جرّب مرة ثانية تجيب الدرجة الكاملة.'}
          </p>
          <button
            type="button"
            onClick={handleStart}
            className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-2xl bg-[#D4AF37] text-sm font-extrabold text-[#1A110B]"
          >
            <ArrowCounterClockwise weight="duotone" className="h-5 w-5 text-[#1A110B]" />
            <span>العب مرة ثانية</span>
          </button>
        </div>
      )}
    </div>
  );
};

/* ---------------- GAME 2: XO DIWANIYA ---------------- */
const WIN_LINES = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];

function evaluateBoard(board: Array<'X' | 'O' | null>): {
  winner: 'X' | 'O' | 'draw' | null;
  line: number[];
} {
  for (const [a, b, c] of WIN_LINES) {
    if (board[a] && board[a] === board[b] && board[a] === board[c]) {
      return { winner: board[a], line: [a, b, c] };
    }
  }
  if (board.every(Boolean)) {
    return { winner: 'draw', line: [] };
  }
  return { winner: null, line: [] };
}

function chooseBotMove(board: Array<'X' | 'O' | null>): number {
  const empty = board
    .map((v, i) => (v === null ? i : -1))
    .filter((i) => i !== -1);
  if (empty.length === 0) return -1;

  // 1. Win if possible
  for (const i of empty) {
    const copy = [...board];
    copy[i] = 'O';
    if (evaluateBoard(copy).winner === 'O') return i;
  }
  // 2. Block player X
  for (const i of empty) {
    const copy = [...board];
    copy[i] = 'X';
    if (evaluateBoard(copy).winner === 'X') return i;
  }
  // 3. Center or corners
  if (board[4] === null) return 4;
  const corners = [0, 2, 6, 8].filter((i) => board[i] === null);
  if (corners.length > 0) {
    return corners[Math.floor(Math.random() * corners.length)];
  }
  return empty[Math.floor(Math.random() * empty.length)];
}

const XoGame: React.FC<{ onBack: () => void; uid?: string }> = ({ onBack, uid }) => {
  const [vsBot, setVsBot] = useState(true);
  const [board, setBoard] = useState<Array<'X' | 'O' | null>>(Array(9).fill(null));
  const [turn, setTurn] = useState<'X' | 'O'>('X');
  const [scores, setScores] = useState({ x: 0, o: 0, draws: 0 });
  const [botThinking, setBotThinking] = useState(false);

  const { winner, line } = evaluateBoard(board);

  // A finished round against the computer counts on «لوحة الأبطال» (win 3, draw 1).
  const recordedRef = useRef(false);
  useEffect(() => {
    if (!winner) {
      recordedRef.current = false;
      return;
    }
    if (!vsBot || recordedRef.current) return;
    recordedRef.current = true;
    void recordGameResult(uid, 'xo', { points: winner === 'X' ? 3 : winner === 'draw' ? 1 : 0, win: winner === 'X' });
  }, [winner, vsBot, uid]);

  useEffect(() => {
    if (!vsBot || turn !== 'O' || winner) return;
    setBotThinking(true);
    const timer = window.setTimeout(() => {
      const move = chooseBotMove(board);
      if (move !== -1) {
        const next = [...board];
        next[move] = 'O';
        setBoard(next);
        const res = evaluateBoard(next);
        if (res.winner === 'O') {
          setScores((s) => ({ ...s, o: s.o + 1 }));
          playTone(280, 0.14);
        } else if (res.winner === 'draw') {
          setScores((s) => ({ ...s, draws: s.draws + 1 }));
          playTone(400, 0.1);
        } else {
          setTurn('X');
          playTone(460, 0.06);
        }
      }
      setBotThinking(false);
    }, 450);
    return () => window.clearTimeout(timer);
  }, [vsBot, turn, winner, board]);

  const handleCellTap = (idx: number) => {
    if (board[idx] || winner || botThinking) return;
    if (vsBot && turn === 'O') return;
    const next = [...board];
    next[idx] = turn;
    setBoard(next);
    const res = evaluateBoard(next);
    if (res.winner === 'X') {
      setScores((s) => ({ ...s, x: s.x + 1 }));
      playTone(660, 0.14);
    } else if (res.winner === 'O') {
      setScores((s) => ({ ...s, o: s.o + 1 }));
      playTone(660, 0.14);
    } else if (res.winner === 'draw') {
      setScores((s) => ({ ...s, draws: s.draws + 1 }));
      playTone(400, 0.1);
    } else {
      setTurn(turn === 'X' ? 'O' : 'X');
      playTone(520, 0.06);
    }
  };

  const resetRound = (nextMode?: boolean) => {
    if (typeof nextMode === 'boolean') setVsBot(nextMode);
    setBoard(Array(9).fill(null));
    setTurn('X');
    setBotThinking(false);
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-[#D4AF37]/30 bg-[#1E130C] px-3 text-xs font-bold text-[#F3D98B]"
        >
          <ArrowRight weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
          <span>كل الألعاب</span>
        </button>

        <div className="flex items-center gap-1 rounded-xl bg-[#140C07] p-1 border border-[#D4AF37]/20">
          <button
            type="button"
            onClick={() => resetRound(true)}
            className={`min-h-[36px] rounded-lg px-3 text-xs font-bold transition-colors ${
              vsBot ? 'bg-[#8B1E1E] text-[#FFF8EB]' : 'text-[#B9A590]'
            }`}
          >
            ضد الكمبيوتر
          </button>
          <button
            type="button"
            onClick={() => resetRound(false)}
            className={`min-h-[36px] rounded-lg px-3 text-xs font-bold transition-colors ${
              !vsBot ? 'bg-[#8B1E1E] text-[#FFF8EB]' : 'text-[#B9A590]'
            }`}
          >
            لاعبين
          </button>
        </div>
      </div>

      <div className="rounded-3xl border border-[#D4AF37]/30 bg-[#1E130C] p-5 space-y-4 shadow-xl">
        <div className="grid grid-cols-3 gap-2 text-center text-xs tabular-nums">
          <div className="rounded-2xl bg-[#140C07] border border-[#D4AF37]/20 py-2">
            <p className="text-[#B9A590]">لاعب X</p>
            <p className="text-base font-extrabold text-[#F3D98B]">{scores.x}</p>
          </div>
          <div className="rounded-2xl bg-[#140C07] border border-[#D4AF37]/20 py-2">
            <p className="text-[#B9A590]">تعادل</p>
            <p className="text-base font-extrabold text-[#E8DAC6]">{scores.draws}</p>
          </div>
          <div className="rounded-2xl bg-[#140C07] border border-[#D4AF37]/20 py-2">
            <p className="text-[#B9A590]">{vsBot ? 'الكمبيوتر O' : 'لاعب O'}</p>
            <p className="text-base font-extrabold text-[#D4AF37]">{scores.o}</p>
          </div>
        </div>

        <p className="text-center text-xs font-bold text-[#F3D98B]">
          {winner === 'X'
            ? 'فاز X — كفو!'
            : winner === 'O'
              ? vsBot
                ? 'فاز الكمبيوتر — عوضها الجاية!'
                : 'فاز O — كفو!'
              : winner === 'draw'
                ? 'تعادل!'
                : botThinking
                  ? 'دور الكمبيوتر يفكر...'
                  : `الدور على ${turn}`}
        </p>

        <div dir="ltr" className="mx-auto grid max-w-[280px] grid-cols-3 gap-2.5">
          {board.map((cell, i) => {
            const isWin = line.includes(i);
            return (
              <button
                key={i}
                type="button"
                onClick={() => handleCellTap(i)}
                className={`aspect-square rounded-2xl border text-3xl font-extrabold flex items-center justify-center transition-transform active:scale-95 ${
                  isWin
                    ? 'border-[#D4AF37] bg-[#8B1E1E] text-[#F3D98B] shadow-lg'
                    : 'border-[#D4AF37]/25 bg-[#140C07] text-[#F7EFE4]'
                }`}
              >
                {cell === 'X' ? (
                  <X weight="duotone" className="h-9 w-9 text-[#F3D98B]" />
                ) : cell === 'O' ? (
                  <Crown weight="duotone" className="h-9 w-9 text-[#D4AF37]" />
                ) : null}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => resetRound()}
          className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-2xl bg-[#D4AF37] text-xs font-extrabold text-[#1A110B]"
        >
          <ArrowCounterClockwise weight="duotone" className="h-4 w-4 text-[#1A110B]" />
          <span>جولة جديدة</span>
        </button>
      </div>
    </div>
  );
};

/* ---------------- GAME 3: DIWANIYA MEMORY MATCH ---------------- */
const MEMORY_SYMBOL_KEYS = [
  'crown',
  'coffee',
  'fire',
  'moon',
  'mosque',
  'coins',
  'compass',
  'trophy',
] as const;

type MemorySymbolKey = (typeof MEMORY_SYMBOL_KEYS)[number];

interface MemoryCard {
  uid: number;
  symbol: MemorySymbolKey;
  matched: boolean;
}

function buildShuffledDeck(): MemoryCard[] {
  const doubled = [...MEMORY_SYMBOL_KEYS, ...MEMORY_SYMBOL_KEYS].map((symbol, idx) => ({
    uid: idx,
    symbol,
    matched: false,
  }));
  for (let i = doubled.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [doubled[i], doubled[j]] = [doubled[j], doubled[i]];
  }
  return doubled;
}

const MemorySymbolIcon: React.FC<{ symbol: MemorySymbolKey }> = ({ symbol }) => {
  const cls = 'h-7 w-7 text-[#D4AF37]';
  switch (symbol) {
    case 'crown':
      return <Crown weight="duotone" className={cls} />;
    case 'coffee':
      return <Coffee weight="duotone" className={cls} />;
    case 'fire':
      return <Fire weight="duotone" className={cls} />;
    case 'moon':
      return <MoonStars weight="duotone" className={cls} />;
    case 'mosque':
      return <Mosque weight="duotone" className={cls} />;
    case 'coins':
      return <Coins weight="duotone" className={cls} />;
    case 'compass':
      return <Compass weight="duotone" className={cls} />;
    case 'trophy':
      return <Trophy weight="duotone" className={cls} />;
  }
};

const MemoryMatchGame: React.FC<{ onBack: () => void; uid?: string }> = ({ onBack, uid }) => {
  const [cards, setCards] = useState<MemoryCard[]>(() => buildShuffledDeck());
  const [flippedIndices, setFlippedIndices] = useState<number[]>([]);
  const [moves, setMoves] = useState(0);
  const [locked, setLocked] = useState(false);

  const matchedCount = cards.filter((c) => c.matched).length;
  const allMatched = matchedCount === cards.length;

  // Finishing the board counts: fewer moves, more points (8 moves = 12, at least 1).
  const recordedRef = useRef(false);
  useEffect(() => {
    if (!allMatched) {
      recordedRef.current = false;
      return;
    }
    if (recordedRef.current) return;
    recordedRef.current = true;
    void recordGameResult(uid, 'memory', { points: Math.max(1, 12 - Math.max(0, moves - 8)), win: true });
  }, [allMatched, moves, uid]);

  const handleRestart = () => {
    setCards(buildShuffledDeck());
    setFlippedIndices([]);
    setMoves(0);
    setLocked(false);
  };

  const handleFlip = (idx: number) => {
    if (locked || cards[idx].matched || flippedIndices.includes(idx)) return;
    const nextFlipped = [...flippedIndices, idx];
    setFlippedIndices(nextFlipped);
    playTone(480, 0.05);

    if (nextFlipped.length === 2) {
      setMoves((m) => m + 1);
      setLocked(true);
      const [first, second] = nextFlipped;
      if (cards[first].symbol === cards[second].symbol) {
        window.setTimeout(() => {
          setCards((prev) =>
            prev.map((c, i) =>
              i === first || i === second ? { ...c, matched: true } : c
            )
          );
          setFlippedIndices([]);
          setLocked(false);
          playTone(680, 0.1);
        }, 280);
      } else {
        window.setTimeout(() => {
          setFlippedIndices([]);
          setLocked(false);
        }, 700);
      }
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-[#D4AF37]/30 bg-[#1E130C] px-3 text-xs font-bold text-[#F3D98B]"
        >
          <ArrowRight weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
          <span>كل الألعاب</span>
        </button>
        <div className="text-xs font-bold text-[#F3D98B] tabular-nums">
          الحركات: {moves} · الأزواج: {matchedCount / 2}/8
        </div>
      </div>

      <div className="rounded-3xl border border-[#D4AF37]/30 bg-[#1E130C] p-5 space-y-4 shadow-xl">
        <div dir="ltr" className="mx-auto grid max-w-[320px] grid-cols-4 gap-2.5">
          {cards.map((card, i) => {
            const revealed = card.matched || flippedIndices.includes(i);
            return (
              <button
                key={card.uid}
                type="button"
                onClick={() => handleFlip(i)}
                className={`aspect-square rounded-2xl border flex items-center justify-center transition-transform active:scale-95 ${
                  card.matched
                    ? 'border-[#D4AF37] bg-[#2E1A10]'
                    : revealed
                      ? 'border-[#D4AF37]/60 bg-[#140C07]'
                      : 'border-[#D4AF37]/25 bg-[#2A1B12] hover:border-[#D4AF37]/60'
                }`}
              >
                {revealed ? (
                  <MemorySymbolIcon symbol={card.symbol} />
                ) : (
                  <Crown weight="duotone" className="h-5 w-5 text-[#D4AF37]/35" />
                )}
              </button>
            );
          })}
        </div>

        {allMatched && (
          <div className="rounded-2xl border border-[#D4AF37]/40 bg-[#140C07] p-4 text-center space-y-2">
            <p className="font-display text-base font-extrabold text-[#F3D98B]">
              ما شاء الله عليك! خلصتها في {moves} حركة
            </p>
          </div>
        )}

        <button
          type="button"
          onClick={handleRestart}
          className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-2xl bg-[#D4AF37] text-xs font-extrabold text-[#1A110B]"
        >
          <ArrowCounterClockwise weight="duotone" className="h-4 w-4 text-[#1A110B]" />
          <span>{allMatched ? 'العب مرة ثانية' : 'إعادة خلط الورق'}</span>
        </button>
      </div>
    </div>
  );
};

export const GamesView: React.FC<{
  currentUid?: string;
  isAdmin?: boolean;
  /** Approved member (reads/writes «لوحة الأبطال» and the shared shelf). */
  canPlay?: boolean;
  members?: Member[];
  /** A match to open (from a notification or the challenge banner), with a nonce so the same one reopens. */
  openGame?: { game: 'plot4' | 'arcane' | 'se2d'; id: string; nonce: number } | null;
}> = ({ currentUid, isAdmin = false, canPlay = false, members = [], openGame = null }) => {
  const [activeGame, setActiveGame] = useState<ActiveGame>(openGame ? openGame.game : 'hub');
  useEffect(() => {
    if (openGame) setActiveGame(openGame.game);
  }, [openGame]);
  const openPlot4 = openGame?.game === 'plot4' ? openGame : null;
  const openArcane = openGame?.game === 'arcane' ? openGame : null;
  const openSe2d = openGame?.game === 'se2d' ? openGame : null;

  if (activeGame === 'plot4' && currentUid) {
    return (
      <div className="pb-6 max-w-2xl mx-auto">
        <Plot4
          key={openPlot4?.nonce ?? 0}
          uid={currentUid}
          members={members}
          openGameId={openPlot4?.id ?? null}
          onBack={() => setActiveGame('hub')}
        />
      </div>
    );
  }

  if (activeGame === 'colorize' && currentUid) {
    return (
      <div className="pb-6 max-w-2xl mx-auto">
        <Colorize uid={currentUid} members={members} onBack={() => setActiveGame('hub')} />
      </div>
    );
  }

  if (activeGame === 'arcane' && currentUid) {
    return (
      <div className="pb-6 max-w-2xl mx-auto">
        <ArcaneDecks
          key={openArcane?.nonce ?? 0}
          uid={currentUid}
          members={members}
          openGameId={openArcane?.id ?? null}
          onBack={() => setActiveGame('hub')}
        />
      </div>
    );
  }

  if (activeGame === 'se2d' && currentUid) {
    return (
      <div className="pb-6 max-w-2xl mx-auto">
        <Se2d
          key={openSe2d?.nonce ?? 0}
          uid={currentUid}
          members={members}
          openGameId={openSe2d?.id ?? null}
          onBack={() => setActiveGame('hub')}
        />
      </div>
    );
  }

  if (activeGame === 'retro') {
    return (
      <React.Suspense
        fallback={<div className="py-16 text-center text-sm text-[#B9A590]">يجهّز الألعاب...</div>}
      >
        <RetroLauncher
          currentUid={currentUid}
          isAdmin={isAdmin}
          canPlay={canPlay}
          onBack={() => setActiveGame('hub')}
        />
      </React.Suspense>
    );
  }

  if (activeGame === 'quiz') {
    return (
      <div className="pb-6 max-w-2xl mx-auto">
        <NajdiQuizGame uid={currentUid} onBack={() => setActiveGame('hub')} />
      </div>
    );
  }
  if (activeGame === 'xo') {
    return (
      <div className="pb-6 max-w-2xl mx-auto">
        <XoGame uid={currentUid} onBack={() => setActiveGame('hub')} />
      </div>
    );
  }
  if (activeGame === 'memory') {
    return (
      <div className="pb-6 max-w-2xl mx-auto">
        <MemoryMatchGame uid={currentUid} onBack={() => setActiveGame('hub')} />
      </div>
    );
  }

  return (
    <div className="space-y-4 pb-6 max-w-3xl mx-auto">
      <div className="flex items-center gap-2.5">
        <GameController weight="duotone" className="h-7 w-7 text-[#D4AF37] shrink-0" />
        <div>
          <h1 className="font-display text-xl font-extrabold text-[#F3D98B]">
            ألعاب الديوانية
          </h1>
          <p className="text-xs text-[#B9A590]">
            تحديات خفيفة ومسلية للربع بالمجلس
          </p>
        </div>
      </div>

      <ChampionsBoard enabled={canPlay} />

      <GamesSection emoji="🃏" title="الورق" hint="قريب: الهاند">
        <button
          type="button"
          onClick={() => setActiveGame('memory')}
          className="rounded-3xl border border-[#D4AF37]/30 bg-[#1E130C] p-5 text-right space-y-3 shadow-lg hover:border-[#D4AF37] transition-colors"
        >
          <Brain weight="duotone" className="h-9 w-9 text-[#D4AF37]" />
          <h2 className="font-display text-base font-extrabold text-[#F7EFE4]">
            ذاكرة الديوانية
          </h2>
          <p className="text-xs leading-relaxed text-[#B9A590]">
            طابق رموز المجلس الذهبية بأقل عدد من الحركات.
          </p>
          <span className="inline-block text-xs font-extrabold text-[#D4AF37]">
            العب الحين
          </span>
        </button>
      </GamesSection>

      <GamesSection emoji="⚔️" title="التحديات">
        {canPlay && (
          <button
            type="button"
            onClick={() => setActiveGame('plot4')}
            className="overflow-hidden rounded-3xl border border-[#D4AF37]/30 bg-[#0E0B09] text-right shadow-lg hover:border-[#D4AF37] transition-colors"
          >
            <img src="/plot4/card.webp" alt="" className="block aspect-[16/9] w-full object-cover" loading="lazy" />
            <div className="space-y-1.5 p-4">
              <h2 className="sr-only">Plot4</h2>
              <p className="text-xs leading-relaxed text-[#E8DAC6]">
                أربعة على خط بصناديق حمرا وصفرا، فيها قفل وسهم ودوائر. تحدّى الربع أو الكمبيوتر.
              </p>
              <span className="inline-block text-xs font-extrabold text-[#D4AF37]">العب الحين</span>
            </div>
          </button>
        )}
        {canPlay && (
          <button
            type="button"
            onClick={() => setActiveGame('colorize')}
            className="overflow-hidden rounded-3xl border border-[#D4AF37]/30 bg-[#070B16] text-right shadow-lg hover:border-[#D4AF37] transition-colors"
          >
            <img src="/colorize/card.webp" alt="" className="block aspect-[16/9] w-full object-cover" loading="lazy" />
            <div className="space-y-1.5 p-4">
              <h2 className="sr-only">Colorize</h2>
              <p className="text-xs leading-relaxed text-[#E8DAC6]">
                لوّن الكرات، امسح صفوفك العشرين، وحاوط وجوه الشباب قبل ما يطيحون. ضد الكمبيوتر.
              </p>
              <span className="inline-block text-xs font-extrabold text-[#D4AF37]">العب الحين</span>
            </div>
          </button>
        )}
        {canPlay && (
          <button
            type="button"
            onClick={() => setActiveGame('arcane')}
            className="overflow-hidden rounded-3xl border border-[#D4AF37]/30 bg-[#140A06] text-right shadow-lg hover:border-[#D4AF37] transition-colors"
          >
            <img src="/arcane/card.webp" alt="" className="block aspect-[16/9] w-full object-cover" loading="lazy" />
            <div className="space-y-1.5 p-4">
              <h2 className="sr-only">Arcane Decks</h2>
              <p className="text-xs leading-relaxed text-[#E8DAC6]">
                سباق ذاكرة بوجوه الشباب وأغراض الديوانية. طابق الـ١٥ زوج قبل خصمك، وخربط أوراقه بالهجمة.
              </p>
              <span className="inline-block text-xs font-extrabold text-[#D4AF37]">العب الحين</span>
            </div>
          </button>
        )}
        {canPlay && (
          <button
            type="button"
            onClick={() => setActiveGame('se2d')}
            className="overflow-hidden rounded-3xl border border-[#D4AF37]/30 bg-[#15171A] text-right shadow-lg hover:border-[#D4AF37] transition-colors"
          >
            <img src="/se2d/card.webp" alt="" className="block aspect-[16/9] w-full object-cover" loading="lazy" />
            <div className="space-y-1.5 p-4">
              <h2 className="sr-only">SE2D</h2>
              <p className="text-xs leading-relaxed text-[#E8DAC6]">
                ٣ عملات لك و٣ لخصمك، والمنهولة بالنص. صوّب بالمقبض ودخّل عملاتك وطيّر عملاته. تحدّى الربع أو الكمبيوتر.
              </p>
              <span className="inline-block text-xs font-extrabold text-[#D4AF37]">العب الحين</span>
            </div>
          </button>
        )}
        <button
          type="button"
          onClick={() => setActiveGame('quiz')}
          className="rounded-3xl border border-[#D4AF37]/30 bg-[#1E130C] p-5 text-right space-y-3 shadow-lg hover:border-[#D4AF37] transition-colors"
        >
          <Question weight="duotone" className="h-9 w-9 text-[#D4AF37]" />
          <h2 className="font-display text-base font-extrabold text-[#F7EFE4]">
            ألغاز وأمثال نجدية
          </h2>
          <p className="text-xs leading-relaxed text-[#B9A590]">
            اختبر معرفتك بالأمثال الشعبية وألغاز الديوانية في ٨ جولات.
          </p>
          <span className="inline-block text-xs font-extrabold text-[#D4AF37]">
            العب الحين
          </span>
        </button>
        <button
          type="button"
          onClick={() => setActiveGame('xo')}
          className="rounded-3xl border border-[#D4AF37]/30 bg-[#1E130C] p-5 text-right space-y-3 shadow-lg hover:border-[#D4AF37] transition-colors"
        >
          <GridFour weight="duotone" className="h-9 w-9 text-[#D4AF37]" />
          <h2 className="font-display text-base font-extrabold text-[#F7EFE4]">
            إكس أو المجالس
          </h2>
          <p className="text-xs leading-relaxed text-[#B9A590]">
            تحدّى الكمبيوتر أو العب مع خويك على نفس الجوال.
          </p>
          <span className="inline-flex items-center gap-1 text-xs font-extrabold text-[#D4AF37]">
            <Users weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
            <span>العب الحين</span>
          </span>
        </button>
      </GamesSection>

      <GamesSection emoji="🎮" title="الألعاب الفردية">
        <button
          type="button"
          onClick={() => setActiveGame('retro')}
          className="relative overflow-hidden rounded-3xl border border-[#D4AF37]/30 bg-gradient-to-l from-[#0B2A5B] via-[#1E130C] to-[#5B0B12] p-5 text-right space-y-3 shadow-lg hover:border-[#D4AF37] transition-colors md:col-span-2"
        >
          <GameController weight="duotone" className="h-9 w-9 text-[#D4AF37]" />
          <h2 className="font-display text-base font-extrabold text-[#F7EFE4]">
            ألعاب سيجا ونينتندو
          </h2>
          <p className="text-xs leading-relaxed text-[#E8DAC6]">
            ميغا درايف، ماستر سيستم، قيم قير، NES، سوبر نينتندو، قيم بوي و GBA — ضيف ألعابك والعبها هنا مع أزرار وحفظ.
          </p>
          <span className="inline-block text-xs font-extrabold text-[#D4AF37]">افتح الألعاب</span>
        </button>
      </GamesSection>
    </div>
  );
};
