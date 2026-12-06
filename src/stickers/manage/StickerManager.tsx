import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  ArrowsDownUp,
  Check,
  CloudArrowUp,
  FileZip,
  PencilSimple,
  Plus,
  ShareNetwork,
  Trash,
  UploadSimple,
  X,
} from '@phosphor-icons/react';
import { SheetPortal } from '../../components/SheetPortal';
import { PackIcon } from '../PackIcon';
import { StickerView } from '../StickerView';
import { parseStickerKey } from '../stickerKeys';
import { loadLegacyStickerUrl } from '../stickerMedia';
import {
  addSticker,
  deletePack,
  deleteSticker,
  dropStickerFromPrefs,
  moveSticker,
  saveOrder,
  updatePack,
  useStickerPacks,
  useStickersOfPack,
  type Sticker,
  type StickerPack,
} from '../stickerStore';
import { PackPicker } from '../maker/PackPicker';
import { resolvePack, uploadStickerFile, type PackChoice } from '../maker/saveSticker';
import { PrepareError, isStickerArchive, isStickerImageFile, prepareLegacy, prepareStickerFile, readStickerArchive } from './prepareFiles';
import { useDragReorder } from './useDragReorder';

const FONT = { fontFamily: "'Tajawal', 'Cairo', sans-serif" };
const GOLD_BG = { background: 'linear-gradient(145deg,#F3D98B,#C99A3A)' };
const ICONS = ['😂', '🔥', '❤️', '😎', '🐪', '☕', '👑', '🌙', '😍', '👍', '🤣', '🎉', '🙏', '💯', '🌹', '⚽'];
const ar = (n: number) => n.toLocaleString('ar-EG');

interface Job {
  total: number;
  done: number;
  failed: Array<{ name: string; why: string }>;
  label: string;
}

/**
 * «ملصقاتي» (and, for the admin, «الملصقات» in the admin panel): his packs and their
 * stickers. Rename / icon / who sees it, reorder by long-press drag, move, edit, delete,
 * upload many files, import .wastickers / .zip, and move the old phone-only stickers up.
 */
export const StickerManager: React.FC<{
  uid: string;
  isAdmin?: boolean;
  /** 'admin': official packs + every member's shared pack. */
  mode?: 'mine' | 'admin';
  nameOf?: (uid: string) => string;
  legacy?: string[];
  onLegacyMoved?: (key: string) => void;
  onEdit?: (s: Sticker) => void;
  onClose: () => void;
}> = ({ uid, isAdmin, mode = 'mine', nameOf = () => '', legacy = [], onLegacyMoved, onEdit, onClose }) => {
  const all = useStickerPacks(uid);
  const packs = useMemo(
    () =>
      mode === 'admin'
        ? all.filter((p) => p.type === 'official' || (p.visibility === 'shared' && p.ownerUid !== uid))
        : all.filter((p) => p.type !== 'official' && p.ownerUid === uid),
    [all, mode, uid]
  );
  const writable = (p: StickerPack) => (p.type === 'official' ? !!isAdmin : p.ownerUid === uid);
  const [openId, setOpenId] = useState<string | null>(null);
  const open = packs.find((p) => p.id === openId) || null;
  const [job, setJob] = useState<Job | null>(null);
  const [error, setError] = useState('');
  const [pickFor, setPickFor] = useState<File[] | null>(null);
  const [importing, setImporting] = useState<{ name: string; files: Array<{ name: string; blob: Blob }>; shared: boolean } | null>(null);

  const filesInput = useRef<HTMLInputElement | null>(null);
  const zipInput = useRef<HTMLInputElement | null>(null);
  const uploadTarget = useRef<StickerPack | null>(null);

  /* ---- Many files into one pack ---- */
  const uploadInto = async (pack: StickerPack, files: Array<{ name: string; blob: Blob }>) => {
    const j: Job = { total: files.length, done: 0, failed: [], label: `نرفع في «${pack.name}»` };
    setJob({ ...j });
    for (const f of files) {
      try {
        const p = await prepareStickerFile(f.blob, f.name);
        const mediaRef = await uploadStickerFile(uid, p.file);
        const thumbRef = p.animated && p.thumb ? await uploadStickerFile(uid, p.thumb) : '';
        await addSticker({ uid, pack, mediaRef, thumbRef, animated: p.animated && !!thumbRef, durationMs: p.durationMs });
      } catch (e) {
        j.failed.push({ name: f.name, why: e instanceof PrepareError ? e.message : 'ما انرفع، تأكد من النت' });
      }
      j.done += 1;
      setJob({ ...j });
    }
    window.setTimeout(() => setJob((cur) => (cur && cur.failed.length === 0 ? null : cur)), 1500);
  };
  const onFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = [...(e.target.files || [])];
    e.target.value = '';
    const images = list.filter(isStickerImageFile).slice(0, 60);
    const archive = list.find(isStickerArchive);
    if (archive) return void onArchive(archive);
    const refused = list.filter((f) => !isStickerImageFile(f) && !isStickerArchive(f)).map((f) => f.name);
    if (!images.length) return setError(refused.length ? `ما ينفع: ${refused.join('، ')} — الملصق لازم PNG أو WebP أو GIF أو JPG` : 'اختر صور PNG أو WebP أو GIF أو JPG');
    if (refused.length) setError(`تركنا ${refused.join('، ')}: الملصق لازم PNG أو WebP أو GIF أو JPG`);
    if (list.filter(isStickerImageFile).length > 60) setError('أول ٦٠ ملف بس بكل مرة');
    if (uploadTarget.current) void uploadInto(uploadTarget.current, images.map((f) => ({ name: f.name, blob: f })));
    else setPickFor(images);
  };
  const onArchive = async (file: File) => {
    setError('');
    try {
      const r = await readStickerArchive(file);
      if (!r.files.length) return setError('ما لقينا ملصقات داخل الملف');
      setImporting({ ...r, shared: mode !== 'admin' });
    } catch (e) {
      setError(e instanceof PrepareError ? e.message : 'الملف ما انفتح');
    }
  };

  /* ---- Old phone-only stickers → «ملصقاتي القديمة» ---- */
  const moveLegacy = async () => {
    const j: Job = { total: legacy.length, done: 0, failed: [], label: 'ننقل ملصقاتك القديمة' };
    setJob({ ...j });
    let pack: StickerPack | null = packs.find((p) => p.name === 'ملصقاتي القديمة' && p.ownerUid === uid) || null;
    for (const key of legacy) {
      const r = parseStickerKey(key);
      try {
        if (r?.kind !== 'legacy') throw new Error('x');
        const url = await loadLegacyStickerUrl(r.mediaId, r.video);
        const blob = url ? await fetch(url).then((x) => x.blob()) : null;
        if (!blob) throw new PrepareError('انحذف من السوالف');
        const p = await prepareLegacy(r.video && !blob.type.startsWith('video/') ? new Blob([blob], { type: 'video/mp4' }) : blob, r.video);
        if (!pack) pack = await resolvePack(uid, { create: { name: 'ملصقاتي القديمة', iconRef: 'emoji:🗂️', type: 'personal' } });
        const mediaRef = await uploadStickerFile(uid, p.file);
        const thumbRef = p.animated && p.thumb ? await uploadStickerFile(uid, p.thumb) : '';
        await addSticker({ uid, pack, mediaRef, thumbRef, animated: p.animated && !!thumbRef, durationMs: p.durationMs });
        onLegacyMoved?.(key);
      } catch (e) {
        j.failed.push({ name: 'ملصق قديم', why: e instanceof PrepareError ? e.message : 'ما انتقل' });
      }
      j.done += 1;
      setJob({ ...j });
    }
  };

  /* ---- Packs order (his own; for the admin, the official ones) ---- */
  const sortable = mode === 'admin' ? packs.filter((p) => p.type === 'official') : packs;
  const others = mode === 'admin' ? packs.filter((p) => p.type !== 'official') : [];
  const packIds = sortable.map((p) => p.id);
  const packDrag = useDragReorder(
    packIds,
    (next) => void saveOrder('stickerPacks', next, new Map(sortable.map((p) => [p.id, p.order]))).catch(() => setError('ما انحفظ الترتيب')),
    mode === 'mine' || !!isAdmin
  );
  const orderedPacks = packDrag.order.map((id) => sortable.find((p) => p.id === id)!).filter(Boolean);

  return (
    <SheetPortal>
      <div dir="rtl" style={FONT} className="chat-fade-in fixed inset-0 z-[78] flex flex-col bg-[#120A05]" data-sticker-manager>
        <header className="flex shrink-0 items-center justify-between gap-2 border-b border-[#D4AF37]/15 px-2 pt-[env(safe-area-inset-top)]">
          <button
            type="button"
            onClick={() => (open ? setOpenId(null) : onClose())}
            aria-label={open ? 'رجوع' : 'سكّر'}
            className="flex h-12 w-11 items-center justify-center text-[#D4AF37]"
          >
            {open ? <ArrowRight weight="bold" className="h-5 w-5" /> : <X weight="bold" className="h-5 w-5" />}
          </button>
          <h2 className="min-w-0 truncate text-[16px] font-extrabold text-[#F0CF7C]">
            {open ? open.name : mode === 'admin' ? 'الملصقات' : 'ملصقاتي'}
          </h2>
          <span className="w-11" />
        </header>
        <input ref={filesInput} type="file" multiple accept="image/png,image/webp,image/gif,image/jpeg,.wastickers,.zip" className="hidden" onChange={onFiles} />
        <input
          ref={zipInput}
          type="file"
          accept=".wastickers,.zip,application/zip"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void onArchive(f);
          }}
        />

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[calc(env(safe-area-inset-bottom)+20px)] pt-3">
          {error && (
            <p onClick={() => setError('')} className="mb-2 rounded-xl bg-red-500/15 px-3 py-2 text-center text-[13px] font-bold text-red-200">
              {error}
            </p>
          )}
          {job && (
            <div className="mb-3 space-y-1.5 rounded-2xl bg-[#2B1D13] p-3">
              <div className="flex items-center justify-between text-[13px] font-extrabold text-[#F0CF7C]">
                <span>{job.done < job.total ? `${job.label}… ${ar(job.done)} من ${ar(job.total)}` : `خلصنا ${ar(job.total - job.failed.length)} من ${ar(job.total)}`}</span>
                {job.done >= job.total && (
                  <button type="button" onClick={() => setJob(null)} aria-label="سكّر" className="text-[#B9A68A]">
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-black/40">
                <div className="h-full bg-[#D4AF37] transition-[width]" style={{ width: `${(job.done / Math.max(1, job.total)) * 100}%` }} />
              </div>
              {job.failed.map((f, i) => (
                <p key={i} className="text-[12px] text-red-200">
                  {f.name}: {f.why}
                </p>
              ))}
            </div>
          )}

          {!open && (
            <>
              <div className="mb-3 grid grid-cols-3 gap-2">
                <ActionTile
                  icon={<Plus weight="bold" className="h-5 w-5" />}
                  label="حزمة جديدة"
                  onClick={() => setPickFor([])}
                />
                <ActionTile
                  icon={<UploadSimple weight="duotone" className="h-5 w-5" />}
                  label="ارفع ملفات"
                  onClick={() => {
                    uploadTarget.current = null;
                    filesInput.current?.click();
                  }}
                />
                <ActionTile icon={<FileZip weight="duotone" className="h-5 w-5" />} label=".wastickers / zip" onClick={() => zipInput.current?.click()} />
              </div>
              {mode === 'mine' && legacy.length > 0 && !job && (
                <button
                  type="button"
                  onClick={moveLegacy}
                  className="mb-3 flex w-full items-center gap-3 rounded-2xl border border-[#D4AF37]/30 bg-[#2B1D13] p-3 text-right"
                >
                  <CloudArrowUp weight="duotone" className="h-7 w-7 shrink-0 text-[#D4AF37]" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14px] font-extrabold text-[#F1E6D4]">عندك {ar(legacy.length)} ملصق على جوالك بس</span>
                    <span className="block text-[12px] text-[#B9A68A]">انقلها لحزمة «ملصقاتي القديمة» عشان تلقاها بأي جهاز</span>
                  </span>
                </button>
              )}
              {orderedPacks.length > 1 && (
                <p className="mb-1.5 flex items-center gap-1 text-[11.5px] text-[#8E7963]">
                  <ArrowsDownUp className="h-3.5 w-3.5" /> اضغط مطوّل على الحزمة واسحبها ترتّبها
                </p>
              )}
              <div ref={packDrag.container} className="space-y-1.5">
                {orderedPacks.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    {...packDrag.itemProps(p.id)}
                    onClick={() => setOpenId(p.id)}
                    className={`chat-no-callout flex min-h-[58px] w-full select-none items-center gap-3 rounded-2xl bg-[#2B1D13] px-3 text-right transition-transform ${
                      packDrag.dragging === p.id ? 'scale-[1.03] ring-1 ring-[#D4AF37]' : ''
                    }`}
                  >
                    <PackIcon iconRef={p.iconRef} name={p.name} size={30} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-bold text-[#F1E6D4]">{p.name}</span>
                      <span className="block text-[11.5px] text-[#8E7963]">
                        {p.type === 'official' ? 'رسمية' : p.visibility === 'shared' ? 'للربع كلهم' : 'لي بس'}
                      </span>
                    </span>
                  </button>
                ))}
                {orderedPacks.length === 0 && (
                  <p className="py-10 text-center text-[13px] text-[#8E7963]">{mode === 'admin' ? 'ما فيه حزم رسمية للحين' : 'ما فيه حزم للحين'}</p>
                )}
              </div>
              {mode === 'admin' && others.length > 0 && (
                <>
                  <p className="mb-1.5 mt-5 text-[13px] font-extrabold text-[#B9A68A]">حزم الأعضاء المشتركة</p>
                  <div className="space-y-1.5">
                    {others.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setOpenId(p.id)}
                        className="flex min-h-[54px] w-full items-center gap-3 rounded-2xl bg-[#2B1D13]/70 px-3 text-right"
                      >
                        <PackIcon iconRef={p.iconRef} name={p.name} size={28} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[14.5px] font-bold text-[#F1E6D4]">{p.name}</span>
                          <span className="block text-[11.5px] text-[#8E7963]">{nameOf(p.ownerUid)}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </>
          )}

          {open && (
            <PackDetail
              key={open.id}
              pack={open}
              uid={uid}
              isAdmin={isAdmin}
              writable={writable(open)}
              packs={all.filter((p) => writable(p))}
              onUpload={() => {
                uploadTarget.current = open;
                filesInput.current?.click();
              }}
              onEdit={onEdit}
              onDeleted={() => setOpenId(null)}
              setError={setError}
            />
          )}
        </div>

        {pickFor && (
          <BottomSheet onClose={() => setPickFor(null)}>
            <PackPicker
              packs={all}
              uid={uid}
              isAdmin={isAdmin}
              officialOnly={mode === 'admin'}
              onPick={async (c: PackChoice) => {
                const files = pickFor;
                setPickFor(null);
                try {
                  const pack = await resolvePack(uid, c);
                  if (files.length) await uploadInto(pack, files.map((f) => ({ name: f.name, blob: f })));
                  else setOpenId(pack.id);
                } catch {
                  setError('ما انحفظت الحزمة، تأكد من النت');
                }
              }}
            />
          </BottomSheet>
        )}

        {importing && (
          <BottomSheet onClose={() => setImporting(null)}>
            <div className="space-y-3">
              <p className="text-[15px] font-extrabold text-[#F0CF7C]">نستورد {ar(importing.files.length)} ملصق</p>
              <input
                value={importing.name}
                onChange={(e) => setImporting({ ...importing, name: e.target.value.slice(0, 30) })}
                className="h-12 w-full rounded-2xl border border-[#D4AF37]/25 bg-[#2B1D13] px-3 text-[16px] text-[#F1E6D4] focus:outline-none"
              />
              {mode === 'mine' && (
                <div className="flex gap-2">
                  {[false, true].map((v) => (
                    <button
                      key={String(v)}
                      type="button"
                      onClick={() => setImporting({ ...importing, shared: v })}
                      className={`flex h-11 flex-1 items-center justify-center gap-1 rounded-2xl text-[14px] font-bold ${
                        importing.shared === v ? 'bg-[#D4AF37]/25 text-[#F0CF7C] ring-1 ring-[#D4AF37]' : 'bg-[#2B1D13] text-[#B9A68A]'
                      }`}
                    >
                      {importing.shared === v && <Check weight="bold" className="h-4 w-4" />}
                      {v ? 'للربع كلهم' : 'لي بس'}
                    </button>
                  ))}
                </div>
              )}
              <button
                type="button"
                disabled={!importing.name.trim()}
                onClick={async () => {
                  const imp = importing;
                  setImporting(null);
                  try {
                    const pack = await resolvePack(uid, {
                      create: {
                        name: imp.name.trim(),
                        iconRef: 'emoji:📦',
                        type: mode === 'admin' ? 'official' : imp.shared ? 'community' : 'personal',
                      },
                    });
                    setOpenId(pack.id);
                    await uploadInto(pack, imp.files);
                  } catch {
                    setError('ما انحفظت الحزمة، تأكد من النت');
                  }
                }}
                style={GOLD_BG}
                className="h-12 w-full rounded-2xl text-[15px] font-extrabold text-[#1A110B] disabled:opacity-50"
              >
                استورد
              </button>
            </div>
          </BottomSheet>
        )}
      </div>
    </SheetPortal>
  );
};

const ActionTile: React.FC<{ icon: React.ReactNode; label: string; onClick: () => void }> = ({ icon, label, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className="flex h-[72px] flex-col items-center justify-center gap-1 rounded-2xl border border-[#D4AF37]/20 bg-[#2B1D13] text-[12.5px] font-extrabold text-[#F1E6D4] active:bg-[#352418]"
  >
    <span className="text-[#D4AF37]">{icon}</span>
    {label}
  </button>
);

const BottomSheet: React.FC<{ onClose: () => void; children: React.ReactNode }> = ({ onClose, children }) => (
  <div onClick={onClose} className="chat-fade-in fixed inset-0 z-[79] flex items-end justify-center bg-black/70">
    <div
      onClick={(e) => e.stopPropagation()}
      className="w-full max-w-md rounded-t-[26px] border border-[#D4AF37]/30 bg-[#1E130C] px-4 pb-[calc(env(safe-area-inset-bottom)+18px)] pt-4"
    >
      {children}
    </div>
  </div>
);

/* ---------------- One pack ---------------- */

const PackDetail: React.FC<{
  pack: StickerPack;
  uid: string;
  isAdmin?: boolean;
  writable: boolean;
  packs: StickerPack[];
  onUpload: () => void;
  onEdit?: (s: Sticker) => void;
  onDeleted: () => void;
  setError: (s: string) => void;
}> = ({ pack, uid, isAdmin, writable, packs, onUpload, onEdit, onDeleted, setError }) => {
  const stickers = useStickersOfPack(pack, uid) || [];
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(pack.name);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [sel, setSel] = useState<Sticker | null>(null);
  const [moving, setMoving] = useState(false);
  const canDeletePack = pack.ownerUid === uid || !!isAdmin;
  const canTouch = (s: Sticker) => s.createdBy === uid || s.ownerUid === uid || !!isAdmin;

  const drag = useDragReorder(
    stickers.map((s) => s.id),
    (next) => void saveOrder('stickers', next, new Map(stickers.map((s) => [s.id, s.order]))).catch(() => setError('ما انحفظ الترتيب')),
    writable
  );
  const ordered = drag.order.map((id) => stickers.find((s) => s.id === id)!).filter(Boolean);

  const save = async (patch: Parameters<typeof updatePack>[1]) => {
    try {
      await updatePack(pack, patch, stickers);
    } catch {
      setError('ما انحفظ التعديل');
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3 rounded-2xl bg-[#2B1D13] p-3">
        <PackIcon iconRef={pack.iconRef} name={pack.name} size={40} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[16px] font-extrabold text-[#F1E6D4]">{pack.name}</p>
          <p className="text-[12px] text-[#8E7963]">
            {ar(stickers.length)} ملصق · {pack.type === 'official' ? 'رسمية' : pack.visibility === 'shared' ? 'للربع كلهم' : 'لي بس'}
          </p>
        </div>
        {writable && (
          <button type="button" onClick={() => setEditing((v) => !v)} aria-label="عدّل الحزمة" className="flex h-10 w-10 items-center justify-center rounded-full bg-black/25 text-[#D4AF37]">
            <PencilSimple weight="duotone" className="h-5 w-5" />
          </button>
        )}
      </div>

      {editing && writable && (
        <div className="space-y-2.5 rounded-2xl border border-[#D4AF37]/20 p-3">
          <div className="flex gap-2">
            <input
              value={name}
              onChange={(e) => setName(e.target.value.slice(0, 30))}
              aria-label="اسم الحزمة"
              className="h-11 min-w-0 flex-1 rounded-xl border border-[#D4AF37]/25 bg-[#2B1D13] px-3 text-[16px] text-[#F1E6D4] focus:outline-none"
            />
            <button type="button" disabled={!name.trim() || name === pack.name} onClick={() => void save({ name })} style={GOLD_BG} className="h-11 rounded-xl px-4 text-[14px] font-extrabold text-[#1A110B] disabled:opacity-40">
              احفظ
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {ICONS.map((e) => (
              <button
                key={e}
                type="button"
                onClick={() => void save({ iconRef: `emoji:${e}` })}
                className={`flex h-10 w-10 items-center justify-center rounded-xl text-[22px] ${pack.iconRef === `emoji:${e}` ? 'bg-[#D4AF37]/25 ring-1 ring-[#D4AF37]' : 'bg-[#2B1D13]'}`}
              >
                {e}
              </button>
            ))}
          </div>
          {pack.type !== 'official' && (
            <div className="flex gap-2">
              {(['private', 'shared'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => v !== pack.visibility && void save({ visibility: v })}
                  className={`flex h-11 flex-1 items-center justify-center gap-1 rounded-2xl text-[14px] font-bold ${
                    pack.visibility === v ? 'bg-[#D4AF37]/25 text-[#F0CF7C] ring-1 ring-[#D4AF37]' : 'bg-[#2B1D13] text-[#B9A68A]'
                  }`}
                >
                  {pack.visibility === v && <Check weight="bold" className="h-4 w-4" />}
                  {v === 'shared' ? 'للربع كلهم' : 'لي بس'}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="flex gap-2">
        {writable && (
          <button type="button" onClick={onUpload} className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-2xl bg-[#2B1D13] text-[13.5px] font-extrabold text-[#F1E6D4]">
            <UploadSimple weight="duotone" className="h-5 w-5 text-[#D4AF37]" />
            ارفع ملفات هنا
          </button>
        )}
        {canDeletePack && (
          <button type="button" onClick={() => setConfirmDelete(true)} className="flex h-11 items-center justify-center gap-1.5 rounded-2xl border border-red-500/30 px-4 text-[13.5px] font-bold text-red-300">
            <Trash weight="duotone" className="h-5 w-5" />
            احذف الحزمة
          </button>
        )}
      </div>
      {confirmDelete && (
        <div className="space-y-2 rounded-2xl bg-red-500/10 p-3 text-center">
          <p className="text-[14px] font-bold text-[#F1E6D4]">تحذف «{pack.name}» وكل ملصقاتها؟</p>
          <div className="flex gap-2">
            <button type="button" onClick={() => setConfirmDelete(false)} className="h-11 flex-1 rounded-xl bg-[#2B1D13] text-[14px] font-bold text-[#F1E6D4]">
              لا
            </button>
            <button
              type="button"
              onClick={async () => {
                try {
                  await deletePack(pack, stickers, pack.ownerUid === uid);
                  stickers.forEach((s) => dropStickerFromPrefs(uid, s.key));
                  onDeleted();
                } catch {
                  setError('ما انحذفت الحزمة');
                }
              }}
              className="h-11 flex-1 rounded-xl bg-red-600 text-[14px] font-extrabold text-white"
            >
              احذفها
            </button>
          </div>
        </div>
      )}

      {ordered.length > 1 && writable && (
        <p className="flex items-center gap-1 text-[11.5px] text-[#8E7963]">
          <ArrowsDownUp className="h-3.5 w-3.5" /> اضغط مطوّل على الملصق واسحبه ترتّبه
        </p>
      )}
      <div ref={drag.container} className="grid grid-cols-4 gap-1.5">
        {ordered.map((s) => (
          <button
            key={s.id}
            type="button"
            {...drag.itemProps(s.id)}
            onClick={() => setSel(s)}
            className={`chat-no-callout flex aspect-square select-none items-center justify-center rounded-2xl bg-[#2B1D13]/60 transition-transform ${
              drag.dragging === s.id ? 'z-10 scale-110 ring-1 ring-[#D4AF37]' : ''
            }`}
            aria-label="ملصق"
          >
            <StickerView value={s.key} size={64} />
          </button>
        ))}
      </div>
      {ordered.length === 0 && <p className="py-8 text-center text-[13px] text-[#8E7963]">الحزمة فاضية</p>}

      {sel && (
        <BottomSheet
          onClose={() => {
            setSel(null);
            setMoving(false);
          }}
        >
          <div className="mb-3 flex justify-center">
            <StickerView value={sel.key} size={150} forcePlay />
          </div>
          {moving ? (
            <div className="space-y-1.5">
              <p className="text-[13px] font-extrabold text-[#B9A68A]">انقله لـ</p>
              {packs
                .filter((p) => p.id !== pack.id)
                .map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={async () => {
                      const s = sel;
                      setSel(null);
                      setMoving(false);
                      await moveSticker(s, p).catch(() => setError('ما انتقل الملصق'));
                    }}
                    className="flex min-h-[50px] w-full items-center gap-3 rounded-2xl bg-[#2B1D13] px-3 text-right"
                  >
                    <PackIcon iconRef={p.iconRef} name={p.name} size={26} />
                    <span className="truncate text-[14.5px] font-bold text-[#F1E6D4]">{p.name}</span>
                  </button>
                ))}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              {canTouch(sel) && sel.editSourceRef && onEdit && (
                <SheetBtn icon={<PencilSimple weight="duotone" className="h-5 w-5" />} label="عدّله" onClick={() => onEdit(sel)} />
              )}
              {canTouch(sel) && packs.length > 1 && (
                <SheetBtn icon={<ShareNetwork weight="duotone" className="h-5 w-5" />} label="انقله لحزمة" onClick={() => setMoving(true)} />
              )}
              {writable && (
                <SheetBtn
                  icon={<Check weight="bold" className="h-5 w-5" />}
                  label="خلّه أيقونة الحزمة"
                  onClick={async () => {
                    const s = sel;
                    setSel(null);
                    await save({ iconRef: s.key });
                  }}
                />
              )}
              {canTouch(sel) && (
                <SheetBtn
                  danger
                  icon={<Trash weight="duotone" className="h-5 w-5" />}
                  label="احذفه"
                  onClick={async () => {
                    const s = sel;
                    setSel(null);
                    try {
                      await deleteSticker(s, s.createdBy === uid);
                      dropStickerFromPrefs(uid, s.key);
                    } catch {
                      setError('ما انحذف الملصق');
                    }
                  }}
                />
              )}
            </div>
          )}
        </BottomSheet>
      )}
    </div>
  );
};

const SheetBtn: React.FC<{ icon: React.ReactNode; label: string; onClick: () => void; danger?: boolean }> = ({ icon, label, onClick, danger }) => (
  <button
    type="button"
    onClick={onClick}
    className={`flex h-12 items-center justify-center gap-1.5 rounded-2xl text-[14px] font-bold ${
      danger ? 'border border-red-500/30 text-red-300' : 'bg-[#2B1D13] text-[#F1E6D4]'
    }`}
  >
    <span className={danger ? '' : 'text-[#D4AF37]'}>{icon}</span>
    {label}
  </button>
);

export default StickerManager;
