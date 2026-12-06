import React, { useState } from 'react';
import { deleteField, doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { PencilSimple, X } from '@phosphor-icons/react';
import { db } from '../firebaseConfig';
import type { Member } from '../types/diwaniya';
import { FaceCircle } from './FaceCircle';
import { SHEET_PANEL, SheetPortal } from './SheetPortal';

/**
 * "عدّل الاسم": the admin for any member, or a member for himself (rules enforce who).
 * The member docs are live, so the new name shows everywhere straight away.
 */
const DISPLAY_MAX = 60;
const FULL_MAX = 80;

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

export const NameEditSheet: React.FC<{
  member: Member;
  /** "self" changes the wording only. */
  self?: boolean;
  onClose: () => void;
  onSaved: () => void;
}> = ({ member, self = false, onClose, onSaved }) => {
  const [displayName, setDisplayName] = useState(member.displayName || '');
  const [fullName, setFullName] = useState(member.fullName || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const dn = clean(displayName).slice(0, DISPLAY_MAX);
    const fn = clean(fullName).slice(0, FULL_MAX);
    if (!dn) {
      setError('الاسم ما يصير فاضي');
      return;
    }
    if (dn === member.displayName && fn === (member.fullName || '')) {
      onClose();
      return;
    }
    setSaving(true);
    setError('');
    try {
      await updateDoc(doc(db, 'members', member.uid), {
        displayName: dn,
        fullName: fn ? fn : deleteField(),
        updatedAt: serverTimestamp(),
      });
      onSaved();
      onClose();
    } catch (err) {
      console.warn('name edit failed', err);
      setError('ما انحفظ، تأكد إن عندك صلاحية وجرّب مرة ثانية');
    } finally {
      setSaving(false);
    }
  };

  const field =
    'w-full min-h-[46px] rounded-xl border border-[#D4AF37]/25 bg-[#140C07] px-3 text-[15px] text-[#F7EFE4] placeholder:text-[#6F5C49] focus:border-[#D4AF37]/60 focus:outline-none';

  return (
    <SheetPortal>
      <div
        dir="rtl"
        className="chat-fade-in fixed inset-0 z-[70] flex items-end justify-center bg-black/75 backdrop-blur-sm sm:items-center sm:p-4"
        style={{ fontFamily: "'Tajawal', 'Cairo', sans-serif" }}
        onClick={saving ? undefined : onClose}
      >
        <form
          onSubmit={save}
          onClick={(e) => e.stopPropagation()}
          className={`w-full space-y-4 rounded-t-3xl border border-[#D4AF37]/35 bg-[#1E130C] p-5 shadow-2xl sm:max-w-md sm:rounded-3xl ${SHEET_PANEL}`}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <FaceCircle uid={member.uid} avatarKey={member.avatarKey} name={member.displayName} size={44} />
              <div className="min-w-0">
                <h3 className="flex items-center gap-1.5 text-[17px] font-extrabold text-[#F3D98B]">
                  <PencilSimple weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
                  {self ? 'عدّل اسمك' : 'عدّل الاسم'}
                </h3>
                <p className="truncate text-[12px] text-[#B9A590]">{member.displayName}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="سكّر"
              className="flex h-11 w-11 items-center justify-center rounded-xl text-[#B9A590]"
            >
              <X weight="bold" className="h-5 w-5 text-[#D4AF37]" />
            </button>
          </div>

          <label className="block space-y-1.5">
            <span className="flex justify-between text-[12.5px] font-bold text-[#E8DAC6]">
              <span>الاسم اللي يطلع للربع</span>
              <span className="tabular-nums text-[#8E7963]">{clean(displayName).length}/{DISPLAY_MAX}</span>
            </span>
            <input
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value.slice(0, DISPLAY_MAX + 10))}
              maxLength={DISPLAY_MAX + 10}
              placeholder="مثلاً: أبو فهد"
              className={field}
              autoComplete="nickname"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="flex justify-between text-[12.5px] font-bold text-[#E8DAC6]">
              <span>الاسم الكامل (اختياري)</span>
              <span className="tabular-nums text-[#8E7963]">{clean(fullName).length}/{FULL_MAX}</span>
            </span>
            <input
              value={fullName}
              onChange={(e) => setFullName(e.target.value.slice(0, FULL_MAX + 10))}
              maxLength={FULL_MAX + 10}
              placeholder="الاسم الثلاثي"
              className={field}
              autoComplete="name"
            />
          </label>

          {error && <p className="rounded-xl bg-red-500/10 px-3 py-2 text-[12.5px] font-bold text-red-200">{error}</p>}

          <button
            type="submit"
            disabled={saving}
            className="flex min-h-[48px] w-full items-center justify-center rounded-2xl bg-gradient-to-b from-[#F0CF7C] to-[#C99A3A] text-[15px] font-extrabold text-[#1A110B] disabled:opacity-60"
          >
            {saving ? 'نحفظ…' : 'احفظ'}
          </button>
        </form>
      </div>
    </SheetPortal>
  );
};

/** Tiny "انحفظ" toast. */
export const SavedToast: React.FC<{ text: string }> = ({ text }) => (
  <SheetPortal>
    <div className="pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top)+80px)] z-[140] flex justify-center px-6">
      <span
        dir="rtl"
        className="chat-pop-in rounded-full border border-[#D4AF37]/35 bg-[#2B1D13]/95 px-4 py-2 text-[13.5px] font-bold text-[#F3D98B] shadow-[0_8px_24px_rgba(0,0,0,0.5)]"
        style={{ fontFamily: "'Tajawal', 'Cairo', sans-serif" }}
      >
        {text}
      </span>
    </div>
  </SheetPortal>
);
