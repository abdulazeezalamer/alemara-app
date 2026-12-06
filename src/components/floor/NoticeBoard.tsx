import React, { useEffect, useState } from 'react';
import { useMemberNames } from '../../utils/memberNames';
import { SavedToast } from '../NameEditSheet';
import type { FloorBox } from './DiwaniyaFloor';
import { FloorSlot } from './DiwaniyaFloor';
import { FloorSheet } from './FloorSheet';
import {
  AnnouncementEditor,
  ageLabel,
  isAnnouncementSeen,
  markAnnouncementSeen,
  useAnnouncement,
} from './announcement';

/** لوحة الإعلانات: a small cork board in a wooden frame with the admin's note pinned on it. */
export const NoticeBoard: React.FC<{ box: FloorBox; currentUid: string; isAdmin: boolean }> = ({
  box,
  currentUid,
  isAdmin,
}) => {
  const ann = useAnnouncement(true);
  const names = useMemberNames();
  const [sheet, setSheet] = useState<null | 'read' | 'edit'>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [seenTick, setSeenTick] = useState(0);
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 2200);
    return () => window.clearTimeout(t);
  }, [toast]);

  const u = box.u;
  const isNew = !!ann && !isAnnouncementSeen(ann) && seenTick >= 0;
  const by = ann ? names.getFirstName(ann.updatedBy, 'المدير') : '';

  const open = (mode: 'read' | 'edit') => {
    if (ann) {
      markAnnouncementSeen(ann);
      setSeenTick((n) => n + 1);
    }
    setSheet(mode);
  };

  return (
    <>
      <FloorSlot
        box={box}
        label={ann ? `لوحة الإعلانات: ${ann.text}` : 'لوحة الإعلانات: ما فيه إعلانات'}
        onClick={() => open('read')}
        onLongPress={isAdmin ? () => open('edit') : undefined}
        tilt={1.5}
      >
        {/* Wooden frame */}
        <span className="floor-wood absolute inset-0 rounded-[6px]" style={{ padding: 4 * u }}>
          {/* Cork */}
          <span
            className="relative block h-full w-full overflow-hidden rounded-[3px]"
            style={{
              background:
                'radial-gradient(circle at 20% 30%, rgba(90,50,20,0.35) 0 1px, transparent 1.5px) 0 0/6px 6px,' +
                'radial-gradient(circle at 70% 60%, rgba(255,230,180,0.25) 0 1px, transparent 1.5px) 0 0/7px 7px,' +
                'linear-gradient(160deg, #c88d55 0%, #b0763f 60%, #9c6634 100%)',
              boxShadow: 'inset 0 1px 3px rgba(0,0,0,0.45)',
            }}
          >
            {/* Pinned paper */}
            <span
              className="floor-ivory absolute flex flex-col text-right shadow-[0_2px_4px_rgba(0,0,0,0.35)]"
              style={{
                inset: `${6 * u}px ${9 * u}px ${5 * u}px ${12 * u}px`,
                padding: `${6 * u}px ${6 * u}px ${4 * u}px`,
                transform: 'rotate(-2deg)',
                borderRadius: 2,
              }}
            >
              {/* Push pin */}
              <span
                aria-hidden
                className="absolute rounded-full"
                style={{
                  top: -2.5 * u,
                  left: '50%',
                  width: 7 * u,
                  height: 7 * u,
                  marginLeft: -3.5 * u,
                  background: 'radial-gradient(circle at 35% 35%, #ff8a80, #c62828 55%, #7f1010)',
                  boxShadow: '0 1px 2px rgba(0,0,0,0.5)',
                }}
              />
              {ann ? (
                <>
                  <span
                    dir="auto"
                    className="font-bold text-[#3B2412]"
                    style={{
                      fontSize: 8.4 * u,
                      lineHeight: 1.3,
                      display: '-webkit-box',
                      WebkitLineClamp: 3,
                      WebkitBoxOrient: 'vertical',
                      overflow: 'hidden',
                    }}
                  >
                    {ann.text}
                  </span>
                  <span className="mt-auto truncate text-[#8A6A45]" style={{ fontSize: 6.8 * u, lineHeight: 1.2 }}>
                    {by} · {ageLabel(ann.updatedAt)}
                  </span>
                </>
              ) : (
                <span className="m-auto font-bold text-[#B39A7A]" style={{ fontSize: 8.6 * u }}>
                  ما فيه إعلانات
                </span>
              )}
            </span>
          </span>
        </span>
        {isNew && (
          <span
            className="absolute flex items-center justify-center rounded-full font-extrabold text-white shadow"
            style={{
              top: -4 * u,
              left: -4 * u,
              fontSize: 6.8 * u,
              padding: `${1 * u}px ${4 * u}px`,
              background: 'linear-gradient(180deg,#E5484D,#B3261E)',
              border: '1px solid rgba(255,255,255,0.7)',
            }}
          >
            جديد
          </span>
        )}
      </FloorSlot>

      {sheet && (
        <FloorSheet
          icon="📌"
          title="لوحة الإعلانات"
          subtitle={ann ? `${by} · ${ageLabel(ann.updatedAt)}` : 'ما فيه إعلانات الحين'}
          onClose={() => setSheet(null)}
        >
          {ann && sheet === 'read' && (
            <p dir="auto" className="whitespace-pre-wrap rounded-2xl border border-[#D4AF37]/25 bg-[#F4E9D3] px-4 py-4 text-[16px] font-bold leading-relaxed text-[#3B2412]">
              {ann.text}
            </p>
          )}
          {isAdmin && (sheet === 'edit' || !ann) && (
            <AnnouncementEditor
              current={ann}
              uid={currentUid}
              onDone={(msg) => {
                setSheet(null);
                setToast(msg);
              }}
            />
          )}
          {isAdmin && sheet === 'read' && ann && (
            <button
              type="button"
              onClick={() => setSheet('edit')}
              className="min-h-[46px] w-full rounded-2xl border border-[#D4AF37]/35 bg-[#140C07] text-[14px] font-bold text-[#F3D98B]"
            >
              ✏️ عدّل أو امسح الإعلان
            </button>
          )}
        </FloorSheet>
      )}
      {toast && <SavedToast text={toast} />}
    </>
  );
};
