import { useRef } from 'react';
import { OUT, type EditSettings } from './render';

/**
 * Fingers on the preview: one finger moves the picture (or draws the free-hand cut, or
 * moves the text), two fingers zoom and turn it.
 */
export function useEditGestures(p: {
  s: EditSettings;
  set: (patch: Partial<EditSettings>) => void;
  canvas: React.RefObject<HTMLCanvasElement | null>;
  lasso: boolean;
  textMove: boolean;
  redraw: () => void;
}) {
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ zoom: number; rot: number; panX: number; panY: number; dist: number; ang: number; cx: number; cy: number } | null>(null);
  const lassoLive = useRef<number[] | null>(null);
  const toOut = (e: React.PointerEvent) => {
    const r = p.canvas.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) * OUT) / r.width, y: ((e.clientY - r.top) * OUT) / r.height };
  };
  const start = () => {
    const [a, b] = [...pointers.current.values()];
    gesture.current = {
      zoom: p.s.zoom,
      rot: p.s.rot,
      panX: p.s.panX,
      panY: p.s.panY,
      dist: b ? Math.hypot(b.x - a.x, b.y - a.y) : 0,
      ang: b ? Math.atan2(b.y - a.y, b.x - a.x) : 0,
      cx: b ? (a.x + b.x) / 2 : a.x,
      cy: b ? (a.y + b.y) / 2 : a.y,
    };
  };
  const handlers = {
    onPointerDown: (e: React.PointerEvent<HTMLCanvasElement>) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      const pt = toOut(e);
      pointers.current.set(e.pointerId, pt);
      if (p.lasso && pointers.current.size === 1) {
        lassoLive.current = [pt.x, pt.y];
        p.redraw();
        return;
      }
      lassoLive.current = null;
      start();
    },
    onPointerMove: (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (!pointers.current.has(e.pointerId)) return;
      const pt = toOut(e);
      pointers.current.set(e.pointerId, pt);
      const l = lassoLive.current;
      if (l) {
        if (Math.hypot(pt.x - l[l.length - 2], pt.y - l[l.length - 1]) > 6) {
          l.push(Math.round(pt.x), Math.round(pt.y));
          p.redraw();
        }
        return;
      }
      if (p.textMove && pointers.current.size === 1) {
        p.set({ textY: Math.min(0.95, Math.max(0.05, pt.y / OUT)) });
        return;
      }
      const g = gesture.current;
      if (!g) return;
      const pts = [...pointers.current.values()];
      if (pts.length >= 2) {
        const [a, b] = pts;
        const dist = Math.hypot(b.x - a.x, b.y - a.y);
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        p.set({
          zoom: Math.min(6, Math.max(0.3, g.zoom * (dist / Math.max(1, g.dist)))),
          rot: g.rot + ((ang - g.ang) * 180) / Math.PI,
          panX: g.panX + ((a.x + b.x) / 2 - g.cx),
          panY: g.panY + ((a.y + b.y) / 2 - g.cy),
        });
      } else {
        p.set({ panX: g.panX + (pt.x - g.cx), panY: g.panY + (pt.y - g.cy) });
      }
    },
    onPointerUp: (e: React.PointerEvent<HTMLCanvasElement>) => {
      pointers.current.delete(e.pointerId);
      const l = lassoLive.current;
      if (l) {
        lassoLive.current = null;
        if (l.length >= 12) p.set({ lasso: l, crop: 'free' });
        else p.redraw();
        return;
      }
      if (pointers.current.size > 0) start();
      else gesture.current = null;
    },
  };
  return { handlers: { ...handlers, onPointerCancel: handlers.onPointerUp }, lassoLive };
}
