import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FaceCircle } from './FaceCircle';
import { useStories, type Story } from '../stories/StoriesProvider';
import { useStoryMedia } from '../stories/StoryViewer';
import type { Member } from '../types/diwaniya';

/**
 * The Diwaniya TV: plays the latest stories on the black screen painted in the
 * background. Measured on diwaniya_bg.webp (1080×2341), after the TV was made bigger
 * (10 Dec 2026: it fills the wall between the two portraits, under the clock): the
 * screen sits 1 px inside the black panel, x 442–652 (210 px) and y 552–678 (126 px).
 */
const IMG_W = 1080;
const IMG_H = 2341;
const SCREEN = { x: 442, y: 552, w: 210, h: 126 };
const ROTATE_MS = 8000;
const FADE_MS = 900;

const NOISE_SVG = `url("data:image/svg+xml,${encodeURIComponent(
  "<svg xmlns='http://www.w3.org/2000/svg' width='120' height='120'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 0.55 0'/></filter><rect width='120' height='120' filter='url(%23n)'/></svg>"
)}")`;

const usePageVisible = () => {
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible');
  useEffect(() => {
    const on = () => setVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);
  return visible;
};

/** One story, fitted to the wide screen: blurred fill behind, whole picture in front. */
const TVSlide: React.FC<{
  story: Story;
  member: Member | null;
  /** Playing (the shown slide while the Diwaniya is on screen). */
  active: boolean;
  /** Allowed to download a video (the Diwaniya is on screen). */
  load: boolean;
  tvH: number;
}> = ({ story, member, active, load, tvH }) => {
  // Videos only download while the Diwaniya is actually on screen.
  const { src } = useStoryMedia(story.type === 'video' && !load ? null : story);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [poster, setPoster] = useState<string | null>(null);

  // A still frame of the video for the blurred background (one video only).
  const grabPoster = () => {
    const v = videoRef.current;
    if (!v || poster || !v.videoWidth) return;
    try {
      const c = document.createElement('canvas');
      c.width = 96;
      c.height = Math.max(1, Math.round((96 * v.videoHeight) / v.videoWidth));
      c.getContext('2d')?.drawImage(v, 0, 0, c.width, c.height);
      setPoster(c.toDataURL('image/jpeg', 0.6));
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (active) v.play().catch(() => {});
    else v.pause();
  }, [active, src]);

  const name = member?.displayName || '';
  const fallbackFace = (
    <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-[#2A180C] to-[#0C0704]">
      {member && (
        <FaceCircle
          uid={member.uid}
          avatarKey={member.avatarKey}
          name={name}
          size={Math.max(8, Math.round(tvH * 0.55))}
          className="opacity-60 blur-[1px]"
        />
      )}
    </div>
  );

  if (story.type === 'text') {
    return (
      <div className="absolute inset-0 flex items-center justify-center px-[6%]" style={{ background: story.bg }}>
        <p
          dir="auto"
          className="text-center font-extrabold leading-tight text-white"
          style={{
            fontSize: Math.max(5, tvH * 0.2),
            display: '-webkit-box',
            WebkitLineClamp: 2,
            WebkitBoxOrient: 'vertical',
            overflow: 'hidden',
            textShadow: '0 1px 2px rgba(0,0,0,0.5)',
          }}
        >
          {story.text}
        </p>
      </div>
    );
  }

  if (!src) return fallbackFace;

  if (story.type === 'image') {
    return (
      <>
        <img
          src={src}
          alt=""
          aria-hidden
          className="absolute inset-0 h-full w-full scale-110 object-cover"
          style={{ filter: 'blur(8px) brightness(0.6)' }}
        />
        <img src={src} alt="" className="absolute inset-0 h-full w-full object-contain" />
      </>
    );
  }

  return (
    <>
      {poster ? (
        <img
          src={poster}
          alt=""
          aria-hidden
          className="absolute inset-0 h-full w-full scale-110 object-cover"
          style={{ filter: 'blur(8px) brightness(0.6)' }}
        />
      ) : (
        fallbackFace
      )}
      <video
        ref={videoRef}
        src={src}
        muted
        loop
        playsInline
        autoPlay
        preload="auto"
        onLoadedData={grabPoster}
        className="absolute inset-0 h-full w-full object-contain"
      />
    </>
  );
};

export const DiwaniyaTV: React.FC<{ members: Member[]; visible: boolean; lightsOff?: boolean }> = ({
  members,
  visible,
  lightsOff = false,
}) => {
  const { enabled, latest, openViewer } = useStories();
  const pageVisible = usePageVisible();
  const onScreen = visible && pageVisible;
  const boxRef = useRef<HTMLButtonElement | null>(null);
  const [tvH, setTvH] = useState(34);
  const memberByUid = useMemo(() => new Map(members.map((m) => [m.uid, m])), [members]);

  const list = enabled ? latest : [];
  const [index, setIndex] = useState(0);
  const [prev, setPrev] = useState<Story | null>(null);
  const story = list.length ? list[index % list.length] : null;
  const indexRef = useRef(index);
  indexRef.current = index;

  // A new story arrives: show it first.
  const newestId = list[0]?.id;
  useEffect(() => {
    setIndex(0);
  }, [newestId]);

  // Rotate every 8 s, cross-fading from the previous one.
  useEffect(() => {
    if (list.length < 2 || !onScreen) return;
    const t = window.setInterval(() => {
      const i = indexRef.current % list.length;
      setPrev(list[i] || null);
      setIndex((i + 1) % list.length);
    }, ROTATE_MS);
    return () => window.clearInterval(t);
  }, [list, onScreen]);

  useEffect(() => {
    if (!prev) return;
    const t = window.setTimeout(() => setPrev(null), FADE_MS);
    return () => window.clearTimeout(t);
  }, [prev]);

  useEffect(() => {
    const el = boxRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setTvH(el.clientHeight || 34));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const owner = story ? memberByUid.get(story.uid) || null : null;
  const badgeH = Math.max(5, tvH * 0.2);

  return (
    <button
      ref={boxRef}
      type="button"
      dir="ltr"
      aria-label={story ? `ستوري ${owner?.displayName || ''}` : 'تلفزيون الإمارة'}
      onClick={() => story && openViewer(story.uid, story.id)}
      className={`chat-no-callout absolute overflow-hidden bg-[#050302] focus:outline-none ${lightsOff ? 'z-[14]' : ''}`}
      style={{
        // In the dark the screen is a light of its own: above the dark, glowing on the wall
        boxShadow: lightsOff ? '0 0 14px 5px rgba(150,190,255,0.22), 0 0 40px 14px rgba(120,160,255,0.12)' : undefined,
        transition: 'box-shadow 2s ease',
        left: `${(SCREEN.x / IMG_W) * 100}%`,
        top: `${(SCREEN.y / IMG_H) * 100}%`,
        width: `${(SCREEN.w / IMG_W) * 100}%`,
        height: `${(SCREEN.h / IMG_H) * 100}%`,
        borderRadius: 2,
      }}
    >
      {story ? (
        <>
          {prev && prev.id !== story.id && (
            <div className="absolute inset-0">
              <TVSlide story={prev} member={memberByUid.get(prev.uid) || null} active={false} load={onScreen} tvH={tvH} />
            </div>
          )}
          <div key={story.id} className="tv-fade-in absolute inset-0">
            <TVSlide story={story} member={owner} active={onScreen} load={onScreen} tvH={tvH} />
          </div>

          {/* Owner + "مباشر", top-right, well under a quarter of the screen */}
          <div
            dir="rtl"
            className="pointer-events-none absolute flex max-w-[62%] items-center rounded-full bg-black/55"
            style={{
              top: tvH * 0.07,
              right: tvH * 0.07,
              height: badgeH,
              gap: badgeH * 0.22,
              paddingInline: badgeH * 0.18,
              fontFamily: "'Tajawal', 'Cairo', sans-serif",
            }}
          >
            {owner && (
              <FaceCircle
                uid={owner.uid}
                avatarKey={owner.avatarKey}
                name={owner.displayName}
                size={Math.round(badgeH * 0.8)}
                borderClass="border-0"
              />
            )}
            <span className="truncate font-bold text-white" style={{ fontSize: badgeH * 0.58, lineHeight: 1 }}>
              {owner?.displayName || ''}
            </span>
            <span className="flex shrink-0 items-center font-extrabold text-white" style={{ fontSize: badgeH * 0.55, gap: badgeH * 0.15, lineHeight: 1 }}>
              <span className="tv-live-dot shrink-0 rounded-full bg-[#E5484D]" style={{ width: badgeH * 0.36, height: badgeH * 0.36 }} />
              مباشر
            </span>
          </div>
        </>
      ) : (
        <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-[#16100B] to-[#050302]">
          <div
            aria-hidden
            className="tv-noise absolute inset-[-50%] opacity-[0.07]"
            style={{ backgroundImage: NOISE_SVG }}
          />
          <span
            className="relative font-extrabold text-[#D4AF37]/45"
            style={{ fontSize: Math.max(6, tvH * 0.26), fontFamily: "'Tajawal', 'Cairo', sans-serif" }}
          >
            الإمارة
          </span>
        </div>
      )}

      {/* Screen gloss */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'linear-gradient(135deg, rgba(255,255,255,0.14) 0%, rgba(255,255,255,0.04) 38%, rgba(255,255,255,0) 55%)',
        }}
      />
    </button>
  );
};
