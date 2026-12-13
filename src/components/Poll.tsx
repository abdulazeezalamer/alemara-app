import React, { useEffect, useMemo, useState } from 'react';
import { ChartBar, Check, Crown, LockSimple, Plus, X } from '@phosphor-icons/react';
import { SheetPortal, SHEET_PANEL } from './SheetPortal';
import { FaceCircle } from './FaceCircle';
import { auth } from '../firebaseConfig';
import type { ChatMessage, Member, PollData } from '../types/diwaniya';

/**
 * «تصويت» in the diwaniya group chat. The poll lives on its own message (`poll`, and
 * `votes`: uid -> the choices he picked). A vote is one write on that message; closing is
 * one write by its owner (or the admin). When it ends (closed, or its time ran out) the
 * Worker's bot announces the winner in the group (POST /poll, once per poll).
 */

export const POLL_MAX_OPTIONS = 6;
const toAr = (n: number) => n.toLocaleString('ar-SA');

export function pollEnded(p: PollData | undefined, now = Date.now()): boolean {
  if (!p) return false;
  return p.closed === true || (p.endsAt > 0 && now >= p.endsAt);
}

export function pollCounts(msg: Pick<ChatMessage, 'poll' | 'votes'>) {
  const n = msg.poll?.options.length || 0;
  const counts = Array.from({ length: n }, () => 0);
  const byOption: string[][] = Array.from({ length: n }, () => []);
  let voters = 0;
  for (const [uid, picks] of Object.entries(msg.votes || {})) {
    if (!Array.isArray(picks) || !picks.length) continue;
    voters += 1;
    for (const i of picks) {
      if (Number.isInteger(i) && i >= 0 && i < n) {
        counts[i] += 1;
        byOption[i].push(uid);
      }
    }
  }
  const top = Math.max(0, ...counts);
  return { counts, byOption, voters, top };
}

/** «ينتهي بعد ٤٥ دقيقة» */
function endsLabel(endsAt: number, now: number): string {
  const left = endsAt - now;
  if (left <= 0) return 'خلص الوقت';
  const min = Math.ceil(left / 60000);
  if (min < 60) return `ينتهي بعد ${toAr(min)} دقيقة`;
  const h = Math.round(min / 60);
  return h === 1 ? 'ينتهي بعد ساعة' : h === 2 ? 'ينتهي بعد ساعتين' : `ينتهي بعد ${toAr(h)} ساعات`;
}

/** Ask the Worker to announce the result (any member may; it writes once per poll). */
export async function announcePollResult(id: string) {
  const key = `alemara.pollAnnounced.${id}`;
  try {
    if (localStorage.getItem(key)) return;
  } catch {
    /* ignore */
  }
  const raw = ((import.meta.env.VITE_PUSH_ENDPOINT as string | undefined) || '').trim();
  const user = auth.currentUser;
  if (!raw || !user) return;
  try {
    const u = new URL(raw);
    u.pathname = '/poll';
    u.search = '';
    const token = await user.getIdToken();
    const res = await fetch(u.toString(), {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    if (res.ok) localStorage.setItem(key, '1');
  } catch {
    /* next time */
  }
}

/* ============================== the poll on its message ============================== */

export const PollCard: React.FC<{
  msg: ChatMessage;
  currentUid: string;
  isAdmin: boolean;
  memberByUid: Map<string, Member>;
  onVote: (picks: number[]) => void;
  onClose: () => void;
}> = ({ msg, currentUid, isAdmin, memberByUid, onVote, onClose }) => {
  const poll = msg.poll!;
  const [now, setNow] = useState(() => Date.now());
  const ended = pollEnded(poll, now);
  const { counts, byOption, voters, top } = useMemo(() => pollCounts(msg), [msg]);
  const mine = msg.votes?.[currentUid] || [];
  const canClose = !ended && (msg.senderUid === currentUid || isAdmin);
  const [confirmClose, setConfirmClose] = useState(false);

  // The clock for «ينتهي بعد…», and the moment it runs out.
  useEffect(() => {
    if (ended || !poll.endsAt) return;
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    const end = window.setTimeout(() => setNow(Date.now()), Math.max(0, poll.endsAt - Date.now()) + 500);
    return () => {
      window.clearInterval(t);
      window.clearTimeout(end);
    };
  }, [ended, poll.endsAt]);

  // Ended: the bot announces the winner (once, from whichever phone sees it first).
  useEffect(() => {
    if (ended && !msg.deleted) void announcePollResult(msg.id);
  }, [ended, msg.id, msg.deleted]);

  const pick = (i: number) => {
    if (ended) return;
    let next: number[];
    if (poll.multi) next = mine.includes(i) ? mine.filter((x) => x !== i) : [...mine, i].sort((a, b) => a - b);
    else next = mine.length === 1 && mine[0] === i ? [] : [i];
    onVote(next);
  };

  return (
    <div dir="rtl" className="w-[min(62vw,250px)] py-0.5" onClick={(e) => e.stopPropagation()}>
      <div className="flex items-start gap-2">
        <ChartBar weight="duotone" className="mt-0.5 h-5 w-5 shrink-0 text-[#D4AF37]" />
        <p className="flex-1 text-[15.5px] font-extrabold leading-snug text-[#F7EFE4]">{poll.q}</p>
      </div>
      <p className="mt-1 text-[11.5px] font-bold text-[#B9A68A]">
        {poll.multi ? 'تقدر تختار أكثر من خيار' : 'اختر خيار واحد'}
        {' · '}
        {ended ? 'انقفل التصويت' : poll.endsAt ? endsLabel(poll.endsAt, now) : 'مفتوح'}
      </p>

      <div className="mt-2.5 space-y-2">
        {poll.options.map((opt, i) => {
          const c = counts[i];
          const pct = voters ? Math.round((c / voters) * 100) : 0;
          const chosen = mine.includes(i);
          const winner = ended && top > 0 && c === top;
          const faces = byOption[i].slice(0, 4);
          return (
            <button
              key={i}
              type="button"
              disabled={ended}
              onClick={() => pick(i)}
              className={`relative block w-full overflow-hidden rounded-xl border px-3 py-2 text-right transition-colors active:scale-[0.99] disabled:active:scale-100 ${
                winner ? 'border-[#D4AF37] bg-[#D4AF37]/10' : chosen ? 'border-[#D4AF37]/70 bg-black/20' : 'border-white/10 bg-black/20'
              }`}
            >
              <span
                aria-hidden="true"
                className="absolute inset-y-0 right-0 transition-[width] duration-500"
                style={{ width: `${pct}%`, background: winner ? 'rgba(212,175,55,0.28)' : 'rgba(212,175,55,0.14)' }}
              />
              <span className="relative flex items-center gap-2">
                <span
                  className={`flex h-5 w-5 shrink-0 items-center justify-center border ${poll.multi ? 'rounded-md' : 'rounded-full'} ${
                    chosen ? 'border-[#D4AF37] bg-[#D4AF37]' : 'border-[#D4AF37]/50'
                  }`}
                >
                  {chosen && <Check weight="bold" className="h-3 w-3 text-[#1E130C]" />}
                </span>
                <span className="min-w-0 flex-1 truncate text-[14px] font-bold text-[#F1E6D4]">
                  {winner && <Crown weight="fill" className="ml-1 inline h-4 w-4 align-[-2px] text-[#D4AF37]" />}
                  {opt}
                </span>
                {faces.length > 0 && (
                  <span className="flex shrink-0 -space-x-1.5 rtl:space-x-reverse">
                    {faces.map((uid) => {
                      const m = memberByUid.get(uid);
                      return (
                        <span key={uid} className="rounded-full ring-1 ring-[#1E130C]">
                          <FaceCircle uid={uid} avatarKey={m?.avatarKey || 'svg:5'} name={m?.displayName || ''} size={18} borderClass="border-0" />
                        </span>
                      );
                    })}
                  </span>
                )}
                <span className="w-6 shrink-0 text-left text-[12.5px] font-extrabold tabular-nums text-[#D4AF37]">{toAr(c)}</span>
              </span>
            </button>
          );
        })}
      </div>

      <div className="mt-2.5 flex items-center justify-between gap-2">
        <span className="text-[11.5px] font-bold text-[#B9A68A]">
          {voters ? `صوّت ${toAr(voters)}` : 'ما أحد صوّت للحين'}
        </span>
        {canClose && (
          <button
            type="button"
            onClick={() => {
              if (!confirmClose) {
                setConfirmClose(true);
                window.setTimeout(() => setConfirmClose(false), 3500);
                return;
              }
              onClose();
            }}
            className={`flex min-h-[32px] items-center gap-1 rounded-full border px-3 text-[12px] font-bold ${
              confirmClose ? 'border-red-400/60 text-red-200' : 'border-[#D4AF37]/40 text-[#F3D98B]'
            }`}
          >
            <LockSimple weight="duotone" className="h-3.5 w-3.5" />
            {confirmClose ? 'أكيد تقفله؟' : 'اقفل التصويت'}
          </button>
        )}
      </div>
    </div>
  );
};

/* ============================== making a poll ============================== */

type EndChoice = 'none' | 'hour' | 'night' | 'tomorrow';
const END_CHOICES: { id: EndChoice; label: string }[] = [
  { id: 'none', label: 'بدون وقت' },
  { id: 'hour', label: 'ساعة' },
  { id: 'night', label: 'لين الليل' },
  { id: 'tomorrow', label: 'بكرة' },
];

function endsAtFor(c: EndChoice, now = Date.now()): number {
  if (c === 'hour') return now + 60 * 60 * 1000;
  if (c === 'tomorrow') return now + 24 * 60 * 60 * 1000;
  if (c === 'night') {
    const d = new Date(now);
    d.setHours(23, 59, 0, 0);
    // Already near midnight: give it at least an hour.
    return Math.max(d.getTime(), now + 60 * 60 * 1000);
  }
  return 0;
}

export const PollComposer: React.FC<{
  onCancel: () => void;
  onPublish: (poll: PollData) => Promise<boolean>;
}> = ({ onCancel, onPublish }) => {
  const [q, setQ] = useState('');
  const [options, setOptions] = useState<string[]>(['', '']);
  const [multi, setMulti] = useState(false);
  const [end, setEnd] = useState<EndChoice>('none');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cleaned = options.map((o) => o.trim()).filter(Boolean);
  const ready = q.trim().length > 0 && cleaned.length >= 2 && new Set(cleaned).size === cleaned.length;

  const publish = async () => {
    if (!q.trim()) return setError('اكتب موضوع التصويت');
    if (cleaned.length < 2) return setError('حط خيارين على الأقل');
    if (new Set(cleaned).size !== cleaned.length) return setError('فيه خيار مكرر');
    setBusy(true);
    const ok = await onPublish({ q: q.trim().slice(0, 200), options: cleaned.map((o) => o.slice(0, 80)), multi, endsAt: endsAtFor(end), closed: false });
    setBusy(false);
    if (!ok) setError('ما انرسل، جرّب مرة ثانية');
  };

  const input =
    'w-full rounded-xl border border-[#D4AF37]/25 bg-[#140C07] px-3 py-2.5 text-[16px] text-[#F7EFE4] outline-none placeholder:text-[#8E7963] focus:border-[#D4AF37]';

  return (
    <SheetPortal>
      <div
        dir="rtl"
        className="chat-fade-in fixed inset-0 z-[60] flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center sm:p-4"
        style={{ fontFamily: "'Tajawal', 'Cairo', sans-serif" }}
        onClick={onCancel}
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className={`max-h-[88dvh] w-full overflow-y-auto rounded-t-[26px] border border-[#D4AF37]/30 bg-[#1E130C] px-4 pt-3 shadow-2xl sm:max-w-md sm:rounded-[26px] ${SHEET_PANEL}`}
        >
          <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-[#D4AF37]/30" />
          <div className="flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-[17px] font-extrabold text-[#D4AF37]">
              <ChartBar weight="duotone" className="h-5 w-5" />
              تصويت جديد
            </h3>
            <button type="button" onClick={onCancel} aria-label="إلغاء" className="flex h-10 w-10 items-center justify-center">
              <X weight="bold" className="h-5 w-5 text-[#B9A68A]" />
            </button>
          </div>

          <label className="mt-3 block text-[12.5px] font-bold text-[#B9A68A]">الموضوع</label>
          <input value={q} onChange={(e) => { setQ(e.target.value); setError(null); }} maxLength={200} placeholder="وين نطلع الجمعة؟" className={`mt-1 ${input}`} />

          <label className="mt-3 block text-[12.5px] font-bold text-[#B9A68A]">الخيارات</label>
          <div className="mt-1 space-y-2">
            {options.map((o, i) => (
              <div key={i} className="flex items-center gap-2">
                <input
                  value={o}
                  onChange={(e) => {
                    const next = [...options];
                    next[i] = e.target.value;
                    setOptions(next);
                    setError(null);
                  }}
                  maxLength={80}
                  placeholder={`خيار ${toAr(i + 1)}`}
                  className={input}
                />
                {options.length > 2 && (
                  <button
                    type="button"
                    aria-label="شيل الخيار"
                    onClick={() => setOptions(options.filter((_, j) => j !== i))}
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/10"
                  >
                    <X weight="bold" className="h-4 w-4 text-[#B9A68A]" />
                  </button>
                )}
              </div>
            ))}
          </div>
          {options.length < POLL_MAX_OPTIONS && (
            <button
              type="button"
              onClick={() => setOptions([...options, ''])}
              className="mt-2 flex min-h-[40px] items-center gap-1.5 rounded-xl px-2 text-[13px] font-bold text-[#F3D98B]"
            >
              <Plus weight="bold" className="h-4 w-4" />
              أضف خيار
            </button>
          )}

          <label className="mt-3 flex min-h-[44px] items-center justify-between gap-3 rounded-xl border border-[#D4AF37]/20 bg-[#140C07] px-3">
            <span className="text-[13.5px] font-bold text-[#F1E6D4]">يقدر يختار أكثر من خيار</span>
            <input type="checkbox" checked={multi} onChange={(e) => setMulti(e.target.checked)} className="h-5 w-5 accent-[#D4AF37]" />
          </label>

          <label className="mt-3 block text-[12.5px] font-bold text-[#B9A68A]">ينتهي</label>
          <div className="mt-1 grid grid-cols-4 gap-1.5">
            {END_CHOICES.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setEnd(c.id)}
                className={`min-h-[40px] rounded-xl border text-[12.5px] font-bold ${
                  end === c.id ? 'border-[#D4AF37] bg-[#D4AF37]/15 text-[#F3D98B]' : 'border-white/10 text-[#B9A68A]'
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>

          {error && <p className="mt-3 text-center text-[12.5px] font-bold text-red-300">{error}</p>}

          <button
            type="button"
            disabled={busy}
            onClick={() => void publish()}
            className={`mt-4 mb-3 flex min-h-[48px] w-full items-center justify-center rounded-2xl text-[15px] font-extrabold ${
              ready ? 'bg-[#D4AF37] text-[#1E130C]' : 'bg-[#D4AF37]/25 text-[#F3D98B]/70'
            }`}
          >
            {busy ? 'لحظة…' : 'انشر التصويت'}
          </button>
        </div>
      </div>
    </SheetPortal>
  );
};
