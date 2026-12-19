import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Crop, GridFour, Plus, Trash, X } from '@phosphor-icons/react';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { db } from '../firebaseConfig';
import type { Member } from '../types/diwaniya';
import { SheetPortal } from './SheetPortal';
import { ImageGallery, type GalleryItem } from './ImageGallery';
import { createSafeId, deleteMediaAsset, fetchMediaDataUrl, prepareChatImage, uploadMediaAsset } from '../utils/media';
import { MEMORIES_SEEN_KEY, announceMemory } from './memoryWallStore';
import { DEFAULT_FOCUS, MAT_COLOR, detectFocus, photoStyle, type MemoryFocus } from './memoryFocus';

/**
 * جدار الذكريات (١٩ ديسمبر، عزيز): ينفتح من البرواز اليمين بالديوانية.
 * صورة الجدار `public/diwaniya/memories.webp` (تصميم عزيز بـ ChatGPT، خففنا البرتقالي بالكود) وفيها ٩ براويز
 * مقاسة من الصورة (٨٥٢×١٨٤٧). الأحدث بالبرواز الكبير فوق، والجديد يدف القديم: اللي يطلع من التاسع
 * ينتقل للجدار الثاني. Firestore: `memories` (كتابة وحدة لكل صورة، وقراءة ٩ لكل جدار). الصور على R2.
 */

const W = 852;
const H = 1847;
/** البراويز بالترتيب: الكبير فوق، وبعدين يمين ويسار فوق، والصف الثاني، والثالث (داخل البرواز بالبكسل) */
const FRAMES: [number, number, number, number][] = [
  [261, 383, 326, 229],
  [678, 441, 128, 156],
  [46, 441, 130, 156],
  [627, 972, 159, 259],
  [336, 988, 181, 201],
  [64, 935, 168, 285],
  [598, 1329, 176, 188],
  [366, 1384, 124, 128],
  [79, 1329, 177, 189],
];
const PER = FRAMES.length;
const frameAspect = (i: number) => FRAMES[i][2] / FRAMES[i][3];
/** المعاينة: الكبير، والطويل، والمربع */
const PREVIEW = [0, 5, 7];
const REACTIONS = ['❤️', '😂', '🔥', '👏'];

export interface Memory {
  id: string;
  uid: string;
  name: string;
  mediaId: string;
  w: number;
  h: number;
  caption: string;
  takenAt: number;
  createdAt: number;
  reactions: Record<string, string>;
  fx: number;
  fy: number;
  fit: 'cover' | 'contain';
}

const toMemory = (d: QueryDocumentSnapshot): Memory => {
  const x = d.data() as Record<string, unknown>;
  const ts = x.createdAt as { toMillis?: () => number } | null;
  return {
    id: d.id,
    uid: String(x.uid || ''),
    name: String(x.name || ''),
    mediaId: String(x.mediaId || ''),
    w: Number(x.w) || 1,
    h: Number(x.h) || 1,
    caption: String(x.caption || ''),
    takenAt: Number(x.takenAt) || 0,
    createdAt: ts && typeof ts.toMillis === 'function' ? ts.toMillis() : Date.now(),
    reactions: (x.reactions as Record<string, string>) || {},
    fx: typeof x.fx === 'number' ? x.fx : 0.5,
    fy: typeof x.fy === 'number' ? x.fy : 0.5,
    fit: x.fit === 'contain' ? 'contain' : 'cover',
  };
};

const toAr = (n: number) => n.toLocaleString('ar-SA');
const dateLabel = (ms: number) => (ms ? new Date(ms).toLocaleDateString('ar-SA-u-ca-gregory', { day: 'numeric', month: 'long', year: 'numeric' }) : '');
const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** الصورة من R2 (مع الذاكرة اللي بالجوال) */
function useMediaSrc(mediaId: string | null): string | null {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!mediaId) return;
    let alive = true;
    void fetchMediaDataUrl(mediaId)
      .then((u) => {
        if (alive) setSrc(u);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [mediaId]);
  return src;
}

const FramePhoto: React.FC<{ m: Memory; aspect: number; onOpen: () => void }> = ({ m, aspect, onOpen }) => {
  const src = useMediaSrc(m.mediaId);
  const count = Object.keys(m.reactions).length;
  return (
    <button type="button" onClick={onOpen} className="mem-in relative block h-full w-full overflow-hidden bg-[#2A1F16]" aria-label={m.caption || `ذكرى من ${m.name}`}>
      {src ? <img src={src} alt="" className="h-full w-full" style={photoStyle(m.w / m.h, aspect, m)} draggable={false} /> : <div className="h-full w-full animate-pulse bg-[#3A2C20]" />}
      {count > 0 && <span className="absolute bottom-0.5 left-0.5 rounded-full bg-black/60 px-1.5 text-[10px] font-bold leading-[16px] text-white">❤️ {toAr(count)}</span>}
    </button>
  );
};

const Thumb: React.FC<{ m: Memory; onOpen: () => void }> = ({ m, onOpen }) => {
  const src = useMediaSrc(m.mediaId);
  return (
    <button type="button" onClick={onOpen} className="relative aspect-square overflow-hidden rounded-xl bg-[#2A1F16]">
      {src ? <img src={src} alt="" className="h-full w-full" style={photoStyle(m.w / m.h, 1, m)} /> : <div className="h-full w-full animate-pulse bg-[#3A2C20]" />}
      {m.caption && <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/80 to-transparent px-1.5 pb-1 pt-3 text-right text-[10.5px] font-bold text-white">{m.caption}</span>}
    </button>
  );
};

/**
 * ضبط الصورة: الصورة كاملة وعليها دائرة تسحبها على الوجوه، وتحتها معاينة بثلاث براويز (الكبير والطويل والمربع)،
 * و«مليانة / كاملة». النقطة اللي تنحفظ تنفع لكل البراويز لأن الصورة تتنقل بينها.
 */
const FocusEditor: React.FC<{
  src: string;
  aspect: number;
  value: MemoryFocus;
  onChange: (v: MemoryFocus) => void;
  auto: 'busy' | 'done' | 'none' | null;
  onAuto: () => void;
}> = ({ src, aspect, value, onChange, auto, onAuto }) => {
  const box = useRef<HTMLDivElement | null>(null);
  const dragging = useRef(false);
  const setFrom = (e: React.PointerEvent) => {
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    const fx = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    const fy = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
    onChange({ ...value, fx, fy, fit: 'cover' });
  };
  const cover = value.fit === 'cover';
  return (
    <div className="mb-3">
      <div className="mx-auto flex max-h-[30vh] justify-center" style={{ aspectRatio: `${aspect}` }}>
        <div
          ref={box}
          className="relative h-full max-h-[30vh] touch-none select-none overflow-hidden rounded-xl"
          style={{ aspectRatio: `${aspect}`, maxWidth: '100%' }}
          onPointerDown={(e) => {
            dragging.current = true;
            (e.target as Element).setPointerCapture?.(e.pointerId);
            setFrom(e);
          }}
          onPointerMove={(e) => dragging.current && setFrom(e)}
          onPointerUp={() => (dragging.current = false)}
          onPointerCancel={() => (dragging.current = false)}
        >
          <img src={src} alt="" className="h-full w-full object-contain" draggable={false} />
          {cover && (
            <span
              className="pointer-events-none absolute h-12 w-12 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-[#F3D98B] shadow-[0_0_0_2px_rgba(0,0,0,.55),0_0_14px_rgba(243,217,139,.7)]"
              style={{ left: `${value.fx * 100}%`, top: `${value.fy * 100}%` }}
            >
              <span className="absolute left-1/2 top-1/2 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#F3D98B]" />
            </span>
          )}
        </div>
      </div>
      <p className="mt-1.5 text-center text-[11.5px] text-[#B9A590]">
        {cover ? 'حط الدائرة على الوجوه، وشوف تحت كيف بتطلع بكل برواز' : 'الصورة بتطلع كاملة على ورق البرواز'}
      </p>
      <div className="mt-2 flex items-end justify-center gap-2.5" dir="ltr">
        {PREVIEW.map((i) => {
          const a = frameAspect(i);
          return (
            <div key={i} className="overflow-hidden rounded-md border-[3px] border-[#5A3A22] bg-[#2A1F16] shadow" style={{ height: 74, width: Math.round(74 * a) }}>
              <img src={src} alt="" className="h-full w-full" style={photoStyle(aspect, a, value)} draggable={false} />
            </div>
          );
        })}
      </div>
      <div className="mt-2.5 flex flex-wrap items-center justify-center gap-1.5">
        <button type="button" onClick={() => onChange({ ...value, fit: 'cover' })} className={`rounded-full px-3 py-1.5 text-[12px] font-bold ${cover ? 'bg-[#D4AF37] text-[#1A1206]' : 'bg-white/10'}`}>
          مليانة
        </button>
        <button type="button" onClick={() => onChange({ ...value, fit: 'contain' })} className={`rounded-full px-3 py-1.5 text-[12px] font-bold ${!cover ? 'bg-[#D4AF37] text-[#1A1206]' : 'bg-white/10'}`} style={!cover ? undefined : { boxShadow: `inset 0 0 0 1px ${MAT_COLOR}55` }}>
          كاملة
        </button>
        <button type="button" disabled={auto === 'busy'} onClick={onAuto} className="rounded-full bg-white/10 px-3 py-1.5 text-[12px] font-bold disabled:opacity-60">
          {auto === 'busy' ? 'أدوّر الوجوه…' : auto === 'none' ? 'ما لقيت وجوه، حطها بإيدك' : '✨ على الوجوه'}
        </button>
      </div>
    </div>
  );
};

export const MemoryWall: React.FC<{
  currentUid: string;
  currentMember: Member | null;
  isAdmin: boolean;
  members: Member[];
  onClose: () => void;
}> = ({ currentUid, currentMember, isAdmin, members, onClose }) => {
  const [page, setPage] = useState(0);
  const [first, setFirst] = useState<Memory[] | null>(null);
  const firstDocs = useRef<QueryDocumentSnapshot[]>([]);
  /** الجدران القديمة: كل جدار وآخر مستند فيه (عشان اللي بعده) */
  const [older, setOlder] = useState<Record<number, { list: Memory[]; last: QueryDocumentSnapshot | null }>>({});
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [viewer, setViewer] = useState<{ list: Memory[]; index: number } | null>(null);
  const [all, setAll] = useState<Memory[] | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [draft, setDraft] = useState<{ dataUrl: string; mimeType: string; width: number; height: number } | null>(null);
  const [caption, setCaption] = useState('');
  const [date, setDate] = useState(todayIso());
  const [busy, setBusy] = useState<number | null>(null);
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const [focus, setFocus] = useState<MemoryFocus>(DEFAULT_FOCUS);
  const [auto, setAuto] = useState<'busy' | 'done' | 'none' | null>(null);
  /** يدّل إن العضو حرّك الدائرة بنفسه (فاللقط التلقائي ما يغطي عليه) */
  const touched = useRef(false);
  const autoRun = useRef(0);
  /** ضبط صورة متعلقة (صاحبها أو المشرف) */
  const [adjust, setAdjust] = useState<{ m: Memory; src: string } | null>(null);
  const [adjustBusy, setAdjustBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const [entered, setEntered] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => setEntered(true), 20);
    return () => window.clearTimeout(t);
  }, []);

  // الجدار الأول حي: أي ذكرى جديدة تطلع على طول (قراءة ٩)
  useEffect(() => {
    const q = query(collection(db, 'memories'), orderBy('createdAt', 'desc'), limit(PER));
    return onSnapshot(
      q,
      (snap) => {
        firstDocs.current = snap.docs;
        const list = snap.docs.map(toMemory);
        setFirst(list);
        setOlder({}); // اللي بعده تغيّر (الجديد دف القديم)
        try {
          if (list[0]) localStorage.setItem(MEMORIES_SEEN_KEY, String(list[0].createdAt));
        } catch {
          /* ignore */
        }
      },
      () => setFirst([])
    );
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 2600);
    return () => window.clearTimeout(t);
  }, [toast]);

  const lastOf = (p: number): QueryDocumentSnapshot | null => (p === 0 ? firstDocs.current[firstDocs.current.length - 1] ?? null : older[p]?.last ?? null);
  const listOf = (p: number): Memory[] | null => (p === 0 ? first : older[p]?.list ?? null);
  const current = listOf(page);
  const hasNext = !!current && current.length === PER;

  const goTo = async (p: number) => {
    if (p < 0) return;
    if (p === 0 || older[p]) {
      setPage(p);
      return;
    }
    const after = lastOf(p - 1);
    if (!after) return;
    setLoading(true);
    try {
      const snap = await getDocs(query(collection(db, 'memories'), orderBy('createdAt', 'desc'), startAfter(after), limit(PER)));
      if (!snap.docs.length) {
        setToast('هذا آخر جدار');
        return;
      }
      setOlder((o) => ({ ...o, [p]: { list: snap.docs.map(toMemory), last: snap.docs[snap.docs.length - 1] } }));
      setPage(p);
    } catch {
      setToast('ما قدرنا نجيب الجدار، جرّب بعد شوي');
    } finally {
      setLoading(false);
    }
  };

  const openAll = async () => {
    setShowAll(true);
    if (all) return;
    try {
      const snap = await getDocs(query(collection(db, 'memories'), orderBy('createdAt', 'desc'), limit(60)));
      setAll(snap.docs.map(toMemory));
    } catch {
      setAll([]);
      setToast('ما قدرنا نجيب الذكريات');
    }
  };

  /* ---------- إضافة ذكرى ---------- */
  const pick = () => fileRef.current?.click();
  const onFile = async (f: File | undefined) => {
    if (!f) return;
    try {
      const prepared = await prepareChatImage(f, { maxDimension: 1600 });
      setDraft(prepared);
      setCaption('');
      setDate(todayIso());
      setFocus(DEFAULT_FOCUS);
      touched.current = false;
      void runAuto(prepared.dataUrl, false);
    } catch (e) {
      setToast(e instanceof Error ? e.message : 'ما قدرنا نفتح الصورة');
    }
  };
  /** يلقط الوجوه ويحط الدائرة عليها (لو العضو ما حرّكها، أو ضغط الزر) */
  const runAuto = async (src: string, force: boolean) => {
    const run = ++autoRun.current;
    setAuto('busy');
    const r = await detectFocus(src);
    if (run !== autoRun.current) return;
    setAuto(r ? 'done' : 'none');
    if (r && (force || !touched.current)) setFocus((f) => ({ ...f, fx: r.fx, fy: r.fy, fit: 'cover' }));
  };
  const changeFocus = (v: MemoryFocus) => {
    touched.current = true;
    setFocus(v);
  };
  const cleanFocus = (f: MemoryFocus): MemoryFocus => ({
    fx: Math.round(Math.min(1, Math.max(0, f.fx)) * 1000) / 1000,
    fy: Math.round(Math.min(1, Math.max(0, f.fy)) * 1000) / 1000,
    fit: f.fit === 'contain' ? 'contain' : 'cover',
  });
  const openAdjust = async (m: Memory) => {
    try {
      const src = await fetchMediaDataUrl(m.mediaId);
      if (!src) throw new Error('no src');
      setFocus({ fx: m.fx, fy: m.fy, fit: m.fit });
      touched.current = true;
      setAuto(null);
      setViewer(null);
      setConfirmDel(null);
      setAdjust({ m, src });
    } catch {
      setToast('ما قدرنا نفتح الصورة');
    }
  };
  const saveAdjust = async () => {
    if (!adjust || adjustBusy) return;
    setAdjustBusy(true);
    const f = cleanFocus(focus);
    try {
      await updateDoc(doc(db, 'memories', adjust.m.id), f);
      const upd = (x: Memory) => (x.id === adjust.m.id ? { ...x, ...f } : x);
      setOlder((o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { ...v, list: v.list.map(upd) }])));
      setAll((a) => (a ? a.map(upd) : a));
      setAdjust(null);
      setToast('انضبطت الصورة 👌');
    } catch {
      setToast('ما انحفظ الضبط');
    } finally {
      setAdjustBusy(false);
    }
  };

  const save = async () => {
    if (!draft || busy !== null) return;
    setBusy(0);
    try {
      const mediaId = await uploadMediaAsset({
        ownerUid: currentUid,
        kind: 'chat_image',
        mimeType: draft.mimeType,
        dataUrl: draft.dataUrl,
        onProgress: (f) => setBusy(f),
      });
      const t = date ? new Date(`${date}T12:00:00`).getTime() : Date.now();
      const memId = createSafeId('mem');
      await setDoc(doc(db, 'memories', memId), {
        uid: currentUid,
        name: (currentMember?.displayName || 'واحد من الربع').slice(0, 40),
        mediaId,
        w: Math.max(1, Math.min(4096, Math.round(draft.width))),
        h: Math.max(1, Math.min(4096, Math.round(draft.height))),
        caption: caption.trim().slice(0, 80),
        takenAt: Number.isFinite(t) && t > 0 ? Math.round(t) : Date.now(),
        ...cleanFocus(focus),
        createdAt: serverTimestamp(),
      });
      void announceMemory(memId);
      setDraft(null);
      setPage(0);
      setAll(null);
      setToast('انحطت الذكرى على الجدار 🖼️');
    } catch {
      setToast('ما انرفعت الصورة، جرّب مرة ثانية');
    } finally {
      setBusy(null);
    }
  };

  /* ---------- التفاعل والحذف ---------- */
  const react = async (m: Memory, e: string) => {
    const mine = m.reactions[currentUid];
    try {
      await updateDoc(doc(db, 'memories', m.id), { [`reactions.${currentUid}`]: mine === e ? deleteField() : e });
      const upd = (x: Memory) => {
        if (x.id !== m.id) return x;
        const r = { ...x.reactions };
        if (mine === e) delete r[currentUid];
        else r[currentUid] = e;
        return { ...x, reactions: r };
      };
      setOlder((o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { ...v, list: v.list.map(upd) }])));
      setAll((a) => (a ? a.map(upd) : a));
      setViewer((v) => (v ? { ...v, list: v.list.map(upd) } : v));
    } catch {
      setToast('ما انحفظ التفاعل');
    }
  };
  const remove = async (m: Memory, close: () => void) => {
    try {
      await deleteDoc(doc(db, 'memories', m.id));
      void deleteMediaAsset(m.mediaId).catch(() => undefined);
      setAll((a) => (a ? a.filter((x) => x.id !== m.id) : a));
      setOlder({});
      setConfirmDel(null);
      close();
      setToast('انشالت الذكرى');
    } catch {
      setToast('ما قدرنا نحذفها');
    }
  };

  const galleryItems = useMemo<GalleryItem[]>(
    () =>
      (viewer?.list ?? []).map((m) => ({
        msgId: m.id,
        mediaId: m.mediaId,
        senderName: members.find((x) => x.uid === m.uid)?.displayName || m.name,
        timeLabel: [m.caption, dateLabel(m.takenAt)].filter(Boolean).join(' · '),
        fileBaseName: `ذكرى-${m.id}`,
      })),
    [viewer, members]
  );

  // السحب: يمين = الجدار الأقدم، يسار = الأحدث
  const onTouchStart = (e: React.TouchEvent) => {
    touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    const t = touch.current;
    touch.current = null;
    if (!t) return;
    const dx = e.changedTouches[0].clientX - t.x;
    const dy = e.changedTouches[0].clientY - t.y;
    if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
    if (dx > 0 && hasNext) void goTo(page + 1);
    else if (dx < 0 && page > 0) void goTo(page - 1);
  };

  return (
    <SheetPortal>
      <div
        dir="rtl"
        className="fixed inset-0 z-[90] flex flex-col bg-[#120C08] text-[#F7EBD3]"
        style={{ opacity: entered ? 1 : 0, transition: 'opacity .22s ease' }}
      >
        <style>{`
          @keyframes mem-in { from { opacity: 0; transform: scale(.92) } to { opacity: 1; transform: none } }
          .mem-in { animation: mem-in .35s cubic-bezier(.2,.8,.3,1) both }
        `}</style>
        {/* فوق */}
        <div className="relative z-10 flex items-center gap-2 px-3 pb-2" style={{ paddingTop: 'max(10px, env(safe-area-inset-top))' }}>
          <button type="button" onClick={onClose} className="rounded-full bg-white/10 p-2" aria-label="سكّر">
            <X weight="bold" className="h-5 w-5" />
          </button>
          <div className="min-w-0 flex-1 text-center">
            <div className="text-[16px] font-black text-[#F3D98B]">جدار الذكريات</div>
            <div className="text-[11px] text-white/60">{page === 0 ? 'آخر الذكريات' : `جدار ${toAr(page + 1)}`}</div>
          </div>
          <button type="button" onClick={openAll} className="rounded-full bg-white/10 p-2" aria-label="كل الذكريات">
            <GridFour weight="bold" className="h-5 w-5" />
          </button>
          <button type="button" onClick={pick} className="flex items-center gap-1 rounded-full bg-[#D4AF37] px-3 py-2 text-[13px] font-black text-[#1A1206]">
            <Plus weight="bold" className="h-4 w-4" /> أضف
          </button>
        </div>

        {/* الجدار */}
        <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
          <div className="relative" style={{ height: '100%', aspectRatio: `${W} / ${H}`, maxWidth: '100%' }}>
            <img src="/diwaniya/memories.webp" alt="" className="absolute inset-0 h-full w-full select-none" draggable={false} />
            {FRAMES.map(([x, y, w, h], i) => {
              const m = current?.[i];
              return (
                <div
                  key={`${page}-${i}`}
                  className="absolute"
                  style={{ left: `${((x - 1) / W) * 100}%`, top: `${((y - 1) / H) * 100}%`, width: `${((w + 2) / W) * 100}%`, height: `${((h + 2) / H) * 100}%` }}
                >
                  {m ? (
                    <FramePhoto key={m.id} m={m} aspect={frameAspect(i)} onOpen={() => setViewer({ list: current!, index: i })} />
                  ) : current ? (
                    <button type="button" onClick={pick} className="flex h-full w-full flex-col items-center justify-center gap-0.5 text-[#8A7458] active:bg-black/5" aria-label="أضف ذكرى">
                      <Plus weight="bold" className="h-5 w-5" />
                      {w > 140 && <span className="text-[10px] font-bold">أضف ذكرى</span>}
                    </button>
                  ) : (
                    <div className="h-full w-full animate-pulse bg-black/5" />
                  )}
                </div>
              );
            })}
            {first && first.length === 0 && (
              <div className="absolute inset-x-6 top-[90.5%] rounded-2xl bg-black/70 px-3 py-2 text-center text-[12.5px] font-bold">
                الجدار فاضي… اضغط أي برواز وحط أول ذكرى للديوانية 📸
              </div>
            )}
          </div>
        </div>

        {/* تحت: الجدران */}
        <div className="relative z-10 flex items-center justify-center gap-4 px-3 pt-2" style={{ paddingBottom: 'max(10px, env(safe-area-inset-bottom))' }}>
          <button type="button" disabled={page === 0 || loading} onClick={() => void goTo(page - 1)} className="flex items-center gap-1 rounded-full bg-white/10 px-3 py-2 text-[12.5px] font-bold disabled:opacity-30">
            <ArrowRight weight="bold" className="h-4 w-4" /> الأحدث
          </button>
          <span className="text-[12px] font-black text-[#F3D98B]">{toAr(page + 1)}</span>
          <button type="button" disabled={!hasNext || loading} onClick={() => void goTo(page + 1)} className="flex items-center gap-1 rounded-full bg-white/10 px-3 py-2 text-[12.5px] font-bold disabled:opacity-30">
            {loading ? '…' : 'الأقدم'} <ArrowLeft weight="bold" className="h-4 w-4" />
          </button>
        </div>

        <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => {
          void onFile(e.target.files?.[0]);
          e.target.value = '';
        }} />

        {toast && (
          <div className="pointer-events-none absolute inset-x-0 top-[18%] z-[95] flex justify-center">
            <div className="rounded-2xl bg-black/85 px-4 py-2 text-[13px] font-bold">{toast}</div>
          </div>
        )}

        {/* إضافة ذكرى */}
        {draft && (
          <div className="absolute inset-0 z-[96] flex items-end justify-center bg-black/60" onClick={() => busy === null && setDraft(null)}>
            <div className="max-h-[94%] w-full max-w-md overflow-y-auto rounded-t-3xl border-t border-[#D4AF37]/40 bg-[#1B1410] p-4" style={{ paddingBottom: 'max(16px, env(safe-area-inset-bottom))' }} onClick={(e) => e.stopPropagation()}>
              <div className="mb-3 text-center text-base font-black text-[#F3D98B]">ذكرى جديدة 🖼️</div>
              <FocusEditor src={draft.dataUrl} aspect={draft.width / draft.height} value={focus} onChange={changeFocus} auto={auto} onAuto={() => void runAuto(draft.dataUrl, true)} />
              <input
                value={caption}
                onChange={(e) => setCaption(e.target.value.slice(0, 80))}
                placeholder="كلمة عن الذكرى (طلعة البر، عرس فلان…)"
                maxLength={80}
                className="mb-2 w-full rounded-xl border border-[#D4AF37]/30 bg-black/40 px-3 py-2.5 text-[14px] text-[#F7EBD3] outline-none"
              />
              <label className="mb-3 flex items-center gap-2 text-[13px] font-bold text-[#B9A590]">
                التاريخ
                <input type="date" value={date} max={todayIso()} onChange={(e) => setDate(e.target.value)} className="flex-1 rounded-xl border border-[#D4AF37]/30 bg-black/40 px-3 py-2 text-[14px] text-[#F7EBD3]" />
              </label>
              <div className="flex gap-2">
                <button type="button" disabled={busy !== null} onClick={() => void save()} className="flex-1 rounded-full bg-[#D4AF37] py-2.5 font-black text-[#1A1206] disabled:opacity-60">
                  {busy !== null ? `يرفع… ${toAr(Math.round(busy * 100))}٪` : 'علّقها على الجدار'}
                </button>
                <button type="button" disabled={busy !== null} onClick={() => setDraft(null)} className="rounded-full bg-white/10 px-5 py-2.5 font-bold disabled:opacity-40">
                  إلغاء
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ضبط صورة متعلقة */}
        {adjust && (
          <div className="absolute inset-0 z-[96] flex items-end justify-center bg-black/60" onClick={() => !adjustBusy && setAdjust(null)}>
            <div className="max-h-[94%] w-full max-w-md overflow-y-auto rounded-t-3xl border-t border-[#D4AF37]/40 bg-[#1B1410] p-4" style={{ paddingBottom: 'max(16px, env(safe-area-inset-bottom))' }} onClick={(e) => e.stopPropagation()}>
              <div className="mb-3 text-center text-base font-black text-[#F3D98B]">اضبط الصورة</div>
              <FocusEditor
                src={adjust.src}
                aspect={adjust.m.w / adjust.m.h}
                value={focus}
                onChange={changeFocus}
                auto={auto}
                onAuto={() => void runAuto(adjust.src, true)}
              />
              <div className="flex gap-2">
                <button type="button" disabled={adjustBusy} onClick={() => void saveAdjust()} className="flex-1 rounded-full bg-[#D4AF37] py-2.5 font-black text-[#1A1206] disabled:opacity-60">
                  {adjustBusy ? 'يحفظ…' : 'احفظ'}
                </button>
                <button type="button" disabled={adjustBusy} onClick={() => setAdjust(null)} className="rounded-full bg-white/10 px-5 py-2.5 font-bold disabled:opacity-40">
                  إلغاء
                </button>
              </div>
            </div>
          </div>
        )}

        {/* كل الذكريات */}
        {showAll && (
          <div className="absolute inset-0 z-[93] flex flex-col bg-[#120C08]">
            <div className="flex items-center gap-2 px-3 pb-2" style={{ paddingTop: 'max(10px, env(safe-area-inset-top))' }}>
              <button type="button" onClick={() => setShowAll(false)} className="rounded-full bg-white/10 p-2" aria-label="رجوع">
                <ArrowRight weight="bold" className="h-5 w-5" />
              </button>
              <div className="flex-1 text-center text-[16px] font-black text-[#F3D98B]">كل الذكريات</div>
              <span className="w-9" />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-6">
              {!all ? (
                <div className="py-10 text-center text-sm text-white/50">نجيب الذكريات…</div>
              ) : all.length === 0 ? (
                <div className="py-10 text-center text-sm text-white/50">ما فيه ذكريات للحين</div>
              ) : (
                <div className="grid grid-cols-3 gap-1.5">
                  {all.map((m, i) => (
                    <Thumb key={m.id} m={m} onOpen={() => setViewer({ list: all, index: i })} />
                  ))}
                </div>
              )}
              {all && all.length >= 60 && <p className="mt-3 text-center text-[11px] text-white/45">هذي آخر ٦٠ ذكرى، والأقدم بالجدران</p>}
            </div>
          </div>
        )}

        {viewer && (
          <ImageGallery
            items={galleryItems}
            startIndex={viewer.index}
            zIndex={95}
            onClose={() => {
              setViewer(null);
              setConfirmDel(null);
            }}
            onToast={setToast}
            extra={(item, close) => {
              const m = viewer.list.find((x) => x.id === item.msgId);
              if (!m) return null;
              const counts = REACTIONS.map((e) => ({ e, n: Object.values(m.reactions).filter((v) => v === e).length }));
              const mine = m.reactions[currentUid];
              const canDel = m.uid === currentUid || isAdmin;
              return (
                <div className="flex flex-wrap items-center justify-center gap-1.5 pb-1">
                  {toast && <div className="w-full pb-1 text-center text-[12.5px] font-bold text-[#F3D98B]">{toast}</div>}
                  {counts.map(({ e, n }) => (
                    <button
                      key={e}
                      type="button"
                      onClick={() => void react(m, e)}
                      className={`flex h-9 items-center gap-1 rounded-full px-3 text-[15px] ${mine === e ? 'bg-[#D4AF37]/35 ring-1 ring-[#D4AF37]' : 'bg-white/10'}`}
                    >
                      {e}
                      {n > 0 && <span className="text-[12px] font-bold text-white">{toAr(n)}</span>}
                    </button>
                  ))}
                  {canDel && (
                    <button type="button" onClick={() => void openAdjust(m)} className="flex h-9 items-center gap-1 rounded-full bg-white/10 px-3 text-[12.5px] font-bold text-white/85">
                      <Crop weight="bold" className="h-4 w-4" /> اضبط
                    </button>
                  )}
                  {canDel &&
                    (confirmDel === m.id ? (
                      <button type="button" onClick={() => void remove(m, close)} className="flex h-9 items-center gap-1 rounded-full bg-[#9C2B1C] px-3 text-[12.5px] font-black text-white">
                        <Trash weight="bold" className="h-4 w-4" /> متأكد؟ احذف
                      </button>
                    ) : (
                      <button type="button" onClick={() => setConfirmDel(m.id)} className="flex h-9 items-center gap-1 rounded-full bg-white/10 px-3 text-[12.5px] font-bold text-white/80" aria-label="احذف الذكرى">
                        <Trash weight="bold" className="h-4 w-4" />
                      </button>
                    ))}
                </div>
              );
            }}
          />
        )}
      </div>
    </SheetPortal>
  );
};

export default MemoryWall;
