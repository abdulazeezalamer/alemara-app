/**
 * @mentions in the chat composer: Arabic-friendly matching and finding the "@…" being typed.
 */

/** Loose Arabic form for matching: no "ال", أ/إ/آ → ا, ة → ه, ى → ي, no tashkeel/tatweel. */
export function normalizeArabic(s: string): string {
  return s
    .toLowerCase()
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/(^|\s)ال/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Does this name match what was typed after "@"? (any word of the name may start it) */
export function nameMatches(name: string, query: string): boolean {
  const q = normalizeArabic(query);
  if (!q) return true;
  return normalizeArabic(name).includes(q);
}

/** Better matches first: the name starts with it, then a word starts with it. */
export function mentionRank(name: string, query: string): number {
  const q = normalizeArabic(query);
  const n = normalizeArabic(name);
  if (!q || n.startsWith(q)) return 0;
  return n.split(' ').some((w) => w.startsWith(q)) ? 1 : 2;
}

/**
 * Can an "@" at this point start a mention? At the start, or after a space, an invisible
 * direction mark (iPhone RTL keyboards and pasted text add them), an opening bracket or
 * punctuation — never inside a word or an email ("a@b").
 */
export const mentionBoundaryBefore = (ch: string | undefined) =>
  ch === undefined || /[\s\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF(\[{«"'“‘،,.:;!?؟\-–—/]/.test(ch);

/**
 * The "@…" the caret is in: "@" at the start of the text or after a space, with no
 * line break between it and the caret. Returns where it starts and the text after "@".
 */
export function activeMentionQuery(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf('@');
  if (at < 0) return null;
  if (at > 0 && !mentionBoundaryBefore(before[at - 1])) return null;
  const query = before.slice(at + 1);
  if (query.length > 40 || /[\n@]/.test(query)) return null;
  // A finished word followed by two spaces means the member moved on.
  if (/\s{2}$/.test(query)) return null;
  return { start: at, query };
}

/** uids whose "@name" is in the text (longest names first so "@أبو فهد" beats "@أبو"). */
export function mentionedUids<T extends { uid: string; displayName: string }>(
  text: string,
  candidates: T[],
  senderUid: string
): string[] {
  if (!text.includes('@')) return [];
  const out: string[] = [];
  for (const p of splitMentions(text, candidates.filter((m) => m.uid !== senderUid))) {
    if (p.uid && !out.includes(p.uid)) out.push(p.uid);
  }
  return out.slice(0, 20);
}

export type MentionPart = { text: string; uid?: string };

/** Splits message text into plain parts and "@name" parts tied to a member. */
export function splitMentions<T extends { uid: string; displayName: string }>(
  text: string,
  people: T[]
): MentionPart[] {
  const named = people.filter((p) => p.displayName).sort((a, b) => b.displayName.length - a.displayName.length);
  if (!text.includes('@') || named.length === 0) return [{ text }];
  const parts: MentionPart[] = [];
  let buf = '';
  let i = 0;
  while (i < text.length) {
    if (text[i] === '@' && mentionBoundaryBefore(i === 0 ? undefined : text[i - 1])) {
      const hit = named.find((p) => text.startsWith(p.displayName, i + 1));
      if (hit) {
        if (buf) parts.push({ text: buf });
        buf = '';
        parts.push({ text: `@${hit.displayName}`, uid: hit.uid });
        i += hit.displayName.length + 1;
        continue;
      }
    }
    buf += text[i];
    i++;
  }
  if (buf) parts.push({ text: buf });
  return parts;
}
