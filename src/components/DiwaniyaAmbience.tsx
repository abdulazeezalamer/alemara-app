import React, { useEffect, useMemo, useState } from 'react';
import type { Mood } from '../diwaniya/season';

/**
 * Light and decorations over the diwaniya picture, all drawn in code (SVG in the picture's own
 * 1080×2341 coordinates). Nothing is stored or read.
 *
 * Layers (inside the room box):
 *  - darkness (z 12): over the room and the people, fading out before the floor objects (y≈58%),
 *    under the name labels (z 20);
 *  - lights and decorations (z 13): lamps glowing, the night window, Ramadan lanterns, Eid bunting;
 *  - confetti (z 25), once per Eid day.
 */

const W = 1080;
const H = 2341;
const FADE_TOP = 0.5 * H;
const FADE_END = 0.585 * H;

/** Where the lights are in diwaniya_bg (measured on the picture). */
const LAMPS = [
  { x: 540, y: 322, r: 150, k: 1 }, // big chandelier globe
  { x: 335, y: 515, r: 120, k: 0.7 }, // niche light over the left portrait
  { x: 745, y: 515, r: 120, k: 0.7 }, // niche light over the right portrait
  { x: 64, y: 590, r: 70, k: 0.55 }, // wall niches on the left
  { x: 130, y: 610, r: 60, k: 0.5 },
  { x: 188, y: 630, r: 55, k: 0.45 },
];
const WINDOW = { x: 0.843 * W, y: 0.214 * H, w: (0.954 - 0.843) * W, h: (0.359 - 0.214) * H };
/**
 * The window's openings, measured pixel by pixel from diwaniya_bg.webp (10 Dec 2026): white where the
 * glass/view is, black for the wooden lattice, the frame and the wall. The window sits at an angle,
 * so a rectangle painted the wall and the wood too. Covers x 900–1040, y 500–840.
 */
const GLASS = { href: '/diwaniya/window_glass.png', x: 900, y: 500, w: 140, h: 340 };
const BG_HREF = '/diwaniya/diwaniya_bg.webp';

const TINT: Record<Mood['phase'], { color: string; opacity: number; lamps: number }> = {
  day: { color: '#000', opacity: 0, lamps: 0 },
  fajr: { color: '#5A6A9A', opacity: 0.35, lamps: 0.4 },
  maghrib: { color: '#E07A3A', opacity: 0.32, lamps: 0.6 },
  night: { color: '#1B2150', opacity: 0.62, lamps: 1 },
};

/* ---------- pieces ---------- */

const Lantern: React.FC<{ x: number; top: number; len: number; s: number; delay: number; lit: boolean }> = ({
  x,
  top,
  len,
  s,
  delay,
  lit,
}) => (
  <g className="amb-sway" style={{ transformOrigin: `${x}px ${top}px`, animationDelay: `${delay}s` }}>
    <line x1={x} y1={top} x2={x} y2={top + len} stroke="#B8902F" strokeWidth={2.2} />
    <g transform={`translate(${x} ${top + len}) scale(${s})`}>
      {lit && <circle cx={0} cy={48} r={70} fill="url(#ambLanternGlow)" className="amb-flicker" style={{ animationDelay: `${delay}s` }} />}
      <circle cx={0} cy={0} r={6} fill="none" stroke="#D4AF37" strokeWidth={3} />
      <path d="M-14 6 L14 6 L22 22 L-22 22 Z" fill="#C9A13B" />
      <path d="M-22 22 L22 22 L26 72 L-26 72 Z" fill={lit ? '#FFD27A' : '#E8C27A'} opacity={lit ? 0.95 : 0.75} />
      <path d="M-22 22 L22 22 L26 72 L-26 72 Z" fill="none" stroke="#9C7A24" strokeWidth={3} />
      <path d="M0 22 L0 72 M-11 22 L-13 72 M11 22 L13 72" stroke="#9C7A24" strokeWidth={2} />
      <path d="M-26 72 L26 72 L14 88 L-14 88 Z" fill="#C9A13B" />
      <path d="M-6 88 L6 88 L0 102 Z" fill="#B8902F" />
    </g>
  </g>
);

const Crescent: React.FC<{ x: number; y: number; lit: boolean }> = ({ x, y, lit }) => (
  <g transform={`translate(${x} ${y})`}>
    {lit && <circle r={70} fill="url(#ambLanternGlow)" opacity={0.6} />}
    <path d="M18 -42 A44 44 0 1 0 18 42 A34 34 0 1 1 18 -42 Z" fill="#E9C25A" stroke="#B8902F" strokeWidth={2} />
    <path
      d="M40 -14 l4.7 9.6 10.6 1.5 -7.7 7.5 1.8 10.5 -9.4 -5 -9.4 5 1.8 -10.5 -7.7 -7.5 10.6 -1.5 Z"
      fill="#F3D98B"
      className={lit ? 'amb-twinkle' : undefined}
    />
  </g>
);

/** A drooping string of small bulbs between two points. */
const StringLights: React.FC<{ x1: number; x2: number; y: number; sag: number; lit: boolean }> = ({ x1, x2, y, sag, lit }) => {
  const n = 18;
  const pts = Array.from({ length: n }, (_, i) => {
    const t = (i + 0.5) / n;
    return { x: x1 + (x2 - x1) * t, y: y + sag * 4 * t * (1 - t) };
  });
  const colors = ['#FFD27A', '#FF9F6B', '#9FE3B0', '#8FC7FF'];
  return (
    <g>
      <path d={`M${x1} ${y} Q${(x1 + x2) / 2} ${y + sag * 2} ${x2} ${y}`} fill="none" stroke="#6B5126" strokeWidth={2} />
      {pts.map((p, i) => (
        <circle
          key={i}
          cx={p.x}
          cy={p.y + 6}
          r={6}
          fill={colors[i % colors.length]}
          opacity={lit ? 1 : 0.55}
          className={lit ? 'amb-twinkle' : undefined}
          style={{ animationDelay: `${(i % 5) * 0.35}s`, filter: lit ? 'drop-shadow(0 0 6px rgba(255,220,150,0.9))' : undefined }}
        />
      ))}
    </g>
  );
};

const Bunting: React.FC<{ x1: number; x2: number; y: number; sag: number }> = ({ x1, x2, y, sag }) => {
  const n = 11;
  const colors = ['#D4AF37', '#B3261E', '#2E7D4F', '#F5F0E6', '#1F4E8C'];
  return (
    <g>
      <path d={`M${x1} ${y} Q${(x1 + x2) / 2} ${y + sag * 2} ${x2} ${y}`} fill="none" stroke="#7A5A22" strokeWidth={2.5} />
      {Array.from({ length: n }, (_, i) => {
        const t = (i + 0.5) / n;
        const cx = x1 + (x2 - x1) * t;
        const cy = y + sag * 4 * t * (1 - t);
        return (
          <path
            key={i}
            d={`M${cx - 15} ${cy} L${cx + 15} ${cy} L${cx} ${cy + 36} Z`}
            fill={colors[i % colors.length]}
            stroke="rgba(0,0,0,0.18)"
            strokeWidth={1}
            className="amb-flutter"
            style={{ transformOrigin: `${cx}px ${cy}px`, animationDelay: `${(i % 4) * 0.4}s` }}
          />
        );
      })}
    </g>
  );
};

const Balloon: React.FC<{ x: number; y: number; color: string; delay: number; len?: number }> = ({ x, y, color, delay, len = 90 }) => (
  <g className="amb-bob" style={{ animationDelay: `${delay}s` }}>
    <path d={`M${x} ${y + 34} q8 ${len / 3} -4 ${len / 1.6} q-8 ${len / 3} 4 ${len / 2.5}`} stroke="rgba(90,70,40,0.7)" strokeWidth={1.6} fill="none" />
    <ellipse cx={x} cy={y} rx={26} ry={32} fill={color} />
    <ellipse cx={x - 8} cy={y - 11} rx={6} ry={9} fill="rgba(255,255,255,0.45)" />
    <path d={`M${x - 5} ${y + 31} L${x + 5} ${y + 31} L${x} ${y + 38} Z`} fill={color} />
  </g>
);

/** Falling paper once per Eid day (per phone), for a few seconds. */
const Confetti: React.FC = () => {
  const pieces = useMemo(
    () =>
      Array.from({ length: 70 }, (_, i) => ({
        left: Math.random() * 100,
        delay: Math.random() * 1.6,
        dur: 2.6 + Math.random() * 1.8,
        rot: Math.random() * 360,
        color: ['#D4AF37', '#F3D98B', '#B3261E', '#2E7D4F', '#FFFFFF', '#1F4E8C'][i % 6],
        w: 5 + Math.random() * 5,
      })),
    []
  );
  return (
    <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 z-[25] h-[60%] overflow-hidden">
      {pieces.map((p, i) => (
        <span
          key={i}
          className="amb-confetti absolute top-0 block rounded-[1px]"
          style={{
            left: `${p.left}%`,
            width: p.w,
            height: p.w * 1.6,
            background: p.color,
            animationDelay: `${p.delay}s`,
            animationDuration: `${p.dur}s`,
            transform: `rotate(${p.rot}deg)`,
          }}
        />
      ))}
    </div>
  );
};

function useConfettiOncePerDay(on: boolean, dayKey: string): boolean {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!on) return;
    const k = `alemara.eidConfetti.${dayKey}`;
    try {
      if (localStorage.getItem(k)) return;
      localStorage.setItem(k, '1');
    } catch {
      /* show it anyway */
    }
    setShow(true);
    const t = window.setTimeout(() => setShow(false), 6000);
    return () => window.clearTimeout(t);
  }, [on, dayKey]);
  return show;
}

/* ---------- the overlay ---------- */

/** The window's sky after sunset (one set per SVG; ids are prefixed). */
const SkyGradients: React.FC<{ prefix: string }> = ({ prefix }) => (
  <>
            <linearGradient id={`${prefix}NightSky`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#060A22" />
              <stop offset="1" stopColor="#1A2350" />
            </linearGradient>
            <linearGradient id={`${prefix}DawnSky`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#2B3A6E" />
              <stop offset="1" stopColor="#E9A56B" />
            </linearGradient>
            <linearGradient id={`${prefix}DuskSky`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#3A2D5C" />
              <stop offset="1" stopColor="#F08A45" />
            </linearGradient>
  </>
);

/** The bot switched the lights off («طفّ النور»): dark room, no lamps; the window keeps its own light. */
const LIGHTS_OFF_TINT = { color: '#04050B', opacity: 0.8, lamps: 0 };

export const DiwaniyaAmbience: React.FC<{ mood: Mood; lightsOff?: boolean }> = ({ mood, lightsOff = false }) => {
  const { phase, season } = mood;
  const tint = lightsOff ? LIGHTS_OFF_TINT : TINT[phase];
  const skyId = phase === 'night' ? 'NightSky' : phase === 'fajr' ? 'DawnSky' : 'DuskSky';
  const sky = `url(#amb${skyId})`;
  const skyOff = `url(#off${skyId})`;
  const lit = !lightsOff && (phase === 'night' || phase === 'maghrib' || phase === 'fajr');
  /** How strong the evening is: full at night, lighter at maghrib and fajr. */
  const warm = phase === 'night' ? 1 : phase === 'maghrib' ? 0.6 : phase === 'fajr' ? 0.5 : 0;
  const dayKey = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
  const confetti = useConfettiOncePerDay(Boolean(season.eid), dayKey);

  return (
    <>
      {/* Evening / night with the lights on: a warm, lamp-lit room (no blue). The ceiling and the corners a
          little darker, the floor darker the further it is from the chandelier, and the night only in the
          window. A plain layer (no mix-blend-mode), so it falls on everyone the same on iPhones too. */}
      {tint.opacity > 0 && !lightsOff && (
        <svg
          aria-hidden
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className="pointer-events-none absolute inset-0 z-[12] h-full w-full"
          style={{ opacity: 1, transition: 'opacity 2s ease' }}
        >
          <defs>
            <SkyGradients prefix="amb" />
            <radialGradient id="ambVignette" cx="50%" cy="22%" r="75%">
              <stop offset="0.35" stopColor="#1A0E05" stopOpacity="0" />
              <stop offset="1" stopColor="#1A0E05" stopOpacity={0.6 * warm} />
            </radialGradient>
            <linearGradient id="ambFloor" x1="0" y1="0" x2="0" y2={H} gradientUnits="userSpaceOnUse">
              <stop offset={FADE_TOP / H} stopColor="#1A0E05" stopOpacity="0" />
              <stop offset="1" stopColor="#1A0E05" stopOpacity={0.45 * warm} />
            </linearGradient>
            <radialGradient id="ambWarmLamp">
              <stop offset="0" stopColor="#FFC679" stopOpacity={0.5 * warm} />
              <stop offset="1" stopColor="#FFC679" stopOpacity="0" />
            </radialGradient>
            <mask id="ambGlass" maskUnits="userSpaceOnUse" x={GLASS.x} y={GLASS.y} width={GLASS.w} height={GLASS.h}>
              <image href={GLASS.href} x={GLASS.x} y={GLASS.y} width={GLASS.w} height={GLASS.h} preserveAspectRatio="none" />
            </mask>
          </defs>
          <rect width={W} height={H} fill="#2A1406" opacity={0.28 * warm} />
          <rect width={W} height={H} fill="#FF9A3C" opacity={0.06 * warm} />
          <rect width={W} height={H} fill="url(#ambVignette)" />
          <rect width={W} height={H} fill="url(#ambFloor)" />
          {LAMPS.map((l, i) => (
            <circle key={i} cx={l.x} cy={l.y} r={l.r * 3.2} fill="url(#ambWarmLamp)" opacity={l.k} />
          ))}
          {/* The window: its own glass and view back, tinted by the sky after sunset */}
          <g mask="url(#ambGlass)">
            <image href={BG_HREF} x={0} y={0} width={W} height={H} preserveAspectRatio="none" />
            <rect x={GLASS.x} y={GLASS.y} width={GLASS.w} height={GLASS.h} fill={sky} style={{ mixBlendMode: 'multiply' }} />
          </g>
        </svg>
      )}

      {/* Lights off: a plain dark layer (no blending, so it darkens everyone the same on iPhone too)
          over the whole room; only the window's glass keeps the light from outside. */}
      {lightsOff && (
        <svg
          aria-hidden
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className="pointer-events-none absolute inset-0 z-[12] h-full w-full"
        >
          <defs>
            <SkyGradients prefix="off" />
            <mask id="ambGlassOff" maskUnits="userSpaceOnUse" x={GLASS.x} y={GLASS.y} width={GLASS.w} height={GLASS.h}>
              <image href={GLASS.href} x={GLASS.x} y={GLASS.y} width={GLASS.w} height={GLASS.h} preserveAspectRatio="none" />
            </mask>
          </defs>
          <rect width={W} height={H} fill={LIGHTS_OFF_TINT.color} opacity={LIGHTS_OFF_TINT.opacity} />
          <g mask="url(#ambGlassOff)">
            {/* the picture's own glass and view, back in full light… */}
            <image href={BG_HREF} x={0} y={0} width={W} height={H} preserveAspectRatio="none" />
            {/* …tinted by the sky after sunset */}
            {phase !== 'day' && (
              <rect x={GLASS.x} y={GLASS.y} width={GLASS.w} height={GLASS.h} fill={skyOff} style={{ mixBlendMode: 'multiply' }} />
            )}
          </g>
        </svg>
      )}

      {/* The lamps glow when it gets dark (screen blend: they add light) */}
      {tint.lamps > 0 && (
        <svg
          aria-hidden
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className="pointer-events-none absolute inset-0 z-[13] h-full w-full"
          style={{ mixBlendMode: 'screen' }}
        >
          <defs>
            <radialGradient id="ambLamp">
              <stop offset="0" stopColor="#FFE2A0" stopOpacity="1" />
              <stop offset="0.3" stopColor="#FFC064" stopOpacity="0.55" />
              <stop offset="1" stopColor="#FF9F40" stopOpacity="0" />
            </radialGradient>
          </defs>
          {LAMPS.map((l, i) => (
            <circle key={i} cx={l.x} cy={l.y} r={l.r * 1.35} fill="url(#ambLamp)" opacity={tint.lamps * l.k} style={{ transition: 'opacity 2s ease' }} />
          ))}
        </svg>
      )}

      {/* The window and decorations */}
      <svg aria-hidden viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="pointer-events-none absolute inset-0 z-[13] h-full w-full">
        <defs>
          <radialGradient id="ambLamp">
            <stop offset="0" stopColor="#FFE7B0" stopOpacity="0.95" />
            <stop offset="0.35" stopColor="#FFC870" stopOpacity="0.45" />
            <stop offset="1" stopColor="#FFB050" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="ambLanternGlow">
            <stop offset="0" stopColor="#FFD27A" stopOpacity="0.85" />
            <stop offset="1" stopColor="#FFB050" stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* The window: night sky with a moon and stars; dawn and dusk colours */}
        {phase !== 'day' && (
          <g>

            {phase === 'night' && (
              <>
                <circle cx={WINDOW.x + WINDOW.w * 0.62} cy={WINDOW.y + WINDOW.h * 0.28} r={15} fill="#F4F1DE" />
                <circle cx={WINDOW.x + WINDOW.w * 0.62 + 7} cy={WINDOW.y + WINDOW.h * 0.28 - 4} r={13} fill="#0D1433" />
                {[
                  [0.2, 0.15],
                  [0.35, 0.42],
                  [0.8, 0.55],
                  [0.25, 0.7],
                  [0.7, 0.85],
                  [0.5, 0.62],
                ].map(([fx, fy], i) => (
                  <circle
                    key={i}
                    cx={WINDOW.x + WINDOW.w * fx}
                    cy={WINDOW.y + WINDOW.h * fy}
                    r={2.4}
                    fill="#fff"
                    className="amb-twinkle"
                    style={{ animationDelay: `${i * 0.5}s` }}
                  />
                ))}
              </>
            )}
          </g>
        )}

        {/* Ramadan: lanterns from the ceiling beams, a crescent on the wall, a string of lights */}
        {season.ramadan && (
          <>
            <StringLights x1={250} x2={830} y={448} sag={22} lit={lit} />
            <Lantern x={235} top={235} len={120} s={0.9} delay={0} lit={lit} />
            <Lantern x={395} top={345} len={70} s={0.75} delay={0.8} lit={lit} />
            <Lantern x={690} top={345} len={70} s={0.75} delay={1.6} lit={lit} />
            <Lantern x={850} top={235} len={120} s={0.9} delay={0.4} lit={lit} />
            <Crescent x={655} y={455} lit={lit} />
          </>
        )}

        {/* Eid: bunting under the ceiling, balloons in the corners */}
        {season.eid && (
          <>
            <Bunting x1={70} x2={500} y={300} sag={40} />
            <Bunting x1={580} x2={1010} y={300} sag={40} />
            <Balloon x={62} y={420} color="#D4AF37" delay={0} />
            <Balloon x={108} y={448} color="#F5F0E6" delay={0.6} />
            <Balloon x={80} y={485} color="#B3261E" delay={1.1} />
            <Balloon x={960} y={330} color="#F5F0E6" delay={0.3} />
            <Balloon x={1005} y={360} color="#D4AF37" delay={0.9} />
            <Balloon x={975} y={398} color="#2E7D4F" delay={1.4} />
          </>
        )}
      </svg>

      {confetti && <Confetti />}
    </>
  );
};
