import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, MagnifyingGlass, X } from '@phosphor-icons/react';
import type { ChatMessage } from '../types/diwaniya';
import { findWords, searchWords } from '../utils/arabicSearch';
import { formatTimeArabic } from '../utils/arabicTime';
import { useViewport } from '../utils/viewport';
import { SheetPortal } from './SheetPortal';

const MAX_SHOWN = 100;
/** Messages shown before and after an old result when it's opened. */
const AROUND = 12;

const ms = (m: ChatMessage) => m.createdAt?.toMillis?.() ?? Date.now();
const day = (t: number) =>
  new Date(t).toLocaleDateString('ar-SA-u-ca-gregory', {
    day: 'numeric',
    month: 'long',
    ...(new Date(t).getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }),
  });

/** What can be searched in a message: its words, or the file's / place's name. */
const searchable = (m: ChatMessage) => m.text || m.fileName || m.placeName || '';

function Marked({ text, words, cut }: { text: string; words: string[]; cut?: boolean }) {
  const spans = findWords(text, words) || [];
  // A long message: start a little before the first match.
  const from = cut && spans[0] && spans[0][0] > 60 ? spans[0][0] - 40 : 0;
  const out: React.ReactNode[] = [];
  let i = from;
  for (const [a, b] of spans) {
    if (a > i) out.push(text.slice(i, a));
    out.push(
      <mark key={a} className="rounded bg-[#D4AF37] px-0.5 text-[#1A110B]">
        {text.slice(a, b)}
      </mark>
    );
    i = b;
  }
  out.push(text.slice(i));
  return (
    <>
      {from > 0 && '…'}
      {out}
    </>
  );
}

/**
 * «البحث داخل المحادثة». Looks in the messages already on the phone (free), and asks the server for
 * older ones only when «دوّر في الأقدم» is tapped (each tap reads up to 100).
 */
export function ChatSearch(props: {
  title: string;
  /** In the chat now + older ones fetched before, oldest first. */
  messages: ChatMessage[];
  hidden: ReadonlySet<string>;
  /** Everything of this chat kept on the phone by Firestore (no reads). */
  loadSaved: () => Promise<ChatMessage[]>;
  /** The next older page from the server; how many came. */
  loadOlder: () => Promise<number>;
  /** The oldest message reached through the server, in order with no gaps. */
  reachedAt: number | null;
  canJump: (id: string) => boolean;
  onJump: (id: string) => void;
  nameOf: (uid: string, saved: string) => string;
  labelOf: (m: ChatMessage) => string;
  onClose: () => void;
}) {
  const viewport = useViewport();
  const [q, setQ] = useState('');
  const words = useMemo(() => searchWords(q), [q]);
  const slowQ = useDeferredValue(q);
  const slowWords = useMemo(() => searchWords(slowQ), [slowQ]);
  const [saved, setSaved] = useState<ChatMessage[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [end, setEnd] = useState(false);
  const [failed, setFailed] = useState(false);
  const [opened, setOpened] = useState<ChatMessage | null>(null);
  const openedRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let alive = true;
    props
      .loadSaved()
      .catch(() => [] as ChatMessage[])
      .then((list) => alive && setSaved(list));
    return () => {
      alive = false;
    };
    // Once, when it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pool = useMemo(() => {
    const byId = new Map<string, ChatMessage>();
    (saved || []).forEach((m) => byId.set(m.id, m));
    // The live copy wins: it knows about edits and deletions.
    props.messages.forEach((m) => byId.set(m.id, m));
    return [...byId.values()]
      .filter((m) => !m.deleted && m.type !== 'system' && m.type !== 'call' && !props.hidden.has(m.id))
      .sort((a, b) => ms(a) - ms(b));
  }, [saved, props.messages, props.hidden]);

  const results = useMemo(
    () => (slowWords.length === 0 ? [] : pool.filter((m) => findWords(searchable(m), slowWords)).reverse()),
    [pool, slowWords]
  );

  const older = async () => {
    if (loading) return;
    setLoading(true);
    setFailed(false);
    try {
      if ((await props.loadOlder()) === 0) setEnd(true);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    openedRef.current?.scrollIntoView({ block: 'center' });
  }, [opened]);

  const around = useMemo(() => {
    if (!opened) return [];
    const i = pool.findIndex((m) => m.id === opened.id);
    return i < 0 ? [opened] : pool.slice(Math.max(0, i - AROUND), i + AROUND + 1);
  }, [opened, pool]);

  const typed = words.length > 0;

  return (
    <SheetPortal>
      <div
        dir="rtl"
        role="dialog"
        aria-label="البحث داخل المحادثة"
        className="chat-fade-in fixed inset-x-0 z-[60] flex flex-col bg-[#140C07] text-[#F1E6D4]"
        style={{
          fontFamily: "'Tajawal', 'Cairo', sans-serif",
          ...(viewport.keyboardOpen ? { top: viewport.offsetTop, height: viewport.height } : { top: 0, bottom: 0 }),
        }}
      >
        <header className="shrink-0 border-b border-[#D4AF37]/20 bg-[#160D07] px-2 pt-[env(safe-area-inset-top)]">
          <div className="flex h-14 items-center gap-1.5">
            <button
              type="button"
              onClick={() => (opened ? setOpened(null) : props.onClose())}
              aria-label={opened ? 'رجوع للنتايج' : 'سكّر البحث'}
              className="flex h-11 w-10 shrink-0 items-center justify-center text-[#D4AF37]"
            >
              <ArrowRight weight="duotone" className="h-5 w-5" />
            </button>
            {opened ? (
              <p className="truncate text-[16px] font-extrabold text-[#D4AF37]">{day(ms(opened))}</p>
            ) : (
              <label className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-full border border-[#D4AF37]/25 bg-[#2B1D13] px-3 focus-within:border-[#D4AF37]/60">
                <MagnifyingGlass weight="duotone" className="h-5 w-5 shrink-0 text-[#D4AF37]" />
                <input
                  autoFocus
                  type="text"
                  enterKeyHint="search"
                  autoComplete="off"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                  placeholder={`دوّر في ${props.title}`}
                  className="min-w-0 flex-1 bg-transparent text-[16px] placeholder:text-[#8E7963] focus:outline-none"
                />
                {q && (
                  <button type="button" onClick={() => setQ('')} aria-label="امسح" className="flex h-9 w-8 shrink-0 items-center justify-center text-[#B9A68A]">
                    <X weight="bold" className="h-4 w-4" />
                  </button>
                )}
              </label>
            )}
          </div>
        </header>

        {opened ? (
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-[calc(env(safe-area-inset-bottom)+20px)] pt-3">
            <div className="mx-auto max-w-xl space-y-1.5">
              {around.map((m) => {
                const hit = m.id === opened.id;
                return (
                  <div
                    key={m.id}
                    ref={hit ? openedRef : undefined}
                    className={`rounded-2xl border px-3 py-2 ${hit ? 'border-[#D4AF37] bg-[#2E1A10]' : 'border-transparent bg-[#22160E]'}`}
                  >
                    <p className="flex justify-between gap-2 text-[12px] font-bold text-[#D4AF37]">
                      <span className="truncate">{props.nameOf(m.senderUid, m.senderName)}</span>
                      <span className="shrink-0 font-medium text-[#B9A68A]">{formatTimeArabic(m.createdAt)}</span>
                    </p>
                    <p className="select-text whitespace-pre-wrap break-words text-[15px] leading-relaxed">
                      {hit ? <Marked text={searchable(m)} words={words} /> : props.labelOf(m)}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-[calc(env(safe-area-inset-bottom)+20px)] pt-3">
            <div className="mx-auto max-w-xl">
              {!typed ? (
                <p className="py-12 text-center text-[14px] text-[#B9A68A]">اكتب كلمة من الرسالة أو اسم الملف</p>
              ) : (
                <>
                  <p aria-live="polite" className="mb-2 px-1 text-[12.5px] text-[#B9A68A]">
                    {results.length > 0
                      ? `النتايج: ${results.length.toLocaleString('ar-SA')}`
                      : saved === null
                        ? 'لحظة، ندوّر…'
                        : 'ما لقيناها بالرسايل اللي بجوالك'}
                  </p>
                  <div className="space-y-1.5">
                    {results.slice(0, MAX_SHOWN).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => (props.canJump(m.id) ? props.onJump(m.id) : setOpened(m))}
                        className="block w-full rounded-2xl border border-[#D4AF37]/15 bg-[#22160E] px-3 py-2.5 text-right active:bg-[#2E1A10]"
                      >
                        <span className="flex justify-between gap-2 text-[12.5px] font-bold text-[#D4AF37]">
                          <span className="truncate">{props.nameOf(m.senderUid, m.senderName)}</span>
                          <span className="shrink-0 font-medium text-[#B9A68A]">
                            {day(ms(m))} · {formatTimeArabic(m.createdAt)}
                          </span>
                        </span>
                        <span className="mt-0.5 line-clamp-2 break-words text-[15px] leading-relaxed">
                          <Marked text={searchable(m)} words={slowWords} cut />
                        </span>
                      </button>
                    ))}
                  </div>
                  {results.length > MAX_SHOWN && (
                    <p className="pt-3 text-center text-[12.5px] text-[#B9A68A]">
                      هذي أحدث {MAX_SHOWN.toLocaleString('ar-SA')} نتيجة، زد كلمة عشان تضيّقها
                    </p>
                  )}
                  {saved !== null && (
                    <div className="pt-4 text-center">
                      {end ? (
                        <p className="text-[12.5px] text-[#B9A68A]">وصلنا لأول المحادثة</p>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => void older()}
                            disabled={loading}
                            className="min-h-[44px] rounded-full border border-[#D4AF37]/40 px-6 text-[14px] font-bold text-[#D4AF37] disabled:opacity-60"
                          >
                            {loading ? 'ندوّر…' : 'دوّر في الأقدم'}
                          </button>
                          {failed ? (
                            <p className="mt-1.5 text-[12px] text-red-300">ما قدرنا نجيبها، تأكد من النت وجرّب</p>
                          ) : (
                            props.reachedAt !== null && <p className="mt-1.5 text-[12px] text-[#B9A68A]">وصلنا لين {day(props.reachedAt)}</p>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </SheetPortal>
  );
}
