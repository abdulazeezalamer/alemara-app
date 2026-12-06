import React, { useState } from 'react';
import { Bell, BellRinging, Export, PaperPlaneTilt } from '@phosphor-icons/react';
import {
  NOTIFY_PREF_OPTIONS,
  enablePush,
  needsHomeScreenForPush,
  notificationPermission,
  pushConfigured,
  pushSupported,
  pushUrls,
  sendPush,
  setNotifyPref,
  usePushPrefs,
} from '../utils/push';
import { SystemCheck } from './SystemCheck';
import { AdhanNotifySettings } from './floor/AdhanSettings';

/** "الإشعارات" section inside حسابي. */
export const NotificationSettings: React.FC<{ uid: string }> = ({ uid }) => {
  const prefs = usePushPrefs(uid);
  const [perm, setPerm] = useState(notificationPermission());
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  const flash = (t: string) => {
    setNote(t);
    window.setTimeout(() => setNote((c) => (c === t ? '' : c)), 3000);
  };

  if (needsHomeScreenForPush()) {
    return (
      <div className="rounded-2xl border border-[#D4AF37]/30 bg-[#140C07] p-3.5">
        <p className="flex items-center gap-2 text-[13px] font-extrabold text-[#F3D98B]">
          <Bell weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
          الإشعارات
        </p>
        <p className="mt-1.5 flex items-start gap-1.5 text-[12.5px] leading-relaxed text-[#E8DAC6]">
          <Export weight="duotone" className="mt-0.5 h-4 w-4 shrink-0 text-[#D4AF37]" />
          عشان توصلك الإشعارات: اضغط زر المشاركة ثم «إضافة إلى الشاشة الرئيسية» وافتح الإمارة من هناك
        </p>
        <div className="mt-2.5">
          <SystemCheck hasTokenOnAccount={prefs.hasToken} />
        </div>
      </div>
    );
  }

  const enabled = perm === 'granted' && prefs.hasToken;

  const onEnable = async () => {
    setBusy(true);
    const res = await enablePush(uid);
    setBusy(false);
    setPerm(notificationPermission());
    if (res === 'granted') flash('تمام، الإشعارات شغّالة ✅');
    else if (res === 'denied') flash('رفضت الإذن — فعّله من إعدادات الجوال');
    else if (res === 'unsupported') flash('جهازك أو متصفحك ما يدعم الإشعارات');
    else flash('ما زبطت، جرّب مرة ثانية');
  };

  return (
    <div className="space-y-2.5 rounded-2xl border border-[#D4AF37]/30 bg-[#140C07] p-3.5">
      <p className="flex items-center gap-2 text-[13px] font-extrabold text-[#F3D98B]">
        <Bell weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
        الإشعارات
      </p>

      {!pushSupported() ? (
        <p className="text-[12.5px] text-[#B9A590]">متصفحك ما يدعم الإشعارات.</p>
      ) : !enabled ? (
        <button
          type="button"
          disabled={busy}
          onClick={onEnable}
          className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl bg-[#D4AF37] text-[14px] font-extrabold text-[#1A110B] disabled:opacity-60"
        >
          <BellRinging weight="duotone" className="h-5 w-5" />
          {busy ? 'لحظة…' : 'فعّل الإشعارات'}
        </button>
      ) : null}

      <div className="space-y-1.5">
        <p className="text-[12px] text-[#B9A590]">وش يوصلك؟</p>
        {NOTIFY_PREF_OPTIONS.map((o) => (
          <button
            key={o.value}
            type="button"
            onClick={() => setNotifyPref(uid, o.value).catch(() => flash('ما انحفظ'))}
            className={`flex min-h-[42px] w-full items-center justify-between rounded-xl border px-3 text-right text-[13px] font-bold ${
              prefs.notifyPref === o.value
                ? 'border-[#D4AF37] bg-[#D4AF37]/12 text-[#F3D98B]'
                : 'border-white/10 text-[#E8DAC6]'
            }`}
          >
            <span>{o.label}</span>
            <span
              className={`h-4 w-4 rounded-full border-2 ${
                prefs.notifyPref === o.value ? 'border-[#D4AF37] bg-[#D4AF37]' : 'border-white/30'
              }`}
            />
          </button>
        ))}
      </div>

      {/* إشعار الأذان (approved members only; hides itself otherwise) */}
      <AdhanNotifySettings uid={uid} />

      {enabled && (
        <button
          type="button"
          onClick={() => {
            if (!pushConfigured) {
              flash('سيرفر الإشعارات ما انربط للحين');
              return;
            }
            sendPush({
              type: 'test',
              title: 'الإمارة',
              body: 'هذا إشعار تجربة، كل شي تمام 👌',
              url: pushUrls.home(),
              targets: [uid],
              tag: 'test',
            });
            flash('أرسلنا لك إشعار تجربة');
          }}
          className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-2xl border border-[#D4AF37]/35 text-[13px] font-bold text-[#F3D98B]"
        >
          <PaperPlaneTilt weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
          جرّب الإشعار
        </button>
      )}

      {note && <p className="text-center text-[12px] font-bold text-[#F3D98B]">{note}</p>}

      <SystemCheck hasTokenOnAccount={prefs.hasToken} />
    </div>
  );
};
