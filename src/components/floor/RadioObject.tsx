import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { getRadioLevel, radioHasLevel } from '../../utils/mediaPlayback';
import { useRadio } from '../../radio/RadioProvider';
import { RadioMarquee } from '../../radio/RadioMarquee';
import { radioEndMs, serverNow } from '../../radio/radioSync';
import type { FloorBox } from './DiwaniyaFloor';
import { FloorSlot } from './DiwaniyaFloor';
import { RadioSheet } from './RadioSheet';

/* Where things are on the picture (diwaniya-radio 780×606), in % of it. */
const IMG_ASPECT = 780 / 606;
/** The glass of the display (the printed text under it is covered). */
const SCREEN = { left: 50.9, top: 38.0, width: 37.8, height: 17.4 };
/** The speaker cone behind the grille, on the left. */
const CONE = { cx: 26.4, cy: 62.2, d: 27.5 };

/** One line that shrinks to fit its box (the display is small at floor scale). */
const FitLine: React.FC<{ text: string; className?: string; style?: React.CSSProperties }> = ({ text, className = '', style }) => {
  const boxRef = useRef<HTMLSpanElement | null>(null);
  const textRef = useRef<HTMLSpanElement | null>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const fit = () => {
      const box = boxRef.current;
      const t = textRef.current;
      if (!box || !t || !t.offsetWidth) return;
      setScale(Math.min(1, (box.clientWidth - 1) / t.offsetWidth));
    };
    fit();
    const ro = typeof ResizeObserver !== 'undefined' && boxRef.current ? new ResizeObserver(fit) : null;
    if (ro && boxRef.current) ro.observe(boxRef.current);
    return () => ro?.disconnect();
  }, [text]);
  return (
    <span ref={boxRef} className={`flex w-full justify-center overflow-hidden whitespace-nowrap ${className}`} style={style}>
      <span ref={textRef} className="inline-block" style={{ fontSize: `${scale}em` }}>
        {text}
      </span>
    </span>
  );
};

/** الراديو «شغال الآن»: the old wooden radio on the floor. Tap: the sheet. */
export const RadioObject: React.FC<{ box: FloorBox }> = ({ box }) => {
  const radio = useRadio();
  const [open, setOpen] = useState(false);
  const coneRef = useRef<HTMLSpanElement | null>(null);
  const now = radio?.now ?? null;
  const player = radio?.player;

  // On air: until its time is up (the queue moves on a moment later).
  const [, setTick] = useState(0);
  const onAir = !!now && serverNow() < radioEndMs(now);
  useEffect(() => {
    if (!now) return;
    const left = radioEndMs(now) - serverNow();
    if (left <= 0) return;
    const t = window.setTimeout(() => setTick((n) => n + 1), Math.min(left + 50, 2_147_000_000));
    return () => window.clearTimeout(t);
  }, [now]);

  // The cone follows the sound when this phone is playing it (and the level can be read).
  const audible = !!player?.audible && onAir;
  const levelLive = audible && radioHasLevel();
  useEffect(() => {
    if (!levelLive) return;
    let raf = 0;
    let smooth = 0;
    const loop = () => {
      const lvl = getRadioLevel();
      smooth = smooth * 0.55 + lvl * 0.45;
      coneRef.current?.style.setProperty('--lvl', smooth.toFixed(3));
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      coneRef.current?.style.setProperty('--lvl', '0');
    };
  }, [levelLive]);

  if (!radio?.enabled) return null;
  const u = box.u;
  const label = onAir ? `الراديو شغال: ${now!.title}` : 'الراديو: ساكت، دوس وحط مقطع';

  return (
    <>
      <FloorSlot box={box} label={label} onClick={() => setOpen(true)}>
        <span className="absolute inset-0 flex items-end justify-center">
          <span
            className="relative block h-full"
            style={{ aspectRatio: `${IMG_ASPECT}`, maxWidth: '100%', fontSize: 7.4 * u }}
          >
            <picture>
              <source srcSet="/images/diwaniya-radio.webp" type="image/webp" />
              <img
                src="/images/diwaniya-radio.png"
                alt=""
                draggable={false}
                decoding="async"
                className="absolute inset-0 h-full w-full select-none object-contain"
              />
            </picture>
            {onAir && (
              <span
                ref={coneRef}
                aria-hidden
                className={`radio-cone ${levelLive ? '' : 'is-calm'}`}
                style={{
                  left: `${CONE.cx - CONE.d / 2}%`,
                  width: `${CONE.d}%`,
                  top: `${CONE.cy - (CONE.d * IMG_ASPECT) / 2}%`,
                  height: `${CONE.d * IMG_ASPECT}%`,
                }}
              />
            )}
            <span
              aria-hidden
              className={`radio-screen flex items-center ${onAir ? 'is-live' : 'is-quiet'}`}
              style={{
                left: `${SCREEN.left}%`,
                top: `${SCREEN.top}%`,
                width: `${SCREEN.width}%`,
                height: `${SCREEN.height}%`,
                padding: `0 ${2 * u}px`,
              }}
            >
              {onAir ? (
                <RadioMarquee
                  text={now!.title}
                  className="w-full font-extrabold leading-none text-[#3a1e05]"
                  style={{ textShadow: '0 0 0.35em rgba(255,230,170,0.9)' }}
                  speed={0.06}
                />
              ) : (
                <FitLine text="الديوانية - ساكت" className="font-bold leading-none text-[#3d2208]" style={{ opacity: 0.85 }} />
              )}
            </span>
          </span>
        </span>
      </FloorSlot>
      {open && <RadioSheet onClose={() => setOpen(false)} />}
    </>
  );
};
