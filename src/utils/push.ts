import { useEffect, useState } from 'react';
import { signOut } from 'firebase/auth';
import { arrayRemove, arrayUnion, doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db, firebaseApp } from '../firebaseConfig';
import { hubReportView, hubViewers } from '../realtime/hub';

/* ============================================================================
 * Push notifications (outside the app): Firebase Cloud Messaging for Web tokens,
 * delivered by our Cloudflare Worker at VITE_PUSH_ENDPOINT. No paid services.
 * ==========================================================================*/

export type PushType =
  | 'message'
  | 'mention'
  | 'call'
  | 'majlis'
  | 'event'
  | 'jamia'
  | 'approval'
  | 'story'
  | 'game'
  | 'test';

export type NotifyPref = 'all' | 'mentions' | 'important' | 'none';

export const NOTIFY_PREF_OPTIONS: { value: NotifyPref; label: string }[] = [
  { value: 'all', label: 'كل شي' },
  { value: 'mentions', label: 'إذا أحد منشني' },
  { value: 'important', label: 'المهم بس (مكالمات ومناسبات وجمعية)' },
  { value: 'none', label: 'لا شي' },
];

/** Accepts the Worker's bare URL too: "https://x.workers.dev" → "https://x.workers.dev/{path}". */
function workerUrl(raw: string | undefined, path: string): string {
  const v = (raw || '').trim();
  if (!v) return '';
  try {
    const u = new URL(v);
    if (u.pathname === '/' || u.pathname === '') u.pathname = `/${path}`;
    return u.toString();
  } catch {
    return v;
  }
}

const PUSH_ENDPOINT = workerUrl(import.meta.env.VITE_PUSH_ENDPOINT as string | undefined, 'push');
const VAPID_KEY = (import.meta.env.VITE_FIREBASE_VAPID_KEY as string | undefined)?.trim();
const TOKEN_KEY = 'alemara:fcmToken';

export const pushConfigured = Boolean(PUSH_ENDPOINT);

/** Fire-and-forget: never blocks the UI, silently does nothing if not configured. */
export function sendPush(payload: {
  type: PushType;
  title: string;
  body: string;
  url: string;
  targets?: string[];
  /** Members who must not get this push (e.g. already got a mention push). */
  exclude?: string[];
  /** Same tag replaces the previous notification (one per chat). */
  tag?: string;
}): void {
  if (!PUSH_ENDPOINT) return;
  const user = auth.currentUser;
  if (!user) return;
  // Members who already have this very chat on screen don't need a notification for it.
  if (payload.type === 'message' || payload.type === 'mention') {
    const viewing = hubViewers(payload.url);
    if (viewing.length > 0) {
      if (payload.targets) {
        const left = payload.targets.filter((u) => !viewing.includes(u));
        if (left.length === 0) return;
        payload = { ...payload, targets: left };
      } else {
        payload = { ...payload, exclude: [...new Set([...(payload.exclude || []), ...viewing])] };
      }
    }
  }
  void (async () => {
    try {
      const token = await user.getIdToken();
      await fetch(PUSH_ENDPOINT, {
        method: 'POST',
        keepalive: true,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...payload,
          title: payload.title.slice(0, 80),
          body: payload.body.slice(0, 180),
        }),
      });
    } catch {
      // Push is best effort.
    }
  })();
}

/* ---------- System check (فحص النظام) ---------- */

export const PUSH_ENDPOINT_VALUE = PUSH_ENDPOINT || '';
export const VAPID_KEY_PRESENT = Boolean(VAPID_KEY);
export const savedFcmToken = (): string | null => localStorage.getItem(TOKEN_KEY);

/** Test push that waits for the Worker's answer (status + body). */
export async function sendTestPushDebug(): Promise<{ status: number; body: string }> {
  if (!PUSH_ENDPOINT) return { status: -1, body: 'VITE_PUSH_ENDPOINT مو موجود' };
  const user = auth.currentUser;
  if (!user) return { status: -1, body: 'مو مسجل دخول' };
  try {
    const token = await user.getIdToken();
    const res = await fetch(PUSH_ENDPOINT, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'test',
        title: 'الإمارة',
        body: 'إشعار تجربة من فحص النظام 👌',
        url: '/',
        targets: [user.uid],
        tag: 'test',
      }),
    });
    return { status: res.status, body: (await res.text()).slice(0, 600) };
  } catch (err) {
    return { status: 0, body: `ما وصل الطلب (CORS أو الشبكة): ${String((err as Error)?.message || err)}` };
  }
}

/** Fresh FCM getToken, reporting the exact error instead of swallowing it. */
export async function debugFcmToken(): Promise<{ token: string | null; error: string | null }> {
  if (!pushSupported()) return { token: null, error: 'المتصفح ما يدعم Push' };
  if (!VAPID_KEY) return { token: null, error: 'VITE_FIREBASE_VAPID_KEY مو موجود' };
  if (Notification.permission !== 'granted') return { token: null, error: `الإذن ${Notification.permission}` };
  try {
    const t = await Promise.race([
      getFcmToken(),
      new Promise<never>((_, rej) => window.setTimeout(() => rej(new Error('انتهى الوقت (١٠ ثواني)')), 10_000)),
    ]);
    return { token: t, error: t ? null : 'getToken رجّع فاضي' };
  } catch (err) {
    const e = err as { code?: string; message?: string };
    return { token: null, error: `${e.code ? e.code + ': ' : ''}${String(e.message || err).slice(0, 300)}` };
  }
}

/* ---------- Environment checks ---------- */

export const isIOS = (): boolean =>
  typeof navigator !== 'undefined' &&
  (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

export const isStandalone = (): boolean =>
  typeof window !== 'undefined' &&
  (window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true);

export const pushSupported = (): boolean =>
  typeof window !== 'undefined' &&
  'serviceWorker' in navigator &&
  'PushManager' in window &&
  'Notification' in window;

/** iPhone in Safari (not opened from the Home Screen): web push isn't available there. */
export const needsHomeScreenForPush = (): boolean => isIOS() && !isStandalone();

export const notificationPermission = (): NotificationPermission | 'unsupported' =>
  pushSupported() ? Notification.permission : 'unsupported';

/* ---------- Tokens ---------- */

async function getFcmToken(): Promise<string | null> {
  if (!pushSupported() || !VAPID_KEY) return null;
  const { getMessaging, getToken, isSupported } = await import('firebase/messaging');
  if (!(await isSupported())) return null;
  const registration = await navigator.serviceWorker.ready;
  const messaging = getMessaging(firebaseApp);
  return getToken(messaging, { vapidKey: VAPID_KEY, serviceWorkerRegistration: registration });
}

async function saveToken(uid: string, token: string) {
  const previous = localStorage.getItem(TOKEN_KEY);
  const data: Record<string, unknown> = {
    uid,
    fcmTokens: arrayUnion(token),
    updatedAt: serverTimestamp(),
  };
  await setDoc(doc(db, 'users', uid), data, { merge: true });
  if (previous && previous !== token) {
    await setDoc(
      doc(db, 'users', uid),
      { uid, fcmTokens: arrayRemove(previous), updatedAt: serverTimestamp() },
      { merge: true }
    ).catch(() => {});
  }
  localStorage.setItem(TOKEN_KEY, token);
}

/** Button tap only ("فعّل الإشعارات"): asks permission, then registers this device. */
export async function enablePush(uid: string): Promise<'granted' | 'denied' | 'unsupported' | 'error'> {
  if (!pushSupported() || needsHomeScreenForPush()) return 'unsupported';
  try {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') return 'denied';
    const token = await getFcmToken();
    if (!token) return VAPID_KEY ? 'unsupported' : 'error';
    await saveToken(uid, token);
    return 'granted';
  } catch (err) {
    console.warn('push enable failed', err);
    return 'error';
  }
}

/** Every app open: refresh this device's token when permission was already given. */
export async function refreshPushToken(uid: string): Promise<void> {
  if (!pushSupported() || Notification.permission !== 'granted') return;
  try {
    const token = await getFcmToken();
    if (token && token !== localStorage.getItem(TOKEN_KEY)) await saveToken(uid, token);
    else if (token) {
      // Make sure it is still on the user doc (e.g. after a cleanup).
      await setDoc(
        doc(db, 'users', uid),
        { uid, fcmTokens: arrayUnion(token), updatedAt: serverTimestamp() },
        { merge: true }
      );
    }
  } catch {
    // ignore
  }
}

/** Logout: take this device off the account first, then sign out. */
export async function signOutWithPushCleanup(): Promise<void> {
  const user = auth.currentUser;
  const token = localStorage.getItem(TOKEN_KEY);
  if (user && token) {
    try {
      await setDoc(
        doc(db, 'users', user.uid),
        { uid: user.uid, fcmTokens: arrayRemove(token), updatedAt: serverTimestamp() },
        { merge: true }
      );
      const { getMessaging, deleteToken, isSupported } = await import('firebase/messaging');
      if (await isSupported()) await deleteToken(getMessaging(firebaseApp)).catch(() => {});
    } catch {
      // ignore
    }
  }
  localStorage.removeItem(TOKEN_KEY);
  await signOut(auth);
}

/* ---------- Preferences (users/{uid}.notifyPref, .mutedUids) ---------- */

export interface PushPrefs {
  notifyPref: NotifyPref;
  mutedUids: string[];
  hasToken: boolean;
}

export function usePushPrefs(uid: string | null): PushPrefs {
  const [prefs, setPrefs] = useState<PushPrefs>({ notifyPref: 'all', mutedUids: [], hasToken: false });
  useEffect(() => {
    if (!uid) return;
    return onSnapshot(
      doc(db, 'users', uid),
      (snap) => {
        const d = (snap.data() || {}) as {
          notifyPref?: NotifyPref;
          mutedUids?: string[];
          fcmTokens?: string[];
        };
        const mine = localStorage.getItem(TOKEN_KEY);
        setPrefs({
          notifyPref: d.notifyPref || 'all',
          mutedUids: Array.isArray(d.mutedUids) ? d.mutedUids : [],
          hasToken: Boolean(mine && Array.isArray(d.fcmTokens) && d.fcmTokens.includes(mine)),
        });
      },
      () => {}
    );
  }, [uid]);
  return prefs;
}

export function setNotifyPref(uid: string, pref: NotifyPref) {
  return setDoc(doc(db, 'users', uid), { uid, notifyPref: pref, updatedAt: serverTimestamp() }, { merge: true });
}

export function setMemberMuted(uid: string, targetUid: string, muted: boolean) {
  return setDoc(
    doc(db, 'users', uid),
    {
      uid,
      mutedUids: muted ? arrayUnion(targetUid) : arrayRemove(targetUid),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
}

/* ---------- App badge ---------- */

export function setBadgeCount(n: number) {
  const nav = navigator as Navigator & {
    setAppBadge?: (n?: number) => Promise<void>;
    clearAppBadge?: () => Promise<void>;
  };
  try {
    if (n > 0) nav.setAppBadge?.(n)?.catch(() => {});
    else nav.clearAppBadge?.()?.catch(() => {});
  } catch {
    // unsupported
  }
}

/** Tell the service worker which screen is open, so it skips a push for that chat. */
export function reportOpenView(url: string | null) {
  hubReportView(url);
  try {
    navigator.serviceWorker?.controller?.postMessage({ type: 'alemara:view', url });
  } catch {
    // ignore
  }
}

/* ---------- Deep links used in push data.url ---------- */

export const pushUrls = {
  group: () => '/?chat=group',
  dm: (peerUid: string) => `/?chat=dm&peer=${encodeURIComponent(peerUid)}`,
  call: (callId: string) => `/?call=${encodeURIComponent(callId)}`,
  majlis: () => '/?majlis=1',
  events: () => '/?tab=events',
  jamia: () => '/?tab=jamia',
  story: (uid: string) => `/?story=${encodeURIComponent(uid)}`,
  admin: () => '/?admin=1',
  home: () => '/',
};

/** Message preview for a push body. */
export function pushBodyFor(type: string, text: string): string {
  switch (type) {
    case 'voice':
      return '🎤 صوتية';
    case 'image':
      return '📷 صورة';
    case 'video':
      return '🎬 مقطع';
    case 'sticker':
      return 'أرسل ملصق 🎨';
    case 'file':
      return '📎 ملف';
    case 'location':
      return '📍 موقع';
    default:
      return text.slice(0, 160);
  }
}

/** Members mentioned with @name in a group message. */
export function findMentions<T extends { uid: string; displayName: string }>(
  text: string,
  members: T[],
  senderUid: string
): T[] {
  if (!text.includes('@')) return [];
  return members.filter(
    (m) => m.uid !== senderUid && m.displayName && text.includes(`@${m.displayName}`)
  );
}
