import { playThroughSilentSwitch } from '../iosAudio';

/**
 * Plot4 sounds, made on the phone with Web Audio (no files to download), plus the
 * vibration and the two switches (sound, screen shake) kept on this phone.
 */

let ctx: AudioContext | null = null;
let noiseBuf: AudioBuffer | null = null;

const read = (k: string, d: boolean) => {
  try {
    const v = localStorage.getItem(k);
    return v === null ? d : v === '1';
  } catch {
    return d;
  }
};
const write = (k: string, v: boolean) => {
  try {
    localStorage.setItem(k, v ? '1' : '0');
  } catch {
    /* ignore */
  }
};

export const settings = {
  get sound() {
    return read('alemara:plot4:sound', true);
  },
  set sound(v: boolean) {
    write('alemara:plot4:sound', v);
  },
  get shake() {
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    return !reduced && read('alemara:plot4:shake', true);
  },
  set shake(v: boolean) {
    write('alemara:plot4:shake', v);
  },
};

/** Call from a touch: phones only let sound start after the player touched the screen. */
export function unlockAudio() {
  playThroughSilentSwitch();
  try {
    if (!ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      ctx = new AC();
    }
    if (ctx.state === 'suspended') void ctx.resume();
  } catch {
    ctx = null;
  }
}

export function ac(): AudioContext | null {
  if (!settings.sound) return null;
  if (!ctx) unlockAudio();
  return ctx && ctx.state !== 'closed' ? ctx : null;
}

function noise(c: AudioContext) {
  if (!noiseBuf || noiseBuf.sampleRate !== c.sampleRate) {
    noiseBuf = c.createBuffer(1, c.sampleRate, c.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i += 1) d[i] = Math.random() * 2 - 1;
  }
  const n = c.createBufferSource();
  n.buffer = noiseBuf;
  return n;
}

/** أصوات الألعاب تخف وقت الكلام بصوت الطاولة (١ = عادي) */
let duck = 1;
export function setGameSoundDuck(v: number) {
  duck = Math.max(0.1, Math.min(1, v));
}
export const gameSoundDuck = () => duck;

export function tone(type: OscillatorType, f0: number, f1: number, dur: number, vol: number, delay = 0) {
  const c = ac();
  if (!c) return;
  const t = c.currentTime + delay;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol * duck), t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(c.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

export function hiss(dur: number, vol: number, freq: number, q = 0.8, delay = 0, type: BiquadFilterType = 'lowpass') {
  const c = ac();
  if (!c) return;
  const t = c.currentTime + delay;
  const n = noise(c);
  const f = c.createBiquadFilter();
  f.type = type;
  f.frequency.setValueAtTime(freq, t);
  f.Q.value = q;
  const g = c.createGain();
  g.gain.setValueAtTime(Math.max(0.0002, vol * duck), t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  n.connect(f).connect(g).connect(c.destination);
  n.start(t);
  n.stop(t + dur + 0.02);
}

export const sfx = {
  /** The box steps one column along the rail. */
  step() {
    tone('square', 1500, 1100, 0.035, 0.05);
  },
  /** Let go. */
  release() {
    tone('triangle', 520, 300, 0.09, 0.08);
  },
  /** The box hits; `power` 0..1 (how far it fell). */
  land(power: number) {
    tone('sine', 110 + 40 * power, 45, 0.18 + 0.12 * power, 0.35 + 0.3 * power);
    hiss(0.12 + 0.15 * power, 0.12 + 0.2 * power, 900);
  },
  /** A hit box blinks. */
  blink() {
    tone('square', 880, 880, 0.06, 0.05);
    tone('square', 880, 880, 0.06, 0.05, 0.28);
    tone('square', 1100, 1100, 0.06, 0.06, 0.56);
  },
  /** The circles box goes off. */
  boom() {
    tone('sine', 140, 30, 0.6, 0.6);
    hiss(0.9, 0.45, 1400);
    hiss(0.25, 0.25, 4000, 0.5, 0, 'highpass');
  },
  /** The lock shuts, then the column is swept away. */
  lock() {
    tone('square', 1800, 1200, 0.03, 0.08);
    tone('square', 1300, 900, 0.04, 0.08, 0.07);
    hiss(0.7, 0.3, 600, 4, 0.4, 'bandpass');
    tone('sawtooth', 300, 60, 0.6, 0.12, 0.4);
  },
  /** The arrow fires down. */
  arrow() {
    tone('sawtooth', 1400, 120, 0.35, 0.12);
    tone('sine', 120, 40, 0.3, 0.45, 0.3);
    hiss(0.35, 0.3, 1200, 0.8, 0.3);
  },
  /** A countdown second; `urgent` for the last two. */
  tick(urgent: boolean) {
    tone('square', urgent ? 990 : 660, urgent ? 990 : 660, 0.07, urgent ? 0.09 : 0.05);
  },
  win() {
    [523, 659, 784, 1047].forEach((f, i) => tone('triangle', f, f, 0.22, 0.14, i * 0.12));
  },
  lose() {
    [392, 330, 262].forEach((f, i) => tone('triangle', f, f * 0.97, 0.26, 0.11, i * 0.16));
  },
};

/** Vibration (Android; iPhone browsers don't allow it, so there it's silent). */
export function buzz(pattern: number | number[]) {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* ignore */
  }
}
