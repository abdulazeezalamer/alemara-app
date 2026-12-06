import React from 'react';
import { X } from '@phosphor-icons/react';
import { SHEET_PANEL, SheetPortal } from '../SheetPortal';

/** The bottom sheet the floor objects open (same look as the other Diwaniya sheets). */
export const FloorSheet: React.FC<{
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
}> = ({ title, subtitle, icon, onClose, children }) => (
  <SheetPortal>
    <div
      dir="rtl"
      className="chat-fade-in fixed inset-0 z-[60] flex items-end justify-center bg-black/75 backdrop-blur-sm sm:items-center sm:p-4"
      style={{ fontFamily: "'Tajawal', 'Cairo', sans-serif" }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full space-y-4 rounded-t-3xl border border-[#D4AF37]/35 bg-[#1E130C] p-5 shadow-2xl sm:max-w-md sm:rounded-3xl ${SHEET_PANEL}`}
      >
        <div className="mx-auto h-1.5 w-10 rounded-full bg-[#D4AF37]/30 sm:hidden" />
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            {icon && <span className="shrink-0 text-[22px] leading-none">{icon}</span>}
            <div className="min-w-0">
              <h3 className="font-display text-[18px] font-extrabold leading-tight text-[#F3D98B]">{title}</h3>
              {subtitle && <p className="mt-0.5 text-[12.5px] text-[#B9A590]">{subtitle}</p>}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="سكّر"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[#B9A590]"
          >
            <X weight="bold" className="h-5 w-5 text-[#D4AF37]" />
          </button>
        </div>
        {children}
      </div>
    </div>
  </SheetPortal>
);
