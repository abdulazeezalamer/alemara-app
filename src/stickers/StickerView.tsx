import React, { useEffect, useRef, useState } from 'react';
import { StickerPhosphorIcon } from '../components/DiwaniyaIcons';
import { parseStickerKey, type StickerRef } from './stickerKeys';
import { loadLegacyStickerUrl, loadStickerUrl, peekStickerUrl, reloadStickerUrl, stickerIsVideo } from './stickerMedia';
import { useMotionLimited, useOnScreen } from './stickerMotion';

const GOLD = '#D4AF37';

function useStickerUrl(ref: string | null | undefined) {
  const [url, setUrl] = useState<string | null>(() => (ref ? peekStickerUrl(ref) : null));
  useEffect(() => {
    if (!ref) return setUrl(null);
    let alive = true;
    const hit = peekStickerUrl(ref);
    if (hit) return setUrl(hit);
    setUrl(null);
    loadStickerUrl(ref).then((u) => alive && setUrl(u));
    return () => {
      alive = false;
    };
  }, [ref]);
  return url;
}

const Placeholder: React.FC<{ size: number }> = ({ size }) => (
  <div style={{ width: size, height: size }} className="animate-pulse rounded-2xl bg-white/5" />
);

/** A cloud sticker: animated ones move only on screen, and once when motion is limited. */
const CloudSticker: React.FC<{
  r: Extract<StickerRef, { kind: 'cloud' }>;
  size: number;
  /** In a big preview: always move (still once when motion is limited). */
  forcePlay?: boolean;
  className?: string;
}> = ({ r, size, forcePlay, className }) => {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const onScreen = useOnScreen(el, r.animated && !forcePlay);
  const limited = useMotionLimited();
  const [playedOnce, setPlayedOnce] = useState(false);
  const visible = forcePlay || onScreen;
  const animate = r.animated && visible && !(limited && playedOnce);
  const anim = useStickerUrl(r.animated && animate ? r.mediaRef : null);
  const still = useStickerUrl(r.animated ? (animate && anim ? null : r.thumbRef) : r.mediaRef);
  // Limited motion: one loop, then the still frame.
  useEffect(() => {
    if (!limited || !animate || !anim) return;
    const t = window.setTimeout(() => setPlayedOnce(true), Math.max(800, Math.min(10_000, r.durationMs || 3000)));
    return () => window.clearTimeout(t);
  }, [limited, animate, anim, r.durationMs]);
  const [fixed, setFixed] = useState<string | null>(null);
  const [broken, setBroken] = useState(false);
  const src = fixed || (animate && anim ? anim : still || anim);
  const shownRef = animate && anim ? r.mediaRef : r.animated ? r.thumbRef : r.mediaRef;
  // A file that won't draw: download it once more (it may have been saved under the wrong type).
  const onError = () => {
    void reloadStickerUrl(shownRef).then((u) => (u ? setFixed(u) : setBroken(true)));
  };
  const asVideo = src && stickerIsVideo(shownRef);
  return (
    <div ref={setEl} style={{ width: size, height: size }} className={`relative ${className || ''}`}>
      {broken ? (
        <div style={{ width: size, height: size }} className="flex items-center justify-center rounded-2xl bg-white/5 text-[11px] text-white/50">
          ملصق ما انفتح
        </div>
      ) : src && asVideo ? (
        <video
          src={src}
          muted
          loop
          playsInline
          autoPlay
          onError={onError}
          style={{ width: size, height: size }}
          className="pointer-events-none select-none object-contain"
        />
      ) : src ? (
        <img
          draggable={false}
          src={src}
          alt="ملصق"
          onError={onError}
          style={{ width: size, height: size }}
          className="pointer-events-none select-none object-contain"
        />
      ) : (
        <Placeholder size={size} />
      )}
    </div>
  );
};

/** Old «ملصقاتي»: a chat photo, or a chat video that loops. */
const LegacySticker: React.FC<{ r: Extract<StickerRef, { kind: 'legacy' }>; size: number; forcePlay?: boolean }> = ({
  r,
  size,
  forcePlay,
}) => {
  const [src, setSrc] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement | null>(null);
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const onScreen = useOnScreen(el, r.video && !forcePlay);
  const limited = useMotionLimited();
  useEffect(() => {
    let alive = true;
    loadLegacyStickerUrl(r.mediaId, r.video).then((u) => alive && setSrc(u));
    return () => {
      alive = false;
    };
  }, [r.mediaId, r.video]);
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    if (forcePlay || onScreen) void v.play().catch(() => {});
    else v.pause();
  }, [onScreen, forcePlay, src]);
  if (!src) return <Placeholder size={size} />;
  return (
    <div ref={setEl} style={{ width: size, height: size }}>
      {r.video ? (
        <video
          ref={video}
          src={src}
          loop={!limited}
          muted
          playsInline
          autoPlay={!limited || forcePlay}
          style={{ width: size, height: size }}
          className="pointer-events-none rounded-2xl object-cover"
        />
      ) : (
        <img draggable={false} src={src} alt="ملصق" style={{ width: size, height: size }} className="rounded-2xl object-contain" />
      )}
    </div>
  );
};

/** Draws any sticker key (built-in, old local, or cloud). */
export const StickerView: React.FC<{
  value: string;
  size: number;
  forcePlay?: boolean;
  color?: string;
  className?: string;
}> = ({ value, size, forcePlay, color = GOLD, className }) => {
  const r = parseStickerKey(value);
  if (r?.kind === 'cloud') return <CloudSticker r={r} size={size} forcePlay={forcePlay} className={className} />;
  if (r?.kind === 'legacy') return <LegacySticker r={r} size={size} forcePlay={forcePlay} />;
  return (
    <span style={{ width: size, height: size }} className={`block ${className || ''}`}>
      <StickerPhosphorIcon value={value} color={color} className="h-full w-full" />
    </span>
  );
};
