import React, { useState } from 'react';
import {
  Briefcase,
  Clock,
  EyeSlash,
  House,
  MapPin,
  MapPinLine,
  Target,
} from '@phosphor-icons/react';
import { useLocationSharing } from '../utils/LocationSharing';
import {
  hasLocalHomeAnchor,
  hasLocalWorkAnchor,
  saveCurrentSpotLocally,
} from '../utils/locationPrivacy';
import { LocationMode, toArabicDigits } from '../utils/memberLocations';

const GOLD = '#D4AF37';

const MODES: { id: LocationMode; label: string; hint: string; Icon: typeof MapPin }[] = [
  { id: 'precise', label: 'دقيق', hint: 'مكانك بالضبط', Icon: Target },
  { id: 'approx', label: 'تقريبي', hint: 'حارتك بس', Icon: MapPin },
  { id: 'hidden', label: 'مخفي', hint: 'ما يشوفك أحد', Icon: EyeSlash },
];

const HIDE_HOURS = [1, 3, 8];
const hoursLabel = (h: number) => (h === 1 ? 'ساعة' : h === 2 ? 'ساعتين' : `${toArabicDigits(h)} ساعات`);
const timeLabel = (ms: number) =>
  new Date(ms).toLocaleTimeString('ar-SA', { hour: 'numeric', minute: '2-digit' });

/** "مشاركة الموقع" in حسابي: privacy mode, temporary hide, and home / work for auto status. */
export const LocationSettingsSection: React.FC<{
  /** After saving home / work: set the matching status right away. */
  onAnchorSaved: (kind: 'home' | 'work') => void;
}> = ({ onAnchorSaved }) => {
  const loc = useLocationSharing();
  const [anchorBusy, setAnchorBusy] = useState<'home' | 'work' | null>(null);
  const [note, setNote] = useState('');
  const [, force] = useState(0);
  const tempHidden = loc.mode === 'hidden' && loc.hiddenUntilMs > Date.now();

  const saveAnchor = async (kind: 'home' | 'work') => {
    setAnchorBusy(kind);
    const ok = await saveCurrentSpotLocally(kind);
    setAnchorBusy(null);
    force((n) => n + 1);
    if (ok) {
      setNote(kind === 'home' ? 'انحفظ بيتك بجوالك.' : 'انحفظ دوامك بجوالك.');
      onAnchorSaved(kind);
    } else {
      setNote('ما قدرنا نعرف مكانك الحين، تأكد إن الموقع مسموح للتطبيق.');
    }
  };

  const anchors: { kind: 'home' | 'work'; label: string; saved: boolean; Icon: typeof House }[] = [
    { kind: 'home', label: 'بيتي', saved: hasLocalHomeAnchor(), Icon: House },
    { kind: 'work', label: 'دوامي', saved: hasLocalWorkAnchor(), Icon: Briefcase },
  ];

  return (
    <div className="space-y-3 rounded-2xl border border-[#D4AF37]/25 bg-[#140C07] p-3.5">
      <div className="flex items-center gap-2">
        <MapPinLine weight="duotone" color={GOLD} className="h-5 w-5" />
        <h4 className="text-[14px] font-extrabold text-[#F3D98B]">مشاركة الموقع</h4>
      </div>

      {/* Mode */}
      <div className="grid grid-cols-3 gap-2">
        {MODES.map(({ id, label, hint, Icon }) => {
          const active = loc.mode === id && !(id === 'hidden' && tempHidden);
          return (
            <button
              key={id}
              type="button"
              disabled={loc.busy}
              onClick={() =>
                loc.setMode(id).then(() => {
                  if (id === 'hidden') return;
                  if (loc.permission === 'granted') loc.locateNow();
                  else loc.requestLocation();
                })
              }
              className={`flex min-h-[68px] flex-col items-center justify-center gap-1 rounded-2xl border px-1 transition-colors disabled:opacity-60 ${
                active
                  ? 'border-[#D4AF37] bg-[#D4AF37]/15'
                  : 'border-[#D4AF37]/15 bg-[#1E130C] active:bg-[#2B1D13]'
              }`}
            >
              <Icon weight="duotone" color={active ? '#F0CF7C' : GOLD} className="h-5 w-5" />
              <span className={`text-[13px] font-extrabold ${active ? 'text-[#F3D98B]' : 'text-[#F7EFE4]'}`}>
                {label}
              </span>
              <span className="text-[10.5px] leading-none text-[#B9A590]">{hint}</span>
            </button>
          );
        })}
      </div>

      {/* Temporary hide */}
      {tempHidden ? (
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-[#D4AF37]/40 bg-[#D4AF37]/10 px-3 py-2.5">
          <span className="flex items-center gap-1.5 text-[12.5px] font-bold text-[#F3D98B]">
            <Clock weight="duotone" color={GOLD} className="h-4 w-4" />
            مخفي مؤقتاً لين {timeLabel(loc.hiddenUntilMs)}
          </span>
          <button
            type="button"
            disabled={loc.busy}
            onClick={() => loc.setMode(loc.modeBeforeHidden).then(() => loc.locateNow())}
            className="min-h-[36px] rounded-xl bg-[#D4AF37] px-3 text-[12px] font-extrabold text-[#1A110B]"
          >
            بيّني الحين
          </button>
        </div>
      ) : (
        loc.mode !== 'hidden' && (
          <div className="flex items-center gap-1.5">
            <span className="shrink-0 text-[12px] font-bold text-[#B9A590]">اخفني مؤقتاً:</span>
            {HIDE_HOURS.map((h) => (
              <button
                key={h}
                type="button"
                disabled={loc.busy}
                onClick={() => loc.hideFor(h)}
                className="min-h-[36px] flex-1 rounded-xl border border-[#D4AF37]/25 bg-[#1E130C] text-[12px] font-bold text-[#F7EFE4] active:bg-[#2B1D13]"
              >
                {hoursLabel(h)}
              </button>
            ))}
          </div>
        )
      )}

      {loc.permission === 'denied' && (
        <p className="rounded-xl bg-red-950/40 px-3 py-2 text-[11.5px] leading-relaxed text-red-100">
          الموقع مقفل عن التطبيق. افتح إعدادات جوالك ثم المتصفح (أو الإمارة) ثم الموقع وخلّه «أثناء
          الاستخدام».
        </p>
      )}

      {/* Home / work for auto status */}
      <div className="space-y-2 border-t border-white/[0.06] pt-3">
        {anchors.map(({ kind, label, saved, Icon }) => (
          <div key={kind} className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#D4AF37]/10">
              <Icon weight="duotone" color={GOLD} className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-extrabold text-[#F7EFE4]">{label}</p>
              <p className={`text-[11px] ${saved ? 'text-[#7FD49B]' : 'text-[#B9A590]'}`}>
                {saved ? 'محفوظ بجوالك' : 'مو محفوظ'}
              </p>
            </div>
            <button
              type="button"
              disabled={!!anchorBusy}
              onClick={() => saveAnchor(kind)}
              className="min-h-[38px] shrink-0 rounded-xl border border-[#D4AF37]/40 bg-[#2B1D13] px-3 text-[12px] font-extrabold text-[#F3D98B] disabled:opacity-60"
            >
              {anchorBusy === kind ? 'لحظة…' : 'هذا مكاني الحين'}
            </button>
          </div>
        ))}
        {note && <p className="text-[11.5px] text-[#D4AF37]">{note}</p>}
      </div>

      <p className="text-[11px] leading-relaxed text-[#B9A590]">
        بيتك ودوامك ينحفظون بجوالك بس. حالتك تصير «بالبيت» أو «بالدوام» لحالها إذا كنت قريب منهم، و«بالطريق»
        إذا كنت ماشي فوق ٢٠ كم/س. ولو اخترت حالتك بيدك نتركها ساعة.
      </p>
      <p className="flex items-center gap-1.5 text-[11px] font-bold text-[#D4AF37]">
        <Clock weight="duotone" className="h-3.5 w-3.5" />
        موقعك يتحدث بس وأنت فاتح التطبيق.
      </p>
    </div>
  );
};
