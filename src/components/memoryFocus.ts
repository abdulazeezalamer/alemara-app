/**
 * جدار الذكريات: كيف تنقص الصورة داخل أي برواز (١٩ ديسمبر، عزيز).
 * البراويز مقاساتها مختلفة والصورة تتنقل بينها، فما نحفظ قصة ثابتة: نحفظ «نقطة الوجه» (`fx`، `fy` من ٠ لـ١)
 * وكل برواز يقص حولها، أو «كاملة» (`fit: 'contain'`) تطلع الصورة كلها على ورق البرواز.
 */
import type { CSSProperties } from 'react';

export type MemoryFit = 'cover' | 'contain';
/**
 * القصة: `fx`/`fy` نص اللي يبين من الصورة (من ٠ لـ١)، و`z` التكبير فوق «مالية البرواز» (١ لين ٥).
 * `fit: 'contain'` = الصورة كاملة على ورق البرواز.
 */
export interface MemoryFocus {
  fx: number;
  fy: number;
  z: number;
  fit: MemoryFit;
}

export const DEFAULT_FOCUS: MemoryFocus = { fx: 0.5, fy: 0.5, z: 1, fit: 'cover' };
export const MAX_ZOOM = 5;
/** ورق البرواز ورا الصورة الكاملة */
export const MAT_COLOR = '#EFE3C8';

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** كم الصورة أكبر من البرواز (عرض وطول) لما تكون مالية البرواز بالتكبير z */
export function cropScale(imgAspect: number, frameAspect: number, z: number) {
  const a = imgAspect > 0 ? imgAspect : 1;
  const zz = Math.min(MAX_ZOOM, Math.max(1, z || 1));
  return { sx: zz * Math.max(1, a / frameAspect), sy: zz * Math.max(1, frameAspect / a), z: zz };
}

/** يرجّع النص لمكان ما يطلع فيه فراغ داخل البرواز */
export function clampFocus(imgAspect: number, frameAspect: number, f: MemoryFocus): MemoryFocus {
  const { sx, sy, z } = cropScale(imgAspect, frameAspect, f.z);
  const hx = 0.5 / sx;
  const hy = 0.5 / sy;
  return { ...f, z, fx: Math.min(1 - hx, Math.max(hx, clamp01(f.fx))), fy: Math.min(1 - hy, Math.max(hy, clamp01(f.fy))) };
}

/** ستايل الصورة داخل برواز (`position: relative; overflow: hidden`) */
export function photoStyle(imgAspect: number, frameAspect: number, f: Partial<MemoryFocus> | undefined): CSSProperties {
  if (f?.fit === 'contain') {
    return { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', background: MAT_COLOR, maxWidth: 'none' };
  }
  const full = clampFocus(imgAspect, frameAspect, { fx: f?.fx ?? 0.5, fy: f?.fy ?? 0.5, z: f?.z ?? 1, fit: 'cover' });
  const { sx, sy } = cropScale(imgAspect, frameAspect, full.z);
  return {
    position: 'absolute',
    width: `${sx * 100}%`,
    height: `${sy * 100}%`,
    left: `${(0.5 - full.fx * sx) * 100}%`,
    top: `${(0.5 - full.fy * sy) * 100}%`,
    maxWidth: 'none',
  };
}

/**
 * يدوّر الناس بالصورة (نفس مكتبة قص الملصقات `selfie_segmenter`، على الجوال ومجانية) ويرجّع نقطة
 * فوق أجسامهم (مكان الروس تقريباً). null لو ما لقى أحد أو ما اشتغلت المكتبة.
 */
export async function detectFocus(dataUrl: string, timeoutMs = 20000): Promise<{ fx: number; fy: number } | null> {
  try {
    const img = new Image();
    img.src = dataUrl;
    await img.decode();
    // نصغّرها (أسرع وتكفي)
    const scale = Math.min(1, 512 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * scale));
    c.height = Math.max(1, Math.round(img.naturalHeight * scale));
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);

    const { loadSegmenter } = await import('../stickers/maker/segment');
    const seg = await Promise.race([
      loadSegmenter('IMAGE'),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), timeoutMs)),
    ]);
    const r = seg.segment(c);
    const m = r.confidenceMasks?.[r.confidenceMasks.length - 1];
    if (!m) {
      r.close();
      return null;
    }
    const conf = m.getAsFloat32Array();
    const mw = m.width;
    const mh = m.height;
    r.close();

    // أعلى صف فيه ناس بكل عمود، ووزن كل عمود
    let total = 0;
    let sx = 0;
    let top = mh;
    let bottom = 0;
    for (let y = 0; y < mh; y += 1) {
      for (let x = 0; x < mw; x += 1) {
        const v = conf[y * mw + x];
        if (v < 0.5) continue;
        total += 1;
        sx += x;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
      }
    }
    if (total / (mw * mh) < 0.02) return null;
    // الروس: الربع الأعلى من الناس، والنقطة بنص عرضهم هناك
    const headEnd = top + Math.max(1, Math.round((bottom - top) * 0.3));
    let hx = 0;
    let hn = 0;
    for (let y = top; y <= headEnd; y += 1) {
      for (let x = 0; x < mw; x += 1) {
        if (conf[y * mw + x] >= 0.5) {
          hx += x;
          hn += 1;
        }
      }
    }
    const fx = hn ? hx / hn / mw : sx / total / mw;
    const fy = (top + (headEnd - top) * 0.6) / mh;
    return { fx: clamp01(fx), fy: clamp01(fy) };
  } catch {
    return null;
  }
}
