import React, { useEffect, useRef, useState } from 'react';
import { Camera, Images, TextAa, X, PaperPlaneRight, FilmStrip, VideoCamera } from '@phosphor-icons/react';
import { SHEET_PANEL, SheetPortal } from '../components/SheetPortal';
import {
  blobToDataUrl,
  compressVideoForStory,
  isVideoFile,
  probeVideo,
  uploadChunkedBlobAsset,
  uploadMediaAsset,
} from '../utils/media';
import { toArabicDigits } from '../utils/memberLocations';
import { VALIDATION_LIMITS } from '../types/diwaniya';
import type { Story } from './StoriesProvider';
import { STORY_BACKGROUNDS } from './StoriesProvider';
import { textStorySize } from './StoryViewer';

const FONT: React.CSSProperties = { fontFamily: "'Tajawal', 'Cairo', sans-serif" };
const MAX_VIDEO_SEC = 40;
/** Story files live 24 h; R2 gets one more hour as a margin, then deletes them for good. */
const STORY_FILE_TTL_SEC = 25 * 60 * 60;

type Draft =
  | { kind: 'image'; file: File; url: string }
  | {
      kind: 'video';
      file: File;
      url: string;
      duration: number;
      /** Already re-encoded to mp4/webm on pick (iPhone .MOV etc.): upload as is. */
      converted: boolean;
    }
  | { kind: 'text' };

const hasArabic = (t: string) => /[\u0600-\u06FF]/.test(t);
/** Our own errors are already Arabic; anything else (Firebase, browser) gets `fallback`. */
const friendly = (err: unknown, fallback: string) =>
  err instanceof Error && err.message && hasArabic(err.message) ? err.message : fallback;

const isImageFile = (f: File) => f.type.startsWith('image/') || /\.(heic|heif|jpe?g|png|webp|gif)$/i.test(f.name);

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
  const videoCamRef = useRef<HTMLInputElement | null>(null);
  const galleryImageRef = useRef<HTMLInputElement | null>(null);
  const galleryVideoRef = useRef<HTMLInputElement | null>(null);
  /** Checking / converting a picked video before the preview. */
  const [preparing, setPreparing] = useState('');
  const [prepProgress, setPrepProgress] = useState(0);

  useEffect(
    () => () => {
      if (draft && draft.kind !== 'text') URL.revokeObjectURL(draft.url);
    },
    [draft]
  );

  const pick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || preparing) return;
    try {
      if (isVideoFile(file)) {
        setPrepProgress(0);
        setPreparing('نفحص المقطع…');
        const probe = await probeVideo(file);
        if (probe.playable && probe.duration > 0) {
          setTrimStart(0);
          setDraft({ kind: 'video', file, url: URL.createObjectURL(file), duration: probe.duration, converted: false });
          return;
        }
        // This browser can't preview it as is (e.g. iPhone .MOV / HEVC): re-encode first.
        console.warn('[story] picked video not playable as is', file.type, file.name, probe);
        setPreparing('نحوّل المقطع عشان يشتغل…');
        const out = await compressVideoForStory(file, {
          startSec: 0,
          maxSec: MAX_VIDEO_SEC,
          onProgress: setPrepProgress,
        });
        const ext = out.mimeType.includes('webm') ? 'webm' : out.mimeType.includes('quicktime') ? 'mov' : 'mp4';
        const converted = new File([out.blob], `story.${ext}`, { type: out.mimeType });
        const check = await probeVideo(converted);
        if (!check.playable) throw new Error('ما قدرنا نشغّل المقطع حتى بعد التحويل، جرّب مقطع ثاني');
        setTrimStart(0);
        setDraft({
          kind: 'video',
          file: converted,
          url: URL.createObjectURL(converted),
          duration: check.duration || out.durationSec,
          converted: out.blob !== file,
        });
        if (probe.duration > MAX_VIDEO_SEC + 0.5) toast('المقطع أطول من ٤٠ ثانية، أخذنا أول ٤٠ ثانية');
      } else if (isImageFile(file)) {
        setDraft({ kind: 'image', file, url: URL.createObjectURL(file) });
      } else {
        toast('هالملف مو صورة ولا مقطع، اختر صورة أو مقطع');
      }
    } catch (err) {
      console.warn('[story] pick failed', err);
      toast(friendly(err, 'ما قدرنا نفتح الملف، جرّب مرة ثانية'));
    } finally {
      setPreparing('');
      setPrepProgress(0);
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
            ttlSec: STORY_FILE_TTL_SEC,
          });
        } else {
          mediaRef = await uploadChunkedBlobAsset({
            ownerUid: currentUid,
            kind: 'chat_image',
            mimeType,
            blob,
            onProgress: setProgress,
            ttlSec: STORY_FILE_TTL_SEC,
          });
        }
        await onPublish({ type: 'image', mediaRef, mimeType, text: '', bg: '', caption: caption.trim(), durationSec: 6 });
      } else {
        let out: { blob: Blob; mimeType: string; durationSec: number };
        if (draft.converted) {
          out = { blob: draft.file, mimeType: draft.file.type || 'video/mp4', durationSec: Math.round(draft.duration) };
        } else {
          setStage('نجهّز المقطع (٧٢٠p)…');
          out = await compressVideoForStory(draft.file, {
            startSec: draft.duration > MAX_VIDEO_SEC ? trimStart : 0,
            maxSec: MAX_VIDEO_SEC,
            onProgress: (f) => setProgress(f * 0.6),
          });
        }
        setStage('نرفع…');
        const base = draft.converted ? 0 : 0.6;
        let mediaRef: string;
        try {
          mediaRef = await uploadChunkedBlobAsset({
            ownerUid: currentUid,
            kind: 'chat_video',
            mimeType: out.mimeType,
            blob: out.blob,
            onProgress: (f) => setProgress(base + f * (1 - base)),
            ttlSec: STORY_FILE_TTL_SEC,
          });
        } catch (err) {
          console.warn('[story] video upload failed', err);
          throw new Error(
            friendly(err, out.blob.size > 9 * 1024 * 1024 ? 'المقطع كبير مرة وما انرفع، قصّره وجرّب' : 'ما انرفع المقطع، تأكد من النت وجرّب مرة ثانية')
          );
        }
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
      console.warn('[story] publish failed', err);
      toast(friendly(err, 'ما نزل الستوري، تأكد من النت وجرّب مرة ثانية'));
    } finally {
      setBusy(false);
      setStage('');
    }
  };

  const inputs = (
    <>
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={pick} />
      <input ref={videoCamRef} type="file" accept="video/*" capture="environment" className="hidden" onChange={pick} />
      <input ref={galleryImageRef} type="file" accept="image/*" className="hidden" onChange={pick} />
      <input
        ref={galleryVideoRef}
        type="file"
        accept="video/*,video/mp4,video/quicktime"
        className="hidden"
        onChange={pick}
      />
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
          onClick={preparing ? undefined : onClose}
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
              {opt(<Images weight="duotone" className="h-7 w-7 text-[#D4AF37]" />, 'صورة من الاستوديو', () => galleryImageRef.current?.click())}
              {opt(<VideoCamera weight="duotone" className="h-7 w-7 text-[#D4AF37]" />, 'مقطع من الاستوديو', () => galleryVideoRef.current?.click())}
              <div className="col-span-2">
                {opt(<TextAa weight="duotone" className="h-7 w-7 text-[#D4AF37]" />, 'اكتب كلام', () => setDraft({ kind: 'text' }))}
              </div>
            </div>
            {preparing && (
              <div className="mt-3 flex flex-col items-center gap-2 rounded-2xl border border-[#D4AF37]/25 bg-[#140C07] px-3 py-3">
                <div className="flex items-center gap-2 text-[13px] font-bold text-[#F3D98B]">
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-[#D4AF37] border-t-transparent" />
                  {preparing}
                </div>
                {prepProgress > 0 && (
                  <div className="h-1.5 w-40 overflow-hidden rounded-full bg-white/15">
                    <div className="h-full bg-[#D4AF37]" style={{ width: `${Math.round(prepProgress * 100)}%` }} />
                  </div>
                )}
              </div>
            )}
            <p className="mt-3 text-center text-[11.5px] text-[#8E7963]">يختفي بعد ٢٤ ساعة · المقطع لين ٤٠ ثانية</p>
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
            <video
              src={draft.url}
              playsInline
              muted
              autoPlay
              loop
              onError={() => toast('المعاينة ما اشتغلت على جهازك، بس تقدر تنزّله وبنجهّزه قبل الرفع')}
              className="max-h-full max-w-full object-contain"
            />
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
              <p className="text-[13px] font-bold text-[#F3D98B]">المقطع لازم ما يزيد عن ٤٠ ثانية — اختر من وين يبدأ:</p>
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
