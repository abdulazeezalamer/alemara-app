/**
 * Search inside a chat: spelling differences that people don't notice don't matter
 * (أ/إ/آ = ا، ة = ه، ى = ي، ؤ = و، ئ = ي، التشكيل والتطويل، والأرقام العربية والإنجليزية).
 */
const SAME: Record<string, string> = { أ: 'ا', إ: 'ا', آ: 'ا', ٱ: 'ا', ة: 'ه', ى: 'ي', ؤ: 'و', ئ: 'ي' };

function foldChar(c: string): string {
  if (/[\u064B-\u065F\u0670\u0640\u200C-\u200F\u202A-\u202E]/.test(c)) return '';
  const d = '٠١٢٣٤٥٦٧٨٩'.indexOf(c);
  if (d >= 0) return String(d);
  return SAME[c] ?? c.toLowerCase();
}

/** The folded text, and for each of its letters where it sits in the original. */
export function fold(s: string): { text: string; at: number[] } {
  let text = '';
  const at: number[] = [];
  for (let i = 0; i < s.length; i += 1) {
    const f = foldChar(s[i]);
    for (let k = 0; k < f.length; k += 1) at.push(i);
    text += f;
  }
  return { text, at };
}

/** «القهوة» finds «قهوة» too (and still «القهوة»). Short ones (الله، الآن) stay as they are. */
const withoutAl = (w: string) => (w.startsWith('ال') && w.length >= 5 ? w.slice(2) : w);

export const searchWords = (q: string): string[] => [...new Set(fold(q).text.split(/\s+/).filter(Boolean).map(withoutAl))];

/** Where the words are in the original text (merged, in order), or null unless all of them are there. */
export function findWords(s: string, words: string[]): [number, number][] | null {
  if (!s || words.length === 0) return null;
  const { text, at } = fold(s);
  const spans: [number, number][] = [];
  for (const w of words) {
    let i = text.indexOf(w);
    if (i < 0) return null;
    for (; i >= 0; i = text.indexOf(w, i + w.length)) {
      // Up to the next letter, so the tashkeel after the last one is marked with it.
      const end = i + w.length < at.length ? at[i + w.length] : s.length;
      spans.push([at[i], Math.max(end, at[i + w.length - 1] + 1)]);
    }
  }
  spans.sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  for (const sp of spans) {
    const last = out[out.length - 1];
    if (last && sp[0] <= last[1]) last[1] = Math.max(last[1], sp[1]);
    else out.push([sp[0], sp[1]]);
  }
  return out;
}
