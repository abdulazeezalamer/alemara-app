import React, { useLayoutEffect, useRef, useState } from 'react';

/**
 * A line of text that scrolls (like a radio's display) when it is longer than its box,
 * and sits still when it fits or when `running` is off.
 */
export const RadioMarquee: React.FC<{
  text: string;
  running?: boolean;
  className?: string;
  style?: React.CSSProperties;
  /** Seconds per pixel of text: the speed. */
  speed?: number;
}> = ({ text, running = true, className = '', style, speed = 0.045 }) => {
  const boxRef = useRef<HTMLSpanElement | null>(null);
  const textRef = useRef<HTMLSpanElement | null>(null);
  const [overflow, setOverflow] = useState(0);

  useLayoutEffect(() => {
    const measure = () => {
      const box = boxRef.current;
      const t = textRef.current;
      if (!box || !t) return;
      const over = t.scrollWidth - box.clientWidth;
      setOverflow(over > 2 ? t.scrollWidth : 0);
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' && boxRef.current ? new ResizeObserver(measure) : null;
    if (ro && boxRef.current) ro.observe(boxRef.current);
    return () => ro?.disconnect();
  }, [text]);

  const scroll = running && overflow > 0;
  return (
    <span ref={boxRef} dir="rtl" className={`radio-marquee block overflow-hidden whitespace-nowrap ${className}`} style={style}>
      <span
        className={scroll ? 'radio-marquee-track' : 'block truncate'}
        style={
          scroll
            ? ({
                '--marquee-dist': `${overflow}px`,
                animationDuration: `${Math.max(6, overflow * speed * 2)}s`,
              } as React.CSSProperties)
            : undefined
        }
      >
        <span ref={textRef} className="inline-block">
          {text}
        </span>
        {scroll && (
          <span aria-hidden className="inline-block ps-[2.2em]">
            {text}
          </span>
        )}
      </span>
    </span>
  );
};
