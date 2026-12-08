import React, { useEffect, useState } from 'react';
import { fetchMediaDataUrl } from '../utils/media';
import { IllustratedSvgCharacter, getCharacterImageSrc } from './CharacterAvatar';
import { useAvatarResolver } from '../utils/seating';
import { BOT_PROFILE_SRC } from '../bot/bot';

/** Round face crop of a member's picture (character art is cropped to the face). */
export const FaceCircle: React.FC<{
  avatarKey: string;
  /** Resolve the picture from the member's seat (see utils/seating). */
  uid?: string;
  name: string;
  size: number;
  offline?: boolean;
  className?: string;
  style?: React.CSSProperties;
  borderClass?: string;
}> = ({ avatarKey: avatarKeyProp, uid, name, size, offline = false, className = '', style, borderClass }) => {
  const resolveAvatar = useAvatarResolver();
  const avatarKey = uid ? resolveAvatar(uid, avatarKeyProp) : avatarKeyProp;
  const [customUrl, setCustomUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setFailed(false);
    if (avatarKey.startsWith('media:')) {
      fetchMediaDataUrl(avatarKey.slice('media:'.length))
        .then((url) => active && setCustomUrl(url))
        .catch(() => active && setCustomUrl(null));
    } else {
      setCustomUrl(null);
    }
    return () => {
      active = false;
    };
  }, [avatarKey]);

  const charSrc = getCharacterImageSrc(avatarKey);
  // «بوت عبدالعزيز»: his own round picture (not a seated cut-out).
  const src = avatarKey.startsWith('bot:') ? BOT_PROFILE_SRC : avatarKey.startsWith('media:') ? customUrl : charSrc;

  return (
    <div
      title={name}
      style={{
        width: size,
        height: size,
        filter: offline ? 'grayscale(1) brightness(0.7)' : undefined,
        ...style,
      }}
      className={`relative shrink-0 overflow-hidden rounded-full border-[1.5px] bg-[#25170F] transition-[filter] duration-500 ${
        borderClass ?? 'border-[#D4AF37]'
      } ${className}`}
    >
      {src && !failed ? (
        charSrc ? (
          <img
            draggable={false}
            src={src}
            alt={name}
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setFailed(true)}
            style={{
              position: 'absolute',
              insetInline: 0,
              top: 0,
              width: '100%',
              height: '170%',
              objectFit: 'cover',
              objectPosition: '50% 4%',
            }}
          />
        ) : (
          <img
            draggable={false}
            src={src}
            alt={name}
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setFailed(true)}
            className="h-full w-full object-cover"
          />
        )
      ) : (
        <IllustratedSvgCharacter
          styleKey={avatarKey.startsWith('svg:') ? avatarKey : 'svg:5'}
          label={name}
        />
      )}
    </div>
  );
};
