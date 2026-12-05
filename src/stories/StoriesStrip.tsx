import React from 'react';
import { Plus } from '@phosphor-icons/react';
import { FaceCircle } from '../components/FaceCircle';
import { useStories } from './StoriesProvider';

const FONT: React.CSSProperties = { fontFamily: "'Tajawal', 'Cairo', sans-serif" };

const Ring: React.FC<{ state: 'unseen' | 'seen' | 'none'; size: number; children: React.ReactNode }> = ({
  state,
  size,
  children,
}) => (
  <div className="relative flex items-center justify-center" style={{ width: size, height: size }}>
    {state !== 'none' && (
      <span
        aria-hidden
        className={`absolute inset-0 rounded-full ${state === 'unseen' ? 'story-ring-unseen' : 'story-ring-seen'}`}
        style={{
          WebkitMask: 'radial-gradient(farthest-side, transparent calc(100% - 2.5px), #000 calc(100% - 2px))',
          mask: 'radial-gradient(farthest-side, transparent calc(100% - 2.5px), #000 calc(100% - 2px))',
        }}
      />
    )}
    {children}
  </div>
);

/**
 * Horizontal row of story circles. First circle is always me (with a gold ＋).
 * `variant="room"`: transparent over the Diwaniya; `"list"`: inside the chat list.
 */
export const StoriesStrip: React.FC<{
  currentUid: string;
  myName: string;
  myAvatarKey: string;
  variant?: 'room' | 'list';
  className?: string;
  style?: React.CSSProperties;
}> = ({ currentUid, myName, myAvatarKey, variant = 'room', className = '', style }) => {
  const { enabled, groups, myGroup, openViewer, openComposer } = useStories();
  if (!enabled) return null;
  const size = variant === 'room' ? 56 : 58;
  const face = size - 8;
  const nameCls =
    variant === 'room'
      ? 'text-[10.5px] text-[#F7EFE4] drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]'
      : 'text-[11px] text-[#E8DAC6]';

  return (
    <div
      dir="rtl"
      style={{ ...FONT, ...style }}
      className={`no-scrollbar flex gap-2.5 overflow-x-auto overscroll-x-contain px-3 ${className}`}
    >
      {/* Me */}
      <div className="flex w-[62px] shrink-0 flex-col items-center gap-1">
        <div className="relative">
          <button
            type="button"
            onClick={() => (myGroup ? openViewer(currentUid) : openComposer())}
            aria-label={myGroup ? 'ستوريك' : 'نزّل ستوري'}
            className="block rounded-full active:scale-95"
          >
            <Ring state={myGroup ? 'seen' : 'none'} size={size}>
              <FaceCircle uid={currentUid} avatarKey={myAvatarKey} name={myName} size={myGroup ? face : size - 2} />
            </Ring>
          </button>
          <button
            type="button"
            onClick={openComposer}
            aria-label="نزّل ستوري جديد"
            className="absolute -bottom-0.5 -left-0.5 flex h-[22px] w-[22px] items-center justify-center rounded-full border-2 border-[#140C07] bg-[#D4AF37] shadow"
          >
            <Plus weight="bold" className="h-3 w-3 text-[#1A110B]" />
          </button>
        </div>
        <span className={`max-w-[62px] truncate font-bold leading-tight ${nameCls}`}>
          {myGroup ? 'ستوريك' : 'أضف ستوري'}
        </span>
      </div>

      {groups.map((g) => {
        const name = g.member?.displayName || '';
        return (
          <button
            key={g.uid}
            type="button"
            onClick={() => openViewer(g.uid)}
            className="flex w-[62px] shrink-0 flex-col items-center gap-1 active:scale-95"
          >
            <Ring state={g.allSeen ? 'seen' : 'unseen'} size={size}>
              <FaceCircle uid={g.uid} avatarKey={g.member?.avatarKey || 'svg:1'} name={name} size={face} />
            </Ring>
            <span className={`max-w-[62px] truncate font-bold leading-tight ${nameCls} ${g.allSeen ? 'opacity-70' : ''}`}>
              {name}
            </span>
          </button>
        );
      })}
    </div>
  );
};
