import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Plus } from '@phosphor-icons/react';
import { SheetPortal } from './SheetPortal';

export const QUICK_REACTIONS = ['❤️', '😂', '👍', '😮', '😢', '🙏'] as const;

const MORE_REACTIONS = [
  '🔥', '👏', '🤝', '💯', '🌹', '☕', '🤲', '😍', '🥰', '😎', '🤣', '😅',
  '😁', '🙂', '😉', '🤔', '😴', '😡', '😭', '🥲', '😱', '🤯', '🎉', '✨',
  '💪', '👌', '✌️', '🙌', '💔', '🫡', '🤍', '💛', '⭐', '🇸🇦', '🌙', '🕌',
];

export interface MessageAction {
  key: string;
  label: string;
  icon: React.ReactNode;
  danger?: boolean;
  onSelect: () => void;
}

export interface ActionTarget {
  /** The bubble element that was long-pressed; cloned so it appears "lifted" above the dim. */
  el: HTMLElement;
  isOwn: boolean;
}

const ROW_H = 46;
const BAR_H = 54;
const GAP = 8;
const EDGE = 12;

/**
 * App-owned long-press menu: the message lifts above a dimmed chat, a reaction bar sits on
 * top and the actions list below. Rendered in <body> above the navigation, and laid out in
 * the visual viewport so the keyboard or the nav bar can never cover it.
 */
export const MessageActionsOverlay: React.FC<{
  target: ActionTarget;
  actions: MessageAction[];
  myReaction?: string;
  onReact: (emoji: string) => void;
  onClose: () => void;
}> = ({ target, actions, myReaction, onReact, onClose }) => {
  const cloneHostRef = useRef<HTMLDivElement | null>(null);
  const [showMore, setShowMore] = useState(false);
  const [rect] = useState(() => target.el.getBoundingClientRect());
  const [viewport, setViewport] = useState(() => ({
    h: window.visualViewport?.height ?? window.innerHeight,
    w: window.visualViewport?.width ?? window.innerWidth,
  }));

  useEffect(() => {
    // Close the keyboard so it can't cover the menu.
    (document.activeElement as HTMLElement | null)?.blur?.();
    const vv = window.visualViewport;
    const onResize = () =>
      setViewport({ h: vv?.height ?? window.innerHeight, w: vv?.width ?? window.innerWidth });
    vv?.addEventListener('resize', onResize);
    window.addEventListener('resize', onResize);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => {
      vv?.removeEventListener('resize', onResize);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  // Lifted copy of the bubble.
  useLayoutEffect(() => {
    const host = cloneHostRef.current;
    if (!host) return;
    const clone = target.el.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('audio, video').forEach((m) => (m as HTMLMediaElement).pause?.());
    clone.style.margin = '0';
    clone.style.maxWidth = 'none';
    clone.style.width = `${rect.width}px`;
    clone.style.pointerEvents = 'none';
    host.replaceChildren(clone);
  }, [target.el, rect.width]);

  // Layout: [reaction bar][message][menu], kept inside the visible viewport.
  const safeBottom = 16;
  const menuFull = actions.length * ROW_H + 12;
  const available = viewport.h - EDGE * 2 - safeBottom;
  const msgH = Math.min(rect.height, Math.max(56, available - BAR_H - menuFull - GAP * 2), viewport.h * 0.4);
  const menuH = Math.min(menuFull, available - BAR_H - msgH - GAP * 2);
  const total = BAR_H + GAP + msgH + GAP + menuH;
  const top = Math.min(
    Math.max(rect.top - BAR_H - GAP, EDGE),
    viewport.h - safeBottom - EDGE - total
  );

  const sideStyle: React.CSSProperties = target.isOwn
    ? { right: Math.max(EDGE, viewport.w - rect.right) }
    : { left: Math.max(EDGE, rect.left) };

  return (
    <SheetPortal>
      <div
        dir="rtl"
        className="fixed inset-0 z-[70]"
        style={{ fontFamily: "'Tajawal', 'Cairo', sans-serif" }}
        onClick={onClose}
        onContextMenu={(e) => e.preventDefault()}
      >
        <div className="chat-fade-in absolute inset-0 bg-black/55 backdrop-blur-[3px]" />

        <div
          className={`absolute flex flex-col ${target.isOwn ? 'items-start' : 'items-end'}`}
          style={{ top, ...sideStyle, gap: GAP, maxWidth: viewport.w - EDGE * 2 }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Reaction bar */}
          <div className="chat-pop-in flex h-[54px] items-center gap-0.5 rounded-full border border-[#D4AF37]/30 bg-[#2B1D13] px-1.5 shadow-[0_10px_30px_rgba(0,0,0,0.55)]">
            {QUICK_REACTIONS.map((em, i) => (
              <button
                key={em}
                type="button"
                aria-label={`تفاعل ${em}`}
                onClick={() => onReact(em)}
                style={{ animationDelay: `${i * 25}ms` }}
                className={`chat-pop-in flex h-10 w-10 items-center justify-center rounded-full text-[25px] transition-transform active:scale-90 ${
                  myReaction === em ? 'bg-[#D4AF37]/25 ring-1 ring-[#D4AF37]/60' : ''
                }`}
              >
                {em}
              </button>
            ))}
            <button
              type="button"
              aria-label="تفاعلات زيادة"
              onClick={() => setShowMore((s) => !s)}
              className={`flex h-10 w-10 items-center justify-center rounded-full bg-white/10 transition-transform active:scale-90 ${
                showMore ? 'ring-1 ring-[#D4AF37]/60' : ''
              }`}
            >
              <Plus weight="bold" color="#D4AF37" className="h-5 w-5" />
            </button>
          </div>

          {/* Lifted message */}
          <div
            className="chat-pop-in overflow-hidden rounded-[18px] shadow-[0_18px_40px_rgba(0,0,0,0.6)]"
            style={{ maxHeight: msgH, transform: 'scale(1.03)', transformOrigin: target.isOwn ? 'right' : 'left' }}
          >
            <div ref={cloneHostRef} />
          </div>

          {/* Menu or extra reactions */}
          {showMore ? (
            <div
              className="chat-pop-in grid w-[288px] max-w-full grid-cols-6 gap-1 overflow-y-auto overscroll-contain rounded-[20px] border border-[#D4AF37]/25 bg-[#2B1D13] p-2 shadow-[0_10px_30px_rgba(0,0,0,0.55)]"
              style={{ maxHeight: Math.max(menuH, 140) }}
            >
              {MORE_REACTIONS.map((em) => (
                <button
                  key={em}
                  type="button"
                  onClick={() => onReact(em)}
                  className={`flex h-11 items-center justify-center rounded-xl text-[24px] active:scale-90 ${
                    myReaction === em ? 'bg-[#D4AF37]/25' : ''
                  }`}
                >
                  {em}
                </button>
              ))}
            </div>
          ) : (
            <div
              className="chat-pop-in w-[236px] overflow-y-auto overscroll-contain rounded-[20px] border border-[#D4AF37]/25 bg-[#2B1D13]/[0.97] py-1.5 shadow-[0_10px_30px_rgba(0,0,0,0.55)] backdrop-blur-md"
              style={{ maxHeight: menuH }}
            >
              {actions.map((a, i) => (
                <button
                  key={a.key}
                  type="button"
                  onClick={a.onSelect}
                  className={`flex h-[46px] w-full items-center justify-between gap-3 px-4 text-[15px] font-bold active:bg-white/5 ${
                    a.danger ? 'text-[#FF8A80]' : 'text-[#F1E6D4]'
                  } ${i > 0 ? 'border-t border-white/[0.06]' : ''}`}
                >
                  <span>{a.label}</span>
                  <span className="shrink-0">{a.icon}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </SheetPortal>
  );
};
