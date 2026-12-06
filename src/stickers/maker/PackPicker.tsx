import React, { useState } from 'react';
import { Check, Plus } from '@phosphor-icons/react';
import { PackIcon } from '../PackIcon';
import type { StickerPack } from '../stickerStore';
import type { PackChoice } from './saveSticker';

const ICONS = ['😂', '🔥', '❤️', '😎', '🐪', '☕', '👑', '🌙', '😍', '👍', '🤣', '🎉'];

/** «وين تحطه؟»: one of his packs, or a new one (name, icon, who sees it). */
export const PackPicker: React.FC<{
  packs: StickerPack[];
  uid: string;
  isAdmin?: boolean;
  busy?: boolean;
  /** The admin panel: only official packs. */
  officialOnly?: boolean;
  onPick: (c: PackChoice) => void;
}> = ({ packs, uid, isAdmin, busy, officialOnly, onPick }) => {
  const mine = packs.filter((p) => (p.type === 'official' ? isAdmin : !officialOnly && p.ownerUid === uid));
  const [creating, setCreating] = useState(mine.length === 0);
  const [name, setName] = useState(mine.length === 0 && !officialOnly ? 'ملصقاتي' : '');
  const [icon, setIcon] = useState('😂');
  const [shared, setShared] = useState(true);
  const [official, setOfficial] = useState(!!officialOnly);
  return (
    <div className="space-y-2">
      {!creating && (
        <>
          <p className="text-[13px] font-extrabold text-[#B9A68A]">وين تحطه؟</p>
          <div className="max-h-[38dvh] space-y-1.5 overflow-y-auto overscroll-contain">
            {mine.map((p) => (
              <button
                key={p.id}
                type="button"
                disabled={busy}
                onClick={() => onPick({ pack: p })}
                className="flex min-h-[52px] w-full items-center gap-3 rounded-2xl bg-[#2B1D13] px-3 text-right active:bg-[#352418] disabled:opacity-60"
              >
                <PackIcon iconRef={p.iconRef} name={p.name} size={28} />
                <span className="min-w-0 flex-1 truncate text-[15px] font-bold text-[#F1E6D4]">{p.name}</span>
                <span className="text-[11.5px] text-[#8E7963]">
                  {p.type === 'official' ? 'رسمية' : p.visibility === 'shared' ? 'للربع' : 'لي بس'}
                </span>
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setCreating(true)}
            className="flex h-12 w-full items-center justify-center gap-1.5 rounded-2xl border border-dashed border-[#D4AF37]/40 text-[14px] font-extrabold text-[#F0CF7C]"
          >
            <Plus weight="bold" className="h-4 w-4" />
            حزمة جديدة
          </button>
        </>
      )}
      {creating && (
        <div className="space-y-2.5">
          <p className="text-[13px] font-extrabold text-[#B9A68A]">حزمة جديدة</p>
          <input
            value={name}
            onChange={(e) => setName(e.target.value.slice(0, 30))}
            placeholder="اسم الحزمة"
            className="h-12 w-full rounded-2xl border border-[#D4AF37]/25 bg-[#2B1D13] px-3 text-[16px] text-[#F1E6D4] placeholder:text-[#8E7963] focus:outline-none"
          />
          <div className="flex flex-wrap gap-1.5">
            {ICONS.map((e) => (
              <button
                key={e}
                type="button"
                onClick={() => setIcon(e)}
                className={`flex h-10 w-10 items-center justify-center rounded-xl text-[22px] ${icon === e ? 'bg-[#D4AF37]/25 ring-1 ring-[#D4AF37]' : 'bg-[#2B1D13]'}`}
              >
                {e}
              </button>
            ))}
          </div>
          {!official && (
            <div className="flex gap-2">
              {[
                { v: false, label: 'لي بس' },
                { v: true, label: 'للربع كلهم' },
              ].map((o) => (
                <button
                  key={o.label}
                  type="button"
                  onClick={() => setShared(o.v)}
                  className={`flex h-11 flex-1 items-center justify-center gap-1 rounded-2xl text-[14px] font-bold ${
                    shared === o.v ? 'bg-[#D4AF37]/25 text-[#F0CF7C] ring-1 ring-[#D4AF37]' : 'bg-[#2B1D13] text-[#B9A68A]'
                  }`}
                >
                  {shared === o.v && <Check weight="bold" className="h-4 w-4" />}
                  {o.label}
                </button>
              ))}
            </div>
          )}
          {isAdmin && !officialOnly && (
            <label className="flex items-center gap-2 text-[13px] font-bold text-[#B9A68A]">
              <input type="checkbox" checked={official} onChange={(e) => setOfficial(e.target.checked)} />
              حزمة رسمية (للكل)
            </label>
          )}
          <div className="flex gap-2">
            {mine.length > 0 && (
              <button
                type="button"
                onClick={() => setCreating(false)}
                className="h-12 flex-1 rounded-2xl bg-[#2B1D13] text-[14.5px] font-bold text-[#F1E6D4]"
              >
                رجوع
              </button>
            )}
            <button
              type="button"
              disabled={busy || !name.trim()}
              onClick={() =>
                onPick({
                  create: {
                    name: name.trim(),
                    iconRef: `emoji:${icon}`,
                    type: official ? 'official' : shared ? 'community' : 'personal',
                  },
                })
              }
              style={{ background: 'linear-gradient(145deg,#F3D98B,#C99A3A)' }}
              className="h-12 flex-[2] rounded-2xl text-[14.5px] font-extrabold text-[#1A110B] disabled:opacity-50"
            >
              احفظ فيها
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
