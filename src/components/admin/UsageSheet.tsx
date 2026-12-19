/**
 * «استهلاك Firebase» and «الأخطاء» — the admin's charts, from the Hub (src/usage/*, the Hub's
 * use:get / err:get). Reading them costs nothing in Firebase.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowClockwise, X } from '@phosphor-icons/react';
import type { Member } from '../../types/diwaniya';
import { hubReady, hubSend, onHub } from '../../realtime/hub';

type Pair = [number, number];
interface UseData {
  day: string;
  today: string;
  days: Record<string, Pair>;
  hours: Record<string, Pair>;
  sections: Record<string, Pair>;
  members: Record<string, Pair>;
  memberSections: Record<string, Record<string, Pair>>;
  quota: Pair;
  quotaSince: string;
}
interface ErrRow {
  s: string;
  day: string;
  m: string;
  w: string;
  p: string;
  v: string;
  ua: string;
  n: number;
  f: number;
  l: number;
  u: Record<string, number>;
  nm: Record<string, string>;
}

const QUOTA_R = 50_000;
const QUOTA_W = 20_000;
const READ = '#D4AF37';
const WRITE = '#E0674F';

/** What each collection is, in the members' words. */
const SECTION_NAMES: Record<string, string> = {
  groupMessages: 'رسايل الديوانية',
  memories: 'جدار الذكريات',
  privateThreads: 'قائمة الخاص',
  'privateThreads/messages': 'رسايل الخاص',
  members: 'الأعضاء',
  users: 'الحسابات',
  'users/prefs': 'إعدادات الأعضاء',
  'users/gameSaves': 'سيفات الألعاب',
  memberPrivate: 'بيانات خاصة (الموقع)',
  admins: 'المشرفين',
  userReads: 'غير المقروء',
  chatPins: 'الرسايل المثبتة',
  diwaniya: 'الديوانية',
  diwaniyaSettings: 'إعدادات الديوانية',
  radio: 'الراديو',
  radioQueue: 'طابور الراديو',
  radioClock: 'ساعة الراديو',
  prayerTimes: 'مواقيت الصلاة',
  guestInvites: 'دعوات الضيوف',
  guestSessions: 'الضيوف',
  events: 'المناسبات',
  'events/rsvps': 'الحضور',
  collections: 'الجمعية',
  'collections/contributions': 'دفعات الجمعية',
  gameInvites: 'دعوات التحدي',
  gameStats: 'لوحة الأبطال',
  plot4Games: 'Plot4',
  plot4Pairs: 'Plot4 (المواجهات)',
  arcaneGames: 'Arcane Decks',
  se2dGames: 'SE2D',
  colorizeGames: 'Colorize',
  sharedGames: 'رف المحاكي',
  stickerPacks: 'حزم الملصقات',
  stickers: 'الملصقات',
  media: 'ملفات احتياط',
  voiceChunks: 'بصمات احتياط',
  stories: 'الستوري',
  'stories/views': 'مشاهدات الستوري',
  other: 'غيرها',
};
const sectionName = (s: string) => SECTION_NAMES[s] || s;

const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
const short = (n: number) => (n >= 10_000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(Math.round(n)));
const AR_DAYS = ['أحد', 'اثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت'];
const dayLabel = (d: string) => {
  const dt = new Date(`${d}T12:00:00Z`);
  return `${AR_DAYS[dt.getUTCDay()]} ${dt.getUTCDate()}/${dt.getUTCMonth() + 1}`;
};
const ago = (ms: number) => {
  const m = Math.max(0, Math.round((Date.now() - ms) / 60_000));
  if (m < 1) return 'الحين';
  if (m < 60) return `قبل ${m} دقيقة`;
  const h = Math.round(m / 60);
  return h < 24 ? `قبل ${h} ساعة` : `قبل ${Math.round(h / 24)} يوم`;
};

/** Two bars (reads, writes) per slot; tap a slot to pick it. */
const Bars: React.FC<{
  rows: { key: string; label: string; v: Pair }[];
  picked?: string;
  onPick?: (key: string) => void;
  height?: number;
  everyLabel?: number;
}> = ({ rows, picked, onPick, height = 120, everyLabel = 1 }) => {
  const max = Math.max(1, ...rows.map((r) => Math.max(r.v[0], r.v[1])));
  const W = 320;
  const slot = W / Math.max(1, rows.length);
  const bw = Math.max(2, Math.min(10, slot / 2 - 1.5));
  return (
    <svg viewBox={`0 0 ${W} ${height + 22}`} className="w-full" style={{ direction: 'ltr' }}>
      {[0.25, 0.5, 0.75, 1].map((f) => (
        <line key={f} x1={0} x2={W} y1={height - f * height} y2={height - f * height} stroke="#D4AF37" strokeOpacity={0.08} />
      ))}
      <text x={W} y={9} textAnchor="end" fontSize={8} fill="#B9A590">{short(max)}</text>
      {rows.map((r, i) => {
        const x = i * slot + slot / 2;
        const rh = (r.v[0] / max) * (height - 12);
        const wh = (r.v[1] / max) * (height - 12);
        const on = picked === r.key;
        return (
          <g key={r.key} onClick={onPick ? () => onPick(r.key) : undefined} style={{ cursor: onPick ? 'pointer' : undefined }}>
            <rect x={i * slot} y={0} width={slot} height={height + 22} fill={on ? '#D4AF37' : 'transparent'} fillOpacity={on ? 0.1 : 0} />
            <rect x={x - bw - 0.5} y={height - rh} width={bw} height={rh} rx={1.5} fill={READ} />
            <rect x={x + 0.5} y={height - wh} width={bw} height={wh} rx={1.5} fill={WRITE} />
            {i % everyLabel === 0 && (
              <text x={x} y={height + 13} textAnchor="middle" fontSize={8} fill={on ? '#F3D98B' : '#B9A590'}>
                {r.label}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
};

/** A row with a name and its two numbers as horizontal bars. */
const Row: React.FC<{ name: React.ReactNode; v: Pair; max: number; onClick?: () => void; open?: boolean }> = ({ name, v, max, onClick, open }) => (
  <button type="button" onClick={onClick} disabled={!onClick} className={`w-full rounded-xl px-3 py-2 text-right ${open ? 'bg-[#2B1D13]' : ''} disabled:cursor-default`}>
    <div className="flex items-center justify-between gap-2 text-xs">
      <span className="truncate font-bold text-[#F7EFE4]">{name}</span>
      <span className="shrink-0 tabular-nums text-[#B9A590]">
        <span style={{ color: READ }}>{fmt(v[0])}</span> · <span style={{ color: WRITE }}>{fmt(v[1])}</span>
      </span>
    </div>
    <div className="mt-1 space-y-0.5" style={{ direction: 'ltr' }}>
      <div className="h-1.5 rounded-full" style={{ width: `${Math.max(1, (v[0] / max) * 100)}%`, background: READ }} />
      <div className="h-1.5 rounded-full" style={{ width: `${Math.max(1, (v[1] / max) * 100)}%`, background: WRITE }} />
    </div>
  </button>
);

const Card: React.FC<{ title: string; hint?: string; children: React.ReactNode }> = ({ title, hint, children }) => (
  <section className="rounded-2xl border border-[#D4AF37]/20 bg-[#1E130C] p-3">
    <h4 className="font-display text-sm font-bold text-[#F3D98B]">{title}</h4>
    {hint && <p className="mt-0.5 text-[11px] text-[#B9A590]">{hint}</p>}
    <div className="mt-2">{children}</div>
  </section>
);

const Meter: React.FC<{ label: string; used: number; of: number; color: string }> = ({ label, used, of, color }) => {
  const pct = Math.min(100, (used / of) * 100);
  const hot = pct >= 80;
  return (
    <div>
      <div className="flex items-center justify-between text-xs">
        <span className="font-bold text-[#F7EFE4]">{label}</span>
        <span className={`tabular-nums ${hot ? 'text-[#E0674F] font-bold' : 'text-[#B9A590]'}`}>
          {fmt(used)} من {fmt(of)} ({Math.round(pct)}٪)
        </span>
      </div>
      <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-[#2B1D13]" style={{ direction: 'ltr' }}>
        <div className="h-full rounded-full" style={{ width: `${Math.max(1, pct)}%`, background: hot ? WRITE : color }} />
      </div>
    </div>
  );
};

export const UsageSheet: React.FC<{ members: Member[]; onClose: () => void }> = ({ members, onClose }) => {
  const [tab, setTab] = useState<'use' | 'err'>('use');
  const [data, setData] = useState<UseData | null>(null);
  const [errs, setErrs] = useState<ErrRow[] | null>(null);
  const [day, setDay] = useState('');
  const [openUid, setOpenUid] = useState<string | null>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'off'>('loading');

  const nameOf = useCallback(
    (uid: string) => {
      const m = members.find((x) => x.uid === uid);
      return m?.displayName || (uid === 'alemarabot' ? 'البوت' : 'عضو');
    },
    [members],
  );

  const load = useCallback(async (want = '') => {
    setState('loading');
    const ok = await hubReady(6000);
    if (!ok || !hubSend({ t: 'use:get', day: want })) {
      setState('off');
      return;
    }
    hubSend({ t: 'err:get' });
  }, []);

  useEffect(() => {
    const offUse = onHub('use:data', (m) => {
      setData(m as unknown as UseData);
      setDay(String(m.day || ''));
      setState('ok');
    });
    const offErr = onHub('err:data', (m) => setErrs((m.list as ErrRow[]) || []));
    void load();
    return () => {
      offUse();
      offErr();
    };
  }, [load]);

  const dayRows = useMemo(() => {
    if (!data) return [];
    const out: { key: string; label: string; v: Pair }[] = [];
    for (let i = 13; i >= 0; i -= 1) {
      const d = new Date(Date.parse(`${data.today}T12:00:00Z`) - i * 86400_000).toISOString().slice(0, 10);
      const dt = new Date(`${d}T12:00:00Z`);
      out.push({ key: d, label: `${dt.getUTCDate()}`, v: data.days[d] || [0, 0] });
    }
    return out;
  }, [data]);

  const hourRows = useMemo(
    () =>
      Array.from({ length: 24 }, (_, h) => {
        const k = String(h).padStart(2, '0');
        return { key: k, label: k, v: (data?.hours[k] || [0, 0]) as Pair };
      }),
    [data],
  );

  const sorted = (o: Record<string, Pair> | undefined) => Object.entries(o || {}).sort((a, b) => b[1][0] + b[1][1] - (a[1][0] + a[1][1]));
  const sections = sorted(data?.sections);
  const people = sorted(data?.members);
  const maxOf = (rows: [string, Pair][]) => Math.max(1, ...rows.map(([, v]) => Math.max(v[0], v[1])));
  const dayTotal = data?.days[day] || [0, 0];

  return (
    <div dir="rtl" className="fixed inset-0 z-[80] flex flex-col bg-[#140C07]">
      <header className="flex items-center gap-2 border-b border-[#D4AF37]/15 px-4 pb-3" style={{ paddingTop: 'calc(env(safe-area-inset-top) + 12px)' }}>
        <h3 className="flex-1 font-display text-lg font-extrabold text-[#F3D98B]">لوحة المراقبة</h3>
        <button type="button" aria-label="تحديث" onClick={() => void load(day === data?.today ? '' : day)} className="rounded-full p-2 text-[#F3D98B] active:bg-[#2B1D13]">
          <ArrowClockwise className="h-5 w-5" />
        </button>
        <button type="button" aria-label="إغلاق" onClick={onClose} className="rounded-full p-2 text-[#F3D98B] active:bg-[#2B1D13]">
          <X className="h-5 w-5" />
        </button>
      </header>

      <div className="flex gap-2 px-4 pt-3">
        {(
          [
            ['use', '📊 استهلاك Firebase'],
            ['err', `🛠️ الأخطاء${errs?.length ? ` (${errs.length})` : ''}`],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`flex-1 rounded-full py-2 text-sm font-bold ${tab === k ? 'bg-[#D4AF37] text-[#140C07]' : 'bg-[#2B1D13] text-[#F3D98B]'}`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 24px)' }}>
        {state === 'off' && <p className="py-10 text-center text-sm text-[#B9A590]">الخط المباشر مو متصل الحين. جرّب بعد شوي.</p>}
        {state === 'loading' && !data && (
          <div className="flex justify-center py-16">
            <span className="h-8 w-8 animate-spin rounded-full border-2 border-[#D4AF37] border-t-transparent" />
          </div>
        )}

        {tab === 'use' && data && (
          <>
            <div className="flex items-center justify-center gap-4 text-[11px] text-[#B9A590]">
              <span className="flex items-center gap-1"><i className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: READ }} /> قراءات</span>
              <span className="flex items-center gap-1"><i className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: WRITE }} /> كتابات</span>
            </div>

            <Card title="حصة اليوم" hint={`من الساعة ١١ الصبح (${dayLabel(data.quotaSince.slice(0, 10))}) لين الحين`}>
              <div className="space-y-2.5">
                <Meter label="القراءات" used={data.quota[0]} of={QUOTA_R} color={READ} />
                <Meter label="الكتابات" used={data.quota[1]} of={QUOTA_W} color={WRITE} />
              </div>
            </Card>

            <Card title="آخر ١٤ يوم" hint="اضغط على يوم تشوف تفاصيله">
              <Bars rows={dayRows} picked={day} onPick={(d) => void load(d)} />
            </Card>

            <Card title={`${dayLabel(day)}: ساعة بساعة`} hint={`المجموع: ${fmt(dayTotal[0])} قراءة و${fmt(dayTotal[1])} كتابة`}>
              <Bars rows={hourRows} everyLabel={3} height={100} />
            </Card>

            <Card title="وش اللي ياكل الحصة" hint="حسب القسم، لنفس اليوم">
              {sections.length === 0 ? (
                <p className="text-xs text-[#B9A590]">ما فيه شي لهاليوم.</p>
              ) : (
                <div className="space-y-0.5">
                  {sections.map(([s, v]) => (
                    <Row key={s} name={sectionName(s)} v={v} max={maxOf(sections)} />
                  ))}
                </div>
              )}
            </Card>

            <Card title="حسب العضو" hint="اضغط على أحد تشوف أقسامه">
              {people.length === 0 ? (
                <p className="text-xs text-[#B9A590]">ما فيه شي لهاليوم.</p>
              ) : (
                <div className="space-y-0.5">
                  {people.map(([uid, v]) => {
                    const mine = sorted(data.memberSections[uid]);
                    const open = openUid === uid;
                    return (
                      <div key={uid}>
                        <Row name={nameOf(uid)} v={v} max={maxOf(people)} open={open} onClick={() => setOpenUid(open ? null : uid)} />
                        {open && (
                          <div className="mr-4 border-r border-[#D4AF37]/20 pr-1">
                            {mine.map(([s, sv]) => (
                              <Row key={s} name={sectionName(s)} v={sv} max={maxOf(mine)} />
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>

            <p className="px-2 text-center text-[11px] leading-5 text-[#B9A590]">
              الأرقام من جوالات الشباب نفسها، فهي تقريبية: قريبة من أرقام Google بس مو نفسها بالضبط. قراءات قواعد الحماية ما تنحسب هنا، والجوال اللي ما فتح التطبيق من يوم يوصل رقمه لما يفتح.
            </p>
          </>
        )}

        {tab === 'err' && (
          <>
            {errs === null ? (
              state !== 'off' && (
                <div className="flex justify-center py-16">
                  <span className="h-8 w-8 animate-spin rounded-full border-2 border-[#D4AF37] border-t-transparent" />
                </div>
              )
            ) : errs.length === 0 ? (
              <p className="py-10 text-center text-sm text-[#B9A590]">ما فيه أخطاء آخر ٣ أيام 👌</p>
            ) : (
              errs.map((e) => (
                <section key={`${e.day}|${e.s}`} className="rounded-2xl border border-[#E0674F]/25 bg-[#1E130C] p-3">
                  <p className="break-words text-sm font-bold text-[#F7EFE4]" style={{ direction: 'ltr', textAlign: 'left' }}>
                    {e.m}
                  </p>
                  <div className="mt-1.5 space-y-0.5 text-[11px] text-[#B9A590]">
                    <p>
                      <b className="text-[#F3D98B]">×{fmt(e.n)}</b> عند {Object.values(e.nm).join('، ') || `${Object.keys(e.u).length} أعضاء`} · آخر مرة {ago(e.l)}
                    </p>
                    {e.p && (
                      <p>
                        الصفحة: <span dir="ltr">{e.p}</span>
                      </p>
                    )}
                    {e.ua && <p>الجوال: {e.ua}</p>}
                    {e.w && (
                      <p className="break-all" style={{ direction: 'ltr', textAlign: 'left' }}>
                        {e.w}
                      </p>
                    )}
                    {e.v && <p>النسخة: {e.v}</p>}
                  </div>
                </section>
              ))
            )}
          </>
        )}
      </div>
    </div>
  );
};

export default UsageSheet;
