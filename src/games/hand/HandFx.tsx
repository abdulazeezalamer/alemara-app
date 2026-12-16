import { useEffect, useRef } from 'react';
import { buzz, settings } from '../plot4/sfx';
import { AMKARI_BOOMS, THREE_BOOMS, TARDA_STRIKES, playFxSound, type FxKind } from './fxSound';
import type { Tone } from './engine';

/**
 * مؤثر نهاية الدور فوق الطاولة (canvas):
 * - خالصة: قصاصات من الزاويتين والكلمة.
 * - هند: مطر عملات ذهب ونجوم ولمعة تمشي على الكلمة.
 * - أجكري: النار تشب من كومة النار وتنتشر لأطراف الطاولة، والكلمة تنزل والهوا يتموّج حولها.
 * - أمكري: ٦ انفجارات وبعدها الكبير بالنص، والشاشة والبيرات تنهز، والكلمة تضرب.
 * أي ضغطة تسكّره. صور الكلمات من تصاميم عزيز (public/hand/fx).
 */

export type { FxKind };
export const FX_DUR: Record<FxKind, number> = { khalsa: 2.6, hand: 3.8, ajkari: 4.6, amkari: 5.6, three: 6.4, tarda: 5.6 };

const SRC: Record<FxKind | 'coin' | 'ajkari_red' | 'ajkari_black', string> = {
  three: '/hand/fx/three.webp',
  tarda: '/hand/fx/tarda.webp',
  ajkari_red: '/hand/fx/ajkari_red.webp',
  ajkari_black: '/hand/fx/ajkari_black.webp',
  khalsa: '/hand/fx/khalsa.webp',
  hand: '/hand/fx/hand.webp',
  ajkari: '/hand/fx/ajkari.webp',
  amkari: '/hand/fx/amkari.webp',
  coin: '/hand/fx/coin.webp',
};
const imgs: Partial<Record<keyof typeof SRC, HTMLImageElement>> = {};
/** نحمّل الصور من أول ما تنفتح الطاولة، عشان تكون جاهزة وقت المؤثر */
export function preloadFx() {
  (Object.keys(SRC) as (keyof typeof SRC)[]).forEach((k) => {
    if (imgs[k]) return;
    const i = new Image();
    i.decoding = 'async';
    i.src = SRC[k];
    imgs[k] = i;
  });
}
const ready = (k: keyof typeof SRC) => {
  const i = imgs[k];
  return i && i.complete && i.naturalWidth ? i : null;
};

/* رسومات صغيرة جاهزة (ضو دائري) نرسمها آلاف المرات بدل ما نحسب التدرج كل مرة */
type Spr = HTMLCanvasElement;
let SPR: Record<'hot' | 'red' | 'smoke' | 'spark' | 'flash' | 'gold' | 'green' | 'rhot' | 'rred' | 'vhot' | 'vred' | 'blue', Spr> | null = null;
function glow(stops: [number, string][], size = 64): Spr {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  stops.forEach(([o, col]) => gr.addColorStop(o, col));
  g.fillStyle = gr;
  g.fillRect(0, 0, size, size);
  return c;
}
function sprites() {
  if (!SPR)
    SPR = {
      hot: glow([[0, 'rgba(255,252,225,1)'], [0.22, 'rgba(255,214,96,.95)'], [0.55, 'rgba(255,110,18,.42)'], [1, 'rgba(255,50,0,0)']]),
      red: glow([[0, 'rgba(255,150,50,.85)'], [0.45, 'rgba(214,52,6,.42)'], [1, 'rgba(120,10,0,0)']]),
      smoke: glow([[0, 'rgba(42,38,36,.6)'], [0.55, 'rgba(32,30,28,.28)'], [1, 'rgba(20,20,20,0)']]),
      spark: glow([[0, 'rgba(255,255,235,1)'], [0.3, 'rgba(255,205,100,.85)'], [1, 'rgba(255,120,0,0)']], 32),
      flash: glow([[0, 'rgba(255,255,255,1)'], [0.3, 'rgba(255,244,210,.75)'], [1, 'rgba(255,200,120,0)']], 128),
      gold: glow([[0, 'rgba(255,240,190,.95)'], [0.45, 'rgba(255,200,80,.35)'], [1, 'rgba(255,180,40,0)']], 128),
      green: glow([[0, 'rgba(210,255,225,.8)'], [0.45, 'rgba(60,200,130,.28)'], [1, 'rgba(20,140,80,0)']], 128),
      // نار اللون: أحمر قاني، وبنفسجي للأسود
      rhot: glow([[0, 'rgba(255,235,225,1)'], [0.22, 'rgba(255,90,80,.95)'], [0.55, 'rgba(210,10,30,.45)'], [1, 'rgba(140,0,10,0)']]),
      rred: glow([[0, 'rgba(255,80,70,.85)'], [0.45, 'rgba(170,0,20,.42)'], [1, 'rgba(90,0,10,0)']]),
      vhot: glow([[0, 'rgba(250,235,255,1)'], [0.22, 'rgba(200,120,255,.95)'], [0.55, 'rgba(130,40,230,.45)'], [1, 'rgba(70,0,150,0)']]),
      vred: glow([[0, 'rgba(190,110,255,.85)'], [0.45, 'rgba(100,20,190,.42)'], [1, 'rgba(50,0,110,0)']]),
      blue: glow([[0, 'rgba(240,250,255,1)'], [0.3, 'rgba(150,210,255,.8)'], [1, 'rgba(60,130,255,0)']], 128),
    };
  return SPR;
}

/** أنواع القطع: لهب، دخان، شرارة، شظية، قصاصة، عملة، نجمة، موجة، وميض */
const K = { Flame: 0, Smoke: 1, Spark: 2, Shard: 3, Confetti: 4, Coin: 5, Star: 6, Ring: 7, Flash: 8, Bolt: 9 } as const;
type K = (typeof K)[keyof typeof K];
type P = {
  k: K;
  x: number;
  y: number;
  px: number;
  py: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  r: number;
  rot: number;
  vr: number;
  g: number;
  drag: number;
  col: string;
  ph: number;
  big?: number;
  /** نقاط الصاعقة */
  pts?: number[];
};

const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const outBack = (p: number) => {
  const c = 1.9;
  return 1 + (c + 1) * Math.pow(p - 1, 3) + c * Math.pow(p - 1, 2);
};
const outCubic = (p: number) => 1 - Math.pow(1 - p, 3);

const CONFETTI = ['#F3D98B', '#E9B949', '#2FBF71', '#1E8F55', '#FFFFFF', '#E0533D', '#F7EBD3'];
const SHARD = ['#E9C46A', '#C9A13B', '#F3D98B', '#8A6A1F'];

export function HandFx({
  kind,
  tone = null,
  name,
  root,
  onDone,
}: {
  kind: FxKind;
  /** لو خلّص باللون الواحد: النار والكلمة بلونه */
  tone?: Tone | null;
  /** اسم اللي خلّص («أنت» لو أنا) */
  name: string;
  /** الطاولة نفسها: تنهز بالأمكري، ونلقى فيها كومة النار */
  root: HTMLElement | null;
  onDone: () => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useEffect(() => {
    preloadFx();
    const cv = ref.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) {
      doneRef.current();
      return;
    }
    const S = sprites();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    let W = 0;
    let H = 0;
    const resize = () => {
      W = cv.clientWidth || window.innerWidth;
      H = cv.clientHeight || window.innerHeight;
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
    };
    resize();
    window.addEventListener('resize', resize);

    // كومة النار: من وين تشب نار الأجكري
    let ox = W / 2;
    let oy = H * 0.45;
    const pile = root?.querySelector('[aria-label="النار"]') as HTMLElement | null;
    const cr = cv.getBoundingClientRect();
    if (pile) {
      const r = pile.getBoundingClientRect();
      ox = r.left + r.width / 2 - cr.left;
      oy = r.top + r.height / 2 - cr.top;
    }

    const dur = FX_DUR[kind];
    const shakeOn = settings.shake;
    const stopSound = playFxSound(kind);
    const timers: number[] = [];
    const later = (ms: number, f: () => void) => timers.push(window.setTimeout(f, ms));
    // الاهتزاز (الأندرويد بس)
    if (kind === 'ajkari') {
      later(0, () => buzz([70, 40, 70]));
      later(480, () => buzz([160, 60, 260, 60, 120]));
    } else if (kind === 'amkari' || kind === 'three') {
      (kind === 'three' ? THREE_BOOMS : AMKARI_BOOMS).forEach(([t, s]) => later(t * 1000, () => buzz(s > 1 ? [260, 50, 420] : 90)));
    } else if (kind === 'tarda') {
      TARDA_STRIKES.forEach(([t, s]) => later(t * 1000, () => buzz(s > 1 ? [200, 40, 300] : [60, 30, 90])));
    } else if (kind === 'hand') {
      later(100, () => buzz([50, 40, 50, 40, 120]));
    } else {
      later(50, () => buzz(40));
    }

    const ps: P[] = [];
    const MAX = 900;
    // لون النار: أحمر قاني أو بنفسجي باللون، وبثلاث جواكر النص الأيمن أحمر والأيسر بنفسجي
    const palFor = (x: number) => (kind === 'three' ? (x > W / 2 ? 'r' : 'v') : tone === 'red' ? 'r' : tone === 'black' ? 'v' : 'o');
    const add = (p: Partial<P> & { k: K; x: number; y: number }) => {
      if (ps.length >= MAX) return;
      ps.push({ px: p.x, py: p.y, vx: 0, vy: 0, age: 0, life: 1, r: 10, rot: 0, vr: 0, g: 0, drag: 0, col: p.k === K.Flame ? palFor(p.x) : '#fff', ph: 0, ...p });
    };
    /** صاعقة من فوق لين (x,y): خط متعرّج ومتفرّع */
    const strike = (x: number, y: number, s: number) => {
      const pts: number[] = [];
      let px = x + rnd(-W * 0.25, W * 0.25);
      let py = -10;
      pts.push(px, py);
      const n = 12;
      for (let i = 1; i <= n; i += 1) {
        const f = i / n;
        px = px + (x - px) * (1 / (n - i + 1)) + rnd(-26, 26) * (1 - f * 0.6);
        py = -10 + (y + 10) * f;
        pts.push(px, py);
      }
      add({ k: K.Bolt, x, y, life: 0.45, r: 3 * s, pts });
      // فرع صغير
      const bi = 2 * (3 + Math.floor(Math.random() * 6));
      const bpts = [pts[bi], pts[bi + 1]];
      let bx = pts[bi];
      let by = pts[bi + 1];
      for (let i = 0; i < 5; i += 1) {
        bx += rnd(-30, 30) + (Math.random() < 0.5 ? -14 : 14);
        by += rnd(18, 34);
        bpts.push(bx, by);
      }
      add({ k: K.Bolt, x: bx, y: by, life: 0.35, r: 1.6 * s, pts: bpts });
      add({ k: K.Flash, x, y, life: 0.3, r: 170 * s });
      flashA = Math.min(0.85, flashA + 0.45 * s);
      shake += 9 * s;
      for (let i = 0; i < 26 * s; i += 1) {
        const a = Math.random() * Math.PI * 2;
        const v = rnd(150, 520);
        add({ k: K.Spark, x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 80, life: rnd(0.3, 0.7), r: rnd(1.2, 2.2), g: 400, drag: 1.6, col: 'b' });
      }
      scorch.push({ x, y, r: 46 * s });
    };

    let shake = 0;
    /** آثار الحرق على الطاولة */
    const scorch: { x: number; y: number; r: number }[] = [];
    let flashA = 0;
    let quakeT = 0;

    const explode = (x: number, y: number, s: number) => {
      add({ k: K.Flash, x, y, life: 0.28, r: 150 * s });
      add({ k: K.Ring, x, y, life: 0.45, r: 210 * s });
      flashA = Math.min(0.75, flashA + 0.22 * s);
      shake += 15 * s;
      for (let i = 0; i < 46 * s; i += 1) {
        const a = Math.random() * Math.PI * 2;
        const v = rnd(60, 460) * Math.min(1.5, s);
        add({ k: K.Flame, x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: rnd(0.6, 1.25), r: rnd(30, 66) * Math.min(1.6, s), drag: 3.4, g: -70 });
      }
      // عمود نار يطلع لفوق (فطر الانفجار)
      for (let i = 0; i < 14 * s; i += 1) add({ k: K.Flame, x: x + rnd(-20, 20), y, vx: rnd(-40, 40), vy: rnd(-420, -200) * Math.min(1.4, s), life: rnd(0.8, 1.4), r: rnd(28, 52) * Math.min(1.5, s), drag: 2.2, g: -40 });
      scorch.push({ x, y, r: 70 * Math.min(1.6, s) });
      for (let i = 0; i < 12 * s; i += 1) {
        const a = Math.random() * Math.PI * 2;
        const v = rnd(260, 640) * Math.min(1.4, s);
        add({ k: K.Shard, x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 120, life: rnd(1.1, 1.8), r: rnd(5, 13), rot: Math.random() * 6, vr: rnd(-14, 14), g: 950, drag: 0.6, col: SHARD[i % SHARD.length] });
      }
      for (let i = 0; i < 34 * s; i += 1) {
        const a = Math.random() * Math.PI * 2;
        const v = rnd(220, 760) * Math.min(1.4, s);
        add({ k: K.Spark, x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: rnd(0.35, 0.9), r: rnd(1.4, 2.6), g: 520, drag: 1.4 });
      }
      for (let i = 0; i < 14 * s; i += 1) {
        const a = Math.random() * Math.PI * 2;
        const v = rnd(20, 140);
        add({ k: K.Smoke, x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 20, life: rnd(1.6, 2.8), r: rnd(28, 60) * Math.min(1.6, s), drag: 1.2, g: -25 });
      }
      if (root) {
        root.classList.remove('hand-quake');
        void root.offsetWidth;
        root.classList.add('hand-quake');
        quakeT = 0.4;
      }
    };

    // أماكن الانفجارات (منتشرة على الطاولة)
    const spots = [
      [0.26, 0.28],
      [0.74, 0.22],
      [0.5, 0.64],
      [0.2, 0.7],
      [0.8, 0.66],
      [0.62, 0.36],
      [0.38, 0.5],
      [0.7, 0.5],
      [0.3, 0.42],
    ].map(([x, y]) => [x + rnd(-0.05, 0.05), y + rnd(-0.04, 0.04)]);
    let boomI = 0;
    const BOOMS = kind === 'three' ? THREE_BOOMS : AMKARI_BOOMS;
    const strikeSpots = [[0.3, 0.6], [0.72, 0.5], [0.5, 0.33], [0.2, 0.42], [0.82, 0.7]].map(([x, y]) => [x + rnd(-0.06, 0.06), y + rnd(-0.05, 0.05)]);
    let strikeI = 0;

    // قصاصات الخالصة
    if (kind === 'khalsa') {
      [0, 1].forEach((side) => {
        for (let i = 0; i < 70; i += 1) {
          const a = side ? rnd(-2.25, -1.75) : rnd(-1.4, -0.9);
          const v = rnd(900, 1500);
          add({ k: K.Confetti, x: side ? W + 10 : -10, y: H * 0.9, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: rnd(2, 2.5), r: rnd(5, 9), rot: Math.random() * 6, vr: rnd(-9, 9), g: 420, drag: 2.3, col: CONFETTI[i % CONFETTI.length], ph: Math.random() * 6 });
        }
      });
    }

    // لمعة تمشي على الكلمة (للهند والخالصة)
    const oc = document.createElement('canvas');
    const octx = oc.getContext('2d');

    const t0 = performance.now();
    let last = t0;
    let raf = 0;
    let ended = false;
    let fireFront = 0;

    const finish = () => {
      if (ended) return;
      ended = true;
      doneRef.current();
    };

    const drawWord = (t: number, fade: number) => {
      const img = ready(kind === 'ajkari' && tone ? (tone === 'red' ? 'ajkari_red' : 'ajkari_black') : kind);
      // متى تطلع الكلمة
      const at = { khalsa: 0.12, hand: 0.2, ajkari: 0.42, amkari: 2.3, three: 2.55, tarda: 1.2 }[kind];
      if (t < at) return;
      const p = t - at;
      let sc = 1;
      let rot = 0;
      let a = 1;
      if (kind === 'amkari' || kind === 'three' || kind === 'tarda') {
        const q = clamp01(p / 0.2);
        sc = 3 - 2 * q * q;
        a = clamp01(p / 0.08);
      } else if (kind === 'ajkari') {
        const q = clamp01(p / 0.42);
        sc = 2.3 - 1.3 * outBack(q);
        rot = (1 - outCubic(q)) * -0.08;
        a = clamp01(p / 0.15);
      } else {
        const q = clamp01(p / (kind === 'hand' ? 0.5 : 0.4));
        sc = 0.35 + 0.65 * outBack(q);
        a = clamp01(p / 0.12);
      }
      a *= fade;
      const maxW = kind === 'amkari' || kind === 'three' ? Math.min(W * 0.98, 620) : Math.min(W * 0.86, 520);
      const iw = img ? img.naturalWidth : 1000;
      const ih = img ? img.naturalHeight : 500;
      const ww = maxW;
      const wh = (ww * ih) / iw;
      const cx = W / 2;
      const bob = kind === 'hand' ? Math.sin(t * 2.2) * 4 : 0;
      const cy = H * 0.31 + bob;

      // ضو خلف الكلمة
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const halo = kind === 'khalsa' ? S.green : kind === 'hand' ? S.gold : kind === 'tarda' ? S.blue : tone === 'red' ? S.rhot : tone === 'black' ? S.vhot : S.hot;
      const hs = ww * (kind === 'hand' ? 1.25 : 1.05) * (0.92 + 0.08 * Math.sin(t * 5));
      ctx.globalAlpha = a * (kind === 'khalsa' ? 0.35 : kind === 'hand' ? 0.42 : 0.3);
      ctx.drawImage(halo, cx - hs / 2, cy - hs * 0.32, hs, hs * 0.64);
      ctx.restore();

      ctx.save();
      ctx.globalAlpha = a;
      ctx.translate(cx, cy);
      ctx.rotate(rot);
      ctx.scale(sc, sc);
      if (img) {
        if (kind === 'ajkari') {
          // الهوا يتموّج من الحرارة: نرسمها شرايح وكل شريحة تنزاح شوي
          const N = 40;
          const sh = ih / N;
          const dh = wh / N;
          for (let i = 0; i < N; i += 1) {
            const dx = Math.sin(t * 9 + i * 0.55) * 2.2 + Math.sin(t * 4.3 + i * 0.21) * 1.2;
            ctx.drawImage(img, 0, i * sh, iw, sh + 0.6, -ww / 2 + dx, -wh / 2 + i * dh, ww, dh + 0.6);
          }
        } else {
          ctx.drawImage(img, -ww / 2, -wh / 2, ww, wh);
        }
        // لمعان الحرارة أو نبض الشقوق
        if (kind !== 'hand' && kind !== 'khalsa') {
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha =
            a *
            (kind === 'amkari' || kind === 'three'
              ? 0.18 + 0.22 * (0.5 + 0.5 * Math.sin(t * 10))
              : kind === 'tarda'
                ? Math.random() < 0.15
                  ? 0.55
                  : 0.08
                : 0.1 + 0.18 * Math.random());
          ctx.drawImage(img, -ww / 2, -wh / 2, ww, wh);
        }
      } else {
        // لو الصورة ما وصلت: الكلمة مكتوبة
        ctx.fillStyle = '#F3D98B';
        ctx.font = `900 ${Math.round(wh * 0.55)}px system-ui, Tahoma, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.direction = 'rtl';
        ctx.fillText({ khalsa: 'خالصة', hand: 'هند', ajkari: 'أجكري', amkari: 'أمكري', three: 'ثلاث جواكر', tarda: 'طردة' }[kind], 0, 0);
      }
      ctx.restore();

      // لمعة تمشي
      if (img && octx && (kind === 'hand' || kind === 'khalsa')) {
        const sweeps = kind === 'hand' ? [0.55, 1.9] : [0.45];
        const sp = sweeps.map((s) => (p - s) / 0.7).find((v) => v > 0 && v < 1);
        if (sp !== undefined) {
          const ow = Math.round(ww * sc * dpr);
          const oh = Math.round(wh * sc * dpr);
          if (oc.width !== ow || oc.height !== oh) {
            oc.width = ow;
            oc.height = oh;
          }
          octx.globalCompositeOperation = 'source-over';
          octx.clearRect(0, 0, ow, oh);
          octx.drawImage(img, 0, 0, ow, oh);
          octx.globalCompositeOperation = 'source-in';
          const bx = -ow * 0.4 + sp * ow * 1.8;
          const gr = octx.createLinearGradient(bx - ow * 0.18, 0, bx + ow * 0.18, oh * 0.4);
          gr.addColorStop(0, 'rgba(255,255,255,0)');
          gr.addColorStop(0.5, 'rgba(255,255,255,0.95)');
          gr.addColorStop(1, 'rgba(255,255,255,0)');
          octx.fillStyle = gr;
          octx.fillRect(0, 0, ow, oh);
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = a * 0.75;
          ctx.drawImage(oc, cx - (ww * sc) / 2, cy - (wh * sc) / 2, ww * sc, wh * sc);
          ctx.restore();
        }
      }

      // اسم اللي سواها
      const na = clamp01((p - 0.15) / 0.3) * fade;
      if (na > 0 && name) {
        ctx.save();
        ctx.globalAlpha = na;
        ctx.direction = 'rtl';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        const fs = Math.round(Math.min(26, W * 0.065));
        ctx.font = `900 ${fs}px system-ui, Tahoma, sans-serif`;
        const ny = cy + wh * 0.5 + 6 + (1 - na) * 10;
        ctx.lineWidth = 5;
        ctx.strokeStyle = 'rgba(0,0,0,.75)';
        ctx.lineJoin = 'round';
        ctx.strokeText(name, cx, ny);
        ctx.fillStyle = kind === 'khalsa' ? '#E8F7EC' : kind === 'tarda' ? '#E6F4FF' : '#FFF1C9';
        ctx.fillText(name, cx, ny);
        // سطر ثاني: باللون، أو الطردة تنهي اللعبة
        const sub = kind === 'tarda' ? 'انتهت اللعبة!' : tone && kind !== 'hand' && kind !== 'khalsa' ? (tone === 'red' ? 'باللون الأحمر' : 'باللون الأسود') : '';
        if (sub) {
          const f2 = Math.round(fs * 0.72);
          ctx.font = `800 ${f2}px system-ui, Tahoma, sans-serif`;
          ctx.strokeText(sub, cx, ny + fs + 4);
          ctx.fillStyle = kind === 'tarda' ? '#9FD4FF' : tone === 'red' ? '#FF8A8A' : '#C9A6FF';
          ctx.fillText(sub, cx, ny + fs + 4);
        }
        ctx.restore();
      }
    };

    const frame = (now: number) => {
      const t = (now - t0) / 1000;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (t >= dur) {
        finish();
        return;
      }
      const fadeOut = clamp01((dur - t) / 0.55);
      const inEnv = clamp01(t / 0.3) * fadeOut;
      const spawning = t < dur - 0.95;

      /* ── يولد ── */
      // ثلاث جواكر: بعد الانفجارات تشب النار من تحت
      const ft = kind === 'three' ? t - 2.7 : t;
      if ((kind === 'ajkari' || (kind === 'three' && ft > 0)) && spawning) {
        const t = ft;
        fireFront = clamp01((t - 0.12) / 0.75);
        // الكومة تشب
        const pileRate = t < 0.4 ? 140 : 34;
        for (let i = 0; i < pileRate * dt; i += 1)
          add({ k: K.Flame, x: ox + rnd(-22, 22), y: oy + rnd(-10, 26), vx: rnd(-30, 30), vy: rnd(-260, -120), life: rnd(0.5, 1), r: rnd(16, 34), g: -90, drag: 0.4 });
        if (t < 0.06) for (let i = 0; i < 14; i += 1) add({ k: K.Spark, x: ox, y: oy, vx: rnd(-260, 260), vy: rnd(-520, -120), life: rnd(0.5, 1.1), r: rnd(1.4, 2.4), g: 300, drag: 1 });
        // تحت: النار تنتشر من الكومة للجنبين
        const reach = fireFront * W;
        for (let i = 0; i < 250 * fireFront * dt; i += 1) {
          const x = ox + rnd(-reach, reach);
          if (x < -20 || x > W + 20) continue;
          add({ k: K.Flame, x, y: H + rnd(0, 24), vx: rnd(-25, 25), vy: rnd(-380, -170), life: rnd(0.75, 1.4), r: rnd(28, 62), g: -120, drag: 0.35 });
        }
        // الجنبين يشبون بعد ما توصلهم
        const sideF = clamp01((t - 0.55) / 0.6);
        for (let i = 0; i < 170 * sideF * dt; i += 1) {
          const left = Math.random() < 0.5;
          add({ k: K.Flame, x: left ? rnd(-14, 6) : W + rnd(-6, 14), y: H - rnd(0, H * 0.78 * sideF), vx: left ? rnd(10, 70) : rnd(-70, -10), vy: rnd(-240, -110), life: rnd(0.5, 1), r: rnd(20, 44), g: -100, drag: 0.4 });
        }
        // جمر يطير
        for (let i = 0; i < 40 * fireFront * dt; i += 1)
          add({ k: K.Spark, x: rnd(0, W), y: H - rnd(0, 60), vx: rnd(-40, 40), vy: rnd(-260, -90), life: rnd(1, 2.2), r: rnd(1.2, 2.6), g: -20, drag: 0.2, ph: Math.random() * 6 });
        // دخان
        if (t > 0.6) for (let i = 0; i < 5 * dt; i += 1) add({ k: K.Smoke, x: rnd(0, W), y: H * rnd(0.62, 0.78), vx: rnd(-15, 15), vy: rnd(-70, -35), life: rnd(1.8, 3), r: rnd(40, 80), g: -10, big: 0.45 });
      }
      if (kind === 'tarda') {
        while (strikeI < TARDA_STRIKES.length && t >= TARDA_STRIKES[strikeI][0]) {
          const [, s] = TARDA_STRIKES[strikeI];
          const sp = strikeSpots[strikeI % strikeSpots.length];
          strike(sp[0] * W, sp[1] * H, s);
          strikeI += 1;
        }
        // شرار كهربا حول الكلمة
        if (t > 1.2 && spawning) for (let i = 0; i < 14 * dt; i += 1) add({ k: K.Spark, x: W / 2 + rnd(-W * 0.4, W * 0.4), y: H * 0.31 + rnd(-60, 60), vx: rnd(-120, 120), vy: rnd(-120, 60), life: rnd(0.2, 0.45), r: rnd(1, 1.8), g: 200, drag: 2, col: 'b' });
      } else if (kind === 'amkari' || kind === 'three') {
        while (boomI < BOOMS.length && t >= BOOMS[boomI][0]) {
          const [, s] = BOOMS[boomI];
          if (s > 1.5) explode(W / 2, H * 0.33, s);
          else explode(spots[boomI % spots.length][0] * W, spots[boomI % spots.length][1] * H, s);
          boomI += 1;
        }
        // جمر يطيح بعد الكبير
        if (t > 2.4 && spawning) for (let i = 0; i < 22 * dt; i += 1) add({ k: K.Spark, x: rnd(0, W), y: -10, vx: rnd(-30, 30), vy: rnd(40, 140), life: rnd(1.5, 2.5), r: rnd(1.2, 2.2), g: 60, drag: 0.3, ph: Math.random() * 6 });
      } else if (kind === 'hand' && spawning) {
        if (t > 0.12 && t < 2.8) for (let i = 0; i < 17 * dt; i += 1) {
          const r = rnd(13, 23);
          add({ k: K.Coin, x: rnd(r, W - r), y: -r * 2, vx: rnd(-25, 25), vy: rnd(90, 240), life: 4, r, rot: rnd(-0.4, 0.4), vr: rnd(-1.5, 1.5), g: 420, ph: Math.random() * 6, big: rnd(6, 12) });
        }
        for (let i = 0; i < 16 * dt; i += 1) add({ k: K.Star, x: W / 2 + rnd(-W * 0.48, W * 0.48), y: H * 0.31 + rnd(-H * 0.16, H * 0.16), life: rnd(0.5, 1), r: rnd(5, 13) });
      } else if (kind === 'khalsa' && spawning) {
        for (let i = 0; i < 8 * dt; i += 1) add({ k: K.Star, x: W / 2 + rnd(-W * 0.4, W * 0.4), y: H * 0.31 + rnd(-H * 0.1, H * 0.1), life: rnd(0.5, 0.9), r: rnd(4, 9), col: '#D9FFE8' });
      }

      /* ── يتحرك ── */
      for (let i = ps.length - 1; i >= 0; i -= 1) {
        const p = ps[i];
        p.age += dt / p.life;
        if (p.age >= 1 || p.y > H + 120) {
          ps[i] = ps[ps.length - 1];
          ps.pop();
          continue;
        }
        p.px = p.x;
        p.py = p.y;
        const dr = Math.exp(-p.drag * dt);
        p.vx *= dr;
        p.vy = p.vy * dr + p.g * dt;
        if (p.k === K.Spark && p.ph) p.vx += Math.sin(p.age * 12 + p.ph) * 40 * dt;
        if (p.k === K.Confetti) p.vx += Math.sin(p.ph * 0.5) * 120 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot += p.vr * dt;
        if (p.k === K.Coin || p.k === K.Confetti) p.ph += (p.big || 9) * dt;
      }

      /* ── يرسم ── */
      // الهزة: الطاولة كلها
      if (root) {
        if (shakeOn && shake > 0.4) {
          const sx = (Math.random() * 2 - 1) * shake;
          const sy = (Math.random() * 2 - 1) * shake;
          root.style.transform = `translate(${sx.toFixed(1)}px,${sy.toFixed(1)}px) rotate(${((Math.random() * 2 - 1) * shake * 0.04).toFixed(2)}deg)`;
        } else if (root.style.transform) root.style.transform = '';
      }
      shake *= Math.exp(-7 * dt);
      flashA *= Math.exp(-9 * dt);
      if (quakeT > 0) {
        quakeT -= dt;
        if (quakeT <= 0) root?.classList.remove('hand-quake');
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      // الجو
      if (kind === 'tarda') {
        // ليل وبرق: الطاولة تغمق وتزرق
        ctx.fillStyle = `rgba(4,10,28,${((t < 0.3 ? clamp01(t / 0.3) : 1) * 0.66 * fadeOut).toFixed(3)})`;
        ctx.fillRect(0, 0, W, H);
      } else if (kind === 'ajkari') {
        ctx.fillStyle = tone === 'black' ? `rgba(26,4,50,${(0.45 * inEnv).toFixed(3)})` : `rgba(60,6,0,${(0.42 * inEnv).toFixed(3)})`;
        ctx.fillRect(0, 0, W, H);
        const g = ctx.createRadialGradient(W / 2, H * 0.45, Math.min(W, H) * 0.2, W / 2, H * 0.6, Math.max(W, H) * 0.75);
        g.addColorStop(0, 'rgba(255,80,0,0)');
        g.addColorStop(1, `${tone === 'black' ? 'rgba(150,50,255,' : tone === 'red' ? 'rgba(230,20,40,' : 'rgba(255,70,0,'}${(0.42 * inEnv * (0.85 + 0.15 * Math.random())).toFixed(3)})`);
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
        ctx.globalCompositeOperation = 'source-over';
      } else if (kind === 'amkari' || kind === 'three') {
        const dark = t < 0.55 ? clamp01(t / 0.35) * 0.62 : 0.5;
        ctx.fillStyle = `rgba(8,4,2,${(dark * fadeOut).toFixed(3)})`;
        ctx.fillRect(0, 0, W, H);
      } else {
        ctx.fillStyle = `rgba(0,0,0,${((kind === 'hand' ? 0.42 : 0.3) * inEnv).toFixed(3)})`;
        ctx.fillRect(0, 0, W, H);
      }

      // آثار الحرق
      for (const sc of scorch) {
        ctx.globalAlpha = fadeOut * 0.75;
        ctx.drawImage(S.smoke, sc.x - sc.r, sc.y - sc.r * 0.7, sc.r * 2, sc.r * 1.4);
      }
      ctx.globalAlpha = fadeOut;
      // دخان
      for (const p of ps) {
        if (p.k !== K.Smoke) continue;
        const r = p.r * (1 + p.age * 1.2);
        ctx.globalAlpha = fadeOut * Math.sin(Math.PI * p.age) * 0.85 * (p.big || 1);
        ctx.drawImage(S.smoke, p.x - r, p.y - r, r * 2, r * 2);
      }
      // نار وشرار ووميض (تنجمع أضواها)
      ctx.globalCompositeOperation = 'lighter';
      for (const p of ps) {
        if (p.k === K.Flame) {
          const r = p.r * (1 - p.age * 0.6);
          ctx.globalAlpha = fadeOut * Math.pow(1 - p.age, 1.1) * 0.85;
          // اللهب مطوّل لفوق (مو دوائر)
          const st = p.vy < -60 ? 1.75 : 1.15;
          const hot = p.col === 'r' ? S.rhot : p.col === 'v' ? S.vhot : S.hot;
          const cool = p.col === 'r' ? S.rred : p.col === 'v' ? S.vred : S.red;
          ctx.drawImage(p.age < 0.38 ? hot : cool, p.x - r * 0.8, p.y - r * st * 1.15, r * 1.6, r * 2 * st);
        } else if (p.k === K.Spark) {
          ctx.globalAlpha = fadeOut * (1 - p.age) * (p.ph ? 0.6 + 0.4 * Math.sin(p.age * 30 + p.ph) : 1);
          const sp = Math.hypot(p.vx, p.vy);
          if (sp > 160) {
            ctx.strokeStyle = p.col === 'b' ? 'rgba(170,220,255,1)' : 'rgba(255,214,130,1)';
            ctx.lineWidth = p.r;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(p.px - p.vx * 0.02, p.py - p.vy * 0.02);
            ctx.lineTo(p.x, p.y);
            ctx.stroke();
          }
          const r = p.r * 3;
          ctx.drawImage(p.col === 'b' ? S.blue : S.spark, p.x - r, p.y - r, r * 2, r * 2);
        } else if (p.k === K.Bolt && p.pts) {
          // الصاعقة: وهج أزرق عريض وفوقه خط أبيض، وتومض
          const flick = p.age < 0.5 ? 1 : Math.random() < 0.5 ? 1 : 0.3;
          ctx.globalAlpha = fadeOut * (1 - p.age) * flick;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          for (const [lw, col] of [
            [p.r * 6, 'rgba(90,150,255,.35)'],
            [p.r * 2.5, 'rgba(170,215,255,.85)'],
            [p.r, 'rgba(255,255,255,1)'],
          ] as [number, string][]) {
            ctx.strokeStyle = col;
            ctx.lineWidth = lw;
            ctx.beginPath();
            ctx.moveTo(p.pts[0], p.pts[1]);
            for (let i = 2; i < p.pts.length; i += 2) ctx.lineTo(p.pts[i], p.pts[i + 1]);
            ctx.stroke();
          }
        } else if (p.k === K.Flash) {
          const r = p.r * (0.3 + 0.7 * outCubic(Math.min(1, p.age * 2.5)));
          ctx.globalAlpha = fadeOut * (1 - p.age);
          ctx.drawImage(S.flash, p.x - r, p.y - r, r * 2, r * 2);
        } else if (p.k === K.Ring) {
          const r = p.r * outCubic(p.age);
          ctx.globalAlpha = fadeOut * Math.pow(1 - p.age, 2) * 0.45;
          ctx.strokeStyle = 'rgba(255,170,90,1)';
          ctx.lineWidth = 10 * (1 - p.age) + 1;
          ctx.beginPath();
          ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
          ctx.stroke();
        } else if (p.k === K.Star) {
          const s = p.r * Math.sin(Math.PI * p.age);
          ctx.globalAlpha = fadeOut;
          ctx.fillStyle = p.col === '#fff' ? '#FFF3C4' : p.col;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y - s);
          ctx.quadraticCurveTo(p.x, p.y, p.x + s, p.y);
          ctx.quadraticCurveTo(p.x, p.y, p.x, p.y + s);
          ctx.quadraticCurveTo(p.x, p.y, p.x - s, p.y);
          ctx.quadraticCurveTo(p.x, p.y, p.x, p.y - s);
          ctx.fill();
          ctx.drawImage(S.spark, p.x - s, p.y - s, s * 2, s * 2);
        }
      }
      ctx.globalCompositeOperation = 'source-over';
      // شظايا وقصاصات وعملات
      const coin = ready('coin');
      for (const p of ps) {
        if (p.k === K.Shard) {
          ctx.globalAlpha = fadeOut * Math.min(1, (1 - p.age) * 3);
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.fillStyle = p.col;
          ctx.beginPath();
          ctx.moveTo(-p.r, -p.r * 0.4);
          ctx.lineTo(p.r * 0.2, -p.r * 0.7);
          ctx.lineTo(p.r, p.r * 0.3);
          ctx.lineTo(-p.r * 0.3, p.r * 0.6);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = 'rgba(255,240,190,.7)';
          ctx.fillRect(-p.r * 0.5, -p.r * 0.35, p.r * 0.8, p.r * 0.18);
          ctx.restore();
        } else if (p.k === K.Confetti) {
          ctx.globalAlpha = fadeOut * Math.min(1, (1 - p.age) * 4);
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.scale(1, Math.cos(p.ph));
          ctx.fillStyle = p.col;
          ctx.fillRect(-p.r * 0.6, -p.r, p.r * 1.2, p.r * 2);
          ctx.restore();
        } else if (p.k === K.Coin) {
          ctx.globalAlpha = fadeOut;
          const fx = Math.cos(p.ph);
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.scale(Math.max(0.1, Math.abs(fx)), 1);
          if (coin) ctx.drawImage(coin, -p.r, -p.r, p.r * 2, p.r * 2);
          else {
            ctx.fillStyle = '#E9B949';
            ctx.beginPath();
            ctx.arc(0, 0, p.r, 0, Math.PI * 2);
            ctx.fill();
          }
          // حافة العملة تغمق وهي تلف
          if (Math.abs(fx) < 0.5) {
            ctx.fillStyle = `rgba(90,60,10,${(0.5 - Math.abs(fx)).toFixed(2)})`;
            ctx.beginPath();
            ctx.arc(0, 0, p.r, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
          // لمعة على العملة
          if (Math.sin(p.ph * 2 + p.x) > 0.96) {
            ctx.globalCompositeOperation = 'lighter';
            ctx.drawImage(S.spark, p.x - p.r * 0.8, p.y - p.r * 0.8, p.r * 1.6, p.r * 1.6);
            ctx.globalCompositeOperation = 'source-over';
          }
        }
      }
      ctx.globalAlpha = 1;

      drawWord(t, fadeOut);

      // وميض الانفجار على الشاشة كلها
      if (flashA > 0.01) {
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = `rgba(255,236,200,${flashA.toFixed(3)})`;
        ctx.fillRect(0, 0, W, H);
        ctx.globalCompositeOperation = 'source-over';
      }

      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      timers.forEach((x) => window.clearTimeout(x));
      window.removeEventListener('resize', resize);
      stopSound();
      if (root) {
        root.style.transform = '';
        root.classList.remove('hand-quake');
      }
      try {
        navigator.vibrate?.(0);
      } catch {
        /* ignore */
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <canvas
      ref={ref}
      className="absolute inset-0 z-40 h-full w-full"
      style={{ touchAction: 'none' }}
      onPointerDown={(e) => {
        e.stopPropagation();
        onDone();
      }}
      aria-label="اضغط عشان تسكّر"
    />
  );
}
