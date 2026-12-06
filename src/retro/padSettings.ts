import { RP, type SystemId } from './systems';

/**
 * How the on-screen pad looks on this phone, per console (localStorage):
 * size, see-through, where each group sits (dragged, per orientation), vibration,
 * and how a Bluetooth pad's buttons map to the console's.
 */

export type PadGroup = 'dpad' | 'face' | 'shoulderL' | 'shoulderR' | 'meta';
export type Orientation = 'portrait' | 'landscape';
export interface Offset {
  x: number;
  y: number;
}

export interface PadSettings {
  scale: number;
  opacity: number;
  haptics: boolean;
  offsets: Record<Orientation, Partial<Record<PadGroup, Offset>>>;
  /** Gamepad API "standard" button number → RetroPad index. */
  padMap: Record<number, number>;
}

/** Standard pad → RetroPad by position (bottom face = B, right = A, …). */
export const DEFAULT_PAD_MAP: Record<number, number> = {
  0: RP.B,
  1: RP.A,
  2: RP.Y,
  3: RP.X,
  4: RP.L,
  5: RP.R,
  8: RP.SELECT,
  9: RP.START,
  12: RP.UP,
  13: RP.DOWN,
  14: RP.LEFT,
  15: RP.RIGHT,
};

export const PAD_BUTTON_NAMES: Record<number, string> = {
  0: 'الزر اللي تحت',
  1: 'الزر اللي يمين',
  2: 'الزر اللي يسار',
  3: 'الزر اللي فوق',
  4: 'LB / L1',
  5: 'RB / R1',
  6: 'LT / L2',
  7: 'RT / R2',
  8: 'Select / Back',
  9: 'Start',
  10: 'عصا يسار',
  11: 'عصا يمين',
  12: 'فوق',
  13: 'تحت',
  14: 'يسار',
  15: 'يمين',
};

const defaults = (): PadSettings => ({
  scale: 1,
  opacity: 0.8,
  haptics: true,
  offsets: { portrait: {}, landscape: {} },
  padMap: { ...DEFAULT_PAD_MAP },
});

const key = (s: SystemId) => `alemara.retro.pad.${s}`;

export function loadPadSettings(system: SystemId): PadSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(key(system)) || 'null') as Partial<PadSettings> | null;
    if (!raw || typeof raw !== 'object') return defaults();
    const d = defaults();
    return {
      scale: clamp(Number(raw.scale) || d.scale, 0.6, 1.6),
      opacity: clamp(Number(raw.opacity) || d.opacity, 0.15, 1),
      haptics: raw.haptics !== false,
      offsets: {
        portrait: { ...(raw.offsets?.portrait || {}) },
        landscape: { ...(raw.offsets?.landscape || {}) },
      },
      padMap: raw.padMap && typeof raw.padMap === 'object' ? { ...raw.padMap } : d.padMap,
    };
  } catch {
    return defaults();
  }
}

export function savePadSettings(system: SystemId, s: PadSettings) {
  try {
    localStorage.setItem(key(system), JSON.stringify(s));
  } catch {
    /* full / private mode */
  }
}

export const resetPadSettings = (): PadSettings => defaults();

export function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}
