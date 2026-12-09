import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { MapContainer, TileLayer, useMap } from 'react-leaflet';
import { doc, getDoc } from 'firebase/firestore';
import {
  ArrowRight,
  ChatCircleText,
  Clock,
  Crosshair,
  Crown,
  EyeSlash,
  MapPin,
  MapPinLine,
  NavigationArrow,
  Phone,
  Ruler,
  UsersThree,
  X,
} from '@phosphor-icons/react';
import { db } from '../firebaseConfig';
import { Member, getStatusMeta } from '../types/diwaniya';
import { useAreaName, useLocationSharing } from '../utils/LocationSharing';
import {
  MAJLIS_RADIUS_M,
  NEAR_ME_RADIUS_M,
  agoLabel,
  NAV_APPS,
  distanceLabel,
  distanceMeters,
  gatheringLabel,
  groupByDistance,
  toArabicDigits,
  tsToMs,
} from '../utils/memberLocations';
import { StatusPhosphorIcon } from './DiwaniyaIcons';
import { FaceCircle } from './FaceCircle';
import { SHEET_PANEL, SheetPortal } from './SheetPortal';
import { NativeMapsButton } from './LocationMessage';
import { useMemberNames } from '../utils/memberNames';

/** A location message opened from the chat: a special pin with the sender's face. */
export interface MapPinRequest {
  lat: number;
  lng: number;
  placeName?: string;
  senderUid: string;
  senderName: string;
  senderAvatarKey?: string;
  nonce: number;
}

const MessagePinMarker: React.FC<{ pin: MapPinRequest }> = ({ pin }) => (
  <div className="pointer-events-auto relative" style={{ transform: 'translate(-50%, -100%)' }}>
    <div className="relative flex flex-col items-center">
      <div className="rounded-full bg-gradient-to-b from-[#F0CF7C] to-[#C99A3A] p-[3px] shadow-[0_6px_16px_rgba(0,0,0,0.6)]">
        <FaceCircle uid={pin.senderUid} avatarKey={pin.senderAvatarKey || ''} name={pin.senderName} size={44} borderClass="border-0" />
      </div>
      <svg aria-hidden viewBox="0 0 20 12" className="-mt-[2px] h-3 w-5">
        <path d="M0 0 L10 12 L20 0 Z" fill="#C99A3A" />
      </svg>
      <span className="absolute -bottom-1 h-2 w-2 rounded-full bg-black/45" />
    </div>
  </div>
);

type Filter = 'all' | 'near' | 'online';

interface MapPerson {
  uid: string;
  lat: number;
  lng: number;
  member: Member;
  isMe: boolean;
  online: boolean;
  precise: boolean;
  updatedAtMs: number | null;
}

const DEFAULT_CENTER: [number, number] = [28.5, 45];
const DEFAULT_ZOOM = 5;
// Free OpenStreetMap standard tiles (no key). Usage policy: keep the attribution visible
// and only load what's on screen (no prefetching).
const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const TILE_MAX_ZOOM = 19;
const TILE_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors';
const FONT = "'Tajawal', 'Cairo', sans-serif";

/* ---------- A Leaflet marker whose content is React ---------- */

const ReactMarker: React.FC<{
  lat: number;
  lng: number;
  zIndexOffset?: number;
  onClick: () => void;
  children: React.ReactNode;
}> = ({ lat, lng, zIndexOffset = 0, onClick, children }) => {
  const map = useMap();
  const [host] = useState(() => document.createElement('div'));
  const markerRef = useRef<L.Marker | null>(null);
  const clickRef = useRef(onClick);
  clickRef.current = onClick;

  useEffect(() => {
    const marker = L.marker([lat, lng], {
      icon: L.divIcon({ html: host, className: 'alemara-marker', iconSize: [0, 0] }),
      zIndexOffset,
      keyboard: false,
    });
    marker.on('click', () => clickRef.current());
    marker.addTo(map);
    markerRef.current = marker;
    // Glide to new spots, but not on the very first placement.
    const raf = requestAnimationFrame(() => marker.getElement()?.classList.add('alemara-glide'));
    return () => {
      cancelAnimationFrame(raf);
      marker.remove();
      markerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, host]);

  useEffect(() => {
    markerRef.current?.setLatLng([lat, lng]);
  }, [lat, lng]);

  useEffect(() => {
    markerRef.current?.setZIndexOffset(zIndexOffset);
  }, [zIndexOffset]);

  return createPortal(children, host);
};

/* ---------- Map behaviour ---------- */

/** Markers glide (0.8s) only between zooms, never during one. */
const ZoomGlideGuard: React.FC = () => {
  const map = useMap();
  useEffect(() => {
    const el = map.getContainer();
    let t = 0;
    const start = () => {
      window.clearTimeout(t);
      el.classList.add('is-zooming');
    };
    const end = () => {
      window.clearTimeout(t);
      t = window.setTimeout(() => el.classList.remove('is-zooming'), 120);
    };
    map.on('zoomstart viewreset', start);
    map.on('zoomend', end);
    return () => {
      map.off('zoomstart viewreset', start);
      map.off('zoomend', end);
      window.clearTimeout(t);
    };
  }, [map]);
  return null;
};

const MapHandle: React.FC<{ onReady: (map: L.Map) => void }> = ({ onReady }) => {
  const map = useMap();
  useEffect(() => {
    map.attributionControl?.setPrefix(
      '<a href="https://leafletjs.com" target="_blank" rel="noreferrer">Leaflet</a>'
    );
    onReady(map);
  }, [map, onReady]);
  return null;
};

const fitTo = (map: L.Map, pts: { lat: number; lng: number }[], animate = true) => {
  if (pts.length === 0) return;
  if (pts.length === 1) {
    map.setView([pts[0].lat, pts[0].lng], 13, { animate });
    return;
  }
  map.fitBounds(L.latLngBounds(pts.map((p) => [p.lat, p.lng] as [number, number])), {
    padding: [70, 70],
    maxZoom: 15,
    animate,
  });
};

/* ---------- Markers ---------- */

const GOLD = '#D4AF37';

const PersonMarker: React.FC<{ p: MapPerson }> = ({ p }) => {
  const status = getStatusMeta(p.member.statusLocation);
  const ring = p.online ? GOLD : '#6B6259';
  const ringWidth = p.isMe ? 4 : 3;
  return (
    <div className="alemara-pin" style={{ transform: 'translate(-50%, -27px)' }}>
      <div className="relative flex flex-col items-center">
        {p.isMe && (
          <Crown
            weight="fill"
            color="#F0CF7C"
            className="absolute -top-[15px] z-10 h-[18px] w-[18px] drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]"
          />
        )}
        <div className="relative" style={{ width: 46 + ringWidth * 2, height: 46 + ringWidth * 2 }}>
          {p.online && <span className="alemara-pulse absolute inset-0 rounded-full" />}
          <div
            className="relative rounded-full shadow-[0_6px_16px_rgba(0,0,0,0.7)]"
            style={{
              padding: ringWidth,
              background: p.online
                ? p.isMe
                  ? 'linear-gradient(135deg,#F7DE95,#C99A3A)'
                  : GOLD
                : ring,
            }}
          >
            <FaceCircle
              uid={p.uid}
              avatarKey={p.member.avatarKey}
              name={p.member.displayName}
              size={46}
              offline={!p.online}
              borderClass="border-0"
            />
          </div>
        </div>
        <div
          className={`mt-1 flex max-w-[132px] items-center gap-1 rounded-full border px-2 py-[3px] shadow-[0_4px_10px_rgba(0,0,0,0.6)] ${
            p.isMe ? 'border-[#D4AF37]/70 bg-[#2B1D13]' : 'border-[#D4AF37]/25 bg-[#140C07]/92'
          }`}
        >
          <StatusPhosphorIcon
            iconKey={status.iconKey}
            color={p.online ? GOLD : '#8C7E70'}
            className="h-3.5 w-3.5 shrink-0"
          />
          <span
            className={`truncate text-[11.5px] font-extrabold leading-none ${
              p.online ? 'text-[#F3D98B]' : 'text-[#A8998A]'
            }`}
          >
            {p.isMe ? 'أنا' : p.member.displayName}
          </span>
        </div>
      </div>
    </div>
  );
};

const MajlisMarker: React.FC<{ people: MapPerson[] }> = ({ people }) => {
  const shown = people.slice(0, 3);
  const anyOnline = people.some((p) => p.online);
  return (
    <div className="alemara-pin" style={{ transform: 'translate(-50%, -50%)' }}>
      <div className="relative">
        {anyOnline && <span className="alemara-pulse absolute inset-0 rounded-[20px]" />}
        <div className="relative flex flex-col items-center gap-1 rounded-[20px] border-2 border-[#D4AF37] bg-[#1E130C]/95 px-2 pb-1.5 pt-2 shadow-[0_8px_22px_rgba(0,0,0,0.75)]">
          <div className="flex items-center" dir="ltr">
            {shown.map((p, i) => (
              <FaceCircle
                key={p.uid}
                uid={p.uid}
                avatarKey={p.member.avatarKey}
                name={p.member.displayName}
                size={34}
                offline={!p.online}
                borderClass={p.online ? 'border-[#D4AF37]' : 'border-[#6B6259]'}
                style={{ marginLeft: i === 0 ? 0 : -12, zIndex: 3 - i, borderWidth: 2 }}
              />
            ))}
          </div>
          <span className="flex items-center gap-1 whitespace-nowrap text-[12px] font-extrabold leading-none text-[#F3D98B]">
            <UsersThree weight="duotone" color={GOLD} className="h-3.5 w-3.5" />
            مجلس {toArabicDigits(people.length)}
          </span>
        </div>
      </div>
    </div>
  );
};

/* ---------- Sheets ---------- */

const SheetShell: React.FC<{ onClose: () => void; children: React.ReactNode }> = ({
  onClose,
  children,
}) => (
  <SheetPortal>
    <div
      dir="rtl"
      className="chat-fade-in fixed inset-0 z-[60] flex items-end justify-center bg-black/60 backdrop-blur-[2px] sm:items-center sm:p-4"
      style={{ fontFamily: FONT }}
      onClick={onClose}
    >
      <div
        className={`chat-pop-in w-full space-y-4 rounded-t-3xl border border-[#D4AF37]/35 bg-[#1E130C] p-5 shadow-2xl sm:max-w-md sm:rounded-3xl ${SHEET_PANEL}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto h-1.5 w-10 rounded-full bg-[#D4AF37]/30 sm:hidden" />
        {children}
      </div>
    </div>
  </SheetPortal>
);

const InfoRow: React.FC<{ icon: React.ReactNode; children: React.ReactNode }> = ({
  icon,
  children,
}) => (
  <div className="flex items-center gap-2.5 text-[13.5px] text-[#E9DCC6]">
    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#D4AF37]/10">
      {icon}
    </span>
    <span className="min-w-0 flex-1">{children}</span>
  </div>
);

const MemberSheet: React.FC<{
  p: MapPerson;
  myPoint: { lat: number; lng: number } | null;
  onClose: () => void;
  onMessage: (m: Member) => void;
  onCall: (m: Member) => void;
}> = ({ p, myPoint, onClose, onMessage, onCall }) => {
  const area = useAreaName(p.lat, p.lng);
  const status = getStatusMeta(p.member.statusLocation);
  const gold = (I: typeof MapPin) => <I weight="duotone" color={GOLD} className="h-[18px] w-[18px]" />;
  // «وديني له»: asks every time which app (Waze / Google / Apple). For an approximate location it goes
  // to that same approximate point (the area), never more exact than what he chose to share.
  const [pickNav, setPickNav] = useState(false);

  return (
    <SheetShell onClose={onClose}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3.5">
          <div
            className="rounded-full"
            style={{ padding: 3, background: p.online ? GOLD : '#6B6259' }}
          >
            <FaceCircle
              uid={p.uid}
              avatarKey={p.member.avatarKey}
              name={p.member.displayName}
              size={64}
              offline={!p.online}
              borderClass="border-0"
            />
          </div>
          <div className="min-w-0">
            <h3 className="truncate font-display text-xl font-extrabold text-[#F7EFE4]">
              {p.isMe ? `${p.member.displayName} (أنت)` : p.member.displayName}
            </h3>
            <p className="mt-1 flex items-center gap-1.5 text-[13px] font-bold text-[#F3D98B]">
              <StatusPhosphorIcon iconKey={status.iconKey} className="h-4 w-4" />
              {status.label}
              <span className="mx-1 h-1 w-1 rounded-full bg-[#B9A590]/60" />
              <span className={p.online ? 'text-[#7FD49B]' : 'text-[#B9A590]'}>
                {p.online ? 'أونلاين الحين' : 'مو فاتح'}
              </span>
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="سكّر"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl active:bg-white/5"
        >
          <X weight="duotone" color={GOLD} className="h-5 w-5" />
        </button>
      </div>

      <div className="space-y-2.5 rounded-2xl border border-[#D4AF37]/15 bg-[#140C07] p-3.5">
        <InfoRow icon={gold(MapPin)}>
          {area ? `قرب ${area}` : 'نجيب اسم المنطقة…'}
          {!p.precise && <span className="mr-1.5 text-[11.5px] text-[#B9A590]">(موقع تقريبي)</span>}
        </InfoRow>
        {!p.isMe && myPoint && (
          <InfoRow icon={gold(Ruler)}>{distanceLabel(distanceMeters(myPoint, p))}</InfoRow>
        )}
        <InfoRow icon={gold(Clock)}>آخر تحديث {agoLabel(p.updatedAtMs)}</InfoRow>
      </div>

      {!p.isMe && (
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => onMessage(p.member)}
            className="flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-2xl bg-gradient-to-b from-[#F0CF7C] to-[#C99A3A] text-[13px] font-extrabold text-[#1A110B] active:scale-[0.97]"
          >
            <ChatCircleText weight="duotone" className="h-6 w-6" />
            رسالة خاصة
          </button>
          <button
            type="button"
            onClick={() => onCall(p.member)}
            className="flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-2xl border border-[#D4AF37]/35 bg-[#2B1D13] text-[13px] font-extrabold text-[#F3D98B] active:scale-[0.97]"
          >
            <Phone weight="duotone" color={GOLD} className="h-6 w-6" />
            اتصال
          </button>
          <button
            type="button"
            onClick={() => setPickNav((v) => !v)}
            aria-expanded={pickNav}
            className={`flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-2xl border text-[13px] font-extrabold text-[#F3D98B] active:scale-[0.97] ${
              pickNav ? 'border-[#D4AF37] bg-[#3A2717]' : 'border-[#D4AF37]/35 bg-[#2B1D13]'
            }`}
          >
            <NavigationArrow weight="duotone" color={GOLD} className="h-6 w-6 -scale-x-100" />
            {p.precise ? 'وديني له' : 'وديني للمنطقة'}
          </button>
        </div>
      )}
      {!p.isMe && pickNav && (
        <div className="chat-fade-in space-y-2 rounded-2xl border border-[#D4AF37]/25 bg-[#140C07] p-3">
          <p className="text-[12.5px] font-bold text-[#CDBA9C]">
            {p.precise ? 'وش تفتح فيه الطريق؟' : 'موقعه تقريبي: يوديك للمنطقة، والباقي اتصل عليه 📞'}
          </p>
          <div className="grid grid-cols-3 gap-2">
            {NAV_APPS.map((a) => (
              <a
                key={a.id}
                href={a.url(p.lat, p.lng)}
                target="_blank"
                rel="noreferrer"
                onClick={() => setPickNav(false)}
                className="flex min-h-[48px] items-center justify-center rounded-xl border border-[#D4AF37]/35 bg-[#2B1D13] px-1 text-center text-[13px] font-extrabold text-[#F3D98B] active:scale-[0.97]"
              >
                {a.label}
              </a>
            ))}
          </div>
        </div>
      )}
    </SheetShell>
  );
};

const MajlisSheet: React.FC<{
  people: MapPerson[];
  onClose: () => void;
  onPick: (p: MapPerson) => void;
}> = ({ people, onClose, onPick }) => {
  const c = people[0];
  const area = useAreaName(c?.lat, c?.lng);
  return (
    <SheetShell onClose={onClose}>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 font-display text-xl font-extrabold text-[#F3D98B]">
            <UsersThree weight="duotone" color={GOLD} className="h-6 w-6" />
            مجلس {toArabicDigits(people.length)}
          </h3>
          <p className="mt-0.5 truncate text-[12.5px] text-[#B9A590]">
            {area ? `قاعدين قرب ${area}` : 'قاعدين مع بعض'}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="سكّر"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl active:bg-white/5"
        >
          <X weight="duotone" color={GOLD} className="h-5 w-5" />
        </button>
      </div>
      <div className="space-y-1.5">
        {people.map((p) => {
          const st = getStatusMeta(p.member.statusLocation);
          return (
            <button
              key={p.uid}
              type="button"
              onClick={() => onPick(p)}
              className="flex w-full items-center gap-3 rounded-2xl border border-[#D4AF37]/15 bg-[#140C07] px-3 py-2.5 text-right active:bg-[#2B1D13]"
            >
              <FaceCircle
                uid={p.uid}
                avatarKey={p.member.avatarKey}
                name={p.member.displayName}
                size={42}
                offline={!p.online}
                borderClass={p.online ? 'border-[#D4AF37]' : 'border-[#6B6259]'}
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[14.5px] font-extrabold text-[#F7EFE4]">
                  {p.isMe ? 'أنا' : p.member.displayName}
                </p>
                <p className="flex items-center gap-1 text-[12px] text-[#B9A590]">
                  <StatusPhosphorIcon iconKey={st.iconKey} className="h-3.5 w-3.5" />
                  {st.label}
                </p>
              </div>
              {p.online && <span className="h-2.5 w-2.5 rounded-full bg-[#7FD49B]" />}
            </button>
          );
        })}
      </div>
    </SheetShell>
  );
};

/* ---------- Gathering banner ---------- */

const GatheringBanner: React.FC<{
  count: number;
  center: { lat: number; lng: number };
  onOpen: () => void;
}> = ({ count, center, onOpen }) => {
  const area = useAreaName(center.lat, center.lng);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="chat-pop-in pointer-events-auto flex w-full items-center gap-2.5 rounded-2xl border border-[#D4AF37]/50 bg-gradient-to-l from-[#5A1A12]/95 to-[#2B1D13]/95 px-3.5 py-2.5 text-right shadow-[0_8px_24px_rgba(0,0,0,0.6)] backdrop-blur-md"
    >
      <span className="min-w-0 flex-1 text-[13.5px] font-extrabold leading-snug text-[#FFF1D0]">
        {gatheringLabel(count, area)}
      </span>
      <span className="shrink-0 rounded-full bg-[#D4AF37] px-2.5 py-1 text-[11.5px] font-extrabold text-[#1A110B]">
        شوفهم
      </span>
    </button>
  );
};

/* ---------- The map screen ---------- */

const MapView: React.FC<{
  currentUid: string;
  members: Member[];
  /** "وينه على الخريطة": fly to this member and open his card. */
  focusRequest?: { uid: string; nonce: number } | null;
  onStartPrivateChat: (m: Member) => void;
  /** A location message to show (from the chat). */
  pinRequest?: MapPinRequest | null;
  /** "رجوع للمحادثة" after opening a location message. */
  onBackToChat?: () => void;
  onClearPin?: () => void;
}> = ({ currentUid, members, focusRequest, onStartPrivateChat, pinRequest = null, onBackToChat, onClearPin }) => {
  const names = useMemberNames();
  const loc = useLocationSharing();
  const [map, setMap] = useState<L.Map | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [selected, setSelected] = useState<string | null>(null);
  const [majlis, setMajlis] = useState<string[] | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const fittedRef = useRef<string | null>(null);
  const toastTimer = useRef(0);

  const showToast = (t: string) => {
    window.clearTimeout(toastTimer.current);
    setToast(t);
    toastTimer.current = window.setTimeout(() => setToast(null), 2600);
  };

  const myPoint = loc.myFix ? { lat: loc.myFix.lat, lng: loc.myFix.lng } : null;

  const people = useMemo<MapPerson[]>(() => {
    const out: MapPerson[] = [];
    for (const m of members) {
      if (m.approvalStatus !== 'approved') continue;
      const isMe = m.uid === currentUid;
      const d = loc.docs.get(m.uid);
      if (isMe && myPoint) {
        // My own live spot (only I see it unrounded).
        out.push({
          uid: m.uid,
          lat: myPoint.lat,
          lng: myPoint.lng,
          member: m,
          isMe,
          online: true,
          precise: loc.mode === 'precise',
          updatedAtMs: loc.myFix?.at ?? null,
        });
        continue;
      }
      if (!d?.location || d.locationMode === 'hidden') continue;
      out.push({
        uid: m.uid,
        lat: d.location.lat,
        lng: d.location.lng,
        member: m,
        isMe,
        online: isMe || m.presence === 'online',
        precise: d.location.mode === 'precise',
        updatedAtMs: tsToMs(d.location.updatedAt),
      });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [members, loc.docs, currentUid, myPoint?.lat, myPoint?.lng, loc.mode, loc.myFix?.at]);

  const visible = useMemo(() => {
    if (filter === 'online') return people.filter((p) => p.isMe || p.online);
    if (filter === 'near') {
      if (!myPoint) return people.filter((p) => p.isMe);
      return people.filter((p) => p.isMe || distanceMeters(myPoint, p) <= NEAR_ME_RADIUS_M);
    }
    return people;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [people, filter, myPoint?.lat, myPoint?.lng]);

  const groups = useMemo(() => groupByDistance(visible, MAJLIS_RADIUS_M), [visible]);

  const focusedRef = useRef(0);
  useEffect(() => {
    if (!map || !focusRequest || focusedRef.current === focusRequest.nonce) return;
    const p = people.find((x) => x.uid === focusRequest.uid);
    if (!p) return;
    focusedRef.current = focusRequest.nonce;
    userMovedRef.current = true;
    setFilter('all');
    map.flyTo([p.lat, p.lng], 15, { duration: 0.8 });
    setSelected(p.uid);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, focusRequest, people]);

  const pinnedRef = useRef(0);
  useEffect(() => {
    if (!map || !pinRequest || pinnedRef.current === pinRequest.nonce) return;
    pinnedRef.current = pinRequest.nonce;
    userMovedRef.current = true;
    setSelected(null);
    setMajlis(null);
    map.flyTo([pinRequest.lat, pinRequest.lng], 16, { duration: 0.8 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, pinRequest]);
  const pinName = useAreaName(pinRequest && !pinRequest.placeName ? pinRequest.lat : undefined, pinRequest && !pinRequest.placeName ? pinRequest.lng : undefined);

  // Fit everyone in view on open (and as people load in, until the member moves the map
  // himself), and again whenever the filter changes.
  const userMovedRef = useRef(false);
  useEffect(() => {
    if (!map) return;
    const el = map.getContainer();
    const mark = () => (userMovedRef.current = true);
    el.addEventListener('pointerdown', mark);
    el.addEventListener('wheel', mark, { passive: true });
    return () => {
      el.removeEventListener('pointerdown', mark);
      el.removeEventListener('wheel', mark);
    };
  }, [map]);

  const visibleKey = visible.map((p) => p.uid).sort().join('|');
  useEffect(() => {
    if (!map || visible.length === 0) return;
    const key = `${filter}#${visibleKey}`;
    if (fittedRef.current === key) return;
    if (pinRequest) {
      // Showing a location message: don't pull the map away from it.
      fittedRef.current = key;
      return;
    }
    const first = fittedRef.current === null;
    const filterChanged = !first && !fittedRef.current!.startsWith(`${filter}#`);
    if (!first && !filterChanged && userMovedRef.current) return;
    fittedRef.current = key;
    fitTo(map, visible, !first);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, visibleKey, filter]);

  const byUid = useMemo(() => new Map(people.map((p) => [p.uid, p])), [people]);
  const selectedPerson = selected ? byUid.get(selected) ?? null : null;
  const majlisPeople = majlis ? majlis.map((u) => byUid.get(u)).filter(Boolean) as MapPerson[] : [];

  const openMajlis = (g: MapPerson[]) => {
    if (map) fitTo(map, g);
    setMajlis(g.map((p) => p.uid));
  };

  const handleCall = async (m: Member) => {
    try {
      const snap = await getDoc(doc(db, 'memberPrivate', m.uid));
      const phone = snap.exists() ? String(snap.data().phone || '') : '';
      if (!phone) {
        showToast('رقم جواله مو مسجّل');
        return;
      }
      window.location.href = `tel:${phone.replace(/[^\d+]/g, '')}`;
    } catch {
      showToast('رقم جواله مو متاح لك، راسله خاص');
    }
  };

  const whereAmI = async () => {
    if (loc.permission === 'denied' || loc.permission === 'unsupported') {
      loc.requestLocation();
      return;
    }
    if (loc.myFix && map) map.flyTo([loc.myFix.lat, loc.myFix.lng], 15, { duration: 0.8 });
    setLocating(true);
    const fix = await loc.locateNow();
    setLocating(false);
    if (fix && map) map.flyTo([fix.lat, fix.lng], 15, { duration: 0.8 });
    else if (!fix) loc.requestLocation();
  };

  const pickFilter = (f: Filter) => {
    if (f === 'near' && !myPoint) {
      showToast('نبي موقعك أول عشان نعرف مين قريب منك');
      loc.requestLocation();
    }
    setFilter(f);
  };

  const gathering = loc.gatherings[0];

  // What to tell the member about his own location.
  let hint: React.ReactNode = null;
  if (loc.permission === 'denied') {
    hint = (
      <>
        <b className="text-[#F3D98B]">الموقع مقفل عن التطبيق.</b> افتح إعدادات جوالك ثم المتصفح (أو الإمارة)
        ثم الموقع وخلّه «أثناء الاستخدام» عشان يشوفك الربع.
      </>
    );
  } else if (loc.permission === 'unsupported') {
    hint = 'جهازك ما يدعم تحديد الموقع، بس تقدر تشوف الربع.';
  } else if (loc.mode === 'hidden') {
    hint = (
      <span className="flex items-center gap-1.5">
        <EyeSlash weight="duotone" color={GOLD} className="h-4 w-4 shrink-0" />
        أنت مخفي عن الربع
        {loc.hiddenUntilMs ? ` لين ${new Date(loc.hiddenUntilMs).toLocaleTimeString('ar-SA', { hour: 'numeric', minute: '2-digit' })}` : ''}،
        غيّرها من «حسابي».
      </span>
    );
  } else if (!loc.myFix) {
    hint = (
      <button type="button" onClick={loc.requestLocation} className="flex w-full items-center gap-2 text-right">
        <MapPinLine weight="duotone" color={GOLD} className="h-5 w-5 shrink-0" />
        <span className="flex-1">
          <b className="text-[#F3D98B]">بيّن نفسك للربع:</b> اضغط هنا وخلّنا نعرف موقعك.
        </span>
      </button>
    );
  }

  const chips: { id: Filter; label: string }[] = [
    { id: 'all', label: 'الكل' },
    { id: 'near', label: 'اللي قريبين مني' },
    { id: 'online', label: 'الأونلاين' },
  ];

  return (
    <div
      dir="rtl"
      className="fixed inset-x-0 top-0 z-10 bg-[#0E0A07]"
      style={{ bottom: 'calc(3.5rem + env(safe-area-inset-bottom))', fontFamily: FONT }}
    >
      <MapContainer
        center={DEFAULT_CENTER}
        zoom={DEFAULT_ZOOM}
        minZoom={3}
        maxZoom={TILE_MAX_ZOOM}
        zoomControl={false}
        worldCopyJump
        className="alemara-map h-full w-full"
      >
        <TileLayer
          url={TILE_URL}
          attribution={TILE_ATTRIBUTION}
          maxZoom={TILE_MAX_ZOOM}
          updateWhenIdle
          keepBuffer={1}
          className="alemara-tiles"
        />
        <MapHandle onReady={setMap} />
        <ZoomGlideGuard />
        {groups.map((g) =>
          g.length === 1 ? (
            <ReactMarker
              key={g[0].uid}
              lat={g[0].lat}
              lng={g[0].lng}
              zIndexOffset={g[0].isMe ? 1000 : g[0].online ? 500 : 0}
              onClick={() => setSelected(g[0].uid)}
            >
              <PersonMarker p={g[0]} />
            </ReactMarker>
          ) : (
            <ReactMarker
              key={`majlis:${g.map((p) => p.uid).sort().join('|')}`}
              lat={g.reduce((s, p) => s + p.lat, 0) / g.length}
              lng={g.reduce((s, p) => s + p.lng, 0) / g.length}
              zIndexOffset={800}
              onClick={() => openMajlis(g)}
            >
              <MajlisMarker people={g} />
            </ReactMarker>
          )
        )}
        {pinRequest && (
          <ReactMarker
            key={`pin:${pinRequest.nonce}`}
            lat={pinRequest.lat}
            lng={pinRequest.lng}
            zIndexOffset={2000}
            onClick={() => map?.flyTo([pinRequest.lat, pinRequest.lng], Math.max(map.getZoom(), 16), { duration: 0.5 })}
          >
            <MessagePinMarker pin={pinRequest} />
          </ReactMarker>
        )}
      </MapContainer>

      {/* Top: filters + "وين أنا" */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-[1000] bg-gradient-to-b from-[#0E0A07]/85 via-[#0E0A07]/40 to-transparent px-3 pb-6 pt-[calc(env(safe-area-inset-top)+10px)]">
        <div className="flex items-center gap-2">
          <div className="pointer-events-auto flex min-w-0 flex-1 gap-1.5 overflow-x-auto [scrollbar-width:none]">
            {chips.map((c) => {
              const active = filter === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => pickFilter(c.id)}
                  className={`h-9 shrink-0 whitespace-nowrap rounded-full border px-3.5 text-[13px] font-extrabold shadow-[0_4px_12px_rgba(0,0,0,0.5)] transition-colors ${
                    active
                      ? 'border-[#D4AF37] bg-gradient-to-b from-[#F0CF7C] to-[#C99A3A] text-[#1A110B]'
                      : 'border-[#D4AF37]/30 bg-[#1E130C]/90 text-[#F3D98B] backdrop-blur-md'
                  }`}
                >
                  {c.label}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={whereAmI}
            aria-label="وين أنا"
            className="pointer-events-auto flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-[#D4AF37]/50 bg-[#1E130C]/95 shadow-[0_6px_16px_rgba(0,0,0,0.6)] backdrop-blur-md active:scale-95"
          >
            <Crosshair
              weight="duotone"
              color={GOLD}
              className={`h-6 w-6 ${locating ? 'animate-spin [animation-duration:1.6s]' : ''}`}
            />
          </button>
        </div>

        {gathering && (
          <div className="mt-2.5">
            <GatheringBanner
              count={gathering.uids.length}
              center={gathering.center}
              onOpen={() => {
                const g = gathering.uids.map((u) => byUid.get(u)).filter(Boolean) as MapPerson[];
                if (g.length) openMajlis(g);
              }}
            />
          </div>
        )}
      </div>

      {/* Empty state */}
      {visible.length === 0 && !pinRequest && (
        <div className="pointer-events-none absolute inset-x-0 top-1/2 z-[1000] flex -translate-y-1/2 justify-center px-8">
          <div className="rounded-2xl border border-[#D4AF37]/25 bg-[#1E130C]/92 px-5 py-4 text-center shadow-xl backdrop-blur-md">
            <MapPin weight="duotone" color={GOLD} className="mx-auto h-8 w-8" />
            <p className="mt-1.5 text-[14px] font-extrabold text-[#F3D98B]">
              {filter === 'online'
                ? 'ما أحد أونلاين على الخريطة الحين'
                : filter === 'near'
                  ? 'ما أحد قريب منك الحين'
                  : 'ما أحد شارك موقعه للحين'}
            </p>
          </div>
        </div>
      )}

      {/* Bottom: my location state */}
      <div className="pointer-events-none absolute inset-x-3 bottom-6 z-[1000] space-y-2">
        {pinRequest && (
          <div className="chat-pop-in pointer-events-auto rounded-2xl border border-[#D4AF37]/35 bg-[#1E130C]/95 p-3 shadow-[0_8px_24px_rgba(0,0,0,0.6)] backdrop-blur-md">
            <div className="flex items-center gap-2">
              <FaceCircle uid={pinRequest.senderUid} avatarKey={pinRequest.senderAvatarKey || ''} name={names.getFirstName(pinRequest.senderUid, pinRequest.senderName)} size={34} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13.5px] font-extrabold text-[#F3D98B]">موقع من {names.getFirstName(pinRequest.senderUid, pinRequest.senderName)}</p>
                <p className="truncate text-[12px] font-bold text-[#B9A590]">{pinRequest.placeName || pinName || 'نجيب اسم المنطقة…'}</p>
              </div>
              <button
                type="button"
                onClick={onClearPin}
                aria-label="شيل الدبوس"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#B9A68A]"
              >
                <X weight="bold" className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-2.5 flex gap-2">
              {onBackToChat && (
                <button
                  type="button"
                  onClick={onBackToChat}
                  className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-full bg-gradient-to-b from-[#F0CF7C] to-[#C99A3A] text-[13px] font-extrabold text-[#1A110B] active:scale-95"
                >
                  <ArrowRight weight="bold" className="h-4 w-4" />
                  رجوع للمحادثة
                </button>
              )}
              <NativeMapsButton lat={pinRequest.lat} lng={pinRequest.lng} label={pinRequest.placeName || pinName} className="h-10 flex-1" />
            </div>
          </div>
        )}
        {hint && !pinRequest && (
          <div className="pointer-events-auto rounded-2xl border border-[#D4AF37]/30 bg-[#1E130C]/95 px-3.5 py-3 text-[12.5px] leading-relaxed text-[#E9DCC6] shadow-[0_8px_24px_rgba(0,0,0,0.6)] backdrop-blur-md">
            {hint}
          </div>
        )}
        <p className="mx-auto w-fit rounded-full bg-black/55 px-3 py-1 text-[11px] font-bold text-[#B9A590] backdrop-blur-sm">
          موقعك يتحدث بس وأنت فاتح التطبيق
        </p>
      </div>

      {toast && (
        <div className="chat-pop-in pointer-events-none absolute inset-x-0 top-1/3 z-[1000] flex justify-center px-6">
          <span className="rounded-full bg-black/85 px-4 py-2 text-[13px] font-bold text-[#F3D98B] shadow-xl">
            {toast}
          </span>
        </div>
      )}

      {selectedPerson && (
        <MemberSheet
          p={selectedPerson}
          myPoint={myPoint}
          onClose={() => setSelected(null)}
          onMessage={(m) => {
            setSelected(null);
            onStartPrivateChat(m);
          }}
          onCall={handleCall}
        />
      )}

      {majlis && majlisPeople.length > 0 && !selectedPerson && (
        <MajlisSheet
          people={majlisPeople}
          onClose={() => setMajlis(null)}
          onPick={(p) => {
            setMajlis(null);
            setSelected(p.uid);
          }}
        />
      )}
    </div>
  );
};

export default MapView;
