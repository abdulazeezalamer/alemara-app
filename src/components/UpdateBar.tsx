import React from 'react';
import { ArrowsClockwise } from '@phosphor-icons/react';
import { applyWaitingUpdate, useWaitingUpdate } from '../utils/appUpdate';

/**
 * On the games page the app doesn't update by itself (it could cut a game short). When a newer
 * version is out, this bar asks: the member taps it when he's done. Never an automatic reload.
 */
export const UpdateBar: React.FC = () => {
  const waiting = useWaitingUpdate();
  if (!waiting) return null;
  return (
    <button
      type="button"
      dir="rtl"
      onClick={applyWaitingUpdate}
      className="flex w-full items-center justify-between gap-2 rounded-2xl border border-[#D4AF37]/45 bg-[#2B1D13] px-4 py-3 text-right shadow-lg active:bg-[#352418]"
    >
      <span className="text-sm font-bold text-[#F7EFE4]">نزل تحديث جديد 🎉 اضغط عشان تكمّل</span>
      <ArrowsClockwise weight="bold" className="h-5 w-5 shrink-0 text-[#D4AF37]" />
    </button>
  );
};
