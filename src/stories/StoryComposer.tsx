import React, { useEffect, useRef, useState } from 'react';
import { Camera, Images, TextAa, X, PaperPlaneRight, FilmStrip, VideoCamera } from '@phosphor-icons/react';
import { SHEET_PANEL, SheetPortal } from '../components/SheetPortal';
import {
  blobToDataUrl,
  compressVideoForStory,
  isPortableVideo,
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
import { STORY_MAX_PARTS, STORY_PART_SEC, StoryStopped, StoryUnreadable, StoryVideoCutter, storyParts, type StoryPart } from './storyVideo';
import { holdUpdate } from '../utils/appUpdate';
import { keepScreenOn } from '../utils/voiceGuard';

const FONT: React.CSSProperties = { fontFamily: "'Tajawal', 'Cairo', sans-serif" };
/** The Firestore rule for stories (durationSec) has the same limit: change both together. */
const MAX_VIDEO_SEC = STORY_PART_SEC;
/** "٢:٠٥" */
const clock = (sec: number) => {
  const s = Math.max(0, Math.round(sec));
  return `${toArabicDigits(Math.floor(s / 60))}:${toArabicDigits(String(s % 60).padStart(2, '0'))}`;
};
const partsWord = (n: number) => (n === 2 ? 'جزئين' : `${toArabicDigits(n)} أجزاء`);

/** A video on its way: what is done stays done, so «كمّل» goes on from where it stopped. */
interface VideoJob {
  cutter: StoryVideoCutter | null;
  items: (StoryPart & { out?: { blob: Blob; mimeType: string; durationSec: number }; mediaRef?: string; done?: boolean })[];
}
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
  onPublish: (data: Omit<Story, 'id' | 'uid' | 'createdAt' | 'expiresAt'>, part?: { first: boolean; last: boolean }) => Promise<void>;
  onClose: () => void;
  toast: (t: string) => void;
}> = ({ currentUid, onPublish, onClose, toast }) => {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [caption, setCaption] = useState('');
  const [text, setText] = useState('');
  const [bg, setBg] = useState(STORY_BACKGROUNDS[0]);
  const [trimStart, setTrimStart] = useState(0);
  /** A long video: all of it in parts, or 40 seconds only. */
  const [inParts, setInParts] = useState(true);
  const jobRef = useRef<VideoJob | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  /** Why the video stopped, and that «كمّل» can go on. */
  const [stopped, setStopped] = useState('');
  const dropJob = () => {
    jobRef.current?.cutter?.dispose();
    jobRef.current = null;
    setStopped('');
  };
  useEffect(
    () => () => {
      abortRef.current?.abort();
      jobRef.current?.cutter?.dispose();
      jobRef.current = null;
    },
    []
  );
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
          dropJob();
          setInParts(true);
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
        dropJob();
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

  const publishVideo = async (d: Extract<Draft, { kind: 'video' }>) => {
    let job = jobRef.current;
    if (!job) {
      const long = d.duration > MAX_VIDEO_SEC + 0.5;
      job = {
        cutter: d.converted ? null : new StoryVideoCutter(d.file),
        items: d.converted
          ? [{ start: 0, secs: d.duration, out: { blob: d.file, mimeType: d.file.type || 'video/mp4', durationSec: Math.round(d.duration) } }]
          : long
            ? storyParts(d.duration, trimStart, inParts)
            : [{ start: 0, secs: d.duration }],
      };
      jobRef.current = job;
    }
    const { cutter, items } = job;
    // Still inside the tap: this is what lets the phone play it with sound.
    if (cutter?.supported) cutter.prime();
    setStopped('');
    const ac = new AbortController();
    abortRef.current = ac;
    const letScreenSleep = keepScreenOn();
    holdUpdate(15 * 60_000);
    const n = items.length;
    const full = d.duration <= MAX_VIDEO_SEC + 0.5;
    const asIs = () => ({ blob: d.file as Blob, mimeType: d.file.type || (isPortableVideo(d.file) ? 'video/mp4' : 'video/quicktime'), durationSec: Math.max(1, Math.round(d.duration)) });
    try {
      for (let i = 0; i < n; i += 1) {
        const it = items[i];
        if (it.done) continue;
        const label = n > 1 ? `الجزء ${toArabicDigits(i + 1)} من ${toArabicDigits(n)}: ` : '';
        const at = (f: number) => setProgress((i + f) / n);
        if (!it.out && !it.mediaRef) {
          if (!cutter?.supported) {
            if (!full) throw new Error('جوالك ما يقدر يقص المقطع، اختر مقطع ما يزيد عن ٤٠ ثانية');
            it.out = asIs();
          } else {
            const left = (f: number) => items.slice(i).reduce((s, x) => s + (x.out || x.done ? 0 : x.secs), 0) - it.secs * f;
            setStage(`${label}نجهّز المقطع`);
            try {
              it.out = await cutter.cut(it, {
                signal: ac.signal,
                onProgress: (f) => {
                  at(f * 0.7);
                  setStage(`${label}نجهّز المقطع، باقي ${clock(left(f))}`);
                },
              });
              // A short one that was already smaller goes up as it is.
              if (full && isPortableVideo(d.file) && d.file.size < it.out.blob.size) it.out = asIs();
            } catch (err) {
              if (err instanceof DOMException && err.name === 'AbortError') throw err;
              console.warn('[story] preparing failed', i, err);
              if (err instanceof StoryStopped) {
                throw new Error(
                  document.visibilityState === 'hidden' || err.message === 'hidden'
                    ? 'انقطع التجهيز لأن الشاشة طفت أو طلعت من التطبيق. خلّك هنا واضغط «كمّل»'
                    : 'وقف المقطع وهو يتجهز، اضغط «كمّل»'
                );
              }
              // It plays here, only preparing it failed: a short one can go up as it is.
              if (full && !(err instanceof StoryUnreadable)) it.out = asIs();
              else if (err instanceof StoryUnreadable) throw new Error('جوالك ما قدر يقرأ هالمقطع، جرّب مقطع ثاني');
              else throw new Error('ما قدرنا نقص المقطع على هالجوال، جرّب مقطع ما يزيد عن ٤٠ ثانية');
            }
          }
        }
        const out = it.out!;
        if (!it.mediaRef) {
          setStage(`${label}نرفع…`);
          it.mediaRef = await uploadChunkedBlobAsset({
            ownerUid: currentUid,
            kind: 'chat_video',
            mimeType: out.mimeType,
            blob: out.blob,
            onProgress: (f) => at(0.7 + f * 0.3),
            signal: ac.signal,
            ttlSec: STORY_FILE_TTL_SEC,
          });
        }
        await onPublish(
          {
            type: 'video',
            mediaRef: it.mediaRef,
            mimeType: out.mimeType,
            text: '',
            bg: '',
            caption: i === 0 ? caption.trim() : '',
            durationSec: Math.min(MAX_VIDEO_SEC, out.durationSec),
          },
          { first: i === 0, last: i === n - 1 }
        );
        it.done = true;
        it.out = undefined;
      }
      return true;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setStopped('وقّفته. اضغط «كمّل» لو غيّرت رايك');
        return false;
      }
      console.warn('[story] video failed', err);
      setStopped(friendly(err, 'ما نزل الستوري، تأكد من النت واضغط «كمّل»'));
      return false;
    } finally {
      abortRef.current = null;
      letScreenSleep();
      holdUpdate(0);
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
        if (!(await publishVideo(draft))) return;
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
            <p className="mt-3 text-center text-[11.5px] text-[#8E7963]">يختفي بعد ٢٤ ساعة · المقطع الطويل ينزل على أجزاء، لين دقيقتين</p>
            {inputs}
          </div>
        </div>
      </SheetPortal>
    );
  }

  /* ---------- Step 2: edit + publish ---------- */
  const tooLong = draft.kind === 'video' && draft.duration > MAX_VIDEO_SEC + 0.5;
  const span = STORY_PART_SEC * (inParts ? STORY_MAX_PARTS : 1);
  const maxStart = draft.kind === 'video' ? Math.max(0, Math.floor(draft.duration - span)) : 0;
  return (
    <SheetPortal>
      <div dir="rtl" style={FONT} className="chat-fade-in fixed inset-0 z-[100] flex flex-col bg-black">
        <div className="flex items-center justify-between px-3 pt-[calc(env(safe-area-inset-top)+8px)]">
          <button
            type="button"
            onClick={() => {
              if (busy) return;
              dropJob();
              setDraft(null);
            }}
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
              <p className="px-4 text-center text-sm font-bold tabular-nums text-white">{stage}</p>
              {progress > 0 && (
                <div className="h-1.5 w-40 overflow-hidden rounded-full bg-white/20">
                  <div className="h-full bg-[#D4AF37]" style={{ width: `${Math.round(progress * 100)}%` }} />
                </div>
              )}
              {draft.kind === 'video' && (
                <>
                  <p className="px-6 text-center text-[13px] text-[#F3D98B]">خلّك هنا ولا تقفل الجوال لين يخلص</p>
                  <button
                    type="button"
                    onClick={() => abortRef.current?.abort()}
                    className="min-h-[44px] rounded-full border border-white/40 px-6 text-[14px] font-bold text-white active:scale-95"
                  >
                    وقّف
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        <div className="space-y-2.5 px-3 pb-[calc(env(safe-area-inset-bottom)+14px)]">
          {tooLong && !jobRef.current && (
            <div className="rounded-2xl border border-[#D4AF37]/30 bg-[#1E130C] p-3">
              <p className="text-[13px] font-bold text-[#F3D98B]">المقطع طويل ({clock(draft.duration)}). كيف تبيه ينزل؟</p>
              <div className="mt-2 grid grid-cols-2 gap-2">
                {[true, false].map((all) => (
                  <button
                    key={String(all)}
                    type="button"
                    aria-pressed={inParts === all}
                    onClick={() => {
                      setInParts(all);
                      setTrimStart(0);
                    }}
                    className={`min-h-[44px] rounded-xl border px-2 text-[13.5px] font-bold ${
                      inParts === all ? 'border-[#D4AF37] bg-[#D4AF37] text-[#1A110B]' : 'border-[#D4AF37]/30 text-[#F3D98B]'
                    }`}
                  >
                    {all ? `على ${partsWord(storyParts(draft.duration, 0, true).length)}` : '٤٠ ثانية بس'}
                  </button>
                ))}
              </div>
              {maxStart > 0 && (
                <>
                  <input
                    type="range"
                    aria-label="من وين يبدأ"
                    min={0}
                    max={maxStart}
                    step={1}
                    value={trimStart}
                    onChange={(e) => setTrimStart(Number(e.target.value))}
                    className="mt-3 w-full accent-[#D4AF37]"
                    dir="ltr"
                  />
                  <p className="text-[12px] tabular-nums text-[#B9A590]">
                    من {clock(trimStart)} لين {clock(Math.min(draft.duration, trimStart + span))}
                  </p>
                </>
              )}
              <p className="mt-1 text-[12px] text-[#B9A590]">
                التجهيز ياخذ تقريباً {clock(Math.min(span, draft.duration))}، ولازم تخلّي التطبيق مفتوح
              </p>
            </div>
          )}
          {stopped && !busy && (
            <p role="alert" className="rounded-2xl border border-red-500/40 bg-red-950/80 px-3 py-2.5 text-center text-[13px] font-bold text-red-100">
              {stopped}
            </p>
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
              <PaperPlaneRight weight="fill" className="h-5 w-5" />
              {stopped ? 'كمّل' : 'نزّله'}
            </button>
          </div>
        </div>
      </div>
    </SheetPortal>
  );
};
