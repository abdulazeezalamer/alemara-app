import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/**
 * The empty floor of the majlis (diwaniya_bg 1080×2341, the rug ends at ≈ 58% of the
 * height) turned into a place with objects on it. Every object sits inside the room box,
 * in % of it, so it moves and grows with the background like the clock and the TV.
 *
 * The floor band that is really visible runs from the rug down to just above the tab bar
 * (.above-bottom-nav), and depends on the phone: the objects are laid out in that band,
 * scaled to fit, and the least important rows are left out when the phone is too short.
 * Nothing ever goes under the tab bar, and nothing reaches up to the characters.
 */

/** Where the bare floor starts (under the rug and the front-row seats), % of room height. */
export const FLOOR_TOP_PCT = 58.6;
/** Design width the sizes below are written for (a 390 px wide room). */
const DESIGN_W = 390;

export type FloorSlotKey = 'radio' | 'event' | 'prayer' | 'dhikr' | 'notice' | 'jamia';

export interface FloorBox {
  leftPct: number;
  topPct: number;
  widthPct: number;
  heightPct: number;
  /** px per design unit: objects size their text and parts with it. */
  u: number;
}

type Row = { h: number; gapBefore: number; items: Array<{ key: FloorSlotKey; cx: number; w: number }> };

/* Design units (px at a 390 px room); cx and w are % of the room width at scale 1. */
const ROW_TOP: Row = {
  h: 76,
  gapBefore: 6,
  items: [
    { key: 'radio', cx: 23, w: 28 },
    { key: 'event', cx: 74, w: 33 },
  ],
};
const ROW_PRAYER: Row = { h: 66, gapBefore: 9, items: [{ key: 'prayer', cx: 50, w: 78 }] };
const ROW_DHIKR: Row = { h: 18, gapBefore: 3, items: [{ key: 'dhikr', cx: 50, w: 88 }] };
const ROW_BOTTOM: Row = {
  h: 70,
  gapBefore: 9,
  items: [
    { key: 'notice', cx: 26, w: 37 },
    { key: 'jamia', cx: 74, w: 33 },
  ],
};

/** Tried in order: the first that fits at a readable size wins. */
const LAYOUTS: Row[][] = [
  [ROW_TOP, ROW_PRAYER, ROW_DHIKR, ROW_BOTTOM],
  [ROW_TOP, ROW_PRAYER, ROW_BOTTOM],
  [ROW_TOP, ROW_PRAYER, ROW_DHIKR],
  [ROW_TOP, ROW_PRAYER],
  [ROW_PRAYER, ROW_DHIKR],
  [ROW_PRAYER],
];
const MIN_SCALE = 0.8;
const MAX_SCALE = 1.12;

export function layoutFloor(roomW: number, roomH: number, bandTopPx: number, bandBottomPx: number) {
  const out: Partial<Record<FloorSlotKey, FloorBox>> = {};
  const band = bandBottomPx - bandTopPx;
  if (roomW <= 0 || roomH <= 0 || band < 24) return out;
  const k = roomW / DESIGN_W;
  const need = (rows: Row[]) => rows.reduce((sum, r) => sum + r.h + r.gapBefore, 0) * k;

  let rows = LAYOUTS[LAYOUTS.length - 1];
  let scale = Math.min(MAX_SCALE, band / need(rows));
  for (const candidate of LAYOUTS) {
    const s = Math.min(MAX_SCALE, band / need(candidate));
    if (s >= MIN_SCALE) {
      rows = candidate;
      scale = s;
      break;
    }
  }
  // Extra room: spread the rows a little instead of leaving it all at the bottom.
  const used = need(rows) * scale;
  const spare = Math.max(0, band - used);
  const extraGap = Math.min(14 * k, spare / (rows.length + 1));

  const u = k * scale;
  let y = bandTopPx;
  for (const row of rows) {
    y += row.gapBefore * u + extraGap;
    const hPx = row.h * u;
    for (const it of row.items) {
      const wPct = Math.min(94, it.w * scale);
      out[it.key] = {
        leftPct: Math.max(1, Math.min(99 - wPct, it.cx - wPct / 2)),
        topPct: (y / roomH) * 100,
        widthPct: wPct,
        heightPct: (hPx / roomH) * 100,
        u,
      };
    }
    y += hPx;
  }
  return out;
}

/** Measures the visible floor band of the room box this is placed in. */
function useFloorLayout(remeasureKey: unknown) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const probeRef = useRef<HTMLDivElement | null>(null);
  const [boxes, setBoxes] = useState<Partial<Record<FloorSlotKey, FloorBox>>>({});
  const [roomW, setRoomW] = useState(0);

  const measure = useCallback(() => {
    const host = hostRef.current;
    const probe = probeRef.current;
    if (!host || !probe) return;
    const room = host.getBoundingClientRect();
    const limit = probe.getBoundingClientRect().top; // 10 px above the tab bar
    const bandTop = (room.height * FLOOR_TOP_PCT) / 100;
    const bandBottom = Math.min(room.height, limit - room.top);
    const next = layoutFloor(room.width, room.height, bandTop, bandBottom);
    setRoomW(Math.round(room.width));
    setBoxes((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
  }, []);

  useLayoutEffect(() => {
    measure();
    // The room glides down (top transition 0.3 s) when the stories strip appears.
    const t = window.setTimeout(() => window.requestAnimationFrame(measure), 380);
    return () => window.clearTimeout(t);
  }, [measure, remeasureKey]);

  useEffect(() => {
    // One measurement per frame at most (resizes come in bursts while the page loads).
    let raf = 0;
    const onResize = () => {
      if (raf) return;
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        measure();
      });
    };
    window.addEventListener('resize', onResize);
    window.visualViewport?.addEventListener('resize', onResize);
    const ro = typeof ResizeObserver !== 'undefined' && hostRef.current ? new ResizeObserver(onResize) : null;
    if (ro && hostRef.current) ro.observe(hostRef.current);
    // The tab bar's height lands in --bottom-nav-h a moment after the first paint.
    const t = window.setTimeout(onResize, 600);
    return () => {
      window.removeEventListener('resize', onResize);
      window.visualViewport?.removeEventListener('resize', onResize);
      ro?.disconnect();
      window.clearTimeout(t);
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, [measure]);

  return { hostRef, probeRef, boxes, roomW };
}

/** One object on the floor: positioned in % of the room, with a soft shadow under it. */
export const FloorSlot: React.FC<{
  box: FloorBox;
  label: string;
  onClick?: () => void;
  onLongPress?: () => void;
  /** Lean like a card dropped on the floor (deg). */
  tilt?: number;
  className?: string;
  children: React.ReactNode;
}> = ({ box, label, onClick, onLongPress, tilt = 0, className = '', children }) => {
  const timer = useRef<number | null>(null);
  const longFired = useRef(false);
  const clear = () => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
  };
  return (
    <button
      type="button"
      aria-label={label}
      dir="rtl"
      onClick={() => {
        if (longFired.current) {
          longFired.current = false;
          return;
        }
        onClick?.();
      }}
      onPointerDown={
        onLongPress
          ? () => {
              longFired.current = false;
              clear();
              timer.current = window.setTimeout(() => {
                longFired.current = true;
                onLongPress();
              }, 550);
            }
          : undefined
      }
      onPointerUp={onLongPress ? clear : undefined}
      onPointerLeave={onLongPress ? clear : undefined}
      onPointerCancel={onLongPress ? clear : undefined}
      onContextMenu={onLongPress ? (e) => e.preventDefault() : undefined}
      className={`floor-obj chat-no-callout pointer-events-auto select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37] ${className}`}
      style={{
        left: `${box.leftPct}%`,
        top: `${box.topPct}%`,
        width: `${box.widthPct}%`,
        height: `${box.heightPct}%`,
      }}
    >
      <span aria-hidden className="floor-shadow" />
      <span
        className="absolute inset-0 block"
        style={{
          transform: `perspective(${Math.round(box.u * 700)}px) rotateX(9deg)${tilt ? ` rotateZ(${tilt}deg)` : ''}`,
          transformOrigin: '50% 100%',
        }}
      >
        {children}
      </span>
    </button>
  );
};

/**
 * The floor layer. `render` gets each slot's box (only the slots that fit on this phone).
 */
export const DiwaniyaFloor: React.FC<{
  /** Changes when the room moves (e.g. the stories strip shift), to measure again. */
  remeasureKey?: unknown;
  /** Above the lights-off dark (z 12). */
  raised?: boolean;
  render: (boxes: Partial<Record<FloorSlotKey, FloorBox>>, roomW: number) => React.ReactNode;
}> = ({ remeasureKey, raised, render }) => {
  const { hostRef, probeRef, boxes, roomW } = useFloorLayout(remeasureKey);
  return (
    <>
      <div ref={hostRef} className={`pointer-events-none absolute inset-0 ${raised ? 'z-[14]' : 'z-[5]'}`}>
        {roomW > 0 && render(boxes, roomW)}
      </div>
      {/* Where "above the tab bar" is, on this phone right now (portalled: the room box is
          transformed, which would make a fixed child relative to it). */}
      {createPortal(
        <div ref={probeRef} aria-hidden className="above-bottom-nav pointer-events-none fixed left-0 h-0 w-0" />,
        document.body
      )}
    </>
  );
};
