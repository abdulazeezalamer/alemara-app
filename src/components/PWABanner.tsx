import React, { useState } from 'react';
import {
  DownloadSimple,
  ShareNetwork,
  WifiSlash,
  X,
} from '@phosphor-icons/react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

interface PWAInstallButtonProps {
  inProfile?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  inProfile = false,
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    if (!inProfile) return null;
    return (
      <div className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-2xl border border-[#D4AF37]/25 bg-[#140C07] px-4 py-2.5 text-xs font-bold text-[#B9A590]">
        <DownloadSimple weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
        <span>التطبيق مثبت على جهازك</span>
      </div>
    );
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={`${
          inProfile ? 'w-full justify-center' : ''
        } min-h-[44px] inline-flex items-center gap-2 rounded-2xl bg-[#D4AF37] px-4 py-2.5 text-xs font-extrabold text-[#1A110B] transition-transform active:scale-[0.98] whitespace-nowrap shrink-0`}
      >
        <DownloadSimple weight="duotone" className="h-4 w-4 text-[#1A110B]" />
        <span>أضف التطبيق للشاشة الرئيسية</span>
      </button>
    );
  }

  if (isIOS || inProfile) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowGuide(true)}
          className={`${
            inProfile ? 'w-full justify-center' : ''
          } min-h-[44px] inline-flex items-center gap-2 rounded-2xl border border-[#D4AF37]/35 bg-[#140C07] px-4 py-2.5 text-xs font-bold text-[#F3D98B] transition-colors hover:bg-[#2A1B12] whitespace-nowrap shrink-0`}
        >
          <ShareNetwork weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
          <span>أضف للشاشة الرئيسية</span>
        </button>

        {showGuide && (
          <div
            className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-4"
            onClick={() => setShowGuide(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm rounded-3xl border border-[#D4AF37]/30 bg-[#1E130C] p-6 text-right shadow-2xl"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-display text-lg font-bold text-[#F3D98B]">
                  تثبيت «الإمارة» على الشاشة الرئيسية
                </h3>
                <button
                  type="button"
                  onClick={() => setShowGuide(false)}
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#B9A590] hover:text-white"
                  aria-label="إغلاق"
                >
                  <X weight="duotone" className="h-5 w-5 text-[#D4AF37]" />
                </button>
              </div>
              {isIOS ? (
                <ol className="mt-4 space-y-3 text-sm leading-relaxed text-[#F7EFE4]">
                  <li>1. اضغط على زر <strong>المشاركة (Share)</strong> أسفل متصفح سفاري.</li>
                  <li>2. انزل تحت واختر <strong>إضافة إلى الشاشة الرئيسية (Add to Home Screen)</strong>.</li>
                  <li>3. اضغط <strong>إضافة</strong> عشان يفتح معك بملء الشاشة.</li>
                </ol>
              ) : (
                <ol className="mt-4 space-y-3 text-sm leading-relaxed text-[#F7EFE4]">
                  <li>1. افتح قائمة المتصفح (النقاط الثلاث أعلى الشاشة).</li>
                  <li>2. اختر <strong>إضافة إلى الشاشة الرئيسية</strong> أو <strong>تثبيت التطبيق</strong>.</li>
                  <li>3. أكّد الإضافة عشان يفتح معك التطبيق مباشرة بملء الشاشة.</li>
                </ol>
              )}
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="mt-6 w-full min-h-[44px] rounded-xl bg-[#D4AF37] py-2.5 text-sm font-extrabold text-[#1A110B]"
              >
                فهمت
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="above-bottom-nav fixed left-4 right-4 sm:left-auto sm:right-6 z-50 flex items-center justify-center gap-2 rounded-xl border border-amber-500/40 bg-[#2C180E]/95 px-4 py-2.5 text-xs font-medium text-amber-200 shadow-lg backdrop-blur-md"
    >
      <WifiSlash weight="duotone" className="h-4 w-4 text-[#D4AF37] shrink-0" />
      <span>أنت حالياً بدون إنترنت — تنعرض البيانات المحفوظة</span>
    </div>
  );
};
