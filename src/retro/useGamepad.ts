import { useEffect, useRef, useState } from 'react';
import { RP } from './systems';

/**
 * Bluetooth / USB pads (Gamepad API): found by themselves; while one is connected the
 * on-screen pad hides. Buttons go through the member's mapping (padMap); the left
 * stick also works as the D-pad.
 */
export function useGamepad(opts: {
  enabled: boolean;
  padMap: Record<number, number>;
  onHeld: (held: Set<number>) => void;
  /** A raw button just went down (for «عيّن الأزرار»). */
  onRawPress?: (button: number) => void;
}): { connected: boolean; name: string } {
  const [connected, setConnected] = useState(false);
  const [name, setName] = useState('');
  const optsRef = useRef(opts);
  optsRef.current = opts;

  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.getGamepads) return;
    const pads = () => Array.from(navigator.getGamepads()).filter((p): p is Gamepad => !!p && p.connected);
    const check = () => {
      const list = pads();
      setConnected(list.length > 0);
      setName(list[0]?.id || '');
    };
    check();
    window.addEventListener('gamepadconnected', check);
    window.addEventListener('gamepaddisconnected', check);
    // Some browsers only report a pad after a button press: look now and then.
    const t = window.setInterval(check, 2000);
    return () => {
      window.removeEventListener('gamepadconnected', check);
      window.removeEventListener('gamepaddisconnected', check);
      window.clearInterval(t);
    };
  }, []);

  useEffect(() => {
    if (!connected || !opts.enabled) return;
    let raf = 0;
    let prevRaw: boolean[] = [];
    let prevKey = '';
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const pad = Array.from(navigator.getGamepads()).find((p) => p && p.connected);
      if (!pad) return;
      const { padMap, onHeld, onRawPress } = optsRef.current;
      const held = new Set<number>();
      const raw = pad.buttons.map((b) => b.pressed || b.value > 0.5);
      raw.forEach((on, i) => {
        if (on && !prevRaw[i]) onRawPress?.(i);
        if (on && padMap[i] !== undefined) held.add(padMap[i]);
      });
      prevRaw = raw;
      const [ax = 0, ay = 0] = pad.axes;
      if (ax < -0.5) held.add(RP.LEFT);
      if (ax > 0.5) held.add(RP.RIGHT);
      if (ay < -0.5) held.add(RP.UP);
      if (ay > 0.5) held.add(RP.DOWN);
      const key = [...held].sort((a, b) => a - b).join(',');
      if (key !== prevKey) {
        prevKey = key;
        onHeld(held);
      }
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      optsRef.current.onHeld(new Set());
    };
  }, [connected, opts.enabled]);

  return { connected, name };
}
