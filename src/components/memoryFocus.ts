/**
 * جدار الذكريات: كيف تنقص الصورة داخل أي برواز (١٩ ديسمبر، عزيز).
 * البراويز مقاساتها مختلفة والصورة تتنقل بينها، فما نحفظ قصة ثابتة: نحفظ «نقطة الوجه» (`fx`، `fy` من ٠ لـ١)
 * وكل برواز يقص حولها، أو «كاملة» (`fit: 'contain'`) تطلع الصورة كلها على ورق البرواز.
 */
import type { CSSProperties } from 'react';

export type MemoryFit = 'cover' | 'contain';
export interface MemoryFocus {
  fx: number;
  fy: number;
  fit: MemoryFit;
}

export const DEFAULT_FOCUS: MemoryFocus = { fx: 0.5, fy: 0.5, fit: 'cover' };
/** ورق البرواز ورا الصورة الكاملة */
export const MAT_COLOR = '#EFE3C8';

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/**
 * موقع الصورة داخل برواز نسبته `frameAspect` (العرض÷الطول) عشان النقطة تصير بالنص قد ما نقدر.
 * بـ object-position النسبة p تعني: الإزاحة = p × (البرواز − الصورة). فنحسب p اللي تحط النقطة بالنص.
 */
function axisPos(focus: number, ratio: number): number {
  // ratio = طول الصورة المعروضة ÷ طول البرواز على هالمحور (١ = ما فيه قص)
  if (ratio <= 1.0001) return 0.5;
  return clamp01((focus * ratio - 0.5) / (ratio - 1));
}

export function photoStyle(imgAspect: number, frameAspect: number, f: Partial<MemoryFocus> | undefined): CSSProperties {
  const fit = f?.fit === 'contain' ? 'contain' : 'cover';
  if (fit === 'contain') return { objectFit: 'contain', objectPosition: '50% 50%', background: MAT_COLOR };
  const a = imgAspect > 0 ? imgAspect : 1;
  const rx = Math.max(1, a / frameAspect);
  const ry = Math.max(1, frameAspect / a);
  const px = axisPos(clamp01(f?.fx ?? 0.5), rx);
  const py = axisPos(clamp01(f?.fy ?? 0.5), ry);
  return { objectFit: 'cover', objectPosition: `${(px * 100).toFixed(1)}% ${(py * 100).toFixed(1)}%` };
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
