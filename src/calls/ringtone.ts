/**
 * Ringtone made with Web Audio (no audio files). iOS only lets audio start after a user
 * gesture, so the shared AudioContext is unlocked on the first tap anywhere in the app;
 * before that we fall back to vibration where the phone supports it.
 */
type AC = typeof AudioContext;

let ctx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (ctx) return ctx;
  const Ctor: AC | undefined =
    window.AudioContext || (window as unknown as { webkitAudioContext?: AC }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    ctx = new Ctor();
  } catch {
    ctx = null;
  }
  return ctx;
}

export function getSharedAudioContext(): AudioContext | null {
  return getCtx();
}

let unlockInstalled = false;
export function installAudioUnlock() {
  if (unlockInstalled || typeof window === 'undefined') return;
  unlockInstalled = true;
  const unlock = () => {
    const c = getCtx();
    if (c && c.state === 'suspended') c.resume().catch(() => {});
    // A silent blip fully unlocks iOS.
    if (c) {
      try {
        const o = c.createOscillator();
        const g = c.createGain();
        g.gain.value = 0;
        o.connect(g).connect(c.destination);
        o.start();
        o.stop(c.currentTime + 0.01);
      } catch {
        // ignore
      }
    }
  };
  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('touchend', unlock, { passive: true });
  window.addEventListener('keydown', unlock);
}

export interface RingHandle {
  stop: () => void;
}

/** kind 'incoming': classic double ring; 'outgoing': soft "tuut" back-tone. */
export function startRing(kind: 'incoming' | 'outgoing'): RingHandle {
  const c = getCtx();
  let stopped = false;
  let timer = 0;
  const canSound = Boolean(c && c.state === 'running');

  const beep = (at: number, freqs: number[], dur: number, vol: number) => {
    if (!c) return;
    const g = c.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(vol, at + 0.02);
    g.gain.setValueAtTime(vol, at + dur - 0.05);
    g.gain.linearRampToValueAtTime(0, at + dur);
    g.connect(c.destination);
    freqs.forEach((f) => {
      const o = c.createOscillator();
      o.type = 'sine';
      o.frequency.value = f;
      o.connect(g);
      o.start(at);
      o.stop(at + dur + 0.02);
    });
  };

  const cycle = () => {
    if (stopped) return;
    if (canSound && c) {
      const t = c.currentTime + 0.02;
      if (kind === 'incoming') {
        beep(t, [880, 1046], 0.38, 0.16);
        beep(t + 0.5, [880, 1046], 0.38, 0.16);
      } else {
        beep(t, [425], 1.0, 0.07);
      }
    }
    if (kind === 'incoming' && 'vibrate' in navigator) {
      try {
        navigator.vibrate([400, 150, 400]);
      } catch {
        // ignore
      }
    }
    timer = window.setTimeout(cycle, kind === 'incoming' ? 2200 : 3000);
  };
  cycle();

  return {
    stop: () => {
      stopped = true;
      window.clearTimeout(timer);
      if ('vibrate' in navigator) {
        try {
          navigator.vibrate(0);
        } catch {
          // ignore
        }
      }
    },
  };
}

/** Short tone when a call ends. */
export function playEndTone() {
  const c = getCtx();
  if (!c || c.state !== 'running') return;
  const t = c.currentTime;
  [0, 0.22].forEach((d) => {
    const o = c.createOscillator();
    const g = c.createGain();
    o.frequency.value = 480;
    g.gain.setValueAtTime(0.08, t + d);
    g.gain.linearRampToValueAtTime(0, t + d + 0.18);
    o.connect(g).connect(c.destination);
    o.start(t + d);
    o.stop(t + d + 0.2);
  });
}
