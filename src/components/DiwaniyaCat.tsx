import React, { useEffect, useState } from 'react';
import { DIWANIYA_ASSETS_BASE_URL } from '../types/diwaniya';

/**
 * قطو الديوانية: every 10 minutes on the clock (…:00, :10, :20 …) a cat walks across the
 * carpet, from behind أمير's seat (left) to behind the bot's seat (right), in 15 seconds.
 * The time comes from the clock, so everyone sees him at the same moment, with no server and
 * no Firebase. Drawn under the night/lights-off layers, so he darkens with the room.
 * `?cat` in the address makes him walk at once (for testing).
 */
const PERIOD_MS = 10 * 60 * 1000;
const WALK_MS = 15_000;
export const CAT_SRC = `${DIWANIYA_ASSETS_BASE_URL}/cat.webp`;
/** cat.webp is 240×209; the room picture is 1080×2341. */
const CAT_WIDTH_PCT = 11;
const CAT_FEET_Y_PCT = 57.6;
const CAT_HEIGHT_PCT = CAT_WIDTH_PCT * (209 / 240) * (1080 / 2341);

const forcedStart = (() => {
  try {
    return new URLSearchParams(window.location.search).has('cat') ? Date.now() + 1500 : null;
  } catch {
    return null;
  }
})();

function currentWalk(now: number): number | null {
  if (forcedStart !== null && now >= forcedStart && now - forcedStart < WALK_MS) return forcedStart;
  const start = Math.floor(now / PERIOD_MS) * PERIOD_MS;
  return now - start < WALK_MS ? start : null;
}

function msToNextChange(now: number): number {
  const walk = currentWalk(now);
  if (walk !== null) return walk + WALK_MS - now + 30;
  const next = Math.floor(now / PERIOD_MS) * PERIOD_MS + PERIOD_MS;
  const forced = forcedStart !== null && forcedStart > now ? forcedStart : Infinity;
  return Math.min(next, forced) - now + 30;
}

export const DiwaniyaCat: React.FC = () => {
  const [walkStart, setWalkStart] = useState<number | null>(() => currentWalk(Date.now()));

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      clearTimeout(timer);
      const now = Date.now();
      setWalkStart(currentWalk(now));
      timer = setTimeout(tick, msToNextChange(now));
    };
    tick();
    // Timers sleep in the background; check again when the app comes back.
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, []);

  if (walkStart === null) return null;
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return null;

  // Opened half-way through a walk: he is already half-way across.
  const elapsed = Math.max(0, Date.now() - walkStart);
  return (
    <div
      key={walkStart}
      aria-hidden="true"
      className="diwaniya-cat-walk pointer-events-none absolute left-0 w-full"
      style={{
        top: `${CAT_FEET_Y_PCT - CAT_HEIGHT_PCT}%`,
        height: `${CAT_HEIGHT_PCT}%`,
        animationDuration: `${WALK_MS}ms`,
        animationDelay: `-${elapsed}ms`,
      }}
    >
      <img src={CAT_SRC} alt="" draggable={false} className="absolute left-0 top-0 h-full select-none" style={{ width: `${CAT_WIDTH_PCT}%` }} />
    </div>
  );
};
