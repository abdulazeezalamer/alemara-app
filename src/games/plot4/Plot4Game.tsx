import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowFatDown, ArrowRight, Bomb, Check, Flag, Lock, Robot, Sword, Timer, Trophy, X } from '@phosphor-icons/react';
import type { Member } from '../../types/diwaniya';
import { FaceCircle } from '../../components/FaceCircle';
import { recordGameResult } from '../gameStats';
import {
  COLS,
  ROWS,
  boxFor,
  botMove,
  decode,
  drop,
  emptyBoard,
  isFull,
  other,
  winnerAfter,
  type Board,
  type Kind,
  type Side,
} from './engine';
import {
  ABANDON_SECONDS,
  TURN_SECONDS,
  answer,
  autoPlay,
  challenge,
  claimAbandoned,
  play,
  resign,
  sideOf,
  watchGame,
  watchMyGames,
  type Plot4Game as OnlineGame,
} from './online';

const toAr = (n: number) => n.toLocaleString('ar-EG');

const SIDE_STYLE: Record<Side, { face: string; edge: string; name: string }> = {
  r: { face: 'linear-gradient(145deg,#E2463A 0%,#A3171A 100%)', edge: '#5C0B0D', name: 'الأحمر' },
  y: { face: 'linear-gradient(145deg,#FFD54A 0%,#E09A0B 100%)', edge: '#6B4300', name: 'الأصفر' },
};

const KIND_ICON: Partial<Record<Kind, typeof Lock>> = { lock: Lock, arrow: ArrowFatDown, bomb: Bomb };
const KIND_NAME: Record<Kind, string> = {
  n: 'صندوق عادي',
  lock: 'القفل: يشيل العمود كله',
  arrow: 'السهم: يفجّر آخر صندوق تحت',
  bomb: 'القنبلة: تفجّر اللي حولها',
};

function Box({ side, kind, size, glow, fall }: { side: Side; kind: Kind; size: number; glow?: boolean; fall?: number }) {
  const Icon = KIND_ICON[kind];
  const st = SIDE_STYLE[side];
  return (
    <span
      className={`relative flex items-center justify-center rounded-[6px] ${fall ? 'plot4-drop' : ''}`}
      style={{
        width: size,
        height: size,
        background: st.face,
        boxShadow: `inset 0 -3px 0 ${st.edge}, inset 0 2px 0 rgba(255,255,255,0.35)${glow ? ', 0 0 0 3px #FFF6C8, 0 0 14px #FFE27A' : ''}`,
        ['--plot4-fall' as string]: String(fall || 6),
      }}
    >
      <span className="absolute inset-[18%] rounded-[3px] border border-black/25" />
      {Icon && <Icon weight="fill" className="relative h-[58%] w-[58%] text-black/75 drop-shadow" />}
    </span>
  );
}

/* ================= The board ================= */

function BoardView(props: {
  board: Board;
  canPlay: boolean;
  onPlay: (c: number) => void;
  lastCol: number;
  winLine: Array<[number, number]> | null;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [cell, setCell] = useState(44);
  useEffect(() => {
    const fit = () => {
      const w = wrapRef.current?.clientWidth || 340;
      // 7 columns: each box + 4px column padding, 4px gaps between columns, 12px frame.
      setCell(Math.max(30, Math.min(56, Math.floor((w - 12 - (COLS - 1) * 4) / COLS) - 4)));
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);
  const win = new Set((props.winLine || []).map(([c, r]) => `${c}:${r}`));
  return (
    <div ref={wrapRef} className="w-full">
      <div
        className="mx-auto flex justify-center gap-1 rounded-2xl p-1.5"
        style={{ background: 'linear-gradient(180deg,#1A120C,#0D0805)', boxShadow: 'inset 0 0 0 1px rgba(212,175,55,0.25)' }}
        dir="ltr"
      >
        {props.board.map((col, c) => (
          <button
            key={c}
            type="button"
            disabled={!props.canPlay || col.length >= ROWS}
            onClick={() => props.onPlay(c)}
            className="flex flex-col-reverse gap-1 rounded-lg p-0.5 transition-colors enabled:active:bg-white/10 disabled:cursor-default"
            aria-label={`العمود ${toAr(c + 1)}`}
          >
            {Array.from({ length: ROWS }, (_, r) => {
              const it = col[r];
              return it ? (
                <Box
                  key={r}
                  side={it.p}
                  kind={it.k}
                  size={cell}
                  glow={win.has(`${c}:${r}`)}
                  fall={c === props.lastCol && r === col.length - 1 ? ROWS - r : 0}
                />
              ) : (
                <span key={r} className="block rounded-[6px] bg-white/[0.04]" style={{ width: cell, height: cell }} />
              );
            })}
          </button>
        ))}
      </div>
    </div>
  );
}

function PlayerChip(props: { name: string; uid?: string; avatarKey?: string; side: Side; next: Kind; active: boolean; bot?: boolean }) {
  return (
    <div className={`flex min-w-0 flex-1 flex-col items-center gap-1 rounded-2xl px-2 py-2 ${props.active ? 'bg-white/[0.07] ring-1 ring-[#D4AF37]/60' : ''}`}>
      <div className="flex items-center gap-1.5">
        {props.bot ? (
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#2B1D13]">
            <Robot weight="duotone" className="h-5 w-5 text-[#D4AF37]" />
          </span>
        ) : (
          <FaceCircle uid={props.uid} avatarKey={props.avatarKey || ''} name={props.name} size={32} />
        )}
        <Box side={props.side} kind={props.next} size={30} />
      </div>
      <span className="max-w-full truncate text-[12.5px] font-bold text-[#F1E6D4]">{props.name}</span>
    </div>
  );
}

/* ================= Against the computer ================= */

function BotMatch({ me, level, onBack }: { me: Member | undefined; level: 'easy' | 'normal'; onBack: () => void }) {
  const [seed] = useState(() => Math.floor(Math.random() * 2e9) + 1);
  const [board, setBoard] = useState<Board>(emptyBoard);
  const [moves, setMoves] = useState(0);
  const [lastCol, setLastCol] = useState(-1);
  const [result, setResult] = useState<{ winner: Side | 'draw'; line: Array<[number, number]> | null } | null>(null);
  const turn: Side = moves % 2 === 0 ? 'r' : 'y';

  const apply = (c: number, side: Side) => {
    const kind = boxFor(seed, moves);
    const res = drop(board, c, side, kind);
    if (!res) return;
    navigator.vibrate?.(12);
    setBoard(res.board);
    setLastCol(c);
    setMoves((m) => m + 1);
    const w = winnerAfter(res.board, side);
    if (w) setResult({ winner: w.side, line: w.line });
    else if (isFull(res.board)) setResult({ winner: 'draw', line: null });
  };

  useEffect(() => {
    if (result || turn !== 'y') return;
    const t = window.setTimeout(() => {
      const c = botMove(board, 'y', boxFor(seed, moves), boxFor(seed, moves + 1), level);
      if (c >= 0) apply(c, 'y');
    }, 650);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turn, result, board]);

  const restart = () => {
    setBoard(emptyBoard());
    setMoves(0);
    setLastCol(-1);
    setResult(null);
  };

  return (
    <MatchFrame onBack={onBack} title={level === 'easy' ? 'ضد الكمبيوتر (سهل)' : 'ضد الكمبيوتر'}>
      <div className="flex gap-2">
        <PlayerChip name={me?.displayName || 'أنت'} uid={me?.uid} avatarKey={me?.avatarKey} side="r" next={turn === 'r' ? boxFor(seed, moves) : boxFor(seed, moves + 1)} active={!result && turn === 'r'} />
        <PlayerChip name="الكمبيوتر" side="y" bot next={turn === 'y' ? boxFor(seed, moves) : boxFor(seed, moves + 1)} active={!result && turn === 'y'} />
      </div>
      <NextHint kind={boxFor(seed, moves)} mine={turn === 'r'} />
      <BoardView board={board} canPlay={!result && turn === 'r'} onPlay={(c) => apply(c, 'r')} lastCol={lastCol} winLine={result?.line ?? null} />
      {result && (
        <ResultBar
          text={result.winner === 'draw' ? 'تعادل 🤝' : result.winner === 'r' ? 'فزت على الكمبيوتر 🏆' : 'غلبك الكمبيوتر هالمرة'}
          onAgain={restart}
        />
      )}
    </MatchFrame>
  );
}

/* ================= Online match ================= */

function OnlineMatch(props: { id: string; uid: string; members: Member[]; onBack: () => void }) {
  const [g, setG] = useState<OnlineGame | null | undefined>(undefined);
  const [now, setNow] = useState(Date.now());
  const autoRef = useRef<string>('');
  const recordedRef = useRef(false);

  useEffect(() => watchGame(props.id, setG), [props.id]);
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(t);
  }, []);

  const mySide = g ? sideOf(g, props.uid) : null;
  const board = useMemo(() => decode(g?.cols), [g?.cols]);
  const elapsed = g?.turnAt ? Math.max(0, (now - g.turnAt.toMillis()) / 1000) : 0;
  const left = Math.max(0, Math.ceil(TURN_SECONDS - elapsed));
  const myTurn = Boolean(g && g.status === 'playing' && mySide === g.turn);

  // My time ran out: a random column for me (once per move).
  useEffect(() => {
    if (!g || !myTurn || left > 0) return;
    const key = `${g.id}:${g.moves}`;
    if (autoRef.current === key) return;
    autoRef.current = key;
    void autoPlay(g, props.uid);
  }, [g, myTurn, left, props.uid]);

  // Done: count it once on this phone.
  useEffect(() => {
    if (!g || g.status !== 'done' || !mySide || recordedRef.current) return;
    recordedRef.current = true;
    const flag = `alemara:plot4done:${g.id}`;
    try {
      if (localStorage.getItem(flag)) return;
      localStorage.setItem(flag, '1');
    } catch {
      /* ignore */
    }
    const win = g.winner === mySide;
    void recordGameResult(props.uid, 'plot4', { win, points: win ? 10 : g.winner === 'draw' ? 3 : 1 });
  }, [g, mySide, props.uid]);

  if (g === undefined) return <MatchFrame onBack={props.onBack} title="Plot4"><p className="py-10 text-center text-[#B9A68A]">يحمّل…</p></MatchFrame>;
  if (g === null || !mySide) return <MatchFrame onBack={props.onBack} title="Plot4"><p className="py-10 text-center text-[#B9A68A]">هالمباراة ما عادت موجودة.</p></MatchFrame>;

  const member = (i: 0 | 1) => props.members.find((m) => m.uid === g.players[i]);
  const name = (i: 0 | 1) => member(i)?.displayName || g.names[i] || '…';
  const w = g.status === 'done' && g.winner && g.winner !== 'draw' ? winnerAfter(board, g.winner as Side) : null;

  let resultText = '';
  if (g.status === 'done') {
    if (g.winner === 'draw') resultText = 'تعادل 🤝';
    else if (g.winner === mySide) resultText = g.reason === 'left' ? 'فزت، خصمك طلع 🏆' : 'فزت 🏆';
    else resultText = g.reason === 'left' ? 'خسرت بالانسحاب' : 'خسرت هالمرة';
  }

  return (
    <MatchFrame onBack={props.onBack} title={`Plot4 · ${name(mySide === 'r' ? 1 : 0)}`}>
      {g.status === 'invite' && (
        mySide === 'y' ? (
          <div className="rounded-2xl bg-white/[0.05] p-4 text-center">
            <p className="mb-3 text-[14px] font-bold text-[#F1E6D4]">{name(0)} يتحداك بـ Plot4 ⚔️</p>
            <div className="flex gap-2">
              <button type="button" onClick={() => answer(g, true)} className="flex-1 rounded-2xl bg-[#D4AF37] py-3 font-extrabold text-[#1A110B]">
                <Check weight="bold" className="ml-1 inline h-4 w-4" />أقبل
              </button>
              <button type="button" onClick={() => answer(g, false)} className="flex-1 rounded-2xl border border-[#D4AF37]/40 py-3 font-bold text-[#E8DAC6]">
                <X className="ml-1 inline h-4 w-4" />بعدين
              </button>
            </div>
          </div>
        ) : (
          <p className="rounded-2xl bg-white/[0.05] p-4 text-center text-[13.5px] text-[#E8DAC6]">
            وصله التحدي، ننتظره يقبل…
          </p>
        )
      )}
      {g.status === 'declined' && <p className="rounded-2xl bg-white/[0.05] p-4 text-center text-[13.5px] text-[#E8DAC6]">ما قبل التحدي هالمرة.</p>}

      <div className="flex gap-2">
        <PlayerChip name={name(0)} uid={g.players[0]} avatarKey={member(0)?.avatarKey} side="r" next={boxFor(g.seed, g.moves + (g.turn === 'r' ? 0 : 1))} active={g.status === 'playing' && g.turn === 'r'} />
        <div className="flex w-14 flex-col items-center justify-center text-[#D4AF37]">
          <Timer weight="duotone" className="h-5 w-5" />
          <span className="font-display text-xl font-extrabold">{g.status === 'playing' ? toAr(left) : '–'}</span>
        </div>
        <PlayerChip name={name(1)} uid={g.players[1]} avatarKey={member(1)?.avatarKey} side="y" next={boxFor(g.seed, g.moves + (g.turn === 'y' ? 0 : 1))} active={g.status === 'playing' && g.turn === 'y'} />
      </div>

      {g.status === 'playing' && <NextHint kind={boxFor(g.seed, g.moves)} mine={myTurn} />}

      <BoardView
        board={board}
        canPlay={myTurn}
        onPlay={(c) => {
          navigator.vibrate?.(12);
          void play(g.id, props.uid, c);
        }}
        lastCol={g.lastCol}
        winLine={w?.line ?? null}
      />

      {g.status === 'playing' && !myTurn && elapsed > ABANDON_SECONDS && (
        <button type="button" onClick={() => claimAbandoned(g, props.uid)} className="w-full rounded-2xl border border-[#D4AF37]/40 py-3 text-[13.5px] font-bold text-[#E8DAC6]">
          خصمك طلع؟ خذ الفوز
        </button>
      )}
      {g.status === 'playing' && (
        <button type="button" onClick={() => resign(g, props.uid)} className="mx-auto flex items-center gap-1 py-2 text-[12px] text-[#8E7963]">
          <Flag className="h-4 w-4" /> انسحب
        </button>
      )}
      {g.status === 'done' && <ResultBar text={resultText} onAgain={props.onBack} againLabel="رجوع" />}
    </MatchFrame>
  );
}

/* ================= Pieces ================= */

function MatchFrame({ title, onBack, children }: { title: string; onBack: () => void; children: React.ReactNode }) {
  return (
    <div dir="rtl" className="space-y-3">
      <div className="flex items-center gap-2">
        <button type="button" onClick={onBack} aria-label="رجوع" className="flex h-10 w-10 items-center justify-center rounded-full text-[#D4AF37] active:bg-white/10">
          <ArrowRight weight="duotone" className="h-5 w-5" />
        </button>
        <h1 className="truncate font-display text-lg font-extrabold text-[#F3D98B]">{title}</h1>
      </div>
      {children}
    </div>
  );
}

function NextHint({ kind, mine }: { kind: Kind; mine: boolean }) {
  if (kind === 'n') return <p className="text-center text-[12.5px] text-[#B9A68A]">{mine ? 'دورك 👇 اختر عمود' : 'دور خصمك…'}</p>;
  return (
    <p className="text-center text-[12.5px] font-bold text-[#F0CF7C]">
      {mine ? 'صندوقك: ' : 'صندوقه: '}
      {KIND_NAME[kind]}
    </p>
  );
}

function ResultBar({ text, onAgain, againLabel = 'مرة ثانية' }: { text: string; onAgain: () => void; againLabel?: string }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-2xl bg-[#D4AF37]/15 p-3">
      <span className="flex items-center gap-2 text-[15px] font-extrabold text-[#F3D98B]">
        <Trophy weight="duotone" className="h-5 w-5" />
        {text}
      </span>
      <button type="button" onClick={onAgain} className="rounded-xl bg-[#D4AF37] px-4 py-2 text-[13px] font-extrabold text-[#1A110B]">
        {againLabel}
      </button>
    </div>
  );
}

/* ================= Lobby ================= */

export function Plot4(props: {
  uid: string;
  members: Member[];
  openGameId?: string | null;
  onBack: () => void;
}) {
  const me = props.members.find((m) => m.uid === props.uid);
  const [screen, setScreen] = useState<{ kind: 'lobby' } | { kind: 'bot'; level: 'easy' | 'normal' } | { kind: 'online'; id: string }>(
    props.openGameId ? { kind: 'online', id: props.openGameId } : { kind: 'lobby' }
  );
  const [games, setGames] = useState<OnlineGame[]>([]);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (props.openGameId) setScreen({ kind: 'online', id: props.openGameId });
  }, [props.openGameId]);
  useEffect(() => (screen.kind === 'lobby' ? watchMyGames(props.uid, setGames) : undefined), [screen.kind, props.uid]);

  if (screen.kind === 'bot') return <BotMatch me={me} level={screen.level} onBack={() => setScreen({ kind: 'lobby' })} />;
  if (screen.kind === 'online') return <OnlineMatch id={screen.id} uid={props.uid} members={props.members} onBack={() => setScreen({ kind: 'lobby' })} />;

  const others = props.members.filter((m) => m.uid !== props.uid && m.approvalStatus === 'approved');
  const live = games.filter((g) => g.status === 'invite' || g.status === 'playing');
  const recent = games.filter((g) => g.status === 'done').slice(0, 6);
  const nameOf = (g: OnlineGame, uid: string) =>
    props.members.find((m) => m.uid === uid)?.displayName || g.names[g.players.indexOf(uid)] || '…';

  return (
    <MatchFrame onBack={props.onBack} title="Plot4 ⚔️">
      <p className="text-[12.5px] leading-6 text-[#B9A68A]">
        صفّ أربعة صناديق بلونك ورا بعض (عرضي أو طولي أو مايل). وانتبه للصناديق الخاصة: 🔒 يشيل العمود، ⬇️ يفجّر آخر صندوق تحت، 💣 يفجّر اللي حوله.
      </p>

      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={() => setPicking(true)} className="col-span-2 flex items-center justify-center gap-2 rounded-2xl bg-[#D4AF37] py-3.5 text-[15px] font-extrabold text-[#1A110B]">
          <Sword weight="duotone" className="h-5 w-5" /> تحدّى واحد من الربع
        </button>
        <button type="button" onClick={() => setScreen({ kind: 'bot', level: 'easy' })} className="flex items-center justify-center gap-1.5 rounded-2xl border border-[#D4AF37]/35 py-3 text-[13px] font-bold text-[#E8DAC6]">
          <Robot weight="duotone" className="h-5 w-5 text-[#D4AF37]" /> كمبيوتر سهل
        </button>
        <button type="button" onClick={() => setScreen({ kind: 'bot', level: 'normal' })} className="flex items-center justify-center gap-1.5 rounded-2xl border border-[#D4AF37]/35 py-3 text-[13px] font-bold text-[#E8DAC6]">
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
                  setScreen({ kind: 'online', id });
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
            const myTurn = g.status === 'playing' && sideOf(g, props.uid) === g.turn;
            return (
              <button key={g.id} type="button" onClick={() => setScreen({ kind: 'online', id: g.id })} className="flex w-full items-center gap-2.5 rounded-xl bg-white/[0.05] px-3 py-2.5">
                <FaceCircle uid={opp} avatarKey={props.members.find((m) => m.uid === opp)?.avatarKey || ''} name={nameOf(g, opp)} size={30} />
                <span className="flex-1 truncate text-right text-[13.5px] font-bold text-[#F1E6D4]">{nameOf(g, opp)}</span>
                <span className={`text-[12px] font-bold ${waitingMe || myTurn ? 'text-[#3DDC84]' : 'text-[#B9A68A]'}`}>
                  {waitingMe ? 'يتحداك!' : g.status === 'invite' ? 'ننتظره يقبل' : myTurn ? 'دورك' : 'دوره'}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {recent.length > 0 && (
        <div className="space-y-1">
          <p className="text-[13px] font-extrabold text-[#F3D98B]">آخر المباريات</p>
          {recent.map((g) => {
            const opp = g.players[0] === props.uid ? g.players[1] : g.players[0];
            const mine = sideOf(g, props.uid);
            const res = g.winner === 'draw' ? 'تعادل' : g.winner === mine ? 'فزت' : 'خسرت';
            return (
              <div key={g.id} className="flex items-center justify-between rounded-xl px-3 py-1.5 text-[12.5px] text-[#E8DAC6]">
                <span className="truncate">ضد {nameOf(g, opp)}</span>
                <span className={res === 'فزت' ? 'font-bold text-[#3DDC84]' : 'text-[#B9A68A]'}>{res}</span>
              </div>
            );
          })}
        </div>
      )}
    </MatchFrame>
  );
}
