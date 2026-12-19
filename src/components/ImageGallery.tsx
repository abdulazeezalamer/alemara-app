import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowBendUpLeft, DownloadSimple, ShareNetwork, X } from '@phosphor-icons/react';
import { SheetPortal } from './SheetPortal';
import { fetchMediaDataUrl } from '../utils/media';
import { saveMediaToDevice, shareMediaFile } from '../utils/chatLocal';

/**
 * The chat's photos, full screen, like the iPhone's Photos:
 *   - pinch to zoom (up to 4×), double tap to zoom on that spot / back;
 *   - zoomed in: drag to look around;
 *   - not zoomed: swipe sideways to the photo before/after in this chat («٣ من ١٢»),
 *     swipe down to close (it shrinks away as you pull);
 *   - top: who sent it and when, ✕; bottom: save, share, reply.
 * The app keeps pinch-zoom off everywhere else; here the gestures are ours (touch-action: none).
 */

export interface GalleryItem {
  msgId: string;
  mediaId: string;
  senderName: string;
  timeLabel: string;
  fileBaseName: string;
  /** Already loaded (the bubble had it). */
  src?: string | null;
}

const MAX_SCALE = 4;
const DOUBLE_TAP_SCALE = 2.5;
const toAr = (n: number) => n.toLocaleString('ar-SA');

type Pt = { x: number; y: number };

export const ImageGallery: React.FC<{
  items: GalleryItem[];
  startIndex: number;
  onClose: () => void;
  onToast: (text: string) => void;
  onReply?: (msgId: string) => void;
  /** شي زيادة فوق أزرار تحت (جدار الذكريات: التفاعل والحذف) */
  extra?: (item: GalleryItem, close: () => void) => React.ReactNode;
  /** فوق وش يطلع (جدار الذكريات فوق ٩٠) */
  zIndex?: number;
}> = ({ items, startIndex, onClose, onToast, onReply, extra, zIndex }) => {
  const [index, setIndex] = useState(Math.max(0, Math.min(items.length - 1, startIndex)));
  const [srcs, setSrcs] = useState<Record<string, string | null>>(() =>
    Object.fromEntries(items.filter((i) => i.src).map((i) => [i.mediaId, i.src as string]))
  );
  const [busy, setBusy] = useState<'save' | 'share' | null>(null);

  // Zoom state of the current photo
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState<Pt>({ x: 0, y: 0 });
  // Swipe state when not zoomed
  const [swipeX, setSwipeX] = useState(0);
  const [pullY, setPullY] = useState(0);
  const [animating, setAnimating] = useState(false);
  const [entered, setEntered] = useState(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const pointers = useRef(new Map<number, Pt>());
  const gesture = useRef<{
    mode: 'none' | 'pinch' | 'pan' | 'swipe' | 'pull' | 'undecided';
    start: Pt;
    startScale: number;
    startPan: Pt;
    startDist: number;
    startMid: Pt;
    t0: number;
  }>({ mode: 'none', start: { x: 0, y: 0 }, startScale: 1, startPan: { x: 0, y: 0 }, startDist: 1, startMid: { x: 0, y: 0 }, t0: 0 });
  const lastTap = useRef<{ t: number; p: Pt } | null>(null);

  const item = items[index];

  // Load this photo and its neighbours.
  useEffect(() => {
    for (const i of [index, index - 1, index + 1]) {
      const it = items[i];
      if (!it || srcs[it.mediaId] !== undefined) continue;
      setSrcs((s) => ({ ...s, [it.mediaId]: null }));
      fetchMediaDataUrl(it.mediaId)
        .then((url) => setSrcs((s) => ({ ...s, [it.mediaId]: url || null })))
        .catch(() => setSrcs((s) => ({ ...s, [it.mediaId]: null })));
    }
  }, [index, items, srcs]);

  // Open: grows in. Close on the phone's back.
  useLayoutEffect(() => {
    const r = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(r);
  }, []);
  useEffect(() => {
    const onPop = () => onClose();
    window.history.pushState({ imageGallery: true }, '');
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      if (window.history.state?.imageGallery) window.history.back();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const resetZoom = (animate = true) => {
    setAnimating(animate);
    setScale(1);
    setPan({ x: 0, y: 0 });
  };

  /** Keep the zoomed photo covering the screen (no empty edges beyond what it has). */
  const clampPan = (p: Pt, s: number): Pt => {
    const el = stageRef.current;
    if (!el || s <= 1) return { x: 0, y: 0 };
    const w = el.clientWidth;
    const h = el.clientHeight;
    const mx = ((s - 1) * w) / 2;
    const my = ((s - 1) * h) / 2;
    return { x: Math.max(-mx, Math.min(mx, p.x)), y: Math.max(-my, Math.min(my, p.y)) };
  };

  const go = (dir: -1 | 1) => {
    const next = index + dir;
    const w = stageRef.current?.clientWidth || 360;
    setAnimating(true);
    if (next < 0 || next >= items.length) {
      setSwipeX(0);
      return;
    }
    // RTL: the next photo comes from the left.
    setSwipeX(dir === 1 ? w : -w);
    window.setTimeout(() => {
      setAnimating(false);
      setIndex(next);
      setSwipeX(0);
      setScale(1);
      setPan({ x: 0, y: 0 });
    }, 220);
  };

  const close = () => {
    setAnimating(true);
    setEntered(false);
    window.setTimeout(onClose, 180);
  };

  /* ------------------------------ gestures ------------------------------ */

  const local = (e: React.PointerEvent): Pt => {
    const r = stageRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left - r.width / 2, y: e.clientY - r.top - r.height / 2 };
  };

  const onDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('button')) return;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, local(e));
    setAnimating(false);
    const g = gesture.current;
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      g.mode = 'pinch';
      g.startDist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      g.startMid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      g.startScale = scale;
      g.startPan = pan;
      setSwipeX(0);
      setPullY(0);
      return;
    }
    g.mode = scale > 1.01 ? 'pan' : 'undecided';
    g.start = local(e);
    g.startPan = pan;
    g.t0 = performance.now();
  };

  const onMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, local(e));
    const g = gesture.current;
    const p = local(e);
    if (g.mode === 'pinch' && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const s = Math.max(0.8, Math.min(MAX_SCALE * 1.15, g.startScale * (dist / g.startDist)));
      // Keep the spot under the fingers under the fingers.
      const k = s / g.startScale;
      setScale(s);
      setPan({ x: mid.x - (g.startMid.x - g.startPan.x) * k, y: mid.y - (g.startMid.y - g.startPan.y) * k });
      return;
    }
    const dx = p.x - g.start.x;
    const dy = p.y - g.start.y;
    if (g.mode === 'pan') {
      setPan(clampPan({ x: g.startPan.x + dx, y: g.startPan.y + dy }, scale));
      return;
    }
    if (g.mode === 'undecided' && Math.hypot(dx, dy) > 8) {
      g.mode = Math.abs(dx) > Math.abs(dy) ? 'swipe' : dy > 0 ? 'pull' : 'none';
    }
    if (g.mode === 'swipe') {
      // A little resistance at the ends.
      const atEnd = (dx > 0 && index === items.length - 1) || (dx < 0 && index === 0);
      setSwipeX(atEnd ? dx * 0.3 : dx);
    } else if (g.mode === 'pull') {
      setPullY(Math.max(0, dy));
    }
  };

  const onUp = (e: React.PointerEvent) => {
    const at = local(e);
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    if (g.mode === 'pinch') {
      if (pointers.current.size === 1) {
        // One finger left: carry on as a drag.
        const [rest] = [...pointers.current.values()];
        g.mode = scale > 1.01 ? 'pan' : 'none';
        g.start = rest;
        g.startPan = pan;
        return;
      }
      setAnimating(true);
      if (scale < 1.05) resetZoom();
      else {
        const s = Math.min(MAX_SCALE, scale);
        setScale(s);
        setPan(clampPan(pan, s));
      }
      g.mode = 'none';
      return;
    }
    if (pointers.current.size > 0) return;
    const dt = performance.now() - g.t0;
    const dx = at.x - g.start.x;
    const dy = at.y - g.start.y;
    const w = stageRef.current?.clientWidth || 360;

    if (g.mode === 'swipe') {
      const fast = Math.abs(dx) / Math.max(1, dt) > 0.5;
      if (Math.abs(dx) > w * 0.22 || (fast && Math.abs(dx) > 30)) go(dx > 0 ? 1 : -1);
      else {
        setAnimating(true);
        setSwipeX(0);
      }
    } else if (g.mode === 'pull') {
      if (dy > 110 || (dy > 40 && dy / Math.max(1, dt) > 0.6)) close();
      else {
        setAnimating(true);
        setPullY(0);
      }
    } else if ((g.mode === 'undecided' || g.mode === 'pan') && Math.hypot(dx, dy) < 10 && dt < 300) {
      // A tap: two quick ones zoom in on that spot, or back out.
      const now = performance.now();
      const prev = lastTap.current;
      if (prev && now - prev.t < 300 && Math.hypot(prev.p.x - at.x, prev.p.y - at.y) < 30) {
        lastTap.current = null;
        setAnimating(true);
        if (scale > 1.01) resetZoom();
        else {
          const s = DOUBLE_TAP_SCALE;
          setScale(s);
          setPan(clampPan({ x: -at.x * (s - 1), y: -at.y * (s - 1) }, s));
        }
      } else lastTap.current = { t: now, p: at };
    }
    g.mode = 'none';
  };

  /* ------------------------------ actions ------------------------------ */

  const src = item ? srcs[item.mediaId] : null;
  const save = async () => {
    if (!src || busy) return;
    setBusy('save');
    try {
      const r = await saveMediaToDevice(src, item.fileBaseName);
      if (r === 'downloaded') onToast('انحفظت الصورة');
    } catch {
      onToast('ما قدرنا نحفظها، جرّب مرة ثانية');
    } finally {
      setBusy(null);
    }
  };
  const share = async () => {
    if (!src || busy) return;
    setBusy('share');
    try {
      const r = await shareMediaFile(src, item.fileBaseName);
      if (r === false) onToast('جهازك ما يدعم المشاركة من هنا');
    } catch {
      onToast('ما قدرنا نشاركها');
    } finally {
      setBusy(null);
    }
  };

  if (!item) return null;
  const pullFade = Math.max(0, 1 - pullY / 350);
  const chrome = scale <= 1.01 && pullY < 10;
  const ease = 'cubic-bezier(0.22,1,0.36,1)';

  const slide = (i: number, offset: number) => {
    const it = items[i];
    if (!it) return null;
    const s = srcs[it.mediaId];
    const current = i === index;
    const transform = current
      ? `translate(${pan.x + swipeX}px, ${pan.y + pullY}px) scale(${scale * (1 - Math.min(pullY, 300) / 1200)})`
      : `translateX(calc(${offset * -100}% + ${swipeX}px))`;
    return (
      <div
        key={it.mediaId}
        className="absolute inset-0 flex items-center justify-center"
        style={{ transform, transition: animating ? `transform 240ms ${ease}` : 'none', willChange: 'transform' }}
      >
        {s ? (
          <img src={s} alt="صورة" draggable={false} decoding="async" className="max-h-full max-w-full select-none object-contain" />
        ) : (
          <span className="h-9 w-9 animate-spin rounded-full border-2 border-[#D4AF37] border-t-transparent" />
        )}
      </div>
    );
  };

  return (
    <SheetPortal>
      <div
        dir="rtl"
        className="fixed inset-0 flex flex-col"
        style={{
          zIndex: zIndex ?? 80,
          background: `rgba(0,0,0,${entered ? pullFade : 0})`,
          transition: animating || !entered ? 'background 200ms ease-out' : 'none',
          fontFamily: "'Tajawal', 'Cairo', sans-serif",
        }}
      >
        {/* Top: who and when, ✕ */}
        <div
          className="absolute inset-x-0 top-0 z-10 flex items-center justify-between gap-2 bg-gradient-to-b from-black/80 to-transparent px-2 pb-6 pt-[calc(env(safe-area-inset-top)+8px)] transition-opacity duration-200"
          style={{ opacity: chrome && entered ? 1 : 0, pointerEvents: chrome ? 'auto' : 'none' }}
        >
          <div className="min-w-0 px-2">
            <p className="truncate text-[15px] font-extrabold text-white">{item.senderName}</p>
            <p className="truncate text-[12px] text-white/60">{item.timeLabel}</p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {items.length > 1 && (
              <span className="rounded-full bg-white/10 px-2.5 py-1 text-[12px] font-bold text-white/80">
                {toAr(index + 1)} من {toAr(items.length)}
              </span>
            )}
            <button type="button" onClick={close} aria-label="سكّر" className="flex h-11 w-11 items-center justify-center rounded-full text-white active:bg-white/10">
              <X weight="bold" className="h-6 w-6" />
            </button>
          </div>
        </div>

        {/* The photos */}
        <div
          ref={stageRef}
          className="relative min-h-0 flex-1 touch-none overflow-hidden"
          style={{
            transform: entered ? 'scale(1)' : 'scale(0.92)',
            opacity: entered ? 1 : 0,
            transition: `transform 220ms ${ease}, opacity 200ms ease-out`,
          }}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onContextMenu={(e) => e.preventDefault()}
        >
          {slide(index - 1, -1)}
          {slide(index + 1, 1)}
          {slide(index, 0)}
        </div>

        {/* Bottom: save, share, reply */}
        <div
          className="absolute inset-x-0 bottom-0 z-10 flex flex-wrap items-center justify-center gap-2 bg-gradient-to-t from-black/80 to-transparent px-3 pb-[calc(env(safe-area-inset-bottom)+12px)] pt-8 transition-opacity duration-200"
          style={{ opacity: chrome && entered ? 1 : 0, pointerEvents: chrome ? 'auto' : 'none' }}
        >
          {extra && <div className="w-full">{extra(item, close)}</div>}
          <button type="button" onClick={save} disabled={!src || !!busy} className="flex h-11 items-center gap-1.5 rounded-full bg-white/10 px-4 text-[13px] font-bold text-white disabled:opacity-50">
            <DownloadSimple weight="duotone" color="#F0CF7C" className="h-5 w-5" />
            حفظ
          </button>
          <button type="button" onClick={share} disabled={!src || !!busy} className="flex h-11 items-center gap-1.5 rounded-full bg-white/10 px-4 text-[13px] font-bold text-white disabled:opacity-50">
            <ShareNetwork weight="duotone" color="#F0CF7C" className="h-5 w-5" />
            مشاركة
          </button>
          {onReply && (
            <button
              type="button"
              onClick={() => {
                onReply(item.msgId);
                close();
              }}
              className="flex h-11 items-center gap-1.5 rounded-full bg-white/10 px-4 text-[13px] font-bold text-white"
            >
              <ArrowBendUpLeft weight="duotone" color="#F0CF7C" className="h-5 w-5" />
              رد
            </button>
          )}
        </div>
      </div>
    </SheetPortal>
  );
};
