import type { Offset, Orientation, PadGroup } from './padSettings';
import type { SystemDef } from './systems';

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface PadLayout {
  orientation: Orientation;
  screen: Box;
  /** Centre and size of each control group. */
  groups: Partial<Record<PadGroup, Box>>;
}

/** Base sizes (px) at scale 1. */
export const SIZES = {
  dpad: 148,
  face: 62,
  shoulderW: 76,
  shoulderH: 36,
  metaW: 70,
  metaH: 28,
};

/** Width/height of the face-button group for the console's button count. */
export function faceBox(count: number, scale: number): { w: number; h: number } {
  const b = SIZES.face * scale;
  if (count >= 4) return { w: b * 2.75, h: b * 2.75 };
  if (count === 3) return { w: b * 3.4, h: b * 1.6 };
  return { w: b * 2.4, h: b * 1.9 };
}

/**
 * Portrait: the screen on top, the pad underneath.
 * Landscape: the screen in the middle, the pad on both sides.
 */
export function computeLayout(
  W: number,
  H: number,
  ins: Insets,
  sys: SystemDef,
  scale: number,
  offsets: Partial<Record<PadGroup, Offset>>,
  showPad: boolean
): PadLayout {
  const orientation: Orientation = W > H ? 'landscape' : 'portrait';
  const d = SIZES.dpad * scale;
  const face = faceBox(sys.face.length, scale);
  const sw = SIZES.shoulderW * scale;
  const sh = SIZES.shoulderH * scale;
  const mw = SIZES.metaW * scale;
  const mh = SIZES.metaH * scale;
  const metaCount = (sys.start ? 1 : 0) + (sys.select ? 1 : 0);
  const metaW = metaCount * mw + (metaCount - 1) * 14 * scale;

  let screen: Box;
  const g: Partial<Record<PadGroup, Box>> = {};

  if (orientation === 'portrait') {
    const top = ins.top + 52;
    const maxH = showPad ? Math.max(140, (H - ins.top - ins.bottom) * 0.5) : H - top - ins.bottom - 12;
    let w = W;
    let h = w / sys.screenAspect;
    if (h > maxH) {
      h = maxH;
      w = h * sys.screenAspect;
    }
    screen = { x: (W - w) / 2, y: top, w, h };
    const areaTop = screen.y + screen.h;
    const areaH = H - areaTop - ins.bottom;
    const midY = areaTop + areaH * 0.5;
    g.dpad = { x: ins.left + 18 + d / 2, y: midY, w: d, h: d };
    g.face = { x: W - ins.right - 14 - face.w / 2, y: midY, w: face.w, h: face.h };
    if (sys.shoulders) {
      g.shoulderL = { x: ins.left + 14 + sw / 2, y: areaTop + 14 + sh / 2, w: sw, h: sh };
      g.shoulderR = { x: W - ins.right - 14 - sw / 2, y: areaTop + 14 + sh / 2, w: sw, h: sh };
    }
    if (metaCount) g.meta = { x: W / 2, y: H - ins.bottom - 18 - mh / 2, w: metaW, h: mh };
  } else {
    const avail = H - ins.top - ins.bottom;
    let h = avail;
    let w = h * sys.screenAspect;
    const maxW = W - ins.left - ins.right - (showPad ? 2 * Math.min(d + 24, W * 0.22) : 0);
    if (w > maxW && maxW > 160) {
      w = maxW;
      h = w / sys.screenAspect;
    }
    screen = { x: (W - w) / 2, y: ins.top + (avail - h) / 2, w, h };
    const midY = ins.top + avail * 0.6;
    g.dpad = { x: ins.left + 16 + d / 2, y: midY, w: d, h: d };
    g.face = { x: W - ins.right - 12 - face.w / 2, y: midY, w: face.w, h: face.h };
    if (sys.shoulders) {
      g.shoulderL = { x: ins.left + 14 + sw / 2, y: ins.top + 14 + sh / 2, w: sw, h: sh };
      g.shoulderR = { x: W - ins.right - 14 - sw / 2, y: ins.top + 14 + sh / 2, w: sw, h: sh };
    }
    if (metaCount) g.meta = { x: W / 2, y: H - ins.bottom - 10 - mh / 2, w: metaW, h: mh };
  }

  // The member's own placement, kept on the screen.
  (Object.keys(g) as PadGroup[]).forEach((k) => {
    const b = g[k]!;
    const o = offsets[k];
    if (!o) return;
    b.x = Math.max(b.w / 2, Math.min(W - b.w / 2, b.x + o.x));
    b.y = Math.max(b.h / 2, Math.min(H - b.h / 2, b.y + o.y));
  });

  return { orientation, screen, groups: g };
}
