/**
 * Frames of a short clip for an animated sticker, on the phone.
 * iPhone notes (same as the story composer): the <video> must stay in the page and not be
 * hidden (2×2 px, opacity 0.01, playsInline) or Safari stops giving frames; a frame is
 * taken when the phone says it was shown (requestVideoFrameCallback, else two animation
 * frames), and a watchdog gives up when nothing moved for 6 seconds.
 */
import { renderSticker, type EditSettings } from './render';
import { loadSegmenter, maskToCanvas } from './segment';
import { canvasRGBA, encodeAnimatedWebP, encodeWebPUnder, type AnimFrame } from './webp';

export const CAPTURE_FPS = 15;
const STALL_MS = 6000;
const BG_LIMIT_MS = 25000;

export class StickerVideoError extends Error {
  constructor(public code: 'read' | 'stall' | 'bg' | 'cancel' | 'too-big') {
    super(code);
  }
}

type RVFC = (cb: () => void) => number;

/** A <video> for the clip, in the page but invisible (see above). */
export function makeHiddenVideo(file: Blob): { video: HTMLVideoElement; done: () => void } {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.defaultMuted = true;
  video.playsInline = true;
  video.setAttribute('playsinline', '');
  video.setAttribute('webkit-playsinline', '');
  video.preload = 'auto';
  video.src = url;
  Object.assign(video.style, {
    position: 'fixed',
    left: '0',
    top: '0',
    width: '2px',
    height: '2px',
    opacity: '0.01',
    pointerEvents: 'none',
    zIndex: '-1',
  });
  document.body.appendChild(video);
  return {
    video,
    done: () => {
      video.pause();
      video.removeAttribute('src');
      video.load();
      video.remove();
      URL.revokeObjectURL(url);
    },
  };
}

export function waitLoaded(video: HTMLVideoElement, ms = 15000): Promise<void> {
  if (video.readyState >= 2 && video.videoWidth) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const t = window.setTimeout(() => reject(new StickerVideoError('read')), ms);
    video.onloadeddata = () => {
      window.clearTimeout(t);
      if (!video.videoWidth) reject(new StickerVideoError('read'));
      else resolve();
    };
    video.onerror = () => {
      window.clearTimeout(t);
      reject(new StickerVideoError('read'));
    };
    video.load();
  });
}

/** Resolves once the frame at `t` seconds is on screen. */
function seekFrame(video: HTMLVideoElement, t: number): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    const rvfc = (video as unknown as { requestVideoFrameCallback?: RVFC }).requestVideoFrameCallback;
    if (rvfc) rvfc.call(video, () => finish());
    video.onseeked = () => {
      // Without rVFC (or if it never comes for a paused video): two animation frames.
      requestAnimationFrame(() => requestAnimationFrame(() => window.setTimeout(finish, rvfc ? 120 : 0)));
    };
    window.setTimeout(finish, 3000);
    video.currentTime = Math.max(0, t);
  });
}

let segClock = 0;
/** MediaPipe wants ever-growing timestamps across all calls. */
export const nextSegTime = () => (segClock = Math.max(segClock + 1, Math.round(performance.now())));

export interface CaptureResult {
  frames: Uint8Array[];
  fps: number;
}

/** All the frames of [startMs, startMs+lenMs] at 15 fps, finished (cut, outline, text). */
export async function captureStickerFrames(p: {
  file: Blob;
  settings: EditSettings;
  signal: { cancelled: boolean };
  onProgress: (f: number) => void;
}): Promise<CaptureResult> {
  const { video, done } = makeHiddenVideo(p.file);
  const t0 = performance.now();
  let lastProgress = performance.now();
  let stalled = false;
  const watchdog = window.setInterval(() => {
    if (performance.now() - lastProgress > STALL_MS) stalled = true;
  }, 500);
  const check = () => {
    if (p.signal.cancelled) throw new StickerVideoError('cancel');
    if (stalled) throw new StickerVideoError('stall');
    if (p.settings.removeBg && performance.now() - t0 > BG_LIMIT_MS) throw new StickerVideoError('bg');
  };
  try {
    await waitLoaded(video);
    check();
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const k = Math.min(1, 720 / Math.max(vw, vh));
    const work = document.createElement('canvas');
    work.width = Math.max(2, Math.round(vw * k));
    work.height = Math.max(2, Math.round(vh * k));
    const wctx = work.getContext('2d', { willReadFrequently: true })!;

    let seg: Awaited<ReturnType<typeof loadSegmenter>> | null = null;
    if (p.settings.removeBg) {
      seg = await Promise.race([
        loadSegmenter('VIDEO'),
        new Promise<never>((_, rej) => window.setTimeout(() => rej(new StickerVideoError('bg')), 20000)),
      ]).catch(() => {
        throw new StickerVideoError('bg');
      });
    }
    lastProgress = performance.now();

    const startS = (p.settings.startMs || 0) / 1000;
    const lenS = Math.min(3, Math.max(1, (p.settings.lenMs || 2000) / 1000), Math.max(0.5, video.duration - startS || 3));
    const n = Math.max(2, Math.round(lenS * CAPTURE_FPS));
    const frames: Uint8Array[] = [];
    let prev: Float32Array | null = null;
    for (let i = 0; i < n; i += 1) {
      check();
      await seekFrame(video, startS + i / CAPTURE_FPS);
      check();
      wctx.drawImage(video, 0, 0, work.width, work.height);
      let mask: HTMLCanvasElement | null = null;
      if (seg) {
        const r = seg.segmentForVideo(work, nextSegTime());
        const m = r.confidenceMasks?.[r.confidenceMasks.length - 1];
        if (m) {
          // Steadied with the frame before: edges don't flicker.
          const out = maskToCanvas(m.getAsFloat32Array(), m.width, m.height, prev, 0.45);
          prev = out.values;
          mask = out.canvas;
        }
        r.close();
      }
      const frame = renderSticker({ el: work, w: work.width, h: work.height }, mask, p.settings);
      frames.push(canvasRGBA(frame));
      lastProgress = performance.now();
      p.onProgress((i + 1) / n);
    }
    // Nobody found in the whole clip: the background stays (the caller asks).
    if (seg && prev) {
      let sum = 0;
      for (let i = 0; i < prev.length; i += 1) sum += prev[i];
      if (sum / prev.length < 0.03) throw new StickerVideoError('bg');
    }
    return { frames, fps: CAPTURE_FPS };
  } finally {
    window.clearInterval(watchdog);
    done();
  }
}

/**
 * Animated WebP under `max` bytes. Too big: fewer frames a second (15 → 12 → 10), then a
 * lower quality, then a shorter clip.
 */
export async function encodeAnimatedUnder(
  cap: CaptureResult,
  max: number,
  p: { signal: { cancelled: boolean }; onProgress: (f: number) => void }
): Promise<{ file: Blob; thumb: Blob; durationMs: number }> {
  const plans: Array<{ fps: number; q: number; keep: number }> = [
    { fps: 15, q: 72, keep: 1 },
    { fps: 12, q: 72, keep: 1 },
    { fps: 10, q: 72, keep: 1 },
    { fps: 10, q: 55, keep: 1 },
    { fps: 10, q: 40, keep: 1 },
    { fps: 10, q: 28, keep: 1 },
    { fps: 10, q: 28, keep: 0.75 },
    { fps: 10, q: 22, keep: 0.5 },
  ];
  const total = cap.frames.length;
  let i = 0;
  while (i < plans.length) {
    if (p.signal.cancelled) throw new StickerVideoError('cancel');
    const plan = plans[i];
    const lenS = (total / cap.fps) * plan.keep;
    const count = Math.max(2, Math.round(lenS * plan.fps));
    const dur = Math.round(1000 / plan.fps);
    const frames: AnimFrame[] = Array.from({ length: count }, (_, j) => ({
      data: cap.frames[Math.min(total - 1, Math.round((j * cap.fps) / plan.fps))],
      duration: dur,
    }));
    const file = await encodeAnimatedWebP(512, 512, frames, plan.q);
    p.onProgress((i + 1) / plans.length);
    if (file.size <= max) {
      const first = document.createElement('canvas');
      first.width = 512;
      first.height = 512;
      first.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(cap.frames[0]), 512, 512), 0, 0);
      const thumb = await encodeWebPUnder(first, 100 * 1024);
      return { file, thumb, durationMs: count * dur };
    }
    // Far over: skip a step.
    i += file.size > max * 1.8 ? 2 : 1;
  }
  throw new StickerVideoError('too-big');
}
