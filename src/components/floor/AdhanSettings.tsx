import React, { useEffect, useState } from 'react';
import { doc, onSnapshot, serverTimestamp, updateDoc } from 'firebase/firestore';
import { db } from '../../firebaseConfig';
import type { DiwaniyaSettings, Member } from '../../types/diwaniya';
import { ADHAN_KEYS, AdhanKey, PRAYER_NAMES } from '../../utils/prayerTimes';

/** members/{uid}.prayerNotify as the Worker reads it: on, all five, unless saved otherwise. */
export function readPrayerNotify(m: Pick<Member, 'prayerNotify'> | null | undefined): { enabled: boolean; prayers: AdhanKey[] } {
  const p = m?.prayerNotify;
  const prayers = Array.isArray(p?.prayers)
    ? ADHAN_KEYS.filter((k) => p!.prayers.includes(k))
    : [...ADHAN_KEYS];
  return { enabled: p?.enabled !== false, prayers };
}

const Switch: React.FC<{ on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }> = ({
  on,
  onChange,
  label,
  disabled,
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={on}
    aria-label={label}
    disabled={disabled}
    onClick={() => onChange(!on)}
    className={`relative h-[28px] w-[50px] shrink-0 rounded-full border transition-colors disabled:opacity-60 ${
      on ? 'border-[#D4AF37] bg-[#D4AF37]' : 'border-white/20 bg-white/10'
    }`}
  >
    <span
      className={`absolute top-[2px] h-[22px] w-[22px] rounded-full bg-[#FFF8EA] shadow transition-all ${
        on ? 'left-[2px]' : 'left-[24px]'
      }`}
    />
  </button>
);

/** "إشعار الأذان": the switch and the prayers, saved on my member doc. Members only. */
export const AdhanNotifySettings: React.FC<{ uid: string; compact?: boolean }> = ({ uid, compact }) => {
  const [member, setMember] = useState<Member | null>(null);
  const [note, setNote] = useState('');
  useEffect(
    () =>
      onSnapshot(
        doc(db, 'members', uid),
        (snap) => setMember(snap.exists() ? (snap.data() as Member) : null),
        () => setMember(null)
      ),
    [uid]
  );
  if (!member || member.approvalStatus !== 'approved') return null;
  const cur = readPrayerNotify(member);

  const save = (next: { enabled: boolean; prayers: AdhanKey[] }) => {
    setNote('');
    updateDoc(doc(db, 'members', uid), { prayerNotify: next, updatedAt: serverTimestamp() }).catch(() =>
      setNote('ما انحفظ، جرّب مرة ثانية')
    );
  };
  const togglePrayer = (k: AdhanKey) => {
    const has = cur.prayers.includes(k);
    const prayers = ADHAN_KEYS.filter((x) => (x === k ? !has : cur.prayers.includes(x)));
    save({ enabled: prayers.length > 0 ? cur.enabled : false, prayers });
  };

  return (
    <div className={`space-y-2.5 rounded-2xl border border-[#D4AF37]/25 ${compact ? 'bg-[#1A110A]' : 'bg-[#1A110A]/70'} p-3`}>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[13.5px] font-extrabold text-[#F3D98B]">🕌 إشعار الأذان</p>
          <p className="text-[11.5px] text-[#B9A590]">يوصلك «حان وقت صلاة …» على وقت الموصل</p>
        </div>
        <Switch
          on={cur.enabled}
          label="إشعار الأذان"
          onChange={(v) => save({ enabled: v, prayers: v && cur.prayers.length === 0 ? [...ADHAN_KEYS] : cur.prayers })}
        />
      </div>
      {cur.enabled && (
        <div className="grid grid-cols-5 gap-1.5">
          {ADHAN_KEYS.map((k) => {
            const on = cur.prayers.includes(k);
            return (
              <button
                key={k}
                type="button"
                aria-pressed={on}
                onClick={() => togglePrayer(k)}
                className={`min-h-[38px] rounded-xl border text-[12.5px] font-bold ${
                  on ? 'border-[#D4AF37] bg-[#D4AF37]/20 text-[#F3D98B]' : 'border-white/10 text-[#8E7963]'
                }`}
              >
                {PRAYER_NAMES[k]}
              </button>
            );
          })}
        </div>
      )}
      {note && <p className="text-[12px] font-bold text-red-200">{note}</p>}
    </div>
  );
};

/** The admin's "رسالة الأذان بالقروب" switch (diwaniyaSettings/main.adhanGroupMessage). */
export const AdhanGroupMessageToggle: React.FC = () => {
  const [settings, setSettings] = useState<DiwaniyaSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  useEffect(
    () =>
      onSnapshot(
        doc(db, 'diwaniyaSettings', 'main'),
        (snap) => setSettings(snap.exists() ? (snap.data() as DiwaniyaSettings) : null),
        () => setSettings(null)
      ),
    []
  );
  const on = settings?.adhanGroupMessage !== false;
  const set = async (v: boolean) => {
    setBusy(true);
    setNote('');
    try {
      await updateDoc(doc(db, 'diwaniyaSettings', 'main'), { adhanGroupMessage: v, updatedAt: serverTimestamp() });
    } catch {
      setNote('ما انحفظ، جرّب مرة ثانية');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#D4AF37]/20 bg-[#140C07] px-3.5 py-3">
        <div className="min-w-0">
          <p className="text-[13.5px] font-bold text-[#F7EFE4]">رسالة الأذان بالقروب</p>
          <p className="text-[11.5px] text-[#B9A590]">سطر صغير «🕌 حان وقت صلاة …» بالسوالف مع كل أذان</p>
        </div>
        <Switch on={on} onChange={set} label="رسالة الأذان بالقروب" disabled={busy || !settings} />
      </div>
      {note && <p className="text-[12px] font-bold text-red-200">{note}</p>}
    </div>
  );
};
