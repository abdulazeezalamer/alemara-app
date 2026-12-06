import React, { useEffect, useRef, useState } from 'react';
import { X } from '@phosphor-icons/react';
import { SheetPortal } from '../components/SheetPortal';
import { EmulatorBridge } from './emulatorBridge';
import { SYSTEMS, type SystemId } from './systems';

export interface PlayRequest {
  system: SystemId;
  fileName: string;
  title: string;
  rom: ArrayBuffer;
  state?: ArrayBuffer | null;
}

/** Full-screen game: play.html in an iframe, isolated from the app. */
export const RetroPlayer: React.FC<{ game: PlayRequest; onExit: () => void }> = ({ game, onExit }) => {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const bridgeRef = useRef<EmulatorBridge | null>(null);
  const [status, setStatus] = useState<'loading' | 'playing' | 'error'>('loading');
  const sys = SYSTEMS[game.system];

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const bridge = new EmulatorBridge(frame, {
      onStarted: () => setStatus('playing'),
      onError: () => setStatus('error'),
    });
    bridgeRef.current = bridge;
    bridge.boot({
      ejsCore: sys.ejsCore,
      core: sys.core,
      fileName: game.fileName,
      gameName: game.title,
      rom: game.rom.slice(0),
      state: game.state ? game.state.slice(0) : null,
      volume: 1,
      muted: false,
    });
    return () => {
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
        {status !== 'playing' && (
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
      </div>
    </SheetPortal>
  );
};
