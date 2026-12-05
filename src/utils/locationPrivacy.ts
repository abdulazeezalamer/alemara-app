import { CanonicalStatusLocation } from '../types/diwaniya';

interface LocalAnchor {
  lat: number;
  lng: number;
}

const HOME_ANCHOR_KEY = 'al_imara_local_home_anchor';
const WORK_ANCHOR_KEY = 'al_imara_local_work_anchor';
const LOCATION_OPT_IN_KEY = 'al_imara_location_asked_once';

function haversineMeters(a: LocalAnchor, b: LocalAnchor): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sin1 = Math.sin(dLat / 2);
  const sin2 = Math.sin(dLng / 2);
  const calc =
    sin1 * sin1 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sin2 * sin2;
  return 2 * R * Math.atan2(Math.sqrt(calc), Math.sqrt(1 - calc));
}

function readLocalAnchor(key: string): LocalAnchor | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LocalAnchor;
    if (typeof parsed.lat === 'number' && typeof parsed.lng === 'number') {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function hasLocalHomeAnchor(): boolean {
  return readLocalAnchor(HOME_ANCHOR_KEY) !== null;
}

export function hasLocalWorkAnchor(): boolean {
  return readLocalAnchor(WORK_ANCHOR_KEY) !== null;
}

export function hasAskedLocationOnce(): boolean {
  try {
    return localStorage.getItem(LOCATION_OPT_IN_KEY) !== null;
  } catch {
    return false;
  }
}

export function isLocationAutoEnabled(): boolean {
  try {
    return localStorage.getItem(LOCATION_OPT_IN_KEY) === 'granted';
  } catch {
    return false;
  }
}

export function markLocationAsked(granted: boolean): void {
  try {
    localStorage.setItem(LOCATION_OPT_IN_KEY, granted ? 'granted' : 'declined');
  } catch {
    // Ignore storage errors
  }
}

/**
 * Computes approximate Arabic status strictly on-device.
 * NEVER persists, logs, or transmits exact coordinates or street addresses.
 */
export function resolveApproximateStatus(): Promise<CanonicalStatusLocation | null> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const current: LocalAnchor = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        };
        const speedMps = pos.coords.speed ?? 0;

        if (speedMps > 3.5) {
          resolve('بالطريق');
          return;
        }

        const home = readLocalAnchor(HOME_ANCHOR_KEY);
        if (home && haversineMeters(current, home) <= 280) {
          resolve('بالبيت');
          return;
        }

        const work = readLocalAnchor(WORK_ANCHOR_KEY);
        if (work && haversineMeters(current, work) <= 350) {
          resolve('بالدوام');
          return;
        }

        // If neither anchor is configured yet, treat resting indoor location politely
        if (!home && !work) {
          const hour = new Date().getHours();
          if (hour >= 8 && hour <= 15) {
            resolve('بالدوام');
          } else {
            resolve('بالبيت');
          }
          return;
        }

        resolve('بالطريق');
      },
      () => resolve(null),
      {
        enableHighAccuracy: false,
        timeout: 8000,
        maximumAge: 180000,
      }
    );
  });
}

/**
 * Saves Home or Work reference strictly in browser localStorage on this device only.
 * Never sent to Firestore or any server.
 */
export function saveCurrentSpotLocally(kind: 'home' | 'work'): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        try {
          const anchor: LocalAnchor = {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
          };
          localStorage.setItem(
            kind === 'home' ? HOME_ANCHOR_KEY : WORK_ANCHOR_KEY,
            JSON.stringify(anchor)
          );
          markLocationAsked(true);
          resolve(true);
        } catch {
          resolve(false);
        }
      },
      () => resolve(false),
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 }
    );
  });
}
