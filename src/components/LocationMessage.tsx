import React, { useState } from 'react';
import { MapPin, MapTrifold, NavigationArrow } from '@phosphor-icons/react';
import { useAreaName } from '../utils/LocationSharing';
import { NAV_APPS } from '../utils/memberLocations';

/**
 * Location messages: a small static OpenStreetMap picture (free standard tiles, a few
 * <img>s, no API key) with a gold pin, the area name, and "افتح بالخريطة".
 */

const TILE = 256;
const GOLD = '#D4AF37';

export const isValidLatLng = (lat: unknown, lng: unknown): lat is number =>
  typeof lat === 'number' &&
  typeof lng === 'number' &&
  Number.isFinite(lat) &&
  Number.isFinite(lng) &&
  lat >= -90 &&
  lat <= 90 &&
  lng >= -180 &&
  lng <= 180;

const isAppleDevice = () =>
  /iPad|iPhone|iPod|Macintosh/.test(navigator.userAgent) && (navigator.maxTouchPoints > 0 || /iPhone|iPod/.test(navigator.userAgent));

/** Opens the phone's own maps app at the point (Apple Maps on iPhone, Google Maps elsewhere). */
export function nativeMapsUrl(lat: number, lng: number, label?: string | null): string {
  const q = encodeURIComponent(label || `${lat.toFixed(6)},${lng.toFixed(6)}`);
  if (isAppleDevice()) return `https://maps.apple.com/?ll=${lat},${lng}&q=${q}`;
  return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
}

/** World pixel of a point at a zoom (Web Mercator, 256 px tiles). */
function worldPx(lat: number, lng: number, z: number) {
  const n = TILE * 2 ** z;
  const r = (Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180;
  return {
    x: ((lng + 180) / 360) * n,
    y: ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n,
  };
}

/** A fixed little map around the point, pin in the middle. */
export const StaticMapThumb: React.FC<{
  lat: number;
  lng: number;
  width?: number;
  height?: number;
  zoom?: number;
  className?: string;
}> = ({ lat, lng, width = 240, height = 130, zoom = 15, className = '' }) => {
  const { x, y } = worldPx(lat, lng, zoom);
  const left = x - width / 2;
  const top = y - height / 2;
  const max = 2 ** zoom;
  const tiles: { key: string; src: string; dx: number; dy: number }[] = [];
  for (let tx = Math.floor(left / TILE); tx <= Math.floor((left + width) / TILE); tx++) {
    for (let ty = Math.floor(top / TILE); ty <= Math.floor((top + height) / TILE); ty++) {
      if (ty < 0 || ty >= max) continue;
      const wx = ((tx % max) + max) % max;
      tiles.push({
        key: `${tx}:${ty}`,
        src: `https://tile.openstreetmap.org/${zoom}/${wx}/${ty}.png`,
        dx: tx * TILE - left,
        dy: ty * TILE - top,
      });
    }
  }
  return (
    <div
      dir="ltr"
      className={`relative overflow-hidden bg-[#E8DCC8] ${className}`}
      style={{ width, height, maxWidth: '100%' }}
    >
      {tiles.map((t) => (
        <img
          key={t.key}
          src={t.src}
          alt=""
          draggable={false}
          loading="lazy"
          decoding="async"
          className="pointer-events-none absolute max-w-none select-none"
          style={{ left: t.dx, top: t.dy, width: TILE, height: TILE, filter: 'sepia(0.25) saturate(0.9)' }}
        />
      ))}
      {/* Gold pin, its tip on the point */}
      <svg
        aria-hidden
        viewBox="0 0 24 32"
        className="pointer-events-none absolute drop-shadow-[0_2px_3px_rgba(0,0,0,0.45)]"
        style={{ width: 26, height: 34, left: '50%', top: '50%', transform: 'translate(-50%, -100%)' }}
      >
        <path d="M12 31s10-11.2 10-18.5C22 6.2 17.5 1.5 12 1.5S2 6.2 2 12.5C2 19.8 12 31 12 31z" fill={GOLD} stroke="#6E4E12" strokeWidth="1.4" />
        <circle cx="12" cy="12.5" r="4" fill="#1A110B" />
      </svg>
      <span className="pointer-events-none absolute bottom-0 right-0 bg-white/70 px-1 text-[8px] leading-[12px] text-[#333]">
        © OpenStreetMap
      </span>
    </div>
  );
};

/** The chat bubble content for a location message. */
export const LocationBubble: React.FC<{
  lat?: number;
  lng?: number;
  placeName?: string;
  onOpen?: () => void;
}> = ({ lat, lng, placeName, onOpen }) => {
  const valid = isValidLatLng(lat, lng);
  const looked = useAreaName(valid && !placeName ? lat : undefined, valid && !placeName ? lng : undefined);
  if (!valid) {
    // Old location messages were sent without coordinates.
    return (
      <div className="inline-flex items-center gap-1.5 text-[14px] font-bold text-[#B9A68A]">
        <MapPin weight="duotone" color={GOLD} className="h-5 w-5 shrink-0" />
        <span>موقع (قديم)</span>
      </div>
    );
  }
  const name = placeName || looked;
  return <LocationBubbleBody lat={lat!} lng={lng!} name={name} onOpen={onOpen} />;
};

/** The bubble itself: map, place name, «افتح بالخريطة» and «وديني له» (asks Waze / Google / Apple every time). */
const LocationBubbleBody: React.FC<{ lat: number; lng: number; name?: string | null; onOpen?: () => void }> = ({
  lat,
  lng,
  name,
  onOpen,
}) => {
  const [pickNav, setPickNav] = useState(false);
  return (
    <div className="w-[240px] max-w-full overflow-hidden rounded-[14px]">
      <button type="button" onClick={onOpen} className="block w-full" aria-label="افتح الموقع بالخريطة">
        <StaticMapThumb lat={lat} lng={lng!} width={240} height={130} />
      </button>
      <div className="flex items-center gap-1.5 px-2 pt-1.5">
        <MapPin weight="duotone" color={GOLD} className="h-4 w-4 shrink-0" />
        <span className="truncate text-[13px] font-bold text-[#F1E6D4]">{name || 'موقع'}</span>
      </div>
      <div className="mx-2 mb-1 mt-1.5 grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={onOpen}
          className="flex h-9 items-center justify-center gap-1 rounded-xl border border-[#D4AF37]/35 bg-black/20 text-[12.5px] font-extrabold text-[#F3D98B] active:scale-[0.98]"
        >
          <MapTrifold weight="duotone" className="h-4 w-4" />
          بالخريطة
        </button>
        <button
          type="button"
          onClick={() => setPickNav((v) => !v)}
          aria-expanded={pickNav}
          className={`flex h-9 items-center justify-center gap-1 rounded-xl border text-[12.5px] font-extrabold text-[#F3D98B] active:scale-[0.98] ${
            pickNav ? 'border-[#D4AF37] bg-[#3A2717]' : 'border-[#D4AF37]/35 bg-black/20'
          }`}
        >
          <NavigationArrow weight="duotone" className="h-4 w-4 -scale-x-100" />
          وديني له
        </button>
      </div>
      {pickNav && (
        <div className="chat-fade-in mx-2 mb-1.5 grid grid-cols-3 gap-1.5">
          {NAV_APPS.map((a) => (
            <a
              key={a.id}
              href={a.url(lat, lng)}
              target="_blank"
              rel="noreferrer"
              onClick={() => setPickNav(false)}
              className="flex h-9 items-center justify-center rounded-xl border border-[#D4AF37]/35 bg-[#2B1D13] px-0.5 text-center text-[11.5px] font-extrabold leading-tight text-[#F3D98B] active:scale-[0.97]"
            >
              {a.label}
            </a>
          ))}
        </div>
      )}
    </div>
  );
};

/** "افتح بخرائط الجوال" link button. */
export const NativeMapsButton: React.FC<{ lat: number; lng: number; label?: string | null; className?: string }> = ({
  lat,
  lng,
  label,
  className = '',
}) => (
  <a
    href={nativeMapsUrl(lat, lng, label)}
    target="_blank"
    rel="noreferrer"
    className={`inline-flex items-center justify-center gap-1.5 rounded-full border border-[#D4AF37]/40 bg-[#1E130C]/95 px-3 text-[12.5px] font-extrabold text-[#F3D98B] shadow-[0_4px_12px_rgba(0,0,0,0.5)] backdrop-blur-md active:scale-95 ${className}`}
  >
    <NavigationArrow weight="duotone" className="h-4 w-4" />
    افتح بخرائط الجوال
  </a>
);
