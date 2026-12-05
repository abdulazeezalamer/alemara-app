import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, DownloadSimple, Pause, Play, ShareNetwork } from '@phosphor-icons/react';
import { SheetPortal } from './SheetPortal';
import { saveMediaToDevice, shareMediaFile } from '../utils/chatLocal';

export interface MediaViewerItem {
  kind: 'image' | 'video';
  /** Loaded data/object URL, or null while loading. */
  src: string | null;
  senderName: string;
  timeLabel: string;
  fileBaseName: string;
}

const fmt = (s: number) => {
  const safe = Math.max(0, Math.floor(s || 0));
  return `${Math.floor(safe / 60)}:${(safe % 60).toString().padStart(2, '0')}`;
};

/** WhatsApp-style full-screen viewer: fitted to the screen, swipe down or back to close. */
export const MediaViewer: React.FC<{
  item: MediaViewerItem;
  onClose: () => void;
  onToast: (text: string) => void;
}> = ({ item, onClose, onToast }) => {
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState<'save' | 'share' | null>(null);
  const startRef = useRef<{ x: number; y: number } | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);

  // Close on browser/hardware back.
  useEffect(() => {
    const onPop = () => onClose();
    window.history.pushState({ mediaViewer: true }, '');
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      if (window.history.state?.mediaViewer) window.history.back();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onPointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('button, input')) return;
    startRef.current = { x: e.clientX, y: e.clientY };
    setDragging(true);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!startRef.current) return;
    const dy = e.clientY - startRef.current.y;
    setDragY(Math.max(0, dy));
  };
  const onPointerEnd = () => {
    if (!startRef.current) return;
    startRef.current = null;
    setDragging(false);
    if (dragY > 110) onClose();
    else setDragY(0);
  };

  const handleSave = async () => {
    if (!item.src || busy) return;
    setBusy('save');
    try {
      const r = await saveMediaToDevice(item.src, item.fileBaseName);
      if (r === 'downloaded') onToast(item.kind === 'image' ? 'انحفظت الصورة' : 'انحفظ المقطع');
    } catch {
      onToast('ما قدرنا نحفظه، جرّب مرة ثانية');
    } finally {
      setBusy(null);
    }
  };

  const handleShare = async () => {
    if (!item.src || busy) return;
    setBusy('share');
    try {
      const r = await shareMediaFile(item.src, item.fileBaseName);
      if (r === false) onToast('جهازك ما يدعم المشاركة من هنا');
    } catch {
      onToast('ما قدرنا نشاركه');
    } finally {
      setBusy(null);
    }
  };

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) v.play().catch(() => {});
    else v.pause();
  };

  const progress = duration > 0 ? (time / duration) * 100 : 0;
  const fade = Math.max(0.35, 1 - dragY / 400);

  return (
    <SheetPortal>
      <div
        dir="rtl"
        className="chat-fade-in fixed inset-0 z-[80] flex flex-col"
        style={{ background: `rgba(0,0,0,${fade})`, fontFamily: "'Tajawal', 'Cairo', sans-serif" }}
      >
        {/* Top bar */}
        <div
          className="flex items-center justify-between gap-2 bg-gradient-to-b from-black/80 to-transparent px-2 pb-3 pt-[calc(env(safe-area-inset-top)+8px)]"
          style={{ opacity: dragY > 0 ? fade : 1 }}
        >
          <div className="flex min-w-0 items-center gap-1">
            <button
              type="button"
              onClick={onClose}
              aria-label="رجوع"
              className="flex h-11 w-11 items-center justify-center rounded-full text-white active:bg-white/10"
            >
              <ArrowRight weight="duotone" className="h-6 w-6" />
            </button>
            <div className="min-w-0">
              <p className="truncate text-[15px] font-extrabold text-white">{item.senderName}</p>
              <p className="truncate text-[12px] text-white/60">{item.timeLabel}</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={handleSave}
              disabled={!item.src || !!busy}
              className="flex h-11 items-center gap-1.5 rounded-full px-3 text-[13px] font-bold text-white active:bg-white/10 disabled:opacity-50"
            >
              <DownloadSimple weight="duotone" color="#F0CF7C" className="h-5 w-5" />
              حفظ
            </button>
            <button
              type="button"
              onClick={handleShare}
              disabled={!item.src || !!busy}
              className="flex h-11 items-center gap-1.5 rounded-full px-3 text-[13px] font-bold text-white active:bg-white/10 disabled:opacity-50"
            >
              <ShareNetwork weight="duotone" color="#F0CF7C" className="h-5 w-5" />
              مشاركة
            </button>
          </div>
        </div>

        {/* Media */}
        <div
          className="relative flex min-h-0 flex-1 touch-none items-center justify-center"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          onPointerCancel={onPointerEnd}
          style={{
            transform: `translateY(${dragY}px) scale(${1 - Math.min(dragY, 300) / 1500})`,
            transition: dragging ? 'none' : 'transform 220ms cubic-bezier(0.22,1,0.36,1)',
          }}
        >
          {!item.src ? (
            <span className="h-9 w-9 animate-spin rounded-full border-2 border-[#D4AF37] border-t-transparent" />
          ) : item.kind === 'image' ? (
            <img
              draggable={false}
              src={item.src}
              alt="صورة"
              decoding="async"
              className="max-h-full max-w-full select-none object-contain"
            />
          ) : (
            <video
              ref={videoRef}
              src={item.src}
              autoPlay
              playsInline
              onClick={togglePlay}
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
              onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
              onEnded={() => setPlaying(false)}
              className="max-h-full max-w-full object-contain"
            />
          )}

          {item.kind === 'video' && item.src && !playing && (
            <button
              type="button"
              onClick={togglePlay}
              aria-label="شغّل"
              className="absolute flex h-16 w-16 items-center justify-center rounded-full bg-black/55 ring-1 ring-white/30 backdrop-blur-sm"
            >
              <Play weight="fill" className="h-7 w-7 translate-x-[1px] text-white" />
            </button>
          )}
        </div>

        {/* Video controls */}
        {item.kind === 'video' && item.src && (
          <div
            className="flex items-center gap-3 bg-gradient-to-t from-black/80 to-transparent px-4 pb-[calc(env(safe-area-inset-bottom)+14px)] pt-4"
            style={{ opacity: dragY > 0 ? fade : 1 }}
          >
            <button
              type="button"
              onClick={togglePlay}
              aria-label={playing ? 'وقّف' : 'شغّل'}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#F0CF7C] to-[#C99A3A] text-[#1A110B]"
            >
              {playing ? (
                <Pause weight="fill" className="h-4 w-4" />
              ) : (
                <Play weight="fill" className="h-4 w-4 translate-x-[1px]" />
              )}
            </button>
            <span className="w-10 shrink-0 text-center text-[12px] tabular-nums text-white/80">
              {fmt(time)}
            </span>
            <div className="relative h-8 flex-1">
              <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 overflow-hidden rounded-full bg-white/25">
                <div
                  className="absolute inset-y-0 right-0 rounded-full bg-[#D4AF37]"
                  style={{ width: `${progress}%` }}
                />
              </div>
              <input
                type="range"
                dir="rtl"
                min={0}
                max={duration || 0}
                step={0.1}
                value={Math.min(time, duration || 0)}
                onChange={(e) => {
                  const t = Number(e.target.value);
                  setTime(t);
                  if (videoRef.current) videoRef.current.currentTime = t;
                }}
                aria-label="تقدّم المقطع"
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              />
            </div>
            <span className="w-10 shrink-0 text-center text-[12px] tabular-nums text-white/80">
              {fmt(duration)}
            </span>
          </div>
        )}
      </div>
    </SheetPortal>
  );
};
