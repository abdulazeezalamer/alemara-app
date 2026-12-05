import { Timestamp } from 'firebase/firestore';

export function formatRelativeArabic(ts: Timestamp | Date | number | null | undefined): string {
  if (!ts) return 'ما هو معروف';
  const date =
    ts instanceof Timestamp
      ? ts.toDate()
      : ts instanceof Date
        ? ts
        : new Date(ts);

  const diffMs = Date.now() - date.getTime();
  const diffSec = Math.floor(diffMs / 1000);
  if (diffSec < 45) return 'الآن';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    if (diffMin === 1) return 'قبل دقيقة';
    if (diffMin === 2) return 'قبل دقيقتين';
    if (diffMin <= 10) return `قبل ${diffMin} دقائق`;
    return `قبل ${diffMin} دقيقة`;
  }
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) {
    if (diffHr === 1) return 'قبل ساعة';
    if (diffHr === 2) return 'قبل ساعتين';
    if (diffHr <= 10) return `قبل ${diffHr} ساعات`;
    return `قبل ${diffHr} ساعة`;
  }
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays === 1) return 'أمس';
  if (diffDays === 2) return 'قبل يومين';
  if (diffDays <= 10) return `قبل ${diffDays} أيام`;
  return date.toLocaleDateString('ar-SA', { day: 'numeric', month: 'short' });
}

export function formatTimeArabic(ts: Timestamp | Date | null | undefined): string {
  if (!ts) return '';
  const date = ts instanceof Timestamp ? ts.toDate() : ts;
  return date.toLocaleTimeString('ar-SA', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDateTimeArabic(iso: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString('ar-SA', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function isTodayIso(iso: string): boolean {
  if (!iso) return false;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return false;
  const now = new Date();
  return (
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  );
}

export function formatIqd(amount: number): string {
  return new Intl.NumberFormat('en-US', {
    maximumFractionDigits: 0,
  }).format(Math.max(0, Math.round(amount)));
}
