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

  // Multi-finger pinch on browsers that ignore user-scalable=no.
  document.addEventListener(
    'touchmove',
    (e) => {
      if (e.touches.length > 1) e.preventDefault();
    },
    { passive: false }
  );

  // Double-tap zoom is disabled by `touch-action: manipulation` on body (index.css),
  // which keeps fast repeated taps on buttons working.
  document.addEventListener('dblclick', (e) => {
    if (!isEditable(e.target)) e.preventDefault();
  });
}
