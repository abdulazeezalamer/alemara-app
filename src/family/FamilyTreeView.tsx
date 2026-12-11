import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  ChatCircleDots,
  Check,
  Crown,
  PencilSimple,
  Plus,
  Trash,
  TreeStructure,
  UserCircle,
  X,
} from '@phosphor-icons/react';
import { SheetPortal } from '../components/SheetPortal';
import { FaceCircle } from '../components/FaceCircle';
import { useMemberMenu } from '../components/MemberActionSheet';
import { DIWANIYA_CHARACTERS, type CharacterId, type Member } from '../types/diwaniya';
import { buildMemberByCharacterId } from '../utils/seating';
import { compressImageToDataUrl } from '../utils/media';
import { lastR2Error, mediaUrl, uploadToR2 } from '../utils/mediaStore';
import { toArabicDigits } from '../utils/memberLocations';
import {
  countDescendants,
  indexTree,
  nasab,
  newPersonId,
  pathTo,
  type FamilyIndex,
  type FamilyPerson,
  type FamilyTree,
} from './familyData';
import { useFamilyTree } from './familyApi';

/**
 * «نسب الإمارة»: the lineage, top to bottom. The clan and the ten grandfathers above,
 * الأمير عنتر in the middle with his crown, then one row per generation: tap someone and
 * his sons open in the row under him, and a gold line marks his way up to the Emir.
 * Zero Firebase: the tree is in the code and in the Worker's KV (familyApi.ts).
 */

const GOLD = '#D4AF37';
/** One colour per son of the Emir (ليلي, مطيران, مسند, then any added later). */
const BRANCH = [
  { fill: '#16362D', text: '#8FE0C4', ring: '#3FA98A' },
  { fill: '#3A2114', text: '#F5B48A', ring: '#D9783F' },
  { fill: '#2A2347', text: '#C7BCF5', ring: '#8E7CD6' },
  { fill: '#3A2F12', text: '#F3D98B', ring: '#C9A13A' },
  { fill: '#3A1820', text: '#F2A9B8', ring: '#C85A72' },
];
const ORDINALS = ['الأول', 'الثاني', 'الثالث', 'الرابع', 'الخامس', 'السادس', 'السابع', 'الثامن', 'التاسع', 'العاشر'];

const btn =
  'min-h-[40px] flex items-center justify-center gap-1.5 rounded-xl border border-[#D4AF37]/30 bg-[#140C07] px-3 text-[12px] font-bold text-[#F7EFE4] active:scale-[0.98] disabled:opacity-40';

/** A face: the admin's picture, else the member's diwaniya face, else his first letter. */
const PersonFace: React.FC<{
  person: FamilyPerson;
  member: Member | null;
  size: number;
  color: (typeof BRANCH)[number];
  ring?: string;
}> = ({ person, member, size, color, ring }) => {
  const [broken, setBroken] = useState(false);
  const style: React.CSSProperties = {
    width: size,
    height: size,
    boxShadow: `0 0 0 2px ${ring || 'transparent'}`,
    filter: person.dead ? 'grayscale(1) brightness(0.85)' : undefined,
    transition: 'box-shadow 0.3s ease',
  };
  if (person.photo && !broken) {
    return (
      <div className="shrink-0 overflow-hidden rounded-full bg-[#25170F]" style={style}>
        <img
          src={mediaUrl(person.photo)}
          alt={person.name}
          draggable={false}
          onError={() => setBroken(true)}
          className="h-full w-full object-cover"
        />
      </div>
    );
  }
  if (member) {
    return (
      <div className="shrink-0 rounded-full" style={style}>
        <FaceCircle uid={member.uid} avatarKey={member.avatarKey} name={person.name} size={size} borderClass="border-0" />
      </div>
    );
  }
  return (
    <div
      className="flex shrink-0 items-center justify-center rounded-full font-display font-extrabold"
      style={{ ...style, background: color.fill, color: color.text, fontSize: size * 0.4 }}
    >
      {person.name.replace(/^ال/, '').slice(0, 1)}
    </div>
  );
};

export const FamilyTreeView: React.FC<{
  currentUid: string;
  isAdmin: boolean;
  members: Member[];
  onClose: () => void;
  onStartPrivateChat: (m: Member) => void;
}> = ({ currentUid, isAdmin, members, onClose, onStartPrivateChat }) => {
  const { tree, setTree, save } = useFamilyTree(true);
  const idx = useMemo(() => indexTree(tree), [tree]);
  const memberMenu = useMemberMenu();

  const seatMap = useMemo(() => buildMemberByCharacterId(members), [members]);
  const memberOf = (p: FamilyPerson | undefined): Member | null => (p?.char ? seatMap.get(p.char) || null : null);
  const myPersonId = useMemo(() => {
    for (const p of tree.people) if (p.char && seatMap.get(p.char)?.uid === currentUid) return p.id;
    return null;
  }, [tree, seatMap, currentUid]);

  // Opens on my own place in the tree (or the Emir's first son).
  const [path, setPath] = useState<string[]>(() => {
    const first = idx.kids.get(idx.root.id)?.[0];
    return first ? [idx.root.id, first.id] : [idx.root.id];
  });
  const openedOnMe = useRef(false);
  useEffect(() => {
    if (openedOnMe.current || !myPersonId) return;
    openedOnMe.current = true;
    setPath(pathTo(idx, myPersonId));
  }, [myPersonId, idx]);
  // The tree changed (Worker copy, an edit): keep only the part of the path that still exists.
  useEffect(() => {
    setPath((cur) => {
      const ok: string[] = [];
      for (const id of cur) {
        const p = idx.byId.get(id);
        if (!p || (ok.length && p.parent !== ok[ok.length - 1]) || (!ok.length && p.parent !== null)) break;
        ok.push(id);
      }
      return ok.length ? ok : [idx.root.id];
    });
  }, [idx]);

  const selectedId = path[path.length - 1];
  const selected = idx.byId.get(selectedId) || idx.root;
  const branchIndex = (id: string) => {
    const top = pathTo(idx, id)[1];
    const i = (idx.kids.get(idx.root.id) || []).findIndex((k) => k.id === top);
    return BRANCH[(i < 0 ? 0 : i) % BRANCH.length];
  };

  /* ---- scrolling: start on the Emir, keep the picked one in view ---- */
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const emirRef = useRef<HTMLDivElement | null>(null);
  const rowRefs = useRef<(HTMLDivElement | null)[]>([]);
  useLayoutEffect(() => {
    const body = bodyRef.current;
    const emir = emirRef.current;
    if (body && emir) body.scrollTop = Math.max(0, emir.offsetTop - 16);
  }, []);
  useEffect(() => {
    rowRefs.current.forEach((row, i) => {
      const id = path[i + 1];
      const el = id ? row?.querySelector<HTMLElement>(`[data-pid="${id}"]`) : null;
      if (row && el) {
        // By screen position, so it works the same in a right-to-left row.
        const r = row.getBoundingClientRect();
        const e = el.getBoundingClientRect();
        const delta = e.left + e.width / 2 - (r.left + r.width / 2);
        if (Math.abs(delta) > 4) row.scrollBy({ left: delta, behavior: 'smooth' });
      }
    });
    const lastRow = rowRefs.current[path.length - 1] || rowRefs.current[path.length - 2];
    lastRow?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [path]);

  const pick = (level: number, id: string) => setPath((cur) => [...cur.slice(0, level + 1), id]);

  /* ---- admin editing ---- */
  const [editMode, setEditMode] = useState(false);
  const [form, setForm] = useState<null | { kind: 'add' | 'edit'; name: string; kunya: string; dead: boolean; char: string }>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    setForm(null);
    setConfirmDelete(false);
    setMsg(null);
  }, [selectedId]);

  const commit = async (next: FamilyTree, done?: string) => {
    const before = tree;
    setTree(next);
    setBusy(true);
    const err = await save(next);
    setBusy(false);
    if (err) {
      setTree(before);
      setMsg(err);
      return false;
    }
    setMsg(done || 'انحفظ ✅');
    return true;
  };

  const updatePerson = (id: string, patch: Partial<FamilyPerson>) => ({
    ...tree,
    people: tree.people.map((p) => {
      if (p.id !== id) return p;
      const out = { ...p, ...patch };
      (Object.keys(out) as (keyof FamilyPerson)[]).forEach((k) => {
        if (out[k] === undefined || out[k] === '' || out[k] === false) delete out[k];
      });
      return out;
    }),
  });

  const submitForm = async () => {
    if (!form) return;
    const name = form.name.trim().slice(0, 40);
    if (!name) {
      setMsg('اكتب الاسم');
      return;
    }
    const kunya = form.kunya.trim().slice(0, 40) || undefined;
    const char = (form.char || undefined) as CharacterId | undefined;
    // A seat belongs to one person: take it off whoever had it.
    const freeSeat = (t: FamilyTree, keep: string) =>
      char ? { ...t, people: t.people.map((p) => (p.char === char && p.id !== keep ? (({ char: _c, ...rest }) => rest)(p) : p)) } : t;
    if (form.kind === 'add') {
      const id = newPersonId(name);
      const child: FamilyPerson = { id, name, parent: selected.id, ...(kunya ? { kunya } : {}), ...(char ? { char } : {}), ...(form.dead ? { dead: true } : {}) };
      // After his last son (the youngest), so the order stays oldest first.
      const people = [...tree.people];
      let at = people.length;
      for (let i = people.length - 1; i >= 0; i--) if (people[i].parent === selected.id || people[i].id === selected.id) { at = i + 1; break; }
      people.splice(at, 0, child);
      if (await commit(freeSeat({ ...tree, people }, id), `انضاف ${name} ✅`)) {
        setForm(null);
        setPath((cur) => [...cur, id]);
      }
    } else {
      const next = updatePerson(selected.id, { name, kunya, char, dead: form.dead || undefined });
      if (await commit(freeSeat(next, selected.id))) setForm(null);
    }
  };

  const move = async (dir: -1 | 1) => {
    // dir -1 = older (earlier), 1 = younger.
    const sibs = tree.people.filter((p) => p.parent === selected.parent);
    const i = sibs.findIndex((p) => p.id === selected.id);
    const other = sibs[i + dir];
    if (!other) return;
    const people = [...tree.people];
    const a = people.findIndex((p) => p.id === selected.id);
    const b = people.findIndex((p) => p.id === other.id);
    [people[a], people[b]] = [people[b], people[a]];
    await commit({ ...tree, people }, dir < 0 ? 'صار أكبر ✅' : 'صار أصغر ✅');
  };

  const remove = async () => {
    if ((idx.kids.get(selected.id) || []).length || !selected.parent) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    const parent = selected.parent;
    if (await commit({ ...tree, people: tree.people.filter((p) => p.id !== selected.id) }, `انشال ${selected.name}`)) {
      setPath(pathTo(idx, parent));
    }
  };

  const onPhoto = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setMsg('أرفع الصورة…');
    try {
      const { dataUrl, mimeType } = await compressImageToDataUrl(file, 512, 0.82);
      const blob = await (await fetch(dataUrl)).blob();
      const up = await uploadToR2(blob, 'avatar', mimeType);
      setBusy(false);
      if (!up) {
        setMsg(`ما ارتفعت الصورة ${lastR2Error}`);
        return;
      }
      await commit(updatePerson(selected.id, { photo: up.key }), 'انحطت الصورة ✅');
    } catch (e) {
      setBusy(false);
      setMsg(String((e as Error)?.message || e));
    }
  };

  /* ---- rows ---- */
  const rows: { level: number; people: FamilyPerson[] }[] = [];
  for (let i = 0; i < path.length; i++) {
    const kids = idx.kids.get(path[i]) || [];
    if (!kids.length) break;
    rows.push({ level: i, people: kids });
  }

  const ancestorsFarFirst = [...tree.ancestors].reverse();
  const selMember = memberOf(selected);
  const selKids = idx.kids.get(selected.id) || [];
  const selAll = countDescendants(idx, selected.id);
  const selColor = selected.id === idx.root.id ? BRANCH[3] : branchIndex(selected.id);
  const sibs = selected.parent ? idx.kids.get(selected.parent) || [] : [];
  const sibIndex = sibs.findIndex((p) => p.id === selected.id);

  return (
    <SheetPortal>
      <div dir="rtl" className="fixed inset-0 z-[60] flex flex-col bg-[#0E0906]" style={{ fontFamily: "'Tajawal', 'Cairo', sans-serif" }}>
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#D4AF37]/20 bg-[#140C07] px-3 pt-safe">
          <div className="flex min-h-[56px] items-center gap-2">
            <TreeStructure weight="duotone" className="h-6 w-6 text-[#D4AF37]" />
            <h2 className="font-display text-[18px] font-extrabold text-[#F3D98B]">نسب الإمارة</h2>
          </div>
          <div className="flex items-center gap-1">
            {isAdmin && (
              <button
                type="button"
                onClick={() => setEditMode((v) => !v)}
                className={`min-h-[44px] rounded-xl px-3 text-[12px] font-bold ${editMode ? 'bg-[#D4AF37] text-[#1E130C]' : 'text-[#F3D98B]'}`}
              >
                {editMode ? 'خلصت' : 'تعديل'}
              </button>
            )}
            <button type="button" onClick={onClose} aria-label="إغلاق" className="flex min-h-[44px] min-w-[44px] items-center justify-center">
              <X weight="bold" className="h-5 w-5 text-[#D4AF37]" />
            </button>
          </div>
        </div>

        {/* The lineage */}
        <div ref={bodyRef} className="relative flex-1 overflow-y-auto overscroll-contain pb-6">
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 h-[560px]"
            style={{ background: 'radial-gradient(closest-side at 50% 72%, rgba(212,175,55,0.13), rgba(212,175,55,0))' }}
          />

          {/* The clan and the grandfathers above the Emir */}
          <div className="relative flex flex-col items-center pt-6">
            <div className="rounded-full border border-[#D4AF37]/40 bg-[#1E130C] px-4 py-1.5 font-display text-[13px] font-extrabold text-[#F3D98B]">
              {tree.clan}
            </div>
            <div className="mt-2 flex flex-col items-center">
              {ancestorsFarFirst.map((a, i) => (
                <div key={`${a}-${i}`} className="flex flex-col items-center">
                  <span className="h-3 w-px bg-[#D4AF37]/35" />
                  <span className="flex items-center gap-1.5 text-[12px] text-[#B9A590]">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#D4AF37]/70" />
                    {a}
                  </span>
                </div>
              ))}
              <span className="h-5 w-px bg-[#D4AF37]/50" />
            </div>
          </div>

          {/* الأمير عنتر */}
          <div ref={emirRef} className="relative flex flex-col items-center">
            <Crown weight="duotone" className="family-crown h-8 w-8 text-[#D4AF37]" />
            <button type="button" onClick={() => setPath([idx.root.id])} className="mt-0.5 flex flex-col items-center gap-1.5">
              <PersonFace
                person={idx.root}
                member={memberOf(idx.root)}
                size={78}
                color={BRANCH[3]}
                ring={GOLD}
              />
              <span className="font-display text-[17px] font-extrabold text-[#F3D98B]">الأمير {idx.root.name}</span>
            </button>
          </div>

          {/* One row per generation */}
          {rows.map(({ level, people }) => (
            <div key={`${level}-${path[level]}`} className="relative">
              <div className="flex justify-center">
                <span className="family-draw block h-6 w-[2px] rounded-full" style={{ background: GOLD }} />
              </div>
              <div className="px-4 text-center text-[11px] font-bold text-[#B9A590]">
                الجيل {ORDINALS[level + 1] || toArabicDigits(String(level + 2))}
                <span className="text-[#B9A590]/70"> · عيال {idx.byId.get(path[level])?.name}</span>
              </div>
              <div
                ref={(el) => {
                  rowRefs.current[level] = el;
                }}
                className={`no-scrollbar flex gap-3 overflow-x-auto px-4 pb-1 pt-2 ${people.length <= 4 ? 'justify-center' : ''}`}
              >
                {people.map((p) => {
                  const on = path[level + 1] === p.id;
                  const color = level === 0 ? BRANCH[(idx.kids.get(idx.root.id) || []).indexOf(p) % BRANCH.length] : branchIndex(p.id);
                  const kids = (idx.kids.get(p.id) || []).length;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      data-pid={p.id}
                      onClick={() => pick(level, p.id)}
                      className="flex w-[64px] shrink-0 flex-col items-center gap-1"
                    >
                      <span className="relative">
                        <PersonFace person={p} member={memberOf(p)} size={54} color={color} ring={on ? GOLD : color.ring + '66'} />
                        {p.id === myPersonId && (
                          <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 rounded-full bg-[#D4AF37] px-1.5 text-[9px] font-extrabold leading-[14px] text-[#1E130C]">
                            إنت
                          </span>
                        )}
                      </span>
                      <span className={`max-w-full truncate text-[12px] ${on ? 'font-extrabold text-[#F3D98B]' : 'font-bold text-[#F7EFE4]'}`}>
                        {p.name}
                      </span>
                      {p.kunya && <span className="-mt-1 max-w-full truncate text-[10px] text-[#B9A590]">{p.kunya}</span>}
                      {kids > 0 && <span className="-mt-0.5 h-1 w-1 rounded-full" style={{ background: on ? GOLD : color.ring }} />}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        {/* The picked person */}
        <div className="shrink-0 border-t border-[#D4AF37]/25 bg-[#1E130C] px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+12px)]">
          <div className="flex items-start gap-3">
            <PersonFace person={selected} member={selMember} size={52} color={selColor} ring={GOLD} />
            <div className="min-w-0 flex-1">
              <p className="font-display text-[16px] font-extrabold text-[#F7EFE4]">
                {selected.id === idx.root.id ? `الأمير ${selected.name}` : selected.name}
                {selected.kunya && <span className="text-[13px] font-bold text-[#D4AF37]"> · {selected.kunya}</span>}
                {selected.dead && <span className="text-[12px] font-bold text-[#B9A590]"> · رحمه الله</span>}
              </p>
              <p className="mt-0.5 text-[12.5px] leading-[1.7] text-[#E9DCC8]">
                {nasab(idx, selected.id)}
                {tree.ancestors.length > 0 && <span className="text-[#B9A590]"> بن {tree.ancestors.join(' بن ')}</span>}
              </p>
              <p className="mt-0.5 text-[11.5px] text-[#B9A590]">
                {selKids.length
                  ? `عياله ${toArabicDigits(String(selKids.length))}` + (selAll > selKids.length ? ` · وذريته ${toArabicDigits(String(selAll))}` : '')
                  : 'ما له عيال مسجلين'}
              </p>
            </div>
          </div>

          {selMember && !editMode && (
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                className={btn}
                onClick={() => {
                  onClose();
                  memberMenu.open(selMember);
                }}
              >
                <UserCircle weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
                ملفه
              </button>
              {selMember.uid !== currentUid && (
                <button
                  type="button"
                  className={btn}
                  onClick={() => {
                    onClose();
                    onStartPrivateChat(selMember);
                  }}
                >
                  <ChatCircleDots weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
                  راسله
                </button>
              )}
            </div>
          )}

          {isAdmin && editMode && !form && (
            <div className="mt-3 grid grid-cols-3 gap-2">
              <button type="button" disabled={busy} className={btn} onClick={() => setForm({ kind: 'add', name: '', kunya: '', dead: false, char: '' })}>
                <Plus weight="bold" className="h-4 w-4 text-[#D4AF37]" />
                أضف ولد
              </button>
              <button
                type="button"
                disabled={busy}
                className={btn}
                onClick={() =>
                  setForm({ kind: 'edit', name: selected.name, kunya: selected.kunya || '', dead: Boolean(selected.dead), char: selected.char || '' })
                }
              >
                <PencilSimple weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
                عدّل
              </button>
              <button type="button" disabled={busy} className={btn} onClick={() => fileRef.current?.click()}>
                <Camera weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
                صورة
              </button>
              {selected.parent && (
                <>
                  <button type="button" disabled={busy || sibIndex <= 0} className={btn} onClick={() => void move(-1)}>
                    <ArrowRight weight="bold" className="h-4 w-4 text-[#D4AF37]" />
                    أكبر
                  </button>
                  <button type="button" disabled={busy || sibIndex >= sibs.length - 1} className={btn} onClick={() => void move(1)}>
                    أصغر
                    <ArrowLeft weight="bold" className="h-4 w-4 text-[#D4AF37]" />
                  </button>
                  <button
                    type="button"
                    disabled={busy || selKids.length > 0}
                    className={`${btn} ${confirmDelete ? 'border-red-500/60 text-red-200' : ''}`}
                    onClick={() => void remove()}
                  >
                    <Trash weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
                    {confirmDelete ? 'أكيد؟' : 'احذف'}
                  </button>
                </>
              )}
              {selected.photo && (
                <button
                  type="button"
                  disabled={busy}
                  className={`${btn} col-span-3`}
                  onClick={() => void commit(updatePerson(selected.id, { photo: undefined }), 'انشالت الصورة')}
                >
                  شيل الصورة
                </button>
              )}
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  void onPhoto(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </div>
          )}

          {isAdmin && editMode && form && (
            <div className="mt-3 space-y-2">
              <p className="text-[12px] font-bold text-[#D4AF37]">{form.kind === 'add' ? `ولد جديد لـ ${selected.name}` : `تعديل ${selected.name}`}</p>
              <input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="الاسم"
                maxLength={40}
                className="w-full rounded-xl border border-[#D4AF37]/30 bg-[#140C07] px-3 py-2.5 text-[16px] text-[#F7EFE4] outline-none focus:border-[#D4AF37]"
              />
              <input
                value={form.kunya}
                onChange={(e) => setForm({ ...form, kunya: e.target.value })}
                placeholder="الكنية (مثل: أبو عرب)"
                maxLength={40}
                className="w-full rounded-xl border border-[#D4AF37]/30 bg-[#140C07] px-3 py-2.5 text-[16px] text-[#F7EFE4] outline-none focus:border-[#D4AF37]"
              />
              <div className="flex gap-2">
                <select
                  value={form.char}
                  onChange={(e) => setForm({ ...form, char: e.target.value })}
                  className="flex-1 rounded-xl border border-[#D4AF37]/30 bg-[#140C07] px-2 py-2.5 text-[14px] text-[#F7EFE4]"
                >
                  <option value="">مو عضو بالتطبيق</option>
                  {DIWANIYA_CHARACTERS.map((c) => (
                    <option key={c.id} value={c.id}>
                      كرسي {c.name}
                    </option>
                  ))}
                </select>
                <label className="flex items-center gap-1.5 rounded-xl border border-[#D4AF37]/30 bg-[#140C07] px-3 text-[13px] text-[#F7EFE4]">
                  <input type="checkbox" checked={form.dead} onChange={(e) => setForm({ ...form, dead: e.target.checked })} />
                  رحمه الله
                </label>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" disabled={busy} className={`${btn} border-[#D4AF37]/60 text-[#F3D98B]`} onClick={() => void submitForm()}>
                  <Check weight="bold" className="h-4 w-4 text-[#D4AF37]" />
                  احفظ
                </button>
                <button type="button" disabled={busy} className={btn} onClick={() => setForm(null)}>
                  إلغاء
                </button>
              </div>
            </div>
          )}

          {msg && <p className="mt-2 text-center text-[12px] font-bold text-[#F3D98B]">{msg}</p>}
        </div>
      </div>
    </SheetPortal>
  );
};
