import React from 'react';
import { createPortal } from 'react-dom';

/**
 * Renders bottom sheets / dialogs straight into <body> so they always sit above the
 * fixed bottom navigation (z-40), whatever stacking context their parent creates.
 * Use together with SHEET_OVERLAY_Z (z-[60]) and SHEET_PANEL classes.
 */
export const SheetPortal: React.FC<{ children: React.ReactNode }> = ({ children }) =>
  typeof document === 'undefined' ? <>{children}</> : createPortal(children, document.body);

/** Scrollable panel that never hides its last item behind the home indicator. */
export const SHEET_PANEL =
  'max-h-[85dvh] overflow-y-auto overscroll-contain pb-[calc(env(safe-area-inset-bottom)+24px)]';
