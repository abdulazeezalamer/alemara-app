import React from 'react';
import { reportError } from '../usage/errors';

/**
 * «Importing a module script failed»: the map and the Sega/Nintendo games are loaded only when opened.
 * After an update Vercel no longer has the old build's files, so an app that was open from before
 * can't fetch them. Two fixes, and never an automatic reload (it could loop):
 *  1) preloadSoon(): fetch those parts quietly a few seconds after the app opens, so they're in memory;
 *  2) ChunkBoundary: if it still fails, a card «نزل تحديث جديد، اضغط عشان تكمّل» — the member taps it.
 */

type Loader<T> = () => Promise<{ default: T }>;

export function lazyWithPreload<T extends React.ComponentType<any>>(load: Loader<T>) {
  let p: Promise<{ default: T }> | null = null;
  const get = () => {
    if (!p) {
      p = load().catch((e) => {
        p = null; // a later try may work (e.g. the network came back)
        throw e;
      });
    }
    return p;
  };
  const C = React.lazy(get);
  return Object.assign(C, { preload: () => get().then(() => undefined, () => undefined) });
}

/** Quietly loads these parts once the app has settled (idle time, after `delayMs`). */
export function preloadSoon(parts: { preload: () => Promise<void> }[], delayMs = 6000) {
  const run = () => parts.reduce((chain, part) => chain.then(() => part.preload()), Promise.resolve());
  window.setTimeout(() => {
    const idle = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number })
      .requestIdleCallback;
    if (idle) idle(() => void run(), { timeout: 5000 });
    else void run();
  }, delayMs);
}

export const isChunkError = (e: unknown) =>
  /Importing a module script failed|Failed to fetch dynamically imported module|error loading dynamically imported module|ChunkLoadError|Loading chunk [\w-]+ failed|Unable to preload CSS/i.test(
    String((e as Error)?.message || e)
  );

interface BoundaryState {
  failed: 'chunk' | 'other' | null;
}

/** Around a lazy part: a chunk that can't be fetched shows the update card; anything else, a retry. */
export class ChunkBoundary extends React.Component<{ children: React.ReactNode; compact?: boolean }, BoundaryState> {
  state: BoundaryState = { failed: null };

  static getDerivedStateFromError(error: unknown): BoundaryState {
    return { failed: isChunkError(error) ? 'chunk' : 'other' };
  }

  componentDidCatch(error: unknown) {
    console.warn('lazy part failed', error);
    // A missing chunk after an update is expected (the user taps to reload); anything else is a bug.
    if (!isChunkError(error)) reportError(error, 'جزء من التطبيق');
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const chunk = this.state.failed === 'chunk';
    return (
      <div dir="rtl" className={`flex items-center justify-center p-6 text-center ${this.props.compact ? '' : 'min-h-[50vh]'}`}>
        <div className="w-full max-w-sm rounded-2xl border border-[#D4AF37]/35 bg-[#1E130C] p-5 shadow-xl">
          <p className="text-base font-bold text-[#F7EFE4]">{chunk ? 'نزل تحديث جديد 🎉' : 'صار خطأ بسيط'}</p>
          <p className="mt-1.5 text-sm leading-relaxed text-[#B9A590]">
            {chunk ? 'اضغط عشان تكمّل على النسخة الجديدة.' : 'جرّب مرة ثانية.'}
          </p>
          <button
            type="button"
            onClick={() => (chunk ? window.location.reload() : this.setState({ failed: null }))}
            className="mt-4 inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-[#D4AF37] px-4 py-2.5 text-sm font-bold text-[#1A110B]"
          >
            {chunk ? 'اضغط عشان تكمّل' : 'جرّب مرة ثانية'}
          </button>
        </div>
      </div>
    );
  }
}
