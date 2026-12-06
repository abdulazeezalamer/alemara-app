import React, { useEffect, useState } from 'react';
import { BellRinging, DeviceMobile, Export, PlusSquare, X } from '@phosphor-icons/react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { enablePush, isIOS, isStandalone, notificationPermission, pushSupported } from '../utils/push';

const DISMISS_KEY = 'alemara:onboardingDismissedAt';
const SNOOZE_MS = 2 * 24 * 3600 * 1000;

type Step = 'install' | 'notify' | 'denied' | null;

function snoozed(): boolean {
  try {
    return Date.now() - Number(localStorage.getItem(DISMISS_KEY) || 0) < SNOOZE_MS;
  } catch {
    return false;
  }
}

/**
 * After joining: first «ثبّت التطبيق» (iPhone needs it for notifications), then «فعّل الإشعارات».
 * Gone for good once both are done; «بعدين» hides it for two days. The button in «حسابي» stays.
 */
export function OnboardingBanner({ uid, enabled }: { uid: string; enabled: boolean }) {
  const pwa = usePWAInstall();
  const [step, setStep] = useState<Step>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!enabled || snoozed()) return setStep(null);
    const t = window.setTimeout(() => {
      const installed = isStandalone() || pwa.isInstalled;
      if (!installed && (isIOS() || pwa.isInstallable)) return setStep('install');
      if (pushSupported() && notificationPermission() === 'default') return setStep('notify');
      setStep(null);
    }, 2500);
    return () => window.clearTimeout(t);
  }, [enabled, pwa.isInstalled, pwa.isInstallable]);

  if (!step) return null;

  const later = () => {
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {
      /* ignore */
    }
    setStep(null);
  };

  const turnOn = async () => {
    setBusy(true);
    const r = await enablePush(uid);
    setBusy(false);
    setStep(r === 'granted' ? null : r === 'denied' ? 'denied' : null);
  };

  return (
    <div
      dir="rtl"
      className="fixed inset-x-3 z-[70] mx-auto max-w-md rounded-3xl border border-[#D4AF37]/40 bg-[#1E130C]/97 p-4 shadow-2xl backdrop-blur-md chat-fade-in"
      style={{
        bottom: 'calc(var(--bottom-nav-h, 72px) + env(safe-area-inset-bottom) + 12px)',
        fontFamily: "'Tajawal', 'Cairo', sans-serif",
      }}
      role="dialog"
    >
      <button
        type="button"
        onClick={later}
        aria-label="سكّر"
        className="absolute left-3 top-3 flex h-8 w-8 items-center justify-center rounded-full text-[#B9A68A] active:bg-white/10"
      >
        <X className="h-4 w-4" />
      </button>

      {step === 'install' && (
        <>
          <div className="mb-2 flex items-center gap-2 text-[#D4AF37]">
            <DeviceMobile weight="duotone" className="h-6 w-6" />
            <p className="text-[16px] font-extrabold">ثبّت الإمارة على شاشتك</p>
          </div>
          <p className="mb-3 text-[13px] leading-6 text-[#E8DAC6]">
            عشان تجيك الإشعارات والمكالمات والتطبيق مسكّر، لازم يكون على الشاشة الرئيسية.
          </p>
          {isIOS() ? (
            <ol className="mb-3 space-y-2 text-[13px] text-[#F1E6D4]">
              <li className="flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#D4AF37]/20 text-[12px] font-bold">١</span>
                اضغط زر المشاركة <Export weight="bold" className="h-5 w-5 text-[#7FC8FF]" /> تحت بسفاري
              </li>
              <li className="flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#D4AF37]/20 text-[12px] font-bold">٢</span>
                اختر «إضافة إلى الشاشة الرئيسية» <PlusSquare weight="bold" className="h-5 w-5" />
              </li>
              <li className="flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#D4AF37]/20 text-[12px] font-bold">٣</span>
                افتح التطبيق من الأيقونة، ونكمّل الإشعارات هناك
              </li>
            </ol>
          ) : (
            <button
              type="button"
              onClick={async () => {
                if (await pwa.install()) setStep(pushSupported() && notificationPermission() === 'default' ? 'notify' : null);
              }}
              className="mb-2 min-h-[46px] w-full rounded-2xl bg-[#D4AF37] text-[14px] font-extrabold text-[#1A110B]"
            >
              ثبّت التطبيق
            </button>
          )}
          <button type="button" onClick={later} className="w-full py-1.5 text-[12.5px] text-[#B9A68A]">
            بعدين
          </button>
        </>
      )}

      {step === 'notify' && (
        <>
          <div className="mb-2 flex items-center gap-2 text-[#D4AF37]">
            <BellRinging weight="duotone" className="h-6 w-6" />
            <p className="text-[16px] font-extrabold">خلّك على اتصال مع الربع</p>
          </div>
          <p className="mb-3 text-[13px] leading-6 text-[#E8DAC6]">
            فعّل الإشعارات عشان تعرف لا أحد كلمك أو منشنك أو اتصل عليك، أو قربت مناسبة.
          </p>
          <button
            type="button"
            onClick={turnOn}
            disabled={busy}
            className="mb-2 min-h-[46px] w-full rounded-2xl bg-[#D4AF37] text-[14px] font-extrabold text-[#1A110B] disabled:opacity-60"
          >
            {busy ? 'لحظة…' : 'فعّل الإشعارات'}
          </button>
          <button type="button" onClick={later} className="w-full py-1.5 text-[12.5px] text-[#B9A68A]">
            بعدين (تلقاها بـ «حسابي»)
          </button>
        </>
      )}

      {step === 'denied' && (
        <>
          <div className="mb-2 flex items-center gap-2 text-[#D4AF37]">
            <BellRinging weight="duotone" className="h-6 w-6" />
            <p className="text-[16px] font-extrabold">الإشعارات مقفلة</p>
          </div>
          <p className="mb-3 text-[13px] leading-6 text-[#E8DAC6]">
            {isIOS()
              ? 'افتح الإعدادات ← الإشعارات ← الإمارة، وشغّل «السماح بالإشعارات».'
              : 'اضغط على القفل جنب العنوان بالمتصفح ← الأذونات ← الإشعارات ← سماح.'}
          </p>
          <button type="button" onClick={later} className="w-full py-1.5 text-[12.5px] text-[#B9A68A]">
            تمام
          </button>
        </>
      )}
    </div>
  );
}
