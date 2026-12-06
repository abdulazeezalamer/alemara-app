import React, { useCallback, useEffect, useRef, useState } from 'react';
import { STICKER_ANIMATED_MAX } from '../stickerKeys';
import { EditTools, type ToolTab } from './EditTools';
import { OUT, defaultSettings, renderSticker, type EditSettings } from './render';
import { loadSegmenter, maskToCanvas, preloadSegmenter } from './segment';
import type { VideoMakerProps } from './StickerMaker';
import { useEditGestures } from './useEditGestures';
import {
  StickerVideoError,
  captureStickerFrames,
  encodeAnimatedUnder,
  makeHiddenVideo,
  nextSegTime,
  waitLoaded,
} from './videoFrames';

const CHECKER: React.CSSProperties = {
  backgroundColor: '#2a2118',
  backgroundImage:
    'linear-gradient(45deg,#3a2e22 25%,transparent 25%),linear-gradient(-45deg,#3a2e22 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#3a2e22 75%),linear-gradient(-45deg,transparent 75%,#3a2e22 75%)',
  backgroundSize: '24px 24px',
  backgroundPosition: '0 0,0 12px,12px -12px,-12px 0',
};
const ar = (n: number) => n.toLocaleString('ar-EG', { maximumFractionDigits: 1 });

type Phase = 'edit' | 'working' | 'ask-round' | 'error';

/** An animated sticker from a clip: 1–3 s, cut square or round, background off, text, outline. */
export const VideoMaker: React.FC<VideoMakerProps> = ({ file, initialSettings, onCancel, onDone }) => {
  const [s, setS] = useState<EditSettings>(() => ({
    ...defaultSettings(),
    crop: 'square',
    startMs: 0,
    lenMs: 2000,
    ...(initialSettings || {}),
  }));
  const set = useCallback((patch: Partial<EditSettings>) => setS((cur) => ({ ...cur, ...patch })), []);
  const [tab, setTab] = useState<ToolTab>('crop');
  const [textMove, setTextMove] = useState(false);
  const [durationMs, setDurationMs] = useState(0);
  const [phase, setPhase] = useState<Phase>('edit');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  const [bgState, setBgState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const cancelRef = useRef({ cancelled: false });

  useEffect(() => {
    preloadSegmenter('VIDEO');
    loadSegmenter('VIDEO')
      .then(() => setBgState('ready'))
      .catch(() => {
        setBgState('failed');
        set({ removeBg: false });
      });
  }, [set]);

  /* ---- Live preview: the trimmed part, looping, drawn as the sticker ---- */
  const preview = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const sRef = useRef(s);
  sRef.current = s;
  const live = useRef(true);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const { video, done } = makeHiddenVideo(file);
    video.loop = true;
    videoRef.current = video;
    let alive = true;
    let prevMask: Float32Array | null = null;
    let frameNo = 0;
    let lastMask: HTMLCanvasElement | null = null;
    const work = document.createElement('canvas');
    waitLoaded(video)
      .then(async () => {
        if (!alive) return;
        const d = Math.round((video.duration || 0) * 1000);
        setDurationMs(d);
        if (d > 0) set({ lenMs: Math.min(sRef.current.lenMs || 2000, Math.max(1000, d), 3000) });
        const k = Math.min(1, 480 / Math.max(video.videoWidth, video.videoHeight));
        work.width = Math.round(video.videoWidth * k);
        work.height = Math.round(video.videoHeight * k);
        video.currentTime = (sRef.current.startMs || 0) / 1000;
        await video.play().catch(() => {});
        setReady(true);
        const tick = async () => {
          if (!alive) return;
          const cur = sRef.current;
          const start = (cur.startMs || 0) / 1000;
          const end = start + (cur.lenMs || 2000) / 1000;
          if (video.currentTime < start - 0.05 || video.currentTime >= end) video.currentTime = start;
          if (live.current && video.paused) void video.play().catch(() => {});
          if (live.current && preview.current && video.readyState >= 2) {
            const wctx = work.getContext('2d')!;
            wctx.drawImage(video, 0, 0, work.width, work.height);
            // Background off in the preview too, every other frame (keeps the phone cool).
            if (cur.removeBg && frameNo % 2 === 0) {
              const seg = await loadSegmenter('VIDEO').catch(() => null);
              if (seg && alive) {
                const r = seg.segmentForVideo(work, nextSegTime());
                const m = r.confidenceMasks?.[r.confidenceMasks.length - 1];
                if (m) {
                  const out = maskToCanvas(m.getAsFloat32Array(), m.width, m.height, prevMask, 0.45);
                  prevMask = out.values;
                  lastMask = out.canvas;
                }
                r.close();
              }
            }
            frameNo += 1;
            renderSticker({ el: work, w: work.width, h: work.height }, cur.removeBg ? lastMask : null, cur, preview.current);
          }
          const rvfc = (video as unknown as { requestVideoFrameCallback?: (cb: () => void) => number }).requestVideoFrameCallback;
          if (rvfc) rvfc.call(video, () => void tick());
          else requestAnimationFrame(() => void tick());
        };
        void tick();
      })
      .catch(() => alive && setError('جوالك ما قدر يقرأ هالمقطع، جرّب مقطع ثاني'));
    return () => {
      alive = false;
      done();
    };
  }, [file, set]);

  const { handlers } = useEditGestures({ s, set, canvas: preview, lasso: false, textMove, redraw: () => {} });

  /* ---- Making it ---- */
  const make = async (settings: EditSettings) => {
    cancelRef.current = { cancelled: false };
    live.current = false;
    videoRef.current?.pause();
    setPhase('working');
    setProgress(0);
    setError('');
    try {
      const cap = await captureStickerFrames({
        file,
        settings,
        signal: cancelRef.current,
        onProgress: (f) => setProgress(f * 0.6),
      });
      const out = await encodeAnimatedUnder(cap, STICKER_ANIMATED_MAX, {
        signal: cancelRef.current,
        onProgress: (f) => setProgress(0.6 + f * 0.4),
      });
      onDone({ ...out, settings, source: file.size <= 8.5 * 1024 * 1024 ? file : null });
    } catch (e) {
      live.current = true;
      void videoRef.current?.play().catch(() => {});
      const code = e instanceof StickerVideoError ? e.code : 'read';
      if (code === 'cancel') return setPhase('edit');
      if (code === 'bg' && settings.removeBg) return setPhase('ask-round');
      setPhase('edit');
      setError(
        code === 'stall'
          ? 'المقطع وقف وهو يتجهز، جرّب مرة ثانية أو اختر مقطع ثاني'
          : code === 'too-big'
            ? 'الملصق طلع كبير، قصّر المقطع أو خلّه أبسط'
            : 'ما قدرنا نجهّز الملصق من هالمقطع، جرّب مقطع ثاني'
      );
    }
  };

  const maxStart = Math.max(0, durationMs - (s.lenMs || 2000));
  const pct = Math.round(progress * 100);

  return (
    <div className="mx-auto max-w-sm space-y-3" data-video-maker>
      {error && <p className="rounded-xl bg-red-500/15 px-3 py-2 text-center text-[13px] font-bold text-red-200">{error}</p>}
      <div className="relative mx-auto aspect-square w-full max-w-[300px] overflow-hidden rounded-3xl" style={CHECKER}>
        <canvas ref={preview} width={OUT} height={OUT} {...handlers} className="h-full w-full touch-none" aria-label="معاينة الملصق" />
        {!ready && <div className="absolute inset-0 flex items-center justify-center text-[13px] text-[#B9A68A]">نجهّز المقطع…</div>}
      </div>

      {phase === 'edit' && (
        <>
          {/* Trim: where it starts, and how long (1–3 s) */}
          <div className="space-y-1.5 rounded-2xl bg-[#2B1D13] p-3">
            <div className="flex items-center justify-between text-[12.5px] font-bold text-[#B9A68A]">
              <span>من الثانية {ar((s.startMs || 0) / 1000)}</span>
              <span>الطول {ar((s.lenMs || 2000) / 1000)} ث</span>
            </div>
            <div className="relative h-9">
              <div className="absolute inset-x-0 top-1/2 h-2 -translate-y-1/2 rounded-full bg-black/40" />
              {durationMs > 0 && (
                <div
                  className="absolute top-1/2 h-4 -translate-y-1/2 rounded-md bg-[#D4AF37]/60 ring-1 ring-[#F0CF7C]"
                  style={{
                    right: `${((s.startMs || 0) / durationMs) * 100}%`,
                    width: `${((s.lenMs || 2000) / durationMs) * 100}%`,
                  }}
                />
              )}
              <input
                type="range"
                aria-label="بداية المقطع"
                min={0}
                max={maxStart}
                step={50}
                value={Math.min(s.startMs || 0, maxStart)}
                disabled={maxStart <= 0}
                onChange={(e) => set({ startMs: Number(e.target.value) })}
                className="absolute inset-0 h-9 w-full opacity-0"
                dir="rtl"
              />
            </div>
            <input
              type="range"
              aria-label="طول المقطع"
              min={1000}
              max={Math.max(1000, Math.min(3000, durationMs || 3000))}
              step={100}
              value={s.lenMs || 2000}
              onChange={(e) => set({ lenMs: Number(e.target.value), startMs: Math.min(s.startMs || 0, Math.max(0, durationMs - Number(e.target.value))) })}
              className="h-7 w-full accent-[#D4AF37]"
            />
          </div>
          <EditTools
            s={s}
            set={set}
            tab={tab}
            setTab={setTab}
            bgState={bgState}
            textMove={textMove}
            setTextMove={setTextMove}
            video
          />
          <div className="flex gap-2">
            <button type="button" onClick={onCancel} className="h-12 flex-1 rounded-2xl bg-[#2B1D13] text-[14.5px] font-bold text-[#F1E6D4]">
              رجوع
            </button>
            <button
              type="button"
              disabled={!ready}
              onClick={() => void make(s)}
              style={{ background: 'linear-gradient(145deg,#F3D98B,#C99A3A)' }}
              className="h-12 flex-[2] rounded-2xl text-[15px] font-extrabold text-[#1A110B] disabled:opacity-50"
            >
              سوّه ملصق متحرك
            </button>
          </div>
        </>
      )}

      {phase === 'working' && (
        <div className="space-y-3 pt-2 text-center">
          <p className="text-[15px] font-extrabold text-[#F0CF7C]">نجهّز الملصق… {pct.toLocaleString('ar-EG')}٪</p>
          <div className="h-2.5 overflow-hidden rounded-full bg-[#2B1D13]">
            <div className="h-full rounded-full bg-[#D4AF37] transition-[width]" style={{ width: `${Math.max(3, pct)}%` }} />
          </div>
          <button
            type="button"
            onClick={() => (cancelRef.current.cancelled = true)}
            className="h-11 rounded-2xl bg-[#2B1D13] px-6 text-[14px] font-bold text-[#F1E6D4]"
          >
            إلغاء
          </button>
        </div>
      )}

      {phase === 'ask-round' && (
        <div className="space-y-3 rounded-2xl bg-[#2B1D13] p-4 text-center">
          <p className="text-[15px] font-extrabold text-[#F1E6D4]">ما قدرنا نشيل الخلفية من هالمقطع</p>
          <p className="text-[13.5px] text-[#B9A68A]">نسويه بخلفيته بإطار دائري؟</p>
          <div className="flex gap-2">
            <button type="button" onClick={() => setPhase('edit')} className="h-12 flex-1 rounded-2xl bg-black/30 text-[14px] font-bold text-[#F1E6D4]">
              لا، رجوع
            </button>
            <button
              type="button"
              onClick={() => {
                const round = { ...s, removeBg: false, crop: 'circle' as const, outline: true };
                setS(round);
                void make(round);
              }}
              style={{ background: 'linear-gradient(145deg,#F3D98B,#C99A3A)' }}
              className="h-12 flex-[2] rounded-2xl text-[14.5px] font-extrabold text-[#1A110B]"
            >
              إيه سوّه دائري
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default VideoMaker;
