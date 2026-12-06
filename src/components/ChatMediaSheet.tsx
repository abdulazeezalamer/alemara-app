import React, { useEffect, useMemo, useState } from 'react';
import { FileText, FilmStrip, ImagesSquare, LinkSimple, Play } from '@phosphor-icons/react';
import type { ChatMessage } from '../types/diwaniya';
import { fetchMediaDataUrl } from '../utils/media';
import { firstLink, linkHost } from '../utils/links';
import { formatRelativeArabic } from '../utils/arabicTime';
import { SHEET_PANEL, SheetPortal } from './SheetPortal';
import { LinkIcon, openLink } from './LinkPreview';

type Tab = 'media' | 'links' | 'files';

const toArabic = (n: number) => n.toLocaleString('ar-EG');

function Thumb({ mediaId }: { mediaId: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    fetchMediaDataUrl(mediaId)
      .then((u) => alive && u && u.startsWith('data:image/') && setSrc(u))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [mediaId]);
  return src ? (
    <img src={src} alt="" className="h-full w-full object-cover" loading="lazy" />
  ) : (
    <span className="block h-full w-full animate-pulse bg-[#2B1D13]" />
  );
}

/** «الوسائط والروابط والملفات» of one chat (from the messages already on the phone). */
export function ChatMediaSheet(props: {
  title: string;
  messages: ChatMessage[];
  nameOf: (uid: string, fallback: string) => string;
  onClose: () => void;
  onOpenMedia: (msg: ChatMessage) => void;
  onOpenFile: (msg: ChatMessage) => void;
  /** Loads older messages of this chat (only when asked: every page costs reads). */
  onLoadOlder?: () => Promise<number>;
}) {
  const [tab, setTab] = useState<Tab>('media');
  const [loading, setLoading] = useState(false);
  const [noMore, setNoMore] = useState(false);

  const live = useMemo(
    () => props.messages.filter((m) => !m.deleted).slice().reverse(),
    [props.messages]
  );
  const media = live.filter((m) => (m.type === 'image' || m.type === 'video') && m.mediaId);
  const links = live
    .filter((m) => m.type === 'text')
    .map((m) => ({ m, href: firstLink(m.text) }))
    .filter((x): x is { m: ChatMessage; href: string } => Boolean(x.href));
  const files = live.filter((m) => m.type === 'file');

  const tabs: { id: Tab; label: string; count: number; Icon: typeof FileText }[] = [
    { id: 'media', label: 'الوسائط', count: media.length, Icon: ImagesSquare },
    { id: 'links', label: 'الروابط', count: links.length, Icon: LinkSimple },
    { id: 'files', label: 'الملفات', count: files.length, Icon: FileText },
  ];

  const older = async () => {
    if (!props.onLoadOlder || loading) return;
    setLoading(true);
    try {
      const n = await props.onLoadOlder();
      if (n === 0) setNoMore(true);
    } finally {
      setLoading(false);
    }
  };

  const empty = (text: string) => <p className="py-10 text-center text-[13.5px] text-[#8E7963]">{text}</p>;

  return (
    <SheetPortal>
      <div
        dir="rtl"
        className="chat-fade-in fixed inset-0 z-[60] flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center sm:p-4"
        style={{ fontFamily: "'Tajawal', 'Cairo', sans-serif" }}
        onClick={props.onClose}
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className={`flex max-h-[85dvh] w-full flex-col rounded-t-[26px] border border-[#D4AF37]/30 bg-[#1E130C] px-4 pt-3 shadow-2xl sm:max-w-md sm:rounded-[26px] ${SHEET_PANEL}`}
        >
          <div className="mx-auto mb-3 h-1.5 w-10 shrink-0 rounded-full bg-[#D4AF37]/30" />
          <h3 className="mb-3 truncate text-[17px] font-extrabold text-[#D4AF37]">{props.title}</h3>

          <div className="mb-3 grid shrink-0 grid-cols-3 gap-1 rounded-2xl bg-black/25 p-1">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-[13px] font-bold ${
                  tab === t.id ? 'bg-[#D4AF37] text-[#1A110B]' : 'text-[#E8DAC6]'
                }`}
              >
                <t.Icon weight="duotone" className="h-4 w-4" />
                {t.label}
                {t.count > 0 && <span className="text-[11px] opacity-75">{toArabic(t.count)}</span>}
              </button>
            ))}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto pb-3">
            {tab === 'media' &&
              (media.length === 0 ? (
                empty('ما فيه صور ولا مقاطع بهالمحادثة للحين.')
              ) : (
                <div className="grid grid-cols-3 gap-1">
                  {media.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => props.onOpenMedia(m)}
                      className="relative aspect-square overflow-hidden rounded-lg bg-[#2B1D13] active:opacity-80"
                    >
                      {m.type === 'image' ? (
                        <Thumb mediaId={m.mediaId} />
                      ) : (
                        <span className="flex h-full w-full flex-col items-center justify-center gap-1 text-[#D4AF37]">
                          <FilmStrip weight="duotone" className="h-7 w-7" />
                          <Play weight="fill" className="h-4 w-4" />
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              ))}

            {tab === 'links' &&
              (links.length === 0 ? (
                empty('ما انرسل أي رابط بهالمحادثة للحين.')
              ) : (
                <div className="space-y-1.5">
                  {links.map(({ m, href }) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => openLink(href)}
                      className="flex w-full items-center gap-2.5 rounded-xl bg-black/25 px-3 py-2.5 text-right active:opacity-80"
                    >
                      <LinkIcon href={href} className="h-6 w-6 shrink-0" />
                      <span className="min-w-0 flex-1">
                        <span dir="ltr" className="block truncate text-right text-[13px] font-bold text-[#7FC8FF]">
                          {linkHost(href)}
                        </span>
                        <span className="block truncate text-[11.5px] text-[#B9A68A]">
                          {props.nameOf(m.senderUid, m.senderName)} · {formatRelativeArabic(m.createdAt)}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              ))}

            {tab === 'files' &&
              (files.length === 0 ? (
                empty('ما انرسل أي ملف بهالمحادثة للحين.')
              ) : (
                <div className="space-y-1.5">
                  {files.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => props.onOpenFile(m)}
                      className="flex w-full items-center gap-2.5 rounded-xl bg-black/25 px-3 py-2.5 text-right active:opacity-80"
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#D4AF37]/15">
                        <FileText weight="duotone" className="h-5 w-5 text-[#D4AF37]" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13.5px] font-bold text-[#F1E6D4]">
                          {m.fileName || m.text || 'ملف'}
                        </span>
                        <span className="block truncate text-[11.5px] text-[#B9A68A]">
                          {props.nameOf(m.senderUid, m.senderName)} · {formatRelativeArabic(m.createdAt)}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              ))}

            {props.onLoadOlder && !noMore && (
              <button
                type="button"
                onClick={older}
                disabled={loading}
                className="mt-3 w-full rounded-xl border border-[#D4AF37]/30 py-2.5 text-[13px] font-bold text-[#E8DAC6] disabled:opacity-60"
              >
                {loading ? 'يحمّل…' : 'حمّل الأقدم'}
              </button>
            )}
            {noMore && <p className="mt-3 text-center text-[12px] text-[#8E7963]">هذا كل شي بهالمحادثة.</p>}
          </div>
        </div>
      </div>
    </SheetPortal>
  );
}
