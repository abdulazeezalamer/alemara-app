/**
 * Split out of DiwaniyaRoom.tsx (14 Dec 2026) to keep that file manageable. Behaviour unchanged:
 * the room passes its state in as props.
 */
import React from 'react';
import { Bell, CalendarHeart, ChatsCircle, MapPin, Phone, UserPlus, X } from '@phosphor-icons/react';
import { CanonicalStatusLocation, ChatMessage, FamilyEvent, Member, STATUS_OPTIONS, getStatusMeta } from '../types/diwaniya';
import { formatRelativeArabic } from '../utils/arabicTime';
import { markManualStatus } from '../utils/LocationSharing';
import { CharacterAvatar } from './CharacterAvatar';
import { StatusPhosphorIcon } from './DiwaniyaIcons';
import { SHEET_PANEL, SheetPortal } from './SheetPortal';
import { GatheringFeedCard } from './diwaniyaRoomShared';

export interface StatusPickerSheetProps {
  currentMember: Member | null;
  currentUid: string;
  handleManualStatus: (status: CanonicalStatusLocation) => Promise<void>;
  isGuest: boolean;
  setShowStatusPicker: React.Dispatch<React.SetStateAction<boolean>>;
  showStatusPicker: boolean;
}

export const StatusPickerSheet: React.FC<StatusPickerSheetProps> = ({ currentMember, currentUid, handleManualStatus, isGuest, setShowStatusPicker, showStatusPicker }) => (
    <>
      {/* STATUS PICKER BOTTOM SHEET */}
      {showStatusPicker && !isGuest && currentMember && (
        <SheetPortal>
        <div
          dir="rtl"
          className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setShowStatusPicker(false)}
        >
          <div
            className={`w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl border border-[#D4AF37]/35 bg-[#1E130C] p-5 shadow-2xl space-y-4 ${SHEET_PANEL}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto h-1.5 w-10 rounded-full bg-[#D4AF37]/30 sm:hidden" />

            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display text-lg font-extrabold text-[#F3D98B]">
                  وش علومك الحين؟
                </h3>
                <p className="text-xs text-[#B9A590]">
                  اختر وضعك الحين أو خلّه يتحدث لحاله من موقعك
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowStatusPicker(false)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#B9A590] hover:text-white"
                aria-label="إغلاق"
              >
                <X weight="duotone" className="h-5 w-5 text-[#D4AF37]" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {STATUS_OPTIONS.map((opt) => {
                const currentMeta = getStatusMeta(currentMember.statusLocation);
                const active = currentMeta.value === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={async () => {
                      markManualStatus(currentUid);
                      await handleManualStatus(opt.value);
                      setShowStatusPicker(false);
                    }}
                    className={`min-h-[48px] flex items-center justify-start gap-2.5 rounded-2xl border px-3.5 text-sm font-bold transition-colors ${
                      active
                        ? 'border-[#D4AF37] bg-[#8B1E1E] text-[#FFF8EB] shadow-md'
                        : 'border-[#D4AF37]/20 bg-[#140C07] text-[#F7EFE4] hover:border-[#D4AF37]/50'
                    }`}
                  >
                    <StatusPhosphorIcon
                      iconKey={opt.iconKey}
                      color={active ? '#F3D98B' : '#D4AF37'}
                      className="h-5 w-5 shrink-0"
                    />
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>

            <p className="flex items-start gap-1.5 rounded-2xl border border-[#D4AF37]/20 bg-[#140C07]/80 p-3 text-[11.5px] leading-relaxed text-[#B9A590]">
              <MapPin weight="duotone" className="mt-0.5 h-4 w-4 shrink-0 text-[#D4AF37]" />
              <span>
                حالتك تتغير لحالها لما تكون بالبيت أو بالدوام أو بالطريق. اللي تختاره بيدك نتركه ساعة.
                احفظ بيتك ودوامك من «حسابي» ← مشاركة الموقع.
              </span>
            </p>
          </div>
        </div>
        </SheetPortal>
      )}
    </>
);

export interface QuickContactsSheetProps {
  approvedMembers: Member[];
  currentUid: string;
  handleCreateGuestInvite: () => Promise<void>;
  isAdmin: boolean;
  isGuest: boolean;
  onStartPrivateChat: (targetMember: Member) => void;
  setShowContactsSheet: React.Dispatch<React.SetStateAction<boolean>>;
  showContactsSheet: boolean;
}

export const QuickContactsSheet: React.FC<QuickContactsSheetProps> = ({ approvedMembers, currentUid, handleCreateGuestInvite, isAdmin, isGuest, onStartPrivateChat, setShowContactsSheet, showContactsSheet }) => (
    <>
      {/* QUICK CONTACTS SHEET (Phone Button) */}
      {showContactsSheet && (
        <SheetPortal>
        <div
          dir="rtl"
          className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setShowContactsSheet(false)}
        >
          <div
            className={`w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl border border-[#D4AF37]/35 bg-[#1E130C] p-5 shadow-2xl space-y-4 ${SHEET_PANEL}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto h-1.5 w-10 rounded-full bg-[#D4AF37]/30 sm:hidden" />
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Phone weight="duotone" className="h-5 w-5 text-[#D4AF37]" />
                <h3 className="font-display text-lg font-extrabold text-[#F3D98B]">
                  الربع في الديوانية
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowContactsSheet(false)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#B9A590]"
                aria-label="إغلاق"
              >
                <X weight="duotone" className="h-5 w-5 text-[#D4AF37]" />
              </button>
            </div>

            {isAdmin && (
              <button
                type="button"
                onClick={() => {
                  setShowContactsSheet(false);
                  handleCreateGuestInvite();
                }}
                className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-2xl border border-[#D4AF37]/40 bg-[#140C07] text-xs font-bold text-[#F3D98B]"
              >
                <UserPlus weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
                <span>اعزم ضيف للمقعد الأمامي</span>
              </button>
            )}

            <div className="space-y-2">
              {approvedMembers
                .filter((m) => m.uid !== currentUid)
                .map((m) => {
                  const meta = getStatusMeta(m.statusLocation);
                  return (
                    <button
                      key={m.uid}
                      type="button"
                      disabled={isGuest}
                      onClick={() => {
                        setShowContactsSheet(false);
                        onStartPrivateChat(m);
                      }}
                      className="w-full min-h-[56px] flex items-center justify-between gap-3 rounded-2xl border border-[#D4AF37]/20 bg-[#140C07] px-3.5 py-2.5 text-right hover:border-[#D4AF37]/50 disabled:opacity-60"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <CharacterAvatar
                          uid={m.uid}
                          avatarKey={m.avatarKey}
                          name={m.displayName}
                          offline={m.presence !== 'online'}
                          sizeClass="h-11 w-11"
                        />
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-[#F7EFE4] truncate">
                            {m.displayName}
                          </p>
                          <p className="flex items-center gap-1 text-[11px] text-[#B9A590]">
                            <StatusPhosphorIcon iconKey={meta.iconKey} className="h-3.5 w-3.5" />
                            <span>{meta.label}</span>
                            <span>·</span>
                            <span>
                              {m.presence === 'online'
                                ? 'متواجد الحين'
                                : formatRelativeArabic(m.lastSeen)}
                            </span>
                          </p>
                        </div>
                      </div>
                      {!isGuest && (
                        <ChatsCircle weight="duotone" className="h-5 w-5 text-[#D4AF37] shrink-0" />
                      )}
                    </button>
                  );
                })}
            </div>
          </div>
        </div>
        </SheetPortal>
      )}
    </>
);

export interface AlertsSheetProps {
  gatherings: import("../utils/LocationSharing").Gathering[];
  groupMessages: ChatMessage[];
  isGuest: boolean;
  nameOf: (uid: string, stored: string) => string;
  onNavigateEvents: () => void;
  onOpenGroupChat: () => void;
  onOpenMap: (() => void) | undefined;
  renderFloorFeedPreview: (msg: ChatMessage) => React.JSX.Element;
  setShowAlertsSheet: React.Dispatch<React.SetStateAction<boolean>>;
  showAlertsSheet: boolean;
  todayEvents: FamilyEvent[];
}

export const AlertsSheet: React.FC<AlertsSheetProps> = ({ gatherings, groupMessages, isGuest, nameOf, onNavigateEvents, onOpenGroupChat, onOpenMap, renderFloorFeedPreview, setShowAlertsSheet, showAlertsSheet, todayEvents }) => (
    <>
      {/* ALERTS & ACTIVITY SHEET (Bell Button) */}
      {showAlertsSheet && (
        <SheetPortal>
        <div
          dir="rtl"
          className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setShowAlertsSheet(false)}
        >
          <div
            className={`w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl border border-[#D4AF37]/35 bg-[#1E130C] p-5 shadow-2xl space-y-4 ${SHEET_PANEL}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto h-1.5 w-10 rounded-full bg-[#D4AF37]/30 sm:hidden" />
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Bell weight="duotone" className="h-5 w-5 text-[#D4AF37]" />
                <h3 className="font-display text-lg font-extrabold text-[#F3D98B]">
                  أخبار الديوانية والتنبيهات
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowAlertsSheet(false)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#B9A590]"
                aria-label="إغلاق"
              >
                <X weight="duotone" className="h-5 w-5 text-[#D4AF37]" />
              </button>
            </div>

            {!isGuest && gatherings.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-bold text-[#F3D98B]">تجمعات الربع</p>
                {gatherings.map((g) => (
                  <GatheringFeedCard
                    key={g.key}
                    count={g.uids.length}
                    center={g.center}
                    onOpen={() => {
                      setShowAlertsSheet(false);
                      onOpenMap?.();
                    }}
                  />
                ))}
              </div>
            )}

            {todayEvents.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-bold text-[#F3D98B]">مناسبات اليوم</p>
                {todayEvents.map((ev) => (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => {
                      setShowAlertsSheet(false);
                      onNavigateEvents();
                    }}
                    className="w-full flex items-center justify-between gap-2 rounded-2xl border border-[#D4AF37]/40 bg-[#8B1E1E]/35 px-3.5 py-3 text-right"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-[#F7EFE4] truncate">{ev.title}</p>
                      <p className="text-xs text-[#B9A590] truncate">{ev.place}</p>
                    </div>
                    <CalendarHeart weight="duotone" className="h-5 w-5 text-[#D4AF37] shrink-0" />
                  </button>
                ))}
              </div>
            )}

            <div className="space-y-2">
              <p className="text-xs font-bold text-[#F3D98B]">آخر السوالف</p>
              {groupMessages.filter((m) => m.type !== 'system').slice(0, 5).map((msg) => (
                <button
                  key={msg.id}
                  type="button"
                  onClick={() => {
                    setShowAlertsSheet(false);
                    onOpenGroupChat();
                  }}
                  className="w-full flex items-center justify-between gap-2 rounded-2xl border border-[#D4AF37]/15 bg-[#140C07] px-3.5 py-2.5 text-right"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-[#F3D98B]">
                      {nameOf(msg.senderUid, msg.senderName)} ·{' '}
                      <span className="font-normal text-[#B9A590]">
                        {formatRelativeArabic(msg.createdAt)}
                      </span>
                    </p>
                    <div className="mt-0.5 text-xs truncate">
                      {renderFloorFeedPreview(msg)}
                    </div>
                  </div>
                  <ChatsCircle weight="duotone" className="h-4 w-4 text-[#D4AF37] shrink-0" />
                </button>
              ))}
              {groupMessages.length === 0 && todayEvents.length === 0 && gatherings.length === 0 && (
                <p className="py-6 text-center text-xs text-[#B9A590]">
                  ما فيه تنبيهات جديدة الحين.
                </p>
              )}
            </div>
          </div>
        </div>
        </SheetPortal>
      )}
    </>
);
