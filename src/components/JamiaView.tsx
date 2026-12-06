import React, { useEffect, useState } from 'react';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  CheckCircle,
  Coins,
  LockOpen,
  LockSimple,
  Plus,
  X,
} from '@phosphor-icons/react';
import { db, handleFirestoreError, OperationType } from '../firebaseConfig';
import {
  JamiaCollection,
  JamiaContribution,
  Member,
  VALIDATION_LIMITS,
} from '../types/diwaniya';
import { formatIqd } from '../utils/arabicTime';
import { pushUrls, sendPush } from '../utils/push';
import { createSafeId } from '../utils/media';
import { CharacterAvatar } from './CharacterAvatar';
import { SHEET_PANEL, SheetPortal } from './SheetPortal';
import { useMemberNames } from '../utils/memberNames';

interface JamiaViewProps {
  currentUid: string;
  currentMember: Member;
  isAdmin: boolean;
  members: Member[];
  collections: JamiaCollection[];
}

const JamiaCard: React.FC<{
  col: JamiaCollection;
  currentUid: string;
  currentMember: Member;
  isAdmin: boolean;
  approvedMembers: Member[];
}> = ({ col, currentUid, currentMember, isAdmin, approvedMembers }) => {
  const names = useMemberNames();
  const [contributions, setContributions] = useState<JamiaContribution[]>([]);
  const [myAmount, setMyAmount] = useState<string>('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const path = `collections/${col.id}/contributions`;
    const q = query(collection(db, path), limit(30));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as JamiaContribution);
        setContributions(list);
        const mine = list.find((c) => c.uid === currentUid);
        if (mine && myAmount === '') {
          setMyAmount(String(mine.amountIqd || ''));
        }
      },
      (err) => handleFirestoreError(err, OperationType.LIST, path)
    );
    return unsub;
  }, [col.id, currentUid]);

  const paidList = contributions.filter((c) => c.paid && c.amountIqd > 0);
  const paidUids = new Set(paidList.map((c) => c.uid));
  const unpaidMembers = approvedMembers.filter((m) => !paidUids.has(m.uid));

  const totalCollected = paidList.reduce((sum, c) => sum + c.amountIqd, 0);
  const progressPct = Math.min(
    100,
    Math.round((totalCollected / Math.max(1, col.targetAmountIqd)) * 100)
  );
  const canManage = isAdmin || col.createdByUid === currentUid;
  const isClosed = col.status === 'closed';

  const handleMarkPaid = async (paid: boolean) => {
    const parsed = Math.max(
      0,
      Math.min(VALIDATION_LIMITS.JAMIA_MAX_AMOUNT, Number(myAmount) || 0)
    );
    if (paid && parsed <= 0) return;
    setSaving(true);
    const path = `collections/${col.id}/contributions/${currentUid}`;
    try {
      await setDoc(doc(db, path), {
        uid: currentUid,
        memberName: currentMember.displayName.slice(0, VALIDATION_LIMITS.NAME_MAX),
        avatarKey: currentMember.avatarKey.slice(0, 128),
        amountIqd: paid ? parsed : 0,
        paid,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async () => {
    if (!canManage) return;
    const nextStatus = isClosed ? 'open' : 'closed';
    try {
      await updateDoc(doc(db, 'collections', col.id), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `collections/${col.id}`);
    }
  };

  return (
    <article className="rounded-3xl border border-[#D4AF37]/25 bg-[#1E130C] p-5 shadow-lg space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-medium text-[#D4AF37]">
            المستفيد: {col.beneficiary} · آخر موعد: {col.deadlineIso}
          </p>
          <h3 className="mt-0.5 font-display text-lg font-extrabold text-[#F7EFE4]">
            {col.title}
          </h3>
          {col.note && (
            <p className="mt-1 text-xs text-[#B9A590]">{col.note}</p>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="text-xs font-bold text-[#F3D98B]">
            {isClosed ? 'مغلقة' : 'مفتوحة'}
          </span>
          {canManage && (!isClosed || isAdmin) && (
            <button
              type="button"
              onClick={handleToggleStatus}
              title={isClosed ? 'إعادة فتح الجمعية' : 'إغلاق الجمعية'}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-[#D4AF37]/30 bg-[#140C07] text-[#F3D98B]"
            >
              {isClosed ? (
                <LockOpen weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
              ) : (
                <LockSimple weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
              )}
            </button>
          )}
        </div>
      </div>

      {/* Progress Bar */}
      <div>
        <div className="flex items-baseline justify-between text-xs mb-1.5 tabular-nums">
          <span className="font-bold text-[#F3D98B]">
            تم جمع {formatIqd(totalCollected)} د.ع
          </span>
          <span className="text-[#B9A590]">
            الهدف {formatIqd(col.targetAmountIqd)} د.ع ({progressPct}%)
          </span>
        </div>
        <div className="h-3 w-full overflow-hidden rounded-full bg-[#140C07] border border-[#D4AF37]/20">
          <div
            style={{ width: `${progressPct}%` }}
            className="h-full rounded-full bg-gradient-to-l from-[#D4AF37] to-[#8B1E1E] transition-all duration-300"
          />
        </div>
      </div>

      {/* Contribution Form */}
      {!isClosed && (
        <div className="rounded-2xl border border-[#D4AF37]/20 bg-[#140C07] p-3 flex flex-wrap items-center gap-2">
          <input
            type="number"
            min={0}
            step={1000}
            dir="ltr"
            value={myAmount}
            onChange={(e) => setMyAmount(e.target.value)}
            placeholder="مبلغك بالدينار العراقي"
            className="flex-1 min-w-[140px] min-h-[44px] rounded-xl border border-[#D4AF37]/25 bg-[#1E130C] px-3 text-sm text-white focus:border-[#D4AF37] focus:outline-none tabular-nums"
          />
          <button
            type="button"
            disabled={saving || !myAmount || Number(myAmount) <= 0}
            onClick={() => handleMarkPaid(true)}
            className="min-h-[44px] rounded-xl bg-[#D4AF37] px-4 text-xs font-extrabold text-[#1A110B] disabled:opacity-50"
          >
            تسجيل دفعتي
          </button>
          {paidUids.has(currentUid) && (
            <button
              type="button"
              disabled={saving}
              onClick={() => handleMarkPaid(false)}
              className="min-h-[44px] rounded-xl border border-red-500/35 px-3 text-xs font-semibold text-red-300"
            >
              إلغاء
            </button>
          )}
        </div>
      )}

      {/* Paid vs Unpaid Lists */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 border-t border-[#D4AF37]/15">
        <div>
          <p className="text-xs font-bold text-[#F3D98B] mb-2 tabular-nums">
            تم الدفع ({paidList.length})
          </p>
          <div className="space-y-1.5">
            {paidList.map((c) => (
              <div
                key={c.uid}
                className="flex items-center justify-between rounded-xl bg-[#140C07] px-2.5 py-1.5 text-xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <CharacterAvatar
                    uid={c.uid}
                    avatarKey={c.avatarKey}
                    name={names.getFirstName(c.uid, c.memberName)}
                    sizeClass="h-6 w-6 rounded-lg"
                  />
                  <span className="truncate text-[#F7EFE4]">{names.getFirstName(c.uid, c.memberName)}</span>
                </div>
                <span className="font-bold text-[#D4AF37] tabular-nums whitespace-nowrap">
                  {formatIqd(c.amountIqd)} د.ع
                </span>
              </div>
            ))}
            {paidList.length === 0 && (
              <p className="text-[11px] text-[#8E7963]">لم يسجل أحد مساهمته بعد</p>
            )}
          </div>
        </div>

        <div>
          <p className="text-xs font-bold text-[#B9A590] mb-2 tabular-nums">
            لم يدفع بعد ({unpaidMembers.length})
          </p>
          <div className="flex flex-wrap gap-1.5">
            {unpaidMembers.map((m) => (
              <span
                key={m.uid}
                className="rounded-lg bg-[#140C07] px-2 py-1 text-[11px] text-[#B9A590]"
              >
                {m.displayName}
              </span>
            ))}
            {unpaidMembers.length === 0 && (
              <span className="inline-flex items-center gap-1 text-xs text-emerald-300">
                <CheckCircle weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
                الجميع ساهموا
              </span>
            )}
          </div>
        </div>
      </div>
    </article>
  );
};

export const JamiaView: React.FC<JamiaViewProps> = ({
  currentUid,
  currentMember,
  isAdmin,
  members,
  collections,
}) => {
  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState('');
  const [beneficiary, setBeneficiary] = useState('');
  const [targetAmount, setTargetAmount] = useState('');
  const [deadlineIso, setDeadlineIso] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const approvedMembers = members.filter((m) => m.approvalStatus === 'approved');

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const amountNum = Number(targetAmount);
    if (!title.trim() || !beneficiary.trim() || !deadlineIso || amountNum <= 0) return;
    setSubmitting(true);
    const id = createSafeId('jm');
    try {
      await setDoc(doc(db, 'collections', id), {
        title: title.trim().slice(0, VALIDATION_LIMITS.JAMIA_TITLE_MAX),
        beneficiary: beneficiary.trim().slice(0, VALIDATION_LIMITS.JAMIA_BENEFICIARY_MAX),
        targetAmountIqd: Math.min(VALIDATION_LIMITS.JAMIA_MAX_AMOUNT, Math.round(amountNum)),
        deadlineIso: deadlineIso.slice(0, 40),
        note: note.trim().slice(0, VALIDATION_LIMITS.JAMIA_NOTE_MAX),
        status: 'open',
        createdByUid: currentUid,
        createdByName: currentMember.displayName.slice(0, VALIDATION_LIMITS.NAME_MAX),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      sendPush({
        type: 'jamia',
        title: `جمعية جديدة: ${title.trim()}`,
        body: `لـ${beneficiary.trim()} · ساهم قبل ${deadlineIso.slice(0, 10)}`,
        url: pushUrls.jamia(),
        tag: `jamia-${id}`,
      });
      setTitle('');
      setBeneficiary('');
      setTargetAmount('');
      setDeadlineIso('');
      setNote('');
      setShowCreate(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `collections/${id}`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4 pb-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-extrabold text-[#F3D98B]">
            الجمعية العائلية
          </h1>
          <p className="text-xs text-[#B9A590]">
            تتبع المساهمات والقطيّات بالدينار العراقي (توثيق ومتابعة فقط)
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreate(true)}
          className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-[#D4AF37] px-4 text-xs font-extrabold text-[#1A110B] whitespace-nowrap shrink-0"
        >
          <Plus weight="duotone" className="h-4 w-4 text-[#1A110B]" />
          <span>جمعية جديدة</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {collections.map((col) => (
          <JamiaCard
            key={col.id}
            col={col}
            currentUid={currentUid}
            currentMember={currentMember}
            isAdmin={isAdmin}
            approvedMembers={approvedMembers}
          />
        ))}
      </div>

      {collections.length === 0 && (
        <div className="rounded-3xl border border-[#D4AF37]/20 bg-[#1E130C] py-12 text-center">
          <Coins weight="duotone" className="mx-auto h-10 w-10 text-[#D4AF37]/70" />
          <p className="mt-3 text-sm font-semibold text-[#F7EFE4]">
            ما فيه جمعيات مفتوحة الحين
          </p>
        </div>
      )}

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
                إنشاء جمعية جديدة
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
                عنوان الجمعية أو الغرض
              </label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={VALIDATION_LIMITS.JAMIA_TITLE_MAX}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="مثال: هدية زواج محمد"
                className="w-full min-h-[46px] rounded-xl border border-[#D4AF37]/25 bg-[#140C07] px-3.5 text-sm text-white focus:border-[#D4AF37] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#B9A590] mb-1">
                المستفيد
              </label>
              <input
                type="text"
                required
                maxLength={VALIDATION_LIMITS.JAMIA_BENEFICIARY_MAX}
                value={beneficiary}
                onChange={(e) => setBeneficiary(e.target.value)}
                placeholder="مثال: أخونا محمد"
                className="w-full min-h-[46px] rounded-xl border border-[#D4AF37]/25 bg-[#140C07] px-3.5 text-sm text-white focus:border-[#D4AF37] focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[#B9A590] mb-1">
                  المبلغ المستهدف (د.ع)
                </label>
                <input
                  type="number"
                  required
                  min={1000}
                  step={1000}
                  dir="ltr"
                  value={targetAmount}
                  onChange={(e) => setTargetAmount(e.target.value)}
                  placeholder="500000"
                  className="w-full min-h-[46px] rounded-xl border border-[#D4AF37]/25 bg-[#140C07] px-3 text-sm text-white focus:border-[#D4AF37] focus:outline-none tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#B9A590] mb-1">
                  آخر موعد
                </label>
                <input
                  type="date"
                  required
                  dir="ltr"
                  value={deadlineIso}
                  onChange={(e) => setDeadlineIso(e.target.value)}
                  className="w-full min-h-[46px] rounded-xl border border-[#D4AF37]/25 bg-[#140C07] px-3 text-sm text-white focus:border-[#D4AF37] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#B9A590] mb-1">
                ملاحظة (اختياري)
              </label>
              <textarea
                rows={2}
                maxLength={VALIDATION_LIMITS.JAMIA_NOTE_MAX}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="تفاصيل التسليم أو الملاحظات..."
                className="w-full rounded-xl border border-[#D4AF37]/25 bg-[#140C07] p-3 text-sm text-white focus:border-[#D4AF37] focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[48px] rounded-xl bg-[#D4AF37] text-sm font-extrabold text-[#1A110B]"
            >
              {submitting ? 'جاري الإنشاء...' : 'فتح الجمعية'}
            </button>
          </form>
        </div>
        </SheetPortal>
      )}
    </div>
  );
};
