import React, { useEffect, useState } from 'react';
import { DIWANIYA_CHARACTERS } from '../types/diwaniya';
import { fetchMediaDataUrl } from '../utils/media';
import { useAvatarResolver } from '../utils/seating';

export const AVATAR_PRESET_OPTIONS = [
  ...DIWANIYA_CHARACTERS.map((c) => ({
    key: `char:${c.id}`,
    label: c.name,
  })),
  { key: 'svg:5', label: 'ضيف كريم' },
];

const CHAR_IMAGE_BY_KEY: Record<string, string> = Object.fromEntries(
  DIWANIYA_CHARACTERS.map((c) => [`char:${c.id}`, c.imageSrc])
);

// Legacy 'preset:*' keys intentionally map to nothing: they must never show a
// specific family member's face. They fall back to the generic illustrated avatar.

/** Image URL for a built-in character / legacy preset key, if any. */
export const getCharacterImageSrc = (avatarKey: string): string | undefined =>
  CHAR_IMAGE_BY_KEY[avatarKey];

interface SvgCharStyle {
  bg: string;
  shirt: string;
  skin: string;
  hair: string;
  keffiyeh?: 'red' | 'black' | 'none';
  glasses?: boolean;
  bisht?: boolean;
  cup?: boolean;
}

const SVG_STYLES: Record<string, SvgCharStyle> = {
  'svg:1': { bg: '#3B2314', shirt: '#F5EFE6', skin: '#DDA87E', hair: '#1F1610', keffiyeh: 'none', bisht: false },
  'svg:2': { bg: '#2C1912', shirt: '#E9DFD3', skin: '#D49B72', hair: '#1C1410', keffiyeh: 'black', bisht: true },
  'svg:3': { bg: '#1D2432', shirt: '#293B5F', skin: '#E3B289', hair: '#251B14', keffiyeh: 'none', glasses: false },
  'svg:4': { bg: '#341D14', shirt: '#5A1B1B', skin: '#D9A179', hair: '#1B1410', glasses: true, keffiyeh: 'none' },
  'svg:5': { bg: '#2B2118', shirt: '#D9C5A0', skin: '#DDA87E', hair: '#201812', keffiyeh: 'red' },
  'svg:6': { bg: '#2F1B12', shirt: '#2E231D', skin: '#CF946A', hair: '#18120E', cup: true, keffiyeh: 'none' },
  'svg:7': { bg: '#27201B', shirt: '#3E4C3A', skin: '#E1AF87', hair: '#241A13', keffiyeh: 'none' },
};

export const IllustratedSvgCharacter: React.FC<{ styleKey: string; label: string }> = ({
  styleKey,
  label,
}) => {
  const s = SVG_STYLES[styleKey] || SVG_STYLES['svg:1'];
  return (
    <svg
      viewBox="0 0 120 120"
      className="h-full w-full"
      role="img"
      aria-label={label}
    >
      <rect width="120" height="120" fill={s.bg} />
      <circle cx="60" cy="40" r="46" fill="#D4AF37" fillOpacity="0.08" />
      <path d="M18 120 C20 88, 36 80, 60 80 C84 80, 100 88, 102 120 Z" fill={s.shirt} />
      {s.bisht && (
        <>
          <path d="M18 120 C20 88, 36 80, 48 80 L45 120 Z" fill="#2A1810" />
          <path d="M102 120 C100 88, 84 80, 72 80 L75 120 Z" fill="#2A1810" />
          <path d="M47 82 L44 120 M73 82 L76 120" stroke="#D4AF37" strokeWidth="2.5" />
        </>
      )}
      <rect x="52" y="66" width="16" height="18" rx="6" fill={s.skin} />
      {s.keffiyeh && s.keffiyeh !== 'none' && (
        <path
          d="M32 48 C30 22, 90 22, 88 48 L94 96 L26 96 Z"
          fill={s.keffiyeh === 'red' ? '#F8F2EC' : '#F3EFEA'}
          stroke={s.keffiyeh === 'red' ? '#9B2226' : '#2F2F2F'}
          strokeWidth="2"
          strokeDasharray="4 3"
        />
      )}
      <ellipse cx="60" cy="50" rx="21" ry="24" fill={s.skin} />
      {s.keffiyeh && s.keffiyeh !== 'none' ? (
        <>
          <path d="M38 35 C42 20, 78 20, 82 35 Z" fill="#FFFFFF" />
          <ellipse cx="60" cy="28" rx="21" ry="5" fill="#181210" stroke="#D4AF37" strokeWidth="1" />
        </>
      ) : (
        <path
          d="M39 46 C38 25, 82 25, 81 46 C77 35, 68 33, 60 33 C52 33, 43 35, 39 46 Z"
          fill={s.hair}
        />
      )}
      <path
        d="M40 53 C41 69, 50 75, 60 75 C70 75, 79 69, 80 53 C77 61, 70 65, 60 65 C50 65, 43 61, 40 53 Z"
        fill={s.hair}
        fillOpacity="0.9"
      />
      <circle cx="51" cy="49" r="2.6" fill="#1A120E" />
      <circle cx="69" cy="49" r="2.6" fill="#1A120E" />
      <path d="M46 43 Q51 41 55 43" stroke={s.hair} strokeWidth="2.2" fill="none" strokeLinecap="round" />
      <path d="M65 43 Q69 41 74 43" stroke={s.hair} strokeWidth="2.2" fill="none" strokeLinecap="round" />
      <path d="M54 61 Q60 65 66 61" stroke="#FFFDF9" strokeWidth="2.2" fill="none" strokeLinecap="round" />
      {s.glasses && (
        <g stroke="#D4AF37" strokeWidth="1.8" fill="none">
          <rect x="44" y="44" width="13" height="9" rx="3" />
          <rect x="63" y="44" width="13" height="9" rx="3" />
          <line x1="57" y1="48" x2="63" y2="48" />
        </g>
      )}
      {s.cup && (
        <g transform="translate(76, 88)">
          <rect x="0" y="0" width="14" height="16" rx="3" fill="#B45309" stroke="#F3D98B" strokeWidth="1.4" />
          <path d="M4 -5 Q6 -9 4 -12" stroke="#F3D98B" strokeWidth="1.2" fill="none" opacity="0.7" />
        </g>
      )}
    </svg>
  );
};

interface CharacterAvatarProps {
  avatarKey: string;
  /** When given, the picture is resolved from the member's seat (see utils/seating). */
  uid?: string;
  name: string;
  offline?: boolean;
  idleAnimate?: boolean;
  delayed?: boolean;
  sizeClass?: string;
  ringClass?: string;
}

export const CharacterAvatar: React.FC<CharacterAvatarProps> = ({
  avatarKey: avatarKeyProp,
  uid,
  name,
  offline = false,
  idleAnimate = false,
  delayed = false,
  sizeClass = 'h-14 w-14',
  ringClass = 'border-[#D4AF37]/50',
}) => {
  const resolveAvatar = useAvatarResolver();
  const avatarKey = uid ? resolveAvatar(uid, avatarKeyProp) : avatarKeyProp;
  const [customUrl, setCustomUrl] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setImgFailed(false);
    if (avatarKey.startsWith('media:')) {
      const mediaId = avatarKey.slice('media:'.length);
      fetchMediaDataUrl(mediaId)
        .then((url) => {
          if (active) setCustomUrl(url);
        })
        .catch(() => {
          if (active) setCustomUrl(null);
        });
    } else {
      setCustomUrl(null);
    }
    return () => {
      active = false;
    };
  }, [avatarKey]);

  const charUrl = CHAR_IMAGE_BY_KEY[avatarKey];
  const resolvedSrc = avatarKey.startsWith('bot:') ? '/bot/profile.webp' : avatarKey.startsWith('media:') ? customUrl : charUrl;
  const isCharacterCutout = Boolean(charUrl);

  const animClass =
    idleAnimate && !offline
      ? delayed
        ? 'animate-character-idle-delayed'
        : 'animate-character-idle'
      : '';

  const filterStyle = offline
    ? { filter: 'grayscale(1) brightness(0.62) contrast(0.75)' }
    : undefined;

  return (
    <div
      style={filterStyle}
      className={`relative overflow-hidden rounded-2xl border-2 bg-[#25170F] shadow-md transition-all duration-500 ${sizeClass} ${ringClass} ${animClass}`}
    >
      {resolvedSrc && !imgFailed ? (
        <img
          draggable={false}
          src={resolvedSrc}
          alt={name}
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className={`h-full w-full object-cover ${
            isCharacterCutout ? 'object-top pt-0.5 bg-[#1D120B]' : ''
          }`}
        />
      ) : (
        <IllustratedSvgCharacter
          styleKey={avatarKey.startsWith('svg:') ? avatarKey : 'svg:5'}
          label={name}
        />
      )}
    </div>
  );
};
