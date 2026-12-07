/**
 * Location sharing for approved members, mounted once in App:
 * - subscribes to everyone's current spot (users/{uid}.location)
 * - updates my spot on open, every 3 minutes while the app is open, and on return to the app
 * - privacy modes: دقيق / تقريبي (rounded to 2 decimals before saving) / مخفي / مخفي مؤقتاً
 * - auto status from home / work saved on this device (بالبيت / بالدوام / بالطريق)
 * - "gatherings": 3+ members within 150 m for 10+ minutes
 */
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  collection,
  deleteField,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { HandWaving, MapPinLine, ShieldCheck, Clock, EyeSlash } from '@phosphor-icons/react';
import { db } from '../firebaseConfig';
import { CanonicalStatusLocation, Member, normalizeStatusLocation } from '../types/diwaniya';
import {
  HOME_ANCHOR_KEY,
  WORK_ANCHOR_KEY,
  haversineMeters,
  readLocalAnchor,
} from './locationPrivacy';
import {
  DEFAULT_LOCATION_MODE,
  GATHERING_FRESH_MS,
  GATHERING_MIN_MEMBERS,
  GATHERING_MIN_MS,
  LocationMode,
  MAJLIS_RADIUS_M,
  SharedMode,
  UserLocationDoc,
  cachedAreaName,
  centerOf,
  fetchAreaName,
  groupByDistance,
  roundApprox,
  tsToMs,
} from './memberLocations';
import { SHEET_PANEL, SheetPortal } from '../components/SheetPortal';

const UPDATE_EVERY_MS = 3 * 60 * 1000;
const MIN_WRITE_GAP_MS = 60 * 1000;
/** Every write is read on every member's phone: write only after a real move, or now and then. */
const MIN_MOVE_M = 100;
const KEEPALIVE_MS = 10 * 60 * 1000;
const AUTO_STATUS_RADIUS_M = 200;
const ON_THE_ROAD_MPS = 20 / 3.6; // 20 km/h
const MANUAL_STATUS_HOLD_MS = 60 * 60 * 1000;

const localKey = (uid: string, name: string) => `alemara:${uid}:${name}`;
const readLocal = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const writeLocal = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    // ignore
  }
};

/** Called when the member picks a status by hand: auto status leaves it alone for an hour. */
export function markManualStatus(uid: string) {
  writeLocal(localKey(uid, 'manualStatusAt'), String(Date.now()));
}

export type GeoPermission = 'unknown' | 'prompt' | 'granted' | 'denied' | 'unsupported';

export interface MyFix {
  lat: number;
  lng: number;
  accuracy: number;
  at: number;
}

export interface Gathering {
  key: string;
  uids: string[];
  center: { lat: number; lng: number };
  sinceMs: number;
}

interface LocationSharingValue {
  enabled: boolean;
  /** Everyone's location docs by uid (only approved members can read them). */
  docs: Map<string, UserLocationDoc>;
  mode: LocationMode;
  hiddenUntilMs: number;
  /** Mode to return to after a temporary hide. */
  modeBeforeHidden: SharedMode;
  permission: GeoPermission;
  myFix: MyFix | null;
  gatherings: Gathering[];
  busy: boolean;
  setMode: (mode: LocationMode) => Promise<void>;
  hideFor: (hours: number) => Promise<void>;
  /** Ask for the location (our explanation first, the first time). */
  requestLocation: () => void;
  /** One-off fix now (e.g. the "وين أنا" button). Resolves null when not allowed. */
  locateNow: () => Promise<MyFix | null>;
}

const noop = async () => {};
const LocationSharingContext = createContext<LocationSharingValue>({
  enabled: false,
  docs: new Map(),
  mode: DEFAULT_LOCATION_MODE,
  hiddenUntilMs: 0,
  modeBeforeHidden: 'approx',
  permission: 'unknown',
  myFix: null,
  gatherings: [],
  busy: false,
  setMode: noop,
  hideFor: noop,
  requestLocation: () => {},
  locateNow: async () => null,
});

export const useLocationSharing = () => useContext(LocationSharingContext);

/** Arabic area name for a point, fetched once and cached. */
export function useAreaName(lat?: number, lng?: number): string | null {
  const [name, setName] = useState<string | null>(() =>
    lat != null && lng != null ? cachedAreaName(lat, lng) ?? null : null
  );
  useEffect(() => {
    if (lat == null || lng == null) {
      setName(null);
      return;
    }
    let alive = true;
    setName(cachedAreaName(lat, lng) ?? null);
    fetchAreaName(lat, lng).then((n) => alive && n && setName(n));
    return () => {
      alive = false;
    };
  }, [lat, lng]);
  return name;
}

const getPosition = (highAccuracy: boolean) =>
  new Promise<GeolocationPosition>((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: highAccuracy,
      timeout: highAccuracy ? 20000 : 12000,
      maximumAge: 60000,
    });
  });

export const LocationSharingProvider: React.FC<{
  uid: string | null;
  /** Approved member (guests never share or see locations). */
  enabled: boolean;
  members: Member[];
  myStatus?: string | null;
  /** The first-time explanation may only pop up once the splash has gone. */
  promptReady: boolean;
  children: React.ReactNode;
}> = ({ uid, enabled, members, myStatus, promptReady, children }) => {
  const [docs, setDocs] = useState<Map<string, UserLocationDoc>>(new Map());
  const [permission, setPermission] = useState<GeoPermission>(() =>
    typeof navigator !== 'undefined' && navigator.geolocation ? 'unknown' : 'unsupported'
  );
  const [myFix, setMyFix] = useState<MyFix | null>(null);
  const [explainOpen, setExplainOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [explained, setExplained] = useState<string | null>(() =>
    uid ? readLocal(localKey(uid, 'locExplained')) : null
  );
  const [nowMs, setNowMs] = useState(() => Date.now());

  const lastWriteRef = useRef(0);

  const lastWrittenRef = useRef<{ lat: number; lng: number } | null>(null);
  const lastFixRef = useRef<MyFix | null>(null);
  const lastTickRef = useRef(0);
  const myStatusRef = useRef(myStatus);
  myStatusRef.current = myStatus;

  useEffect(() => {
    setExplained(uid ? readLocal(localKey(uid, 'locExplained')) : null);
  }, [uid]);

  const myDoc = uid ? docs.get(uid) : undefined;
  const mode: LocationMode = myDoc?.locationMode ?? DEFAULT_LOCATION_MODE;
  const hiddenUntilMs = mode === 'hidden' ? myDoc?.hiddenUntilMs ?? 0 : 0;
  const modeRef = useRef(mode);
  modeRef.current = mode;

  // Everyone's spots.
  useEffect(() => {
    if (!enabled || !uid) {
      setDocs(new Map());
      return;
    }
    return onSnapshot(
      query(collection(db, 'users'), limit(50)),
      (snap) => {
        const next = new Map<string, UserLocationDoc>();
        snap.docs.forEach((d) => next.set(d.id, { ...(d.data() as UserLocationDoc), uid: d.id }));
        setDocs(next);
      },
      () => {
        // Rules not deployed yet / no access: the map just stays empty.
      }
    );
  }, [enabled, uid]);

  // Browser permission state (where the Permissions API exists).
  useEffect(() => {
    if (!enabled || permission === 'unsupported') return;
    let status: PermissionStatus | null = null;
    const sync = () => status && setPermission(status.state as GeoPermission);
    navigator.permissions
      ?.query({ name: 'geolocation' as PermissionName })
      .then((s) => {
        status = s;
        sync();
        s.addEventListener?.('change', sync);
      })
      .catch(() => {});
    return () => status?.removeEventListener?.('change', sync);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);

  const writeDoc = useCallback(
    (data: Record<string, unknown>) => {
      if (!uid) return Promise.resolve();
      return setDoc(
        doc(db, 'users', uid),
        { uid, ...data, updatedAt: serverTimestamp() },
        { merge: true }
      );
    },
    [uid]
  );

  const sharedPoint = (fix: MyFix, m: SharedMode) =>
    m === 'precise'
      ? { lat: fix.lat, lng: fix.lng }
      : { lat: roundApprox(fix.lat), lng: roundApprox(fix.lng) };

  const autoStatus = useCallback(
    (fix: MyFix, speedMps: number | null) => {
      if (!uid) return;
      const manualAt = Number(readLocal(localKey(uid, 'manualStatusAt')) || 0);
      if (Date.now() - manualAt < MANUAL_STATUS_HOLD_MS) return;
      let next: CanonicalStatusLocation | null = null;
      const home = readLocalAnchor(HOME_ANCHOR_KEY);
      const work = readLocalAnchor(WORK_ANCHOR_KEY);
      if (speedMps != null && speedMps > ON_THE_ROAD_MPS) next = 'بالطريق';
      else if (home && haversineMeters(fix, home) <= AUTO_STATUS_RADIUS_M) next = 'بالبيت';
      else if (work && haversineMeters(fix, work) <= AUTO_STATUS_RADIUS_M) next = 'بالدوام';
      if (!next || normalizeStatusLocation(myStatusRef.current) === next) return;
      updateDoc(doc(db, 'members', uid), {
        statusLocation: next,
        lastSeen: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    },
    [uid]
  );

  const handleFix = useCallback(
    (pos: GeolocationPosition, force = false): MyFix => {
      const fix: MyFix = {
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracy: pos.coords.accuracy,
        at: pos.timestamp || Date.now(),
      };
      // Speed: what the phone reports, else distance / time since the last fix.
      let speed: number | null =
        pos.coords.speed != null && !Number.isNaN(pos.coords.speed) ? pos.coords.speed : null;
      const prev = lastFixRef.current;
      if (speed == null && prev) {
        const dt = (fix.at - prev.at) / 1000;
        if (dt >= 20 && dt <= 15 * 60) speed = haversineMeters(prev, fix) / dt;
      }
      lastFixRef.current = fix;
      setMyFix(fix);
      setPermission('granted');

      const m = modeRef.current;
      const since = Date.now() - lastWriteRef.current;
      const last = lastWrittenRef.current;
      const moved = !last || haversineMeters(last, fix) >= MIN_MOVE_M;
      if (m !== 'hidden' && (force || (since >= MIN_WRITE_GAP_MS && (moved || since >= KEEPALIVE_MS)))) {
        lastWriteRef.current = Date.now();
        lastWrittenRef.current = fix;
        const p = sharedPoint(fix, m);
        writeDoc({
          locationMode: m,
          location: { lat: p.lat, lng: p.lng, updatedAt: serverTimestamp(), mode: m },
        }).catch(() => {});
      }
      autoStatus(fix, speed);
      return fix;
    },
    [writeDoc, autoStatus]
  );

  const onGeoError = (err: GeolocationPositionError) => {
    if (err.code === err.PERMISSION_DENIED) setPermission('denied');
  };

  const locateNow = useCallback(async (): Promise<MyFix | null> => {
    if (permission === 'unsupported') return null;
    try {
      const pos = await getPosition(modeRef.current === 'precise');
      return handleFix(pos, true);
    } catch (e) {
      onGeoError(e as GeolocationPositionError);
      return null;
    }
  }, [permission, handleFix]);

  const canTrack =
    enabled &&
    !!uid &&
    mode !== 'hidden' &&
    (permission === 'granted' ||
      ((permission === 'unknown' || permission === 'prompt') && explained === 'yes'));

  // Periodic updates while the app is open.
  useEffect(() => {
    if (!canTrack) return;
    const tick = () => {
      if (document.visibilityState === 'hidden') return;
      if (Date.now() - lastTickRef.current < MIN_WRITE_GAP_MS) return;
      lastTickRef.current = Date.now();
      getPosition(modeRef.current === 'precise').then((p) => handleFix(p), onGeoError);
    };
    tick();
    const id = window.setInterval(tick, UPDATE_EVERY_MS);
    const onVis = () => document.visibilityState === 'visible' && tick();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [canTrack, mode, handleFix]);

  // First time: our own explanation before the phone asks.
  useEffect(() => {
    if (!enabled || !uid || !promptReady || mode === 'hidden') return;
    if (explained) return;
    if (permission === 'prompt' || permission === 'unknown') setExplainOpen(true);
  }, [enabled, uid, promptReady, mode, permission, explained]);

  const acceptExplain = () => {
    if (!uid) return;
    writeLocal(localKey(uid, 'locExplained'), 'yes');
    setExplained('yes');
    setExplainOpen(false);
    lastTickRef.current = Date.now();
    locateNow();
  };
  const laterExplain = () => {
    if (uid) writeLocal(localKey(uid, 'locExplained'), 'later');
    setExplained('later');
    setExplainOpen(false);
  };

  const requestLocation = useCallback(() => {
    if (permission === 'granted') {
      locateNow();
      return;
    }
    setExplainOpen(true);
  }, [permission, locateNow]);

  const setMode = useCallback(
    async (next: LocationMode) => {
      if (!uid) return;
      setBusy(true);
      try {
        if (next === 'hidden') {
          await writeDoc({
            locationMode: 'hidden',
            location: deleteField(),
            hiddenUntilMs: deleteField(),
            modeBeforeHidden: deleteField(),
          });
        } else {
          const fix = lastFixRef.current;
          const p = fix ? sharedPoint(fix, next) : null;
          await writeDoc({
            locationMode: next,
            hiddenUntilMs: deleteField(),
            modeBeforeHidden: deleteField(),
            // Never leave a precise point behind after switching to تقريبي.
            location: p
              ? { lat: p.lat, lng: p.lng, updatedAt: serverTimestamp(), mode: next }
              : deleteField(),
          });
          if (fix) lastWriteRef.current = Date.now();
        }
      } finally {
        setBusy(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [uid, writeDoc]
  );

  const hideFor = useCallback(
    async (hours: number) => {
      if (!uid) return;
      const back: SharedMode =
        mode === 'hidden' ? myDoc?.modeBeforeHidden ?? 'approx' : mode;
      setBusy(true);
      try {
        await writeDoc({
          locationMode: 'hidden',
          location: deleteField(),
          hiddenUntilMs: Date.now() + hours * 3600 * 1000,
          modeBeforeHidden: back,
        });
      } finally {
        setBusy(false);
      }
    },
    [uid, mode, myDoc, writeDoc]
  );

  // Temporary hide ends → back to the previous mode.
  useEffect(() => {
    if (mode !== 'hidden' || !hiddenUntilMs) return;
    const back = myDoc?.modeBeforeHidden ?? 'approx';
    const left = hiddenUntilMs - Date.now();
    if (left <= 0) {
      setMode(back).then(() => locateNow());
      return;
    }
    const id = window.setTimeout(
      () => setMode(back).then(() => locateNow()),
      Math.min(left + 500, 2 ** 31 - 1)
    );
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, hiddenUntilMs]);

  // Minute clock for the gathering timer.
  useEffect(() => {
    if (!enabled) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 60 * 1000);
    return () => window.clearInterval(id);
  }, [enabled]);

  // Gatherings: precise, fresh spots only (rounded spots can't tell 150 m apart).
  const gatherings = useMemo<Gathering[]>(() => {
    if (!enabled || !uid) return [];
    const approved = new Set(
      members.filter((m) => m.approvalStatus === 'approved').map((m) => m.uid)
    );
    const pts: { uid: string; lat: number; lng: number }[] = [];
    docs.forEach((d) => {
      const loc = d.location;
      if (!loc || d.locationMode !== 'precise' || loc.mode !== 'precise') return;
      if (!approved.has(d.uid)) return;
      const at = tsToMs(loc.updatedAt);
      if (at == null || nowMs - at > GATHERING_FRESH_MS) return;
      pts.push({ uid: d.uid, lat: loc.lat, lng: loc.lng });
    });
    const groups = groupByDistance(pts, MAJLIS_RADIUS_M).filter(
      (g) => g.length >= GATHERING_MIN_MEMBERS
    );

    // When did this group first get together? Remembered on this device.
    const storeKey = localKey(uid, 'gatherSeen');
    let seen: { uids: string[]; first: number; last: number }[] = [];
    try {
      seen = JSON.parse(readLocal(storeKey) || '[]');
    } catch {
      seen = [];
    }
    seen = seen.filter((s) => nowMs - s.last < 20 * 60 * 1000);
    const out: Gathering[] = [];
    for (const g of groups) {
      const uids = g.map((p) => p.uid).sort();
      const match = seen.find(
        (s) => s.uids.filter((u) => uids.includes(u)).length >= GATHERING_MIN_MEMBERS
      );
      if (match) {
        match.uids = uids;
        match.last = nowMs;
      } else {
        seen.push({ uids, first: nowMs, last: nowMs });
      }
      const first = match ? match.first : nowMs;
      if (nowMs - first >= GATHERING_MIN_MS) {
        out.push({ key: uids.join('|'), uids, center: centerOf(g), sinceMs: first });
      }
    }
    writeLocal(storeKey, JSON.stringify(seen));
    return out;
  }, [enabled, uid, docs, members, nowMs]);

  const value = useMemo<LocationSharingValue>(
    () => ({
      enabled,
      docs,
      mode,
      hiddenUntilMs,
      modeBeforeHidden: myDoc?.modeBeforeHidden ?? 'approx',
      permission,
      myFix,
      gatherings,
      busy,
      setMode,
      hideFor,
      requestLocation,
      locateNow,
    }),
    [enabled, docs, mode, hiddenUntilMs, myDoc?.modeBeforeHidden, permission, myFix, gatherings, busy, setMode, hideFor, requestLocation, locateNow]
  );

  return (
    <LocationSharingContext.Provider value={value}>
      {children}
      {explainOpen && enabled && (
        <LocationExplainSheet
          denied={permission === 'denied'}
          onAccept={acceptExplain}
          onLater={laterExplain}
        />
      )}
    </LocationSharingContext.Provider>
  );
};

/** Our explanation, shown before the phone's own permission question. */
const LocationExplainSheet: React.FC<{
  denied: boolean;
  onAccept: () => void;
  onLater: () => void;
}> = ({ denied, onAccept, onLater }) => (
  <SheetPortal>
    <div
      dir="rtl"
      className="chat-fade-in fixed inset-0 z-[60] flex items-end justify-center bg-black/75 backdrop-blur-sm sm:items-center sm:p-4"
      style={{ fontFamily: "'Tajawal', 'Cairo', sans-serif" }}
      onClick={onLater}
    >
      <div
        className={`w-full space-y-4 rounded-t-3xl border border-[#D4AF37]/35 bg-[#1E130C] p-5 shadow-2xl sm:max-w-md sm:rounded-3xl ${SHEET_PANEL}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto h-1.5 w-10 rounded-full bg-[#D4AF37]/30 sm:hidden" />
        <div className="flex flex-col items-center gap-2 text-center">
          <span className="flex h-16 w-16 items-center justify-center rounded-full border border-[#D4AF37]/40 bg-[#D4AF37]/10">
            <MapPinLine weight="duotone" className="h-8 w-8 text-[#D4AF37]" />
          </span>
          <h3 className="font-display text-xl font-extrabold text-[#F3D98B]">
            خلّ الربع يشوفونك على الخريطة
          </h3>
          <p className="text-[13.5px] leading-relaxed text-[#E9DCC6]">
            عشان يشوفك الربع على الخريطة ويدرون وين أنت وتتلاقون، نحتاج نعرف موقعك. بيطلع لك سؤال من
            الجوال، اختر «السماح».
          </p>
        </div>

        {denied ? (
          <p className="rounded-2xl border border-[#D4AF37]/25 bg-[#140C07] p-3 text-[12.5px] leading-relaxed text-[#E9DCC6]">
            الموقع مقفل عن التطبيق. افتح إعدادات جوالك، ثم المتصفح (أو تطبيق الإمارة)، ثم الموقع، وخلّه
            «أثناء الاستخدام»، وبعدين ارجع هنا.
          </p>
        ) : (
          <ul className="space-y-2.5 rounded-2xl border border-[#D4AF37]/20 bg-[#140C07] p-3.5 text-[12.5px] leading-relaxed text-[#E9DCC6]">
            <li className="flex items-start gap-2.5">
              <ShieldCheck weight="duotone" className="mt-0.5 h-5 w-5 shrink-0 text-[#D4AF37]" />
              <span>
                على طول يكون <b className="text-[#F3D98B]">تقريبي</b>: نبين حارتك بس مو بيتك بالضبط، وتقدر
                تغيّره من «حسابي».
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <Clock weight="duotone" className="mt-0.5 h-5 w-5 shrink-0 text-[#D4AF37]" />
              <span>موقعك يتحدث بس وأنت فاتح التطبيق، وما نحفظ وين رحت ولا وين جيت، بس آخر مكان.</span>
            </li>
            <li className="flex items-start gap-2.5">
              <EyeSlash weight="duotone" className="mt-0.5 h-5 w-5 shrink-0 text-[#D4AF37]" />
              <span>تقدر تخفي نفسك متى ما بغيت، دايم أو لساعات.</span>
            </li>
          </ul>
        )}

        <div className="flex gap-2">
          <button
            type="button"
            onClick={onAccept}
            className="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-2xl bg-gradient-to-l from-[#F0CF7C] to-[#C99A3A] text-[15px] font-extrabold text-[#1A110B] active:scale-[0.98]"
          >
            <HandWaving weight="duotone" className="h-5 w-5" />
            {denied ? 'جرّب مرة ثانية' : 'تمام، سمّ'}
          </button>
          <button
            type="button"
            onClick={onLater}
            className="min-h-[48px] rounded-2xl border border-[#D4AF37]/30 px-5 text-[14px] font-bold text-[#B9A590] active:bg-white/5"
          >
            مو الحين
          </button>
        </div>
      </div>
    </div>
  </SheetPortal>
);
