import React, { useEffect, useState } from 'react';

const MakerEntry = React.lazy(() => import('./maker/MakerEntry'));

/**
 * A picture shared to الإمارة from another app (Android share sheet → manifest
 * share_target → the service worker keeps it): the sticker maker opens on it.
 */
export const SharedStickerHost: React.FC<{ uid: string | null; enabled: boolean; isAdmin?: boolean }> = ({ uid, enabled, isAdmin }) => {
  const [file, setFile] = useState<Blob | null>(null);
  useEffect(() => {
    if (!enabled || !uid) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('share') !== 'sticker') return;
    params.delete('share');
    const rest = params.toString();
    window.history.replaceState(window.history.state, '', window.location.pathname + (rest ? `?${rest}` : '') + window.location.hash);
    (async () => {
      try {
        const cache = await caches.open('alemara-share');
        const res = await cache.match('/shared-sticker-file');
        if (!res) return;
        const blob = await res.blob();
        await cache.delete('/shared-sticker-file');
        if (blob.size > 0) setFile(blob);
      } catch {
        /* nothing shared */
      }
    })();
  }, [enabled, uid]);
  if (!file || !uid) return null;
  return (
    <React.Suspense fallback={null}>
      <MakerEntry uid={uid} isAdmin={isAdmin} initialFile={file} onClose={() => setFile(null)} />
    </React.Suspense>
  );
};
