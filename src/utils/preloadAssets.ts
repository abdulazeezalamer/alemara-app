import { useEffect, useState } from 'react';
import { DIWANIYA_CHARACTERS, DIWANIYA_ROOM_BG } from '../types/diwaniya';

const retainedImages: HTMLImageElement[] = [];
const preloadedAspects: Record<string, number> = {};
let preloadPromise: Promise<void> | null = null;
let preloadCompleted = false;

function loadAndDecodeImage(
  url: string,
  charId?: string
): Promise<void> {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    retainedImages.push(img);

    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      if (charId && img.naturalWidth > 0 && img.naturalHeight > 0) {
        preloadedAspects[charId] = img.naturalHeight / img.naturalWidth;
      }
      resolve();
    };

    img.onload = () => {
      if (typeof img.decode === 'function') {
        img.decode().then(finish).catch(finish);
      } else {
        finish();
      }
    };
    img.onerror = finish;
    img.src = url;

    if (img.complete && img.naturalWidth > 0) {
      if (typeof img.decode === 'function') {
        img.decode().then(finish).catch(finish);
      } else {
        finish();
      }
    }
  });
}

export function startDiwaniyaPreload(): Promise<void> {
  if (preloadCompleted) return Promise.resolve();
  if (preloadPromise) return preloadPromise;

  const jobs: Promise<void>[] = [
    loadAndDecodeImage(DIWANIYA_ROOM_BG),
    ...DIWANIYA_CHARACTERS.map((c) => loadAndDecodeImage(c.imageSrc, c.id)),
  ];

  // Guarantee loading finishes cleanly even if a CDN request stalls unexpectedly
  const timeoutGuard = new Promise<void>((resolve) => {
    window.setTimeout(resolve, 12000);
  });

  preloadPromise = Promise.race([
    Promise.all(jobs).then(() => undefined),
    timeoutGuard,
  ]).then(() => {
    preloadCompleted = true;
  });

  return preloadPromise;
}

export function getPreloadedCharAspects(): Record<string, number> {
  return { ...preloadedAspects };
}

export function useDiwaniyaPreload(): boolean {
  const [ready, setReady] = useState<boolean>(preloadCompleted);

  useEffect(() => {
    if (preloadCompleted) {
      setReady(true);
      return;
    }
    let mounted = true;
    startDiwaniyaPreload().then(() => {
      if (mounted) setReady(true);
    });
    return () => {
      mounted = false;
    };
  }, []);

  return ready;
}

// Kick off image preloading immediately as soon as the app bundle evaluates
if (typeof window !== 'undefined') {
  startDiwaniyaPreload();
}
