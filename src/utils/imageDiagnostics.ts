/**
 * Chat images that failed to show this session, and why: for the console
 * (console.warn with the mediaId) and the "فحص النظام" line.
 */

export type ImageFailReason = 'missing' | 'denied' | 'network' | 'timeout' | 'decode' | 'unknown';

export const IMAGE_FAIL_LABEL: Record<ImageFailReason, string> = {
  missing: 'الصورة محذوفة أو ما لها ملف',
  denied: 'القواعد منعت القراءة',
  network: 'النت',
  timeout: 'طوّلت وما وصلت',
  decode: 'صيغة ما يفتحها الجهاز',
  unknown: 'سبب ثاني',
};

type Failure = { mediaId: string; reason: ImageFailReason; detail: string; at: number };

const failures: Failure[] = [];
const listeners = new Set<() => void>();

/** Sorts an error from the media read into a reason. */
export function classifyImageError(err: unknown): { reason: ImageFailReason; detail: string } {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  let msg = raw;
  try {
    // handleFirestoreError throws JSON with the original message inside.
    const parsed = JSON.parse(raw) as { error?: string };
    if (parsed?.error) msg = parsed.error;
  } catch {
    // plain message
  }
  const m = msg.toLowerCase();
  if (m.includes('permission') || m.includes('insufficient')) return { reason: 'denied', detail: msg };
  if (m.includes('offline') || m.includes('unavailable') || m.includes('network') || m.includes('failed to fetch')) {
    return { reason: 'network', detail: msg };
  }
  if (m.includes('timeout')) return { reason: 'timeout', detail: msg };
  return { reason: 'unknown', detail: msg };
}

export function recordImageFailure(mediaId: string, reason: ImageFailReason, detail = '') {
  console.warn('[chat-image] ما انفتحت الصورة', { mediaId, reason, detail });
  // One entry per image: a retry that fails again just updates it.
  const i = failures.findIndex((f) => f.mediaId === mediaId);
  const entry = { mediaId, reason, detail: detail.slice(0, 200), at: Date.now() };
  if (i >= 0) failures[i] = entry;
  else failures.push(entry);
  if (failures.length > 200) failures.shift();
  listeners.forEach((l) => l());
}

/** A retry worked: the image no longer counts as failed. */
export function clearImageFailure(mediaId: string) {
  const i = failures.findIndex((f) => f.mediaId === mediaId);
  if (i < 0) return;
  failures.splice(i, 1);
  listeners.forEach((l) => l());
}

export function imageFailureSummary() {
  const byReason = new Map<ImageFailReason, number>();
  for (const f of failures) byReason.set(f.reason, (byReason.get(f.reason) || 0) + 1);
  return { count: failures.length, byReason, recent: failures.slice(-3).map((f) => f.mediaId) };
}

export function onImageFailuresChange(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
