/**
 * Split out of DiwaniyaRoom.tsx (14 Dec 2026) to keep that file manageable. Behaviour unchanged:
 * the room passes its state in as props.
 */
import React from 'react';
import { Coffee, Crown, House, PencilSimple, ShieldCheck, SignOut, X } from '@phosphor-icons/react';
import { CanonicalStatusLocation, Member, getStatusMeta } from '../types/diwaniya';
import { LocationSettingsSection } from './LocationSettingsSection';
import { CharacterAvatar } from './CharacterAvatar';
import { StatusPhosphorIcon } from './DiwaniyaIcons';
import { PWAInstallButton } from './PWABanner';
import { SHEET_PANEL, SheetPortal } from './SheetPortal';
import { NotificationSettings } from './NotificationSettings';
import { NameEditSheet, SavedToast } from './NameEditSheet';
import { FamilyTreeViewLazy as FamilyTreeView } from '../lazyParts';
import { ChunkBoundary } from '../utils/lazyChunk';

export interface MyAccountSheetProps {
  approvedMembers: Member[];
  currentMember: Member | null;
  currentUid: string;
  handleManualStatus: (status: CanonicalStatusLocation) => Promise<void>;
  isAdmin: boolean;
  isGuest: boolean;
  members: Member[];
  myDisplayName: string;
  nameToast: boolean;
  onOpenAdminPanel: () => void;
  onSignOut: () => void;
  onStartPrivateChat: (targetMember: Member) => void;
  setNameToast: React.Dispatch<React.SetStateAction<boolean>>;
  setShowFamily: React.Dispatch<React.SetStateAction<boolean>>;
  setShowNameEdit: React.Dispatch<React.SetStateAction<boolean>>;
  setShowProfileSheet: React.Dispatch<React.SetStateAction<boolean>>;
  setShowStatusPicker: React.Dispatch<React.SetStateAction<boolean>>;
  showFamily: boolean;
  showNameEdit: boolean;
  showProfileSheet: boolean;
}

export const MyAccountSheet: React.FC<MyAccountSheetProps> = ({ approvedMembers, currentMember, currentUid, handleManualStatus, isAdmin, isGuest, members, myDisplayName, nameToast, onOpenAdminPanel, onSignOut, onStartPrivateChat, setNameToast, setShowFamily, setShowNameEdit, setShowProfileSheet, setShowStatusPicker, showFamily, showNameEdit, showProfileSheet }) => (
    <>
      {/* MY ACCOUNT SHEET ("حسابي" — Status, Add to Home Screen, Admin Panel for Admin only, Logout) */}
      {showNameEdit && currentMember && (
        <NameEditSheet
          member={currentMember}
          self
          onClose={() => setShowNameEdit(false)}
          onSaved={() => setNameToast(true)}
        />
      )}
      {nameToast && <SavedToast text="انحفظ" />}

      <ChunkBoundary compact>
      <React.Suspense fallback={null}>
      {showFamily && (
        <FamilyTreeView
          currentUid={currentUid}
          isAdmin={isAdmin}
          members={approvedMembers}
          onClose={() => setShowFamily(false)}
          onStartPrivateChat={onStartPrivateChat}
        />
      )}
      </React.Suspense>
      </ChunkBoundary>

      {showProfileSheet && (
        <SheetPortal>
        <div
          dir="rtl"
          className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setShowProfileSheet(false)}
        >
          <div
            className={`w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl border border-[#D4AF37]/35 bg-[#1E130C] p-6 shadow-2xl space-y-5 ${SHEET_PANEL}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto h-1.5 w-10 rounded-full bg-[#D4AF37]/30 sm:hidden" />

            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3.5">
                <CharacterAvatar
                  uid={currentMember?.uid}
                  avatarKey={currentMember?.avatarKey || 'svg:5'}
                  name={myDisplayName}
                  sizeClass="h-16 w-16"
                />
                <div>
                  <h3 className="font-display text-lg font-extrabold text-[#F7EFE4]">
                    {myDisplayName}
                  </h3>
                  <p className="mt-0.5 flex items-center gap-1 text-xs font-bold text-[#D4AF37]">
                    {isAdmin ? (
                      <>
                        <Crown weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
                        <span>مدير الديوانية</span>
                      </>
                    ) : isGuest ? (
                      <>
                        <Coffee weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
                        <span>ضيف بالمجلس</span>
                      </>
                    ) : (
                      <span>عضو بالديوانية</span>
                    )}
                  </p>
                  {currentMember && (
                    <p className="mt-1 flex items-center gap-1 text-xs text-[#B9A590]">
                      <StatusPhosphorIcon
                        status={currentMember.statusLocation}
                        className="h-3.5 w-3.5"
                      />
                      <span>{getStatusMeta(currentMember.statusLocation).label}</span>
                    </p>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowProfileSheet(false)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#B9A590]"
                aria-label="إغلاق"
              >
                <X weight="duotone" className="h-5 w-5 text-[#D4AF37]" />
              </button>
            </div>

            <div className="space-y-2.5">
              {!isGuest && currentMember?.approvalStatus === 'approved' && (
                <button
                  type="button"
                  onClick={() => {
                    setShowProfileSheet(false);
                    setShowNameEdit(true);
                  }}
                  className="w-full min-h-[46px] flex items-center justify-center gap-2 rounded-2xl border border-[#D4AF37]/30 bg-[#140C07] px-4 text-xs font-bold text-[#F7EFE4] hover:border-[#D4AF37]"
                >
                  <PencilSimple weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
                  <span>عدّل اسمي</span>
                </button>
              )}

              {!isGuest && currentMember?.approvalStatus === 'approved' && (
                <button
                  type="button"
                  onClick={() => {
                    setShowProfileSheet(false);
                    setShowFamily(true);
                  }}
                  className="w-full min-h-[46px] flex items-center justify-center gap-2 rounded-2xl border border-[#D4AF37]/30 bg-[#140C07] px-4 text-xs font-bold text-[#F7EFE4] hover:border-[#D4AF37]"
                >
                  <Crown weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
                  <span>نسب الإمارة</span>
                </button>
              )}

              {!isGuest && currentMember && (
                <button
                  type="button"
                  onClick={() => {
                    setShowProfileSheet(false);
                    setShowStatusPicker(true);
                  }}
                  className="w-full min-h-[46px] flex items-center justify-center gap-2 rounded-2xl border border-[#D4AF37]/30 bg-[#140C07] px-4 text-xs font-bold text-[#F7EFE4] hover:border-[#D4AF37]"
                >
                  <House weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
                  <span>تحديث وضعي</span>
                </button>
              )}

              {!isGuest && currentMember && (
                <LocationSettingsSection
                  onAnchorSaved={(kind) =>
                    handleManualStatus(kind === 'home' ? 'بالبيت' : 'بالدوام')
                  }
                />
              )}

              {!isGuest && currentMember && <NotificationSettings uid={currentUid} />}

              {/* Add to Home Screen moved inside حسابي */}
              <PWAInstallButton inProfile />

              {/* Admin Panel inside حسابي — visible to Admin ONLY */}
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    setShowProfileSheet(false);
                    onOpenAdminPanel();
                  }}
                  className="w-full min-h-[46px] flex items-center justify-center gap-2 rounded-2xl border border-[#D4AF37]/45 bg-[#2A1B12] px-4 text-xs font-extrabold text-[#F3D98B] hover:bg-[#382418]"
                >
                  <ShieldCheck weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
                  <span>إدارة الديوانية والأعضاء</span>
                </button>
              )}

              {/* Logout moved inside حسابي */}
              <button
                type="button"
                onClick={() => {
                  setShowProfileSheet(false);
                  onSignOut();
                }}
                className="w-full min-h-[46px] flex items-center justify-center gap-2 rounded-2xl border border-red-500/35 bg-red-950/40 px-4 text-xs font-bold text-red-200 hover:bg-red-950/60"
              >
                <SignOut weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
                <span>تسجيل الخروج</span>
              </button>
            </div>
          </div>
        </div>
        </SheetPortal>
      )}
    </>
);
