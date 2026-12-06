import { auth } from '../firebaseConfig';

/** http(s) links, and bare "www." / "youtu.be" style ones. Arabic punctuation never ends up inside. */
const URL_RE = /((?:https?:\/\/|www\.)[^\s<>"'،؛]+[^\s<>"'،؛.,!?؟)\]}])/gi;

export type TextPart = { text: string; href?: string };

export function splitLinks(text: string): TextPart[] {
  const out: TextPart[] = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    const i = m.index ?? 0;
    if (i > last) out.push({ text: text.slice(last, i) });
    const raw = m[0];
    out.push({ text: raw, href: raw.startsWith('http') ? raw : `https://${raw}` });
    last = i + raw.length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

export function firstLink(text: string | undefined | null): string | null {
  if (!text) return null;
  const part = splitLinks(text).find((p) => p.href);
  return part?.href ?? null;
}

export type LinkKind = 'youtube' | 'tiktok' | 'instagram' | 'x' | 'snapchat' | 'facebook' | 'web';

export function linkKind(href: string): LinkKind {
  let host = '';
  try {
    host = new URL(href).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return 'web';
  }
  if (host === 'youtu.be' || host.endsWith('youtube.com')) return 'youtube';
  if (host.endsWith('tiktok.com')) return 'tiktok';
  if (host.endsWith('instagram.com')) return 'instagram';
  if (host === 'x.com' || host.endsWith('twitter.com')) return 'x';
  if (host.endsWith('snapchat.com')) return 'snapchat';
  if (host.endsWith('facebook.com') || host === 'fb.watch') return 'facebook';
  return 'web';
}

export function linkHost(href: string): string {
  try {
    return new URL(href).hostname.replace(/^www\./, '');
  } catch {
    return href;
  }
}

export function youtubeId(href: string): string | null {
  try {
    const u = new URL(href);
    const host = u.hostname.replace(/^www\.|^m\./, '');
    if (host === 'youtu.be') return u.pathname.slice(1).split('/')[0] || null;
    if (host.endsWith('youtube.com')) {
      if (u.searchParams.get('v')) return u.searchParams.get('v');
      const m = u.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]{6,})/);
      if (m) return m[1];
    }
  } catch {
    /* not a url */
  }
  return null;
}

export type LinkPreview = { title?: string; image?: string; site?: string; description?: string };

const PREVIEW_ENDPOINT = (() => {
  const raw = ((import.meta.env.VITE_PUSH_ENDPOINT as string | undefined) || '').trim();
  try {
    return raw ? `${new URL(raw).origin}/preview` : '';
  } catch {
    return '';
  }
})();

const LS_KEY = 'alemara:linkPreviews';
const memory = new Map<string, LinkPreview | null>();
const inflight = new Map<string, Promise<LinkPreview | null>>();

function loadStored(): Record<string, LinkPreview & { at: number }> {
  try {
    return JSON.parse(localStorage.getItem(LS_KEY) || '{}');
  } catch {
    return {};
  }
}

function store(href: string, p: LinkPreview) {
  try {
    const all = loadStored();
    all[href] = { ...p, at: Date.now() };
    const keys = Object.keys(all);
    if (keys.length > 200) {
      keys.sort((a, b) => all[a].at - all[b].at).slice(0, keys.length - 200).forEach((k) => delete all[k]);
    }
    localStorage.setItem(LS_KEY, JSON.stringify(all));
  } catch {
    /* storage full or blocked */
  }
}

/** Title / picture for a link, through our Worker (cached on the phone; never Firestore). */
export function fetchLinkPreview(href: string): Promise<LinkPreview | null> {
  if (memory.has(href)) return Promise.resolve(memory.get(href) ?? null);
  const stored = loadStored()[href];
  if (stored) {
    memory.set(href, stored);
    return Promise.resolve(stored);
  }
  const pending = inflight.get(href);
  if (pending) return pending;
  const job = (async () => {
    const yt = youtubeId(href);
    const base: LinkPreview = yt ? { image: `https://i.ytimg.com/vi/${yt}/hqdefault.jpg`, site: 'YouTube' } : {};
    if (!PREVIEW_ENDPOINT || !auth.currentUser) return Object.keys(base).length ? base : null;
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(PREVIEW_ENDPOINT, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: href }),
      });
      const got = res.ok ? ((await res.json()) as LinkPreview) : {};
      const merged: LinkPreview = { ...got, ...(base.image ? { image: got.image || base.image } : {}) };
      if (!merged.site && base.site) merged.site = base.site;
      const useful = merged.title || merged.image ? merged : null;
      memory.set(href, useful);
      if (useful) store(href, useful);
      return useful;
    } catch {
      return Object.keys(base).length ? base : null;
    } finally {
      inflight.delete(href);
    }
  })();
  inflight.set(href, job);
  return job;
}
