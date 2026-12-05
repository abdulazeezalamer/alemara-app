import { useSyncExternalStore } from 'react';

/**
 * One audio player for the whole app (voice notes), and one rule for every sound:
 * only one thing plays at a time.
 *
 * - All voice notes share a single <audio>: starting one stops the other, and its
 *   button goes back to ▶ by itself. One element also keeps iOS happy when the next
 *   voice note auto-plays after the previous one ends.
 * - Any page <video>/<audio> with sound (chat videos, stories) stops the voice note,
 *   and a voice note stops them. Live call streams (srcObject) are never touched.
 * - When a voice note ends, the next one plays if it is from the same person, right
 *   after it (like WhatsApp); otherwise playback stops.
 */

export interface VoiceSource {
  /** Resolves to a playable URL (blob:), or null when it can't be loaded. */
  load: () => Promise<string | null>;
  /** The voice note to continue with when this one ends (same sender, next message). */
  nextId: string | null;
}

export interface VoiceState {
  id: string | null;
  playing: boolean;
  loading: boolean;
  failedId: string | null;
  time: number;
  duration: number;
}

// 44-byte empty WAV: played synchronously on the first tap to unlock the element on iOS.
const SILENT_WAV = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';

let state: VoiceState = { id: null, playing: false, loading: false, failedId: null, time: 0, duration: 0 };
const listeners = new Set<() => void>();
const sources = new Map<string, VoiceSource>();
const urlCache = new Map<string, string>();
let audio: HTMLAudioElement | null = null;
let unlocked = false;
/** Bumped on every play request; a slow load for an older request is dropped. */
let requestSeq = 0;

const set = (patch: Partial<VoiceState>) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
};

/** Page media that counts as "sound": not a live call stream, not muted. */
const isSoundMedia = (el: HTMLMediaElement) => !el.srcObject && !el.muted && el !== audio;

/** Pauses every page video/audio with sound, except `keep`. */
function pausePageMedia(keep?: HTMLMediaElement | null) {
  if (typeof document === 'undefined') return;
  document.querySelectorAll<HTMLMediaElement>('video, audio').forEach((el) => {
    if (el !== keep && !el.paused && isSoundMedia(el)) el.pause();
  });
}

function getAudio(): HTMLAudioElement {
  if (audio) return audio;
  const el = new Audio();
  el.preload = 'auto';
  el.setAttribute('playsinline', '');
  el.addEventListener('play', () => {
    if (el.src === SILENT_WAV) return;
    pausePageMedia();
    set({ playing: true });
  });
  el.addEventListener('pause', () => set({ playing: false }));
  el.addEventListener('timeupdate', () => {
    if (el.src !== SILENT_WAV) set({ time: el.currentTime });
  });
  el.addEventListener('loadedmetadata', () => {
    const d = el.duration;
    if (el.src !== SILENT_WAV && d && Number.isFinite(d) && d > 0) set({ duration: d });
  });
  el.addEventListener('ended', () => {
    if (el.src === SILENT_WAV) return;
    const next = state.id ? sources.get(state.id)?.nextId : null;
    set({ playing: false, time: 0 });
    if (next && sources.has(next)) void playVoice(next);
    else set({ id: null });
  });
  audio = el;
  return el;
}

// Any page media starting with sound stops the voice note and the other media.
if (typeof document !== 'undefined') {
  document.addEventListener(
    'play',
    (e) => {
      const el = e.target;
      if (!(el instanceof HTMLMediaElement) || !isSoundMedia(el)) return;
      if (audio && !audio.paused) audio.pause();
      pausePageMedia(el);
    },
    true
  );
  // Unmuting a playing video counts as starting its sound.
  document.addEventListener(
    'volumechange',
    (e) => {
      const el = e.target;
      if (!(el instanceof HTMLMediaElement) || el.paused || !isSoundMedia(el)) return;
      if (audio && !audio.paused) audio.pause();
      pausePageMedia(el);
    },
    true
  );
}

/** A voice-note bubble tells the player how to load it and what comes next. */
export function registerVoice(id: string, source: VoiceSource): () => void {
  sources.set(id, source);
  return () => {
    if (sources.get(id) === source) sources.delete(id);
  };
}

export async function playVoice(id: string): Promise<void> {
  const el = getAudio();
  const seq = ++requestSeq;
  pausePageMedia();
  if (state.id === id && el.src && el.src !== SILENT_WAV && !state.loading) {
    // Same note, paused: resume.
    try {
      await el.play();
    } catch {
      set({ playing: false });
    }
    return;
  }
  if (!el.paused) el.pause();
  if (!unlocked) {
    // Must happen inside the tap, before any await.
    unlocked = true;
    el.src = SILENT_WAV;
    el.play().catch(() => {});
  }
  set({ id, loading: true, failedId: null, time: 0, duration: 0, playing: false });
  let url = urlCache.get(id) || null;
  if (!url) {
    try {
      url = (await sources.get(id)?.load()) ?? null;
    } catch {
      url = null;
    }
    if (url) {
      urlCache.set(id, url);
      if (urlCache.size > 40) urlCache.delete(urlCache.keys().next().value as string);
    }
  }
  if (seq !== requestSeq) return; // Something else was tapped meanwhile.
  if (!url) {
    set({ id: null, loading: false, failedId: id });
    return;
  }
  el.src = url;
  set({ loading: false });
  try {
    await el.play();
  } catch {
    if (seq === requestSeq) set({ playing: false });
  }
}

export function pauseVoice() {
  audio?.pause();
}

export function seekVoice(id: string, t: number) {
  if (!audio || state.id !== id || !Number.isFinite(t)) return;
  audio.currentTime = t;
  set({ time: t });
}

/** Stops just the voice note (leaving a chat). */
export function stopVoice() {
  requestSeq += 1;
  audio?.pause();
  set({ id: null, playing: false, loading: false, time: 0 });
}

/** Stops the voice note and any page media with sound (e.g. a call is starting). */
export function stopAllMedia() {
  requestSeq += 1;
  if (audio) {
    audio.pause();
    if (state.id) audio.currentTime = 0;
  }
  set({ id: null, playing: false, loading: false, time: 0 });
  pausePageMedia();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
const getSnapshot = () => state;

/** The shared player's state. */
export const useVoicePlayer = () => useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

export interface VoiceView {
  active: boolean;
  playing: boolean;
  loading: boolean;
  failed: boolean;
  time: number;
  duration: number;
}
const IDLE: VoiceView = { active: false, playing: false, loading: false, failed: false, time: 0, duration: 0 };
const FAILED: VoiceView = { ...IDLE, failed: true };
const viewCache = new Map<string, VoiceView>();

/** One bubble's view of the player; bubbles that aren't playing don't re-render. */
export function useVoiceView(id: string): VoiceView {
  const snap = () => {
    if (state.id !== id) return state.failedId === id ? FAILED : IDLE;
    const prev = viewCache.get(id);
    if (
      prev &&
      prev.playing === state.playing &&
      prev.loading === state.loading &&
      prev.time === state.time &&
      prev.duration === state.duration
    ) {
      return prev;
    }
    const next: VoiceView = {
      active: true,
      playing: state.playing,
      loading: state.loading,
      failed: false,
      time: state.time,
      duration: state.duration,
    };
    viewCache.set(id, next);
    return next;
  };
  return useSyncExternalStore(subscribe, snap, snap);
}
