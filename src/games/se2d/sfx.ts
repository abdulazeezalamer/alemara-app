import { hiss, tone, sfx as base } from '../plot4/sfx';

/** SE2D sounds, made on the phone (no files). The sound switch is the games' shared one. */
let lastHit = 0;
let lastWall = 0;

export const se2dSfx = {
  /** The disc leaves the lever; p = power 0..1. */
  launch(p: number) {
    hiss(0.18 + 0.2 * p, 0.12 + 0.18 * p, 900 + 1400 * p, 0.7, 0, 'bandpass');
    tone('triangle', 260 + 160 * p, 140, 0.12, 0.08);
  },
  /** Disc on disc; v = how hard (speed per step). */
  hit(v: number) {
    const now = performance.now();
    if (now - lastHit < 45) return;
    lastHit = now;
    const p = Math.min(1, v / 8);
    tone('triangle', 2100 + 600 * p, 900, 0.05, 0.08 + 0.3 * p);
    hiss(0.05, 0.05 + 0.18 * p, 5000, 0.6, 0, 'highpass');
  },
  /** Disc on the wall. */
  wall(v: number) {
    const now = performance.now();
    if (now - lastWall < 60) return;
    lastWall = now;
    const p = Math.min(1, v / 8);
    tone('sine', 150 + 60 * p, 55, 0.12, 0.12 + 0.3 * p);
    hiss(0.07, 0.04 + 0.1 * p, 700);
  },
  /** Points this turn. */
  score(n: number) {
    for (let i = 0; i < n; i += 1) tone('square', 880 + 220 * i, 1320 + 220 * i, 0.09, 0.06, i * 0.13);
  },
  /** The shot didn't go through the gate: the discs go back. */
  noPass() {
    tone('sawtooth', 220, 110, 0.35, 0.09);
  },
  /** Went through the gate. */
  pass() {
    tone('square', 1500, 1900, 0.05, 0.05);
    tone('square', 1900, 2300, 0.05, 0.05, 0.06);
  },
  select() {
    tone('square', 1400, 1200, 0.03, 0.04);
  },
  tick(urgent: boolean) {
    base.tick(urgent);
  },
  win() {
    base.win();
  },
  lose() {
    base.lose();
  },
};
