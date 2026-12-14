/**
 * Split out of DiwaniyaRoom.tsx (14 Dec 2026) to keep that file manageable. Behaviour unchanged:
 * the room passes its state in as props.
 */
import React from 'react';
import type { CallContextValue } from '../calls/CallProvider';
import { ChatCircleDots, GearSix, ChatsCircle, Check, Copy, Link as LinkIcon, Phone, UserCircle, VideoCamera, X } from '@phosphor-icons/react';
import { CharacterId, DiwaniyaCharacterSlot, FamilyEvent, GuestSession, Member, getStatusMeta } from '../types/diwaniya';
import { formatRelativeArabic, formatTimeArabic } from '../utils/arabicTime';
import { CharacterAvatar } from './CharacterAvatar';
import { StatusPhosphorIcon } from './DiwaniyaIcons';
import { SHEET_PANEL, SheetPortal } from './SheetPortal';
import { SelectedSeatInfo } from './diwaniyaRoomShared';

export interface CharacterDetailSheetProps {
  approvedMembers: Member[];
  calls: CallContextValue;
  currentUid: string;
  handleAdminLinkCharacter: (charId: CharacterId, targetUid: string) => Promise<void>;
  isAdmin: boolean;
  isGuest: boolean;
  linkingBusy: boolean;
  onStartPrivateChat: (targetMember: Member) => void;
  selectedSeat: SelectedSeatInfo | null;
  setSelectedSeat: React.Dispatch<React.SetStateAction<SelectedSeatInfo | null>>;
}

export const CharacterDetailSheet: React.FC<CharacterDetailSheetProps> = ({ approvedMembers, calls, currentUid, handleAdminLinkCharacter, isAdmin, isGuest, linkingBusy, onStartPrivateChat, selectedSeat, setSelectedSeat }) => (
    <>
      {/* OTHER CHARACTER DETAIL BOTTOM SHEET */}
      {selectedSeat && (
        <SheetPortal>
        <div
          dir="rtl"
          className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setSelectedSeat(null)}
        >
          <div
            className={`w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl border border-[#D4AF37]/35 bg-[#1E130C] p-6 shadow-2xl ${SHEET_PANEL}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-4 h-1.5 w-10 rounded-full bg-[#D4AF37]/30 sm:hidden" />

            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-4">
                <CharacterAvatar
                  avatarKey={`char:${selectedSeat.slot.id}`}
                  name={selectedSeat.member?.displayName || selectedSeat.slot.name}
                  offline={!selectedSeat.member || selectedSeat.member.presence !== 'online'}
                  sizeClass="h-20 w-20"
                />
                <div>
                  <h3 className="font-display text-xl font-extrabold text-[#F7EFE4]">
                    {selectedSeat.member?.displayName || selectedSeat.slot.name}
                  </h3>
                  {selectedSeat.slot.isSadr && (
                    <p className="mt-0.5 text-xs font-semibold text-[#D4AF37]">
                      مقعد الصدر
                    </p>
                  )}

                  {selectedSeat.member ? (
                    <>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-[#F3D98B]">
                        <StatusPhosphorIcon
                          status={selectedSeat.member.statusLocation}
                          className="h-4 w-4"
                        />
                        <span>{getStatusMeta(selectedSeat.member.statusLocation).label}</span>
                      </div>
                      <p className="mt-1 text-xs text-[#B9A590]">
                        {selectedSeat.member.presence === 'online'
                          ? 'متواجد الحين'
                          : `آخر ظهور ${formatRelativeArabic(selectedSeat.member.lastSeen)}`}
                      </p>
                      {selectedSeat.member.presence !== 'online' &&
                        selectedSeat.member.lastSeen && (
                          <p className="mt-0.5 text-[11px] text-[#8E7963]">
                            الساعة {formatTimeArabic(selectedSeat.member.lastSeen)}
                          </p>
                        )}
                    </>
                  ) : (
                    <p className="mt-2 text-xs text-[#B9A590]">
                      ما ارتبط بحساب عضو للحين — يطلع غير متواجد
                    </p>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSelectedSeat(null)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#B9A590] hover:text-white"
                aria-label="إغلاق"
              >
                <X weight="duotone" className="h-5 w-5 text-[#D4AF37]" />
              </button>
            </div>

            <div className="mt-5 space-y-3">
              {!isGuest &&
                selectedSeat.member &&
                selectedSeat.member.uid !== currentUid && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = selectedSeat.member!;
                      setSelectedSeat(null);
                      onStartPrivateChat(target);
                    }}
                    className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#D4AF37] text-sm font-extrabold text-[#1A110B] transition-transform active:scale-[0.98]"
                  >
                    <ChatsCircle weight="duotone" className="h-5 w-5 text-[#1A110B]" />
                    <span>رسالة خاصة</span>
                  </button>
                )}
              {!isGuest &&
                calls.enabled &&
                selectedSeat.member &&
                selectedSeat.member.uid !== currentUid && (
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const target = selectedSeat.member!;
                        setSelectedSeat(null);
                        calls.startCall(target, 'voice');
                      }}
                      className="min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl border border-[#D4AF37]/40 bg-[#140C07] text-sm font-extrabold text-[#F3D98B]"
                    >
                      <Phone weight="duotone" className="h-5 w-5 text-[#D4AF37]" />
                      <span>اتصال صوتي</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const target = selectedSeat.member!;
                        setSelectedSeat(null);
                        calls.startCall(target, 'video');
                      }}
                      className="min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl border border-[#D4AF37]/40 bg-[#140C07] text-sm font-extrabold text-[#F3D98B]"
                    >
                      <VideoCamera weight="duotone" className="h-5 w-5 text-[#D4AF37]" />
                      <span>اتصال فيديو</span>
                    </button>
                  </div>
                )}

              {isAdmin && (
                <div className="rounded-2xl border border-[#D4AF37]/25 bg-[#140C07] p-3 space-y-2">
                  <label className="block text-xs font-bold text-[#F3D98B]">
                    اربط شخصية «{selectedSeat.slot.name}» بحساب عضو:
                  </label>
                  <select
                    disabled={linkingBusy}
                    value={selectedSeat.member?.uid || ''}
                    onChange={(e) =>
                      handleAdminLinkCharacter(selectedSeat.slot.id, e.target.value)
                    }
                    className="w-full min-h-[42px] rounded-xl border border-[#D4AF37]/30 bg-[#1E130C] px-3 text-xs text-[#F7EFE4] focus:border-[#D4AF37] focus:outline-none"
                  >
                    <option value="">غير مربوط (يطلع غير متواجد)</option>
                    {approvedMembers.map((m) => (
                      <option key={m.uid} value={m.uid}>
                        {m.displayName}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          </div>
        </div>
        </SheetPortal>
      )}
    </>
);

export interface GuestDetailSheetProps {
  selectedGuest: GuestSession | null;
  setSelectedGuest: React.Dispatch<React.SetStateAction<GuestSession | null>>;
}

export const GuestDetailSheet: React.FC<GuestDetailSheetProps> = ({ selectedGuest, setSelectedGuest }) => (
    <>
      {/* GUEST DETAIL SHEET */}
      {selectedGuest && (
        <SheetPortal>
        <div
          dir="rtl"
          className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          onClick={() => setSelectedGuest(null)}
        >
          <div
            className={`w-full max-w-sm rounded-3xl border border-[#D4AF37]/30 bg-[#1E130C] p-6 text-center ${SHEET_PANEL}`}
            onClick={(e) => e.stopPropagation()}
          >
            <CharacterAvatar
              avatarKey="svg:5"
              name={selectedGuest.guestName}
              offline={selectedGuest.presence !== 'online'}
              sizeClass="mx-auto h-20 w-20"
            />
            <h3 className="mt-3 font-display text-lg font-bold text-[#F7EFE4]">
              {selectedGuest.guestName}
            </h3>
            <p className="mt-1 text-xs text-[#D4AF37]">
              ضيف في المجلس · يدخل الديوانية والسوالف بس
            </p>
            <p className="mt-2 text-xs text-[#B9A590]">
              {selectedGuest.presence === 'online'
                ? 'متواجد الحين بالمجلس'
                : `آخر ظهور ${formatRelativeArabic(selectedGuest.lastSeen)}`}
            </p>
            <button
              type="button"
              onClick={() => setSelectedGuest(null)}
              className="mt-5 w-full min-h-[44px] rounded-xl bg-[#2A1B12] text-xs font-bold text-[#F7EFE4]"
            >
              سكّر
            </button>
          </div>
        </div>
        </SheetPortal>
      )}
    </>
);

export interface GuestInviteSheetProps {
  copiedLink: boolean;
  generatedLink: string;
  handleCopyInvite: () => Promise<void>;
  inviteBusy: boolean;
  setShowInviteModal: React.Dispatch<React.SetStateAction<boolean>>;
  showInviteModal: boolean;
}

export const GuestInviteSheet: React.FC<GuestInviteSheetProps> = ({ copiedLink, generatedLink, handleCopyInvite, inviteBusy, setShowInviteModal, showInviteModal }) => (
    <>
      {/* GUEST INVITE LINK GENERATOR SHEET */}
      {showInviteModal && (
        <SheetPortal>
        <div
          dir="rtl"
          className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          onClick={() => setShowInviteModal(false)}
        >
          <div
            className={`w-full max-w-md rounded-3xl border border-[#D4AF37]/35 bg-[#1E130C] p-6 ${SHEET_PANEL}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold text-[#F3D98B]">
                عزيمة ضيف للمجلس
              </h3>
              <button
                type="button"
                onClick={() => setShowInviteModal(false)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#B9A590]"
              >
                <X weight="duotone" className="h-5 w-5 text-[#D4AF37]" />
              </button>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-[#B9A590]">
              ارسل هالرابط المؤقت للضيف. يجلس بالمقعد الأمامي ٦ ساعات ويدخل الديوانية والسوالف بس (بدون الجمعية والمناسبات الخاصة).
            </p>

            {inviteBusy ? (
              <p className="mt-5 text-center text-sm text-[#D4AF37]">
                قاعدين نجهز رابط الضيافة...
              </p>
            ) : (
              <div className="mt-4 space-y-3">
                <div className="flex items-center gap-2 rounded-xl border border-[#D4AF37]/25 bg-[#140C07] p-3">
                  <LinkIcon weight="duotone" className="h-4 w-4 text-[#D4AF37] shrink-0" />
                  <input
                    type="text"
                    readOnly
                    dir="ltr"
                    value={generatedLink}
                    className="w-full bg-transparent text-xs text-[#F7EFE4] focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleCopyInvite}
                  className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#D4AF37] text-sm font-extrabold text-[#1A110B]"
                >
                  {copiedLink ? (
                    <>
                      <Check weight="duotone" className="h-5 w-5 text-[#1A110B]" />
                      <span>تم نسخ الرابط</span>
                    </>
                  ) : (
                    <>
                      <Copy weight="duotone" className="h-5 w-5 text-[#1A110B]" />
                      <span>انسخ رابط العزيمة</span>
                    </>
                  )}
                </button>
              </div>
            )}
          </div>
        </div>
        </SheetPortal>
      )}
    </>
);

export interface CharacterLongPressMenuProps {
  charMenu: { slot: DiwaniyaCharacterSlot; member: Member | null; rect: DOMRect; } | null;
  currentUid: string;
  events: FamilyEvent[];
  handleCallMember: (member: Member) => Promise<void>;
  isAdmin: boolean;
  isGuest: boolean;
  onOpenAdminPanel: () => void;
  onStartPrivateChat: (targetMember: Member) => void;
  roomToast: string | null;
  setCharMenu: React.Dispatch<React.SetStateAction<{ slot: DiwaniyaCharacterSlot; member: Member | null; rect: DOMRect; } | null>>;
  setSelectedSeat: React.Dispatch<React.SetStateAction<SelectedSeatInfo | null>>;
  setShowProfileSheet: React.Dispatch<React.SetStateAction<boolean>>;
}

export const CharacterLongPressMenu: React.FC<CharacterLongPressMenuProps> = ({ charMenu, currentUid, events, handleCallMember, isAdmin, isGuest, onOpenAdminPanel, onStartPrivateChat, roomToast, setCharMenu, setSelectedSeat, setShowProfileSheet }) => (
    <>
      {/* LONG-PRESS CHARACTER MENU (the app's own, never the browser's) */}
      {charMenu && (() => {
        const { slot, member, rect } = charMenu;
        const isSelfSeat = !!member && member.uid === currentUid;
        const close = () => setCharMenu(null);
        const items: { key: string; label: string; icon: React.ReactNode; onSelect: () => void }[] = [];
        const ic = (I: React.ElementType) => (
          <I weight="duotone" color="#D4AF37" className="h-[22px] w-[22px]" />
        );
        items.push({
          key: 'profile',
          label: 'الملف',
          icon: ic(UserCircle),
          onSelect: () => {
            close();
            if (isSelfSeat) setShowProfileSheet(true);
            else setSelectedSeat({ slot, member });
          },
        });
        if (member && !isSelfSeat && !isGuest) {
          items.push({
            key: 'dm',
            label: 'رسالة خاصة',
            icon: ic(ChatCircleDots),
            onSelect: () => {
              close();
              onStartPrivateChat(member);
            },
          });
          items.push({
            key: 'call',
            label: 'اتصال',
            icon: ic(Phone),
            onSelect: () => {
              close();
              handleCallMember(member);
            },
          });
        }
        if (isAdmin) {
          items.push({
            key: 'manage',
            label: 'إدارة العضو',
            icon: ic(GearSix),
            onSelect: () => {
              close();
              if (member) onOpenAdminPanel();
              else setSelectedSeat({ slot, member: null });
            },
          });
        }
        const vh = window.visualViewport?.height ?? window.innerHeight;
        const vw = window.visualViewport?.width ?? window.innerWidth;
        const cardW = 240;
        const cardH = 76 + items.length * 48;
        const top = Math.min(Math.max(rect.top + rect.height * 0.3, 16), vh - cardH - 24);
        const left = Math.min(Math.max(rect.left + rect.width / 2 - cardW / 2, 12), vw - cardW - 12);
        return (
          <SheetPortal>
            <div
              dir="rtl"
              className="fixed inset-0 z-[70]"
              onClick={close}
              onContextMenu={(e) => e.preventDefault()}
            >
              <div className="chat-fade-in absolute inset-0 bg-black/55 backdrop-blur-[3px]" />
              <div
                onClick={(e) => e.stopPropagation()}
                style={{ top, left, width: cardW }}
                className="chat-pop-in absolute overflow-hidden rounded-[22px] border border-[#D4AF37]/30 bg-[#2B1D13]/[0.97] shadow-[0_14px_40px_rgba(0,0,0,0.6)] backdrop-blur-md"
              >
                <div className="flex items-center gap-2.5 border-b border-white/[0.06] px-3.5 py-3">
                  <CharacterAvatar
                    uid={member?.uid}
                    avatarKey={member ? member.avatarKey : `char:${slot.id}`}
                    name={member?.displayName || slot.name}
                    offline={!member || member.presence !== 'online'}
                    sizeClass="h-11 w-11 rounded-full"
                  />
                  <div className="min-w-0">
                    <p className="truncate text-[15px] font-extrabold text-[#F3D98B]">
                      {member?.displayName || slot.name}
                    </p>
                    <p className="truncate text-[12px] text-[#B9A590]">
                      {member
                        ? member.presence === 'online'
                          ? 'موجود الحين'
                          : getStatusMeta(member.statusLocation).label
                        : 'المقعد فاضي'}
                    </p>
                  </div>
                </div>
                {items.map((it, i) => (
                  <button
                    key={it.key}
                    type="button"
                    onClick={it.onSelect}
                    className={`flex h-12 w-full items-center justify-between gap-3 px-4 text-[15px] font-bold text-[#F7EFE4] active:bg-white/5 ${
                      i > 0 ? 'border-t border-white/[0.06]' : ''
                    }`}
                  >
                    <span>{it.label}</span>
                    {it.icon}
                  </button>
                ))}
              </div>
            </div>
          </SheetPortal>
        );
      })()}

      {roomToast && (
        <SheetPortal>
          <div
            className="pointer-events-none fixed inset-x-0 z-[90] flex justify-center"
            style={{ bottom: 'calc(env(safe-area-inset-bottom) + 96px)' }}
          >
            <span className="chat-pop-in rounded-full border border-[#D4AF37]/30 bg-[#2B1D13]/95 px-4 py-2 text-[14px] font-bold text-[#F7EFE4] shadow-[0_8px_24px_rgba(0,0,0,0.5)]">
              {roomToast}
            </span>
          </div>
        </SheetPortal>
      )}
    </>
);
