import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, ClipboardText, FilmStrip, ImageSquare, X } from '@phosphor-icons/react';
import { SheetPortal } from '../../components/SheetPortal';
import { fetchChunkedBlobUrl } from '../../utils/media';
import { STICKER_STATIC_MAX } from '../stickerKeys';
import { StickerView } from '../StickerView';
import type { Sticker, StickerPack } from '../stickerStore';
import { EditTools, type ToolTab } from './EditTools';
import { PackPicker } from './PackPicker';
import {
  OUT,
  defaultSettings,
  isMostlyTransparent,
  loadPicture,
  parseSettings,
  renderSticker,
  serializeSettings,
  type EditSettings,
  type Source,
} from './render';
import { saveEditedSticker, saveNewSticker, type PackChoice } from './saveSticker';
import { preloadSegmenter, segmentImage } from './segment';
import { encodeWebP, encodeWebPUnder } from './webp';

const FONT = { fontFamily: "'Tajawal', 'Cairo', sans-serif" };
const CHECKER: React.CSSProperties = {
  backgroundColor: '#2a2118',
  backgroundImage:
    'linear-gradient(45deg,#3a2e22 25%,transparent 25%),linear-gradient(-45deg,#3a2e22 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#3a2e22 75%),linear-gradient(-45deg,transparent 75%,#3a2e22 75%)',
  backgroundSize: '24px 24px',
  backgroundPosition: '0 0,0 12px,12px -12px,-12px 0',
};

type Step = 'source' | 'edit' | 'pack' | 'saving' | 'done';

export interface StickerMakerProps {
  uid: string;
  isAdmin?: boolean;
  packs: StickerPack[];
  /** Opened with a picture already (shared from another app, or a chat photo). */
  initialFile?: Blob | null;
  /** Edit one of his stickers again. */
  edit?: Sticker | null;
  onClose: () => void;
  onSaved?: (s: { key: string }, send: boolean) => void;
  /** Part 5: an animated sticker from a clip. */
  VideoMaker?: React.ComponentType<VideoMakerProps>;
}

export interface VideoMakerProps {
  uid: string;
  file: Blob;
  edit?: Sticker | null;
  initialSettings?: EditSettings | null;
  onCancel: () => void;
  /** The finished animated sticker. */
  onDone: (r: { file: Blob; thumb: Blob; durationMs: number; settings: EditSettings; source: Blob | null }) => void;
}

/** «سوّ ملصق»: a picture → cut, background off, text, outline → a 512×512 WebP under 100 KB. */
export const StickerMaker: React.FC<StickerMakerProps> = ({ uid, isAdmin, packs, initialFile, edit, onClose, onSaved, VideoMaker }) => {
  const [step, setStep] = useState<Step>(initialFile || edit ? 'edit' : 'source');
  const [error, setError] = useState('');
  const [src, setSrc] = useState<(Source & { canvas: HTMLCanvasElement }) | null>(null);
  const [mask, setMask] = useState<HTMLCanvasElement | null>(null);
  const [bgState, setBgState] = useState<'loading' | 'ready' | 'failed' | 'transparent'>('loading');
  const [s, setS] = useState<EditSettings>(defaultSettings);
  const [tab, setTab] = useState<ToolTab>('crop');
  const [textMove, setTextMove] = useState(false);
  const [video, setVideo] = useState<Blob | null>(null);
  const [result, setResult] = useState<{ file: Blob; thumb: Blob | null; animated: boolean; durationMs: number; source: Blob | null; settings: EditSettings } | null>(null);
  const [progress, setProgress] = useState(0);
  const [savedKey, setSavedKey] = useState('');
  const set = useCallback((patch: Partial<EditSettings>) => setS((cur) => ({ ...cur, ...patch })), []);

  const imageInput = useRef<HTMLInputElement | null>(null);
  const cameraInput = useRef<HTMLInputElement | null>(null);
  const videoInput = useRef<HTMLInputElement | null>(null);

  useEffect(() => preloadSegmenter('IMAGE'), []);

  /* ---- A picture in ---- */
  const takePicture = useCallback(async (blob: Blob, keep?: EditSettings | null) => {
    setError('');
    if (blob.type.startsWith('video/')) {
      setVideo(blob);
      setStep('edit');
      return;
    }
    try {
      const pic = await loadPicture(blob, 1024);
      setSrc(pic);
      setMask(null);
      setS(keep || defaultSettings());
      setStep('edit');
      if (isMostlyTransparent(pic.el, pic.w, pic.h)) {
        // Already cut out (a pasted sticker): nothing to remove.
        setBgState('transparent');
        if (!keep) set({ removeBg: false, crop: 'square' });
        return;
      }
      setBgState('loading');
      const m = await segmentImage(pic.canvas).catch(() => null);
      if (m) {
        setMask(m);
        setBgState('ready');
      } else {
        setBgState('failed');
        if (!keep) set({ removeBg: false });
      }
    } catch {
      setError('ما قدرنا نفتح هالصورة، جرّب صورة ثانية');
      setStep('source');
    }
  }, [set]);

  useEffect(() => {
    if (initialFile) void takePicture(initialFile);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Editing one of his stickers: its original picture and its settings.
  useEffect(() => {
    if (!edit) return;
    (async () => {
      const url = edit.editSourceRef ? await fetchChunkedBlobUrl(edit.editSourceRef).catch(() => null) : null;
      const blob = url ? await fetch(url).then((r) => r.blob()).catch(() => null) : null;
      if (!blob) {
        setError('هالملصق ما له صورة أصلية نعدّل عليها');
        setStep('source');
        return;
      }
      const settings = parseSettings(edit.editSettings);
      if (edit.animated || blob.type.startsWith('video/')) {
        setS(settings || defaultSettings());
        setVideo(blob);
      } else await takePicture(blob, settings);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edit?.id]);

  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) void takePicture(f);
  };

  const paste = async () => {
    // Must run inside the tap (iOS asks then).
    try {
      const items = await navigator.clipboard.read();
      for (const it of items) {
        const type = it.types.find((t) => t.startsWith('image/'));
        if (type) return void takePicture(await it.getType(type));
      }
      setError('ما فيه صورة منسوخة، انسخ صورة أو ملصق وارجع');
    } catch {
      setError('جوالك ما سمح نقرا المنسوخ، اختر الصورة من الصور');
    }
  };

  /* ---- Preview ---- */
  const preview = useRef<HTMLCanvasElement | null>(null);
  const lassoLive = useRef<number[] | null>(null);
  const raf = useRef(0);
  const draw = useCallback(() => {
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(() => {
      const c = preview.current;
      if (!c || !src) return;
      const live = lassoLive.current;
      renderSticker(src, mask, live ? { ...s, crop: 'square', outline: false } : s, c);
      if (live && live.length >= 4) {
        const ctx = c.getContext('2d')!;
        ctx.save();
        ctx.strokeStyle = '#F0CF7C';
        ctx.lineWidth = 5;
        ctx.setLineDash([12, 8]);
        ctx.beginPath();
        ctx.moveTo(live[0], live[1]);
        for (let i = 2; i < live.length; i += 2) ctx.lineTo(live[i], live[i + 1]);
        ctx.stroke();
        ctx.restore();
      }
    });
  }, [src, mask, s]);
  useEffect(draw, [draw]);

  /* ---- Fingers on the preview: move, pinch (zoom + turn), draw the cut, move the text ---- */
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ zoom: number; rot: number; panX: number; panY: number; dist: number; ang: number; cx: number; cy: number } | null>(null);
  const toOut = (e: React.PointerEvent) => {
    const r = preview.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) * OUT) / r.width, y: ((e.clientY - r.top) * OUT) / r.height };
  };
  const startGesture = () => {
    const pts = [...pointers.current.values()];
    const [a, b] = pts;
    gesture.current = {
      zoom: s.zoom,
      rot: s.rot,
      panX: s.panX,
      panY: s.panY,
      dist: b ? Math.hypot(b.x - a.x, b.y - a.y) : 0,
      ang: b ? Math.atan2(b.y - a.y, b.x - a.x) : 0,
      cx: b ? (a.x + b.x) / 2 : a.x,
      cy: b ? (a.y + b.y) / 2 : a.y,
    };
  };
  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = toOut(e);
    pointers.current.set(e.pointerId, p);
    if (s.crop === 'free' && tab === 'crop' && pointers.current.size === 1) {
      lassoLive.current = [p.x, p.y];
      draw();
      return;
    }
    lassoLive.current = null;
    startGesture();
  };
  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    const p = toOut(e);
    pointers.current.set(e.pointerId, p);
    if (lassoLive.current) {
      const l = lassoLive.current;
      if (Math.hypot(p.x - l[l.length - 2], p.y - l[l.length - 1]) > 6) {
        l.push(Math.round(p.x), Math.round(p.y));
        draw();
      }
      return;
    }
    if (textMove && pointers.current.size === 1) {
      set({ textY: Math.min(0.95, Math.max(0.05, p.y / OUT)) });
      return;
    }
    const g = gesture.current;
    if (!g) return;
    const pts = [...pointers.current.values()];
    if (pts.length >= 2) {
      const [a, b] = pts;
      const dist = Math.hypot(b.x - a.x, b.y - a.y);
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      const cx = (a.x + b.x) / 2;
      const cy = (a.y + b.y) / 2;
      set({
        zoom: Math.min(6, Math.max(0.3, g.zoom * (dist / Math.max(1, g.dist)))),
        rot: g.rot + ((ang - g.ang) * 180) / Math.PI,
        panX: g.panX + (cx - g.cx),
        panY: g.panY + (cy - g.cy),
      });
    } else {
      set({ panX: g.panX + (p.x - g.cx), panY: g.panY + (p.y - g.cy) });
    }
  };
  const onUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    pointers.current.delete(e.pointerId);
    if (lassoLive.current) {
      const l = lassoLive.current;
      lassoLive.current = null;
      if (l.length >= 12) set({ lasso: l, crop: 'free' });
      else draw();
      return;
    }
    if (pointers.current.size > 0) startGesture();
    else gesture.current = null;
  };

  /* ---- Done editing ---- */
  const finishStatic = async () => {
    if (!src) return;
    setError('');
    setStep('saving');
    setProgress(0.05);
    try {
      const out = renderSticker(src, mask, s);
      const file = await encodeWebPUnder(out, STICKER_STATIC_MAX);
      const source = edit ? null : await encodeWebP(src.canvas, 85).catch(() => null);
      const r = { file, thumb: null, animated: false, durationMs: 0, source, settings: s };
      setResult(r);
      if (edit) await saveEdited(r);
      else setStep('pack');
    } catch (e) {
      console.warn('sticker render failed', e);
      setError('ما قدرنا نجهّز الملصق، جرّب مرة ثانية');
      setStep('edit');
    }
  };
  const saveEdited = async (r: NonNullable<typeof result>) => {
    if (!edit) return;
    setStep('saving');
    try {
      await saveEditedSticker({
        uid,
        sticker: edit,
        file: r.file,
        thumb: r.thumb,
        animated: r.animated,
        durationMs: r.durationMs,
        settings: serializeSettings(r.settings),
        onProgress: setProgress,
      });
      onSaved?.({ key: edit.key }, false);
      onClose();
    } catch (e) {
      console.warn('sticker edit save failed', e);
      setError('ما انحفظ التعديل، تأكد من النت وجرّب');
      setStep('edit');
    }
  };
  const savePack = async (choice: PackChoice) => {
    if (!result) return;
    setStep('saving');
    setProgress(0);
    try {
      const st = await saveNewSticker({
        uid,
        choice,
        file: result.file,
        thumb: result.thumb,
        animated: result.animated,
        durationMs: result.durationMs,
        source: result.source,
        settings: serializeSettings(result.settings),
        onProgress: setProgress,
      });
      setSavedKey(st.key);
      onSaved?.({ key: st.key }, false);
      setStep('done');
    } catch (e) {
      console.warn('sticker save failed', e);
      setError('ما انحفظ الملصق، تأكد من النت وجرّب');
      setStep('pack');
    }
  };

  const busyText = `نجهّز الملصق… ${Math.round(progress * 100).toLocaleString('ar-EG')}٪`;

  return (
    <SheetPortal>
      <div dir="rtl" style={FONT} className="chat-fade-in fixed inset-0 z-[80] flex flex-col bg-[#120A05]" data-sticker-maker>
        <header className="flex shrink-0 items-center justify-between gap-2 border-b border-[#D4AF37]/15 px-2 pt-[env(safe-area-inset-top)]">
          <button type="button" onClick={onClose} aria-label="سكّر" className="flex h-12 w-11 items-center justify-center text-[#D4AF37]">
            <X weight="bold" className="h-5 w-5" />
          </button>
          <h2 className="text-[16px] font-extrabold text-[#F0CF7C]">{edit ? 'عدّل الملصق' : 'سوّ ملصق'}</h2>
          <span className="w-11" />
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[calc(env(safe-area-inset-bottom)+16px)] pt-3">
          {error && <p className="mb-2 rounded-xl bg-red-500/15 px-3 py-2 text-center text-[13px] font-bold text-red-200">{error}</p>}

          {step === 'source' && (
            <div className="mx-auto max-w-sm space-y-2.5 pt-6">
              <p className="mb-3 text-center text-[14px] text-[#B9A68A]">من وين الصورة؟</p>
              {[
                { label: 'من الصور', Icon: ImageSquare, on: () => imageInput.current?.click() },
                { label: 'الكاميرا', Icon: Camera, on: () => cameraInput.current?.click() },
                { label: 'الصق', Icon: ClipboardText, on: paste },
                ...(VideoMaker ? [{ label: 'من مقطع (متحرك)', Icon: FilmStrip, on: () => videoInput.current?.click() }] : []),
              ].map(({ label, Icon, on }) => (
                <button
                  key={label}
                  type="button"
                  onClick={on}
                  className="flex h-14 w-full items-center gap-3 rounded-2xl border border-[#D4AF37]/20 bg-[#2B1D13] px-4 text-[15.5px] font-extrabold text-[#F1E6D4] active:bg-[#352418]"
                >
                  <Icon weight="duotone" className="h-6 w-6 text-[#D4AF37]" />
                  {label}
                </button>
              ))}
              <input ref={imageInput} type="file" accept="image/*" className="hidden" onChange={pick} />
              <input ref={cameraInput} type="file" accept="image/*" capture="user" className="hidden" onChange={pick} />
              <input ref={videoInput} type="file" accept="video/*" className="hidden" onChange={pick} />
            </div>
          )}

          {step === 'edit' && video && VideoMaker && (
            <VideoMaker
              uid={uid}
              file={video}
              edit={edit}
              initialSettings={edit ? s : null}
              onCancel={() => {
                setVideo(null);
                setStep(edit ? 'edit' : 'source');
                if (edit) onClose();
              }}
              onDone={(r) => {
                const res = { file: r.file, thumb: r.thumb, animated: true, durationMs: r.durationMs, source: r.source, settings: r.settings };
                setResult(res);
                if (edit) void saveEdited(res);
                else setStep('pack');
              }}
            />
          )}

          {step === 'edit' && !video && (
            <div className="mx-auto max-w-sm space-y-3">
              <div className="mx-auto aspect-square w-full max-w-[320px] overflow-hidden rounded-3xl" style={CHECKER}>
                {src ? (
                  <canvas
                    ref={preview}
                    width={OUT}
                    height={OUT}
                    onPointerDown={onDown}
                    onPointerMove={onMove}
                    onPointerUp={onUp}
                    onPointerCancel={onUp}
                    className="h-full w-full touch-none"
                    aria-label="معاينة الملصق"
                  />
                ) : (
                  <div className="flex h-full items-center justify-center text-[13px] text-[#B9A68A]">نجهّز الصورة…</div>
                )}
              </div>
              {src && (
                <>
                  <EditTools s={s} set={set} tab={tab} setTab={setTab} bgState={bgState} textMove={textMove} setTextMove={setTextMove} />
                  <button
                    type="button"
                    onClick={finishStatic}
                    style={{ background: 'linear-gradient(145deg,#F3D98B,#C99A3A)' }}
                    className="h-12 w-full rounded-2xl text-[15px] font-extrabold text-[#1A110B]"
                  >
                    {edit ? 'احفظ التعديل' : 'التالي'}
                  </button>
                </>
              )}
            </div>
          )}

          {step === 'pack' && result && (
            <div className="mx-auto max-w-sm space-y-3">
              <div className="flex justify-center">
                <img src={URL.createObjectURL(result.file)} alt="الملصق" className="h-40 w-40 object-contain" />
              </div>
              <PackPicker packs={packs} uid={uid} isAdmin={isAdmin} onPick={savePack} />
            </div>
          )}

          {step === 'saving' && (
            <div className="mx-auto max-w-sm space-y-3 pt-16 text-center">
              <p className="text-[15px] font-extrabold text-[#F0CF7C]">{busyText}</p>
              <div className="h-2.5 overflow-hidden rounded-full bg-[#2B1D13]">
                <div className="h-full rounded-full bg-[#D4AF37] transition-[width]" style={{ width: `${Math.max(4, progress * 100)}%` }} />
              </div>
            </div>
          )}

          {step === 'done' && savedKey && (
            <div className="mx-auto max-w-sm space-y-4 pt-8 text-center">
              <div className="flex justify-center">
                <StickerView value={savedKey} size={180} forcePlay />
              </div>
              <p className="text-[15px] font-extrabold text-[#F0CF7C]">انحفظ الملصق ✔</p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onSaved?.({ key: savedKey }, true);
                    onClose();
                  }}
                  style={{ background: 'linear-gradient(145deg,#F3D98B,#C99A3A)' }}
                  className="h-12 flex-1 rounded-2xl text-[15px] font-extrabold text-[#1A110B]"
                >
                  أرسله الحين
                </button>
                <button type="button" onClick={onClose} className="h-12 flex-1 rounded-2xl bg-[#2B1D13] text-[15px] font-bold text-[#F1E6D4]">
                  تم
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </SheetPortal>
  );
};

export default StickerMaker;
