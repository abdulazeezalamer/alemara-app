import React, { useEffect, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  CalendarDots,
  CalendarHeart,
  Clock,
  MapPin,
  Plus,
  Trash,
  X,
} from '@phosphor-icons/react';
import { db, handleFirestoreError, OperationType } from '../firebaseConfig';
import {
  EventRsvp,
  FamilyEvent,
  Member,
  RsvpResponse,
  VALIDATION_LIMITS,
} from '../types/diwaniya';
import { formatDateTimeArabic, isTodayIso } from '../utils/arabicTime';
import { pushUrls, sendPush } from '../utils/push';
import { createSafeId } from '../utils/media';
import { CharacterAvatar } from './CharacterAvatar';
import { SHEET_PANEL, SheetPortal } from './SheetPortal';
import { useMemberNames } from '../utils/memberNames';

interface EventsViewProps {
  currentUid: string;
  currentMember: Member;
  isAdmin: boolean;
  events: FamilyEvent[];
  focus?: { id: string | null; nonce: number } | null;
}

const RSVP_OPTIONS: RsvpResponse[] = ['حاضر', 'يمكن', 'ما اگدر'];

const EventCard: React.FC<{
  ev: FamilyEvent;
  currentUid: string;
  currentMember: Member;
  isAdmin: boolean;
  flash?: boolean;
}> = ({ ev, currentUid, currentMember, isAdmin, flash = false }) => {
  const names = useMemberNames();
  const [rsvps, setRsvps] = useState<EventRsvp[]>([]);
  const [savingRsvp, setSavingRsvp] = useState(false);

  useEffect(() => {
    const path = `events/${ev.id}/rsvps`;
    const q = query(collection(db, path), limit(30));
    const unsub = onSnapshot(
      q,
      (snap) => {
        setRsvps(snap.docs.map((d) => d.data() as EventRsvp));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, path)
    );
    return unsub;
  }, [ev.id]);

  const myRsvp = rsvps.find((r) => r.uid === currentUid)?.response;
  const attending = rsvps.filter((r) => r.response === 'حاضر');
  const maybe = rsvps.filter((r) => r.response === 'يمكن');
  const declined = rsvps.filter((r) => r.response === 'ما اگدر');
  const isToday = isTodayIso(ev.dateTimeIso);
  const canManage = isAdmin || ev.createdByUid === currentUid;

  const handleVote = async (resp: RsvpResponse) => {
    setSavingRsvp(true);
    const path = `events/${ev.id}/rsvps/${currentUid}`;
    try {
      await setDoc(doc(db, path), {
        uid: currentUid,
        memberName: currentMember.displayName.slice(0, VALIDATION_LIMITS.NAME_MAX),
        avatarKey: currentMember.avatarKey.slice(0, 128),
        response: resp,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    } finally {
      setSavingRsvp(false);
    }
  };

  const handleDelete = async () => {
    try {
      await deleteDoc(doc(db, 'events', ev.id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `events/${ev.id}`);
    }
  };

  return (
    <article
      id={`event-${ev.id}`}
      className={`rounded-3xl border p-5 shadow-lg transition-colors ${flash ? 'ring-2 ring-[#D4AF37]' : ''} ${
        isToday
          ? 'border-[#D4AF37]/60 bg-gradient-to-b from-[#2E1A10] to-[#1E130C]'
          : 'border-[#D4AF37]/25 bg-[#1E130C]'
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          {isToday && (
            <p className="mb-1 text-xs font-bold text-[#F3D98B]">
              مناسبة اليوم — لا تنسوا الحضور
            </p>
          )}
          <h3 className="font-display text-lg font-extrabold text-[#F7EFE4]">
            {ev.title}
          </h3>
          <p className="mt-1 text-xs text-[#B9A590]">
            بدعوة من {names.getFirstName(ev.createdByUid, ev.createdByName)}
          </p>
        </div>
        {canManage && (
          <button
            type="button"
            onClick={handleDelete}
            aria-label="حذف المناسبة"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#B9A590] hover:text-red-400"
          >
            <Trash weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
          </button>
        )}
      </div>

      <div className="mt-3 space-y-1.5 text-xs text-[#F7EFE4]">
        <div className="flex items-center gap-2">
          <Clock weight="duotone" className="h-4 w-4 text-[#D4AF37] shrink-0" />
          <span>{formatDateTimeArabic(ev.dateTimeIso)}</span>
        </div>
        <div className="flex items-center gap-2">
          <MapPin weight="duotone" className="h-4 w-4 text-[#D4AF37] shrink-0" />
          <span>{ev.place}</span>
        </div>
        {ev.note && (
          <p className="pt-1 text-xs leading-relaxed text-[#B9A590]">{ev.note}</p>
        )}
      </div>

      {/* RSVP Buttons */}
      <div className="mt-4 grid grid-cols-3 gap-2 rounded-xl bg-[#140C07] p-1 border border-[#D4AF37]/15">
        {RSVP_OPTIONS.map((opt) => {
          const active = myRsvp === opt;
          return (
            <button
              key={opt}
              type="button"
              disabled={savingRsvp}
              onClick={() => handleVote(opt)}
              className={`min-h-[44px] rounded-lg text-xs font-bold transition-colors ${
                active
                  ? opt === 'حاضر'
                    ? 'bg-[#D4AF37] text-[#1A110B]'
                    : opt === 'يمكن'
                      ? 'bg-[#8B1E1E] text-[#FFF8EB]'
                      : 'bg-[#3B2A20] text-[#F7EFE4]'
                  : 'text-[#B9A590] hover:text-white'
              }`}
            >
              {opt === 'ما اگدر' ? 'ما أقدر' : opt}
            </button>
          );
        })}
      </div>

      {/* Attendees Summary */}
      <div className="mt-4 space-y-3 border-t border-[#D4AF37]/15 pt-3">
        <div>
          <p className="text-xs font-bold text-[#F3D98B] mb-1.5 tabular-nums">
            حاضر ({attending.length})
          </p>
          {attending.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {attending.map((r) => (
                <div
                  key={r.uid}
                  className="flex items-center gap-1.5 rounded-xl bg-[#140C07] border border-[#D4AF37]/20 px-2 py-1"
                >
                  <CharacterAvatar
                    uid={r.uid}
                    avatarKey={r.avatarKey}
                    name={names.getFirstName(r.uid, r.memberName)}
                    sizeClass="h-6 w-6 rounded-lg"
                  />
                  <span className="text-[11px] font-medium text-[#F7EFE4]">
                    {names.getFirstName(r.uid, r.memberName)}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-[11px] text-[#8E7963]">ما فيه أحد أكد للحين</p>
          )}
        </div>

        {(maybe.length > 0 || declined.length > 0) && (
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-[#B9A590]">
            {maybe.length > 0 && (
              <span>
                يمكن ({maybe.length}): {maybe.map((r) => r.memberName).join('، ')}
              </span>
            )}
            {declined.length > 0 && (
              <span>
                ما أقدر ({declined.length}):{' '}
                {declined.map((r) => r.memberName).join('، ')}
              </span>
            )}
          </div>
        )}
      </div>
    </article>
  );
};

export const EventsView: React.FC<EventsViewProps> = ({
  currentUid,
  currentMember,
  isAdmin,
  events,
  focus = null,
}) => {
  const [showCreate, setShowCreate] = useState(false);
  // From the Diwaniya floor: open the "new event" form, or scroll to (and flash) an event.
  const [flashId, setFlashId] = useState<string | null>(null);
  useEffect(() => {
    if (!focus) return;
    if (!focus.id) {
      setShowCreate(true);
      return;
    }
    setFlashId(focus.id);
    const t1 = window.setTimeout(() => {
      document.getElementById(`event-${focus.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 120);
    const t2 = window.setTimeout(() => setFlashId(null), 2400);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [focus?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps
  const [title, setTitle] = useState('');
  const [dateTimeIso, setDateTimeIso] = useState('');
  const [place, setPlace] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const todayEvents = events.filter((ev) => isTodayIso(ev.dateTimeIso));

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !dateTimeIso || !place.trim()) return;
    setSubmitting(true);
    const id = createSafeId('ev');
    try {
      await setDoc(doc(db, 'events', id), {
        title: title.trim().slice(0, VALIDATION_LIMITS.EVENT_TITLE_MAX),
        dateTimeIso: dateTimeIso.slice(0, 40),
        place: place.trim().slice(0, VALIDATION_LIMITS.EVENT_PLACE_MAX),
        note: note.trim().slice(0, VALIDATION_LIMITS.EVENT_NOTE_MAX),
        createdByUid: currentUid,
        createdByName: currentMember.displayName.slice(0, VALIDATION_LIMITS.NAME_MAX),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      sendPush({
        type: 'event',
        title: `مناسبة جديدة: ${title.trim()}`,
        body: `${place.trim()} · ${formatDateTimeArabic(dateTimeIso)}`,
        url: pushUrls.events(),
        tag: `event-${id}`,
      });
      setTitle('');
      setDateTimeIso('');
      setPlace('');
      setNote('');
      setShowCreate(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `events/${id}`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4 pb-6">
      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-extrabold text-[#F3D98B]">
            مناسبات الربع والأهل
          </h1>
          <p className="text-xs text-[#B9A590]">
            العزائم، الجمعات، والأفراح — سجّل حضورك عشان يشوفها الكل
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreate(true)}
          className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-[#D4AF37] px-4 text-xs font-extrabold text-[#1A110B] whitespace-nowrap shrink-0"
        >
          <Plus weight="duotone" className="h-4 w-4 text-[#1A110B]" />
          <span>مناسبة جديدة</span>
        </button>
      </div>

      {/* Today Reminder Banner */}
      {todayEvents.length > 0 && (
        <div className="rounded-2xl border border-[#D4AF37]/50 bg-[#8B1E1E]/35 p-4 flex items-center gap-3">
          <CalendarHeart weight="duotone" className="h-6 w-6 text-[#D4AF37] shrink-0" />
          <div>
            <p className="text-xs font-bold text-[#F3D98B]">تذكير بمناسبة اليوم</p>
            <p className="text-sm font-semibold text-[#F7EFE4]">
              {todayEvents.map((e) => `${e.title} (${e.place})`).join(' · ')}
            </p>
          </div>
        </div>
      )}

      {/* Events List */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {events.map((ev) => (
          <EventCard
            key={ev.id}
            ev={ev}
            currentUid={currentUid}
            currentMember={currentMember}
            isAdmin={isAdmin}
            flash={flashId === ev.id}
          />
        ))}
      </div>

      {events.length === 0 && (
        <div className="rounded-3xl border border-[#D4AF37]/20 bg-[#1E130C] py-12 text-center">
          <CalendarDots weight="duotone" className="mx-auto h-10 w-10 text-[#D4AF37]/70" />
          <p className="mt-3 text-sm font-semibold text-[#F7EFE4]">
            ما فيه مناسبات مجدولة الحين
          </p>
          <p className="mt-1 text-xs text-[#B9A590]">
            حط أول عزيمة أو جمعة للشباب
          </p>
        </div>
      )}

      {/* Create Event Sheet */}
      {showCreate && (
        <SheetPortal>
        <div
          className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setShowCreate(false)}
        >
          <form
            onSubmit={handleCreate}
            onClick={(e) => e.stopPropagation()}
            className={`w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl border border-[#D4AF37]/35 bg-[#1E130C] p-6 space-y-4 ${SHEET_PANEL}`}
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-[#F3D98B]">
                إضافة مناسبة جديدة
              </h2>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center text-[#B9A590]"
              >
                <X weight="duotone" className="h-5 w-5 text-[#D4AF37]" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#B9A590] mb-1">
                عنوان المناسبة
              </label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={VALIDATION_LIMITS.EVENT_TITLE_MAX}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="مثال: عشاء الشباب بالديوانية"
                className="w-full min-h-[46px] rounded-xl border border-[#D4AF37]/25 bg-[#140C07] px-3.5 text-sm text-white focus:border-[#D4AF37] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#B9A590] mb-1">
                التاريخ والوقت
              </label>
              <input
                type="datetime-local"
                required
                dir="ltr"
                value={dateTimeIso}
                onChange={(e) => setDateTimeIso(e.target.value)}
                className="w-full min-h-[46px] rounded-xl border border-[#D4AF37]/25 bg-[#140C07] px-3.5 text-sm text-white focus:border-[#D4AF37] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#B9A590] mb-1">
                المكان
              </label>
              <input
                type="text"
                required
                maxLength={VALIDATION_LIMITS.EVENT_PLACE_MAX}
                value={place}
                onChange={(e) => setPlace(e.target.value)}
                placeholder="مثال: استراحة الربع"
                className="w-full min-h-[46px] rounded-xl border border-[#D4AF37]/25 bg-[#140C07] px-3.5 text-sm text-white focus:border-[#D4AF37] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#B9A590] mb-1">
                ملاحظات (اختياري)
              </label>
              <textarea
                rows={2}
                maxLength={VALIDATION_LIMITS.EVENT_NOTE_MAX}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="أي تفاصيل إضافية..."
                className="w-full rounded-xl border border-[#D4AF37]/25 bg-[#140C07] p-3 text-sm text-white focus:border-[#D4AF37] focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[48px] rounded-xl bg-[#D4AF37] text-sm font-extrabold text-[#1A110B]"
            >
              {submitting ? 'جاري النشر...' : 'نشر المناسبة'}
            </button>
          </form>
        </div>
        </SheetPortal>
      )}
    </div>
  );
};
