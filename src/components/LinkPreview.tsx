import React, { useEffect, useState } from 'react';
import { Globe, InstagramLogo, LinkSimple, TiktokLogo, XLogo, YoutubeLogo, SnapchatLogo, FacebookLogo } from '@phosphor-icons/react';
import { fetchLinkPreview, linkHost, linkKind, splitLinks, type LinkKind, type LinkPreview } from '../utils/links';

export function openLink(href: string) {
  // Outside the app (Safari / the YouTube app…), never inside the PWA window.
  const w = window.open(href, '_blank', 'noopener,noreferrer');
  if (!w) window.location.href = href;
}

const KIND_ICON: Record<LinkKind, { Icon: typeof Globe; color: string; label: string }> = {
  youtube: { Icon: YoutubeLogo, color: '#FF3B30', label: 'يوتيوب' },
  tiktok: { Icon: TiktokLogo, color: '#F1E6D4', label: 'تيك توك' },
  instagram: { Icon: InstagramLogo, color: '#E1306C', label: 'انستقرام' },
  x: { Icon: XLogo, color: '#F1E6D4', label: 'إكس' },
  snapchat: { Icon: SnapchatLogo, color: '#FFFC00', label: 'سناب' },
  facebook: { Icon: FacebookLogo, color: '#1877F2', label: 'فيسبوك' },
  web: { Icon: Globe, color: '#D4AF37', label: '' },
};

export function LinkIcon({ href, className }: { href: string; className?: string }) {
  const k = KIND_ICON[linkKind(href)];
  return <k.Icon weight="fill" className={className} style={{ color: k.color }} />;
}

/** Text with its links turned into tappable links. */
export function LinkifiedText({ text, own }: { text: string; own?: boolean }) {
  const parts = splitLinks(text);
  if (!parts.some((p) => p.href)) return <>{text}</>;
  return (
    <>
      {parts.map((p, i) =>
        p.href ? (
          <a
            key={i}
            href={p.href}
            target="_blank"
            rel="noopener noreferrer"
            dir="ltr"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              openLink(p.href!);
            }}
            onPointerDown={(e) => e.stopPropagation()}
            className={`break-all underline underline-offset-2 ${own ? 'text-[#FFE3A3]' : 'text-[#7FC8FF]'}`}
          >
            {p.text}
          </a>
        ) : (
          <React.Fragment key={i}>{p.text}</React.Fragment>
        )
      )}
    </>
  );
}

/** The card under a message with a link: picture, title, site. */
export function LinkPreviewCard({ href, own }: { href: string; own?: boolean }) {
  const [p, setP] = useState<LinkPreview | null>(null);
  const [imgOk, setImgOk] = useState(true);
  useEffect(() => {
    let alive = true;
    fetchLinkPreview(href).then((r) => alive && setP(r));
    return () => {
      alive = false;
    };
  }, [href]);
  const kind = KIND_ICON[linkKind(href)];
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        openLink(href);
      }}
      onPointerDown={(e) => e.stopPropagation()}
      className={`mt-2 block w-full max-w-[280px] overflow-hidden rounded-xl text-right active:opacity-80 ${
        own ? 'bg-black/25' : 'bg-black/30'
      }`}
    >
      {p?.image && imgOk && (
        <img
          src={p.image}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setImgOk(false)}
          className="block aspect-video w-full object-cover"
        />
      )}
      <div className="flex items-start gap-2 px-2.5 py-2">
        <kind.Icon weight="fill" className="mt-0.5 h-5 w-5 shrink-0" style={{ color: kind.color }} />
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 text-[13px] font-bold leading-5 text-[#F1E6D4]">
            {p?.title || kind.label || linkHost(href)}
          </p>
          <p dir="ltr" className="truncate text-right text-[11px] text-[#B9A68A]">
            {p?.site || linkHost(href)}
          </p>
        </div>
        <LinkSimple className="mt-0.5 h-4 w-4 shrink-0 text-[#B9A68A]" />
      </div>
    </button>
  );
}
