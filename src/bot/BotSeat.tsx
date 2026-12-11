import React, { useEffect, useRef, useState } from 'react';
import type { Member } from '../types/diwaniya';
import { BOT_SEATED_SRC, BOT_UID } from './bot';

/**
 * «بوت عبدالعزيز» on the guest seat:
 *  - waves 👋 when you open the diwaniya, and when one of the guys comes online (from the live hub's
 *    online list, which every phone already gets: nothing is read or written for this);
 *  - with nothing going on for a while, opens his laptop: code bits float up and the screen's light
 *    plays on his face;
 *  - every minute or so he sips his tea (steam drawn in code), then goes back to what he was doing;
 *  - asleep at night (dimmed, Zzz);
 *  - lights off («طفّ النور»): at his laptop, its light the only light on his face.
 */

const WAVE_SRC = '/bot/seated-wave.webp';
const LAPTOP_SRC = '/bot/seated-laptop.webp';
const TEA_SRC = '/bot/seated-tea.webp';
/** Just the glowing eyes and smile of each pose (same size as the pose), drawn above the dark. */
const EYES_SRC: Record<'idle' | 'wave' | 'laptop' | 'tea', string> = {
  idle: '/bot/eyes-seated.webp',
  wave: '/bot/eyes-seated-wave.webp',
  laptop: '/bot/eyes-seated-laptop.webp',
  tea: '/bot/eyes-seated-tea.webp',
};
const SIP_MS = 2600;
const WAVE_MS = 3200;
const IDLE_MS = 20_000;
const GLYPHS = ['</>', '{ }', '01', '⚙', '10', '=>', '#', '()'];

type Pose = 'idle' | 'wave' | 'laptop' | 'tea';

const firstName = (n: string) => n.trim().split(/\s+/)[0] || n;

export const BotSeat: React.FC<{
  asleep: boolean;
  lightsOff?: boolean;
  onlineUids: string[] | null;
  currentUid: string;
  members: Member[];
  onOpen: () => void;
  style: React.CSSProperties;
  labelClass: string;
}> = ({ asleep, lightsOff = false, onlineUids, currentUid, members, onOpen, style, labelClass }) => {
  const [pose, setPose] = useState<Pose>('wave');
  const [hello, setHello] = useState('يا هلا 👋');
  const waveTimer = useRef<number | undefined>(undefined);
  const idleTimer = useRef<number | undefined>(undefined);
  const lastArrivalAt = useRef(0);
  const seen = useRef<Set<string> | null>(null);
  const membersRef = useRef(members);
  membersRef.current = members;

  const scheduleIdle = () => {
    window.clearTimeout(idleTimer.current);
    idleTimer.current = window.setTimeout(() => setPose((p) => (p === 'idle' ? 'laptop' : p)), IDLE_MS);
  };
  const wave = (text: string) => {
    setHello(text);
    setPose('wave');
    window.clearTimeout(waveTimer.current);
    waveTimer.current = window.setTimeout(() => {
      setPose('idle');
      scheduleIdle();
    }, WAVE_MS);
  };

  // A sip of tea every 50–80 s (idle or at the laptop), then back to what he was doing.
  const poseRef = useRef<Pose>('wave');
  poseRef.current = pose;
  useEffect(() => {
    let t: number | undefined;
    let back: number | undefined;
    const next = () => {
      t = window.setTimeout(() => {
        const was = poseRef.current;
        if (!asleep && (was === 'idle' || was === 'laptop')) {
          setPose('tea');
          back = window.setTimeout(() => setPose((p) => (p === 'tea' ? was : p)), SIP_MS);
        }
        next();
      }, 50_000 + Math.random() * 30_000);
    };
    next();
    return () => {
      window.clearTimeout(t);
      window.clearTimeout(back);
    };
  }, [asleep]);

  // Opening the diwaniya: a wave for me.
  useEffect(() => {
    wave('يا هلا 👋');
    // Something happening (a tap anywhere) closes the laptop.
    const wake = () => {
      setPose((p) => (p === 'laptop' ? 'idle' : p));
      scheduleIdle();
    };
    window.addEventListener('pointerdown', wake);
    return () => {
      window.removeEventListener('pointerdown', wake);
      window.clearTimeout(waveTimer.current);
      window.clearTimeout(idleTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Someone came online → «هلا بفلان». The first list only fills the memory; one wave per 12 s at most.
  useEffect(() => {
    if (!onlineUids) return;
    const now = new Set(onlineUids.filter((u) => u !== BOT_UID));
    const before = seen.current;
    seen.current = now;
    if (!before) return;
    const arrived = [...now].filter((u) => !before.has(u) && u !== currentUid);
    if (!arrived.length || Date.now() - lastArrivalAt.current < 12_000) return;
    lastArrivalAt.current = Date.now();
    const who = membersRef.current.find((m) => m.uid === arrived[0]);
    wave(who ? `هلا بـ${firstName(who.displayName)} 👋` : 'يا هلا 👋');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onlineUids, currentUid]);

  const shown: Pose = asleep ? 'idle' : lightsOff && pose !== 'wave' ? 'laptop' : pose;
  const imgClass = 'absolute inset-0 block h-full w-full select-none transition-opacity duration-300';

  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={asleep ? 'بوت عبدالعزيز (نايم)' : 'بوت عبدالعزيز'}
      style={style}
      className="group absolute cursor-pointer focus:outline-none"
    >
      <div dir="rtl" data-seat-label="" style={{ transform: 'translate(-50%, 0px)' }} className={labelClass}>
        <span className="text-[9px] leading-none">🤖</span>
        <span>{asleep ? 'البوت نايم' : 'البوت'}</span>
      </div>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 -translate-x-1/2 bottom-[1%] w-[90%] h-[11%] rounded-full"
        style={{ background: 'radial-gradient(ellipse at center, rgba(10, 6, 3, 0.72) 0%, rgba(10, 6, 3, 0.32) 55%, transparent 80%)' }}
      />
      {/* 85% of the seat, to the right and a touch lower: his head stays clear of صقر's face. The three poses are
          the same size and stacked, so switching is a cross-fade. */}
      <div
        className="relative ml-auto w-[85%] translate-y-[4%] transition-[filter] duration-700 group-active:scale-[0.98]"
        style={{ aspectRatio: '520 / 750', filter: asleep ? 'brightness(0.55) saturate(0.6)' : undefined }}
      >
        <img src={BOT_SEATED_SRC} alt="" draggable={false} className={imgClass} style={{ opacity: shown === 'idle' ? 1 : 0 }} />
        <img src={WAVE_SRC} alt="" draggable={false} className={imgClass} style={{ opacity: shown === 'wave' ? 1 : 0 }} />
        <img src={LAPTOP_SRC} alt="" draggable={false} className={imgClass} style={{ opacity: shown === 'laptop' ? 1 : 0 }} />
        <img src={TEA_SRC} alt="" draggable={false} className={imgClass} style={{ opacity: shown === 'tea' ? 1 : 0 }} />
      </div>

      {/* His eyes and smile are lights of their own: above the night / lights-off dark (z 14), in the
          picture's exact box, one per pose (taken from the pose's own picture). Off only when he sleeps. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute right-0 top-0 z-[14] w-[85%] translate-y-[4%] transition-opacity duration-700"
        style={{ aspectRatio: '520 / 750', opacity: asleep ? 0 : 1 }}
      >
        {(['idle', 'wave', 'laptop', 'tea'] as Pose[]).map((p) => (
          <img
            key={p}
            src={EYES_SRC[p]}
            alt=""
            draggable={false}
            className={imgClass}
            style={{ opacity: shown === p ? 1 : 0 }}
          />
        ))}
      </div>

      {/* Effects, above the night darkness (z 14), in the picture's own box */}
      <div className="pointer-events-none absolute right-0 top-0 z-[14] h-full w-[85%] translate-y-[4%]">
        {shown === 'wave' && (
          <span
            dir="rtl"
            className="bot-hello absolute left-1/2 top-[-9%] -translate-x-1/2 whitespace-nowrap rounded-full border border-[#D4AF37]/50 bg-[#140C07]/90 px-1.5 py-[1px] text-[8.5px] font-bold text-[#F3D98B] shadow-md sm:text-[10px]"
          >
            {hello}
          </span>
        )}
        {shown === 'laptop' && (
          <>
            {lightsOff && (
              // In the dark the screen is the only light: a stronger glow over his face and chest
              <span
                className="bot-screenlight absolute rounded-[45%]"
                style={{
                  left: '18%',
                  top: '4%',
                  width: '66%',
                  height: '52%',
                  background: 'radial-gradient(ellipse at 45% 45%, rgba(140,210,255,0.55), rgba(90,150,255,0.18) 50%, transparent 72%)',
                  mixBlendMode: 'screen',
                }}
              />
            )}
            {/* The screen's light on his visor and chest, always shifting */}
            <span
              className="bot-screenlight absolute rounded-[45%]"
              style={{
                left: '36%',
                top: '9%',
                width: '34%',
                height: '17%',
                background: 'radial-gradient(ellipse at 40% 60%, rgba(120,200,255,0.75), rgba(90,150,255,0.25) 55%, transparent 75%)',
                mixBlendMode: 'screen',
              }}
            />
            <span
              className="bot-screenlight absolute rounded-full"
              style={{
                left: '12%',
                top: '30%',
                width: '50%',
                height: '34%',
                background: 'radial-gradient(ellipse at 30% 80%, rgba(120,190,255,0.35), transparent 70%)',
                mixBlendMode: 'screen',
                animationDelay: '0.7s',
              }}
            />
            {GLYPHS.slice(0, 5).map((g, i) => (
              <span
                key={i}
                className="bot-glyph absolute font-mono font-black text-[#9FD8FF]"
                style={{
                  left: `${8 + i * 7}%`,
                  top: '50%',
                  fontSize: 'clamp(8px, 2.8vw, 13px)',
                  animationDelay: `${i * 0.55}s`,
                  textShadow: '0 0 6px rgba(120,200,255,0.9)',
                }}
              >
                {GLYPHS[(i * 3) % GLYPHS.length]}
              </span>
            ))}
          </>
        )}
        {shown === 'tea' && (
          // Steam off the tea glass (held at his visor)
          <span className="absolute" style={{ left: '44%', top: '19%', width: '10%', height: '12%' }}>
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                className="bot-steam absolute bottom-0 block rounded-full"
                style={{ left: `${i * 32}%`, width: '28%', height: '100%', animationDelay: `${i * 0.45}s` }}
              />
            ))}
          </span>
        )}
        {asleep && (
          <span className="bot-zzz absolute right-[14%] top-[2%] text-[11px] font-black text-[#F3D98B] sm:text-[14px]">
            Z<span className="text-[0.8em]">z</span>
            <span className="text-[0.6em]">z</span>
          </span>
        )}
      </div>
    </button>
  );
};
