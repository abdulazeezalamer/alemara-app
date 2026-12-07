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
 * - The radio (الديوانية «شغال الآن») is the one sound underneath: it goes quiet while
 *   a voice note, a video, a story with sound, a call or the voice majlis is on, and
 *   comes back by itself when they are done (if the member had it on).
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

/* Playback speed of voice notes (1× / 1.5× / 2×): kept on this phone only, nothing is saved online. */
export const VOICE_RATES = [1, 1.5, 2] as const;
const RATE_KEY = 'alemara:voiceRate';
let voiceRate: number = (() => {
  try {
    const r = Number(typeof localStorage !== 'undefined' ? localStorage.getItem(RATE_KEY) : 1);
    return (VOICE_RATES as readonly number[]).includes(r) ? r : 1;
  } catch {
    return 1;
  }
})();
const rateListeners = new Set<() => void>();

function applyRate(el: HTMLAudioElement) {
  // A new source resets playbackRate to defaultPlaybackRate, so both are set, and again on play.
  el.defaultPlaybackRate = voiceRate;
  el.playbackRate = voiceRate;
  const p = el as HTMLAudioElement & { preservesPitch?: boolean; webkitPreservesPitch?: boolean };
  p.preservesPitch = true;
  p.webkitPreservesPitch = true;
}

/** 1× → 1.5× → 2× → 1×, for the voice note that is playing and the ones after it. */
export function cycleVoiceRate() {
  const i = (VOICE_RATES as readonly number[]).indexOf(voiceRate);
  voiceRate = VOICE_RATES[(i + 1) % VOICE_RATES.length];
  try {
    localStorage.setItem(RATE_KEY, String(voiceRate));
  } catch {
    // private mode: the speed just isn't remembered
  }
  if (audio) applyRate(audio);
  rateListeners.forEach((l) => l());
}

const subscribeRate = (l: () => void) => {
  rateListeners.add(l);
  return () => {
    rateListeners.delete(l);
  };
};
export const useVoiceRate = () => useSyncExternalStore(subscribeRate, () => voiceRate, () => 1);
const listeners = new Set<() => void>();
const sources = new Map<string, VoiceSource>();
const urlCache = new Map<string, string>();
let audio: HTMLAudioElement | null = null;
let unlocked = false;
/** Bumped on every play request; a slow load for an older request is dropped. */
let requestSeq = 0;

/* The radio channel's state (the code is at the bottom of the file). */
let radioEl: HTMLAudioElement | null = null;
/** Until then the radio stays down (a call is starting). */
let quietUntil = 0;

const set = (patch: Partial<VoiceState>) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
};

/** Page media that counts as "sound": not a live call stream, not muted. */
const isSoundMedia = (el: HTMLMediaElement) => !el.srcObject && !el.muted && el !== audio && el !== radioEl;
/** Page media playing with sound right now (the radio waits for them). */
const soundMedia = new Set<HTMLMediaElement>();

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
    applyRate(el);
    gameInterrupt?.();
    pausePageMedia();
    set({ playing: true });
    syncRadio();
  });
  el.addEventListener('pause', () => {
    set({ playing: false });
    syncRadioSoon();
  });
  el.addEventListener('timeupdate', () => {
    if (el.src !== SILENT_WAV) set({ time: el.currentTime });
  });
  el.addEventListener('loadedmetadata', () => {
    const d = el.duration;
    if (el.src !== SILENT_WAV && d && Number.isFinite(d) && d > 0) set({ duration: d });
    if (el.src !== SILENT_WAV) applyRate(el);
  });
  el.addEventListener('ended', () => {
    if (el.src === SILENT_WAV) return;
    const next = state.id ? sources.get(state.id)?.nextId : null;
    set({ playing: false, time: 0 });
    if (next && sources.has(next)) void playVoice(next);
    else set({ id: null });
    syncRadioSoon();
  });
  applyRate(el);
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
      soundMedia.add(el);
      syncRadio();
    },
    true
  );
  // When it stops (paused, ended, muted, emptied) the radio may come back.
  for (const type of ['pause', 'ended', 'emptied', 'volumechange']) {
    document.addEventListener(
      type,
      (e) => {
        const el = e.target;
        if (!(el instanceof HTMLMediaElement) || !soundMedia.has(el)) return;
        if (el.paused || el.ended || el.muted) {
          soundMedia.delete(el);
          syncRadioSoon();
        }
      },
      true
    );
  }
  // Unmuting a playing video counts as starting its sound.
  document.addEventListener(
    'volumechange',
    (e) => {
      const el = e.target;
      if (!(el instanceof HTMLMediaElement) || el.paused || !isSoundMedia(el)) return;
      if (audio && !audio.paused) audio.pause();
      pausePageMedia(el);
      soundMedia.add(el);
      syncRadio();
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
  // A game (الألعاب الفردية) pauses and goes quiet too.
  gameInterrupt?.();
  requestSeq += 1;
  if (audio) {
    audio.pause();
    if (state.id) audio.currentTime = 0;
  }
  set({ id: null, playing: false, loading: false, time: 0 });
  pausePageMedia();
  // A call is starting: the radio stays down (its hold follows in the same render).
  quietUntil = Date.now() + 1500;
  radioEl?.pause();
  syncRadioSoon(1600);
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

/* ======================= The radio (one background channel) ======================= */

export interface RadioTrack {
  /** The clip's media id. */
  id: string;
  /** Resolves to a playable URL (blob:), or null. */
  load: () => Promise<string | null>;
  /** When position 0 was, on this phone's clock (server startedAt minus the clock offset). */
  startMs: number;
  durationSec: number;
}

export interface RadioPlayerState {
  /** The member pressed «اسمع» (and hasn't pressed «سكّت»). */
  on: boolean;
  /** Sound is coming out right now. */
  audible: boolean;
  loading: boolean;
  /** Quiet for something else: a voice note, a video, a story, a call, the majlis. */
  held: boolean;
  /** The clip that couldn't be loaded. */
  failedId: string | null;
}

let radioState: RadioPlayerState = { on: false, audible: false, loading: false, held: false, failedId: null };
const radioListeners = new Set<() => void>();
const radioHolds = new Set<string>();
let radioTrack: RadioTrack | null = null;
let radioLoadedId: string | null = null;
let radioLoadSeq = 0;
let radioVolume = 1;
let radioUnlocked = false;
/** Waiting for metadata to jump to the right second (muted until then). */
let radioNeedSeek = false;
let radioSyncTimer = 0;
let radioTick = 0;
let actx: AudioContext | null = null;
let radioGain: GainNode | null = null;
let radioAnalyser: AnalyserNode | null = null;
let radioLevelBuf: Uint8Array<ArrayBuffer> | null = null;

const setRadio = (patch: Partial<RadioPlayerState>) => {
  const next = { ...radioState, ...patch };
  if ((Object.keys(next) as Array<keyof RadioPlayerState>).every((k) => next[k] === radioState[k])) return;
  radioState = next;
  radioListeners.forEach((l) => l());
};

/** Seconds into the clip, the same on every phone. */
export const radioExpectedPosition = (t: Pick<RadioTrack, 'startMs'> | null = radioTrack) =>
  t ? (Date.now() - t.startMs) / 1000 : 0;

function getRadioEl(): HTMLAudioElement {
  if (radioEl) return radioEl;
  const el = new Audio();
  el.preload = 'auto';
  el.setAttribute('playsinline', '');
  const real = () => el.src !== SILENT_WAV && !!el.src;
  el.addEventListener('playing', () => {
    if (real() && !el.muted) setRadio({ audible: true, loading: false });
  });
  el.addEventListener('pause', () => setRadio({ audible: false }));
  el.addEventListener('ended', () => setRadio({ audible: false }));
  el.addEventListener('waiting', () => real() && setRadio({ loading: true }));
  el.addEventListener('canplay', () => setRadio({ loading: false }));
  el.addEventListener('loadedmetadata', () => {
    if (!real()) return;
    if (radioNeedSeek && radioTrack) {
      el.currentTime = Math.max(0, radioExpectedPosition());
    }
    syncRadio();
  });
  el.addEventListener('seeked', () => {
    if (radioNeedSeek) {
      radioNeedSeek = false;
      el.muted = false;
      if (!el.paused) setRadio({ audible: true, loading: false });
    }
  });
  // More than 2 s off the shared clock: jump back in line.
  el.addEventListener('timeupdate', () => {
    if (!real() || !radioTrack || el.seeking || el.paused || radioNeedSeek) return;
    const want = radioExpectedPosition();
    if (Math.abs(el.currentTime - want) > 2 && want < radioTrack.durationSec) el.currentTime = Math.max(0, want);
  });
  radioEl = el;
  return el;
}

/** Web Audio: the volume (iPhones ignore el.volume) and the level for the speaker pulse. */
function ensureRadioGraph() {
  if (actx || typeof window === 'undefined') return;
  try {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    const src = ctx.createMediaElementSource(getRadioEl());
    const gain = ctx.createGain();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.6;
    gain.gain.value = radioVolume;
    src.connect(gain);
    gain.connect(analyser);
    analyser.connect(ctx.destination);
    actx = ctx;
    radioGain = gain;
    radioAnalyser = analyser;
    radioLevelBuf = new Uint8Array(new ArrayBuffer(analyser.fftSize));
  } catch {
    actx = null;
    radioGain = null;
    radioAnalyser = null;
  }
}

/** Something else with sound is on (or about to be). */
function radioForegroundBusy(): boolean {
  soundMedia.forEach((el) => {
    if (!el.isConnected || el.paused || el.ended || el.muted) soundMedia.delete(el);
  });
  return (
    radioHolds.size > 0 ||
    Date.now() < quietUntil ||
    state.loading ||
    (!!audio && !audio.paused && audio.src !== SILENT_WAV) ||
    soundMedia.size > 0
  );
}

async function loadRadio(t: RadioTrack) {
  const seq = ++radioLoadSeq;
  const el = getRadioEl();
  if (!el.paused) el.pause();
  radioLoadedId = null;
  setRadio({ loading: true, failedId: null });
  let url: string | null = null;
  try {
    url = await t.load();
  } catch {
    url = null;
  }
  if (seq !== radioLoadSeq) return;
  if (!url) {
    setRadio({ loading: false, failedId: t.id });
    return;
  }
  radioLoadedId = t.id;
  radioNeedSeek = true;
  el.muted = true;
  el.src = url;
  setRadio({ loading: false });
  syncRadio();
}

/** Brings the radio in line with what should be heard right now. */
export function syncRadio() {
  window.clearTimeout(radioSyncTimer);
  const held = radioForegroundBusy();
  if (radioState.held !== held) setRadio({ held });
  const t = radioTrack;
  const pos = radioExpectedPosition(t);
  const shouldPlay = radioState.on && !!t && !held && pos < t.durationSec - 0.25;
  if (!shouldPlay || !t) {
    if (radioEl && !radioEl.paused) radioEl.pause();
    if (radioState.loading) setRadio({ loading: false });
    return;
  }
  if (pos < 0) {
    // Starts in a moment (the server time lands a little ahead of this phone).
    radioSyncTimer = window.setTimeout(syncRadio, Math.min(5000, -pos * 1000 + 30));
    return;
  }
  if (radioLoadedId !== t.id) {
    if (radioState.failedId !== t.id && !radioState.loading) void loadRadio(t);
    return;
  }
  const el = getRadioEl();
  if (actx && actx.state !== 'running') actx.resume().catch(() => {});
  if (el.readyState >= 1 && !el.seeking && Math.abs(el.currentTime - pos) > (el.paused ? 0.4 : 2)) {
    el.currentTime = pos;
  }
  if (el.paused) {
    el.play().catch(() => setRadio({ audible: false }));
  }
}

function syncRadioSoon(ms = 450) {
  if (!radioState.on && !(radioEl && !radioEl.paused)) return;
  window.clearTimeout(radioSyncTimer);
  radioSyncTimer = window.setTimeout(syncRadio, ms);
}

function updateRadioTick() {
  const want = radioState.on && !!radioTrack;
  if (want && !radioTick) radioTick = window.setInterval(syncRadio, 1000);
  if (!want && radioTick) {
    window.clearInterval(radioTick);
    radioTick = 0;
  }
}

/** The clip on air (null: nothing). */
export function setRadioTrack(t: RadioTrack | null) {
  const prev = radioTrack;
  radioTrack = t;
  if (!t || prev?.id !== t.id) {
    radioLoadSeq += 1;
    radioLoadedId = null;
    if (radioEl && !radioEl.paused) radioEl.pause();
    setRadio({ loading: false, failedId: null, audible: false });
  }
  updateRadioTick();
  syncRadio();
}

/**
 * «اسمع» / «سكّت». Call it from the tap itself: on an iPhone the sound may only start
 * inside a tap, so the element is unlocked and the AudioContext resumed right here.
 */
export function setRadioOn(on: boolean) {
  if (on) {
    const el = getRadioEl();
    if (!radioUnlocked) {
      radioUnlocked = true;
      if (!el.src) {
        el.src = SILENT_WAV;
        el.play().catch(() => {});
      }
    }
    ensureRadioGraph();
    actx?.resume().catch(() => {});
    if (radioTrack && radioState.failedId === radioTrack.id) setRadio({ failedId: null });
    quietUntil = 0;
  }
  setRadio({ on });
  updateRadioTick();
  syncRadio();
}

/* ======================= A game (الألعاب الفردية) ======================= */

let gameInterrupt: (() => void) | null = null;

/**
 * A game is on screen with sound: the voice note and any page media stop, and the
 * radio goes quiet until the game is closed (then it comes back if it was on).
 * `onInterrupt` is called when something else takes over (a call, the majlis, a
 * voice note): the game should pause and go quiet.
 */
export function setGameAudio(active: boolean, onInterrupt?: () => void) {
  if (active) {
    gameInterrupt = onInterrupt ?? null;
    requestSeq += 1;
    if (audio && !audio.paused) audio.pause();
    set({ id: null, playing: false, loading: false, time: 0 });
    pausePageMedia();
    setRadioHold('game', true);
  } else {
    gameInterrupt = null;
    setRadioHold('game', false);
  }
}

/** A call or the majlis keeps the radio quiet while it lasts. */
export function setRadioHold(key: string, on: boolean) {
  if (on === radioHolds.has(key)) return;
  if (on) radioHolds.add(key);
  else radioHolds.delete(key);
  if (on) syncRadio();
  else syncRadioSoon(800);
}

export function setRadioVolume(v: number) {
  radioVolume = Math.max(0, Math.min(1, v));
  if (radioGain && actx) radioGain.gain.setTargetAtTime(radioVolume, actx.currentTime, 0.05);
  else if (radioEl) radioEl.volume = radioVolume;
}

/** 0–1: how loud the radio is this instant (0 when the level can't be read). */
export function getRadioLevel(): number {
  if (!radioAnalyser || !radioLevelBuf || !radioState.audible) return 0;
  radioAnalyser.getByteTimeDomainData(radioLevelBuf);
  let sum = 0;
  for (let i = 0; i < radioLevelBuf.length; i += 1) {
    const v = (radioLevelBuf[i] - 128) / 128;
    sum += v * v;
  }
  return Math.min(1, Math.sqrt(sum / radioLevelBuf.length) * 3.2);
}

/** The level can be read (Web Audio is on). */
export const radioHasLevel = () => !!radioAnalyser;

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && radioState.on) {
      actx?.resume().catch(() => {});
      syncRadioSoon(200);
    }
  });
}

const subscribeRadio = (l: () => void) => {
  radioListeners.add(l);
  return () => {
    radioListeners.delete(l);
  };
};
const getRadioSnapshot = () => radioState;

/** The radio channel's state. */
export const useRadioPlayer = () => useSyncExternalStore(subscribeRadio, getRadioSnapshot, getRadioSnapshot);

