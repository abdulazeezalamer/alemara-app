import { ac } from '../plot4/sfx';

/**
 * أصوات مؤثرات نهاية الدور (أجكري، أمكري، هند، خالصة)، كلها تنصنع بالجوال.
 * كل مؤثر يمر بضاغط واحد (ما يشوّش لو تجمّعت الانفجارات) وبصوت رئيسي نقدر نسكّره لو ضغط وسكّر المؤثر.
 */

let noiseBuf: AudioBuffer | null = null;
function noise(c: AudioContext) {
  if (!noiseBuf || noiseBuf.sampleRate !== c.sampleRate) {
    noiseBuf = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i += 1) d[i] = Math.random() * 2 - 1;
  }
  const n = c.createBufferSource();
  n.buffer = noiseBuf;
  n.loop = true;
  return n;
}

type Bus = { c: AudioContext; out: AudioNode; t: number };

function env(g: GainNode, t: number, peak: number, attack: number, decay: number) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
}

function osc(b: Bus, type: OscillatorType, f0: number, f1: number, at: number, dur: number, vol: number, attack = 0.006) {
  const t = b.t + at;
  const o = b.c.createOscillator();
  const g = b.c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  env(g, t, vol, attack, dur);
  o.connect(g).connect(b.out);
  o.start(t);
  o.stop(t + attack + dur + 0.05);
}

/** ضجيج بفلتر يتحرك من f0 لـ f1 */
function sweep(b: Bus, type: BiquadFilterType, f0: number, f1: number, at: number, dur: number, vol: number, attack = 0.01, q = 0.8) {
  const t = b.t + at;
  const n = noise(b.c);
  const f = b.c.createBiquadFilter();
  f.type = type;
  f.Q.value = q;
  f.frequency.setValueAtTime(f0, t);
  f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + attack + dur);
  const g = b.c.createGain();
  env(g, t, vol, attack, dur);
  n.connect(f).connect(g).connect(b.out);
  n.start(t, Math.random());
  n.stop(t + attack + dur + 0.05);
}

/** انفجار: ضربة حادة + ضجيج ثقيل ينزل + هزة تحت السمع */
function boom(b: Bus, at: number, size: number) {
  sweep(b, 'highpass', 2500, 1500, at, 0.07, 0.5 * Math.min(1.3, size), 0.002);
  sweep(b, 'lowpass', 1600 * Math.min(1.4, size), 70, at, 1.1 * size, 0.95, 0.004, 0.7);
  osc(b, 'sine', 95, 28, at, 0.9 * size, 0.85, 0.004);
  osc(b, 'triangle', 60, 30, at + 0.02, 0.6 * size, 0.4, 0.01);
  // حطام يطيح
  const pieces = Math.round(4 * size);
  for (let i = 0; i < pieces; i += 1) {
    const d = at + 0.18 + Math.random() * 0.7;
    sweep(b, 'bandpass', 1800 + Math.random() * 2500, 900, d, 0.05 + Math.random() * 0.06, 0.12 + Math.random() * 0.1, 0.002, 3);
  }
}

/** طقطقة النار: نقرات صغيرة عشوائية */
function crackle(b: Bus, from: number, to: number, perSec: number) {
  const n = Math.round((to - from) * perSec);
  for (let i = 0; i < n; i += 1) {
    const at = from + Math.random() * (to - from);
    const f = 1500 + Math.random() * 4500;
    sweep(b, 'bandpass', f, f * 0.8, at, 0.008 + Math.random() * 0.025, 0.08 + Math.random() * 0.22, 0.001, 2);
  }
}

/** رنة عملة ذهب */
function clink(b: Bus, at: number, vol = 0.12) {
  const f = 2600 + Math.random() * 1400;
  osc(b, 'sine', f, f * 0.995, at, 0.28, vol, 0.002);
  osc(b, 'sine', f * 1.51, f * 1.5, at + 0.004, 0.18, vol * 0.6, 0.002);
  osc(b, 'triangle', f * 2.7, f * 2.7, at, 0.06, vol * 0.3, 0.001);
}

function arp(b: Bus, notes: number[], at: number, gap: number, vol: number, len = 0.35, type: OscillatorType = 'triangle') {
  notes.forEach((f, i) => osc(b, type, f, f, at + i * gap, len, vol, 0.01));
}

export type FxKind = 'khalsa' | 'hand' | 'ajkari' | 'amkari' | 'three' | 'tarda';

/** وقت كل انفجار بالأمكري (المؤثر يستخدم نفس الأرقام) */
export const AMKARI_BOOMS: [number, number][] = [
  [0.55, 0.8],
  [0.85, 0.7],
  [1.1, 0.9],
  [1.38, 0.75],
  [1.62, 0.85],
  [1.9, 0.8],
  [2.3, 1.8],
];

/** ثلاث جواكر: انفجارات أكثر وأقوى، والكبير بالنص */
export const THREE_BOOMS: [number, number][] = [
  [0.5, 0.8],
  [0.7, 0.75],
  [0.9, 0.9],
  [1.08, 0.8],
  [1.26, 0.9],
  [1.45, 0.85],
  [1.64, 0.95],
  [1.85, 0.9],
  [2.05, 1],
  [2.5, 2.1],
];
/** الطردة: الصواعق (الوقت، القوة) */
export const TARDA_STRIKES: [number, number][] = [
  [0.3, 1],
  [0.7, 0.8],
  [1.15, 1.4],
  [1.75, 0.9],
  [2.4, 1.1],
];

/** رعد: طقة حادة، وبعدها هدير طويل يتدحرج */
function thunder(b: Bus, at: number, size: number) {
  sweep(b, 'highpass', 4000, 1800, at, 0.09, 0.7 * Math.min(1.3, size), 0.001, 0.7);
  sweep(b, 'bandpass', 3200, 400, at + 0.01, 0.35, 0.45, 0.003, 1.2);
  sweep(b, 'lowpass', 600, 50, at + 0.04, 1.8 * size, 0.85, 0.05, 0.6);
  osc(b, 'sine', 70, 28, at + 0.05, 1.2 * size, 0.55, 0.04);
  // تدحرج الرعد
  for (let i = 0; i < 3; i += 1) sweep(b, 'lowpass', 300, 60, at + 0.4 + i * 0.35 + Math.random() * 0.2, 0.7, 0.35 / (i + 1), 0.08, 0.6);
  // طقطقة كهربا
  crackle(b, at, at + 0.4, 60);
}

/** يشغّل صوت المؤثر ويرجّع دالة تسكّره */
export function playFxSound(kind: FxKind): () => void {
  const c = ac();
  if (!c) return () => {};
  const master = c.createGain();
  master.gain.value = 0.9;
  const comp = c.createDynamicsCompressor();
  comp.threshold.value = -16;
  comp.knee.value = 8;
  comp.ratio.value = 5;
  comp.attack.value = 0.003;
  comp.release.value = 0.25;
  master.connect(comp).connect(c.destination);
  const b: Bus = { c, out: master, t: c.currentTime + 0.02 };

  if (kind === 'khalsa') {
    // طاقيتين احتفال وجرس خفيف
    sweep(b, 'bandpass', 1400, 600, 0, 0.09, 0.45, 0.002, 1.5);
    sweep(b, 'bandpass', 1700, 700, 0.07, 0.09, 0.4, 0.002, 1.5);
    arp(b, [784, 988, 1175, 1568], 0.12, 0.08, 0.13);
    sweep(b, 'highpass', 6000, 9000, 0.2, 1.2, 0.05, 0.2);
  } else if (kind === 'hand') {
    // نوبة فرح ورنين ذهب
    arp(b, [523, 659, 784, 1047, 1319], 0.1, 0.09, 0.14, 0.4);
    arp(b, [262, 330, 392, 523], 0.1, 0.11, 0.07, 0.5, 'square');
    osc(b, 'triangle', 1047, 1047, 0.62, 1.1, 0.12, 0.02);
    osc(b, 'triangle', 1568, 1568, 0.62, 1.1, 0.08, 0.02);
    for (let i = 0; i < 30; i += 1) clink(b, 0.25 + Math.pow(Math.random(), 1.3) * 2.8, 0.06 + Math.random() * 0.09);
    sweep(b, 'highpass', 5000, 9000, 0.3, 2.2, 0.06, 0.4);
  } else if (kind === 'ajkari') {
    // تشب النار من الكومة
    sweep(b, 'bandpass', 250, 2600, 0, 0.55, 0.55, 0.12, 1.1);
    // هدير النار طول المؤثر
    sweep(b, 'lowpass', 420, 160, 0.1, 3.9, 0.45, 0.5, 0.6);
    sweep(b, 'bandpass', 900, 500, 0.2, 3.5, 0.12, 0.6, 0.8);
    crackle(b, 0.15, 3.9, 38);
    // الكلمة تنزل: فووش وضربة
    sweep(b, 'bandpass', 3000, 300, 0.32, 0.4, 0.5, 0.05, 1.2);
    osc(b, 'sine', 140, 45, 0.48, 0.55, 0.8, 0.004);
    sweep(b, 'lowpass', 900, 80, 0.48, 0.6, 0.5, 0.004);
    arp(b, [392, 523, 622, 784, 1047], 0.62, 0.1, 0.11, 0.45);
  } else if (kind === 'tarda') {
    osc(b, 'sine', 45, 60, 0, 0.3, 0.25, 0.25);
    TARDA_STRIKES.forEach(([t, s]) => thunder(b, t, s));
    // الكلمة: طنين كهربا ونوبة
    osc(b, 'sawtooth', 120, 118, 1.2, 1.6, 0.04, 0.05);
    arp(b, [523, 659, 784, 1047, 1319, 1568, 2093], 1.3, 0.08, 0.11, 0.5);
    crackle(b, 1.2, 4.6, 14);
  } else if (kind === 'three') {
    osc(b, 'sine', 38, 75, 0, 0.5, 0.4, 0.4);
    sweep(b, 'lowpass', 120, 320, 0, 0.5, 0.3, 0.45);
    THREE_BOOMS.forEach(([t, s]) => boom(b, t, s));
    osc(b, 'sine', 3400, 3300, 2.65, 1.6, 0.025, 0.08);
    // بعدها النار تشب
    sweep(b, 'bandpass', 250, 2600, 2.7, 0.55, 0.45, 0.12, 1.1);
    sweep(b, 'lowpass', 420, 160, 2.8, 3.2, 0.4, 0.5, 0.6);
    crackle(b, 2.8, 6.0, 30);
    arp(b, [392, 523, 659, 784, 1047, 1319, 1568, 2093], 2.95, 0.09, 0.12, 0.5);
  } else {
    // ثواني سكوت وهدير يكبر
    osc(b, 'sine', 38, 70, 0, 0.55, 0.35, 0.4);
    sweep(b, 'lowpass', 120, 300, 0, 0.5, 0.25, 0.45);
    AMKARI_BOOMS.forEach(([t, s]) => boom(b, t, s));
    // طنين بعد الكبير
    osc(b, 'sine', 3400, 3300, 2.45, 1.6, 0.025, 0.08);
    crackle(b, 2.4, 4.8, 16);
    arp(b, [392, 523, 659, 784, 1047, 1319, 1568], 2.75, 0.09, 0.12, 0.45);
  }

  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    try {
      const t = c.currentTime;
      master.gain.cancelScheduledValues(t);
      master.gain.setValueAtTime(master.gain.value, t);
      master.gain.linearRampToValueAtTime(0, t + 0.25);
      window.setTimeout(() => master.disconnect(), 400);
    } catch {
      /* ignore */
    }
  };
}
