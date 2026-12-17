import React from 'react';
import { isJoker, isRed, rankOf, suitOf, JOKER_BW, SUIT_SYMBOLS, type Card } from './engine';

/** الورق: الأرقام مرسومة بالكود، والصور (J Q K) والجوكر والظهر من تصاميم عزيز. نسبة الورقة ٢:٣. */
export const RANK_LABEL = ['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const FACE_IMG: Record<number, string> = { 11: '/hand/jack.webp', 12: '/hand/queen.webp', 13: '/hand/king.webp' };

export const cardLabel = (c: Card) => (isJoker(c) ? 'جوكر' : `${RANK_LABEL[rankOf(c)]}${SUIT_SYMBOLS[suitOf(c)]}`);

const RED = '#C0262D';
const BLACK = '#16120F';

/** عرض الزاوية (الرقم والشكل) من عرض الورقة: كبيرة عشان تنقرا من بعيد (١٧ ديسمبر، طلب الشباب) */
export const CORNER_W = 0.42;
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';

/** شارة الزاوية: الرقم عريض وتحته الشكل، فوق يسار. */
const Corner: React.FC<{ c: Card; w: number; boxed?: boolean }> = ({ c, w, boxed }) => {
  const color = isRed(c) ? RED : BLACK;
  const label = RANK_LABEL[rankOf(c)];
  return (
    <div
      className="absolute flex flex-col items-center leading-none"
      style={{
        top: w * 0.04,
        left: w * 0.03,
        color,
        width: w * CORNER_W,
        padding: boxed ? `${w * 0.03}px 0 ${w * 0.04}px` : 0,
        background: boxed ? 'rgba(255,255,255,.94)' : undefined,
        borderRadius: w * 0.06,
        boxShadow: boxed ? '0 0 0 1px rgba(0,0,0,.12)' : undefined,
        fontFamily: FONT,
        fontWeight: 800,
      }}
    >
      <span style={{ fontSize: w * (label.length > 1 ? 0.36 : 0.42), letterSpacing: label.length > 1 ? -w * 0.035 : 0 }}>{label}</span>
      <span style={{ fontSize: w * 0.34, marginTop: -w * 0.01 }}>{SUIT_SYMBOLS[suitOf(c)]}</span>
    </div>
  );
};

export const HandCard: React.FC<{
  card?: Card | null;
  /** العرض بالبكسل (الطول ١٫٥ منه) */
  w: number;
  faceDown?: boolean;
  selected?: boolean;
  /** ورقة جديدة (سحبها توه) */
  fresh?: boolean;
  /** تكبير الزاوية (الرقم والشكل) للورق الصغير المتراكب */
  cornerScale?: number;
  dim?: boolean;
  className?: string;
  style?: React.CSSProperties;
  onClick?: () => void;
}> = ({ card, w, faceDown, selected, fresh, dim, className = '', style, onClick, cornerScale = 1 }) => {
  const h = w * 1.5;
  const radius = w * 0.08;
  const base: React.CSSProperties = {
    width: w,
    height: h,
    // صور الورق ما تنضغط على عرض أبوها (القاعدة العامة max-width: 100%)
    maxWidth: 'none',
    borderRadius: radius,
    boxShadow: selected
      ? `0 0 0 ${Math.max(2, w * 0.04)}px #F3D98B, 0 ${w * 0.08}px ${w * 0.2}px rgba(0,0,0,.55)`
      : fresh
        ? `0 0 0 ${Math.max(2, w * 0.035)}px #6FE0A0, 0 ${w * 0.04}px ${w * 0.1}px rgba(0,0,0,.45)`
        : `0 ${w * 0.03}px ${w * 0.08}px rgba(0,0,0,.45)`,
    filter: dim ? 'brightness(.55)' : undefined,
    ...style,
  };
  if (faceDown || card === null || card === undefined) {
    return <img src="/hand/back.webp" alt="" draggable={false} className={`block select-none ${className}`} style={{ ...base, objectFit: 'cover' }} onClick={onClick} />;
  }
  if (isJoker(card)) {
    return (
      <img
        src="/hand/joker.webp"
        alt={card === JOKER_BW ? 'جوكر أسود وأبيض' : 'جوكر ملوّن'}
        draggable={false}
        className={`block select-none bg-white ${className}`}
        style={{ ...base, objectFit: 'cover', filter: `${card === JOKER_BW ? 'grayscale(1) contrast(1.15)' : ''} ${dim ? 'brightness(.55)' : ''}`.trim() || undefined }}
        onClick={onClick}
      />
    );
  }
  const r = rankOf(card);
  const color = isRed(card) ? RED : BLACK;
  const sym = SUIT_SYMBOLS[suitOf(card)];
  return (
    <div
      role="img"
      aria-label={cardLabel(card)}
      className={`${/\babsolute\b/.test(className) ? '' : 'relative '}select-none overflow-hidden bg-white ${className}`}
      style={{ ...base, border: `1px solid rgba(0,0,0,.18)` }}
      onClick={onClick}
    >
      {FACE_IMG[r] ? (
        <img src={FACE_IMG[r]} alt="" draggable={false} className="absolute inset-0 h-full w-full object-cover" />
      ) : (
        // شكل واحد كبير تحت يمين (مقصوص شوي بحافة الورقة)، بدل الرموز الكثيرة
        <span
          className="pointer-events-none absolute leading-none"
          style={{ right: -w * 0.08, bottom: -w * 0.12, fontSize: w * 0.95, color, opacity: 0.95 }}
        >
          {sym}
        </span>
      )}
      <Corner c={card} w={w * cornerScale} boxed={!!FACE_IMG[r]} />
    </div>
  );
};
