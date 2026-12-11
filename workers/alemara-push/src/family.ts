/**
 * «نسب الإمارة»: the family lineage page. The app ships the base tree in its code
 * (src/family/familyData.ts); when the admin edits it (adds a son, a photo, a kunya…),
 * the whole tree is kept here in KV — no Firebase reads or writes at all.
 *
 * KV `family:tree` = the current tree (JSON), `family:tree:prev` = the one before
 * the last save, so a bad edit can be undone by hand from the Cloudflare dashboard.
 */

export const FAMILY_KEY = 'family:tree';
export const FAMILY_PREV_KEY = 'family:tree:prev';

const MAX_BYTES = 96 * 1024;
const MAX_PEOPLE = 600;
const MAX_ANCESTORS = 40;
const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const PHOTO_RE = /^[A-Za-z0-9/_.-]{1,160}$/;
const CHAR_IDS = new Set(['mishari', 'eisa', 'azeez', 'dhari', 'badr', 'tawari', 'ghazi', 'saqr', 'amir']);

export interface FamilyPerson {
  id: string;
  name: string;
  parent: string | null;
  kunya?: string;
  char?: string;
  photo?: string;
  dead?: boolean;
  born?: number;
}

export interface FamilyTree {
  v: 1;
  clan: string;
  /** Above the root, nearest first (عنتر بن ياسين بن …). */
  ancestors: string[];
  /** Siblings keep their order in this list (oldest first). */
  people: FamilyPerson[];
  updatedAt?: number;
}

const cleanText = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, max) : '';

/** Returns a clean copy of the tree, or the reason it was refused. */
export function validateFamilyTree(raw: unknown): { tree: FamilyTree } | { error: string } {
  if (!raw || typeof raw !== 'object') return { error: 'tree' };
  const t = raw as Record<string, unknown>;
  if (!Array.isArray(t.people) || !Array.isArray(t.ancestors)) return { error: 'shape' };
  if (t.people.length < 1 || t.people.length > MAX_PEOPLE) return { error: 'people count' };
  if (t.ancestors.length > MAX_ANCESTORS) return { error: 'ancestors count' };

  const ancestors = t.ancestors.map((a) => cleanText(a, 40)).filter(Boolean);
  const clan = cleanText(t.clan, 60);
  const people: FamilyPerson[] = [];
  const ids = new Set<string>();
  for (const p of t.people as unknown[]) {
    if (!p || typeof p !== 'object') return { error: 'person' };
    const r = p as Record<string, unknown>;
    const id = typeof r.id === 'string' ? r.id : '';
    if (!ID_RE.test(id) || ids.has(id)) return { error: `id ${id}` };
    const name = cleanText(r.name, 40);
    if (!name) return { error: `name ${id}` };
    const parent = r.parent === null ? null : typeof r.parent === 'string' ? r.parent : undefined;
    if (parent === undefined) return { error: `parent ${id}` };
    const out: FamilyPerson = { id, name, parent };
    const kunya = cleanText(r.kunya, 40);
    if (kunya) out.kunya = kunya;
    if (typeof r.char === 'string' && CHAR_IDS.has(r.char)) out.char = r.char;
    if (typeof r.photo === 'string' && PHOTO_RE.test(r.photo)) out.photo = r.photo;
    if (r.dead === true) out.dead = true;
    const born = Number(r.born);
    if (Number.isInteger(born) && born >= 1200 && born <= 2200) out.born = born;
    ids.add(id);
    people.push(out);
  }

  // One root, every parent exists, no loops.
  const roots = people.filter((p) => p.parent === null);
  if (roots.length !== 1) return { error: 'root' };
  const byId = new Map(people.map((p) => [p.id, p]));
  for (const p of people) {
    if (p.parent !== null && !byId.has(p.parent)) return { error: `missing parent of ${p.id}` };
    let hops = 0;
    let cur: FamilyPerson | undefined = p;
    while (cur && cur.parent !== null) {
      cur = byId.get(cur.parent);
      if (++hops > MAX_PEOPLE) return { error: 'loop' };
    }
  }
  // A seat (character) links to one person only.
  const chars = people.map((p) => p.char).filter(Boolean);
  if (new Set(chars).size !== chars.length) return { error: 'char twice' };

  const tree: FamilyTree = { v: 1, clan, ancestors, people, updatedAt: Date.now() };
  if (JSON.stringify(tree).length > MAX_BYTES) return { error: 'too big' };
  return { tree };
}
