export interface LocalAnchor {
  lat: number;
  lng: number;
}

export const HOME_ANCHOR_KEY = 'al_imara_local_home_anchor';
export const WORK_ANCHOR_KEY = 'al_imara_local_work_anchor';

export function haversineMeters(a: LocalAnchor, b: LocalAnchor): number {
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

export function readLocalAnchor(key: string): LocalAnchor | null {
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
          resolve(true);
        } catch {
          resolve(false);
        }
      },
      () => resolve(false),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 }
    );
  });
}
