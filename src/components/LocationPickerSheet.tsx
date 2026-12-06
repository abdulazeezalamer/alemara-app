import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { MapContainer, TileLayer, useMap } from 'react-leaflet';
import { ArrowRight, Crosshair, MapPinLine, MapTrifold, PaperPlaneRight, X } from '@phosphor-icons/react';
import { useAreaName, useLocationSharing } from '../utils/LocationSharing';
import { fetchAreaName, toArabicDigits } from '../utils/memberLocations';
import { SHEET_PANEL, SheetPortal } from './SheetPortal';
import { StaticMapThumb } from './LocationMessage';

/**
 * "موقع" from the chat attachments: send where I am now, or pick a spot on the map
 * (same free OpenStreetMap tiles as the map tab). Resolves with lat/lng and, when the
 * free reverse lookup answers in time, the area name.
 */

export interface PickedLocation {
  lat: number;
  lng: number;
  placeName?: string;
}

const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const TILE_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>';
const DEFAULT_CENTER: [number, number] = [33.3152, 44.3661]; // بغداد
const GOLD = '#D4AF37';
const FONT: React.CSSProperties = { fontFamily: "'Tajawal', 'Cairo', sans-serif" };

type Fix = { lat: number; lng: number; accuracy: number };

const getFix = () =>
  new Promise<Fix>((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('unsupported'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      (e) => reject(e),
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 0 }
    );
  });

const fixError = (e: unknown) => {
  const code = (e as GeolocationPositionError)?.code;
  if (code === 1) return 'رفضت إذن الموقع — فعّله من إعدادات الجوال للمتصفح أو التطبيق';
  if (code === 3) return 'ما لقينا موقعك خلال ١٠ ثواني، جرّب مرة ثانية أو اختر من الخريطة';
  if ((e as Error)?.message === 'unsupported') return 'جهازك ما يدعم تحديد الموقع، اختر من الخريطة';
  return 'ما قدرنا نجيب موقعك، جرّب مرة ثانية أو اختر من الخريطة';
};

/** Area name, but never hold the send for more than ~2.5 s. */
const nameWithin = (lat: number, lng: number) =>
  Promise.race([fetchAreaName(lat, lng), new Promise<null>((r) => window.setTimeout(() => r(null), 2500))]).catch(
    () => null
  );

const MapCenterWatcher: React.FC<{ onMove: (c: { lat: number; lng: number }) => void; onReady: (m: L.Map) => void }> = ({
  onMove,
  onReady,
}) => {
  const map = useMap();
  useEffect(() => {
    onReady(map);
    const emit = () => {
      const c = map.getCenter();
      onMove({ lat: c.lat, lng: L.Util.wrapNum(c.lng, [-180, 180], true) });
    };
    emit();
    map.on('moveend', emit);
    return () => {
      map.off('moveend', emit);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map]);
  return null;
};

const LocationPickerSheet: React.FC<{
  onSend: (p: PickedLocation) => Promise<void> | void;
  onClose: () => void;
}> = ({ onSend, onClose }) => {
  const loc = useLocationSharing();
  const [step, setStep] = useState<'choose' | 'current' | 'map'>('choose');
  const [fix, setFix] = useState<Fix | null>(null);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState('');
  const [center, setCenter] = useState<{ lat: number; lng: number } | null>(null);
  const [sending, setSending] = useState(false);
  const mapRef = useRef<L.Map | null>(null);

  const fixName = useAreaName(fix?.lat, fix?.lng);
  const centerName = useAreaName(center?.lat, center?.lng);

  const locate = async () => {
    setLocating(true);
    setError('');
    try {
      const f = await getFix();
      setFix(f);
      return f;
    } catch (e) {
      setError(fixError(e));
      return null;
    } finally {
      setLocating(false);
    }
  };

  const chooseCurrent = () => {
    setStep('current');
    void locate();
  };

  const send = async (lat: number, lng: number, knownName: string | null) => {
    if (sending) return;
    setSending(true);
    try {
      const placeName = knownName || (await nameWithin(lat, lng)) || undefined;
      await onSend({ lat, lng, placeName: placeName?.slice(0, 120) });
      onClose();
    } catch {
      setError('ما انرسل الموقع، جرّب مرة ثانية');
    } finally {
      setSending(false);
    }
  };

  const mapStart: [number, number] = fix
    ? [fix.lat, fix.lng]
    : loc.myFix
      ? [loc.myFix.lat, loc.myFix.lng]
      : DEFAULT_CENTER;

  /* ---------- Map picker (full screen) ---------- */
  if (step === 'map') {
    return (
      <SheetPortal>
        <div dir="rtl" style={FONT} className="chat-fade-in fixed inset-0 z-[100] flex flex-col bg-[#0E0A07]">
          <div className="relative min-h-0 flex-1">
            <MapContainer
              center={mapStart}
              zoom={fix || loc.myFix ? 16 : 12}
              minZoom={3}
              maxZoom={19}
              zoomControl={false}
              className="h-full w-full"
            >
              <TileLayer url={TILE_URL} attribution={TILE_ATTRIBUTION} maxZoom={19} updateWhenIdle keepBuffer={1} />
              <MapCenterWatcher onMove={setCenter} onReady={(m) => (mapRef.current = m)} />
            </MapContainer>

            {/* The pin stays in the middle; the map moves under it. */}
            <svg
              aria-hidden
              viewBox="0 0 24 32"
              className="pointer-events-none absolute z-[1000] drop-shadow-[0_4px_6px_rgba(0,0,0,0.5)]"
              style={{ width: 40, height: 52, left: '50%', top: '50%', transform: 'translate(-50%, -100%)' }}
            >
              <path d="M12 31s10-11.2 10-18.5C22 6.2 17.5 1.5 12 1.5S2 6.2 2 12.5C2 19.8 12 31 12 31z" fill={GOLD} stroke="#6E4E12" strokeWidth="1.2" />
              <circle cx="12" cy="12.5" r="4" fill="#1A110B" />
            </svg>
            <span className="pointer-events-none absolute left-1/2 top-1/2 z-[999] h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-black/40" />

            <div className="absolute inset-x-0 top-0 z-[1000] flex items-center gap-2 bg-gradient-to-b from-[#0E0A07]/90 to-transparent px-3 pb-6 pt-[calc(env(safe-area-inset-top)+10px)]">
              <button
                type="button"
                onClick={() => setStep('choose')}
                aria-label="رجوع"
                className="flex h-11 w-11 items-center justify-center rounded-full border border-[#D4AF37]/40 bg-[#1E130C]/95 text-[#D4AF37]"
              >
                <ArrowRight weight="duotone" className="h-5 w-5" />
              </button>
              <p className="flex-1 text-[14px] font-extrabold text-[#F3D98B] drop-shadow">حرّك الخريطة لين يجي الدبوس على المكان</p>
              <button
                type="button"
                onClick={async () => {
                  const f = fix || (await locate());
                  if (f) mapRef.current?.flyTo([f.lat, f.lng], 17, { duration: 0.6 });
                }}
                aria-label="موقعي"
                className="flex h-11 w-11 items-center justify-center rounded-full border border-[#D4AF37]/40 bg-[#1E130C]/95"
              >
                <Crosshair weight="duotone" color={GOLD} className={`h-5 w-5 ${locating ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          <div className="space-y-2 border-t border-[#D4AF37]/25 bg-[#1E130C] px-4 pb-[calc(env(safe-area-inset-bottom)+14px)] pt-3">
            <p className="flex items-center gap-1.5 truncate text-[13.5px] font-bold text-[#E8DAC6]">
              <MapPinLine weight="duotone" color={GOLD} className="h-4 w-4 shrink-0" />
              {centerName || (center ? 'نجيب اسم المنطقة…' : '')}
            </p>
            {error && <p className="text-[12px] font-bold text-red-300">{error}</p>}
            <button
              type="button"
              disabled={!center || sending}
              onClick={() => center && send(center.lat, center.lng, centerName)}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-b from-[#F0CF7C] to-[#C99A3A] text-[15px] font-extrabold text-[#1A110B] disabled:opacity-60"
            >
              <PaperPlaneRight weight="fill" className="h-5 w-5 -scale-x-100" />
              {sending ? 'نرسل…' : 'أكّد وأرسل الموقع'}
            </button>
          </div>
        </div>
      </SheetPortal>
    );
  }

  /* ---------- Choose / current location (bottom sheet) ---------- */
  return (
    <SheetPortal>
      <div
        dir="rtl"
        style={FONT}
        className="chat-fade-in fixed inset-0 z-[60] flex items-end justify-center bg-black/70 backdrop-blur-sm"
        onClick={sending ? undefined : onClose}
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className={`w-full max-w-md rounded-t-[26px] border border-[#D4AF37]/30 bg-[#1E130C] px-4 pt-3 shadow-2xl ${SHEET_PANEL}`}
        >
          <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-[#D4AF37]/30" />
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-[17px] font-extrabold text-[#F3D98B]">أرسل موقع</h3>
            <button type="button" onClick={onClose} aria-label="سكّر" className="flex h-9 w-9 items-center justify-center rounded-full text-[#B9A68A]">
              <X weight="bold" className="h-4 w-4" />
            </button>
          </div>

          {step === 'choose' ? (
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={chooseCurrent}
                className="flex min-h-[92px] flex-col items-center justify-center gap-2 rounded-2xl border border-[#D4AF37]/25 bg-[#140C07] text-[13.5px] font-bold text-[#F7EFE4] active:scale-95"
              >
                <Crosshair weight="duotone" color={GOLD} className="h-7 w-7" />
                موقعي الحالي
              </button>
              <button
                type="button"
                onClick={() => setStep('map')}
                className="flex min-h-[92px] flex-col items-center justify-center gap-2 rounded-2xl border border-[#D4AF37]/25 bg-[#140C07] text-[13.5px] font-bold text-[#F7EFE4] active:scale-95"
              >
                <MapTrifold weight="duotone" color={GOLD} className="h-7 w-7" />
                اختر من الخريطة
              </button>
            </div>
          ) : (
            <div className="space-y-2.5">
              {locating && (
                <div className="flex h-[150px] items-center justify-center gap-2 rounded-2xl border border-[#D4AF37]/20 bg-[#140C07] text-[13.5px] font-bold text-[#F3D98B]">
                  <span className="h-5 w-5 animate-spin rounded-full border-2 border-[#D4AF37] border-t-transparent" />
                  نجيب موقعك…
                </div>
              )}
              {!locating && fix && (
                <>
                  <div className="overflow-hidden rounded-2xl border border-[#D4AF37]/25">
                    <StaticMapThumb lat={fix.lat} lng={fix.lng} width={420} height={160} zoom={16} />
                  </div>
                  <p className="flex items-center gap-1.5 text-[13.5px] font-bold text-[#E8DAC6]">
                    <MapPinLine weight="duotone" color={GOLD} className="h-4 w-4 shrink-0" />
                    <span className="truncate">{fixName || 'نجيب اسم المنطقة…'}</span>
                    <span className="ms-auto shrink-0 text-[11.5px] text-[#8E7963]">
                      دقة {toArabicDigits(Math.max(1, Math.round(fix.accuracy)))} م
                    </span>
                  </p>
                </>
              )}
              {error && <p className="rounded-xl bg-red-500/10 px-3 py-2 text-[12.5px] font-bold text-red-200">{error}</p>}
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={!fix || locating || sending}
                  onClick={() => fix && send(fix.lat, fix.lng, fixName)}
                  className="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-2xl bg-gradient-to-b from-[#F0CF7C] to-[#C99A3A] text-[15px] font-extrabold text-[#1A110B] disabled:opacity-50"
                >
                  <PaperPlaneRight weight="fill" className="h-5 w-5 -scale-x-100" />
                  {sending ? 'نرسل…' : 'أرسل'}
                </button>
                <button
                  type="button"
                  disabled={sending}
                  onClick={() => (error && !fix ? void locate() : setStep('map'))}
                  className="min-h-[48px] rounded-2xl border border-[#D4AF37]/35 px-4 text-[13.5px] font-bold text-[#F3D98B]"
                >
                  {error && !fix ? 'حاول مرة ثانية' : 'اختر من الخريطة'}
                </button>
              </div>
              {error && !fix && (
                <button type="button" onClick={() => setStep('map')} className="w-full py-1 text-center text-[13px] font-bold text-[#D4AF37]">
                  اختر من الخريطة بدال
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </SheetPortal>
  );
};

export default LocationPickerSheet;
