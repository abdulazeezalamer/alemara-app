import React, { useEffect, useState } from 'react';
import { boxartUrl } from './identify';
import { SYSTEMS, type SystemId } from './systems';

/** A cover drawn in code: the console's colour, its name and the game's title. */
export const DefaultCover: React.FC<{ system: SystemId; title: string }> = ({ system, title }) => {
  const sys = SYSTEMS[system];
  const sega = sys.brand === 'sega';
  return (
    <svg viewBox="0 0 100 140" preserveAspectRatio="none" className="h-full w-full" aria-hidden>
      <defs>
        <linearGradient id={`cv-${system}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={sys.color} />
          <stop offset="1" stopColor="#0b0b12" />
        </linearGradient>
      </defs>
      <rect width="100" height="140" fill={`url(#cv-${system})`} />
      {/* Brand band: a grid strip for Sega, a red bar with a white rim for Nintendo. */}
      {sega ? (
        <g>
          <rect width="100" height="22" fill="#0b0b12" />
          {Array.from({ length: 12 }, (_, i) => (
            <rect key={i} x={i * 8.5} y="22" width="7" height="3" fill="#ffffff" opacity="0.25" />
          ))}
          <text x="50" y="15" textAnchor="middle" fontSize="11" fontWeight="900" fill="#ffffff" letterSpacing="2" fontFamily="Arial Black, Arial, sans-serif">
            SEGA
          </text>
        </g>
      ) : (
        <g>
          <rect width="100" height="22" fill="#ffffff" />
          <rect x="3" y="3" width="94" height="16" rx="8" fill={sys.color} />
          <text x="50" y="14.5" textAnchor="middle" fontSize="8.5" fontWeight="800" fill="#ffffff" fontFamily="Arial, sans-serif">
            Nintendo
          </text>
        </g>
      )}
      <text x="50" y="40" textAnchor="middle" fontSize="7" fontWeight="700" fill="#ffffff" opacity="0.85" fontFamily="Arial, sans-serif" letterSpacing="1">
        {sys.badge}
      </text>
      {/* A cartridge outline in the middle. */}
      <g transform="translate(30 56)" opacity="0.5">
        <rect width="40" height="44" rx="4" fill="none" stroke="#ffffff" strokeWidth="2" />
        <rect x="8" y="8" width="24" height="18" rx="2" fill="#ffffff" opacity="0.35" />
        <rect x="6" y="36" width="28" height="4" fill="#ffffff" opacity="0.6" />
      </g>
      <foreignObject x="6" y="106" width="88" height="30">
        <div
          style={{
            color: '#fff',
            fontSize: 8,
            fontWeight: 800,
            lineHeight: 1.25,
            textAlign: 'center',
            fontFamily: 'Tajawal, Cairo, sans-serif',
            overflow: 'hidden',
            display: '-webkit-box',
            WebkitLineClamp: 2,
            WebkitBoxOrient: 'vertical',
          }}
        >
          {title}
        </div>
      </foreignObject>
    </svg>
  );
};

/**
 * A game's cover: the picture the member chose, else the libretro box art (from the
 * web, kept by the browser cache), else the drawn one.
 */
export const RetroCover: React.FC<{
  system: SystemId;
  title: string;
  officialName?: string;
  customCover?: Blob;
  className?: string;
  style?: React.CSSProperties;
}> = ({ system, title, officialName, customCover, className = '', style }) => {
  const [customUrl, setCustomUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const remote = boxartUrl(system, officialName);

  useEffect(() => {
    if (!customCover) {
      setCustomUrl(null);
      return;
    }
    const u = URL.createObjectURL(customCover);
    setCustomUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [customCover]);

  useEffect(() => setFailed(false), [remote]);

  const src = customUrl || (!failed ? remote : null);
  return (
    <div className={`relative overflow-hidden bg-[#0b0b12] ${className}`} style={{ aspectRatio: SYSTEMS[system].boxAspect, ...style }}>
      {src ? (
        <img
          src={src}
          alt={title}
          loading="lazy"
          decoding="async"
          draggable={false}
          referrerPolicy="no-referrer"
          onError={() => (customUrl ? setCustomUrl(null) : setFailed(true))}
          className="h-full w-full object-cover"
        />
      ) : (
        <DefaultCover system={system} title={title} />
      )}
    </div>
  );
};
