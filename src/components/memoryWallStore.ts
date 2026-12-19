import { useSyncExternalStore } from 'react';
import { auth } from '../firebaseConfig';

/**
 * جدار الذكريات ينفتح من أي مكان (برواز الديوانية اليمين، أو زر رسالة البوت بالقروب)،
 * والتطبيق يرسمه فوق كل شي (App). هنا بس: مفتوح ولا لا.
 */
export const MEMORIES_SEEN_KEY = 'alemara:memories:seen';

let open = false;
/** الذكرى اللي نبي نفتح جدارها ونكبّرها (زر رسالة البوت) */
let target: string | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export function openMemoryWall(memoryId?: string) {
  target = memoryId || null;
  open = true;
  emit();
}
/** يرجّع الذكرى المطلوبة مرة وحدة */
export function takeMemoryTarget(): string | null {
  const t = target;
  target = null;
  return t;
}
export function closeMemoryWall() {
  open = false;
  emit();
}
export function useMemoryWallOpen(): boolean {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => open
  );
}

/** البوت يعلن بالقروب «أضاف فلان صورة جديدة…» (الـ Worker يكتبها مرة وحدة لكل صورة) */
export async function announceMemory(id: string) {
  const raw = ((import.meta.env.VITE_PUSH_ENDPOINT as string | undefined) || '').trim();
  const user = auth.currentUser;
  if (!raw || !user) return;
  try {
    const u = new URL(raw);
    u.pathname = '/memory';
    u.search = '';
    const token = await user.getIdToken();
    await fetch(u.toString(), {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
  } catch {
    /* the photo is on the wall anyway */
  }
}
