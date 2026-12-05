import React, { createContext, useContext, useEffect, useState } from 'react';

/**
 * The visible part of the screen (window.visualViewport) and whether the on-screen
 * keyboard is up. Shared through context so App can hide the bottom nav while the
 * chat screen sizes itself to exactly what is visible above the keyboard.
 */
export interface ViewportState {
  /** Visible height in px (shrinks when the keyboard opens). */
  height: number;
  /** How far iOS scrolled the layout viewport to keep the input visible. */
  offsetTop: number;
  keyboardOpen: boolean;
}

const KEYBOARD_THRESHOLD = 150;

const isEditable = (el: Element | null): boolean => {
  if (!el) return false;
  if (el instanceof HTMLTextAreaElement) return !el.readOnly;
  if (el instanceof HTMLInputElement) {
    return !el.readOnly && !['button', 'checkbox', 'radio', 'range', 'file', 'submit', 'color'].includes(el.type);
  }
  return (el as HTMLElement).isContentEditable === true;
};

const initial = (): ViewportState => ({
  height: typeof window === 'undefined' ? 0 : window.visualViewport?.height ?? window.innerHeight,
  offsetTop: 0,
  keyboardOpen: false,
});

/** Listens to visualViewport (resize + scroll). Call once, in App. */
export function useViewportState(): ViewportState {
  const [state, setState] = useState<ViewportState>(initial);

  useEffect(() => {
    // Tallest layout height seen at this width. With interactive-widget=resizes-content
    // (Android Chrome) innerHeight shrinks together with the keyboard, so comparing
    // with innerHeight alone would never see it open.
    let baseW = window.innerWidth;
    let baseH = window.innerHeight;
    let raf = 0;

    const read = () => {
      raf = 0;
      const vv = window.visualViewport;
      const h = vv ? vv.height : window.innerHeight;
      const top = vv ? Math.max(0, vv.offsetTop) : 0;
      if (window.innerWidth !== baseW) {
        // Rotation: start over.
        baseW = window.innerWidth;
        baseH = window.innerHeight;
      }
      const focused = isEditable(document.activeElement);
      if (!focused) baseH = Math.max(baseH, window.innerHeight);
      const keyboardOpen =
        window.innerHeight - h > KEYBOARD_THRESHOLD || (focused && baseH - h > KEYBOARD_THRESHOLD);
      const next = { height: Math.round(h), offsetTop: Math.round(top), keyboardOpen };
      setState((cur) =>
        cur.height === next.height && cur.offsetTop === next.offsetTop && cur.keyboardOpen === next.keyboardOpen
          ? cur
          : next
      );
    };
    const schedule = () => {
      if (!raf) raf = window.requestAnimationFrame(read);
    };
    // Blur can come before the viewport grows back; re-read a moment later too.
    const onFocusChange = () => {
      schedule();
      window.setTimeout(schedule, 250);
    };

    read();
    const vv = window.visualViewport;
    vv?.addEventListener('resize', schedule);
    vv?.addEventListener('scroll', schedule);
    window.addEventListener('resize', schedule);
    window.addEventListener('orientationchange', schedule);
    document.addEventListener('focusin', onFocusChange);
    document.addEventListener('focusout', onFocusChange);
    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      vv?.removeEventListener('resize', schedule);
      vv?.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('orientationchange', schedule);
      document.removeEventListener('focusin', onFocusChange);
      document.removeEventListener('focusout', onFocusChange);
    };
  }, []);

  return state;
}

const ViewportContext = createContext<ViewportState>(initial());

export const ViewportProvider: React.FC<{ value: ViewportState; children: React.ReactNode }> = ({
  value,
  children,
}) => <ViewportContext.Provider value={value}>{children}</ViewportContext.Provider>;

export const useViewport = () => useContext(ViewportContext);

/** While mounted: the page itself can't scroll (only inner scrollers do). */
export function useLockBodyScroll(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const html = document.documentElement;
    const body = document.body;
    const prev = {
      htmlOverflow: html.style.overflow,
      bodyOverflow: body.style.overflow,
      htmlOverscroll: html.style.overscrollBehavior,
      bodyOverscroll: body.style.overscrollBehavior,
    };
    html.style.overflow = 'hidden';
    body.style.overflow = 'hidden';
    html.style.overscrollBehavior = 'none';
    body.style.overscrollBehavior = 'none';
    window.scrollTo(0, 0);
    return () => {
      html.style.overflow = prev.htmlOverflow;
      body.style.overflow = prev.bodyOverflow;
      html.style.overscrollBehavior = prev.htmlOverscroll;
      body.style.overscrollBehavior = prev.bodyOverscroll;
    };
  }, [active]);
}
