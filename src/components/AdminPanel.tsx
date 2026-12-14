import { AdhanGroupMessageToggle } from './floor/AdhanSettings';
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
  Check,
  Crown,
  ShieldCheck,
  Trash,
  UserCheck,
  UserMinus,
  X,
} from '@phosphor-icons/react';
import { pushUrls, sendPush } from '../utils/push';
import { db, handleFirestoreError, OperationType } from '../firebaseConfig';
import {
  DIWANIYA_CHARACTERS,
  DiwaniyaSettings,
  Member,
  VALIDATION_LIMITS,
} from '../types/diwaniya';
import { CharacterAvatar } from './CharacterAvatar';
import { SHEET_PANEL, SheetPortal } from './SheetPortal';
import { NameEditSheet, SavedToast } from './NameEditSheet';
import { AnnouncementEditor, useAnnouncement } from './floor/announcement';

const StickerAdmin = React.lazy(() => import('../stickers/manage/ManagerEntry'));
const AdminGames = React.lazy(() => import('../retro/AdminGames'));
const UsageSheet = React.lazy(() => import('./admin/UsageSheet'));

interface AdminPanelProps {
  currentUid: string;
  members: Member[];
  settings: DiwaniyaSettings;
  onClose: () => void;
}

export const AdminPanel: React.FC<AdminPanelProps> = ({
  currentUid,
  members,
  settings,
  onClose,
}) => {
  const [roomTitle, setRoomTitle] = useState(settings.roomTitle);
  const [savingSettings, setSavingSettings] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [adminUids, setAdminUids] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<Member | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const announcement = useAnnouncement(true);
  const [showStickers, setShowStickers] = useState(false);
  const [showGames, setShowGames] = useState(false);
  const [showUsage, setShowUsage] = useState(false);
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 2200);
    return () => window.clearTimeout(t);
  }, [toast]);
  const editButton = (m: Member) => (
    <button
      type="button"
      onClick={() => setEditing(m)}
      aria-label={`عدّل اسم ${m.displayName}`}
      title="عدّل الاسم"
      className="min-h-[36px] inline-flex shrink-0 items-center gap-1 rounded-xl border border-[#D4AF37]/40 bg-[#2B1D13] px-2.5 text-[12px] font-bold text-[#F3D98B] active:scale-95"
    >
      <span aria-hidden>✏️</span>
      <span>عدّل الاسم</span>
    </button>
  );

  useEffect(() => {
    const q = query(collection(db, 'admins'), limit(20));
    const unsub = onSnapshot(
      q,
      (snap) => {
        setAdminUids(new Set(snap.docs.map((d) => d.id)));
      },
      () => {}
    );
    return unsub;
  }, []);

  const pendingMembers = members.filter((m) => m.approvalStatus === 'pending');
  const approvedMembers = members
    .filter((m) => m.approvalStatus === 'approved')
    .sort((a, b) => a.seatOrder - b.seatOrder);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      await updateDoc(doc(db, 'diwaniyaSettings', 'main'), {
        roomTitle:
          roomTitle.trim().slice(0, VALIDATION_LIMITS.ROOM_TITLE_MAX) ||
          'ديوانية الإمارة',
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, 'diwaniyaSettings/main');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleApprove = async (m: Member, approve: boolean) => {
    setBusyId(m.uid);
    try {
      await updateDoc(doc(db, 'members', m.uid), {
        approvalStatus: approve ? 'approved' : 'removed',
        seatOrder: approve ? approvedMembers.length + 1 : m.seatOrder,
        updatedAt: serverTimestamp(),
      });
      if (approve) {
        sendPush({
          type: 'approval',
          title: 'حياك الله بالديوانية 🎉',
          body: `${m.displayName}، انقبل طلبك وصار لك مقعد بالمجلس`,
          url: pushUrls.home(),
          targets: [m.uid],
          tag: `approval-${m.uid}`,
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `members/${m.uid}`);
    } finally {
      setBusyId(null);
    }
  };

  const handleLinkCharacter = async (m: Member, charKey: string) => {
    setBusyId(m.uid);
    try {
      if (charKey.startsWith('char:')) {
        // Detach any other approved member currently occupying this character seat
        const prevOwner = approvedMembers.find(
          (other) => other.uid !== m.uid && other.avatarKey === charKey
        );
        if (prevOwner) {
          await updateDoc(doc(db, 'members', prevOwner.uid), {
            avatarKey: 'svg:1',
            updatedAt: serverTimestamp(),
          });
        }
      }
      const charId = charKey.startsWith('char:') ? charKey.slice(5) : '';
      const isSadrSlot = charId === 'azeez' || charId === 'dhari';
      await updateDoc(doc(db, 'members', m.uid), {
        avatarKey: charKey || 'svg:1',
        seatRole:
          m.seatRole === 'sadr_admin'
            ? 'sadr_admin'
            : isSadrSlot
              ? 'sadr_partner'
              : 'member',
        seatSide: isSadrSlot ? 'center' : m.seatSide === 'left' ? 'left' : 'right',
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `members/${m.uid}`);
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleAdmin = async (m: Member) => {
    if (m.uid === currentUid) return;
    setBusyId(m.uid);
    try {
      const isCurrentlyAdmin = adminUids.has(m.uid);
      if (isCurrentlyAdmin) {
        await deleteDoc(doc(db, 'admins', m.uid));
      } else {
        await setDoc(doc(db, 'admins', m.uid), {
          uid: m.uid,
          email: '',
          createdAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `admins/${m.uid}`);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <SheetPortal>
    <div
      className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full sm:max-w-2xl rounded-t-3xl sm:rounded-3xl border border-[#D4AF37]/35 bg-[#1B110A] p-5 sm:p-6 space-y-6 shadow-2xl ${SHEET_PANEL}`}
      >
        <div className="flex items-center justify-between border-b border-[#D4AF37]/20 pb-3">
          <h2 className="font-display text-xl font-extrabold text-[#F3D98B]">
            إدارة الديوانية والأعضاء
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#B9A590]"
          >
            <X weight="duotone" className="h-5 w-5 text-[#D4AF37]" />
          </button>
        </div>

        {/* لوحة المراقبة: استهلاك Firebase من كل جوال، والأخطاء (من الـ Hub، صفر Firebase) */}
        <section className="space-y-3">
          <button
            type="button"
            onClick={() => setShowUsage(true)}
            className="w-full rounded-2xl border border-[#D4AF37]/30 bg-[#2B1D13] py-3 text-sm font-extrabold text-[#F3D98B] active:bg-[#352418]"
          >
            📊 لوحة المراقبة: استهلاك Firebase والأخطاء
          </button>
        </section>
        {showUsage && (
          <SheetPortal>
            <React.Suspense fallback={null}>
              <UsageSheet members={members} onClose={() => setShowUsage(false)} />
            </React.Suspense>
          </SheetPortal>
        )}

        {/* 1. Pending Requests */}
        <section className="space-y-3">
          <h3 className="font-display text-sm font-bold text-[#F7EFE4] tabular-nums">
            طلبات الانضمام الجديدة ({pendingMembers.length})
          </h3>
          {pendingMembers.length === 0 ? (
            <p className="text-xs text-[#8E7963]">لا توجد طلبات بانتظار الموافقة.</p>
          ) : (
            <div className="space-y-2">
              {pendingMembers.map((m) => (
                <div
                  key={m.uid}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-[#D4AF37]/30 bg-[#140C07] p-3"
                >
                  <div className="flex items-center gap-3">
                    <CharacterAvatar
                      uid={m.uid}
                      avatarKey={m.avatarKey}
                      name={m.displayName}
                      sizeClass="h-11 w-11"
                    />
                    <div>
                      <p className="text-sm font-bold text-[#F7EFE4]">
                        {m.displayName}
                      </p>
                      <p className="text-[11px] text-[#B9A590]">{m.fullName || 'طلب عضوية جديد'}</p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {editButton(m)}
                    <button
                      type="button"
                      disabled={busyId === m.uid}
                      onClick={() => handleApprove(m, true)}
                      className="min-h-[40px] inline-flex items-center gap-1 rounded-xl bg-[#D4AF37] px-3 text-xs font-extrabold text-[#1A110B]"
                    >
                      <UserCheck weight="duotone" className="h-4 w-4 text-[#1A110B]" />
                      <span>قبول</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyId === m.uid}
                      onClick={() => handleApprove(m, false)}
                      className="min-h-[40px] inline-flex items-center gap-1 rounded-xl border border-red-500/40 px-3 text-xs font-bold text-red-300"
                    >
                      <UserMinus weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
                      <span>رفض</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* 2. Room Title */}
        <section className="space-y-3 border-t border-[#D4AF37]/15 pt-4">
          <h3 className="font-display text-sm font-bold text-[#F7EFE4]">
            اسم الديوانية
          </h3>
          <form onSubmit={handleSaveSettings} className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="text"
              value={roomTitle}
              onChange={(e) => setRoomTitle(e.target.value)}
              placeholder="اسم الديوانية"
              className="flex-1 min-h-[44px] rounded-xl border border-[#D4AF37]/25 bg-[#140C07] px-3 text-xs text-white"
            />
            <button
              type="submit"
              disabled={savingSettings}
              className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#8B1E1E] px-4 text-xs font-bold text-[#FFF8EB]"
            >
              <Check weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
              <span>{savingSettings ? 'جاري الحفظ...' : 'حفظ الاسم'}</span>
            </button>
          </form>
        </section>

        {/* لوحة الإعلانات (also editable with a long press on the board on the floor) */}
        <section className="space-y-3 border-t border-[#D4AF37]/15 pt-4">
          <h3 className="font-display text-sm font-bold text-[#F7EFE4]">📌 لوحة الإعلانات</h3>
          <AnnouncementEditor current={announcement} uid={currentUid} onDone={(msg) => setToast(msg)} />
        </section>

        {/* الأذان */}
        <section className="space-y-3 border-t border-[#D4AF37]/15 pt-4">
          <h3 className="font-display text-sm font-bold text-[#F7EFE4]">🕌 الأذان</h3>
          <AdhanGroupMessageToggle />
        </section>

        {/* الملصقات: official packs, and members' shared ones */}
        <section className="space-y-3 border-t border-[#D4AF37]/15 pt-4">
          <h3 className="font-display text-sm font-bold text-[#F7EFE4]">🎨 الملصقات</h3>
          <p className="text-xs text-[#B9A590]">
            سوّ حزم رسمية للكل وارفع لها ملفات، رتّبها، واحذف أي ملصق أو حزمة مشتركة من الأعضاء.
          </p>
          <button
            type="button"
            onClick={() => setShowStickers(true)}
            className="w-full rounded-2xl border border-[#D4AF37]/30 bg-[#2B1D13] py-3 text-sm font-extrabold text-[#F3D98B] active:bg-[#352418]"
          >
            إدارة الملصقات
          </button>
        </section>
        {showStickers && (
          <React.Suspense fallback={null}>
            <StickerAdmin
              uid={currentUid}
              isAdmin
              mode="admin"
              nameOf={(uid) => members.find((m) => m.uid === uid)?.displayName || 'عضو'}
              onClose={() => setShowStickers(false)}
            />
          </React.Suspense>
        )}

        {/* ألعاب الربع المجانية: games for everyone (free / homebrew only) */}
        <section className="space-y-3 border-t border-[#D4AF37]/15 pt-4">
          <h3 className="font-display text-sm font-bold text-[#F7EFE4]">🎮 رف عبدالعزيز (للشباب)</h3>
          {showGames ? (
            <React.Suspense fallback={<p className="text-xs text-[#B9A590]">...</p>}>
              <AdminGames uid={currentUid} />
            </React.Suspense>
          ) : (
            <button
              type="button"
              onClick={() => setShowGames(true)}
              className="w-full rounded-2xl border border-[#D4AF37]/30 bg-[#2B1D13] py-3 text-sm font-extrabold text-[#F3D98B] active:bg-[#352418]"
            >
              إدارة ألعاب الربع
            </button>
          )}
        </section>

        {/* 3. Approved Members & Linking to 9 Diwaniya Characters */}
        <section className="space-y-3 border-t border-[#D4AF37]/15 pt-4">
          <h3 className="font-display text-sm font-bold text-[#F7EFE4] tabular-nums">
            ربط الأعضاء بشخصيات المجلس ({approvedMembers.length})
          </h3>
          <div className="space-y-3">
            {approvedMembers.map((m) => {
              const linkedChar = DIWANIYA_CHARACTERS.find(
                (c) => `char:${c.id}` === m.avatarKey
              );
              return (
                <div
                  key={m.uid}
                  className="rounded-2xl border border-[#D4AF37]/20 bg-[#140C07] p-3.5 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <CharacterAvatar
                        uid={m.uid}
                        avatarKey={m.avatarKey}
                        name={m.displayName}
                        sizeClass="h-12 w-12"
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-bold text-[#F7EFE4] flex items-center gap-1.5">
                            <span>{m.displayName}</span>
                            {m.uid === currentUid && <span className="text-[11px] font-medium text-[#B9A590]">(أنت)</span>}
                            {m.seatRole === 'sadr_admin' && (
                              <Crown weight="duotone" className="h-3.5 w-3.5 text-[#D4AF37]" />
                            )}
                          </p>
                          {editButton(m)}
                        </div>
                        {m.fullName && <p className="text-[11.5px] text-[#E8DAC6]">{m.fullName}</p>}
                        <p className="text-[11px] text-[#B9A590]">
                          {linkedChar
                            ? `مربوط بشخصية: ${linkedChar.name}`
                            : 'غير مربوط بمقعد شخصية في المجلس'}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                    {m.uid !== currentUid && (
                      <button
                        type="button"
                        disabled={busyId === m.uid}
                        onClick={() => handleApprove(m, false)}
                        title="إزالة من الديوانية"
                        className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-red-950/50 text-red-300"
                      >
                        <Trash weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
                      </button>
                    )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      disabled={busyId === m.uid}
                      value={m.avatarKey.startsWith('char:') ? m.avatarKey : ''}
                      onChange={(e) => handleLinkCharacter(m, e.target.value)}
                      className="flex-1 min-w-[180px] min-h-[40px] rounded-xl border border-[#D4AF37]/25 bg-[#1E130C] px-3 text-xs text-[#F7EFE4]"
                    >
                      <option value="">اختر الشخصية في المجلس...</option>
                      {DIWANIYA_CHARACTERS.map((char) => {
                        const occupiedBy = approvedMembers.find(
                          (other) =>
                            other.uid !== m.uid &&
                            other.avatarKey === `char:${char.id}`
                        );
                        return (
                          <option key={char.id} value={`char:${char.id}`}>
                            {char.name}
                            {char.isSadr ? ' (الصدر)' : ''}
                            {occupiedBy ? ` — حالياً: ${occupiedBy.displayName}` : ''}
                          </option>
                        );
                      })}
                    </select>

                    {m.uid !== currentUid && (
                      <button
                        type="button"
                        disabled={busyId === m.uid}
                        onClick={() => handleToggleAdmin(m)}
                        className={`min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-colors ${
                          adminUids.has(m.uid)
                            ? 'border-[#D4AF37] bg-[#D4AF37]/20 text-[#F3D98B]'
                            : 'border-[#D4AF37]/25 bg-[#1E130C] text-[#B9A590]'
                        }`}
                      >
                        <ShieldCheck weight="duotone" className="h-3.5 w-3.5 text-[#D4AF37]" />
                        <span>
                          {adminUids.has(m.uid) ? 'مدير مفعّل' : 'منح صلاحية مدير'}
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
    {editing && (
      <NameEditSheet
        member={members.find((x) => x.uid === editing.uid) || editing}
        self={editing.uid === currentUid}
        onClose={() => setEditing(null)}
        onSaved={() => setToast('انحفظ')}
      />
    )}
    {toast && <SavedToast text={toast} />}
    </SheetPortal>
  );
};
