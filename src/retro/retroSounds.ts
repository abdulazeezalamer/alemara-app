/**
 * Sound settings for «الألعاب الفردية» (this phone), and the launcher's small sounds.
 *
 * The launcher sounds are short Web Audio blips: on an iPhone Web Audio follows the
 * silent switch, and there's a switch to turn them off. They never play while the
 * app is in the background.
 */

const VOL_KEY = 'alemara.retro.volume';
const UI_KEY = 'alemara.retro.uiSounds';

export interface GameVolume {
  volume: number;
  muted: boolean;
}

export function loadGameVolume(): GameVolume {
  try {
    const v = JSON.parse(localStorage.getItem(VOL_KEY) || 'null') as Partial<GameVolume> | null;
    return {
      // A slider left at 0 made the games silent with the speaker icon still «on»: silence is «mute» only.
      volume: typeof v?.volume === 'number' && v.volume >= 0.1 ? Math.min(1, v.volume) : 0.8,
      muted: !!v?.muted,
    };
  } catch {
    return { volume: 0.8, muted: false };
  }
}

export function saveGameVolume(v: GameVolume) {
  try {
    localStorage.setItem(VOL_KEY, JSON.stringify(v));
  } catch {
    /* ignore */
  }
}

export function uiSoundsOn(): boolean {
  try {
    return localStorage.getItem(UI_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setUiSounds(on: boolean) {
  try {
    localStorage.setItem(UI_KEY, on ? 'on' : 'off');
  } catch {
    /* ignore */
  }
}

let ctx: AudioContext | null = null;
let lastFlip = 0;

function ac(): AudioContext | null {
  if (ctx) return ctx;
  try {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    ctx = AC ? new AC() : null;
  } catch {
    ctx = null;
  }
  return ctx;
}

function blip(notes: Array<[number, number, number]>, type: OscillatorType, gain: number) {
  if (!uiSoundsOn() || document.visibilityState !== 'visible') return;
  const c = ac();
  if (!c) return;
  if (c.state === 'suspended') c.resume().catch(() => {});
  const t0 = c.currentTime + 0.01;
  notes.forEach(([freq, at, dur]) => {
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t0 + at);
    g.gain.exponentialRampToValueAtTime(gain, t0 + at + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + dur);
    o.connect(g);
    g.connect(c.destination);
    o.start(t0 + at);
    o.stop(t0 + at + dur + 0.02);
  });
}

/** Opening a game: a short rising chime. */
export const soundOpen = () =>
  blip(
    [
      [523.25, 0, 0.12],
      [659.25, 0.07, 0.12],
      [783.99, 0.14, 0.22],
    ],
    'square',
    0.035
  );

/** Turning the shelf: a soft tick (at most every 70 ms). */
export function soundFlip() {
  const now = performance.now();
  if (now - lastFlip < 70) return;
  lastFlip = now;
  blip([[1400, 0, 0.03]], 'triangle', 0.025);
}
