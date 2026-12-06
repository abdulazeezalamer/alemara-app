import React from 'react';
import { StickerView } from './StickerView';

/** A pack's tab icon: an emoji, one of its stickers, or its first letter. */
export const PackIcon: React.FC<{ iconRef: string; name: string; size?: number }> = ({ iconRef, name, size = 26 }) => {
  if (iconRef.startsWith('emoji:'))
    return (
      <span style={{ fontSize: size * 0.82, lineHeight: 1 }} className="block">
        {iconRef.slice(6)}
      </span>
    );
  if (iconRef) return <StickerView value={iconRef} size={size} />;
  return (
    <span
      style={{ width: size, height: size, fontSize: size * 0.5 }}
      className="flex items-center justify-center rounded-full bg-[#D4AF37]/20 font-extrabold text-[#F0CF7C]"
    >
      {name.trim().slice(0, 1) || '؟'}
    </span>
  );
};
