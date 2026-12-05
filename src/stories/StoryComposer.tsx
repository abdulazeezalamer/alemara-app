import React, { useEffect, useRef, useState } from 'react';
import { Camera, Images, TextAa, X, PaperPlaneRight, FilmStrip } from '@phosphor-icons/react';
import { SHEET_PANEL, SheetPortal } from '../components/SheetPortal';
import {
  blobToDataUrl,
  compressVideoForStory,
  readVideoDuration,
  uploadChunkedBlobAsset,
  uploadMediaAsset,
} from '../utils/media';
import { toArabicDigits } from '../utils/memberLocations';
import { VALIDATION_LIMITS } from '../types/diwaniya';
import type { Story } from './StoriesProvider';
import { STORY_BACKGROUNDS } from './StoriesProvider';
import { textStorySize } from './StoryViewer';

const FONT: React.CSSProperties = { fontFamily: "'Tajawal', 'Cairo', sans-serif" };
const MAX_VIDEO_SEC = 30;

type Draft =
  | { kind: 'image'; file: File; url: string }
  | { kind: 'video'; file: File; url: string; duration: number }
  | { kind: 'text' };

/** Photo → max 1080px, WebP (or JPEG) ~80%. */
async function compressStoryImage(file: File): Promise<{ blob: Blob; mimeType: string }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('تعذر قراءة الصورة'));
      el.src = url;
    });
    const scale = Math.min(1, 1080 / Math.max(img.width, img.height));
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d')!.drawImage(img, 0, 0, w, h);
    const toBlob = (type: string) =>
      new Promise<Blob | null>((r) => canvas.toBlob((b) => r(b), type, 0.8));
    let blob = await toBlob('image/webp');
    if (!blob || blob.type !== 'image/webp') blob = await toBlob('image/jpeg');
    if (!blob) throw new Error('تعذر ضغط الصورة');
    return { blob, mimeType: blob.type || 'image/jpeg' };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export const StoryComposer: React.FC<{
  currentUid: string;
  onPublish: (data: Omit<Story, 'id' | 'uid' | 'createdAt' | 'expiresAt'>) => Promise<void>;
  onClose: () => void;
  toast: (t: string) => void;
}> = ({ currentUid, onPublish, onClose, toast }) => {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [caption, setCaption] = useState('');
  const [text, setText] = useState('');
  const [bg, setBg] = useState(STORY_BACKGROUNDS[0]);
  const [trimStart, setTrimStart] = useState(0);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [stage, setStage] = useState('');
  const cameraRef = useRef<HTMLInputElement | null>(null);
  const galleryRef = useRef<HTMLInputElement | null>(null);
  const videoCamRef = useRef<HTMLInputElement | null>(null);

  useEffect(
    () => () => {
      if (draft && draft.kind !== 'text') URL.revokeObjectURL(draft.url);
    },
    [draft]
  );

  const pick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.type.startsWith('video/')) {
      const duration = await readVideoDuration(file);
      setTrimStart(0);
      setDraft({ kind: 'video', file, url: URL.createObjectURL(file), duration });
    } else if (file.type.startsWith('image/')) {
      setDraft({ kind: 'image', file, url: URL.createObjectURL(file) });
    } else {
      toast('اختر صورة أو مقطع');
    }
  };

  const publish = async () => {
    if (busy || !draft) return;
    setBusy(true);
    setProgress(0);
    try {
      if (draft.kind === 'text') {
        if (!text.trim()) return;
        await onPublish({
          type: 'text',
          mediaRef: '',
          mimeType: '',
          text: text.trim(),
          bg,
          caption: '',
          durationSec: 5,
        });
      } else if (draft.kind === 'image') {
        setStage('نضغط الصورة…');
        const { blob, mimeType } = await compressStoryImage(draft.file);
        setStage('نرفع…');
        let mediaRef: string;
        if (blob.size * 1.37 + 40 < VALIDATION_LIMITS.MEDIA_DATA_URL_MAX) {
          mediaRef = await uploadMediaAsset({
            ownerUid: currentUid,
            kind: 'chat_image',
            mimeType,
            dataUrl: await blobToDataUrl(blob),
          });
        } else {
          mediaRef = await uploadChunkedBlobAsset({
            ownerUid: currentUid,
            kind: 'chat_image',
            mimeType,
            blob,
            onProgress: setProgress,
          });
        }
        await onPublish({ type: 'image', mediaRef, mimeType, text: '', bg: '', caption: caption.trim(), durationSec: 6 });
      } else {
        setStage('نجهّز المقطع (٧٢٠p)…');
        const out = await compressVideoForStory(draft.file, {
          startSec: draft.duration > MAX_VIDEO_SEC ? trimStart : 0,
          maxSec: MAX_VIDEO_SEC,
          onProgress: (f) => setProgress(f * 0.6),
        });
        setStage('نرفع…');
        const mediaRef = await uploadChunkedBlobAsset({
          ownerUid: currentUid,
          kind: 'chat_video',
          mimeType: out.mimeType,
          blob: out.blob,
          onProgress: (f) => setProgress(0.6 + f * 0.4),
        });
        await onPublish({
          type: 'video',
          mediaRef,
          mimeType: out.mimeType,
          text: '',
          bg: '',
          caption: caption.trim(),
          durationSec: Math.min(MAX_VIDEO_SEC, out.durationSec || draft.duration),
        });
      }
      onClose();
    } catch (err) {
      toast(err instanceof Error && err.message ? err.message : 'ما نزل الستوري، جرّب مرة ثانية');
    } finally {
      setBusy(false);
      setStage('');
    }
  };

  const inputs = (
    <>
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={pick} />
      <input ref={videoCamRef} type="file" accept="video/*" capture="environment" className="hidden" onChange={pick} />
      <input ref={galleryRef} type="file" accept="image/*,video/*" className="hidden" onChange={pick} />
    </>
  );

  /* ---------- Step 1: choose ---------- */
  if (!draft) {
    const opt = (icon: React.ReactNode, label: string, onClick: () => void) => (
      <button
        type="button"
        onClick={onClick}
        className="flex min-h-[88px] flex-col items-center justify-center gap-2 rounded-2xl border border-[#D4AF37]/25 bg-[#140C07] text-[13px] font-bold text-[#F7EFE4] active:scale-95"
      >
        {icon}
        {label}
      </button>
    );
    return (
      <SheetPortal>
        <div
          dir="rtl"
          style={FONT}
          className="chat-fade-in fixed inset-0 z-[100] flex items-end justify-center bg-black/75 backdrop-blur-sm"
          onClick={onClose}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-md rounded-t-3xl border border-[#D4AF37]/35 bg-[#1E130C] p-5 ${SHEET_PANEL}`}
          >
            <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-[#D4AF37]/30" />
            <h3 className="mb-4 font-display text-lg font-extrabold text-[#F3D98B]">نزّل ستوري</h3>
            <div className="grid grid-cols-2 gap-2.5">
              {opt(<Camera weight="duotone" className="h-7 w-7 text-[#D4AF37]" />, 'صوّر', () => cameraRef.current?.click())}
              {opt(<FilmStrip weight="duotone" className="h-7 w-7 text-[#D4AF37]" />, 'صوّر مقطع', () => videoCamRef.current?.click())}
              {opt(<Images weight="duotone" className="h-7 w-7 text-[#D4AF37]" />, 'من المعرض', () => galleryRef.current?.click())}
              {opt(<TextAa weight="duotone" className="h-7 w-7 text-[#D4AF37]" />, 'اكتب كلام', () => setDraft({ kind: 'text' }))}
            </div>
            <p className="mt-3 text-center text-[11.5px] text-[#8E7963]">يختفي بعد ٢٤ ساعة · المقطع لين ٣٠ ثانية</p>
            {inputs}
          </div>
        </div>
      </SheetPortal>
    );
  }

  /* ---------- Step 2: edit + publish ---------- */
  const tooLong = draft.kind === 'video' && draft.duration > MAX_VIDEO_SEC + 0.5;
  return (
    <SheetPortal>
      <div dir="rtl" style={FONT} className="chat-fade-in fixed inset-0 z-[100] flex flex-col bg-black">
        <div className="flex items-center justify-between px-3 pt-[calc(env(safe-area-inset-top)+8px)]">
          <button
            type="button"
            onClick={() => (busy ? undefined : setDraft(null))}
            className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10"
            aria-label="رجوع"
          >
            <X weight="bold" className="h-5 w-5 text-white" />
          </button>
          {draft.kind === 'text' && (
            <div className="flex gap-1.5">
              {STORY_BACKGROUNDS.map((b) => (
                <button
                  key={b}
                  type="button"
                  onClick={() => setBg(b)}
                  style={{ background: b }}
                  className={`h-8 w-8 rounded-full border-2 ${bg === b ? 'border-[#F3D98B]' : 'border-white/30'}`}
                  aria-label="لون الخلفية"
                />
              ))}
            </div>
          )}
        </div>

        <div className="relative mx-3 my-3 flex flex-1 items-center justify-center overflow-hidden rounded-3xl">
          {draft.kind === 'text' ? (
            <div style={{ background: bg }} className="flex h-full w-full items-center justify-center px-6">
              <textarea
                autoFocus
                value={text}
                maxLength={700}
                onChange={(e) => setText(e.target.value)}
                placeholder="وش في خاطرك؟"
                style={{ fontSize: textStorySize(text.length), userSelect: 'text', WebkitUserSelect: 'text' }}
                className="h-2/3 w-full resize-none bg-transparent text-center font-extrabold leading-snug text-[#FFF8EC] placeholder:text-white/50 focus:outline-none"
              />
            </div>
          ) : draft.kind === 'image' ? (
            <img src={draft.url} alt="" className="max-h-full max-w-full object-contain" />
          ) : (
            <video src={draft.url} playsInline muted autoPlay loop className="max-h-full max-w-full object-contain" />
          )}
          {busy && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/55">
              <span className="h-10 w-10 animate-spin rounded-full border-2 border-[#D4AF37] border-t-transparent" />
              <p className="text-sm font-bold text-white">{stage}</p>
              {progress > 0 && (
                <div className="h-1.5 w-40 overflow-hidden rounded-full bg-white/20">
                  <div className="h-full bg-[#D4AF37]" style={{ width: `${Math.round(progress * 100)}%` }} />
                </div>
              )}
            </div>
          )}
        </div>

        <div className="space-y-2.5 px-3 pb-[calc(env(safe-area-inset-bottom)+14px)]">
          {tooLong && (
            <div className="rounded-2xl border border-[#D4AF37]/30 bg-[#1E130C] p-3">
              <p className="text-[13px] font-bold text-[#F3D98B]">المقطع لازم ما يزيد عن ٣٠ ثانية — اختر من وين يبدأ:</p>
              <input
                type="range"
                min={0}
                max={Math.max(0, Math.floor(draft.duration - MAX_VIDEO_SEC))}
                step={1}
                value={trimStart}
                onChange={(e) => setTrimStart(Number(e.target.value))}
                className="mt-2 w-full accent-[#D4AF37]"
                dir="ltr"
              />
              <p className="text-[12px] text-[#B9A590]">
                من {toArabicDigits(trimStart)} ثانية لين {toArabicDigits(trimStart + MAX_VIDEO_SEC)}
              </p>
            </div>
          )}
          <div className="flex items-center gap-2">
            {draft.kind !== 'text' && (
              <input
                value={caption}
                maxLength={200}
                onChange={(e) => setCaption(e.target.value)}
                placeholder="اكتب تعليق (اختياري)"
                style={{ userSelect: 'text', WebkitUserSelect: 'text', fontSize: 16 }}
                className="min-h-[48px] flex-1 rounded-full border border-white/20 bg-white/10 px-4 text-white placeholder:text-white/50 focus:border-[#D4AF37] focus:outline-none"
              />
            )}
            <button
              type="button"
              disabled={busy || (draft.kind === 'text' && !text.trim())}
              onClick={publish}
              className={`flex min-h-[48px] items-center justify-center gap-2 rounded-full bg-[#D4AF37] px-5 text-[15px] font-extrabold text-[#1A110B] disabled:opacity-50 ${
                draft.kind === 'text' ? 'flex-1' : ''
              }`}
            >
              <PaperPlaneRight weight="fill" className="h-5 w-5 -scale-x-100" />
              نزّله
            </button>
          </div>
        </div>
      </div>
    </SheetPortal>
  );
};
