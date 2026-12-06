import { isSystemMessage, lastListMessage } from '../utils/systemMessages';
import { useMemberNames } from '../utils/memberNames';
import React, { useMemo, useState } from 'react';
import { Crown, PencilSimple, PushPin, X, ChatsCircle } from '@phosphor-icons/react';
import type { Timestamp } from 'firebase/firestore';
import { ChatMessage, Member, PrivateThread, getStatusMeta } from '../types/diwaniya';
import { formatTimeArabic } from '../utils/arabicTime';
import { GROUP_THREAD_ID, unreadLabel } from '../utils/chatUnread';
import { StatusPhosphorIcon } from './DiwaniyaIcons';
import { FaceCircle } from './FaceCircle';
import { SHEET_PANEL, SheetPortal } from './SheetPortal';

const GOLD = '#D4AF37';
const FONT: React.CSSProperties = { fontFamily: "'Tajawal', 'Cairo', sans-serif" };

const toDate = (ts: Timestamp | null | undefined): Date | null => {
  if (!ts) return null;
  try {
    return ts.toDate();
  } catch {
    return null;
  }
};

/** WhatsApp-style time: clock today, "أمس", weekday this week, else the date. */
export function listTimeLabel(ts: Timestamp | null | undefined): string {
  const d = toDate(ts);
  if (!d) return '';
  const now = new Date();
  const startOfDay = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOfDay(now) - startOfDay(d)) / 86400000);
  if (days <= 0) return formatTimeArabic(d);
  if (days === 1) return 'أمس';
  if (days < 7) return d.toLocaleDateString('ar-SA', { weekday: 'long' });
  return d.toLocaleDateString('ar-SA-u-ca-gregory', { day: 'numeric', month: 'numeric' });
}

/** Preview of a message's content (group rows). */
export function messagePreview(m: Pick<ChatMessage, 'type' | 'text' | 'fileName' | 'deleted'>): string {
  if (m.deleted) return 'انحذفت هالرسالة';
  switch (m.type) {
    case 'voice':
      return '🎤 صوتية';
    case 'image':
      return '📷 صورة';
    case 'video':
      return '🎬 مقطع';
    case 'sticker':
      return '🎨 ملصق';
    case 'file':
      return `📎 ${m.fileName || 'ملف'}`;
    case 'location':
      return '📍 موقع';
    default:
      return m.text;
  }
}

/** Private threads only keep a short label ("صورة", "فويس"…) as their last message. */
const threadPreview = (text: string): string => {
  switch (text) {
    case 'فويس':
      return '🎤 صوتية';
    case 'صورة':
      return '📷 صورة';
    case 'مقطع':
      return '🎬 مقطع';
    case 'موقع':
      return '📍 موقع';
    default:
      return text;
  }
};

const UnreadBadge: React.FC<{ n: number }> = ({ n }) =>
  n > 0 ? (
    <span className="flex h-[22px] min-w-[22px] items-center justify-center rounded-full bg-[#D4AF37] px-1.5 text-[12px] font-extrabold leading-none text-[#1A110B]">
      {unreadLabel(n)}
    </span>
  ) : null;

const Row: React.FC<{
  avatar: React.ReactNode;
  title: React.ReactNode;
  preview: React.ReactNode;
  time: string;
  unread: number;
  pinned?: boolean;
  onClick: () => void;
}> = ({ avatar, title, preview, time, unread, pinned, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className="flex w-full items-center gap-3 px-3.5 py-2.5 text-right transition-colors active:bg-white/[0.05]"
  >
    <div className="relative shrink-0">{avatar}</div>
    <div className="min-w-0 flex-1 border-b border-white/[0.06] pb-2.5 pt-1">
      <div className="flex items-center justify-between gap-2">
        <p className="truncate text-[16px] font-extrabold text-[#F1E6D4]">{title}</p>
        <span
          className={`shrink-0 text-[11.5px] ${unread > 0 ? 'font-extrabold text-[#D4AF37]' : 'text-[#8E7963]'}`}
        >
          {time}
        </span>
      </div>
      <div className="mt-0.5 flex items-center justify-between gap-2">
        <p
          className={`min-w-0 flex-1 truncate text-[13.5px] ${
            unread > 0 ? 'font-bold text-[#E9DCC6]' : 'text-[#B9A68A]'
          }`}
        >
          {preview}
        </p>
        <span className="flex shrink-0 items-center gap-1.5">
          {pinned && <PushPin weight="fill" color="#8E7963" className="h-3.5 w-3.5" />}
          <UnreadBadge n={unread} />
        </span>
      </div>
    </div>
  </button>
);

export const ChatList: React.FC<{
  currentUid: string;
  members: Member[];
  /** Oldest first (as ChatView keeps them). */
  groupMessages: ChatMessage[];
  privateThreads: PrivateThread[];
  unreadGroup: number;
  unreadByThread: Record<string, number>;
  onOpenGroup: () => void;
  onOpenPeer: (peer: Member) => void;
  /** Stories row shown at the top of the list. */
  storiesSlot?: React.ReactNode;
}> = ({
  currentUid,
  members,
  groupMessages,
  privateThreads,
  unreadGroup,
  unreadByThread,
  onOpenGroup,
  onOpenPeer,
  storiesSlot,
}) => {
  const [showNew, setShowNew] = useState(false);

  const memberByUid = useMemo(() => new Map(members.map((m) => [m.uid, m])), [members]);
  const names = useMemberNames();
  const approvedPeers = useMemo(
    () =>
      members
        .filter((m) => m.approvalStatus === 'approved' && m.uid !== currentUid)
        .sort((a, b) => {
          const on = (m: Member) => (m.presence === 'online' ? 0 : 1);
          return on(a) - on(b) || a.seatOrder - b.seatOrder;
        }),
    [members, currentUid]
  );

  // Oldest first here; a system line (the adhan) gives way to a real message of the same day.
  const lastGroup = useMemo(() => lastListMessage([...groupMessages].reverse()), [groupMessages]);
  const groupPreview = lastGroup && isSystemMessage(lastGroup)
    ? lastGroup.text
    : lastGroup
    ? `${lastGroup.senderUid === currentUid ? 'أنت' : names.getFirstName(lastGroup.senderUid, lastGroup.senderName)}: ${names.liveMentions(messagePreview(lastGroup), lastGroup.mentions)}`
    : 'سلّم على الربع وافتح السالفة';

  const rows = useMemo(
    () =>
      privateThreads
        .map((t) => {
          const peerUid = t.participants.find((u) => u !== currentUid);
          const peer = peerUid ? memberByUid.get(peerUid) : undefined;
          return peer && t.lastMessageAt ? { t, peer } : null;
        })
        .filter((r): r is { t: PrivateThread; peer: Member } => !!r)
        .sort((a, b) => (b.t.lastMessageAt?.toMillis() ?? 0) - (a.t.lastMessageAt?.toMillis() ?? 0)),
    [privateThreads, memberByUid, currentUid]
  );

  return (
    <div
      dir="rtl"
      style={FONT}
      className="chat-shell-h relative flex flex-col overflow-hidden rounded-3xl border border-[#D4AF37]/20 bg-[#140C07] shadow-2xl"
    >
      <header className="flex items-center gap-2.5 border-b border-[#D4AF37]/20 bg-[#160D07]/95 px-4 py-3">
        <ChatsCircle weight="duotone" color={GOLD} className="h-7 w-7 shrink-0" />
        <div className="min-w-0">
          <h2 className="text-[19px] font-extrabold leading-tight text-[#D4AF37]">السوالف</h2>
          <p className="text-[12px] text-[#B9A68A]">الديوانية وسوالفك الخاصة</p>
        </div>
      </header>
      {storiesSlot && <div className="border-b border-[#D4AF37]/15 bg-[#160D07]/80 pt-2">{storiesSlot}</div>}

      <div className="flex-1 overflow-y-auto overscroll-contain pb-24">
        <Row
          avatar={
            <span
              className="flex h-[50px] w-[50px] items-center justify-center rounded-full shadow-[0_4px_12px_rgba(0,0,0,0.5)]"
              style={{ background: 'linear-gradient(145deg, #F0CF7C 0%, #C99A3A 100%)' }}
            >
              <Crown weight="duotone" color="#1A110B" className="h-7 w-7" />
            </span>
          }
          title="الديوانية"
          preview={groupPreview}
          time={listTimeLabel(lastGroup?.createdAt)}
          unread={unreadGroup}
          pinned
          onClick={onOpenGroup}
        />

        <p className="px-4 pb-1 pt-3 text-[12px] font-extrabold text-[#8E7963]">الخاص</p>

        {rows.map(({ t, peer }) => {
          const online = peer.presence === 'online';
          const preview = `${t.lastSenderUid === currentUid ? 'أنت: ' : ''}${names.liveMentions(threadPreview(t.lastMessageText))}`;
          return (
            <Row
              key={t.id}
              avatar={
                <>
                  <FaceCircle
                    uid={peer.uid}
                    avatarKey={peer.avatarKey}
                    name={peer.displayName}
                    size={50}
                    offline={!online}
                  />
                  {online && (
                    <span className="absolute bottom-0 left-0 h-3.5 w-3.5 rounded-full border-2 border-[#140C07] bg-[#3DDC84]" />
                  )}
                </>
              }
              title={peer.displayName}
              preview={preview}
              time={listTimeLabel(t.lastMessageAt)}
              unread={unreadByThread[t.id] || 0}
              onClick={() => onOpenPeer(peer)}
            />
          );
        })}

        {rows.length === 0 && (
          <div className="flex flex-col items-center gap-2 px-8 py-10 text-center">
            <ChatsCircle weight="duotone" color={GOLD} className="h-10 w-10 opacity-70" />
            <p className="text-[15px] font-extrabold text-[#E9DCC6]">ما عندك سوالف خاصة للحين</p>
            <p className="text-[12.5px] leading-relaxed text-[#8E7963]">
              اضغط القلم تحت وسولف واحد من الربع على جنب.
            </p>
          </div>
        )}
      </div>

      {/* New private chat */}
      <button
        type="button"
        onClick={() => setShowNew(true)}
        aria-label="سالف واحد من الربع"
        className="absolute bottom-4 left-4 z-10 flex h-14 w-14 items-center justify-center rounded-2xl shadow-[0_8px_22px_rgba(0,0,0,0.6)] active:scale-95"
        style={{ background: 'linear-gradient(145deg, #F0CF7C 0%, #C99A3A 100%)' }}
      >
        <PencilSimple weight="duotone" color="#1A110B" className="h-7 w-7" />
      </button>

      {showNew && (
        <SheetPortal>
          <div
            dir="rtl"
            style={FONT}
            className="chat-fade-in fixed inset-0 z-[60] flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center sm:p-4"
            onClick={() => setShowNew(false)}
          >
            <div
              className={`chat-pop-in w-full space-y-3 rounded-t-3xl border border-[#D4AF37]/35 bg-[#1E130C] p-4 shadow-2xl sm:max-w-md sm:rounded-3xl ${SHEET_PANEL}`}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mx-auto h-1.5 w-10 rounded-full bg-[#D4AF37]/30 sm:hidden" />
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-[18px] font-extrabold text-[#F3D98B]">سالف واحد من الربع</h3>
                  <p className="text-[12px] text-[#B9A68A]">اختر مين تبي تسولف معه على جنب</p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowNew(false)}
                  aria-label="سكّر"
                  className="flex h-11 w-11 items-center justify-center rounded-xl active:bg-white/5"
                >
                  <X weight="duotone" color={GOLD} className="h-5 w-5" />
                </button>
              </div>
              <div className="space-y-1">
                {approvedPeers.map((peer) => {
                  const online = peer.presence === 'online';
                  const st = getStatusMeta(peer.statusLocation);
                  return (
                    <button
                      key={peer.uid}
                      type="button"
                      onClick={() => {
                        setShowNew(false);
                        onOpenPeer(peer);
                      }}
                      className="flex w-full items-center gap-3 rounded-2xl px-2 py-2 text-right active:bg-white/[0.05]"
                    >
                      <div className="relative shrink-0">
                        <FaceCircle
                          uid={peer.uid}
                          avatarKey={peer.avatarKey}
                          name={peer.displayName}
                          size={46}
                          offline={!online}
                        />
                        {online && (
                          <span className="absolute bottom-0 left-0 h-3 w-3 rounded-full border-2 border-[#1E130C] bg-[#3DDC84]" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[15px] font-extrabold text-[#F1E6D4]">{peer.displayName}</p>
                        <p className="flex items-center gap-1 text-[12.5px] text-[#B9A68A]">
                          <StatusPhosphorIcon iconKey={st.iconKey} className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">{online ? 'موجود الحين' : st.label}</span>
                        </p>
                      </div>
                    </button>
                  );
                })}
                {approvedPeers.length === 0 && (
                  <p className="py-8 text-center text-[13px] text-[#8E7963]">
                    ما فيه أحد من الربع بالديوانية للحين.
                  </p>
                )}
              </div>
            </div>
          </div>
        </SheetPortal>
      )}
    </div>
  );
};

export { GROUP_THREAD_ID };
