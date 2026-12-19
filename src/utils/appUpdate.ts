import { useEffect, useRef, useSyncExternalStore } from 'react';
import { hubBusy } from '../realtime/hub';

/**
 * Keeps every phone on the newest version. An old copy left open for days (iPhones keep the app
 * in memory) can cost Firestore a lot — e.g. the old read-receipt writes. On open, on coming back
 * and every 10 minutes, the app asks Vercel (not Firebase) for /version.json; when a newer build is
 * out it reloads itself — but not during a call, the majlis, a game, or while a message is being typed.
 */
declare const __APP_BUILD__: string;

const CHECK_EVERY_MS = 10 * 60_000;
const BUSY_RETRY_MS = 30_000;

async function latestBuild(): Promise<string | null> {
  try {
    const r = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) return null;
    const j = (await r.json()) as { build?: unknown };
    return typeof j.build === 'string' ? j.build : null;
  } catch {
    return null;
  }
}

/* A voice note being recorded (or one waiting for «أرسل / احذف») must not be lost to a reload.
   It runs out by itself, so a forgotten one never keeps an old version on the phone. */
let heldUntil = 0;
export const holdUpdate = (forMs: number) => {
  heldUntil = forMs > 0 ? Date.now() + forMs : 0;
};

function typing(): boolean {
  const el = document.activeElement as HTMLInputElement | HTMLTextAreaElement | null;
  if (!el) return false;
  if (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA' && !el.isContentEditable) return false;
  return Boolean((el as HTMLInputElement).value || el.textContent);
}

/* A newer build waiting while the screen is busy (e.g. the games tab): the games page shows
   «نزل تحديث جديد، اضغط عشان تكمّل» and the member taps it himself. Never reloads by itself. */
let waitingBuild: string | null = null;
const waitingListeners = new Set<() => void>();
function setWaiting(b: string | null) {
  if (b === waitingBuild) return;
  waitingBuild = b;
  waitingListeners.forEach((fn) => fn());
}
export function useWaitingUpdate(): string | null {
  return useSyncExternalStore(
    (fn) => {
      waitingListeners.add(fn);
      return () => waitingListeners.delete(fn);
    },
    () => waitingBuild
  );
}
/** The member tapped the bar: update now (his own tap, so no loop guard). */
export function applyWaitingUpdate() {
  if (waitingBuild) void reloadToNew(waitingBuild, true);
}

async function reloadToNew(build: string, tapped = false) {
  // Never loop: one try per new build per tab (a tap on the bar may always try again).
  const key = `alemara:updated-to:${build}`;
  try {
    if (sessionStorage.getItem(key) && !tapped) return;
    sessionStorage.setItem(key, '1');
  } catch {
    // no storage: still fine, the build check below stops a loop once the new copy runs
  }
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) {
      await reg.update();
      // Give the new service worker a moment to take over, so the reload gets the new files.
      await new Promise<void>((resolve) => {
        const t = window.setTimeout(resolve, 4000);
        navigator.serviceWorker.addEventListener('controllerchange', () => {
          window.clearTimeout(t);
          resolve();
        }, { once: true });
        if (reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
      });
    }
  } catch {
    // reload anyway
  }
  window.location.reload();
}

/** `busy`: the screen shouldn't reload right now (e.g. the games tab is open). */
export function useAppUpdate(busy: boolean) {
  const busyRef = useRef(busy);
  busyRef.current = busy;

  useEffect(() => {
    if (typeof __APP_BUILD__ === 'undefined' || import.meta.env.DEV) return;
    let pending: string | null = null;
    let retry = 0;
    let stopped = false;

    const tryApply = () => {
      window.clearTimeout(retry);
      if (!pending || stopped) return;
      if (busyRef.current || hubBusy() || typing() || Date.now() < heldUntil || document.visibilityState !== 'visible') {
        setWaiting(busyRef.current ? pending : null);
        retry = window.setTimeout(tryApply, BUSY_RETRY_MS);
        return;
      }
      setWaiting(null);
      void reloadToNew(pending);
    };

    const check = async () => {
      if (document.visibilityState !== 'visible') return;
      const latest = await latestBuild();
      if (latest && latest !== __APP_BUILD__) {
        pending = latest;
        tryApply();
      }
    };

    void check();
    const iv = window.setInterval(check, CHECK_EVERY_MS);
    const onVis = () => {
      if (document.visibilityState === 'visible') void check();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      stopped = true;
      window.clearInterval(iv);
      window.clearTimeout(retry);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);
}
