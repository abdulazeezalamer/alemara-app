import React, { useEffect, useRef } from 'react';
import { DIWANIYA_ASSETS_BASE_URL } from '../types/diwaniya';
import { hubSend, onHub } from '../realtime/hub';

/**
 * المبخرة: on the carpet between the dalla tray and the head of the majlis. A thin thread of
 * smoke always rises from it. Hold it and the smoke thickens the longer you hold, rises and
 * spreads through the room; let go and it hangs, then thins back to the thread in ~20 s.
 * Anyone can hold it, and everyone sees the smoke at the same moment: the Hub passes
 * `{t:'bkh', on}` (two small messages per hold, a keep-alive every 10 s), nothing is kept and
 * nothing touches Firebase.
 *
 * Measured on diwaniya_bg.webp (1080×2341): bowl centre x 540, base y 1032, 72 px tall.
 */
export const MABKHARA_SRC = `${DIWANIYA_ASSETS_BASE_URL}/mabkhara.webp`;
const CX_PCT = 50;
const BASE_Y_PCT = (1032 / 2341) * 100;
const H_PCT = (72 / 2341) * 100;
const W_PCT = ((72 * 220) / 304 / 1080) * 100;
/** Smoke comes out of the bowl, a little under the top of the picture. */
const SOURCE_Y_PCT = BASE_Y_PCT - H_PCT * 0.9;

/* ---------- who is holding it (me, and the others through the Hub) ---------- */
let localHolding = false;
const remoteHolding = new Map<string, number>(); // uid -> last "on" time
const REMOTE_STALE_MS = 25_000;

function anyoneHolding(now: number): boolean {
  if (localHolding) return true;
  for (const [uid, at] of remoteHolding) {
    if (now - at < REMOTE_STALE_MS) return true;
    remoteHolding.delete(uid);
  }
  return false;
}

export const Mabkhara: React.FC<{ raised?: boolean; onPress?: () => void }> = ({ raised, onPress }) => {
  const keepAlive = useRef<ReturnType<typeof setInterval> | null>(null);

  const stop = () => {
    if (!localHolding) return;
    localHolding = false;
    if (keepAlive.current) clearInterval(keepAlive.current);
    keepAlive.current = null;
    hubSend({ t: 'bkh', on: false });
  };
  const start = () => {
    if (localHolding) return;
    localHolding = true;
    onPress?.();
    hubSend({ t: 'bkh', on: true });
    keepAlive.current = setInterval(() => hubSend({ t: 'bkh', on: true }), 10_000);
  };
  useEffect(() => stop, []);

  return (
    <div
      className="absolute"
      style={{
        left: `${CX_PCT - W_PCT / 2}%`,
        top: `${BASE_Y_PCT - H_PCT}%`,
        width: `${W_PCT}%`,
        height: `${H_PCT}%`,
        zIndex: raised ? 14 : undefined,
      }}
    >
      {/* contact shadow on the carpet */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 rounded-[50%]"
        style={{ bottom: '-6%', width: '115%', height: '22%', transform: 'translateX(-50%)', background: 'radial-gradient(closest-side, rgba(0,0,0,0.45), rgba(0,0,0,0))' }}
      />
      <img
        src={MABKHARA_SRC}
        alt=""
        draggable={false}
        className="pointer-events-none absolute inset-0 h-full w-full select-none"
      />
      {/* the embers' glow in the bowl */}
      <div
        aria-hidden="true"
        className="mabkhara-ember pointer-events-none absolute left-1/2 rounded-[50%]"
        style={{ top: '4%', width: '62%', height: '20%', transform: 'translateX(-50%)', background: 'radial-gradient(closest-side, rgba(255,140,60,0.75), rgba(255,90,30,0.25) 60%, rgba(255,80,20,0))' }}
      />
      {/* the hold area: a little bigger than the picture so a thumb finds it */}
      <button
        type="button"
        aria-label="المبخرة: اضغط وامسك عشان تبخّر"
        className="chat-no-callout absolute -inset-[30%] rounded-full focus:outline-none"
        style={{ touchAction: 'none', WebkitUserSelect: 'none', userSelect: 'none' }}
        onPointerDown={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
          start();
        }}
        onPointerUp={stop}
        onPointerCancel={stop}
        onLostPointerCapture={stop}
        onContextMenu={(e) => e.preventDefault()}
      />
    </div>
  );
};

/* ---------- the smoke (one canvas over the room) ---------- */

interface Puff {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  grow: number;
  age: number;
  life: number;
  a: number;
  phase: number;
}

const MAX_PUFFS = 260;

function makeSprite(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  // Bakhoor smoke is a soft blue-grey: it shows over the white thobes and the dark sofas alike.
  grad.addColorStop(0, 'rgba(196,196,200,0.95)');
  grad.addColorStop(0.25, 'rgba(188,188,193,0.7)');
  grad.addColorStop(0.5, 'rgba(180,181,186,0.36)');
  grad.addColorStop(0.75, 'rgba(176,177,182,0.11)');
  grad.addColorStop(1, 'rgba(172,173,178,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return c;
}

export const BakhoorSmoke: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const sprite = makeSprite();
    const offHub = onHub('bkh', (m) => {
      const from = typeof m.from === 'string' ? m.from : '';
      if (!from) return;
      if (m.on === true) remoteHolding.set(from, Date.now());
      else remoteHolding.delete(from);
    });

    let W = 0;
    let H = 0;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const resize = () => {
      const r = canvas.getBoundingClientRect();
      W = r.width;
      H = r.height;
      canvas.width = Math.max(1, Math.round(W * dpr));
      canvas.height = Math.max(1, Math.round(H * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    ro?.observe(canvas);

    const puffs: Puff[] = [];
    let intensity = 0; // 0 = the thin thread, 1 = the room full of bakhoor
    let spawnDebt = 0;
    let last = performance.now();
    let raf = 0;
    let lastDraw = 0;

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const busy = intensity > 0.02 || anyoneHolding(Date.now());
      // The thin idle thread at ~30 fps is plenty, and kinder to the battery.
      if (!busy && now - lastDraw < 33) return;
      lastDraw = now;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (!W || !H) return;

      // Thickens the longer someone holds (full after ~8 s); thins over ~20 s after.
      if (anyoneHolding(Date.now())) intensity = Math.min(1, intensity + dt / 8);
      else intensity = Math.max(0, intensity - dt / 20);

      const sx = (CX_PCT / 100) * W;
      const sy = (SOURCE_Y_PCT / 100) * H;
      const unit = W / 100; // 1 % of the room width

      spawnDebt += dt * (9 + intensity * 24);
      while (spawnDebt >= 1 && puffs.length < MAX_PUFFS) {
        spawnDebt -= 1;
        const big = intensity;
        puffs.push({
          x: sx + (Math.random() - 0.5) * unit * (0.3 + big * 2),
          y: sy,
          vx: (Math.random() - 0.5) * unit * (0.4 + big * 5),
          vy: -unit * (4.5 + big * 5 + Math.random() * 1.2),
          r: unit * (0.9 + big * 0.5),
          grow: unit * (0.8 + big * 1.6),
          age: 0,
          life: 3.8 + big * 8 + Math.random() * 1.2,
          // Clear when idle; a little fainter per puff when thick, so the room hazes, not whites out.
          a: 0.5 - big * 0.26,
          phase: Math.random() * Math.PI * 2,
        });
      }
      if (spawnDebt > 1) spawnDebt = 1;

      ctx.clearRect(0, 0, W, H);
      const ceiling = H * 0.18;
      for (let i = puffs.length - 1; i >= 0; i--) {
        const p = puffs[i];
        p.age += dt;
        if (p.age >= p.life) {
          puffs.splice(i, 1);
          continue;
        }
        // A lazy sway; near the ceiling it stops rising and spreads sideways.
        const sway = Math.sin(p.age * 1.6 + p.phase) * unit * (0.4 + p.age * 0.35);
        if (p.y < ceiling) {
          p.vy *= 0.92;
          p.vx += Math.sign(p.vx || (Math.random() - 0.5)) * unit * 0.8 * dt;
        } else {
          p.vy *= 0.995;
        }
        p.x += (p.vx + sway) * dt;
        p.y += p.vy * dt;
        p.r = Math.min(unit * 9, p.r + p.grow * dt);
        const t = p.age / p.life;
        const fade = t < 0.15 ? t / 0.15 : 1 - (t - 0.15) / 0.85;
        ctx.globalAlpha = Math.max(0, p.a * fade);
        const d = p.r * 2;
        ctx.drawImage(sprite, p.x - p.r, p.y - p.r, d, d);
      }
      ctx.globalAlpha = 1;
    };

    const onVis = () => {
      if (document.hidden) {
        cancelAnimationFrame(raf);
        raf = 0;
      } else if (!raf) {
        last = performance.now();
        raf = requestAnimationFrame(frame);
      }
    };
    raf = requestAnimationFrame(frame);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
      offHub();
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  return <canvas ref={canvasRef} aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full" />;
};
