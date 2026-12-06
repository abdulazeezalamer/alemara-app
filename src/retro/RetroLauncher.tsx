import React from 'react';
import { ArrowRight } from '@phosphor-icons/react';

/** «الألعاب الفردية»: the console launcher (loaded only when opened). */
const RetroLauncher: React.FC<{
  currentUid?: string;
  isAdmin?: boolean;
  canPlay?: boolean;
  onBack: () => void;
}> = ({ onBack }) => (
  <div className="space-y-4 pb-6 max-w-3xl mx-auto">
    <button
      type="button"
      onClick={onBack}
      className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-[#D4AF37]/30 bg-[#1E130C] px-3 text-xs font-bold text-[#F3D98B]"
    >
      <ArrowRight weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
      <span>كل الألعاب</span>
    </button>
    <p className="py-10 text-center text-sm text-[#B9A590]">قريب إن شاء الله</p>
  </div>
);

export default RetroLauncher;
