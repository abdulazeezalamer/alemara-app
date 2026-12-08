import { useEffect, useRef } from 'react';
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

function typing(): boolean {
  const el = document.activeElement as HTMLInputElement | HTMLTextAreaElement | null;
  if (!el) return false;
  if (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA' && !el.isContentEditable) return false;
  return Boolean((el as HTMLInputElement).value || el.textContent);
}

async function reloadToNew(build: string) {
  // Never loop: one try per new build per tab.
  const key = `alemara:updated-to:${build}`;
  try {
    if (sessionStorage.getItem(key)) return;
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
      if (busyRef.current || hubBusy() || typing() || document.visibilityState !== 'visible') {
        retry = window.setTimeout(tryApply, BUSY_RETRY_MS);
        return;
      }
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
