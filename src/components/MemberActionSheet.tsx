import React, { createContext, useContext, useMemo, useState } from 'react';
import {
  At,
  BellSlash,
  BellRinging,
  ChatCircleDots,
  CircleDashed,
  MapPin,
  Phone,
  UserCircle,
  UserMinus,
  UserSwitch,
  VideoCamera,
  X,
} from '@phosphor-icons/react';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { db } from '../firebaseConfig';
import { DIWANIYA_CHARACTERS, Member, getStatusMeta } from '../types/diwaniya';
import { useCalls } from '../calls/CallProvider';
import { useStories } from '../stories/StoriesProvider';
import { useAreaName, useLocationSharing } from '../utils/LocationSharing';
import { agoLabel, tsToMs } from '../utils/memberLocations';
import { formatRelativeArabic } from '../utils/arabicTime';
import { setMemberMuted } from '../utils/push';
import { StatusPhosphorIcon } from './DiwaniyaIcons';
import { FaceCircle } from './FaceCircle';
import { SHEET_PANEL, SheetPortal } from './SheetPortal';

interface MemberMenuValue {
  open: (member: Member) => void;
}

const MemberMenuContext = createContext<MemberMenuValue>({ open: () => {} });
export const useMemberMenu = () => useContext(MemberMenuContext);

export const MemberMenuProvider: React.FC<{
  currentUid: string;
  isAdmin: boolean;
  isGuest: boolean;
  members: Member[];
  mutedUids: string[];
  onStartPrivateChat: (m: Member) => void;
  onMention: (m: Member) => void;
  onShowOnMap: (m: Member) => void;
  toast: (t: string) => void;
  children: React.ReactNode;
}> = ({ children, ...props }) => {
  const [target, setTarget] = useState<Member | null>(null);
  const value = useMemo<MemberMenuValue>(() => ({ open: (m) => setTarget(m) }), []);
  // Always show the freshest copy of the member.
  const live = target ? props.members.find((m) => m.uid === target.uid) || target : null;
  return (
    <MemberMenuContext.Provider value={value}>
      {children}
      {live && <MemberActionSheet member={live} onClose={() => setTarget(null)} {...props} />}
    </MemberMenuContext.Provider>
  );
};

const GOLD_ICON = 'h-[22px] w-[22px] text-[#D4AF37]';

const MemberActionSheet: React.FC<{
  member: Member;
  currentUid: string;
  isAdmin: boolean;
  isGuest: boolean;
  members: Member[];
  mutedUids: string[];
  onStartPrivateChat: (m: Member) => void;
  onMention: (m: Member) => void;
  onShowOnMap: (m: Member) => void;
  toast: (t: string) => void;
  onClose: () => void;
}> = ({ member, currentUid, isAdmin, isGuest, members, mutedUids, onStartPrivateChat, onMention, onShowOnMap, toast, onClose }) => {
  const calls = useCalls();
  const stories = useStories();
  const loc = useLocationSharing();
  const [view, setView] = useState<'menu' | 'profile' | 'character' | 'remove'>('menu');
  const [busy, setBusy] = useState(false);
  const isSelf = member.uid === currentUid;
  const locDoc = loc.docs.get(member.uid);
  const shared = locDoc?.location && locDoc.locationMode !== 'hidden' ? locDoc.location : null;
  // Area name only (approximate), never the exact point.
  const area = useAreaName(
    shared ? Math.round(shared.lat * 100) / 100 : undefined,
    shared ? Math.round(shared.lng * 100) / 100 : undefined
  );
  const muted = mutedUids.includes(member.uid);
  const status = getStatusMeta(member.statusLocation);

  const run = (fn: () => void) => () => {
    onClose();
    fn();
  };

  const items: { key: string; label: string; icon: React.ReactNode; onClick: () => void; danger?: boolean }[] = [];
  items.push({ key: 'profile', label: 'الملف الشخصي', icon: <UserCircle weight="duotone" className={GOLD_ICON} />, onClick: () => setView('profile') });
  if (!isSelf && !isGuest) {
    items.push({ key: 'dm', label: 'رسالة خاصة', icon: <ChatCircleDots weight="duotone" className={GOLD_ICON} />, onClick: run(() => onStartPrivateChat(member)) });
    if (calls.enabled) {
      items.push({ key: 'voice', label: 'اتصال صوتي', icon: <Phone weight="duotone" className={GOLD_ICON} />, onClick: run(() => calls.startCall(member, 'voice')) });
      items.push({ key: 'video', label: 'اتصال فيديو', icon: <VideoCamera weight="duotone" className={GOLD_ICON} />, onClick: run(() => calls.startCall(member, 'video')) });
    }
  }
  if (!isSelf) {
    items.push({ key: 'mention', label: 'منشن', icon: <At weight="duotone" className={GOLD_ICON} />, onClick: run(() => onMention(member)) });
  }
  if (!isGuest && shared) {
    items.push({ key: 'map', label: 'وينه على الخريطة', icon: <MapPin weight="duotone" className={GOLD_ICON} />, onClick: run(() => onShowOnMap(member)) });
  }
  if (!isGuest && stories.hasStory(member.uid)) {
    items.push({ key: 'story', label: isSelf ? 'شوف ستوريك' : 'شوف ستوريه', icon: <CircleDashed weight="duotone" className={GOLD_ICON} />, onClick: run(() => stories.openViewer(member.uid)) });
  }
  if (!isSelf && !isGuest) {
    items.push({
      key: 'mute',
      label: muted ? 'رجّع إشعاراته' : 'كتم إشعاراته',
      icon: muted ? <BellRinging weight="duotone" className={GOLD_ICON} /> : <BellSlash weight="duotone" className={GOLD_ICON} />,
      onClick: run(() => {
        setMemberMuted(currentUid, member.uid, !muted)
          .then(() => toast(muted ? `رجعت إشعارات ${member.displayName}` : `كتمت إشعارات ${member.displayName} بالسوالف`))
          .catch(() => toast('ما زبطت، جرّب مرة ثانية'));
      }),
    });
  }
  if (isAdmin) {
    items.push({ key: 'char', label: 'تغيير الشخصية', icon: <UserSwitch weight="duotone" className={GOLD_ICON} />, onClick: () => setView('character') });
    if (!isSelf) {
      items.push({ key: 'remove', label: 'إزالة من الديوانية', icon: <UserMinus weight="duotone" className="h-[22px] w-[22px] text-[#E5484D]" />, onClick: () => setView('remove'), danger: true });
    }
  }

  const changeCharacter = async (charId: string) => {
    setBusy(true);
    try {
      const key = `char:${charId}`;
      const prev = members.find((m) => m.avatarKey === key && m.uid !== member.uid);
      if (prev) await updateDoc(doc(db, 'members', prev.uid), { avatarKey: 'svg:1', updatedAt: serverTimestamp() });
      await updateDoc(doc(db, 'members', member.uid), { avatarKey: key, updatedAt: serverTimestamp() });
      toast('تغيّرت الشخصية');
      onClose();
    } catch {
      toast('ما تغيّرت، جرّب مرة ثانية');
    } finally {
      setBusy(false);
    }
  };

  const removeMember = async () => {
    setBusy(true);
    try {
      await updateDoc(doc(db, 'members', member.uid), {
        approvalStatus: 'removed',
        presence: 'offline',
        updatedAt: serverTimestamp(),
      });
      toast(`انشال ${member.displayName} من الديوانية`);
      onClose();
    } catch {
      toast('ما زبطت الإزالة');
    } finally {
      setBusy(false);
    }
  };

  return (
    <SheetPortal>
      <div
        dir="rtl"
        className="chat-fade-in fixed inset-0 z-[75] flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-[3px]"
        onClick={onClose}
        onContextMenu={(e) => e.preventDefault()}
        style={{ fontFamily: "'Tajawal', 'Cairo', sans-serif" }}
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className={`chat-no-callout w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl border border-[#D4AF37]/45 bg-gradient-to-b from-[#2B1D13] to-[#1E130C] p-4 shadow-[0_-10px_40px_rgba(0,0,0,0.6)] ${SHEET_PANEL}`}
        >
          <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-[#D4AF37]/40 sm:hidden" />
          <div className="flex items-center gap-3 px-1 pb-3">
            <FaceCircle uid={member.uid} avatarKey={member.avatarKey} name={member.displayName} size={52} offline={member.presence !== 'online'} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[17px] font-extrabold text-[#F3D98B]">{member.displayName}</p>
              <p className="flex items-center gap-1 text-[12.5px] text-[#B9A590]">
                <StatusPhosphorIcon iconKey={status.iconKey} className="h-3.5 w-3.5" />
                {status.label} · {member.presence === 'online' ? 'موجود الحين' : formatRelativeArabic(member.lastSeen)}
              </p>
            </div>
            <button type="button" onClick={onClose} className="flex h-11 w-11 items-center justify-center rounded-xl" aria-label="إغلاق">
              <X weight="duotone" className="h-5 w-5 text-[#D4AF37]" />
            </button>
          </div>

          {view === 'menu' && (
            <div className="overflow-hidden rounded-2xl border border-[#D4AF37]/20 bg-[#140C07]/80">
              {items.map((it, i) => (
                <button
                  key={it.key}
                  type="button"
                  onClick={it.onClick}
                  className={`flex h-[52px] w-full items-center gap-3 px-4 text-right text-[15px] font-bold active:bg-white/5 ${
                    it.danger ? 'text-[#FF8A8A]' : 'text-[#F7EFE4]'
                  } ${i > 0 ? 'border-t border-white/[0.06]' : ''}`}
                >
                  {it.icon}
                  <span className="flex-1">{it.label}</span>
                </button>
              ))}
            </div>
          )}

          {view === 'profile' && (
            <div className="space-y-2 rounded-2xl border border-[#D4AF37]/20 bg-[#140C07]/80 p-4">
              <div className="flex justify-center pb-2">
                <FaceCircle uid={member.uid} avatarKey={member.avatarKey} name={member.displayName} size={96} />
              </div>
              <Row label="الحالة" value={status.label} />
              <Row label="آخر ظهور" value={member.presence === 'online' ? 'موجود الحين' : formatRelativeArabic(member.lastSeen)} />
              <Row
                label="المنطقة (تقريبية)"
                value={shared ? `${area || 'نجيب اسم المنطقة…'} · ${agoLabel(tsToMs(shared.updatedAt))}` : 'ما يشارك موقعه'}
              />
              <button
                type="button"
                onClick={() => setView('menu')}
                className="mt-2 min-h-[44px] w-full rounded-2xl border border-[#D4AF37]/30 text-sm font-bold text-[#F3D98B]"
              >
                رجوع
              </button>
            </div>
          )}

          {view === 'character' && (
            <div className="rounded-2xl border border-[#D4AF37]/20 bg-[#140C07]/80 p-3">
              <p className="mb-2 text-[13px] font-bold text-[#F3D98B]">اختر شخصية {member.displayName} بالديوانية:</p>
              <div className="grid grid-cols-3 gap-2">
                {DIWANIYA_CHARACTERS.map((c) => {
                  const owner = members.find((m) => m.avatarKey === `char:${c.id}`);
                  const mine = member.avatarKey === `char:${c.id}`;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      disabled={busy || mine}
                      onClick={() => changeCharacter(c.id)}
                      className={`flex flex-col items-center gap-1 rounded-2xl border p-2 ${
                        mine ? 'border-[#D4AF37] bg-[#D4AF37]/10' : 'border-white/10'
                      } disabled:opacity-80`}
                    >
                      <FaceCircle avatarKey={`char:${c.id}`} name={c.name} size={48} />
                      <span className="text-[12px] font-bold text-[#F7EFE4]">{c.name}</span>
                      <span className="max-w-full truncate text-[10px] text-[#8E7963]">
                        {owner ? (owner.uid === member.uid ? 'الحالية' : owner.displayName) : 'فاضية'}
                      </span>
                    </button>
                  );
                })}
              </div>
              <button type="button" onClick={() => setView('menu')} className="mt-3 min-h-[44px] w-full rounded-2xl border border-[#D4AF37]/30 text-sm font-bold text-[#F3D98B]">
                رجوع
              </button>
            </div>
          )}

          {view === 'remove' && (
            <div className="rounded-2xl border border-red-500/30 bg-red-950/30 p-4 text-center">
              <p className="text-[15px] font-extrabold text-[#F7EFE4]">تشيل {member.displayName} من الديوانية؟</p>
              <p className="mt-1 text-[12.5px] text-[#B9A590]">ما يقدر يدخل لين توافق عليه من جديد.</p>
              <div className="mt-4 flex gap-2">
                <button type="button" onClick={() => setView('menu')} className="min-h-[46px] flex-1 rounded-2xl border border-[#D4AF37]/30 text-sm font-bold text-[#F7EFE4]">
                  لا
                </button>
                <button type="button" disabled={busy} onClick={removeMember} className="min-h-[46px] flex-1 rounded-2xl bg-[#E5484D] text-sm font-extrabold text-white disabled:opacity-60">
                  إي، شيله
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </SheetPortal>
  );
};

const Row: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="flex items-center justify-between gap-3 border-b border-white/[0.06] pb-2 last:border-0">
    <span className="text-[12.5px] text-[#B9A590]">{label}</span>
    <span className="text-[14px] font-bold text-[#F7EFE4]">{value}</span>
  </div>
);
