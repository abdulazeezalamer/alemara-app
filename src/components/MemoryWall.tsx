import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Crop, GridFour, Minus, Plus, Trash, X } from '@phosphor-icons/react';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { db } from '../firebaseConfig';
import type { Member } from '../types/diwaniya';
import { SheetPortal } from './SheetPortal';
import { ImageGallery, type GalleryItem } from './ImageGallery';
import { deleteMediaAsset, fetchMediaDataUrl, prepareChatImage, uploadMediaAsset } from '../utils/media';
import { MEMORIES_SEEN_KEY, announceMemory, takeMemoryTarget } from './memoryWallStore';
import { DEFAULT_FOCUS, MAT_COLOR, MAX_ZOOM, clampFocus, cropScale, detectFocus, photoStyle, type MemoryFocus } from './memoryFocus';

/**
 * جدار الذكريات (١٩ ديسمبر، عزيز): ينفتح من البرواز اليمين بالديوانية.
 * صورة الجدار `public/diwaniya/memories.webp` (تصميم عزيز بـ ChatGPT، خففنا البرتقالي بالكود) وفيها ٩ براويز
 * مقاسة من الصورة (٨٥٢×١٨٤٧). **كل صورة بالبرواز اللي اختاره صاحبها:** رقم الذكرى `s<slot>` (الجدار = slot÷٩،
 * والبرواز = الباقي)، فالبرواز ما ياخذ صورتين (القواعد). الجدار الرئيسي ينفتح دايم، ولما يتعبى ينفتح جدار جنبه.
 */

const W = 852;
const H = 1847;
/** البراويز (داخل البرواز بالبكسل). الرقم = مكانه بالجدار، و«أضف» تختار بهالترتيب */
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
const MAX_WALLS = 1000; // slot < ٩٠٠٠ (القواعد)
const frameAspect = (i: number) => FRAMES[i][2] / FRAMES[i][3];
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
  /** -1 = ذكرى قديمة قبل البراويز (تطلع بـ«كل الذكريات» بس) */
  slot: number;
  fx: number;
  fy: number;
  z: number;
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
    slot: typeof x.slot === 'number' ? x.slot : -1,
    fx: typeof x.fx === 'number' ? x.fx : 0.5,
    fy: typeof x.fy === 'number' ? x.fy : 0.5,
    z: typeof x.z === 'number' ? x.z : 1,
    fit: x.fit === 'contain' ? 'contain' : 'cover',
  };
};
const frameOf = (m: Memory) => (m.slot >= 0 ? m.slot % PER : 0);
const markSeen = () => {
  try {
    localStorage.setItem(MEMORIES_SEEN_KEY, String(Date.now()));
  } catch {
    /* ignore */
  }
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
      {src ? <img src={src} alt="" style={photoStyle(m.w / m.h, aspect, m)} draggable={false} /> : <div className="h-full w-full animate-pulse bg-[#3A2C20]" />}
      {count > 0 && <span className="absolute bottom-0.5 left-0.5 rounded-full bg-black/60 px-1.5 text-[10px] font-bold leading-[16px] text-white">❤️ {toAr(count)}</span>}
    </button>
  );
};

const Thumb: React.FC<{ m: Memory; onOpen: () => void }> = ({ m, onOpen }) => {
  const src = useMediaSrc(m.mediaId);
  return (
    <button type="button" onClick={onOpen} className="relative aspect-square overflow-hidden rounded-xl bg-[#2A1F16]">
      {src ? <img src={src} alt="" style={photoStyle(m.w / m.h, 1, m)} /> : <div className="h-full w-full animate-pulse bg-[#3A2C20]" />}
      {m.caption && <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/80 to-transparent px-1.5 pb-1 pt-3 text-right text-[10.5px] font-bold text-white">{m.caption}</span>}
    </button>
  );
};

/**
 * ضبط الصورة: نافذة بشكل البرواز اللي اخترته بالضبط (مع خشبه)، تسحب الصورة فيها وتكبّر وتصغّر بإصبعين
 * أو بالشريط. اللي تشوفه هنا هو اللي ينعلّق.
 */
const FrameEditor: React.FC<{
  src: string;
  imgAspect: number;
  frameAspect: number;
  value: MemoryFocus;
  onChange: (v: MemoryFocus) => void;
  auto: 'busy' | 'done' | 'none' | null;
  onAuto: () => void;
}> = ({ src, imgAspect, frameAspect: fa, value, onChange, auto, onAuto }) => {
  const box = useRef<HTMLDivElement | null>(null);
  const latest = useRef(value);
  latest.current = value;
  const pts = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; z: number } | null>(null);
  const set = (v: MemoryFocus) => onChange(clampFocus(imgAspect, fa, v));
  const cover = value.fit === 'cover';

  const dist = () => {
    const [a, b] = [...pts.current.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  const onDown = (e: React.PointerEvent) => {
    if (!cover) return;
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.current.size === 2) pinch.current = { d: dist(), z: latest.current.z };
  };
  const onMove = (e: React.PointerEvent) => {
    const prev = pts.current.get(e.pointerId);
    if (!prev || !cover) return;
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const v = latest.current;
    if (pts.current.size >= 2 && pinch.current) {
      const d = dist();
      if (pinch.current.d > 0) set({ ...v, z: Math.min(MAX_ZOOM, Math.max(1, (pinch.current.z * d) / pinch.current.d)) });
      return;
    }
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    const { sx, sy } = cropScale(imgAspect, fa, v.z);
    set({ ...v, fx: v.fx - (e.clientX - prev.x) / (sx * r.width), fy: v.fy - (e.clientY - prev.y) / (sy * r.height) });
  };
  const onUp = (e: React.PointerEvent) => {
    pts.current.delete(e.pointerId);
    if (pts.current.size < 2) pinch.current = null;
  };
  const zoomBy = (k: number) => set({ ...latest.current, fit: 'cover', z: Math.min(MAX_ZOOM, Math.max(1, latest.current.z * k)) });

  return (
    <div className="mb-3">
      <div className="flex justify-center">
        <div
          className="rounded-[4px] p-[9px] shadow-[0_6px_18px_rgba(0,0,0,.55)]"
          style={{ background: 'linear-gradient(135deg,#6B4426,#3E2614 45%,#7A5030 70%,#3A2312)' }}
        >
          <div
            ref={box}
            className="relative touch-none select-none overflow-hidden bg-[#2A1F16] shadow-[inset_0_0_0_2px_#C9A15A]"
            style={{ width: `min(74vw, ${Math.round(34 * fa)}vh, 340px)`, aspectRatio: `${fa}`, cursor: cover ? 'grab' : 'default' }}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            onWheel={(e) => cover && zoomBy(e.deltaY < 0 ? 1.08 : 1 / 1.08)}
          >
            <img src={src} alt="" style={photoStyle(imgAspect, fa, value)} draggable={false} className="pointer-events-none" />
            <span className="pointer-events-none absolute inset-0 shadow-[inset_0_0_0_2px_#C9A15A]" />
          </div>
        </div>
      </div>
      <p className="mt-2 text-center text-[11.5px] text-[#B9A590]">
        {cover ? 'اسحب الصورة، وكبّر وصغّر بإصبعين أو بالشريط. هذا شكلها بالبرواز بالضبط' : 'الصورة بتطلع كاملة على ورق البرواز'}
      </p>
      {cover && (
        <div className="mx-auto mt-2 flex max-w-[300px] items-center gap-2" dir="ltr">
          <button type="button" onClick={() => zoomBy(1 / 1.15)} className="rounded-full bg-white/10 p-1.5" aria-label="صغّر">
            <Minus weight="bold" className="h-4 w-4" />
          </button>
          <input
            type="range"
            min={1}
            max={MAX_ZOOM}
            step={0.01}
            value={value.z}
            onChange={(e) => set({ ...latest.current, z: Number(e.target.value) })}
            className="flex-1 accent-[#D4AF37]"
            aria-label="التكبير"
          />
          <button type="button" onClick={() => zoomBy(1.15)} className="rounded-full bg-white/10 p-1.5" aria-label="كبّر">
            <Plus weight="bold" className="h-4 w-4" />
          </button>
        </div>
      )}
      <div className="mt-2.5 flex flex-wrap items-center justify-center gap-1.5">
        <button type="button" onClick={() => set({ ...value, fit: 'cover' })} className={`rounded-full px-3 py-1.5 text-[12px] font-bold ${cover ? 'bg-[#D4AF37] text-[#1A1206]' : 'bg-white/10'}`}>
          مليانة
        </button>
        <button
          type="button"
          onClick={() => set({ ...value, fit: 'contain' })}
          className={`rounded-full px-3 py-1.5 text-[12px] font-bold ${!cover ? 'bg-[#D4AF37] text-[#1A1206]' : 'bg-white/10'}`}
          style={!cover ? undefined : { boxShadow: `inset 0 0 0 1px ${MAT_COLOR}55` }}
        >
          كاملة
        </button>
        <button type="button" disabled={auto === 'busy'} onClick={onAuto} className="rounded-full bg-white/10 px-3 py-1.5 text-[12px] font-bold disabled:opacity-60">
          {auto === 'busy' ? 'أدوّر الوجوه…' : auto === 'none' ? 'ما لقيت وجوه، حركها بإيدك' : '✨ على الوجوه'}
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
  /** الذكرى اللي جاي لها من زر رسالة البوت (نفتح جدارها ونكبّرها) */
  const [target] = useState(() => takeMemoryTarget());
  const targetSlot = target && /^s\d+$/.test(target) ? Number(target.slice(1)) : -1;
  const [wall, setWall] = useState(() => (targetSlot >= 0 ? Math.floor(targetSlot / PER) : 0));
  const [list, setList] = useState<Memory[] | null>(null);
  const [maxSlot, setMaxSlot] = useState(-1);
  const [toast, setToast] = useState<string | null>(null);
  const [viewer, setViewer] = useState<{ list: Memory[]; index: number } | null>(null);
  const [all, setAll] = useState<Memory[] | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [draft, setDraft] = useState<{ dataUrl: string; mimeType: string; width: number; height: number; slot: number } | null>(null);
  const [caption, setCaption] = useState('');
  const [date, setDate] = useState(todayIso());
  const [busy, setBusy] = useState<number | null>(null);
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const [focus, setFocus] = useState<MemoryFocus>(DEFAULT_FOCUS);
  const [auto, setAuto] = useState<'busy' | 'done' | 'none' | null>(null);
  /** العضو حرّك الصورة بنفسه (فاللقط التلقائي ما يغطي عليه) */
  const touched = useRef(false);
  const autoRun = useRef(0);
  /** ضبط صورة متعلقة (صاحبها أو المشرف) */
  const [adjust, setAdjust] = useState<{ m: Memory; src: string } | null>(null);
  const [adjustBusy, setAdjustBusy] = useState(false);
  const pendingSlot = useRef<number | null>(null);
  const openedTarget = useRef(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const [entered, setEntered] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => setEntered(true), 20);
    markSeen();
    return () => {
      window.clearTimeout(t);
      markSeen();
    };
  }, []);

  // الجدار اللي قدامك حي (قراءة ٩)
  useEffect(() => {
    setList(null);
    const q = query(collection(db, 'memories'), where('slot', '>=', wall * PER), where('slot', '<', wall * PER + PER), orderBy('slot'), limit(PER));
    return onSnapshot(
      q,
      (snap) => setList(snap.docs.map(toMemory)),
      () => setList([])
    );
  }, [wall]);
  // كم جدار فيه: آخر برواز انحط فيه شي (قراءة وحدة)
  useEffect(() => {
    const q = query(collection(db, 'memories'), orderBy('slot', 'desc'), limit(1));
    return onSnapshot(
      q,
      (snap) => {
        const d = snap.docs[0];
        const v = d ? (d.data() as { slot?: unknown }).slot : -1;
        setMaxSlot(typeof v === 'number' ? v : -1);
      },
      () => undefined
    );
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 2600);
    return () => window.clearTimeout(t);
  }, [toast]);

  const bySlot = useMemo(() => {
    const m = new Map<number, Memory>();
    (list ?? []).forEach((x) => m.set(x.slot % PER, x));
    return m;
  }, [list]);
  const ordered = useMemo(() => (list ?? []).slice().sort((a, b) => a.slot - b.slot), [list]);
  const knownWalls = maxSlot >= 0 ? Math.floor(maxSlot / PER) + 1 : 1;
  const full = !!list && list.length >= PER;
  const canNext = wall + 1 < MAX_WALLS && (wall < knownWalls - 1 || full);
  const totalWalls = Math.max(knownWalls, wall + 1) + (wall >= knownWalls - 1 && full ? 1 : 0);

  // من زر البوت: نكبّر الصورة أول ما يوصل جدارها
  useEffect(() => {
    if (openedTarget.current || !target || !list) return;
    const i = ordered.findIndex((m) => m.id === target);
    openedTarget.current = true;
    if (i >= 0) setViewer({ list: ordered, index: i });
  }, [list, ordered, target]);

  const goWall = (w: number) => {
    if (w < 0 || w >= MAX_WALLS) return;
    setViewer(null);
    setWall(w);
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
  const pickFor = (frame: number) => {
    pendingSlot.current = wall * PER + frame;
    fileRef.current?.click();
  };
  const pickAny = () => {
    if (!list) return;
    const free = FRAMES.findIndex((_, i) => !bySlot.has(i));
    if (free >= 0) {
      pickFor(free);
      return;
    }
    if (canNext) {
      goWall(wall < knownWalls - 1 ? knownWalls - 1 : wall + 1);
      setToast('هالجدار تعبّى، اختر برواز هنا');
    }
  };
  const runAuto = async (src: string, aspect: number, fa: number, force: boolean) => {
    const run = ++autoRun.current;
    setAuto('busy');
    const r = await detectFocus(src);
    if (run !== autoRun.current) return;
    setAuto(r ? 'done' : 'none');
    if (r && (force || !touched.current)) setFocus((f) => clampFocus(aspect, fa, { ...f, fx: r.fx, fy: r.fy, fit: 'cover' }));
  };
  const changeFocus = (v: MemoryFocus) => {
    touched.current = true;
    setFocus(v);
  };
  const cleanFocus = (f: MemoryFocus): MemoryFocus => ({
    fx: Math.round(Math.min(1, Math.max(0, f.fx)) * 1000) / 1000,
    fy: Math.round(Math.min(1, Math.max(0, f.fy)) * 1000) / 1000,
    z: Math.round(Math.min(MAX_ZOOM, Math.max(1, f.z)) * 100) / 100,
    fit: f.fit === 'contain' ? 'contain' : 'cover',
  });

  const onFile = async (f: File | undefined) => {
    const slot = pendingSlot.current;
    pendingSlot.current = null;
    if (!f || slot === null) return;
    try {
      const prepared = await prepareChatImage(f, { maxDimension: 1600 });
      const aspect = prepared.width / prepared.height;
      const fa = frameAspect(slot % PER);
      setDraft({ ...prepared, slot });
      setCaption('');
      setDate(todayIso());
      setFocus(clampFocus(aspect, fa, DEFAULT_FOCUS));
      touched.current = false;
      void runAuto(prepared.dataUrl, aspect, fa, false);
    } catch (e) {
      setToast(e instanceof Error ? e.message : 'ما قدرنا نفتح الصورة');
    }
  };
  const taken = () => {
    setDraft(null);
    setToast('سبقك أحد على هالبرواز، اختر غيره');
  };
  const save = async () => {
    if (!draft || busy !== null) return;
    const id = `s${draft.slot}`;
    setBusy(0);
    let mediaId: string | null = null;
    try {
      // البرواز لسا فاضي؟ (قراءة وحدة قبل ما نرفع)
      if ((await getDoc(doc(db, 'memories', id))).exists()) {
        taken();
        return;
      }
      mediaId = await uploadMediaAsset({
        ownerUid: currentUid,
        kind: 'chat_image',
        mimeType: draft.mimeType,
        dataUrl: draft.dataUrl,
        onProgress: (f) => setBusy(f),
      });
      const t = date ? new Date(`${date}T12:00:00`).getTime() : Date.now();
      try {
        await setDoc(doc(db, 'memories', id), {
          uid: currentUid,
          name: (currentMember?.displayName || 'واحد من الربع').slice(0, 40),
          mediaId,
          w: Math.max(1, Math.min(4096, Math.round(draft.width))),
          h: Math.max(1, Math.min(4096, Math.round(draft.height))),
          caption: caption.trim().slice(0, 80),
          takenAt: Number.isFinite(t) && t > 0 ? Math.round(t) : Date.now(),
          slot: draft.slot,
          ...cleanFocus(focus),
          createdAt: serverTimestamp(),
        });
      } catch (e) {
        // أحد سبقه بنفس اللحظة: القواعد رفضت، فنشيل الصورة اللي رفعناها
        void deleteMediaAsset(mediaId).catch(() => undefined);
        const again = await getDoc(doc(db, 'memories', id)).catch(() => null);
        if (again?.exists()) {
          taken();
          return;
        }
        throw e;
      }
      void announceMemory(id);
      setDraft(null);
      setAll(null);
      setToast('انعلّقت الذكرى 🖼️');
    } catch {
      setToast('ما انرفعت الصورة، جرّب مرة ثانية');
    } finally {
      setBusy(null);
    }
  };

  /* ---------- الضبط بعدين ---------- */
  const openAdjust = async (m: Memory) => {
    try {
      const src = await fetchMediaDataUrl(m.mediaId);
      if (!src) throw new Error('no src');
      setFocus(clampFocus(m.w / m.h, frameAspect(frameOf(m)), { fx: m.fx, fy: m.fy, z: m.z, fit: m.fit }));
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
      await updateDoc(doc(db, 'memories', adjust.m.id), { ...f });
      setAll((a) => (a ? a.map((x) => (x.id === adjust.m.id ? { ...x, ...f } : x)) : a));
      setAdjust(null);
      setToast('انضبطت الصورة 👌');
    } catch {
      setToast('ما انحفظ الضبط');
    } finally {
      setAdjustBusy(false);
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

  // السحب: يسار = الجدار اللي بعده (جنبه)، يمين = اللي قبله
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
    if (dx < 0 && canNext) goWall(wall + 1);
    else if (dx > 0 && wall > 0) goWall(wall - 1);
  };

  const sheet = (children: React.ReactNode, onDismiss: () => void) => (
    <div className="absolute inset-0 z-[96] flex items-end justify-center bg-black/60" onClick={onDismiss}>
      <div
        className="max-h-[96%] w-full max-w-md overflow-y-auto rounded-t-3xl border-t border-[#D4AF37]/40 bg-[#1B1410] p-4"
        style={{ paddingBottom: 'max(16px, env(safe-area-inset-bottom))' }}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );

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
          <div className="flex-1 text-center">
            <div className="text-[16px] font-black text-[#F3D98B]">جدار الذكريات</div>
            <div className="text-[11px] text-white/55">{wall === 0 ? 'الجدار الرئيسي' : `الجدار ${toAr(wall + 1)}`}</div>
          </div>
          <button type="button" onClick={() => void openAll()} className="rounded-full bg-white/10 p-2" aria-label="كل الذكريات">
            <GridFour weight="bold" className="h-5 w-5" />
          </button>
          <button type="button" onClick={pickAny} className="flex items-center gap-1 rounded-full bg-[#D4AF37] px-3 py-2 text-[13px] font-black text-[#1A1206]">
            <Plus weight="bold" className="h-4 w-4" /> أضف
          </button>
        </div>

        {/* الجدار */}
        <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
          <div className="relative" style={{ height: '100%', aspectRatio: `${W} / ${H}`, maxWidth: '100%' }}>
            <img src="/diwaniya/memories.webp" alt="" className="absolute inset-0 h-full w-full select-none" draggable={false} />
            {FRAMES.map(([x, y, w, h], i) => {
              const m = bySlot.get(i);
              return (
                <div
                  key={`${wall}-${i}`}
                  className="absolute"
                  style={{ left: `${((x - 1) / W) * 100}%`, top: `${((y - 1) / H) * 100}%`, width: `${((w + 2) / W) * 100}%`, height: `${((h + 2) / H) * 100}%` }}
                >
                  {m ? (
                    <FramePhoto key={m.id} m={m} aspect={frameAspect(i)} onOpen={() => setViewer({ list: ordered, index: ordered.indexOf(m) })} />
                  ) : list ? (
                    <button type="button" onClick={() => pickFor(i)} className="flex h-full w-full flex-col items-center justify-center gap-0.5 text-[#8A7458] active:bg-black/5" aria-label="علّق صورة هنا">
                      <Plus weight="bold" className="h-5 w-5" />
                      {w > 140 && <span className="text-[10px] font-bold">علّق هنا</span>}
                    </button>
                  ) : (
                    <div className="h-full w-full animate-pulse bg-black/5" />
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* تحت: الجدران */}
        <div className="relative z-10 flex items-center justify-center gap-4 px-3 pt-2" style={{ paddingBottom: 'max(10px, env(safe-area-inset-bottom))' }}>
          <button type="button" disabled={wall === 0} onClick={() => goWall(wall - 1)} className="flex items-center gap-1 rounded-full bg-white/10 px-3 py-2 text-[12.5px] font-bold disabled:opacity-30">
            <ArrowRight weight="bold" className="h-4 w-4" /> {wall === 1 ? 'الرئيسي' : 'قبله'}
          </button>
          <span className="text-[12px] font-black text-[#F3D98B]">
            {toAr(wall + 1)} من {toAr(totalWalls)}
          </span>
          <button type="button" disabled={!canNext} onClick={() => goWall(wall + 1)} className="flex items-center gap-1 rounded-full bg-white/10 px-3 py-2 text-[12.5px] font-bold disabled:opacity-30">
            {wall >= knownWalls - 1 && full ? 'جدار جديد' : 'بعده'} <ArrowLeft weight="bold" className="h-4 w-4" />
          </button>
        </div>

        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            void onFile(e.target.files?.[0]);
            e.target.value = '';
          }}
        />

        {toast && (
          <div className="pointer-events-none absolute inset-x-0 top-[18%] z-[97] flex justify-center">
            <div className="rounded-2xl bg-black/85 px-4 py-2 text-[13px] font-bold">{toast}</div>
          </div>
        )}

        {/* إضافة ذكرى */}
        {draft &&
          sheet(
            <>
              <div className="mb-3 text-center text-base font-black text-[#F3D98B]">ذكرى جديدة 🖼️</div>
              <FrameEditor
                src={draft.dataUrl}
                imgAspect={draft.width / draft.height}
                frameAspect={frameAspect(draft.slot % PER)}
                value={focus}
                onChange={changeFocus}
                auto={auto}
                onAuto={() => void runAuto(draft.dataUrl, draft.width / draft.height, frameAspect(draft.slot % PER), true)}
              />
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
            </>,
            () => busy === null && setDraft(null)
          )}

        {/* ضبط صورة متعلقة */}
        {adjust &&
          sheet(
            <>
              <div className="mb-3 text-center text-base font-black text-[#F3D98B]">اضبط الصورة</div>
              <FrameEditor
                src={adjust.src}
                imgAspect={adjust.m.w / adjust.m.h}
                frameAspect={frameAspect(frameOf(adjust.m))}
                value={focus}
                onChange={changeFocus}
                auto={auto}
                onAuto={() => void runAuto(adjust.src, adjust.m.w / adjust.m.h, frameAspect(frameOf(adjust.m)), true)}
              />
              <div className="flex gap-2">
                <button type="button" disabled={adjustBusy} onClick={() => void saveAdjust()} className="flex-1 rounded-full bg-[#D4AF37] py-2.5 font-black text-[#1A1206] disabled:opacity-60">
                  {adjustBusy ? 'يحفظ…' : 'احفظ'}
                </button>
                <button type="button" disabled={adjustBusy} onClick={() => setAdjust(null)} className="rounded-full bg-white/10 px-5 py-2.5 font-bold disabled:opacity-40">
                  إلغاء
                </button>
              </div>
            </>,
            () => !adjustBusy && setAdjust(null)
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
              {all && all.length >= 60 && <p className="mt-3 text-center text-[11px] text-white/45">هذي آخر ٦٠ ذكرى، والباقي بالجدران</p>}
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
              const canEdit = m.uid === currentUid || isAdmin;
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
                  {canEdit && (
                    <button type="button" onClick={() => void openAdjust(m)} className="flex h-9 items-center gap-1 rounded-full bg-white/10 px-3 text-[12.5px] font-bold text-white/85">
                      <Crop weight="bold" className="h-4 w-4" /> اضبط
                    </button>
                  )}
                  {canEdit &&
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
