/**
 * The computer's shot: it tries many pushes on a copy of the table and keeps the best,
 * then misses a little like a person would.
 */
import { TX, TY, cloneTable, isIn, makeShot, playShot, sideDiscs, type Shot, type TableState } from './engine';

export type Level = 'easy' | 'normal';

const POWERS = [0.12, 0.25, 0.38, 0.5, 0.6, 0.7, 0.8, 0.9, 1];
const ANGLE_STEPS = 72; // every 5°

function judge(before: TableState, after: TableState, side: 0 | 1, passed: boolean): number {
  if (after.over) return after.over.winner === side ? 10_000 : -10_000;
  const other: 0 | 1 = side === 0 ? 1 : 0;
  let v = (after.score[side] - before.score[side]) * 40;
  if (!passed) v -= 30;
  for (const i of sideDiscs(side)) {
    const d = after.discs[i];
    if (isIn(d.x, d.y)) v += 8;
    else v -= Math.hypot(d.x - TX, d.y - TY) / 60;
  }
  // His discs sitting in the manhole score for him next turn.
  for (const i of sideDiscs(other)) if (isIn(after.discs[i].x, after.discs[i].y)) v -= 14;
  return v;
}

interface Pick {
  d: number;
  angle: number;
  power: number;
  value: number;
}

/** Thinks in small slices so the screen keeps moving; resolves with the shot to play. */
export function thinkShot(table: TableState, level: Level): Promise<{ shot: Shot; d: number; angle: number; power: number }> {
  const side = table.turn;
  const picks: Pick[] = [];
  const jobs: Array<{ d: number; a: number }> = [];
  for (let d = 0; d < 3; d += 1) for (let a = 0; a < ANGLE_STEPS; a += 1) jobs.push({ d, a: (a / ANGLE_STEPS) * Math.PI * 2 });

  return new Promise((resolve) => {
    let at = 0;
    const slice = () => {
      const end = Math.min(jobs.length, at + 24);
      for (; at < end; at += 1) {
        const { d, a } = jobs[at];
        for (const p of POWERS) {
          const t = cloneTable(table);
          const r = playShot(t, makeShot(d, a, p));
          picks.push({ d, angle: a, power: p, value: judge(table, t, side, r.passed) });
        }
      }
      if (at < jobs.length) {
        window.setTimeout(slice, 0);
        return;
      }
      picks.sort((x, y) => y.value - x.value);
      // Easy: one of the better few, and a shakier hand.
      const pool = level === 'easy' ? picks.slice(0, 6) : picks.slice(0, 2);
      const best = pool[Math.floor(Math.random() * pool.length)];
      const gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;
      const aimErr = (level === 'easy' ? 6 : 2.5) * (Math.PI / 180);
      const tremble = best.power > 0.75 ? ((best.power - 0.75) / 0.25) * 6 * (Math.PI / 180) : 0;
      const angle = best.angle + gauss() * (aimErr + tremble);
      const power = Math.max(0.05, Math.min(1, best.power * (1 + gauss() * (level === 'easy' ? 0.08 : 0.04))));
      resolve({ shot: makeShot(best.d, angle, power), d: best.d, angle, power });
    };
    window.setTimeout(slice, 0);
  });
}
