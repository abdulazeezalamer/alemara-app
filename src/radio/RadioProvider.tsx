import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { useCalls } from '../calls/CallProvider';
import type { ChatMessage } from '../types/diwaniya';
import { useMemberNames } from '../utils/memberNames';
import {
  setRadioHold,
  setRadioOn,
  setRadioTrack,
  setRadioVolume,
  useRadioPlayer,
  type RadioPlayerState,
} from '../utils/mediaPlayback';
import { ADHAN_KEYS, baghdadDateKey, baghdadToMs, loadDayTimes } from '../utils/prayerTimes';
import {
  RADIO_QUEUE_MAX,
  applyRadioPlan,
  clockOffset,
  forgetRadioClip,
  loadRadioClip,
  measureClockOffset,
  parseRadioNow,
  parseRadioQueueItem,
  planRadio,
  queueRadioClip,
  radioEndMs,
  radioNowRef,
  radioQueueCol,
  removeQueuedClip,
  serverNow,
  skipRadio,
  stopRadio,
  type RadioNow,
  type RadioQueueItem,
} from './radioSync';
import { RadioMiniBar } from './RadioMiniBar';

const ON_KEY = 'alemara.radio.on';
const VOLUME_KEY = 'alemara.radio.volume';

const readOn = () => {
  try {
    return localStorage.getItem(ON_KEY) === '1';
  } catch {
    return false;
  }
};
const readVolume = () => {
  try {
    const v = Number(localStorage.getItem(VOLUME_KEY));
    return localStorage.getItem(VOLUME_KEY) != null && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.85;
  } catch {
    return 0.85;
  }
};

interface RadioContextValue {
  enabled: boolean;
  currentUid: string;
  isAdmin: boolean;
  /** What is on air (null: the radio is quiet). */
  now: RadioNow | null;
  /** What comes next, in order. */
  queue: RadioQueueItem[];
  /** The listener has delivered radio/now at least once. */
  ready: boolean;
  player: RadioPlayerState;
  volume: number;
  setVolume: (v: number) => void;
  /** «اسمع» / «سكّت» — call it from the tap itself. */
  listen: (on: boolean) => void;
  /** Seconds into the clip on air (the same on every phone). */
  position: () => number;
  queueFull: boolean;
  addClip: (p: { mediaId: string; title: string; durationSec: number }) => Promise<void>;
  removeClip: (item: RadioQueueItem) => Promise<void>;
  stop: () => Promise<void>;
  skip: () => Promise<void>;
}

const RadioContext = createContext<RadioContextValue | null>(null);
export const useRadio = () => useContext(RadioContext);

export const RadioProvider: React.FC<{
  /** Approved members only (never guests). */
  enabled: boolean;
  currentUid: string;
  isAdmin: boolean;
  /** The Diwaniya tab is on screen. */
  inRoom: boolean;
  /** Don't show the small bar (keyboard up, a conversation open). */
  hideMiniBar: boolean;
  groupMessages: ChatMessage[];
  toast: (text: string) => void;
  /** The small bar's tap: back to the Diwaniya. */
  onOpenRoom: () => void;
  children: React.ReactNode;
}> = ({ enabled, currentUid, isAdmin, inRoom, hideMiniBar, groupMessages, toast, onOpenRoom, children }) => {
  const player = useRadioPlayer();
  const names = useMemberNames();
  const { call, inMajlis } = useCalls();
  const [now, setNow] = useState<RadioNow | null>(null);
  const [queue, setQueue] = useState<RadioQueueItem[]>([]);
  const [ready, setReady] = useState(false);
  const [offset, setOffset] = useState(clockOffset);
  const [volume, setVolumeState] = useState(readVolume);
  const [tick, setTick] = useState(0);

  /* ---- The member's own choice (this phone): off by default, never starts by itself ---- */
  const wantOnRef = useRef(readOn());
  const listen = useCallback((on: boolean) => {
    wantOnRef.current = on;
    try {
      localStorage.setItem(ON_KEY, on ? '1' : '0');
    } catch {
      /* ignore */
    }
    setRadioOn(on);
  }, []);
  // «اسمع» was on last time: it comes back with the member's first tap in the app
  // (an iPhone plays nothing before a tap).
  useEffect(() => {
    if (!enabled || !wantOnRef.current) return;
    const arm = () => {
      if (wantOnRef.current) setRadioOn(true);
      cleanup();
    };
    const cleanup = () => {
      window.removeEventListener('pointerup', arm, true);
      window.removeEventListener('touchend', arm, true);
      window.removeEventListener('keydown', arm, true);
    };
    window.addEventListener('pointerup', arm, true);
    window.addEventListener('touchend', arm, true);
    window.addEventListener('keydown', arm, true);
    return cleanup;
  }, [enabled]);
  useEffect(() => {
    if (!enabled) setRadioOn(false);
  }, [enabled]);

  const setVolume = useCallback((v: number) => {
    setVolumeState(v);
    setRadioVolume(v);
    try {
      localStorage.setItem(VOLUME_KEY, String(v));
    } catch {
      /* ignore */
    }
  }, []);
  useEffect(() => setRadioVolume(volume), []); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---- Calls and the voice majlis keep it quiet ---- */
  const inCall = !!call && call.phase !== 'ended';
  useEffect(() => setRadioHold('call', inCall), [inCall]);
  useEffect(() => setRadioHold('majlis', inMajlis), [inMajlis]);

  /* ---- One listener, only while the Diwaniya or the small bar is on screen ---- */
  const miniBarWanted = player.on && !!now;
  const listening = enabled && (inRoom || miniBarWanted);
  useEffect(() => {
    if (!listening) return;
    void measureClockOffset(currentUid).then(setOffset);
    const u1 = onSnapshot(
      radioNowRef(),
      (snap) => {
        setNow(snap.exists() ? parseRadioNow(snap.data({ serverTimestamps: 'estimate' })) : null);
        setReady(true);
      },
      () => setReady(true)
    );
    const u2 = onSnapshot(
      query(radioQueueCol(), orderBy('createdAt', 'asc'), limit(RADIO_QUEUE_MAX + 1)),
      (snap) =>
        setQueue(
          snap.docs
            .map((d) => parseRadioQueueItem(d.id, d.data({ serverTimestamps: 'estimate' })))
            .filter((x): x is RadioQueueItem => !!x)
        ),
      () => setQueue([])
    );
    return () => {
      u1();
      u2();
    };
  }, [listening, currentUid]);

  /* ---- The player follows radio/now ---- */
  useEffect(() => {
    if (!now) {
      setRadioTrack(null);
      return;
    }
    const mediaId = now.mediaId;
    setRadioTrack({
      id: mediaId,
      load: () => loadRadioClip(mediaId),
      startMs: now.startedAtMs - offset,
      durationSec: now.durationSec,
    });
  }, [now, offset]);

  /* ---- Moving the queue on when the clip ends (any phone; the transaction makes it once) ---- */
  const triesRef = useRef(0);
  useEffect(() => {
    if (!listening || !ready) return;
    const plan = planRadio(now, queue, serverNow());
    if (plan.kind === 'idle') {
      triesRef.current = 0;
      if (!now) return;
      // Wake up just after it ends; a little jitter so the phones don't all collide.
      const wait = radioEndMs(now) - serverNow() + 600 + Math.random() * 600;
      const t = window.setTimeout(() => setTick((n) => n + 1), Math.max(250, Math.min(wait, 2_147_000_000)));
      return () => window.clearTimeout(t);
    }
    let cancelled = false;
    const t = window.setTimeout(async () => {
      try {
        await applyRadioPlan(plan);
        triesRef.current = 0;
      } catch {
        // Refused (this phone's clock ran ahead, or offline): try again a bit later.
        triesRef.current += 1;
        if (!cancelled && triesRef.current < 6) window.setTimeout(() => setTick((n) => n + 1), 2500);
      }
    }, Math.random() * 500);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [listening, ready, now, queue, tick]);

  /* ---- My clip finished: its media goes (Firestore stays small) ---- */
  const prevNowRef = useRef<RadioNow | null>(null);
  const firstNowRef = useRef(true);
  useEffect(() => {
    if (!ready) return;
    const prev = prevNowRef.current;
    prevNowRef.current = now;
    const first = firstNowRef.current;
    firstNowRef.current = false;
    if (prev && prev.queueId !== now?.queueId) {
      if (prev.addedBy === currentUid && serverNow() >= radioEndMs(prev) - 1500) {
        void forgetRadioClip(prev.mediaId, true);
      } else {
        void forgetRadioClip(prev.mediaId, false);
      }
    }
    // "[الاسم] شغّل: [المقطع]" — in the Diwaniya only, for a clip that just started.
    if (!first && now && now.queueId !== prev?.queueId && now.addedBy !== currentUid && inRoom && serverNow() - now.startedAtMs < 20_000) {
      toast(`📻 ${names.getFirstName(now.addedBy, 'واحد')} شغّل: ${now.title}`);
    }
  }, [now, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---- Download the next clip ahead of time while listening ---- */
  const nextMediaId = queue[0]?.mediaId;
  useEffect(() => {
    if (!player.on || !now || !nextMediaId) return;
    const t = window.setTimeout(() => void loadRadioClip(nextMediaId), 8000);
    return () => window.clearTimeout(t);
  }, [player.on, now?.mediaId, nextMediaId]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---- The adhan: quiet until the member presses «اسمع» again ---- */
  const muteForAdhan = useCallback(() => {
    if (!wantOnRef.current) return;
    listen(false);
    toast('🕌 سكّتنا الراديو، حيّ على الصلاة');
  }, [listen, toast]);
  const seenAdhanRef = useRef<string | null>(null);
  useEffect(() => {
    let latest: ChatMessage | null = null;
    for (const m of groupMessages) {
      if (m.type === 'system' && m.kind === 'adhan') {
        const at = m.createdAt?.toMillis?.() ?? 0;
        if (!latest || at > (latest.createdAt?.toMillis?.() ?? 0)) latest = m;
      }
    }
    if (!latest || latest.id === seenAdhanRef.current) return;
    seenAdhanRef.current = latest.id;
    const at = latest.createdAt?.toMillis?.() ?? 0;
    if (Date.now() - at < 3 * 60_000) muteForAdhan();
  }, [groupMessages, muteForAdhan]);
  useEffect(() => {
    if (!enabled) return;
    let timer = 0;
    let stopped = false;
    const schedule = async () => {
      const key = baghdadDateKey();
      const day = await loadDayTimes(key, true);
      if (stopped) return;
      const t = Date.now();
      const next = ADHAN_KEYS.map((k) => baghdadToMs(key, day[k])).find((x) => x > t);
      // After isha: check again after midnight (Baghdad), for tomorrow's times.
      const wait = next ? next - t : 60 * 60_000;
      timer = window.setTimeout(() => {
        if (next) muteForAdhan();
        void schedule();
      }, Math.min(wait + 500, 2_147_000_000));
    };
    void schedule();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [enabled, muteForAdhan]);

  /* ---- Actions ---- */
  const queueFull = queue.length >= RADIO_QUEUE_MAX;
  const addClip = useCallback(
    async (p: { mediaId: string; title: string; durationSec: number }) => {
      await queueRadioClip({ uid: currentUid, ...p });
    },
    [currentUid]
  );
  const removeClip = useCallback((item: RadioQueueItem) => removeQueuedClip(item, currentUid, isAdmin), [currentUid, isAdmin]);
  const stop = useCallback(() => stopRadio(now, queue), [now, queue]);
  const skip = useCallback(() => skipRadio(now, queue), [now, queue]);
  const position = useCallback(() => (now ? (serverNow() - now.startedAtMs) / 1000 : 0), [now]);

  const value = useMemo<RadioContextValue>(
    () => ({
      enabled,
      currentUid,
      isAdmin,
      now,
      queue,
      ready,
      player,
      volume,
      setVolume,
      listen,
      position,
      queueFull,
      addClip,
      removeClip,
      stop,
      skip,
    }),
    [enabled, currentUid, isAdmin, now, queue, ready, player, volume, setVolume, listen, position, queueFull, addClip, removeClip, stop, skip]
  );

  return (
    <RadioContext.Provider value={value}>
      {children}
      {enabled && !inRoom && !hideMiniBar && player.on && now && <RadioMiniBar onOpenRoom={onOpenRoom} />}
    </RadioContext.Provider>
  );
};
