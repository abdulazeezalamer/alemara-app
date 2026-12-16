import React from 'react';
import { isJoker, isRed, rankOf, suitOf, JOKER_BW, SUIT_SYMBOLS, type Card } from './engine';

/** الورق: الأرقام مرسومة بالكود، والصور (J Q K) والجوكر والظهر من تصاميم عزيز. نسبة الورقة ٢:٣. */
export const RANK_LABEL = ['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const FACE_IMG: Record<number, string> = { 11: '/hand/jack.webp', 12: '/hand/queen.webp', 13: '/hand/king.webp' };

export const cardLabel = (c: Card) => (isJoker(c) ? 'جوكر' : `${RANK_LABEL[rankOf(c)]}${SUIT_SYMBOLS[suitOf(c)]}`);

/** أماكن الرموز على ورق الأرقام (٪ من العرض والطول)، مثل الورق الحقيقي. */
const PIPS: Record<number, Array<[number, number]>> = {
  1: [[50, 50]],
  2: [[50, 24], [50, 76]],
  3: [[50, 24], [50, 50], [50, 76]],
  4: [[33, 24], [67, 24], [33, 76], [67, 76]],
  5: [[33, 24], [67, 24], [50, 50], [33, 76], [67, 76]],
  6: [[33, 24], [67, 24], [33, 50], [67, 50], [33, 76], [67, 76]],
  7: [[33, 24], [67, 24], [50, 37], [33, 50], [67, 50], [33, 76], [67, 76]],
  8: [[33, 24], [67, 24], [50, 37], [33, 50], [67, 50], [50, 63], [33, 76], [67, 76]],
  9: [[33, 22], [67, 22], [33, 41], [67, 41], [50, 50], [33, 59], [67, 59], [33, 78], [67, 78]],
  10: [[33, 22], [67, 22], [50, 32], [33, 41], [67, 41], [33, 59], [67, 59], [50, 68], [33, 78], [67, 78]],
};

const RED = '#C0262D';
const BLACK = '#16120F';

/** شارة الزاوية (الرقم والشكل)، فوق يسار وتحت يمين مقلوبة. */
const Corner: React.FC<{ c: Card; w: number; flip?: boolean; boxed?: boolean }> = ({ c, w, flip, boxed }) => {
  const color = isRed(c) ? RED : BLACK;
  const label = RANK_LABEL[rankOf(c)];
  const fs = w * (label.length > 1 ? 0.25 : 0.29);
  return (
    <div
      className="absolute flex flex-col items-center leading-none"
      style={{
        top: flip ? undefined : w * 0.04,
        left: flip ? undefined : w * 0.04,
        bottom: flip ? w * 0.04 : undefined,
        right: flip ? w * 0.04 : undefined,
        transform: flip ? 'rotate(180deg)' : undefined,
        color,
        width: w * 0.27,
        padding: boxed ? `${w * 0.02}px 0 ${w * 0.03}px` : 0,
        background: boxed ? '#FBF6EA' : undefined,
        borderRadius: w * 0.05,
        boxShadow: boxed ? '0 0 0 1px rgba(0,0,0,.12)' : undefined,
        fontFamily: '"DejaVu Serif", Georgia, "Times New Roman", serif',
        fontWeight: 800,
      }}
    >
      <span style={{ fontSize: fs, letterSpacing: label.length > 1 ? -w * 0.02 : 0 }}>{label}</span>
      <span style={{ fontSize: w * 0.24, marginTop: w * 0.005 }}>{SUIT_SYMBOLS[suitOf(c)]}</span>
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
        className={`block select-none bg-[#FBF6EA] ${className}`}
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
      className={`${/\babsolute\b/.test(className) ? '' : 'relative '}select-none overflow-hidden bg-[#FBF6EA] ${className}`}
      style={{ ...base, border: `1px solid rgba(0,0,0,.18)` }}
      onClick={onClick}
    >
      {FACE_IMG[r] ? (
        <img src={FACE_IMG[r]} alt="" draggable={false} className="absolute inset-0 h-full w-full object-cover" />
      ) : (
        <div className="absolute" style={{ left: w * 0.18, right: w * 0.18, top: h * 0.1, bottom: h * 0.1, color }}>
          {(PIPS[r] || []).map(([x, y], i) => (
            <span
              key={i}
              className="absolute leading-none"
              style={{
                left: `${x}%`,
                top: `${y}%`,
                fontSize: r === 1 ? w * 0.62 : w * 0.2,
                transform: `translate(-50%,-50%) ${y > 55 && r !== 1 ? 'rotate(180deg)' : ''}`,
              }}
            >
              {sym}
            </span>
          ))}
        </div>
      )}
      <Corner c={card} w={w * cornerScale} boxed={!!FACE_IMG[r] || cornerScale > 1} />
      <Corner c={card} w={w} flip boxed={!!FACE_IMG[r]} />
    </div>
  );
};
