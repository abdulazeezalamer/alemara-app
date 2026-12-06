import React, { useEffect, useState } from 'react';
import { Timestamp, deleteDoc, doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '../../firebaseConfig';
import { toArabicDigits } from '../../utils/memberLocations';

/**
 * لوحة الإعلانات: one announcement from the admin, diwaniya/announcement
 * { text ≤ 140, updatedBy, updatedAt, expiresAt? }. Only the admin writes it.
 */
export const ANNOUNCEMENT_MAX = 140;

export interface Announcement {
  text: string;
  updatedBy: string;
  updatedAt: Timestamp | null;
  expiresAt?: Timestamp | null;
}

const ref = () => doc(db, 'diwaniya', 'announcement');

/** The live announcement (null when there is none, or it has expired). */
export function useAnnouncement(enabled: boolean): Announcement | null {
  const [data, setData] = useState<Announcement | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) {
      setData(null);
      return;
    }
    return onSnapshot(
      ref(),
      (snap) => setData(snap.exists() ? (snap.data() as Announcement) : null),
      () => setData(null)
    );
  }, [enabled]);
  useEffect(() => {
    const t = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);
  if (!data || !data.text) return null;
  if (data.expiresAt && data.expiresAt.toMillis() <= nowMs) return null;
  return data;
}

const SEEN_KEY = 'alemara.announcement.seen';
/** A stamp of this announcement, to know whether this member has seen it. */
export const announcementStamp = (a: Announcement) => `${a.updatedAt?.toMillis() ?? 0}:${a.text.length}`;
export const isAnnouncementSeen = (a: Announcement) => {
  try {
    return localStorage.getItem(SEEN_KEY) === announcementStamp(a);
  } catch {
    return true;
  }
};
export const markAnnouncementSeen = (a: Announcement) => {
  try {
    localStorage.setItem(SEEN_KEY, announcementStamp(a));
  } catch {
    /* ignore */
  }
};

export type AnnouncementDuration = 'day' | 'week' | 'none';
const DURATION_MS: Record<AnnouncementDuration, number> = { day: 86400000, week: 7 * 86400000, none: 0 };

export async function saveAnnouncement(text: string, uid: string, duration: AnnouncementDuration) {
  const clean = text.replace(/\s+\n/g, '\n').trim().slice(0, ANNOUNCEMENT_MAX);
  const payload: Record<string, unknown> = { text: clean, updatedBy: uid, updatedAt: serverTimestamp() };
  if (duration !== 'none') payload.expiresAt = Timestamp.fromMillis(Date.now() + DURATION_MS[duration]);
  // setDoc without merge: a new announcement drops an old expiry.
  await setDoc(ref(), payload);
}

export const clearAnnouncement = () => deleteDoc(ref());

/** "قبل ساعتين" style age. */
export function ageLabel(ts: Timestamp | null | undefined, nowMs = Date.now()): string {
  if (!ts) return 'الحين';
  const mins = Math.max(0, Math.round((nowMs - ts.toMillis()) / 60000));
  if (mins < 1) return 'الحين';
  if (mins < 60) return mins === 1 ? 'قبل دقيقة' : mins === 2 ? 'قبل دقيقتين' : `قبل ${toArabicDigits(mins)} دقيقة`;
  const h = Math.round(mins / 60);
  if (h < 24) return h === 1 ? 'قبل ساعة' : h === 2 ? 'قبل ساعتين' : `قبل ${toArabicDigits(h)} ساعات`;
  const d = Math.round(h / 24);
  return d === 1 ? 'أمس' : d === 2 ? 'قبل يومين' : `قبل ${toArabicDigits(d)} أيام`;
}

/** The admin's editor (in the board's sheet and in لوحة المدير). */
export const AnnouncementEditor: React.FC<{
  current: Announcement | null;
  uid: string;
  onDone?: (msg: string) => void;
}> = ({ current, uid, onDone }) => {
  const [text, setText] = useState(current?.text || '');
  const [duration, setDuration] = useState<AnnouncementDuration>(current?.expiresAt ? 'week' : 'none');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => setText(current?.text || ''), [current?.text]);

  const save = async () => {
    if (!text.trim()) {
      setError('اكتب الإعلان أول');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await saveAnnouncement(text, uid, duration);
      onDone?.('انعلّق الإعلان');
    } catch {
      setError('ما انحفظ، جرّب مرة ثانية');
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    setBusy(true);
    setError('');
    try {
      await clearAnnouncement();
      setText('');
      onDone?.('انشال الإعلان');
    } catch {
      setError('ما قدرنا نشيله، جرّب مرة ثانية');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <label className="block space-y-1.5">
        <span className="flex justify-between text-[12.5px] font-bold text-[#E8DAC6]">
          <span>نص الإعلان</span>
          <span className="tabular-nums text-[#8E7963]">
            {toArabicDigits(text.trim().length)}/{toArabicDigits(ANNOUNCEMENT_MAX)}
          </span>
        </span>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value.slice(0, ANNOUNCEMENT_MAX))}
          maxLength={ANNOUNCEMENT_MAX}
          rows={3}
          placeholder="مثلاً: العشا يوم الخميس عند بيت أبو فهد"
          className="w-full resize-none rounded-xl border border-[#D4AF37]/25 bg-[#140C07] px-3 py-2.5 text-[15px] text-[#F7EFE4] placeholder:text-[#6F5C49] focus:border-[#D4AF37]/60 focus:outline-none"
        />
      </label>
      <div className="space-y-1.5">
        <p className="text-[12.5px] font-bold text-[#E8DAC6]">يبقى معلّق</p>
        <div className="grid grid-cols-3 gap-2">
          {(
            [
              ['day', 'يوم'],
              ['week', 'أسبوع'],
              ['none', 'بدون مدة'],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setDuration(k)}
              className={`min-h-[42px] rounded-xl border text-[13px] font-bold ${
                duration === k
                  ? 'border-[#D4AF37] bg-[#D4AF37]/20 text-[#F3D98B]'
                  : 'border-[#D4AF37]/20 bg-[#140C07] text-[#B9A590]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {error && <p className="rounded-xl bg-red-500/10 px-3 py-2 text-[12.5px] font-bold text-red-200">{error}</p>}
      <div className="flex gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={save}
          className="flex min-h-[48px] flex-1 items-center justify-center rounded-2xl bg-gradient-to-b from-[#F0CF7C] to-[#C99A3A] text-[15px] font-extrabold text-[#1A110B] disabled:opacity-60"
        >
          {busy ? 'لحظة…' : current ? 'عدّل الإعلان' : 'علّق الإعلان'}
        </button>
        {current && (
          <button
            type="button"
            disabled={busy}
            onClick={remove}
            className="min-h-[48px] rounded-2xl border border-red-400/40 bg-red-950/40 px-4 text-[14px] font-bold text-red-200 disabled:opacity-60"
          >
            امسحه
          </button>
        )}
      </div>
    </div>
  );
};
