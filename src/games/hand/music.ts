import { ac, settings } from '../plot4/sfx';

/**
 * موسيقى هادية بالخلفية للهاند، تنصنع بالجوال (بدون ملفات ولا حقوق).
 * أربع مقطوعات: عود، ناي، بيانو ليلي، ربابة. كلها على مقامات شرقية بطيئة، وتتكرر بهدوء.
 */

export type TrackId = 'off' | 'oud' | 'ney' | 'piano' | 'rebab';
export const TRACKS: { id: Exclude<TrackId, 'off'>; name: string }[] = [
  { id: 'oud', name: 'عود هادي' },
  { id: 'ney', name: 'ناي' },
  { id: 'piano', name: 'بيانو ليلي' },
  { id: 'rebab', name: 'ربابة' },
];
const KEY = 'alemara:hand:music';
export const savedTrack = (): TrackId => {
  try {
    const v = localStorage.getItem(KEY) as TrackId | null;
    return v && (v === 'off' || TRACKS.some((t) => t.id === v)) ? v : 'off';
  } catch {
    return 'off';
  }
};

// مقام حجاز على ري (ري، مي♭، فا#، صول، لا، سي♭، دو) و بياتي/نهاوند للتنويع، بالهيرتز
const D = 146.83;
const ratio = (semi: number) => Math.pow(2, semi / 12);
const HIJAZ = [0, 1, 4, 5, 7, 8, 10, 12, 13, 16];
const NAHAWAND = [0, 2, 3, 5, 7, 8, 11, 12, 14, 15];
const KURD = [0, 1, 3, 5, 7, 8, 10, 12, 13, 15];

/** جمل لحنية (درجات بالمقام، و-1 = سكتة)، كل وحدة ٨ نبضات */
const PHRASES = [
  [0, 1, 2, 3, 2, 1, 0, -1],
  [4, 3, 2, 3, 4, 5, 4, -1],
  [2, 3, 4, 6, 5, 4, 3, 2],
  [7, 6, 5, 4, 3, 2, 1, 0],
  [3, 4, 5, 4, 3, -1, 2, 1],
  [0, -1, 2, 3, 1, -1, 0, -1],
];

interface Voice {
  scale: number[];
  bpm: number;
  base: number;
  play: (c: AudioContext, out: AudioNode, f: number, t: number, dur: number) => void;
  drone: boolean;
}

function env(c: AudioContext, out: AudioNode, t: number, a: number, peak: number, rel: number) {
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + a);
  g.gain.exponentialRampToValueAtTime(0.0001, t + a + rel);
  g.connect(out);
  return g;
}

const VOICES: Record<Exclude<TrackId, 'off'>, Voice> = {
  // عود: نقرة وتخفت بسرعة، مع أوكتاف خفيف
  oud: {
    scale: HIJAZ,
    bpm: 78,
    base: D,
    drone: true,
    play(c, out, f, t, dur) {
      const lp = c.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(f * 6, t);
      lp.frequency.exponentialRampToValueAtTime(f * 1.5, t + dur);
      lp.connect(env(c, out, t, 0.005, 0.5, Math.min(1.4, dur * 1.6)));
      for (const [m, type] of [[1, 'triangle'], [2, 'sawtooth']] as const) {
        const o = c.createOscillator();
        o.type = type;
        o.frequency.setValueAtTime(f * m, t);
        const g = c.createGain();
        g.gain.value = m === 1 ? 0.7 : 0.12;
        o.connect(g).connect(lp);
        o.start(t);
        o.stop(t + dur * 1.8);
      }
    },
  },
  // ناي: نفس هادي فيه رجفة ونفَس
  ney: {
    scale: KURD,
    bpm: 56,
    base: D * 2,
    drone: true,
    play(c, out, f, t, dur) {
      const g = env(c, out, t, 0.12, 0.32, dur * 1.1);
      const o = c.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(f * 0.985, t);
      o.frequency.linearRampToValueAtTime(f, t + 0.15);
      const vib = c.createOscillator();
      vib.frequency.value = 5.2;
      const vg = c.createGain();
      vg.gain.value = f * 0.006;
      vib.connect(vg).connect(o.frequency);
      o.connect(g);
      // نفَس
      const n = c.createBufferSource();
      const buf = c.createBuffer(1, c.sampleRate * 0.4, c.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i += 1) d[i] = (Math.random() * 2 - 1) * 0.3;
      n.buffer = buf;
      n.loop = true;
      const bp = c.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = f * 2;
      bp.Q.value = 2;
      const ng = c.createGain();
      ng.gain.value = 0.05;
      n.connect(bp).connect(ng).connect(g);
      for (const x of [o, vib, n]) {
        x.start(t);
        x.stop(t + dur * 1.3);
      }
    },
  },
  // بيانو ليلي: نوتات ناعمة طويلة على نهاوند
  piano: {
    scale: NAHAWAND,
    bpm: 64,
    base: D * 2,
    drone: false,
    play(c, out, f, t, dur) {
      const g = env(c, out, t, 0.008, 0.35, Math.max(1.6, dur * 2.5));
      for (const [m, v] of [
        [1, 0.6],
        [2, 0.2],
        [3, 0.08],
      ] as const) {
        const o = c.createOscillator();
        o.type = 'sine';
        o.frequency.value = f * m;
        const gg = c.createGain();
        gg.gain.value = v;
        o.connect(gg).connect(g);
        o.start(t);
        o.stop(t + Math.max(1.8, dur * 2.7));
      }
    },
  },
  // ربابة: قوس طويل، خشن شوي ومخنوق
  rebab: {
    scale: HIJAZ,
    bpm: 52,
    base: D,
    drone: true,
    play(c, out, f, t, dur) {
      const g = env(c, out, t, 0.18, 0.22, dur * 1.05);
      const o = c.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      const vib = c.createOscillator();
      vib.frequency.value = 4.6;
      const vg = c.createGain();
      vg.gain.value = f * 0.008;
      vib.connect(vg).connect(o.frequency);
      const lp = c.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = f * 3.2;
      lp.Q.value = 3;
      o.connect(lp).connect(g);
      for (const x of [o, vib]) {
        x.start(t);
        x.stop(t + dur * 1.2);
      }
    },
  },
};

let master: GainNode | null = null;
let timer = 0;
let current: TrackId = 'off';
let droneNodes: AudioScheduledSourceNode[] = [];
let duck = 1;
const BASE_VOL = 0.22;

function stopAll() {
  window.clearInterval(timer);
  timer = 0;
  droneNodes.forEach((n) => {
    try {
      n.stop();
    } catch {
      /* already */
    }
  });
  droneNodes = [];
  if (master) {
    const m = master;
    const c = m.context;
    m.gain.setTargetAtTime(0.0001, c.currentTime, 0.3);
    window.setTimeout(() => m.disconnect(), 1500);
  }
  master = null;
}

/** يشغّل مقطوعة (أو يطفي بـ'off'). ينحفظ الاختيار. */
export function playMusic(id: TrackId) {
  current = id;
  try {
    localStorage.setItem(KEY, id);
  } catch {
    /* ignore */
  }
  stopAll();
  if (id === 'off' || !settings.sound) return;
  const c = ac();
  if (!c) return;
  const v = VOICES[id];
  master = c.createGain();
  master.gain.value = 0.0001;
  master.gain.setTargetAtTime(BASE_VOL * duck, c.currentTime, 1.2);
  // صدى خفيف
  const delay = c.createDelay();
  delay.delayTime.value = 0.32;
  const fb = c.createGain();
  fb.gain.value = 0.28;
  delay.connect(fb).connect(delay);
  const wet = c.createGain();
  wet.gain.value = 0.35;
  master.connect(c.destination);
  delay.connect(wet).connect(master);
  const bus = c.createGain();
  bus.connect(master);
  bus.connect(delay);

  if (v.drone) {
    // دوزان: الأساس والخامسة واطيين جداً
    for (const m of [0.5, 0.75]) {
      const o = c.createOscillator();
      o.type = 'sine';
      o.frequency.value = v.base * m;
      const g = c.createGain();
      g.gain.value = 0.05;
      o.connect(g).connect(master);
      o.start();
      droneNodes.push(o);
    }
  }

  const beat = 60 / v.bpm;
  let next = c.currentTime + 0.3;
  let phraseIdx = 0;
  let step = 0;
  let seed = Math.floor(Math.random() * 1000);
  const rand = () => {
    seed = (seed * 9301 + 49297) % 233280;
    return seed / 233280;
  };
  let phrase = PHRASES[0];
  const tick = () => {
    if (!master || current !== id) return;
    while (next < c.currentTime + 1.2) {
      if (step === 0) {
        phrase = PHRASES[phraseIdx % PHRASES.length];
        phraseIdx += rand() < 0.7 ? 1 : 2;
      }
      const deg = phrase[step];
      // نطول بعض النوتات ونسكت شوي آخر كل جملتين (تنفّس)
      const long = step === 7 || rand() < 0.15;
      if (deg >= 0) {
        const semi = v.scale[deg % v.scale.length];
        v.play(c, bus, v.base * ratio(semi), next, beat * (long ? 2 : 1));
      }
      next += beat * (long && step === 7 ? 2 : 1);
      step = (step + 1) % 8;
    }
  };
  tick();
  timer = window.setInterval(tick, 300);
}

export const stopMusic = () => {
  const keep = current;
  stopAll();
  current = keep === 'off' ? 'off' : keep;
};

/** وقت الكلام بالمايك تخف الموسيقى */
export function setMusicDuck(v: number) {
  duck = v;
  if (master) master.gain.setTargetAtTime(BASE_VOL * duck, master.context.currentTime, 0.25);
}
