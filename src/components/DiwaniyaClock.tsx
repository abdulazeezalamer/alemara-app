import React, { useEffect, useRef, useState } from 'react';
import { SheetPortal } from './SheetPortal';

/**
 * The wall clock painted in the Diwaniya background, brought to life: the painted
 * hands are covered with the face colour and SVG hands show Baghdad time.
 *
 * Measured on diwaniya_bg.webp (1080×2341): centre dot at (545.2, 481.0) (moved up under the
 * ceiling beam on 10 Dec 2026, same size), white face
 * radius ≈ 45 px, numerals start ≈ 29.5 px from the centre, painted hands end at
 * r ≈ 23 (hour, → 10) and r ≈ 29 (minute, → 2, touching the "2").
 * Everything is in % of the room box, so it follows the object-cover background.
 */
const IMG_W = 1080;
const IMG_H = 2341;
const CX = 545.2;
const CY = 481.0;
/** Half-size of the SVG box, in image px. */
const BOX = 45;
/** Cover over the painted hands: solid to 27.5 px, soft edge out to 30 px. */
const COVER_R = 30;
const FACE = 'rgb(237,201,159)';
/** The painted minute hand's tip pokes past the cover, right by the "2". */
const TIP = { angleDeg: 55, r: 28.6, radius: 2.1 };

const pctX = (px: number) => `${(px / IMG_W) * 100}%`;
const pctY = (px: number) => `${(px / IMG_H) * 100}%`;

const TZ = 'Asia/Baghdad';

/** Baghdad's UTC offset in ms, from Intl (no hard-coded +3). */
function baghdadOffsetMs(now = Date.now()): number {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: TZ,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    }).formatToParts(new Date(now));
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value || 0);
    const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second'));
    return Math.round((asUtc - Math.floor(now / 1000) * 1000) / 60000) * 60000;
  } catch {
    return 3 * 3600 * 1000;
  }
}

/** Hand angles (deg, clockwise from 12) for a Baghdad wall-clock time. */
function handAngles(now: number, offsetMs: number) {
  const local = now + offsetMs;
  const msInDay = ((local % 86400000) + 86400000) % 86400000;
  const s = (msInDay / 1000) % 60;
  const m = (msInDay / 60000) % 60;
  const h = (msInDay / 3600000) % 12;
  return { sec: s * 6, min: m * 6, hour: h * 30 };
}

function describeNow(): string {
  const now = new Date();
  const fmt = (locale: string, opts: Intl.DateTimeFormatOptions) => {
    try {
      return new Intl.DateTimeFormat(locale, { timeZone: TZ, ...opts }).format(now);
    } catch {
      return '';
    }
  };
  const time = fmt('ar-SA', { hour: 'numeric', minute: '2-digit', hour12: true });
  const hijri = fmt('ar-SA-u-ca-islamic-umalqura', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const greg = fmt('ar-SA-u-ca-gregory-nu-arab', { day: 'numeric', month: 'long', year: 'numeric' });
  return `${time}\n${hijri}\n${greg}`;
}

export const DiwaniyaClock: React.FC = () => {
  const hourRef = useRef<SVGGElement | null>(null);
  const minRef = useRef<SVGGElement | null>(null);
  const secRef = useRef<SVGGElement | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef(0);

  useEffect(() => {
    let raf = 0;
    let last = 0;
    let offset = baghdadOffsetMs();
    let offsetAt = Date.now();

    const paint = (t: number) => {
      raf = window.requestAnimationFrame(paint);
      // ~20 fps is plenty for a smooth second hand on a small clock.
      if (t - last < 50) return;
      last = t;
      const now = Date.now();
      if (now - offsetAt > 60_000) {
        offset = baghdadOffsetMs(now);
        offsetAt = now;
      }
      const a = handAngles(now, offset);
      hourRef.current?.setAttribute('transform', `rotate(${a.hour.toFixed(2)})`);
      minRef.current?.setAttribute('transform', `rotate(${a.min.toFixed(2)})`);
      secRef.current?.setAttribute('transform', `rotate(${a.sec.toFixed(2)})`);
    };
    const start = () => {
      if (!raf && document.visibilityState === 'visible') {
        last = 0;
        raf = window.requestAnimationFrame(paint);
      }
    };
    const stop = () => {
      if (raf) window.cancelAnimationFrame(raf);
      raf = 0;
    };
    const onVis = () => (document.visibilityState === 'visible' ? start() : stop());

    // Paint once straight away (no flash of hands at 12).
    const a = handAngles(Date.now(), offset);
    hourRef.current?.setAttribute('transform', `rotate(${a.hour})`);
    minRef.current?.setAttribute('transform', `rotate(${a.min})`);
    secRef.current?.setAttribute('transform', `rotate(${a.sec})`);
    start();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  const onTap = () => {
    setToast(describeNow());
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3200);
  };

  const tipX = CX + TIP.r * Math.sin((TIP.angleDeg * Math.PI) / 180);
  const tipY = CY - TIP.r * Math.cos((TIP.angleDeg * Math.PI) / 180);

  return (
    <>
      {/* Hide the painted hands */}
      <div
        aria-hidden
        className="pointer-events-none absolute rounded-full"
        style={{
          left: pctX(CX - COVER_R),
          top: pctY(CY - COVER_R),
          width: pctX(COVER_R * 2),
          aspectRatio: '1',
          background: `radial-gradient(circle closest-side, ${FACE} 0%, ${FACE} ${(27.5 / COVER_R) * 100}%, rgba(237,201,159,0) 100%)`,
        }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute rounded-full"
        style={{
          left: pctX(tipX - TIP.radius),
          top: pctY(tipY - TIP.radius),
          width: pctX(TIP.radius * 2),
          aspectRatio: '1',
          background: `radial-gradient(circle closest-side, ${FACE} 0%, ${FACE} 55%, rgba(237,201,159,0) 100%)`,
        }}
      />

      {/* Live hands (viewBox in image px around the centre) */}
      <svg
        aria-hidden
        viewBox={`${-BOX} ${-BOX} ${BOX * 2} ${BOX * 2}`}
        className="pointer-events-none absolute overflow-visible"
        style={{ left: pctX(CX - BOX), top: pctY(CY - BOX), width: pctX(BOX * 2), aspectRatio: '1' }}
      >
        <g ref={hourRef}>
          <path d="M -1.9 3.2 L -1.5 -12 L 0 -17 L 1.5 -12 L 1.9 3.2 Z" fill="#141010" />
        </g>
        <g ref={minRef}>
          <path d="M -1.2 4 L -0.9 -20 L 0 -26 L 0.9 -20 L 1.2 4 Z" fill="#141010" />
        </g>
        <g ref={secRef}>
          <line x1="0" y1="6.5" x2="0" y2="-28" stroke="#D4AF37" strokeWidth="0.7" strokeLinecap="round" />
          <circle r="1.4" cy="5" fill="#D4AF37" />
        </g>
        <circle r="2.5" fill="#141010" />
        <circle r="1.1" fill="#D4AF37" />
      </svg>

      {/* Tap target: the clock face */}
      <button
        type="button"
        onClick={onTap}
        aria-label="الساعة"
        className="chat-no-callout absolute rounded-full focus:outline-none"
        style={{ left: pctX(CX - BOX), top: pctY(CY - BOX), width: pctX(BOX * 2), aspectRatio: '1' }}
      />

      {toast && (
        <SheetPortal>
          <div
            className="pointer-events-none fixed inset-x-0 z-[130] flex justify-center px-6"
            style={{ top: 'calc(env(safe-area-inset-top) + 96px)', fontFamily: "'Tajawal', 'Cairo', sans-serif" }}
          >
            <div
              dir="rtl"
              className="chat-pop-in whitespace-pre-line rounded-2xl border border-[#D4AF37]/35 bg-[#2B1D13]/95 px-4 py-2.5 text-center text-[13.5px] font-bold leading-relaxed text-[#F7EFE4] shadow-[0_8px_24px_rgba(0,0,0,0.5)]"
            >
              {toast}
            </div>
          </div>
        </SheetPortal>
      )}
    </>
  );
};
