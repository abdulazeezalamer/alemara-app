/**
 * Make the PWA behave like a native app rather than a web page:
 * no browser context menu, no pinch / double-tap zoom, no image or link dragging.
 * Editable fields (input, textarea, contenteditable) keep their normal behaviour.
 */
const isEditable = (target: EventTarget | null): boolean => {
  const el = target as HTMLElement | null;
  if (!el || typeof el.closest !== 'function') return false;
  return !!el.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])');
};

export function installNativeAppBehaviour(): void {
  if (typeof document === 'undefined') return;

  // Browser long-press / right-click menu (the app shows its own menus instead).
  document.addEventListener(
    'contextmenu',
    (e) => {
      if (!isEditable(e.target)) e.preventDefault();
    },
    { capture: true }
  );

  // Dragging images / links out of the page.
  document.addEventListener('dragstart', (e) => e.preventDefault(), { capture: true });

  // iOS Safari pinch-zoom gestures.
  const stopGesture = (e: Event) => e.preventDefault();
  document.addEventListener('gesturestart', stopGesture, { passive: false });
  document.addEventListener('gesturechange', stopGesture, { passive: false });
  document.addEventListener('gestureend', stopGesture, { passive: false });

  // Multi-finger pinch: `touch-action: pan-x pan-y` on body (index.css) stops it everywhere.
  // Only iPhones (which may ignore it for pinch) get a listener, and only while two fingers are
  // down: a {passive:false} touchmove on the whole page made Android Chrome wait for the page on
  // every finger move, so scrolling stopped half-way on heavy pages.
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (ios) {
    const stopPinch = (e: TouchEvent) => {
      if (e.touches.length > 1) e.preventDefault();
    };
    let on = false;
    document.addEventListener(
      'touchstart',
      (e) => {
        if (e.touches.length > 1 && !on) {
          on = true;
          document.addEventListener('touchmove', stopPinch, { passive: false });
        }
      },
      { passive: true }
    );
    document.addEventListener(
      'touchend',
      (e) => {
        if (e.touches.length < 2 && on) {
          on = false;
          document.removeEventListener('touchmove', stopPinch);
        }
      },
      { passive: true }
    );
  }

  // Double-tap zoom is off too with `touch-action: pan-x pan-y` on body (index.css), which keeps
  // fast repeated taps on buttons working.
  document.addEventListener('dblclick', (e) => {
    if (!isEditable(e.target)) e.preventDefault();
  });
}
