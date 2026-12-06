import React, { useLayoutEffect } from 'react';
import { SpeakerSimpleSlash } from '@phosphor-icons/react';
import { SheetPortal } from '../components/SheetPortal';
import { useRadio } from './RadioProvider';
import { RadioMarquee } from './RadioMarquee';

/**
 * Outside the Diwaniya, while the member is listening: a small bar just above the tab
 * bar, "📻 [اسم المقطع]", with «سكّت». Tapping it goes back to the Diwaniya.
 */
export const RadioMiniBar: React.FC<{ onOpenRoom?: () => void }> = ({ onOpenRoom }) => {
  const radio = useRadio();
  // Room for the bar: the chat list, the buttons above the tab bar and page bottoms move up.
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--radio-bar-h', '52px');
    return () => root.style.setProperty('--radio-bar-h', '0px');
  }, []);
  if (!radio?.now) return null;
  const { now, player } = radio;
  const live = player.audible;
  return (
    <SheetPortal>
      <div
        dir="rtl"
        className="pointer-events-none fixed inset-x-0 z-[38] flex justify-center px-3"
        style={{
          bottom: 'calc(var(--bottom-nav-h) + max(0.5rem, env(safe-area-inset-bottom)) + 6px)',
          fontFamily: "'Tajawal', 'Cairo', sans-serif",
        }}
      >
        <div className="chat-pop-in pointer-events-auto flex h-11 w-full max-w-md items-center gap-2 rounded-full border border-[#D4AF37]/35 bg-[#2B1D13]/95 pe-1.5 ps-3 shadow-[0_8px_24px_rgba(0,0,0,0.5)] backdrop-blur-md">
          <button
            type="button"
            onClick={onOpenRoom}
            className="flex min-w-0 flex-1 items-center gap-2 text-start"
            aria-label={`الراديو شغال: ${now.title}`}
          >
            <span className={`shrink-0 text-[18px] leading-none ${live ? 'radio-mini-live' : 'opacity-70'}`}>📻</span>
            <RadioMarquee
              text={now.title}
              running={live}
              className="min-w-0 flex-1 text-[13.5px] font-bold text-[#F7EFE4]"
            />
            {player.held && <span className="shrink-0 text-[11px] text-[#B9A590]">ينتظر</span>}
          </button>
          <button
            type="button"
            onClick={() => radio.listen(false)}
            className="flex h-8 shrink-0 items-center gap-1 rounded-full bg-[#D4AF37]/15 px-3 text-[12.5px] font-extrabold text-[#F3D98B]"
          >
            <SpeakerSimpleSlash weight="fill" className="h-4 w-4" />
            سكّت
          </button>
        </div>
      </div>
    </SheetPortal>
  );
};
