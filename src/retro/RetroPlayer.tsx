import React, { useEffect, useRef, useState } from 'react';
import { X } from '@phosphor-icons/react';
import { SheetPortal } from '../components/SheetPortal';
import { EmulatorBridge } from './emulatorBridge';
import { RetroCover } from './RetroCover';
import type { RetroSave } from './romStore';
import { SYSTEMS, type SystemId } from './systems';

/** Where the game was opened from: its cover grows into the screen. */
export interface LaunchFrom {
  rect: DOMRect;
  system: SystemId;
  title: string;
  officialName?: string;
  customCover?: Blob;
}

export interface PlayRequest {
  gameId: string;
  system: SystemId;
  fileName: string;
  title: string;
  rom: ArrayBuffer;
  /** Start from this save («كمّل من حيث وقفت»). */
  resumeFrom?: RetroSave | null;
  launch?: LaunchFrom | null;
}

/** The cover flying from the shelf to full screen, then fading into the game. */
const LaunchIntro: React.FC<{ from: LaunchFrom; onDone: () => void }> = ({ from, onDone }) => {
  const [phase, setPhase] = useState<'start' | 'grow' | 'fade'>('start');
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  useEffect(() => {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce) {
      doneRef.current();
      return;
    }
    const a = requestAnimationFrame(() => requestAnimationFrame(() => setPhase('grow')));
    const b = window.setTimeout(() => setPhase('fade'), 480);
    const c = window.setTimeout(() => doneRef.current(), 820);
    return () => {
      cancelAnimationFrame(a);
      window.clearTimeout(b);
      window.clearTimeout(c);
    };
  }, []);
  const r = from.rect;
  const style: React.CSSProperties =
    phase === 'start'
      ? { left: r.left, top: r.top, width: r.width, height: r.height, borderRadius: 12 }
      : { left: 0, top: 0, width: '100%', height: '100%', borderRadius: 0 };
  return (
    <div
      aria-hidden
      className="pointer-events-none fixed z-[2] overflow-hidden"
      style={{
        ...style,
        opacity: phase === 'fade' ? 0 : 1,
        transition:
          'left 460ms cubic-bezier(.2,.8,.2,1), top 460ms cubic-bezier(.2,.8,.2,1), width 460ms cubic-bezier(.2,.8,.2,1), height 460ms cubic-bezier(.2,.8,.2,1), border-radius 460ms, opacity 320ms ease-out',
      }}
    >
      <RetroCover
        system={from.system}
        title={from.title}
        officialName={from.officialName}
        customCover={from.customCover}
        className="h-full w-full"
        style={{ aspectRatio: 'auto' }}
      />
      <div className="absolute inset-0 bg-black transition-opacity duration-300" style={{ opacity: phase === 'start' ? 0 : 0.55 }} />
    </div>
  );
};

/** Full-screen game: play.html in an iframe, isolated from the app. */
export const RetroPlayer: React.FC<{ game: PlayRequest; onExit: () => void }> = ({ game, onExit }) => {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const bridgeRef = useRef<EmulatorBridge | null>(null);
  const [status, setStatus] = useState<'loading' | 'playing' | 'error'>('loading');
  const [intro, setIntro] = useState(!!game.launch);
  const sys = SYSTEMS[game.system];

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    let alive = true;
    const bridge = new EmulatorBridge(frame, {
      onStarted: () => setStatus('playing'),
      onError: () => setStatus('error'),
    });
    bridgeRef.current = bridge;
    (async () => {
      const state = game.resumeFrom ? await game.resumeFrom.state.arrayBuffer() : null;
      const sram = game.resumeFrom?.sram ? await game.resumeFrom.sram.arrayBuffer() : null;
      if (!alive) return;
      bridge.boot({
        ejsCore: sys.ejsCore,
        core: sys.core,
        fileName: game.fileName,
        gameName: game.gameId,
        rom: game.rom.slice(0),
        state,
        sram,
        volume: 1,
        muted: false,
      });
    })();
    return () => {
      alive = false;
      bridge.dispose();
      bridgeRef.current = null;
    };
  }, [game, sys]);

  return (
    <SheetPortal>
      <div className="fixed inset-0 z-[80] bg-black" dir="ltr">
        <iframe
          ref={frameRef}
          src="/play.html"
          title={game.title}
          allow="autoplay; fullscreen"
          className="absolute inset-0 h-full w-full border-0"
        />
        {status !== 'playing' && !intro && (
          <div className="pointer-events-none absolute inset-x-0 bottom-24 text-center text-sm font-bold text-[#E8DAC6]" dir="rtl">
            {status === 'error' ? 'ما اشتغلت اللعبة، جرّب مرة ثانية.' : 'يشغّل اللعبة...'}
          </div>
        )}
        <button
          type="button"
          aria-label="اطلع من اللعبة"
          onClick={onExit}
          className="absolute right-3 top-[calc(env(safe-area-inset-top)+10px)] flex h-10 w-10 items-center justify-center rounded-full bg-black/60 text-white"
        >
          <X className="h-5 w-5" />
        </button>
        {intro && game.launch && <LaunchIntro from={game.launch} onDone={() => setIntro(false)} />}
      </div>
    </SheetPortal>
  );
};
