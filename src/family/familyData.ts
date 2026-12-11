import type { CharacterId } from '../types/diwaniya';

/**
 * «نسب الإمارة» — the family lineage (men only), as Azeez gave it on 11 Dec 2026.
 * This is the built-in tree; the admin's edits are kept in the Worker's KV (`/family`)
 * and replace it for everyone (see familyApi.ts). Siblings stay in list order, oldest first.
 * `char` links a person to his seat in the diwaniya (his picture and his member account).
 */
export interface FamilyPerson {
  id: string;
  name: string;
  parent: string | null;
  kunya?: string;
  char?: CharacterId;
  /** R2 key of a picture the admin picked (members without one show their diwaniya face). */
  photo?: string;
  dead?: boolean;
  born?: number;
}

export interface FamilyTree {
  v: 1;
  clan: string;
  /** Above the root, nearest first: عنتر بن ياسين بن مصيخ … بن سيف. */
  ancestors: string[];
  people: FamilyPerson[];
  updatedAt?: number;
}

const P = (id: string, name: string, parent: string | null, extra: Partial<FamilyPerson> = {}): FamilyPerson => ({
  id,
  name,
  parent,
  ...extra,
});

export const BASE_FAMILY_TREE: FamilyTree = {
  v: 1,
  clan: 'شمر · الخرصة',
  ancestors: ['ياسين', 'مصيخ', 'مصارع', 'سنجار', 'حنيان', 'ثويني', 'روسان', 'جديان', 'معلا', 'سيف'],
  people: [
    P('antar', 'عنتر', null),

    // عيال الأمير
    P('lily', 'ليلي', 'antar'),
    P('mutairan', 'مطيران', 'antar'),
    P('musnid', 'مسند', 'antar'),

    // ليلي
    P('nada', 'ندا', 'lily'),
    P('farhan', 'فرحان', 'lily'),

    // ندا (من الكبير للصغير)
    P('nada_mohammed', 'محمد', 'nada'),
    P('dhari', 'ضاري', 'nada', { char: 'dhari' }),
    P('azeez', 'عبدالعزيز', 'nada', { char: 'azeez' }),
    P('mishari', 'مشاري', 'nada', { char: 'mishari' }),
    P('tawari', 'طواري', 'nada', { char: 'tawari' }),
    P('ghazi', 'غازي', 'nada', { char: 'ghazi' }),
    P('amir', 'أمير', 'nada', { char: 'amir' }),

    P('fanar', 'فنر', 'nada_mohammed'),
    P('sami', 'سامي', 'nada_mohammed'),

    P('jarrah', 'جراح', 'dhari'),
    P('waddah', 'وضاح', 'dhari'),
    P('harith', 'حارث', 'dhari'),
    P('dhari_mohammed', 'محمد', 'dhari'),

    P('fhad', 'فهاد', 'azeez'),
    P('shibl', 'شبل', 'azeez', { kunya: 'أبو عرب' }),

    P('mishari_amir', 'الأمير', 'mishari'),

    P('sayyaf', 'سياف', 'tawari'),
    P('hayyaf', 'هياف', 'tawari'),

    // فرحان
    P('badr', 'بدر', 'farhan', { char: 'badr' }),
    P('eisa', 'عيسى', 'farhan', { char: 'eisa' }),
    P('saqr', 'صقر', 'farhan', { char: 'saqr' }),

    // مطيران
    P('sabah', 'صباح', 'mutairan'),
    P('zaid', 'زيد', 'sabah'),
    P('saud', 'سعود', 'sabah'),
    P('saad', 'سعد', 'sabah'),
    P('sabah_mohammed', 'محمد', 'sabah'),
    P('zaid_fahad', 'فهد', 'zaid'),

    // مسند
    P('musnid_mualla', 'معلا', 'musnid'),
    P('musnid_mohammed', 'محمد', 'musnid'),
    P('musnid_khalid', 'خالد', 'musnid'),

    P('mualla_thuwaini', 'ثويني', 'musnid_mualla'),
    P('mualla_mohammed', 'محمد', 'musnid_mualla'),
    P('faisal', 'فيصل', 'musnid_mualla'),

    P('abd', 'عبد', 'musnid_mohammed'),
    P('habis', 'حابس', 'musnid_mohammed'),
    P('mani', 'مانع', 'musnid_mohammed'),
    P('mohammed_khalid', 'خالد', 'musnid_mohammed'),

    P('baraa', 'براء', 'musnid_khalid'),
    P('hatim', 'حاتم', 'musnid_khalid'),
  ],
};

/* ------------------------------ helpers ------------------------------ */

export interface FamilyIndex {
  byId: Map<string, FamilyPerson>;
  kids: Map<string, FamilyPerson[]>;
  root: FamilyPerson;
}

export function indexTree(tree: FamilyTree): FamilyIndex {
  const byId = new Map<string, FamilyPerson>();
  const kids = new Map<string, FamilyPerson[]>();
  let root = tree.people[0];
  for (const p of tree.people) {
    byId.set(p.id, p);
    if (p.parent === null) root = p;
    else {
      const list = kids.get(p.parent) || [];
      list.push(p);
      kids.set(p.parent, list);
    }
  }
  return { byId, kids, root };
}

/** From the root down to this person (ids). */
export function pathTo(idx: FamilyIndex, id: string): string[] {
  const out: string[] = [];
  let cur = idx.byId.get(id);
  let guard = 0;
  while (cur && guard++ < 1000) {
    out.unshift(cur.id);
    cur = cur.parent ? idx.byId.get(cur.parent) : undefined;
  }
  return out.length ? out : [idx.root.id];
}

/** «فهاد بن عبدالعزيز بن ندا بن ليلي بن عنتر» */
export function nasab(idx: FamilyIndex, id: string): string {
  return pathTo(idx, id)
    .slice()
    .reverse()
    .map((x) => idx.byId.get(x)?.name || '')
    .join(' بن ');
}

/** Every descendant (for the counts on the card). */
export function countDescendants(idx: FamilyIndex, id: string): number {
  let n = 0;
  const stack = [...(idx.kids.get(id) || [])];
  while (stack.length) {
    const p = stack.pop()!;
    n++;
    stack.push(...(idx.kids.get(p.id) || []));
  }
  return n;
}

export function newPersonId(name: string): string {
  return `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.slice(0, 40) || name;
}
