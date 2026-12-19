/**
 * Prepares a story video on the phone: plays the wanted part into a canvas and records it at 720p
 * (~1.2 Mbps), in real time. One player is used for all the parts of a long video: it is started
 * inside the person's tap, so the phone lets it play with sound later too.
 */
export const STORY_PART_SEC = 40;
export const STORY_MAX_PARTS = 3;

export interface StoryPart {
  start: number;
  secs: number;
}

/** Cuts [from, …] into parts of up to 40 seconds, at most three. A tail under 1.5 s is dropped. */
export function storyParts(duration: number, from: number, all: boolean): StoryPart[] {
  const total = Math.min(Math.max(1, duration - from), STORY_PART_SEC * (all ? STORY_MAX_PARTS : 1));
  const out: StoryPart[] = [];
  for (let at = 0; at < total && (at === 0 || total - at >= 1.5); at += STORY_PART_SEC) {
    out.push({ start: from + at, secs: Math.min(STORY_PART_SEC, total - at) });
  }
  return out;
}

/** The screen went off, he left the app, or the player got stuck: the part can be done again. */
export class StoryStopped extends Error {}
/** This phone can't read the video at all. */
export class StoryUnreadable extends Error {}

const recorderType = () =>
  typeof MediaRecorder === 'undefined' || typeof HTMLCanvasElement.prototype.captureStream !== 'function'
    ? ''
    : ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find((t) =>
        MediaRecorder.isTypeSupported?.(t)
      ) || '';

export class StoryVideoCutter {
  private video: HTMLVideoElement;
  private url: string;
  private ctx: AudioContext | null = null;
  private sound: MediaStreamAudioDestinationNode | null = null;
  private type = recorderType();
  private primed: Promise<void> = Promise.resolve();

  constructor(file: Blob) {
    this.url = URL.createObjectURL(file);
    const v = document.createElement('video');
    v.playsInline = true;
    v.preload = 'auto';
    v.src = this.url;
    this.video = v;
  }

  get supported() {
    return this.type !== '';
  }

  /** Call straight from a tap, before any await. Nothing is heard: the sound goes to the recording only. */
  prime() {
    const v = this.video;
    if (!this.ctx) {
      try {
        const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new AC();
        const dest = ctx.createMediaStreamDestination();
        ctx.createMediaElementSource(v).connect(dest);
        this.ctx = ctx;
        this.sound = dest;
      } catch {
        v.muted = true;
      }
    }
    void this.ctx?.resume().catch(() => {});
    this.primed = v
      .play()
      .then(() => v.pause())
      .catch(() => {});
  }

  private async load() {
    const v = this.video;
    if (v.readyState < 2) {
      await new Promise<void>((resolve, reject) => {
        const t = window.setTimeout(() => reject(new StoryUnreadable('timeout')), 15000);
        v.onloadeddata = () => (window.clearTimeout(t), resolve());
        v.onerror = () => (window.clearTimeout(t), reject(new StoryUnreadable(v.error?.message || 'error')));
        if (v.error) v.onerror?.(new Event('error'));
      });
    }
    if (!v.videoWidth || !v.videoHeight) throw new StoryUnreadable('no picture');
  }

  async cut(
    part: StoryPart,
    opts: { onProgress?: (f: number) => void; signal?: AbortSignal } = {}
  ): Promise<{ blob: Blob; mimeType: string; durationSec: number }> {
    const v = this.video;
    await Promise.race([this.primed, new Promise((r) => window.setTimeout(r, 4000))]);
    await this.load();
    if (document.visibilityState === 'hidden') throw new StoryStopped('hidden');
    v.pause();
    const scale = Math.min(1, 720 / Math.min(v.videoWidth, v.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(2, Math.round((v.videoWidth * scale) / 2) * 2);
    canvas.height = Math.max(2, Math.round((v.videoHeight * scale) / 2) * 2);
    const draw2d = canvas.getContext('2d');
    if (!draw2d) throw new Error('canvas');

    if (Math.abs(v.currentTime - part.start) > 0.05) {
      await new Promise<void>((r) => {
        const t = window.setTimeout(r, 4000);
        v.onseeked = () => (window.clearTimeout(t), r());
        v.currentTime = part.start;
      });
    }
    void this.ctx?.resume().catch(() => {});
    draw2d.drawImage(v, 0, 0, canvas.width, canvas.height);

    const picture = canvas.captureStream(30);
    const stream = new MediaStream(picture.getVideoTracks());
    this.sound?.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
    const recorder = new MediaRecorder(stream, { mimeType: this.type, videoBitsPerSecond: 1_200_000, audioBitsPerSecond: 64_000 });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data);

    const endAt = part.start + part.secs;
    let raf = 0;
    let watch = 0;
    let onHide = () => {};
    let onAbort = () => {};
    try {
      await new Promise<void>((resolve, reject) => {
        recorder.onerror = () => reject(new StoryStopped('recorder'));
        onHide = () => document.visibilityState === 'hidden' && reject(new StoryStopped('hidden'));
        onAbort = () => reject(new DOMException('cancelled', 'AbortError'));
        document.addEventListener('visibilitychange', onHide);
        opts.signal?.addEventListener('abort', onAbort);
        if (opts.signal?.aborted) return onAbort();
        recorder.start(1000);
        v.play().catch((e) => reject(new StoryStopped(String(e?.name || e))));
        const step = () => {
          draw2d.drawImage(v, 0, 0, canvas.width, canvas.height);
          opts.onProgress?.(Math.max(0, Math.min(1, (v.currentTime - part.start) / part.secs)));
          if (v.currentTime >= endAt || v.ended) return resolve();
          raf = requestAnimationFrame(step);
        };
        raf = requestAnimationFrame(step);
        // A player that doesn't move must not hang forever.
        let lastT = -1;
        let still = 0;
        watch = window.setInterval(() => {
          still = v.currentTime === lastT ? still + 1 : 0;
          lastT = v.currentTime;
          if (still >= 10) reject(new StoryStopped('stuck'));
        }, 1000);
      });
      v.pause();
      const durationSec = Math.max(1, Math.round(Math.min(part.secs, v.currentTime - part.start)));
      await new Promise<void>((r) => {
        const t = window.setTimeout(r, 5000);
        recorder.onstop = () => (window.clearTimeout(t), r());
        if (recorder.state === 'inactive') r();
        else recorder.stop();
      });
      const mimeType = this.type.split(';')[0];
      const blob = new Blob(chunks, { type: mimeType });
      if (blob.size < 1000) throw new StoryStopped('empty');
      return { blob, mimeType, durationSec };
    } finally {
      cancelAnimationFrame(raf);
      window.clearInterval(watch);
      document.removeEventListener('visibilitychange', onHide);
      opts.signal?.removeEventListener('abort', onAbort);
      v.pause();
      if (recorder.state !== 'inactive') recorder.stop();
      picture.getTracks().forEach((t) => t.stop());
    }
  }

  dispose() {
    this.video.pause();
    this.video.removeAttribute('src');
    this.video.load();
    void this.ctx?.close().catch(() => {});
    URL.revokeObjectURL(this.url);
  }
}
