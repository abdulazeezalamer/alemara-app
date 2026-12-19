import React, { useEffect, useRef, useState } from 'react';
import {
  FileAudio,
  Microphone,
  Plus,
  SkipForward,
  SpeakerHigh,
  SpeakerLow,
  SpeakerSimpleHigh,
  SpeakerSimpleSlash,
  Stop,
  Trash,
  X,
} from '@phosphor-icons/react';
import { FaceCircle } from '../FaceCircle';
import { useMemberNames } from '../../utils/memberNames';
import { toArabicDigits } from '../../utils/memberLocations';
import { uploadChunkedBlobAsset } from '../../utils/media';
import { useRadio } from '../../radio/RadioProvider';
import { RadioMarquee } from '../../radio/RadioMarquee';
import {
  RADIO_MAX_BYTES,
  RADIO_MAX_SEC,
  RADIO_QUEUE_MAX,
  RADIO_TITLE_MAX,
  radioEndMs,
  rememberRadioClip,
  serverNow,
} from '../../radio/radioSync';
import { compressForRadio, isRadioAudioFile, probeAudioDuration, radioMimeOf } from '../../radio/radioEncode';
import { FloorSheet } from './FloorSheet';
import { holdUpdate } from '../../utils/appUpdate';
import { keepScreenOn, soundSeconds } from '../../utils/voiceGuard';

/** "٣:٠٥" */
export const clipTime = (sec: number) => {
  const s = Math.max(0, Math.floor(sec));
  return `${toArabicDigits(Math.floor(s / 60))}:${toArabicDigits(String(s % 60).padStart(2, '0'))}`;
};

const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';

/** Who put a clip on: their face and live name. */
const AddedBy: React.FC<{ uid: string; size?: number; prefix?: string }> = ({ uid, size = 22, prefix }) => {
  const names = useMemberNames();
  const m = names.memberOf(uid);
  const name = names.getFirstName(uid, 'واحد من الربع');
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <FaceCircle uid={uid} avatarKey={m?.avatarKey || 'svg:5'} name={name} size={size} />
      <span className="truncate text-[12.5px] text-[#B9A590]">
        {prefix}
        <span className="font-bold text-[#E8DAC6]">{name}</span>
      </span>
    </span>
  );
};

type Draft = { blob: Blob; mimeType: string; durationSec: number; name: string; recorded: boolean };

/** Picking or recording a clip, naming it, and sending it up (with progress and cancel). */
const AddClip: React.FC<{ onDone: () => void }> = ({ onDone }) => {
  const radio = useRadio()!;
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [phase, setPhase] = useState<null | 'compress' | 'upload'>(null);
  const [progress, setProgress] = useState(0);
  const abortRef = useRef<AbortController | null>(null);

  // Mic recording (max 10 minutes).
  const [recSec, setRecSec] = useState<number | null>(null);
  const recRef = useRef<{ rec: MediaRecorder; stream: MediaStream; parts: Blob[]; start: number; timer: number; cancel: boolean; asked: boolean } | null>(null);
  useEffect(
    () => () => {
      abortRef.current?.abort();
      const r = recRef.current;
      if (r) {
        r.cancel = true;
        r.asked = true;
        window.clearInterval(r.timer);
        if (r.rec.state !== 'inactive') r.rec.stop();
        r.stream.getTracks().forEach((t) => t.stop());
      }
    },
    []
  );
  // The screen went off or he left the app: stop here, so the length stays honest.
  const recording = recSec != null;
  useEffect(() => {
    if (!recording) return;
    const onHide = () => {
      const r = recRef.current;
      if (document.visibilityState === 'hidden' && r && r.rec.state !== 'inactive') r.rec.stop();
    };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, [recording]);

  const pickFile = async (file: File) => {
    setError(null);
    if (!isRadioAudioFile(file)) {
      setError('اختر ملف صوتي (mp3 أو m4a أو aac أو wav)');
      return;
    }
    setReading(true);
    const durationSec = await probeAudioDuration(file);
    setReading(false);
    if (!durationSec) {
      setError('جوالك ما قدر يقرأ هالمقطع، جرّب ملف ثاني');
      return;
    }
    if (durationSec > RADIO_MAX_SEC + 0.5) {
      setError(`المقطع ${clipTime(durationSec)} دقيقة، الحد ١٠ دقايق`);
      return;
    }
    const name = file.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim();
    setDraft({ blob: file, mimeType: radioMimeOf(file), durationSec, name, recorded: false });
    setTitle(name.slice(0, RADIO_TITLE_MAX));
  };

  const startRecording = async () => {
    setError(null);
    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setError('جوالك ما يدعم التسجيل من هنا');
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false } });
    } catch {
      setError('ما عطيتنا إذن المايك، فعّله من إعدادات الجوال');
      return;
    }
    const mime = ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm;codecs=opus'].find((t) =>
      MediaRecorder.isTypeSupported?.(t)
    );
    const rec = mime ? new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 96_000 }) : new MediaRecorder(stream);
    const r = { rec, stream, parts: [] as Blob[], start: Date.now(), timer: 0, cancel: false, asked: false };
    recRef.current = r;
    let heardMs = 0;
    let lastPart = Date.now();
    rec.ondataavailable = (e) => {
      if (e.data.size === 0) return;
      r.parts.push(e.data);
      // A long gap = the phone was asleep, not recording.
      const now = Date.now();
      heardMs += Math.min(3000, now - lastPart);
      lastPart = now;
    };
    const letScreenSleep = keepScreenOn();
    holdUpdate((RADIO_MAX_SEC + 60) * 1000);
    rec.onstop = () => {
      window.clearInterval(r.timer);
      letScreenSleep();
      holdUpdate(0);
      stream.getTracks().forEach((t) => t.stop());
      recRef.current = null;
      setRecSec(null);
      if (r.cancel) return;
      // Not asked to stop = the phone stopped it: the clock can't be trusted.
      const cut = !r.asked;
      const durationSec = Math.min(RADIO_MAX_SEC, (cut ? heardMs : Date.now() - r.start) / 1000);
      if (durationSec < 1 || r.parts.length === 0) {
        setError('التسجيل قصير حيل');
        return;
      }
      const type = (rec.mimeType || mime || 'audio/webm').split(';')[0];
      const blob = new Blob(r.parts, { type });
      setDraft({ blob, mimeType: type, durationSec, name: '', recorded: true });
      setTitle('');
      if (!cut) return;
      holdUpdate(30 * 60_000);
      setError('انقطع التسجيل لما طفت الشاشة أو طلعت من التطبيق. هذا اللي انسجل، سمّه وشغّله أو سجّل من جديد');
      void soundSeconds(blob).then((real) => {
        if (real > 0) setDraft((d) => (d?.blob === blob ? { ...d, durationSec: Math.min(RADIO_MAX_SEC, real) } : d));
      });
    };
    let lastTick = Date.now();
    r.timer = window.setInterval(() => {
      // Frozen with no warning: same as the screen going off.
      const frozen = Date.now() - lastTick > 4000;
      lastTick = Date.now();
      if (rec.state === 'inactive') return;
      if (frozen) return rec.stop();
      const s = (Date.now() - r.start) / 1000;
      setRecSec(s);
      if (s >= RADIO_MAX_SEC) {
        r.asked = true;
        rec.stop();
      }
    }, 250);
    rec.start(1000);
    setRecSec(0);
  };
  const stopRecording = (cancel: boolean) => {
    const r = recRef.current;
    if (!r) return;
    if (r.rec.state === 'inactive') return;
    r.cancel = cancel;
    r.asked = true;
    r.rec.stop();
  };

  const send = async () => {
    if (!draft) return;
    const name = title.trim();
    if (!name) {
      setError('اكتب اسم للمقطع');
      return;
    }
    if (radio.queueFull) {
      setError(`الطابور مليان (${toArabicDigits(RADIO_QUEUE_MAX)})، انتظر شوي`);
      return;
    }
    setError(null);
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      let { blob, mimeType } = draft;
      if (blob.size > RADIO_MAX_BYTES) {
        setPhase('compress');
        setProgress(0);
        const out = await compressForRadio(blob, { onProgress: setProgress, signal: ac.signal });
        blob = out.blob;
        mimeType = out.mimeType;
        if (blob.size > RADIO_MAX_BYTES) throw new Error('المقطع ظل أكبر من ١٠ ميغا حتى بعد الضغط، اختر مقطع أقصر');
      }
      setPhase('upload');
      setProgress(0);
      const mediaId = await uploadChunkedBlobAsset({
        ownerUid: radio.currentUid,
        kind: 'radio_audio',
        mimeType,
        blob,
        onProgress: setProgress,
        signal: ac.signal,
      });
      holdUpdate(0);
      rememberRadioClip(mediaId, blob);
      await radio.addClip({ mediaId, title: name, durationSec: Math.max(1, Math.round(draft.durationSec)) });
      onDone();
    } catch (e) {
      if (!isAbort(e)) {
        console.warn('[radio] add clip failed', e);
        setError(e instanceof Error && /[؀-ۿ]/.test(e.message) ? e.message : 'ما قدرنا نرفع المقطع، تأكد من النت وجرّب مرة ثانية');
      }
    } finally {
      abortRef.current = null;
      setPhase(null);
    }
  };

  if (phase) {
    const pct = Math.round(progress * 100);
    return (
      <div className="space-y-2 rounded-2xl border border-[#D4AF37]/25 bg-black/25 p-3">
        <div className="flex items-center justify-between text-[13px] font-bold text-[#E8DAC6]">
          <span>{phase === 'compress' ? 'نضغط المقطع…' : 'نرفع المقطع…'}</span>
          <span className="tabular-nums text-[#F3D98B]">{toArabicDigits(pct)}٪</span>
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-[#D4AF37]/15">
          <div className="h-full rounded-full bg-[#D4AF37] transition-[width] duration-300" style={{ width: `${pct}%` }} />
        </div>
        <button
          type="button"
          onClick={() => abortRef.current?.abort()}
          className="h-10 w-full rounded-xl border border-[#E5484D]/40 text-[13.5px] font-bold text-[#FF9C9C]"
        >
          إلغاء
        </button>
      </div>
    );
  }

  if (recSec != null) {
    return (
      <div className="space-y-3 rounded-2xl border border-[#E5484D]/35 bg-black/25 p-3 text-center">
        <p className="flex items-center justify-center gap-2 text-[15px] font-extrabold text-[#FFB3B3]">
          <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-[#E5484D]" />
          يسجّل… <span className="tabular-nums">{clipTime(recSec)}</span>
          <span className="text-[12px] font-normal text-[#B9A590]">/ {clipTime(RADIO_MAX_SEC)}</span>
        </p>
        <div className="flex gap-2">
          <button type="button" onClick={() => stopRecording(false)} className="h-11 flex-1 rounded-xl bg-[#D4AF37] text-[14px] font-extrabold text-[#1E130C]">
            خلصت
          </button>
          <button type="button" onClick={() => stopRecording(true)} className="h-11 rounded-xl border border-[#D4AF37]/30 px-4 text-[14px] font-bold text-[#B9A590]">
            إلغاء
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2.5 rounded-2xl border border-[#D4AF37]/25 bg-black/25 p-3">
      <input
        ref={fileRef}
        type="file"
        accept="audio/*,.mp3,.m4a,.aac,.wav"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void pickFile(f);
        }}
      />
      {draft ? (
        <>
          <div className="flex items-center justify-between gap-2 text-[12.5px] text-[#B9A590]">
            <span className="truncate">
              {draft.recorded ? '🎙 تسجيلك' : `📁 ${draft.name || 'ملف صوتي'}`} · {clipTime(draft.durationSec)}
            </span>
            <button type="button" onClick={() => {
                setDraft(null);
                setError(null);
                holdUpdate(0);
              }} aria-label="غيّر المقطع" className="flex h-8 w-8 items-center justify-center rounded-lg">
              <X className="h-4 w-4 text-[#D4AF37]" />
            </button>
          </div>
          <label className="block">
            <span className="mb-1 block text-[12.5px] font-bold text-[#E8DAC6]">اسم المقطع</span>
            <input
              value={title}
              maxLength={RADIO_TITLE_MAX}
              onChange={(e) => setTitle(e.target.value.slice(0, RADIO_TITLE_MAX))}
              placeholder="مثلاً: قصيدة أبو فهد"
              className="h-11 w-full rounded-xl border border-[#D4AF37]/30 bg-[#140C07] px-3 text-[15px] text-[#F7EFE4] outline-none placeholder:text-[#6f5d4c] focus:border-[#D4AF37]"
            />
            <span className="mt-0.5 block text-left text-[11px] tabular-nums text-[#8a7866]">
              {toArabicDigits(title.length)}/{toArabicDigits(RADIO_TITLE_MAX)}
            </span>
          </label>
          <button
            type="button"
            onClick={() => void send()}
            disabled={!title.trim() || radio.queueFull}
            className="h-12 w-full rounded-xl bg-[#D4AF37] text-[15px] font-extrabold text-[#1E130C] disabled:opacity-45"
          >
            {radio.now ? 'حطّه بالطابور' : 'شغّله بالراديو'}
          </button>
        </>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={reading}
            onClick={() => fileRef.current?.click()}
            className="flex h-14 flex-col items-center justify-center gap-0.5 rounded-xl border border-[#D4AF37]/30 bg-[#D4AF37]/10 text-[13px] font-bold text-[#F3D98B] disabled:opacity-50"
          >
            <FileAudio weight="duotone" className="h-5 w-5" />
            {reading ? 'نقرأ الملف…' : 'ملف من جوالك'}
          </button>
          <button
            type="button"
            onClick={() => void startRecording()}
            className="flex h-14 flex-col items-center justify-center gap-0.5 rounded-xl border border-[#D4AF37]/30 bg-[#D4AF37]/10 text-[13px] font-bold text-[#F3D98B]"
          >
            <Microphone weight="duotone" className="h-5 w-5" />
            سجّل بالمايك
          </button>
        </div>
      )}
      <p className="text-center text-[11.5px] text-[#8a7866]">الحد ١٠ دقايق و١٠ ميغا · الأكبر نضغطه لك</p>
      {error && <p className="text-center text-[13px] font-bold text-[#FF9C9C]">{error}</p>}
    </div>
  );
};

/** «شغال الآن»: the clip on air, listen / mute, volume, the queue, and adding a clip. */
export const RadioSheet: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const radio = useRadio()!;
  const { now, queue, player } = radio;
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!now) return;
    const t = window.setInterval(() => setTick((n) => n + 1), 500);
    return () => window.clearInterval(t);
  }, [now]);

  const pos = now ? Math.min(now.durationSec, Math.max(0, radio.position())) : 0;
  const onAir = !!now && serverNow() < radioEndMs(now);
  const status = !player.on || !onAir
    ? null
    : player.failedId && now && player.failedId === now.mediaId
      ? 'ما قدرنا نجيب المقطع، دوس «اسمع» مرة ثانية'
      : player.held
        ? 'ساكت لين يخلص الصوت الثاني (بصمة، فيديو، مكالمة…)'
        : player.loading
          ? 'يحمّل المقطع…'
          : null;

  const run = async (f: () => Promise<void>, failMsg: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await f();
    } catch (e) {
      console.warn('[radio]', e);
      setMsg(failMsg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <FloorSheet title="الراديو · شغال الآن" subtitle="اللي تحطه يسمعه الربع كلهم بنفس اللحظة" icon="📻" onClose={onClose}>
      <div className="max-h-[68dvh] space-y-4 overflow-y-auto overscroll-contain pb-1">
        {/* On air */}
        <div className="space-y-3 rounded-2xl border border-[#D4AF37]/30 bg-gradient-to-b from-[#3a2413] to-[#24160c] p-3.5">
          {now ? (
            <>
              <RadioMarquee text={now.title} running={onAir} className="text-[17px] font-extrabold text-[#FFE6B0]" />
              <AddedBy uid={now.addedBy} prefix="حطّه " />
              <div>
                <div className="h-1.5 overflow-hidden rounded-full bg-[#D4AF37]/15">
                  <div
                    className="h-full rounded-full bg-gradient-to-l from-[#F2B552] to-[#FFD98A]"
                    style={{ width: `${(pos / now.durationSec) * 100}%`, transition: 'width 0.5s linear' }}
                  />
                </div>
                <div className="mt-1 flex justify-between text-[11.5px] tabular-nums text-[#B9A590]">
                  <span>{clipTime(pos)}</span>
                  <span>{clipTime(now.durationSec)}</span>
                </div>
              </div>
            </>
          ) : (
            <p className="py-2 text-center text-[14px] text-[#B9A590]">الراديو ساكت، حط مقطع وخلّ الديوانية تسمع 🎶</p>
          )}

          <button
            type="button"
            onClick={() => radio.listen(!player.on)}
            className={`flex h-14 w-full items-center justify-center gap-2 rounded-2xl text-[17px] font-extrabold transition-colors ${
              player.on ? 'border border-[#D4AF37]/40 bg-[#D4AF37]/12 text-[#F3D98B]' : 'bg-[#D4AF37] text-[#1E130C]'
            }`}
          >
            {player.on ? (
              <>
                <SpeakerSimpleSlash weight="fill" className="h-6 w-6" /> سكّت 🔇
              </>
            ) : (
              <>
                <SpeakerSimpleHigh weight="fill" className="h-6 w-6" /> اسمع 🔊
              </>
            )}
          </button>
          {status && <p className="text-center text-[12.5px] text-[#E8C98B]">{status}</p>}

          <label className="flex items-center gap-2.5" dir="ltr">
            <SpeakerLow weight="fill" className="h-5 w-5 shrink-0 text-[#B9A590]" />
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={radio.volume}
              onChange={(e) => radio.setVolume(Number(e.target.value))}
              aria-label="الصوت"
              className="h-6 w-full accent-[#D4AF37]"
            />
            <SpeakerHigh weight="fill" className="h-5 w-5 shrink-0 text-[#B9A590]" />
          </label>

          {radio.isAdmin && now && (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void run(radio.skip, 'ما قدرنا نتخطّى، جرّب مرة ثانية')}
                className="flex h-11 items-center justify-center gap-1.5 rounded-xl border border-[#D4AF37]/30 text-[13.5px] font-bold text-[#F3D98B] disabled:opacity-50"
              >
                <SkipForward weight="fill" className="h-4 w-4" /> تخطّى
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => (confirmStop ? void run(radio.stop, 'ما قدرنا نوقّفه، جرّب مرة ثانية').then(() => setConfirmStop(false)) : setConfirmStop(true))}
                className={`flex h-11 items-center justify-center gap-1.5 rounded-xl text-[13.5px] font-bold disabled:opacity-50 ${
                  confirmStop ? 'bg-[#8E1B1B] text-white' : 'border border-[#E5484D]/40 text-[#FF9C9C]'
                }`}
              >
                <Stop weight="fill" className="h-4 w-4" /> {confirmStop ? 'أكيد؟ وقّف' : 'وقّف الراديو'}
              </button>
            </div>
          )}
        </div>

        {/* Queue */}
        <div>
          <h4 className="mb-2 flex items-center justify-between text-[14px] font-extrabold text-[#F3D98B]">
            <span>بعده بالطابور</span>
            <span className="text-[12px] font-bold tabular-nums text-[#8a7866]">
              {toArabicDigits(queue.length)}/{toArabicDigits(RADIO_QUEUE_MAX)}
            </span>
          </h4>
          {queue.length === 0 ? (
            <p className="rounded-xl bg-black/20 py-3 text-center text-[13px] text-[#8a7866]">ما فيه شي بالطابور</p>
          ) : (
            <ol className="space-y-1.5">
              {queue.slice(0, RADIO_QUEUE_MAX).map((q, i) => {
                const canDelete = q.addedBy === radio.currentUid || radio.isAdmin;
                return (
                  <li key={q.id} className="flex items-center gap-2.5 rounded-xl bg-black/25 px-2.5 py-2">
                    <span className="w-5 shrink-0 text-center text-[13px] font-extrabold tabular-nums text-[#D4AF37]">
                      {toArabicDigits(i + 1)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[14px] font-bold text-[#F7EFE4]">{q.title}</p>
                      <AddedBy uid={q.addedBy} size={18} />
                    </div>
                    <span className="shrink-0 text-[12px] tabular-nums text-[#B9A590]">{clipTime(q.durationSec)}</span>
                    {canDelete && (
                      <button
                        type="button"
                        disabled={busy}
                        aria-label={`شيل ${q.title}`}
                        onClick={() => void run(() => radio.removeClip(q), 'ما قدرنا نشيله، جرّب مرة ثانية')}
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[#FF9C9C] disabled:opacity-50"
                      >
                        <Trash className="h-4.5 w-4.5" />
                      </button>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </div>

        {/* Add a clip */}
        {adding ? (
          <AddClip onDone={() => setAdding(false)} />
        ) : (
          <button
            type="button"
            disabled={radio.queueFull}
            onClick={() => setAdding(true)}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-[#D4AF37]/50 text-[15px] font-extrabold text-[#F3D98B] disabled:opacity-45"
          >
            <Plus weight="bold" className="h-5 w-5" />
            {radio.queueFull ? 'الطابور مليان' : 'حط مقطع'}
          </button>
        )}
        {msg && <p className="text-center text-[13px] font-bold text-[#FF9C9C]">{msg}</p>}
      </div>
    </FloorSheet>
  );
};
