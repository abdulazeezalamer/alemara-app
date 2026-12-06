import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Clock, HandWaving, Plus, Star, UsersThree } from '@phosphor-icons/react';
import { StickerPhosphorIcon } from '../components/DiwaniyaIcons';
import { BUILTIN_PACK, BUILTIN_PACK_ID } from './stickerKeys';
import { PackIcon } from './PackIcon';
import { StickerPreview } from './StickerPreview';
import { StickerView } from './StickerView';
import {
  deleteSticker,
  dropStickerFromPrefs,
  setStickerTabOrder,
  toggleFavoriteSticker,
  useStickerList,
  useStickerPacks,
  useStickerPrefs,
  useStickersOfPack,
  type Sticker,
  type StickerPack,
} from './stickerStore';

const GOLD = '#D4AF37';

/** One cell in the grid. */
interface Item {
  key: string;
  sticker?: Sticker;
  label?: string;
}

type TabId = string; // 'recent' | 'fav' | 'mine' | 'rab3' | BUILTIN_PACK_ID | pack id

/**
 * The sticker panel: opens where the keyboard was (like WhatsApp). Tabs: 🕘 recent,
 * ⭐ favourites, 🙋 mine, one per pack, «الربع», and ➕ «سوّ ملصق». A 4-column grid:
 * tap sends, long-press shows it big. Long-press a tab and drag it to reorder; the order
 * is saved for this member.
 */
export const StickerPanel: React.FC<{
  uid: string;
  isAdmin?: boolean;
  /** Approved members read the cloud packs; guests get the built-in pack only. */
  cloud: boolean;
  height: number;
  nameOf: (uid: string) => string;
  /** Old «ملصقاتي» kept on this phone (media:/video:). */
  legacyMine?: string[];
  onRemoveLegacy?: (key: string) => void;
  onSend: (key: string) => void;
  onMake?: () => void;
  onEdit?: (s: Sticker) => void;
  /** «رتّب ملصقاتي»: packs, upload, import. */
  onManage?: () => void;
}> = ({ uid, isAdmin, cloud, height, nameOf, legacyMine = [], onRemoveLegacy, onSend, onMake, onEdit, onManage }) => {
  const packs = useStickerPacks(uid, cloud);
  const prefs = useStickerPrefs(uid, cloud);

  /* ---- Tabs, in this member's order ---- */
  const packById = useMemo(() => new Map(packs.map((p) => [p.id, p])), [packs]);
  const defaultTabs = useMemo(() => {
    const official = packs.filter((p) => p.type === 'official').map((p) => p.id);
    const others = packs.filter((p) => p.type === 'community' && p.ownerUid !== uid).map((p) => p.id);
    const own = packs.filter((p) => p.type !== 'official' && p.ownerUid === uid).map((p) => p.id);
    return cloud
      ? ['recent', 'fav', 'mine', BUILTIN_PACK_ID, ...official, 'rab3', ...own, ...others]
      : ['recent', 'fav', ...(legacyMine.length ? ['mine'] : []), BUILTIN_PACK_ID];
  }, [packs, uid, cloud, legacyMine.length]);
  const orderedTabs = useMemo(() => {
    const rank = new Map(prefs.tabOrder.map((id, i) => [id, i]));
    return [...defaultTabs].sort((a, b) => {
      const ra = rank.get(a);
      const rb = rank.get(b);
      if (ra != null && rb != null) return ra - rb;
      if (ra != null) return -1;
      if (rb != null) return 1;
      return defaultTabs.indexOf(a) - defaultTabs.indexOf(b);
    });
  }, [defaultTabs, prefs.tabOrder]);
  const [dragTabs, setDragTabs] = useState<string[] | null>(null);
  const tabs = dragTabs || orderedTabs;
  const dragTabsRef = useRef<string[] | null>(null);
  dragTabsRef.current = dragTabs;

  const [tab, setTab] = useState<TabId>(() => (prefs.recent.length ? 'recent' : BUILTIN_PACK_ID));
  useEffect(() => {
    if (!tabs.includes(tab)) setTab(BUILTIN_PACK_ID);
  }, [tabs, tab]);

  /* ---- What the open tab shows (only it is loaded) ---- */
  const openPack = packById.get(tab) || null;
  const packStickers = useStickersOfPack(openPack, uid);
  const mineList = useStickerList('mine', uid, cloud && tab === 'mine');
  const rab3List = useStickerList('rab3', uid, cloud && tab === 'rab3');
  const officialIds = useMemo(() => new Set(packs.filter((p) => p.type === 'official').map((p) => p.id)), [packs]);
  const knownStickers = useMemo(() => {
    const m = new Map<string, Sticker>();
    [...(packStickers || []), ...(mineList || []), ...(rab3List || [])].forEach((s) => m.set(s.key, s));
    return m;
  }, [packStickers, mineList, rab3List]);

  let items: Item[] | null = null;
  let empty = '';
  let extra: Item[] = [];
  if (tab === 'recent') {
    items = prefs.recent.map((key) => ({ key, sticker: knownStickers.get(key) }));
    empty = 'اللي ترسله يطلع هنا';
  } else if (tab === 'fav') {
    items = prefs.favorites.map((key) => ({ key, sticker: knownStickers.get(key) }));
    empty = 'اضغط مطوّل على أي ملصق وحطه بالمفضلة ⭐';
  } else if (tab === 'mine') {
    items = cloud ? (mineList ? mineList.map((s) => ({ key: s.key, sticker: s })) : null) : [];
    extra = legacyMine.map((key) => ({ key }));
    empty = 'ما سوّيت ملصقات للحين، اضغط ➕ وسوّ أول ملصق';
  } else if (tab === 'rab3') {
    items = rab3List ? rab3List.filter((s) => !officialIds.has(s.packId)).map((s) => ({ key: s.key, sticker: s })) : null;
    empty = 'الربع ما شاركوا ملصقات للحين';
  } else if (tab === BUILTIN_PACK_ID) {
    items = BUILTIN_PACK.stickers.map((s) => ({ key: s.key, label: s.label }));
  } else if (openPack) {
    items = packStickers ? packStickers.map((s) => ({ key: s.key, sticker: s })) : null;
    empty = 'هالحزمة فاضية';
  }

  /* ---- Long-press a sticker: big preview ---- */
  const [preview, setPreview] = useState<Item | null>(null);
  const pressTimer = useRef<number | null>(null);
  const pressAt = useRef<{ x: number; y: number } | null>(null);
  const suppress = useRef(false);
  const cancelPress = () => {
    if (pressTimer.current != null) window.clearTimeout(pressTimer.current);
    pressTimer.current = null;
  };
  const cellHandlers = (it: Item) => ({
    onPointerDown: (e: React.PointerEvent) => {
      suppress.current = false;
      pressAt.current = { x: e.clientX, y: e.clientY };
      cancelPress();
      pressTimer.current = window.setTimeout(() => {
        suppress.current = true;
        navigator.vibrate?.(10);
        setPreview(it);
      }, 420);
    },
    onPointerMove: (e: React.PointerEvent) => {
      const o = pressAt.current;
      if (o && Math.hypot(e.clientX - o.x, e.clientY - o.y) > 10) cancelPress();
    },
    onPointerUp: cancelPress,
    onPointerCancel: cancelPress,
    onPointerLeave: cancelPress,
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      cancelPress();
      suppress.current = true;
      setPreview(it);
    },
    onClick: () => {
      if (suppress.current) {
        suppress.current = false;
        return;
      }
      onSend(it.key);
    },
  });

  /* ---- Long-press a tab and drag it ---- */
  const barRef = useRef<HTMLDivElement | null>(null);
  const tabTimer = useRef<number | null>(null);
  const tabAt = useRef<{ x: number; y: number } | null>(null);
  const dragging = useRef<string | null>(null);
  const tabSuppress = useRef(false);
  useEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    // While dragging a tab the bar must not scroll.
    const stop = (e: TouchEvent) => {
      if (dragging.current) e.preventDefault();
    };
    bar.addEventListener('touchmove', stop, { passive: false });
    return () => bar.removeEventListener('touchmove', stop);
  }, []);
  const tabHandlers = (id: string) => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      tabSuppress.current = false;
      tabAt.current = { x: e.clientX, y: e.clientY };
      const target = e.currentTarget;
      const pid = e.pointerId;
      if (tabTimer.current != null) window.clearTimeout(tabTimer.current);
      tabTimer.current = window.setTimeout(() => {
        tabTimer.current = null;
        dragging.current = id;
        tabSuppress.current = true;
        navigator.vibrate?.(12);
        try {
          target.setPointerCapture(pid);
        } catch {
          /* ignore */
        }
        setDragTabs(orderedTabs);
      }, 380);
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (!dragging.current) {
        const o = tabAt.current;
        if (o && Math.hypot(e.clientX - o.x, e.clientY - o.y) > 8 && tabTimer.current != null) {
          window.clearTimeout(tabTimer.current);
          tabTimer.current = null;
        }
        return;
      }
      const bar = barRef.current;
      if (!bar) return;
      const cells = [...bar.querySelectorAll<HTMLElement>('[data-tab]')];
      const over = cells.find((c) => {
        const r = c.getBoundingClientRect();
        return e.clientX >= r.left && e.clientX <= r.right;
      });
      const overId = over?.dataset.tab;
      if (!overId || overId === dragging.current || overId === 'make') return;
      setDragTabs((cur) => {
        const list = [...(cur || orderedTabs)];
        const from = list.indexOf(dragging.current!);
        const to = list.indexOf(overId);
        if (from < 0 || to < 0) return cur;
        list.splice(from, 1);
        list.splice(to, 0, dragging.current!);
        return list;
      });
      // Near the edges: scroll the bar along.
      const r = bar.getBoundingClientRect();
      if (e.clientX < r.left + 30) bar.scrollLeft -= 8;
      else if (e.clientX > r.right - 30) bar.scrollLeft += 8;
    },
    onPointerUp: () => {
      if (tabTimer.current != null) window.clearTimeout(tabTimer.current);
      tabTimer.current = null;
      if (dragging.current) {
        dragging.current = null;
        const cur = dragTabsRef.current;
        if (cur && cur.join() !== orderedTabs.join()) setStickerTabOrder(uid, cur);
        setDragTabs(null);
      }
    },
    onPointerCancel: () => {
      if (tabTimer.current != null) window.clearTimeout(tabTimer.current);
      tabTimer.current = null;
      dragging.current = null;
      setDragTabs(null);
    },
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    onClick: () => {
      if (tabSuppress.current) {
        tabSuppress.current = false;
        return;
      }
      setTab(id);
    },
  });

  const tabIcon = (id: string) => {
    const cls = 'h-[22px] w-[22px]';
    if (id === 'recent') return <Clock weight="duotone" color={GOLD} className={cls} />;
    if (id === 'fav') return <Star weight="duotone" color={GOLD} className={cls} />;
    if (id === 'mine') return <HandWaving weight="duotone" color={GOLD} className={cls} />;
    if (id === 'rab3') return <UsersThree weight="duotone" color={GOLD} className={cls} />;
    if (id === BUILTIN_PACK_ID) return <StickerPhosphorIcon value={BUILTIN_PACK.icon} className={cls} />;
    const p = packById.get(id);
    return p ? <PackIcon iconRef={p.iconRef} name={p.name} size={24} /> : null;
  };
  const tabLabel = (id: string) =>
    id === 'recent'
      ? 'آخر شي'
      : id === 'fav'
        ? 'المفضلة'
        : id === 'mine'
          ? 'ملصقاتي'
          : id === 'rab3'
            ? 'الربع'
            : id === BUILTIN_PACK_ID
              ? BUILTIN_PACK.name
              : packById.get(id)?.name || '';

  const title = tab === BUILTIN_PACK_ID || openPack ? tabLabel(tab) : '';
  const previewSticker = preview?.sticker || null;

  return (
    <div
      dir="rtl"
      style={{ height, fontFamily: "'Tajawal', 'Cairo', sans-serif" }}
      className="chat-fade-in flex shrink-0 flex-col border-t border-[#D4AF37]/15 bg-[#160D07]"
      data-sticker-panel
    >
      {/* Tabs */}
      <div ref={barRef} className="flex shrink-0 items-center gap-0.5 overflow-x-auto overscroll-contain border-b border-[#D4AF37]/10 px-1.5 py-1 [scrollbar-width:none]">
        {tabs.map((id) => (
          <button
            key={id}
            type="button"
            data-tab={id}
            aria-label={tabLabel(id)}
            aria-pressed={tab === id}
            {...tabHandlers(id)}
            className={`chat-no-callout flex h-10 w-11 shrink-0 select-none items-center justify-center rounded-xl transition-[background,transform] ${
              tab === id ? 'bg-[#D4AF37]/18' : ''
            } ${dragging.current === id ? 'scale-110 bg-[#D4AF37]/30 ring-1 ring-[#D4AF37]/60' : ''}`}
            style={{ touchAction: dragging.current ? 'none' : 'pan-x' }}
          >
            {tabIcon(id)}
          </button>
        ))}
        {cloud && onMake && (
          <button
            type="button"
            data-tab="make"
            onClick={onMake}
            aria-label="سوّ ملصق"
            className="flex h-10 shrink-0 items-center gap-1 rounded-xl px-2.5 text-[12.5px] font-extrabold text-[#F0CF7C]"
          >
            <Plus weight="bold" className="h-4 w-4" />
            سوّ ملصق
          </button>
        )}
      </div>

      {/* Grid */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-[calc(env(safe-area-inset-bottom)+8px)] pt-1.5">
        {title && <p className="mb-1 px-1 text-[11.5px] font-extrabold text-[#B9A68A]">{title}</p>}
        {tab === 'mine' && cloud && onManage && (
          <button
            type="button"
            onClick={onManage}
            className="mb-2 flex w-full items-center justify-between rounded-xl bg-[#2B1D13] px-3 py-2 text-[12.5px] font-extrabold text-[#F0CF7C]"
          >
            <span>رتّب ملصقاتي · ارفع · استورد</span>
            {legacyMine.length > 0 && <span className="text-[11.5px] font-bold text-[#B9A68A]">انقل القديمة للسحابة</span>}
          </button>
        )}
        {items == null ? (
          <div className="grid grid-cols-4 gap-1.5">
            {Array.from({ length: 8 }, (_, i) => (
              <div key={i} className="aspect-square animate-pulse rounded-2xl bg-white/5" />
            ))}
          </div>
        ) : items.length === 0 && extra.length === 0 ? (
          <p className="px-4 py-8 text-center text-[13px] text-[#8E7963]">{empty}</p>
        ) : (
          <>
            <Grid items={items} handlers={cellHandlers} />
            {extra.length > 0 && (
              <>
                <p className="mb-1 mt-3 px-1 text-[11.5px] font-extrabold text-[#B9A68A]">على جوالك</p>
                <Grid items={extra} handlers={cellHandlers} />
              </>
            )}
          </>
        )}
      </div>

      {preview && (
        <StickerPreview
          value={preview.key}
          sticker={previewSticker}
          pack={previewSticker ? packById.get(previewSticker.packId) || null : null}
          uid={uid}
          isAdmin={isAdmin}
          nameOf={nameOf}
          isFavorite={prefs.favorites.includes(preview.key)}
          onToggleFavorite={cloud ? () => toggleFavoriteSticker(uid, preview.key) : undefined}
          onSend={() => {
            onSend(preview.key);
            setPreview(null);
          }}
          onEdit={
            onEdit
              ? (s) => {
                  setPreview(null);
                  onEdit(s);
                }
              : undefined
          }
          onDelete={async (s) => {
            setPreview(null);
            await deleteSticker(s, s.createdBy === uid).catch(() => {});
            dropStickerFromPrefs(uid, s.key);
          }}
          extra={
            onRemoveLegacy && /^(media|video):/.test(preview.key)
              ? {
                  label: 'شيله من ملصقاتي',
                  onClick: () => {
                    onRemoveLegacy(preview.key);
                    setPreview(null);
                  },
                }
              : null
          }
          onClose={() => setPreview(null)}
        />
      )}
    </div>
  );
};

const Grid: React.FC<{ items: Item[]; handlers: (it: Item) => Record<string, unknown> }> = ({ items, handlers }) => (
  <div className="grid grid-cols-4 gap-1.5">
    {items.map((it) => (
      <button
        key={it.key}
        type="button"
        aria-label={it.label || 'ملصق'}
        {...handlers(it)}
        className="chat-no-callout flex aspect-square select-none flex-col items-center justify-center rounded-2xl transition-transform active:scale-90 active:bg-white/5"
      >
        <StickerView value={it.key} size={it.label ? 44 : 68} />
        {it.label && <span className="mt-0.5 text-[10.5px] font-bold text-[#B9A68A]">{it.label}</span>}
      </button>
    ))}
  </div>
);
