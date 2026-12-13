import React from 'react';
import { ArrowClockwise, File as FileIcon, FilmStrip, Microphone, X } from '@phosphor-icons/react';
import { FaceCircle } from './FaceCircle';
import type { Member } from '../types/diwaniya';

/**
 * What people are doing in a chat right now, from the Hub (no Firebase):
 *   - others: one pill with their faces, «مشاري يكتب، وضاري يسجّل…», and for a photo or clip
 *     on its way a blurred preview with how far it got;
 *   - me: my own file going up as a bubble with a filling ring, ✕ to stop, «اضغط تعيد» if it failed.
 */

export type ActivityKind = 'type' | 'rec' | 'image' | 'video' | 'voice' | 'file';

export interface Activity {
  uid: string;
  name: string;
  act: ActivityKind;
  pct?: number;
  thumb?: string;
}

export interface OutgoingUpload {
  id: string;
  kind: 'image' | 'video' | 'voice' | 'file';
  /** A picture of it while it goes (the photo itself, a clip's frame). */
  preview?: string | null;
  name?: string;
  durationSec?: number;
  pct: number;
  status: 'up' | 'fail';
  cancel: () => void;
  retry?: () => void;
}

const toAr = (n: number) => Math.round(n).toLocaleString('ar-SA');

const VERB_MANY: Record<ActivityKind, string> = {
  type: 'يكتبون',
  rec: 'يسجّلون',
  image: 'يرسلون صور',
  video: 'يرسلون مقاطع',
  voice: 'يرسلون فويسات',
  file: 'يرسلون ملفات',
};

const VERB: Record<ActivityKind, string> = {
  type: 'يكتب',
  rec: 'يسجّل فويس',
  image: 'يرسل صورة',
  video: 'يرسل مقطع',
  voice: 'يرسل فويس',
  file: 'يرسل ملف',
};

/** A tiny, very soft copy of a photo or clip frame (≈1 KB) for the others' blurred preview. */
export async function tinyThumb(src: string | null | undefined): Promise<string | null> {
  if (!src) return null;
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('img'));
      img.src = src;
    });
    const w = 28;
    const h = Math.max(8, Math.round((img.naturalHeight / Math.max(1, img.naturalWidth)) * w));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = Math.min(48, h);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    const out = c.toDataURL('image/jpeg', 0.5);
    return out.length <= 4000 ? out : null;
  } catch {
    return null;
  }
}

/** The ring that fills as it goes. */
const Ring: React.FC<{ pct: number; size?: number }> = ({ pct, size = 44 }) => {
  const r = (size - 6) / 2;
  const c = 2 * Math.PI * r;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
      <circle cx={size / 2} cy={size / 2} r={r} fill="rgba(0,0,0,0.45)" stroke="rgba(255,255,255,0.18)" strokeWidth={3} />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="#D4AF37"
        strokeWidth={3}
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - Math.max(0.03, Math.min(1, pct / 100)))}
        style={{ transition: 'stroke-dashoffset 300ms ease-out' }}
      />
    </svg>
  );
};

/* ---------------------------- others ---------------------------- */

export const ActivityStrip: React.FC<{
  items: Activity[];
  memberByUid: Map<string, Member>;
  nameOf: (uid: string, fallback?: string) => string;
}> = ({ items, memberByUid, nameOf }) => {
  if (!items.length) return null;
  const withPreview = items.filter((a) => (a.act === 'image' || a.act === 'video') && a.thumb);
  const rest = items.filter((a) => !withPreview.includes(a));
  const first = (uid: string, name: string) => nameOf(uid, name).split(' ')[0];

  // «مشاري يكتب، وضاري يسجّل فويس…» — the same verb is said once: «مشاري وعيسى يكتبون…».
  const sentence = (() => {
    const byAct = new Map<ActivityKind, Activity[]>();
    for (const a of rest) byAct.set(a.act, [...(byAct.get(a.act) || []), a]);
    const parts: string[] = [];
    for (const [act, list] of byAct) {
      const names = list.map((a) => first(a.uid, a.name));
      const pct = list.length === 1 && act !== 'type' && act !== 'rec' && typeof list[0].pct === 'number' ? ` ${toAr(list[0].pct)}٪` : '';
      if (names.length === 1) parts.push(`${names[0]} ${VERB[act]}${pct}`);
      else if (names.length === 2) parts.push(`${names[0]} و${names[1]} ${VERB_MANY[act]}`);
      else parts.push(`${names[0]} و${toAr(names.length - 1)} ثانيين ${VERB_MANY[act]}`);
    }
    return parts.join('، و');
  })();
  const recording = rest.some((a) => a.act === 'rec');

  return (
    <div className="mt-2.5 space-y-2">
      {withPreview.map((a) => (
        <div key={`p-${a.uid}`} className="chat-fade-in flex justify-end">
          <div className="overflow-hidden rounded-[18px] rounded-bl-[6px] border border-[#D4AF37]/[0.13] bg-[#2B1D13] p-1">
            <div className="relative h-[150px] w-[200px] overflow-hidden rounded-[14px] bg-black/40">
              <img src={a.thumb} alt="" className="h-full w-full scale-110 object-cover blur-md" draggable={false} />
              <div className="absolute inset-0 flex items-center justify-center">
                <Ring pct={a.pct ?? 0} />
              </div>
            </div>
            <p className="px-2 pb-1 pt-1.5 text-[12px] text-[#B9A68A]">
              {first(a.uid, a.name)} {VERB[a.act]}… {typeof a.pct === 'number' ? `${toAr(a.pct)}٪` : ''}
            </p>
          </div>
        </div>
      ))}
      {rest.length > 0 && (
        <div className="chat-fade-in flex justify-end">
          <div className="inline-flex max-w-[85%] items-center gap-2 rounded-[18px] rounded-bl-[6px] border border-[#D4AF37]/[0.13] bg-[#2B1D13] px-2.5 py-1.5">
            <span className="flex shrink-0 -space-x-2 rtl:space-x-reverse">
              {rest.slice(0, 3).map((a) => {
                const m = memberByUid.get(a.uid);
                return (
                  <span key={a.uid} className="rounded-full ring-2 ring-[#2B1D13]">
                    <FaceCircle uid={a.uid} avatarKey={m?.avatarKey || 'svg:5'} name={m?.displayName || a.name} size={22} borderClass="border-0" />
                  </span>
                );
              })}
            </span>
            {recording ? (
              <Microphone weight="fill" className="h-4 w-4 shrink-0 animate-pulse text-[#E0645A]" />
            ) : (
              <span className="flex shrink-0 items-center gap-[3px]">
                {[0, 1, 2].map((i) => (
                  <span key={i} className="chat-typing-dot h-1.5 w-1.5 rounded-full bg-[#D4AF37]" style={{ animationDelay: `${i * 0.15}s` }} />
                ))}
              </span>
            )}
            <span className="truncate text-[12px] text-[#B9A68A]">{sentence}…</span>
          </div>
        </div>
      )}
    </div>
  );
};

/* ---------------------------- mine ---------------------------- */

export const OutgoingBubble: React.FC<{ up: OutgoingUpload }> = ({ up }) => {
  const failed = up.status === 'fail';
  const control = failed ? (
    <button
      type="button"
      onClick={up.retry}
      aria-label="أعد الإرسال"
      className="flex h-11 w-11 items-center justify-center rounded-full bg-black/55 ring-1 ring-red-300/60"
    >
      <ArrowClockwise weight="bold" className="h-5 w-5 text-red-200" />
    </button>
  ) : (
    <button type="button" onClick={up.cancel} aria-label="وقّف الإرسال" className="relative flex h-11 w-11 items-center justify-center">
      <span className="absolute inset-0">
        <Ring pct={up.pct} />
      </span>
      <X weight="bold" className="relative h-4 w-4 text-white" />
    </button>
  );
  const label = failed ? 'ما انرسل، اضغط تعيد' : `${toAr(up.pct)}٪`;

  return (
    <div className="chat-fade-in mt-2.5 flex justify-start">
      <div className="overflow-hidden rounded-[18px] rounded-br-[6px] bg-[#7A1F1F]/90 p-1">
        {up.kind === 'image' || up.kind === 'video' ? (
          <div className="relative h-[160px] w-[210px] overflow-hidden rounded-[14px] bg-black/40">
            {up.preview ? (
              <img src={up.preview} alt="" draggable={false} className="h-full w-full object-cover opacity-60" />
            ) : (
              <div className="flex h-full w-full items-center justify-center">
                <FilmStrip weight="duotone" className="h-10 w-10 text-white/30" />
              </div>
            )}
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5">
              {control}
              <span className="rounded-full bg-black/50 px-2 text-[11.5px] font-bold text-white">{label}</span>
            </div>
          </div>
        ) : (
          <div className="flex min-w-[200px] items-center gap-3 px-2 py-1.5">
            {control}
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-1.5 truncate text-[13.5px] font-bold text-[#F7EFE4]">
                {up.kind === 'voice' ? <Microphone weight="duotone" className="h-4 w-4 shrink-0" /> : <FileIcon weight="duotone" className="h-4 w-4 shrink-0" />}
                <span className="truncate">{up.kind === 'voice' ? `فويس ${up.durationSec ? `${Math.floor(up.durationSec / 60)}:${String(up.durationSec % 60).padStart(2, '0')}` : ''}` : up.name || 'ملف'}</span>
              </p>
              <p className={`text-[11.5px] ${failed ? 'font-bold text-red-200' : 'text-[#F1D9D0]/80'}`}>{label}</p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
