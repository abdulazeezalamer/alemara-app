import { useCallback, useEffect, useState } from 'react';
import { auth } from '../firebaseConfig';
import { BASE_FAMILY_TREE, type FamilyTree } from './familyData';

/**
 * «نسب الإمارة» storage: the Worker's KV (`POST /family`), never Firebase.
 * The phone keeps the last tree it saw, so the page opens at once (even offline)
 * and is refreshed quietly in the background each time it opens.
 */
const CACHE_KEY = 'alemara.family.v1';

function workerUrl(path: string): string {
  const raw = ((import.meta.env.VITE_PUSH_ENDPOINT as string | undefined) || '').trim();
  if (!raw) return '';
  try {
    const u = new URL(raw);
    u.pathname = path;
    u.search = '';
    return u.toString();
  } catch {
    return '';
  }
}

async function post(body: unknown): Promise<Response | null> {
  const url = workerUrl('/family');
  const user = auth.currentUser;
  if (!url || !user) return null;
  try {
    const token = await user.getIdToken();
    return await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    return null;
  }
}

function readCache(): FamilyTree | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    const t = raw ? (JSON.parse(raw) as FamilyTree) : null;
    return t && Array.isArray(t.people) && t.people.length ? t : null;
  } catch {
    return null;
  }
}

function writeCache(tree: FamilyTree | null) {
  try {
    if (tree) localStorage.setItem(CACHE_KEY, JSON.stringify(tree));
    else localStorage.removeItem(CACHE_KEY);
  } catch {
    /* ignore */
  }
}

/** The tree to show (cached / built-in at once, then the Worker's copy), and the admin's save. */
export function useFamilyTree(enabled: boolean) {
  const [tree, setTree] = useState<FamilyTree>(() => readCache() || BASE_FAMILY_TREE);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    void (async () => {
      const res = await post({});
      if (!alive || !res?.ok) return;
      const j = (await res.json().catch(() => null)) as { tree?: FamilyTree | null } | null;
      if (!alive || !j) return;
      if (j.tree && Array.isArray(j.tree.people) && j.tree.people.length) {
        writeCache(j.tree);
        setTree(j.tree);
      } else if (j.tree === null) {
        // Never edited yet: the built-in tree.
        writeCache(null);
        setTree(BASE_FAMILY_TREE);
      }
    })();
    return () => {
      alive = false;
    };
  }, [enabled]);

  /** Admin only (the Worker checks). Returns the refusal reason, or null when saved. */
  const save = useCallback(async (next: FamilyTree): Promise<string | null> => {
    const res = await post({ tree: next });
    if (!res) return 'ما فيه اتصال بالسيرفر';
    if (!res.ok) {
      const j = (await res.json().catch(() => ({}))) as { error?: string };
      return j.error === 'admin only' ? 'التعديل للمشرف بس' : `ما انحفظ (${j.error || res.status})`;
    }
    const j = (await res.json().catch(() => ({}))) as { updatedAt?: number };
    const saved = { ...next, updatedAt: j.updatedAt || Date.now() };
    writeCache(saved);
    setTree(saved);
    return null;
  }, []);

  return { tree, setTree, save };
}
