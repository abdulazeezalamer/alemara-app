import React from 'react';
import {
  AirplaneTilt,
  Briefcase,
  Car,
  Coffee,
  Crown,
  Fire,
  HandsPraying,
  Heart,
  House,
  MoonStars,
  Mosque,
  Prohibit,
  SoccerBall,
} from '@phosphor-icons/react';
import { StatusIconKey, getStatusMeta } from '../types/diwaniya';

export const StatusPhosphorIcon: React.FC<{
  status?: string | null;
  iconKey?: StatusIconKey;
  className?: string;
  color?: string;
}> = ({ status, iconKey, className = 'h-4 w-4', color = '#D4AF37' }) => {
  const key = iconKey ?? getStatusMeta(status).iconKey;
  switch (key) {
    case 'house':
      return <House weight="duotone" color={color} className={className} />;
    case 'briefcase':
      return <Briefcase weight="duotone" color={color} className={className} />;
    case 'car':
      return <Car weight="duotone" color={color} className={className} />;
    case 'moon':
      return <MoonStars weight="duotone" color={color} className={className} />;
    case 'mosque':
      return <Mosque weight="duotone" color={color} className={className} />;
    case 'airplane':
      return <AirplaneTilt weight="duotone" color={color} className={className} />;
    case 'prohibit':
      return <Prohibit weight="duotone" color={color} className={className} />;
    case 'soccer':
      return <SoccerBall weight="duotone" color={color} className={className} />;
  }
};

export const StickerPhosphorIcon: React.FC<{
  value?: string | null;
  className?: string;
  color?: string;
}> = ({ value, className = 'h-7 w-7', color = '#D4AF37' }) => {
  switch (value) {
    case 'sticker:crown':
      return <Crown weight="duotone" color={color} className={className} />;
    case 'sticker:fire':
      return <Fire weight="duotone" color={color} className={className} />;
    case 'sticker:heart':
      return <Heart weight="duotone" color={color} className={className} />;
    case 'sticker:pray':
      return <HandsPraying weight="duotone" color={color} className={className} />;
    case 'sticker:moon':
      return <MoonStars weight="duotone" color={color} className={className} />;
    case 'sticker:coffee':
    default:
      return <Coffee weight="duotone" color={color} className={className} />;
  }
};
