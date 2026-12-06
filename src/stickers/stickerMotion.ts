import { useEffect, useState } from 'react';

/**
 * When an animated sticker may move:
 *  - off screen it stops (one shared IntersectionObserver),
 *  - with «تقليل الحركة» or the phone on Low Power it plays once and stops.
 * Low Power is guessed: iPhones cap animation frames at 30 a second in Low Power Mode,
 * and Chrome tells a low battery that isn't charging.
 */

const reduceQuery = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
let lowPower = false;
let probed = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

function probeLowPower() {
  if (probed || typeof window === 'undefined') return;
  probed = true;
  // Battery (Chrome/Android).
  const nav = navigator as Navigator & { getBattery?: () => Promise<{ charging: boolean; level: number }> };
  nav.getBattery?.()
    .then((b) => {
      if (!b.charging && b.level <= 0.2) {
        lowPower = true;
        notify();
      }
    })
    .catch(() => {});
  // Frame rate (iOS Low Power caps it at 30).
  const measure = () => {
    if (document.visibilityState !== 'visible') return;
    let frames = 0;
    const t0 = performance.now();
    const tick = (t: number) => {
      frames += 1;
      if (t - t0 < 1000) return void requestAnimationFrame(tick);
      const fps = (frames * 1000) / (t - t0);
      if (fps > 20 && fps < 40) {
        lowPower = true;
        notify();
      }
    };
    requestAnimationFrame(tick);
  };
  window.setTimeout(measure, 1500);
}

reduceQuery?.addEventListener?.('change', notify);

export const motionLimited = () => !!reduceQuery?.matches || lowPower;

export function useMotionLimited(): boolean {
  const [v, setV] = useState(motionLimited);
  useEffect(() => {
    probeLowPower();
    const l = () => setV(motionLimited());
    listeners.add(l);
    l();
    return () => void listeners.delete(l);
  }, []);
  return v;
}

/* ---------------- On screen ---------------- */

const watchers = new Map<Element, (on: boolean) => void>();
let io: IntersectionObserver | null = null;
function observer() {
  if (io || typeof IntersectionObserver === 'undefined') return io;
  io = new IntersectionObserver(
    (entries) => entries.forEach((e) => watchers.get(e.target)?.(e.isIntersecting)),
    { rootMargin: '60px' }
  );
  return io;
}

/** true while the element is on screen (true too where there is no IntersectionObserver). */
export function useOnScreen(el: Element | null, enabled = true): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!el || !enabled) return;
    const o = observer();
    if (!o) {
      setOn(true);
      return;
    }
    watchers.set(el, setOn);
    o.observe(el);
    return () => {
      watchers.delete(el);
      o.unobserve(el);
    };
  }, [el, enabled]);
  return on;
}
