import { useEffect, useRef, useState } from 'react';

/**
 * Long-press an item and drag it to a new place (a grid or a list). Items carry
 * data-drag-id; the order is committed when the finger lifts.
 */
export function useDragReorder(ids: string[], onCommit: (next: string[]) => void, enabled = true) {
  const [live, setLive] = useState<string[] | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const container = useRef<HTMLDivElement | null>(null);
  const timer = useRef<number | null>(null);
  const origin = useRef<{ x: number; y: number } | null>(null);
  const draggingRef = useRef<string | null>(null);
  const liveRef = useRef<string[] | null>(null);
  liveRef.current = live;
  const suppressClick = useRef(false);

  useEffect(() => {
    const el = container.current;
    if (!el) return;
    const stop = (e: TouchEvent) => {
      if (draggingRef.current) e.preventDefault();
    };
    el.addEventListener('touchmove', stop, { passive: false });
    return () => el.removeEventListener('touchmove', stop);
  }, []);

  const clear = () => {
    if (timer.current != null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  const itemProps = (id: string) => ({
    'data-drag-id': id,
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if (!enabled) return;
      suppressClick.current = false;
      origin.current = { x: e.clientX, y: e.clientY };
      const target = e.currentTarget;
      const pid = e.pointerId;
      clear();
      timer.current = window.setTimeout(() => {
        timer.current = null;
        draggingRef.current = id;
        suppressClick.current = true;
        try {
          target.setPointerCapture(pid);
        } catch {
          /* ignore */
        }
        navigator.vibrate?.(12);
        setDragging(id);
        setLive(ids);
      }, 400);
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      if (!draggingRef.current) {
        const o = origin.current;
        if (o && Math.hypot(e.clientX - o.x, e.clientY - o.y) > 8) clear();
        return;
      }
      const under = document
        .elementsFromPoint(e.clientX, e.clientY)
        .map((n) => (n as HTMLElement).closest?.('[data-drag-id]') as HTMLElement | null)
        .find((n) => n && n.dataset.dragId !== draggingRef.current && container.current?.contains(n));
      const overId = under?.dataset.dragId;
      if (!overId) return;
      setLive((cur) => {
        const list = [...(cur || ids)];
        const from = list.indexOf(draggingRef.current!);
        const to = list.indexOf(overId);
        if (from < 0 || to < 0 || from === to) return cur;
        list.splice(from, 1);
        list.splice(to, 0, draggingRef.current!);
        return list;
      });
    },
    onPointerUp: () => {
      clear();
      if (draggingRef.current) {
        const next = liveRef.current;
        draggingRef.current = null;
        setDragging(null);
        setLive(null);
        if (next && next.join() !== ids.join()) onCommit(next);
      }
    },
    onPointerCancel: () => {
      clear();
      draggingRef.current = null;
      setDragging(null);
      setLive(null);
    },
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    onClickCapture: (e: React.MouseEvent) => {
      if (suppressClick.current) {
        suppressClick.current = false;
        e.preventDefault();
        e.stopPropagation();
      }
    },
  });
  return { order: live || ids, dragging, container, itemProps };
}
