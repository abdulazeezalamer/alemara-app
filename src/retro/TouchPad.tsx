import React, { useCallback, useEffect, useRef } from 'react';
import type { PadLayout } from './padLayout';
import { SIZES } from './padLayout';
import type { Offset, PadGroup } from './padSettings';
import { RP, type PadButton, type SystemDef } from './systems';

/** Classic colours for the four-button pad (SNES-style); the rest are dark. */
const FACE_COLORS: Record<string, string> = {
  'snes:A': '#C8202F',
  'snes:B': '#E0B000',
  'snes:X': '#2753C4',
  'snes:Y': '#178A3E',
};

/** Where each face button sits in its group (units of one button), by count. */
function facePositions(count: number): Array<[number, number]> {
  if (count >= 4) return [[-0.95, 0], [0, -0.95], [0, 0.95], [0.95, 0]]; // Y X B A
  if (count === 3) return [[-1.1, 0.22], [0, 0], [1.1, -0.22]]; // A B C
  return [[-0.6, 0.3], [0.6, -0.3]]; // B A
}

const DIRS = [RP.UP, RP.DOWN, RP.LEFT, RP.RIGHT];

/** Which RetroPad indexes are under one finger. */
function hit(x: number, y: number): number[] {
  const el = document.elementFromPoint(x, y) as HTMLElement | null;
  const t = el?.closest<HTMLElement>('[data-rp],[data-dpad]');
  if (!t) return [];
  if (t.dataset.dpad !== undefined) {
    const r = t.getBoundingClientRect();
    const nx = (x - (r.left + r.width / 2)) / (r.width / 2);
    const ny = (y - (r.top + r.height / 2)) / (r.height / 2);
    if (Math.hypot(nx, ny) < 0.16) return [];
    const out: number[] = [];
    // 8 directions: a diagonal when the finger is between two arms.
    if (ny < -0.38) out.push(RP.UP);
    if (ny > 0.38) out.push(RP.DOWN);
    if (nx < -0.38) out.push(RP.LEFT);
    if (nx > 0.38) out.push(RP.RIGHT);
    return out;
  }
  return (t.dataset.rp || '')
    .split(',')
    .map(Number)
    .filter((n) => Number.isFinite(n));
}

export const TouchPad: React.FC<{
  sys: SystemDef;
  layout: PadLayout;
  scale: number;
  opacity: number;
  editing: boolean;
  /** Fingers down → these RetroPad indexes are held. */
  onTouchSet: (held: Set<number>) => void;
  /** Called from inside the tap (iPhone: lets the game's sound start). */
  onFirstTouch: () => void;
  onMoveGroup: (group: PadGroup, delta: Offset, done: boolean) => void;
}> = ({ sys, layout, scale, opacity, editing, onTouchSet, onFirstTouch, onMoveGroup }) => {
  const fingers = useRef(new Map<number, number[]>());
  const drag = useRef<{ id: number; group: PadGroup; x: number; y: number } | null>(null);

  const publish = useCallback(() => {
    const held = new Set<number>();
    fingers.current.forEach((list) => list.forEach((i) => held.add(i)));
    onTouchSet(held);
  }, [onTouchSet]);

  // Releasing everything when the pad goes away (menu, edit mode, exit).
  useEffect(() => {
    const f = fingers.current;
    return () => {
      f.clear();
      onTouchSet(new Set());
    };
  }, [editing, onTouchSet]);

  const down = (e: React.PointerEvent) => {
    onFirstTouch();
    if (editing) {
      const g = (e.target as HTMLElement).closest<HTMLElement>('[data-group]')?.dataset.group as PadGroup | undefined;
      if (!g) return;
      e.preventDefault();
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      drag.current = { id: e.pointerId, group: g, x: e.clientX, y: e.clientY };
      return;
    }
    e.preventDefault();
    fingers.current.set(e.pointerId, hit(e.clientX, e.clientY));
    publish();
  };
  const move = (e: React.PointerEvent) => {
    if (editing) {
      const d = drag.current;
      if (!d || d.id !== e.pointerId) return;
      onMoveGroup(d.group, { x: e.clientX - d.x, y: e.clientY - d.y }, false);
      d.x = e.clientX;
      d.y = e.clientY;
      return;
    }
    if (!fingers.current.has(e.pointerId)) return;
    const next = hit(e.clientX, e.clientY);
    const prev = fingers.current.get(e.pointerId)!;
    if (next.length === prev.length && next.every((v, i) => v === prev[i])) return;
    fingers.current.set(e.pointerId, next);
    publish();
  };
  const up = (e: React.PointerEvent) => {
    if (editing) {
      if (drag.current?.id === e.pointerId) {
        onMoveGroup(drag.current.group, { x: 0, y: 0 }, true);
        drag.current = null;
      }
      return;
    }
    if (fingers.current.delete(e.pointerId)) publish();
  };

  const g = layout.groups;
  const btn = SIZES.face * scale;
  const place = (b: { x: number; y: number; w: number; h: number }): React.CSSProperties => ({
    position: 'absolute',
    left: b.x - b.w / 2,
    top: b.y - b.h / 2,
    width: b.w,
    height: b.h,
  });
  const edit = editing ? 'outline outline-2 outline-dashed outline-[#D4AF37] rounded-2xl bg-[#D4AF37]/10' : '';
  const label = (p: PadButton) => p.label;

  return (
    <div
      className="absolute inset-0 z-[1] select-none"
      style={{ touchAction: 'none', WebkitUserSelect: 'none', opacity: editing ? 1 : opacity }}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onContextMenu={(e) => e.preventDefault()}
      data-testid="touch-pad"
    >
      {g.dpad && (
        <div data-group="dpad" className={edit} style={place(g.dpad)}>
          <div data-dpad="" aria-label="الأسهم" className="relative h-full w-full">
            <svg viewBox="0 0 100 100" className="pointer-events-none h-full w-full drop-shadow-[0_4px_6px_rgba(0,0,0,0.6)]">
              <circle cx="50" cy="50" r="49" fill="rgba(255,255,255,0.06)" />
              <path
                d="M37 6h26v31h31v26H63v31H37V63H6V37h31z"
                fill="#2a2a32"
                stroke="rgba(255,255,255,0.25)"
                strokeWidth="1.5"
                strokeLinejoin="round"
              />
              <circle cx="50" cy="50" r="7" fill="rgba(0,0,0,0.35)" />
              <path d="M50 12l6 9H44zM50 88l6-9H44zM12 50l9-6v12zM88 50l-9-6v12z" fill="rgba(255,255,255,0.45)" />
            </svg>
            {/* Hidden markers for the tests and screen readers. */}
            {DIRS.map((d) => (
              <span key={d} data-dir={d} className="sr-only" />
            ))}
          </div>
        </div>
      )}

      {g.face && (
        <div data-group="face" className={edit} style={place(g.face)}>
          {sys.face.map((p, i) => {
            const [ux, uy] = facePositions(sys.face.length)[i];
            const color = FACE_COLORS[`${sys.id}:${p.label}`] || '#33333d';
            return (
              <div
                key={p.label}
                data-rp={p.index}
                role="button"
                aria-label={label(p)}
                className="absolute flex items-center justify-center rounded-full font-black text-white shadow-[0_4px_8px_rgba(0,0,0,0.6),inset_0_-3px_0_rgba(0,0,0,0.3)] ring-1 ring-white/20"
                style={{
                  width: btn,
                  height: btn,
                  left: `calc(50% + ${ux * btn}px - ${btn / 2}px)`,
                  top: `calc(50% + ${uy * btn}px - ${btn / 2}px)`,
                  background: color,
                  fontSize: btn * 0.34,
                  fontFamily: 'Arial Black, Arial, sans-serif',
                }}
              >
                {label(p)}
              </div>
            );
          })}
        </div>
      )}

      {sys.shoulders &&
        (['shoulderL', 'shoulderR'] as const).map((k, i) =>
          g[k] ? (
            <div key={k} data-group={k} className={edit} style={place(g[k]!)}>
              <div
                data-rp={sys.shoulders![i].index}
                role="button"
                aria-label={sys.shoulders![i].label}
                className="flex h-full w-full items-center justify-center rounded-xl bg-[#2a2a32] font-black text-white shadow-[0_4px_8px_rgba(0,0,0,0.6)] ring-1 ring-white/20"
                style={{ fontSize: 15 * scale, fontFamily: 'Arial Black, Arial, sans-serif' }}
              >
                {sys.shoulders![i].label}
              </div>
            </div>
          ) : null
        )}

      {g.meta && (
        <div data-group="meta" className={`${edit} flex items-center justify-center`} style={{ ...place(g.meta), gap: 14 * scale }}>
          {[sys.select, sys.start].filter(Boolean).map((p) => (
            <div
              key={p!.label}
              data-rp={p!.index}
              role="button"
              aria-label={p!.label}
              className="flex items-center justify-center rounded-full bg-[#2a2a32] font-bold tracking-wide text-white/90 ring-1 ring-white/20"
              style={{ width: SIZES.metaW * scale, height: SIZES.metaH * scale, fontSize: 10 * scale }}
            >
              {p!.label}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
