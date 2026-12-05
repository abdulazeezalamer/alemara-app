import React from 'react';
import { Microphone, MicrophoneSlash, SignOut, Phone, X } from '@phosphor-icons/react';
import { FaceCircle } from '../components/FaceCircle';
import { SHEET_PANEL, SheetPortal } from '../components/SheetPortal';
import { Member } from '../types/diwaniya';
import { toArabicDigits } from '../utils/memberLocations';
import type { MajlisParticipant } from './CallProvider';
import { MAJLIS_MAX } from './CallProvider';

export const MajlisSheet: React.FC<{
  currentUid: string;
  participants: MajlisParticipant[];
  memberByUid: Map<string, Member>;
  inMajlis: boolean;
  busy: boolean;
  muted: boolean;
  speaking: Set<string>;
  onJoin: () => void;
  onLeave: () => void;
  onToggleMute: () => void;
  onClose: () => void;
}> = ({ currentUid, participants, memberByUid, inMajlis, busy, muted, speaking, onJoin, onLeave, onToggleMute, onClose }) => {
  const count = participants.length;
  const full = !inMajlis && count >= MAJLIS_MAX;
  const ringSize = 250;
  const faceSize = count > 4 ? 66 : 76;

  return (
    <SheetPortal>
      <div
        dir="rtl"
        className="chat-fade-in fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm"
        onClick={onClose}
        style={{ fontFamily: "'Tajawal', 'Cairo', sans-serif" }}
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className={`w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl border border-[#D4AF37]/35 bg-[#1E130C] p-5 shadow-2xl ${SHEET_PANEL}`}
        >
          <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-[#D4AF37]/30 sm:hidden" />
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Phone weight="duotone" className="h-5 w-5 text-[#D4AF37]" />
              <h3 className="font-display text-lg font-extrabold text-[#F3D98B]">المجلس الصوتي</h3>
              <span className="rounded-full bg-[#D4AF37]/15 px-2 py-0.5 text-[11px] font-bold text-[#F3D98B]">
                {toArabicDigits(count)} / {toArabicDigits(MAJLIS_MAX)}
              </span>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="flex h-11 w-11 items-center justify-center rounded-xl"
              aria-label="إغلاق"
            >
              <X weight="duotone" className="h-5 w-5 text-[#D4AF37]" />
            </button>
          </div>

          {/* Faces in a circle */}
          <div className="relative mx-auto my-5" style={{ width: ringSize, height: ringSize }}>
            <div className="absolute inset-[18%] rounded-full border border-dashed border-[#D4AF37]/20" />
            {count === 0 && (
              <p className="absolute inset-0 flex items-center justify-center px-8 text-center text-[13px] text-[#B9A590]">
                المجلس فاضي، افتحه وخل الربع يلحقونك
              </p>
            )}
            {participants.map((p, i) => {
              const angle = (i / Math.max(1, count)) * Math.PI * 2 - Math.PI / 2;
              const r = count === 1 ? 0 : ringSize / 2 - faceSize / 2 - 6;
              const x = ringSize / 2 + r * Math.cos(angle) - faceSize / 2;
              const y = ringSize / 2 + r * Math.sin(angle) - faceSize / 2;
              const m = memberByUid.get(p.uid);
              const talking = speaking.has(p.uid) && !p.muted;
              return (
                <div key={p.uid} className="absolute flex flex-col items-center" style={{ left: x, top: y, width: faceSize }}>
                  <div
                    className="rounded-full transition-shadow duration-150"
                    style={{
                      boxShadow: talking
                        ? '0 0 0 3px #F3D98B, 0 0 22px 6px rgba(212,175,55,0.75)'
                        : '0 0 0 2px rgba(212,175,55,0.35)',
                    }}
                  >
                    <FaceCircle uid={p.uid} avatarKey={m?.avatarKey || p.avatarKey} name={m?.displayName || p.name} size={faceSize} />
                  </div>
                  <span className="mt-1 flex max-w-[90px] items-center gap-0.5 truncate text-[11px] font-bold text-[#F7EFE4]">
                    {p.muted && <MicrophoneSlash weight="duotone" className="h-3 w-3 shrink-0 text-[#E5484D]" />}
                    {p.uid === currentUid ? 'أنت' : m?.displayName || p.name}
                  </span>
                </div>
              );
            })}
          </div>

          {inMajlis ? (
            <div className="flex gap-2.5">
              <button
                type="button"
                onClick={onToggleMute}
                className={`flex min-h-[50px] flex-1 items-center justify-center gap-2 rounded-2xl text-sm font-extrabold ${
                  muted ? 'bg-[#F3D98B] text-[#1A110B]' : 'border border-[#D4AF37]/35 bg-[#140C07] text-[#F7EFE4]'
                }`}
              >
                {muted ? <MicrophoneSlash weight="duotone" className="h-5 w-5" /> : <Microphone weight="duotone" className="h-5 w-5 text-[#D4AF37]" />}
                {muted ? 'مكتوم' : 'اكتم'}
              </button>
              <button
                type="button"
                onClick={onLeave}
                className="flex min-h-[50px] flex-1 items-center justify-center gap-2 rounded-2xl bg-[#E5484D] text-sm font-extrabold text-white"
              >
                <SignOut weight="duotone" className="h-5 w-5" />
                اطلع
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={busy || full}
              onClick={onJoin}
              className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-[#D4AF37] text-[15px] font-extrabold text-[#1A110B] disabled:opacity-60"
            >
              <Microphone weight="duotone" className="h-5 w-5" />
              {full ? `المجلس مليان (${toArabicDigits(MAJLIS_MAX)} بس)` : busy ? 'لحظة…' : count === 0 ? 'افتح المجلس' : 'ادخل المجلس'}
            </button>
          )}
          <p className="mt-3 text-center text-[11.5px] text-[#8E7963]">صوت بس · مجاني · لين ستة من الربع</p>
        </div>
      </div>
    </SheetPortal>
  );
};
