import { hiss, tone, sfx as base, buzz } from '../plot4/sfx';

/** أصوات الهاند، تنصنع بالجوال (بدون ملفات). مفتاح الصوت هو نفس مفتاح الألعاب. */
const flick = (delay = 0, vol = 0.16) => hiss(0.05, vol, 3200, 1.2, delay, 'bandpass');

export const handSfx = {
  /** خلط وتوزيع */
  shuffle() {
    for (let i = 0; i < 14; i += 1) hiss(0.035, 0.07 + Math.random() * 0.05, 2600 + Math.random() * 1600, 1, i * 0.035, 'bandpass');
    for (let i = 0; i < 6; i += 1) flick(0.62 + i * 0.09, 0.12);
  },
  draw() {
    flick(0, 0.18);
    tone('sine', 520, 680, 0.07, 0.04, 0.02);
  },
  discard() {
    hiss(0.07, 0.22, 1700, 0.9);
    tone('sine', 300, 140, 0.09, 0.12);
  },
  lay() {
    flick(0);
    flick(0.08);
    flick(0.16);
    [523, 659, 784].forEach((f, i) => tone('triangle', f, f, 0.16, 0.07, 0.2 + i * 0.05));
  },
  add() {
    flick(0);
    tone('triangle', 660, 990, 0.12, 0.07, 0.04);
  },
  swap() {
    [880, 1175, 1568, 2093].forEach((f, i) => tone('triangle', f, f * 1.01, 0.1, 0.06, i * 0.06));
    hiss(0.3, 0.05, 6000, 0.5, 0, 'highpass');
  },
  /** بير جديد تركّب باليد: لمعة صغيرة */
  meld() {
    [1047, 1319, 1568].forEach((f, i) => tone('triangle', f, f, 0.09, 0.05, i * 0.05));
    buzz(15);
  },
  select() {
    tone('square', 1500, 1300, 0.025, 0.025);
  },
  myTurn() {
    tone('triangle', 660, 660, 0.14, 0.1);
    tone('triangle', 880, 880, 0.2, 0.1, 0.14);
    buzz(40);
  },
  tick(urgent: boolean) {
    base.tick(urgent);
  },
  error() {
    tone('sawtooth', 180, 120, 0.18, 0.07);
    buzz([30, 40, 30]);
  },
  /** نهاية الدور: كل ما كبرت التخليصة كبر الصوت. */
  finish(kind: 'khalsa' | 'hand' | 'ajkari' | 'amkari') {
    const notes = { khalsa: [523, 659, 784], hand: [523, 659, 784, 1047], ajkari: [392, 523, 659, 784, 1047, 1319], amkari: [392, 523, 659, 784, 1047, 1319, 1568, 2093] }[kind];
    notes.forEach((f, i) => tone('triangle', f, f, 0.24, 0.12, i * 0.1));
    if (kind !== 'khalsa') {
      notes.forEach((f, i) => tone('square', f / 2, f / 2, 0.2, 0.04, i * 0.1));
      hiss(0.8, 0.12, 5000, 0.5, notes.length * 0.1, 'highpass');
      buzz([60, 60, 120]);
    }
  },
  win() {
    base.win();
  },
  lose() {
    base.lose();
  },
};
