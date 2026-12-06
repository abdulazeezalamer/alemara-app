import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { List, SpeakerHigh, SpeakerSlash } from '@phosphor-icons/react';
import { useCalls } from '../calls/CallProvider';
import { SheetPortal } from '../components/SheetPortal';
import { setGameAudio } from '../utils/mediaPlayback';
import { EmulatorBridge } from './emulatorBridge';
import { computeLayout, type Insets } from './padLayout';
import { PadSettingsSheet } from './PadSettingsSheet';
import { loadPadSettings, resetPadSettings, savePadSettings, type Offset, type PadGroup, type PadSettings } from './padSettings';
import { PlayerMenu, type MenuAction } from './PlayerMenu';
import { RetroCover } from './RetroCover';
import { loadGameVolume, saveGameVolume, setUiSounds, uiSoundsOn, type GameVolume } from './retroSounds';
import { putSave, type RetroGame, type RetroSave, type SaveSlot } from './romStore';
import { backupSave } from './saveBackup';
import { SaveSlots } from './SaveSlots';
import { SYSTEMS, type SystemId } from './systems';
import { TouchPad } from './TouchPad';
import { useGamepad } from './useGamepad';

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
  /** The shelf record (its CRC names the save backup). */
  record: RetroGame;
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
      className="pointer-events-none fixed z-[6] overflow-hidden"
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

/** Safe-area insets (notch, home bar), read from CSS env(). */
function useInsets(): Insets {
  const [ins, setIns] = useState<Insets>({ top: 0, right: 0, bottom: 0, left: 0 });
  useEffect(() => {
    const el = document.createElement('div');
    el.style.cssText =
      'position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
    document.body.appendChild(el);
    const read = () => {
      const cs = getComputedStyle(el);
      setIns({
        top: parseFloat(cs.paddingTop) || 0,
        right: parseFloat(cs.paddingRight) || 0,
        bottom: parseFloat(cs.paddingBottom) || 0,
        left: parseFloat(cs.paddingLeft) || 0,
      });
    };
    read();
    window.addEventListener('resize', read);
    return () => {
      window.removeEventListener('resize', read);
      el.remove();
    };
  }, []);
  return ins;
}

function useWindowSize() {
  const [size, setSize] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  useEffect(() => {
    const on = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', on);
    window.addEventListener('orientationchange', on);
    return () => {
      window.removeEventListener('resize', on);
      window.removeEventListener('orientationchange', on);
    };
  }, []);
  return size;
}

const canVibrate = typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';

/** Full-screen game: play.html in an iframe, the pad and menu drawn by the app. */
export const RetroPlayer: React.FC<{ game: PlayRequest; uid?: string; onExit: () => void }> = ({ game, uid, onExit }) => {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const bridgeRef = useRef<EmulatorBridge | null>(null);
  const [status, setStatus] = useState<'loading' | 'playing' | 'error'>('loading');
  const [progress, setProgress] = useState('');
  const [intro, setIntro] = useState(!!game.launch);
  const [menu, setMenu] = useState<'closed' | 'main' | 'pad' | 'save' | 'load'>('closed');
  const [saving, setSaving] = useState(false);
  const [savesVersion, setSavesVersion] = useState(0);
  const [paused, setPaused] = useState(false);
  const [ff, setFf] = useState(false);
  const [editing, setEditing] = useState(false);
  const [remapping, setRemapping] = useState<number | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [audioLocked, setAudioLocked] = useState(false);
  const [vol, setVolState] = useState<GameVolume>(loadGameVolume);
  const [uiSounds, setUiSoundsState] = useState(uiSoundsOn);
  const volRef = useRef(vol);
  volRef.current = vol;
  const sys = SYSTEMS[game.system];
  const { call } = useCalls();
  const [settings, setSettingsState] = useState<PadSettings>(() => loadPadSettings(game.system));
  const { w, h } = useWindowSize();
  const insets = useInsets();

  const setSettings = useCallback(
    (s: PadSettings) => {
      setSettingsState(s);
      savePadSettings(game.system, s);
    },
    [game.system]
  );

  const say = useCallback((t: string) => {
    setToast(t);
    window.setTimeout(() => setToast((cur) => (cur === t ? null : cur)), 1800);
  }, []);

  /* ---------- the emulator ---------- */
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    let alive = true;
    const bridge = new EmulatorBridge(frame, {
      onStarted: () => setStatus('playing'),
      onError: () => setStatus('error'),
      onProgress: (t) => setProgress(t),
      onAudioLocked: (locked) => setAudioLocked(locked),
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
        volume: volRef.current.volume,
        muted: volRef.current.muted,
      });
    })();
    return () => {
      alive = false;
      bridge.dispose();
      bridgeRef.current = null;
    };
  }, [game, sys]);

  /* ---------- input: the touch pad and a Bluetooth pad, merged ---------- */
  const touchHeld = useRef(new Set<number>());
  const padHeld = useRef(new Set<number>());
  const sent = useRef(new Set<number>());
  const flush = useCallback(
    (fromTouch: boolean) => {
      const b = bridgeRef.current;
      const want = new Set<number>([...touchHeld.current, ...padHeld.current]);
      let pressedNew = false;
      want.forEach((i) => {
        if (!sent.current.has(i)) {
          b?.input(i, true);
          pressedNew = true;
        }
      });
      sent.current.forEach((i) => {
        if (!want.has(i)) b?.input(i, false);
      });
      sent.current = want;
      if (pressedNew && fromTouch && settings.haptics && canVibrate) navigator.vibrate(12);
    },
    [settings.haptics]
  );
  const onTouchSet = useCallback(
    (held: Set<number>) => {
      touchHeld.current = held;
      flush(true);
    },
    [flush]
  );
  const onPadHeld = useCallback(
    (held: Set<number>) => {
      padHeld.current = held;
      flush(false);
    },
    [flush]
  );

  const pad = useGamepad({
    enabled: menu === 'closed' || remapping !== null,
    padMap: settings.padMap,
    onHeld: remapping !== null ? () => {} : onPadHeld,
    onRawPress: (button) => {
      if (remapping === null) return;
      const map = { ...settings.padMap };
      Object.keys(map).forEach((k) => {
        if (map[Number(k)] === remapping) delete map[Number(k)];
      });
      map[button] = remapping;
      setSettings({ ...settings, padMap: map });
      setRemapping(null);
    },
  });
  const showTouch = !pad.connected || editing;

  const layout = useMemo(
    () => computeLayout(w, h, insets, sys, settings.scale, settings.offsets[w > h ? 'landscape' : 'portrait'], showTouch),
    [w, h, insets, sys, settings, showTouch]
  );

  const moveGroup = useCallback(
    (group: PadGroup, delta: Offset) => {
      const o = layout.orientation;
      setSettingsState((cur) => {
        const prev = cur.offsets[o][group] || { x: 0, y: 0 };
        const next = { ...cur, offsets: { ...cur.offsets, [o]: { ...cur.offsets[o], [group]: { x: prev.x + delta.x, y: prev.y + delta.y } } } };
        return next;
      });
    },
    [layout.orientation]
  );
  // Placement is saved when a drag ends.
  const onMoveGroup = useCallback(
    (group: PadGroup, delta: Offset, done: boolean) => {
      if (done) setSettingsState((cur) => (savePadSettings(game.system, cur), cur));
      else moveGroup(group, delta);
    },
    [moveGroup, game.system]
  );

  /* ---------- pause / menu ---------- */
  const running = menu === 'closed' && !paused && !editing;
  useEffect(() => {
    const b = bridgeRef.current;
    if (!b || status !== 'playing') return;
    if (running) b.resume();
    else b.pause();
  }, [running, status]);

  const unlock = useCallback(() => bridgeRef.current?.unlockAudio(), []);

  /* ---------- sound: one player for the whole app ---------- */
  // The game takes the sound: voice notes and videos stop, the radio goes quiet
  // (and comes back on exit if it was on). A call, the majlis or a voice note pauses it.
  useEffect(() => {
    setGameAudio(true, () => setPaused(true));
    return () => setGameAudio(false);
  }, []);

  const inCall = !!call && call.phase !== 'ended';
  useEffect(() => {
    if (inCall) setPaused(true);
  }, [inCall]);

  // To the background (home button, lock, another app): pause and go quiet.
  useEffect(() => {
    const on = () => {
      if (document.visibilityState === 'hidden') setPaused(true);
    };
    document.addEventListener('visibilitychange', on);
    window.addEventListener('pagehide', on);
    return () => {
      document.removeEventListener('visibilitychange', on);
      window.removeEventListener('pagehide', on);
    };
  }, []);

  const setVol = useCallback((v: GameVolume) => {
    setVolState(v);
    saveGameVolume(v);
    bridgeRef.current?.volume(v.volume, v.muted);
  }, []);

  /* ---------- saves ---------- */
  const busySaving = useRef(false);
  const saveTo = useCallback(
    async (slot: SaveSlot): Promise<boolean> => {
      const b = bridgeRef.current;
      if (!b?.started || busySaving.current) return false;
      busySaving.current = true;
      try {
        const r = await b.save();
        if (!r) return false;
        const row = await putSave({
          gameId: game.gameId,
          slot,
          state: new Blob([r.state]),
          shot: r.shot ? new Blob([r.shot], { type: 'image/jpeg' }) : null,
          sram: r.sram ? new Blob([r.sram]) : null,
          at: Date.now(),
        });
        setSavesVersion((v) => v + 1);
        void backupSave(uid, game.record, row);
        return true;
      } catch {
        return false;
      } finally {
        busySaving.current = false;
      }
    },
    [game.gameId, game.record, uid]
  );

  // Going to the background: an automatic save first (iPhones may close the app).
  useEffect(() => {
    const on = () => {
      if (document.visibilityState === 'hidden') void saveTo('auto');
    };
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, [saveTo]);

  // Leaving: save where he is («كمّل من حيث وقفت»), then close.
  const exit = useCallback(async () => {
    if (saving) return;
    setSaving(true);
    if (bridgeRef.current?.started) await saveTo('auto');
    onExit();
  }, [onExit, saveTo, saving]);

  const onMenu = (a: MenuAction) => {
    const b = bridgeRef.current;
    switch (a) {
      case 'resume':
        setPaused(false);
        setMenu('closed');
        unlock();
        break;
      case 'pause':
        setPaused(true);
        setMenu('closed');
        break;
      case 'ff':
        b?.fastForward(!ff);
        setFf(!ff);
        break;
      case 'reset':
        b?.reset();
        setMenu('closed');
        setPaused(false);
        unlock();
        break;
      case 'pad':
        setMenu('pad');
        break;
      case 'save':
        setMenu('save');
        break;
      case 'load':
        setMenu('load');
        break;
      case 'exit':
        void exit();
        break;
      default:
        break;
    }
  };

  const s = layout.screen;
  return (
    <SheetPortal>
      <div className="fixed inset-0 z-[80] overflow-hidden bg-black" dir="ltr" data-orientation={layout.orientation}>
        <iframe
          ref={frameRef}
          src="/play.html"
          title={game.title}
          allow="autoplay; fullscreen"
          className="absolute border-0"
          style={{ left: s.x, top: s.y, width: s.w, height: s.h }}
          data-testid="game-frame"
        />

        {showTouch && (
          <TouchPad
            sys={sys}
            layout={layout}
            scale={settings.scale}
            opacity={settings.opacity}
            editing={editing}
            onTouchSet={onTouchSet}
            onFirstTouch={unlock}
            onMoveGroup={onMoveGroup}
          />
        )}

        {status !== 'playing' && !intro && (
          <div
            className="pointer-events-none absolute z-[2] flex items-center justify-center px-6 text-center text-sm font-bold text-[#E8DAC6]"
            style={{ left: s.x, top: s.y, width: s.w, height: s.h }}
            dir="rtl"
          >
            {status === 'error' ? 'ما اشتغلت اللعبة 😕 تأكد من النت وجرّب مرة ثانية.' : `يشغّل اللعبة... ${/\d+%/.exec(progress)?.[0] || ''}`}
          </div>
        )}

        {paused && menu === 'closed' && !editing && (
          <button
            type="button"
            onClick={() => {
              setPaused(false);
              unlock();
            }}
            className="absolute z-[3] flex items-center justify-center bg-black/50 text-lg font-extrabold text-white"
            style={{ left: s.x, top: s.y, width: s.w, height: s.h }}
            dir="rtl"
          >
            ⏸ موقفة — اضغط تكمّل
          </button>
        )}

        {status === 'playing' && audioLocked && running && !vol.muted && (
          <button
            type="button"
            onClick={unlock}
            dir="rtl"
            className="absolute z-[3] rounded-full bg-black/70 px-3 py-1.5 text-xs font-bold text-white ring-1 ring-white/20"
            style={{ left: s.x + s.w / 2, top: s.y + s.h - 40, transform: 'translateX(-50%)' }}
          >
            🔊 اضغط عشان يطلع الصوت
          </button>
        )}

        {!editing && (
          <button
            type="button"
            aria-label={vol.muted ? 'شغّل الصوت' : 'اكتم الصوت'}
            aria-pressed={vol.muted}
            onClick={() => {
              unlock();
              setVol({ ...vol, muted: !vol.muted });
            }}
            className="absolute z-[4] flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white ring-1 ring-white/20 backdrop-blur"
            style={{ right: insets.right + 62, top: insets.top + 6 }}
          >
            {vol.muted ? <SpeakerSlash className="h-5 w-5" /> : <SpeakerHigh className="h-5 w-5" />}
          </button>
        )}

        {/* The small menu button. */}
        {!editing && (
          <button
            type="button"
            aria-label="قائمة اللعبة"
            onClick={() => {
              unlock();
              setMenu('main');
            }}
            className="absolute z-[4] flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white ring-1 ring-white/20 backdrop-blur"
            style={{ right: insets.right + 10, top: insets.top + 6 }}
          >
            <List className="h-5 w-5" />
          </button>
        )}
        {ff && menu === 'closed' && (
          <span className="absolute z-[4] rounded-full bg-[#D4AF37] px-2 py-0.5 text-[11px] font-black text-black" style={{ left: insets.left + 12, top: insets.top + 16 }}>
            ×2
          </span>
        )}

        {editing && (
          <div
            dir="rtl"
            className="absolute inset-x-0 z-[4] mx-auto flex w-fit items-center gap-2 rounded-2xl bg-[#1E130C]/95 p-2 text-xs font-bold text-[#F3D98B] ring-1 ring-[#D4AF37]/40"
            style={{ top: insets.top + 8 }}
          >
            <span className="px-1">اسحب الأزرار لمكانها</span>
            <button
              type="button"
              onClick={() => setSettings({ ...settings, offsets: { ...settings.offsets, [layout.orientation]: {} } })}
              className="rounded-xl bg-[#2B1D13] px-3 py-2 text-[#E8DAC6]"
            >
              رجّعها
            </button>
            <button
              type="button"
              onClick={() => {
                setSettings(settings);
                setEditing(false);
                setMenu('pad');
              }}
              className="rounded-xl bg-[#D4AF37] px-3 py-2 text-[#1A110B]"
            >
              تم
            </button>
          </div>
        )}

        {menu !== 'closed' && (
          <PlayerMenu title={game.title} ff={ff} canSave={status === 'playing'} onAction={onMenu}>
            {(menu === 'save' || menu === 'load') && (
              <SaveSlots
                gameId={game.gameId}
                mode={menu}
                version={savesVersion}
                onBack={() => setMenu('main')}
                onPick={async (slot, existing) => {
                  if (menu === 'save') {
                    const ok = await saveTo(slot);
                    say(ok ? `انحفظت بخانة ${slot} ✅` : 'ما انحفظت 😕');
                    if (ok) {
                      setMenu('closed');
                      unlock();
                    }
                  } else if (existing) {
                    const ok = await bridgeRef.current?.load(await existing.state.arrayBuffer());
                    say(ok ? 'رجعت للحفظ ✅' : 'ما قدرت أرجّعه 😕');
                    if (ok) {
                      setPaused(false);
                      setMenu('closed');
                      unlock();
                    }
                  }
                }}
              />
            )}
            {menu === 'pad' && (
              <div className="mt-4 border-t border-[#D4AF37]/20 pt-3">
                <PadSettingsSheet
                  sys={sys}
                  settings={settings}
                  onChange={setSettings}
                  onArrange={() => {
                    setMenu('closed');
                    setEditing(true);
                  }}
                  onReset={() => setSettings(resetPadSettings())}
                  onBack={() => {
                    setRemapping(null);
                    setMenu('main');
                  }}
                  padName={pad.name}
                  remapping={remapping}
                  onRemap={setRemapping}
                  canVibrate={canVibrate}
                  sound={
                    <div className="space-y-3 rounded-2xl bg-[#140C07] p-3">
                      <p className="text-xs font-extrabold text-[#F3D98B]">الصوت</p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          aria-label={vol.muted ? 'شغّل الصوت' : 'اكتم الصوت'}
                          onClick={() => setVol({ ...vol, muted: !vol.muted })}
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#2B1D13] text-[#F3D98B]"
                        >
                          {vol.muted ? <SpeakerSlash className="h-5 w-5" /> : <SpeakerHigh className="h-5 w-5" />}
                        </button>
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.05}
                          value={vol.volume}
                          onChange={(e) => setVol({ volume: Number(e.target.value), muted: false })}
                          className="w-full accent-[#D4AF37]"
                          aria-label="صوت اللعبة"
                        />
                      </div>
                      <label className="flex items-center justify-between text-xs font-bold text-[#E8DAC6]">
                        أصوات اللانشر
                        <input
                          type="checkbox"
                          checked={uiSounds}
                          onChange={(e) => {
                            setUiSounds(e.target.checked);
                            setUiSoundsState(e.target.checked);
                          }}
                          className="h-5 w-5 accent-[#D4AF37]"
                        />
                      </label>
                    </div>
                  }
                />
              </div>
            )}
          </PlayerMenu>
        )}

        {saving && (
          <div dir="rtl" className="absolute inset-0 z-[8] flex items-center justify-center bg-black/70 text-sm font-bold text-white">
            يحفظ وين وقفت...
          </div>
        )}

        {toast && (
          <div dir="rtl" className="pointer-events-none absolute inset-x-0 bottom-[30%] z-[7] mx-auto w-fit rounded-full bg-black/80 px-4 py-2 text-sm font-bold text-white">
            {toast}
          </div>
        )}

        {intro && game.launch && <LaunchIntro from={game.launch} onDone={() => setIntro(false)} />}
      </div>
    </SheetPortal>
  );
};
