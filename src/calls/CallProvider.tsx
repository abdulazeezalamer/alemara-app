import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { Timestamp } from 'firebase/firestore';
import { hubHold, hubReady, hubSend, hubStart, hubStop, onHub, type HubMsg } from '../realtime/hub';
import { Member } from '../types/diwaniya';
import { getIceServers } from '../utils/iceServers';
import { createSafeId } from '../utils/media';
import { sendPrivateMessage } from '../utils/privateChat';
import { pushUrls, sendPush } from '../utils/push';
import { toArabicDigits } from '../utils/memberLocations';
import { getSharedAudioContext, installAudioUnlock, playEndTone, RingHandle, startRing } from './ringtone';
import { IncomingCallScreen, InCallScreen } from './CallScreens';
import { CallRecovery } from './reconnect';
import { watchPair } from './meshWatch';
import { stopAllMedia } from '../utils/mediaPlayback';
import { MajlisSheet } from './MajlisSheet';
import { CALL_FILTERS, FilterPipeline, saveFilterId, savedFilterId } from './videoFilter';

/* ============================================================================
 * Free voice/video calls: WebRTC peer-to-peer. The signals (ring, offer/answer, ICE candidates,
 * end; the majlis seats) go over the Worker's live hub (Cloudflare Durable Object, src/realtime/hub.ts),
 * so calls cost Firestore nothing. Sound and picture go phone to phone, or through Cloudflare TURN.
 * ==========================================================================*/

export type CallType = 'voice' | 'video';
export type CallPhase = 'outgoing' | 'incoming' | 'connecting' | 'active' | 'ended';

export interface ActiveCall {
  id: string;
  role: 'caller' | 'callee';
  peerUid: string;
  peerName: string;
  peerAvatarKey: string;
  type: CallType;
  phase: CallPhase;
  connectedAt: number | null;
  endNote: string | null;
}

export interface MajlisParticipant {
  uid: string;
  name: string;
  avatarKey: string;
  session: string;
  muted: boolean;
  lastSeen: Timestamp | null;
}

export const MAJLIS_MAX = 6;
const RING_TIMEOUT_MS = 40_000;
const CONNECT_TIMEOUT_MS = 20_000;

export interface CallNetInfo {
  ice: RTCIceConnectionState | '';
  conn: RTCPeerConnectionState | '';
  /** 'relay' = through TURN, 'direct' = host/srflx/prflx, '' = unknown yet. */
  route: 'relay' | 'direct' | '';
  /** Addresses sent to / received from the other phone. */
  sent?: number;
  got?: number;
  /** Mid-call: the path is lost and both phones are looking for a new one (reconnect.ts). */
  lost?: boolean;
}
const EMPTY_NET: CallNetInfo = { ice: '', conn: '', route: '' };

/** Which path the connected call took (from the selected candidate pair). */
async function readRoute(pc: RTCPeerConnection): Promise<CallNetInfo['route']> {
  try {
    const stats = await pc.getStats();
    let pairId = '';
    stats.forEach((r) => {
      if (r.type === 'transport' && r.selectedCandidatePairId) pairId = r.selectedCandidatePairId;
    });
    let pair: RTCIceCandidatePairStats | undefined;
    stats.forEach((r) => {
      if (r.type !== 'candidate-pair') return;
      if (pairId ? r.id === pairId : r.state === 'succeeded' && (r.nominated || r.selected)) pair = r;
    });
    if (!pair) return '';
    const types = [stats.get(pair.localCandidateId)?.candidateType, stats.get(pair.remoteCandidateId)?.candidateType];
    return types.includes('relay') ? 'relay' : 'direct';
  } catch {
    return '';
  }
}

export const AUDIO_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
};
export const videoConstraints = (facing: 'user' | 'environment'): MediaTrackConstraints => ({
  width: { ideal: 640 },
  height: { ideal: 480 },
  frameRate: { ideal: 24, max: 24 },
  facingMode: facing,
});

/** Mic/camera, with one retry when another app (or a call that just ended) still holds them. */
async function openMedia(type: CallType, face: 'user' | 'environment'): Promise<MediaStream> {
  const ask = (video: MediaTrackConstraints | boolean) =>
    navigator.mediaDevices.getUserMedia({ audio: AUDIO_CONSTRAINTS, video: type === 'video' ? video : false });
  try {
    return await ask(videoConstraints(face));
  } catch (err) {
    const name = err instanceof DOMException ? err.name : '';
    if (name === 'NotAllowedError' || name === 'SecurityError') throw err;
    if (name === 'OverconstrainedError') return ask(true);
    await new Promise((r) => window.setTimeout(r, 1000));
    return ask(videoConstraints(face));
  }
}

/** What to tell the person when a call can't start: the real reason, in words. */
export function callErrorNote(err: unknown, type: CallType, fallback: string): string {
  const name = err instanceof DOMException ? err.name : (err as { code?: string })?.code || (err as Error)?.name || '';
  const video = type === 'video';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'لازم تسمح للمايك' + (video ? ' والكاميرا' : '');
  if (name === 'NotReadableError' || name === 'AbortError' || name === 'TrackStartError')
    return (video ? 'الكاميرا أو المايك' : 'المايك') + ' ماسكه تطبيق ثاني، سكّره وجرّب';
  if (name === 'NotFoundError') return video ? 'ما لقينا كاميرا أو مايك بجوالك' : 'ما لقينا مايك بجوالك';
  if (name === 'permission-denied') return 'السيرفر ما قبل المكالمة، حدّث التطبيق وجرّب';
  if (name === 'resource-exhausted') return 'خلص نصيب اليوم من Firebase، جرّب بعد الساعة ١١ الصبح';
  if (name === 'unavailable' || !navigator.onLine) return 'النت ضعيف، جرّب مرة ثانية';
  return `${fallback} (${String(name || (err as Error)?.message || 'خطأ').slice(0, 40)})`;
}

export function formatCallDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${toArabicDigits(m)}:${toArabicDigits(r.toString().padStart(2, '0'))}`;
}

export interface CallContextValue {
  enabled: boolean;
  call: ActiveCall | null;
  startCall: (peer: Member, type: CallType) => void;
  /* majlis */
  majlisParticipants: MajlisParticipant[];
  inMajlis: boolean;
  openMajlis: () => void;
}

const CallContext = createContext<CallContextValue>({
  enabled: false,
  call: null,
  startCall: () => {},
  majlisParticipants: [],
  inMajlis: false,
  openMajlis: () => {},
});

export const useCalls = () => useContext(CallContext);

/** Waits until the phone has found its addresses (or `ms` passes), so they go inside the offer/answer. */
function gathered(pc: RTCPeerConnection, ms: number): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      window.clearTimeout(t);
      pc.removeEventListener('icegatheringstatechange', check);
      resolve();
    };
    const check = () => {
      if (pc.iceGatheringState === 'complete') done();
    };
    const t = window.setTimeout(done, ms);
    pc.addEventListener('icegatheringstatechange', check);
  });
}

export const CallProvider: React.FC<{
  enabled: boolean;
  currentUid: string;
  currentName: string;
  currentAvatarKey: string;
  members: Member[];
  /** e.g. "/?majlis=1" deep link from a push. */
  majlisOpenNonce?: number;
  toast: (text: string) => void;
  children: React.ReactNode;
}> = ({ enabled, currentUid, currentName, currentAvatarKey, members, majlisOpenNonce = 0, toast, children }) => {
  const [call, setCall] = useState<ActiveCall | null>(null);
  const callRef = useRef<ActiveCall | null>(null);
  callRef.current = call;

  // A call (ringing in or out) silences any voice note or video that's playing.
  const callIdForMedia = call && call.phase !== 'ended' ? call.id : null;
  useEffect(() => {
    if (callIdForMedia) stopAllMedia();
  }, [callIdForMedia]);
  // During a call the hub line stays open even if the app goes to the background.
  useEffect(() => {
    hubHold('call', Boolean(callIdForMedia));
  }, [callIdForMedia]);

  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const [facing, setFacing] = useState<'user' | 'environment'>('user');
  /** Voice → video: I asked and wait for his answer, or he asked me. */
  const [videoAsk, setVideoAsk] = useState<'idle' | 'asking' | 'incoming'>('idle');
  const videoAskRef = useRef<'idle' | 'asking' | 'incoming'>('idle');
  const videoAskTimerRef = useRef(0);
  const setAsk = (v: 'idle' | 'asking' | 'incoming') => {
    videoAskRef.current = v;
    setVideoAsk(v);
    if (v !== 'asking') window.clearTimeout(videoAskTimerRef.current);
  };

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localRef = useRef<MediaStream | null>(null);
  /** The camera itself (before any filter) and the filter that sits between it and the call. */
  const rawVideoRef = useRef<MediaStreamTrack | null>(null);
  const pipelineRef = useRef<FilterPipeline | null>(null);
  const [filterId, setFilterId] = useState<string>(savedFilterId());
  const unsubsRef = useRef<(() => void)[]>([]);
  const ringRef = useRef<RingHandle | null>(null);
  const ringTimerRef = useRef<number>(0);
  const pendingCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const recoveryRef = useRef<CallRecovery | null>(null);
  /** Calls this phone was in and ended: if the other one is still looking for me, tell it. */
  const endedIdsRef = useRef<Set<string>>(new Set());
  const endCallRef = useRef<(note?: string | null) => void>(() => {});
  const [net, setNet] = useState<CallNetInfo>(EMPTY_NET);
  /** Addresses sent / received for this call (shown small under «يتصل…»). */
  const [sigStats, setSigStats] = useState({ sent: 0, got: 0 });
  const handledIncomingRef = useRef<Set<string>>(new Set());
  const loggedRef = useRef<Set<string>>(new Set());

  const membersRef = useRef(members);
  membersRef.current = members;
  const memberByUid = useMemo(() => new Map(members.map((m) => [m.uid, m])), [members]);

  useEffect(() => {
    installAudioUnlock();
  }, []);

  const stopRing = () => {
    ringRef.current?.stop();
    ringRef.current = null;
  };

  /* ---------- teardown ---------- */

  const teardownMedia = useCallback(() => {
    stopRing();
    recoveryRef.current?.stop();
    recoveryRef.current = null;
    window.clearTimeout(ringTimerRef.current);
    unsubsRef.current.forEach((u) => u());
    unsubsRef.current = [];
    pcRef.current?.getSenders().forEach((s) => s.track?.stop());
    pcRef.current?.close();
    pcRef.current = null;
    localRef.current?.getTracks().forEach((t) => t.stop());
    localRef.current = null;
    pipelineRef.current?.stop();
    pipelineRef.current = null;
    setShape((s) => ({ ...s, status: 'off' }));
    rawVideoRef.current?.stop();
    rawVideoRef.current = null;
    pendingCandidatesRef.current = [];
    setNet(EMPTY_NET);
    setLocalStream(null);
    setRemoteStream(null);
    setMuted(false);
    setCameraOff(false);
    setFacing('user');
    videoAskRef.current = 'idle';
    window.clearTimeout(videoAskTimerRef.current);
    setVideoAsk('idle');
  }, []);

  /** Shows the end note briefly, then clears the screen. */
  const finishCall = useCallback(
    (note: string | null) => {
      teardownMedia();
      const cur = callRef.current;
      if (!cur) return;
      if (cur.phase === 'active' || cur.phase === 'connecting') {
        endedIdsRef.current.add(cur.id);
        playEndTone();
      }
      setCall({ ...cur, phase: 'ended', endNote: note });
      window.setTimeout(() => {
        setCall((c) => (c && c.id === cur.id ? null : c));
      }, note ? 1800 : 700);
    },
    [teardownMedia]
  );

  /** Only the caller writes the log line into the private chat. */
  const postCallLog = useCallback(
    (c: ActiveCall, kind: 'missed' | 'done', durationSec = 0) => {
      if (c.role !== 'caller' || loggedRef.current.has(c.id)) return;
      loggedRef.current.add(c.id);
      const label =
        kind === 'missed'
          ? 'مكالمة فائتة'
          : `${c.type === 'video' ? 'مكالمة فيديو' : 'مكالمة صوتية'} · ${formatCallDuration(durationSec)}`;
      sendPrivateMessage({
        fromUid: currentUid,
        fromName: currentName,
        peerUid: c.peerUid,
        type: 'call',
        text: label,
        preview: kind === 'missed' ? '📵 مكالمة فائتة' : `📞 ${label}`,
      }).catch(() => {});
    },
    [currentUid, currentName]
  );

  /* ---------- peer connection ---------- */

  const makePeer = useCallback(
    async (callId: string, peerUid: string) => {
      const iceServers = await getIceServers();
      const pc = new RTCPeerConnection({ iceServers });
      pcRef.current = pc;
      const remote = new MediaStream();
      setRemoteStream(remote);
      pc.ontrack = (e) => {
        e.streams[0]?.getTracks().forEach((t) => {
          if (!remote.getTracks().includes(t)) remote.addTrack(t);
        });
        if (!e.streams[0] && !remote.getTracks().includes(e.track)) remote.addTrack(e.track);
        setRemoteStream(new MediaStream(remote.getTracks()));
      };
      // Candidates go straight over the hub (they're also inside the offer/answer, see gathered()).
      pc.onicecandidate = (e) => {
        if (!e.candidate) return;
        setSigStats((s) => ({ ...s, sent: s.sent + 1 }));
        hubSend({ t: 'call:cand', to: peerUid, callId, c: e.candidate.toJSON() });
      };
      const markActive = () => {
        const cur = callRef.current;
        if (!cur || cur.id !== callId) return;
        if (cur.phase !== 'active' && cur.phase !== 'ended') {
          const next = { ...cur, phase: 'active' as const, connectedAt: cur.connectedAt ?? Date.now() };
          callRef.current = next;
          setCall(next);
          readRoute(pc).then((route) => setNet((n) => ({ ...n, route })));
        }
      };
      // The path is lost mid-call (weak signal, WiFi ↔ 4G, his battery died): both phones look for a
      // new one for a while, and only then does the call end.
      let lostTimer = 0;
      const recovery = new CallRecovery({
        pc,
        role: callRef.current?.role === 'callee' ? 'callee' : 'caller',
        callId,
        peerUid,
        iceServers: getIceServers,
        gathered,
        flushCandidates,
        onLost: (lost) => {
          if (pcRef.current !== pc) return;
          setNet((n) => ({ ...n, lost }));
          if (!lost) readRoute(pc).then((route) => pcRef.current === pc && setNet((n) => ({ ...n, route })));
        },
        onGiveUp: () => {
          if (pcRef.current === pc) endCallRef.current(`انقطع الاتصال عند ${callRef.current?.peerName || 'الطرف الثاني'}`);
        },
      });
      recoveryRef.current = recovery;
      const onFailed = () => {
        if (pcRef.current !== pc) return;
        window.clearTimeout(lostTimer);
        if (callRef.current?.phase === 'active') recovery.start();
        else endCallRef.current('ما زبط الاتصال، جرّب مرة ثانية');
      };
      pc.oniceconnectionstatechange = () => {
        const st = pc.iceConnectionState;
        setNet((n) => ({ ...n, ice: st }));
        if (st === 'connected' || st === 'completed') {
          window.clearTimeout(lostTimer);
          recovery.done();
          markActive();
        } else if (st === 'disconnected' && callRef.current?.phase === 'active') {
          // Often heals by itself within a moment.
          window.clearTimeout(lostTimer);
          lostTimer = window.setTimeout(() => {
            if (pcRef.current === pc && pc.iceConnectionState === 'disconnected') recovery.start();
          }, 2000);
        } else if (st === 'failed') {
          onFailed();
        } else if (st === 'closed') {
          window.clearTimeout(lostTimer);
        }
      };
      pc.onconnectionstatechange = () => {
        const st = pc.connectionState;
        setNet((n) => ({ ...n, conn: st }));
        if (st === 'connected') markActive();
        else if (st === 'failed') onFailed();
      };
      return pc;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const flushCandidates = (pc: RTCPeerConnection) => {
    const list = pendingCandidatesRef.current;
    pendingCandidatesRef.current = [];
    list.forEach((c) => pc.addIceCandidate(c).catch(() => {}));
  };

  const getMedia = async (type: CallType, face: 'user' | 'environment' = 'user') => {
    const stream = await openMedia(type, face);
    rawVideoRef.current = stream.getVideoTracks()[0] || null;
    // The last filter this phone used goes on from the first frame.
    // If the filter can't start, the call goes on without it.
    const saved = savedFilterId();
    if (rawVideoRef.current && saved !== 'none' && FilterPipeline.supported()) {
      let p: FilterPipeline | null = null;
      try {
        p = new FilterPipeline(rawVideoRef.current);
        p.setFilter(CALL_FILTERS.find((x) => x.id === saved) || CALL_FILTERS[0]);
        const out = p.output;
        if (!out || out.readyState !== 'live') throw new Error('filter output not live');
        stream.removeTrack(rawVideoRef.current);
        stream.addTrack(out);
        pipelineRef.current = p;
      } catch (err) {
        console.warn('[calls] filter failed, going on without it', err);
        try {
          p?.stop();
        } catch {
          // ignore
        }
        pipelineRef.current = null;
        if (!stream.getVideoTracks().includes(rawVideoRef.current)) stream.addTrack(rawVideoRef.current);
      }
    }
    localRef.current = stream;
    setLocalStream(stream);
    return stream;
  };

  /* ---------- end / hang up ---------- */

  const endCall = useCallback(
    (note: string | null = null) => {
      const cur = callRef.current;
      if (!cur || cur.phase === 'ended') return;
      if (cur.phase === 'outgoing') {
        // Caller gave up before an answer.
        hubSend({ t: 'call:end', to: cur.peerUid, callId: cur.id, missed: true });
        postCallLog(cur, 'missed');
        sendPush({
          type: 'call',
          title: currentName,
          body: 'مكالمة فائتة 📵',
          url: pushUrls.dm(currentUid),
          targets: [cur.peerUid],
          tag: `call-${cur.id}`,
        });
      } else if (cur.phase === 'incoming') {
        hubSend({ t: 'call:decline', to: cur.peerUid, callId: cur.id });
        // My other phone (if any) stops ringing too.
        hubSend({ t: 'call:taken', to: currentUid, callId: cur.id });
      } else {
        // Time spent looking for a lost path isn't talk time.
        const dur = cur.connectedAt ? ((recoveryRef.current?.lostAt || Date.now()) - cur.connectedAt) / 1000 : 0;
        hubSend({ t: 'call:end', to: cur.peerUid, callId: cur.id });
        postCallLog(cur, cur.connectedAt ? 'done' : 'missed', dur);
      }
      finishCall(note);
    },
    [currentUid, currentName, finishCall, postCallLog]
  );
  endCallRef.current = endCall;

  // Don't hang on "يتصل…" forever: 20s in connecting and we give up.
  const connectingId = call?.phase === 'connecting' ? call.id : null;
  useEffect(() => {
    if (!connectingId) return;
    const t = window.setTimeout(() => {
      const cur = callRef.current;
      if (cur?.id === connectingId && cur.phase === 'connecting') {
        console.warn('[calls] connecting timeout', pcRef.current?.iceConnectionState, pcRef.current?.connectionState);
        endCallRef.current('ما زبط الاتصال');
      }
    }, CONNECT_TIMEOUT_MS);
    return () => window.clearTimeout(t);
  }, [connectingId]);

  /* ---------- caller ---------- */

  const inMajlisRef = useRef(false);

  const startCall = useCallback(
    async (peer: Member, type: CallType) => {
      if (!enabled) return;
      if (callRef.current) {
        toast('أنت بمكالمة الحين');
        return;
      }
      if (inMajlisRef.current) {
        toast('اطلع من المجلس الصوتي أول');
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === 'undefined') {
        toast('جهازك ما يدعم المكالمات');
        return;
      }
      const callId = createSafeId('call');
      const base: ActiveCall = {
        id: callId,
        role: 'caller',
        peerUid: peer.uid,
        peerName: peer.displayName,
        peerAvatarKey: peer.avatarKey,
        type,
        phase: 'outgoing',
        connectedAt: null,
        endNote: null,
      };
      setCall(base);
      callRef.current = base;
      setSigStats({ sent: 0, got: 0 });
      try {
        const [stream, ready] = await Promise.all([getMedia(type), hubReady(8000)]);
        if (!ready) {
          const e = new Error('hub');
          e.name = 'hub-offline';
          throw e;
        }
        const pc = await makePeer(callId, peer.uid);
        stream.getTracks().forEach((t) => pc.addTrack(t, stream));
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await gathered(pc, 2500);
        if (callRef.current?.id !== callId) return;
        const desc = pc.localDescription || offer;
        const sent = hubSend({
          t: 'call:ring',
          to: peer.uid,
          callId,
          type,
          name: currentName.slice(0, 60),
          avatarKey: currentAvatarKey.slice(0, 128),
          offer: { type: desc.type, sdp: desc.sdp || '' },
        });
        if (!sent) {
          const e = new Error('hub');
          e.name = 'hub-offline';
          throw e;
        }
        ringRef.current = startRing('outgoing');
        sendPush({
          type: 'call',
          title: currentName,
          body: type === 'video' ? 'مكالمة فيديو 🎥' : 'يتصل عليك 📞',
          url: pushUrls.call(callId),
          targets: [peer.uid],
          tag: `call-${callId}`,
        });
        ringTimerRef.current = window.setTimeout(() => {
          if (callRef.current?.id === callId && callRef.current.phase === 'outgoing') {
            endCall('ما رد عليك');
          }
        }, RING_TIMEOUT_MS);
      } catch (err) {
        console.warn('[calls] start failed', err);
        teardownMedia();
        setCall(null);
        toast(
          (err as Error)?.name === 'hub-offline'
            ? 'ما قدرنا نوصل لسيرفر المكالمات، تأكد من النت وجرّب'
            : callErrorNote(err, type, 'ما قدرنا نبدأ المكالمة')
        );
      }
    },
    [enabled, currentName, currentAvatarKey, makePeer, endCall, teardownMedia, toast]
  );

  /* ---------- callee + both sides' signals (over the hub) ---------- */

  const incomingDataRef = useRef<Record<string, unknown> | null>(null);

  useEffect(() => {
    if (!enabled || !currentUid) return;
    hubStart();
    return () => hubStop();
  }, [enabled, currentUid]);

  useEffect(() => {
    if (!enabled || !currentUid) return;

    const onRing = (d: HubMsg) => {
      const id = String(d.callId || '');
      const from = String(d.from || '');
      if (!id || !from || from === currentUid || handledIncomingRef.current.has(id)) return;
      handledIncomingRef.current.add(id);
      if (callRef.current || inMajlisRef.current) {
        hubSend({ t: 'call:decline', to: from, callId: id, reason: 'busy' });
        return;
      }
      const caller = membersRef.current.find((m) => m.uid === from);
      const next: ActiveCall = {
        id,
        role: 'callee',
        peerUid: from,
        peerName: caller?.displayName || String(d.name || d.fromName || 'واحد من الربع'),
        peerAvatarKey: caller?.avatarKey || String(d.avatarKey || 'svg:1'),
        type: d.type === 'video' ? 'video' : 'voice',
        phase: 'incoming',
        connectedAt: null,
        endNote: null,
      };
      incomingDataRef.current = d;
      pendingCandidatesRef.current = [];
      setSigStats({ sent: 0, got: 0 });
      setCall(next);
      callRef.current = next;
      ringRef.current = startRing('incoming');
      // The caller's own timeout normally ends it; this is a safety net.
      ringTimerRef.current = window.setTimeout(() => {
        if (callRef.current?.id === id && callRef.current.phase === 'incoming') finishCall(null);
      }, RING_TIMEOUT_MS + 3000);
    };

    const mine = (d: HubMsg) => {
      const cur = callRef.current;
      return cur && cur.id === d.callId && cur.phase !== 'ended' ? cur : null;
    };

    const offs = [
      onHub('hello', (d) => {
        (Array.isArray(d.rings) ? (d.rings as HubMsg[]) : []).forEach(onRing);
      }),
      onHub('call:ring', onRing),
      onHub('call:answer', async (d) => {
        const cur = mine(d);
        const pc = pcRef.current;
        if (!cur || cur.role !== 'caller' || !pc || pc.currentRemoteDescription || !d.answer) return;
        try {
          await pc.setRemoteDescription(d.answer as RTCSessionDescriptionInit);
          flushCandidates(pc);
        } catch (e) {
          console.warn('[calls] answer not applied', e);
        }
        stopRing();
        window.clearTimeout(ringTimerRef.current);
        if (callRef.current?.phase === 'outgoing') {
          const next = { ...callRef.current, phase: 'connecting' as const };
          callRef.current = next;
          setCall(next);
        }
      }),
      onHub('call:cand', (d) => {
        if (!mine(d) || !d.c) return;
        setSigStats((s) => ({ ...s, got: s.got + 1 }));
        const cand = d.c as RTCIceCandidateInit;
        const pc = pcRef.current;
        const keep = () => {
          if (pendingCandidatesRef.current.length < 80) pendingCandidatesRef.current.push(cand);
        };
        // Refused = it belongs to a new path whose offer/answer is still on its way: kept until then.
        if (pc && pc.remoteDescription) pc.addIceCandidate(cand).catch(keep);
        else keep();
      }),
      onHub('call:decline', (d) => {
        const cur = mine(d);
        if (!cur || cur.role !== 'caller') return;
        const busy = d.reason === 'busy';
        if (!busy) postCallLog(cur, 'missed');
        finishCall(busy ? 'مشغول بمكالمة ثانية' : 'ما يقدر يرد الحين');
      }),
      onHub('call:end', (d) => {
        const cur = mine(d);
        if (!cur) return;
        if (cur.role === 'caller') {
          const dur = cur.connectedAt ? (Date.now() - cur.connectedAt) / 1000 : 0;
          postCallLog(cur, cur.connectedAt ? 'done' : 'missed', dur);
        }
        incomingDataRef.current = null;
        finishCall(cur.phase === 'incoming' ? null : 'انتهت المكالمة');
      }),
      /* ---- voice → video (WhatsApp-style: he's asked first) ---- */
      onHub('call:vreq', (d) => {
        const cur = mine(d);
        if (!cur || cur.type !== 'voice' || cur.phase !== 'active') return;
        if (videoAskRef.current === 'asking') {
          // We both asked at once: the callee says yes, the caller makes the new offer.
          if (cur.role === 'callee') {
            hubSend({ t: 'call:vyes', to: cur.peerUid, callId: cur.id });
            setAsk('idle');
          }
          return;
        }
        setAsk('incoming');
      }),
      onHub('call:vno', (d) => {
        const cur = mine(d);
        if (!cur || videoAskRef.current !== 'asking') return;
        setAsk('idle');
        toast(`${cur.peerName.split(' ')[0] || 'الطرف الثاني'} ما يبي فيديو الحين`);
      }),
      onHub('call:vcancel', (d) => {
        if (mine(d) && videoAskRef.current === 'incoming') setAsk('idle');
      }),
      onHub('call:vyes', (d) => {
        const cur = mine(d);
        if (!cur || videoAskRef.current !== 'asking') return;
        setAsk('idle');
        void upgradeRef.current.offer();
      }),
      onHub('call:reoffer', (d) => {
        const cur = mine(d);
        if (!cur || !d.offer) return;
        void upgradeRef.current.answer(d.offer as RTCSessionDescriptionInit);
      }),
      onHub('call:reanswer', async (d) => {
        const pc = pcRef.current;
        if (!mine(d) || !pc || !d.answer || pc.signalingState !== 'have-local-offer') return;
        try {
          await pc.setRemoteDescription(d.answer as RTCSessionDescriptionInit);
        } catch (e) {
          console.warn('[calls] video answer not applied', e);
        }
      }),
      /* ---- the path was lost: a new one for the same call (reconnect.ts) ---- */
      ...(['call:rneed', 'call:roffer', 'call:ranswer'] as const).map((t) =>
        onHub(t, (d) => {
          const id = String(d.callId || '');
          if (!mine(d)) {
            // I hung up while he couldn't hear it. (My other phone, never in this call, says nothing.)
            if (endedIdsRef.current.has(id)) hubSend({ t: 'call:end', to: String(d.from || ''), callId: id });
            return;
          }
          const r = recoveryRef.current;
          if (!r) return;
          if (t === 'call:rneed') r.onNeed();
          else if (t === 'call:roffer' && d.offer) r.onOffer(Number(d.n), d.offer as RTCSessionDescriptionInit);
          else if (t === 'call:ranswer' && d.answer) void r.onAnswer(Number(d.n), d.answer as RTCSessionDescriptionInit);
        })
      ),
      // I answered (or declined) on my other phone.
      onHub('call:taken', (d) => {
        const cur = mine(d);
        if (cur && cur.phase === 'incoming') {
          incomingDataRef.current = null;
          finishCall(null);
        }
      }),
    ];
    return () => offs.forEach((off) => off());
  }, [enabled, currentUid, finishCall, postCallLog]);

  const acceptCall = useCallback(async () => {
    const cur = callRef.current;
    const d = incomingDataRef.current;
    if (!cur || cur.phase !== 'incoming' || !d) return;
    stopRing();
    window.clearTimeout(ringTimerRef.current);
    setCall({ ...cur, phase: 'connecting' });
    callRef.current = { ...cur, phase: 'connecting' };
    hubSend({ t: 'call:taken', to: currentUid, callId: cur.id });
    try {
      const [stream, ready] = await Promise.all([getMedia(cur.type), hubReady(8000)]);
      if (!ready) {
        const e = new Error('hub');
        e.name = 'hub-offline';
        throw e;
      }
      const pc = await makePeer(cur.id, cur.peerUid);
      stream.getTracks().forEach((t) => pc.addTrack(t, stream));
      await pc.setRemoteDescription(d.offer as RTCSessionDescriptionInit);
      flushCandidates(pc);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await gathered(pc, 1500);
      const desc = pc.localDescription || answer;
      if (!hubSend({ t: 'call:answer', to: cur.peerUid, callId: cur.id, answer: { type: desc.type, sdp: desc.sdp || '' } })) {
        const e = new Error('hub');
        e.name = 'hub-offline';
        throw e;
      }
    } catch (err) {
      console.warn('[calls] answer failed', err);
      endCall((err as Error)?.name === 'hub-offline' ? 'ما قدرنا نوصل لسيرفر المكالمات' : callErrorNote(err, cur.type, 'ما قدرنا نرد'));
    }
  }, [makePeer, endCall, currentUid]);

  /* ---------- in-call controls ---------- */

  /* ---------- voice → video ---------- */

  /** The front camera alone (the mic is already in the call). Null if he said no or there's none. */
  const openCamera = async (): Promise<MediaStreamTrack | null> => {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: videoConstraints('user') });
      return s.getVideoTracks()[0] || null;
    } catch (err) {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ video: true });
        return s.getVideoTracks()[0] || null;
      } catch {
        toast(callErrorNote(err, 'video', 'ما قدرنا نفتح الكاميرا'));
        return null;
      }
    }
  };

  /** The call becomes a video call on this phone (the screen switches to video). */
  const becomeVideo = (track: MediaStreamTrack | null) => {
    const cur = callRef.current;
    const stream = localRef.current;
    if (!cur || !stream) return;
    if (track) {
      rawVideoRef.current = track;
      if (!stream.getVideoTracks().includes(track)) stream.addTrack(track);
    }
    setCameraOff(!track);
    setFacing('user');
    setLocalStream(new MediaStream(stream.getTracks()));
    const next = { ...cur, type: 'video' as const };
    callRef.current = next;
    setCall(next);
  };

  const upgradeRef = useRef({
    /** He said yes: I add my camera and send the new offer. */
    offer: async () => {},
    /** His new offer: I add my camera to the video line it opened and answer. */
    answer: async (_offer: RTCSessionDescriptionInit) => {},
  });
  upgradeRef.current = {
    offer: async () => {
      const cur = callRef.current;
      const pc = pcRef.current;
      const stream = localRef.current;
      if (!cur || !pc || !stream || cur.type === 'video') return;
      const track = await openCamera();
      try {
        if (track) pc.addTrack(track, stream);
        else pc.addTransceiver('video', { direction: 'recvonly' });
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        const desc = pc.localDescription || offer;
        hubSend({ t: 'call:reoffer', to: cur.peerUid, callId: cur.id, offer: { type: desc.type, sdp: desc.sdp || '' } });
        becomeVideo(track);
      } catch (e) {
        console.warn('[calls] video offer failed', e);
        track?.stop();
        toast('ما زبط التحويل لفيديو');
      }
    },
    answer: async (offer) => {
      const cur = callRef.current;
      const pc = pcRef.current;
      const stream = localRef.current;
      if (!cur || !pc || !stream) return;
      try {
        await pc.setRemoteDescription(offer);
        const track = cur.type === 'video' ? null : await openCamera();
        if (track) {
          const t = pc.getTransceivers().find((x) => x.receiver.track?.kind === 'video' && !x.sender.track);
          if (t) {
            await t.sender.replaceTrack(track);
            t.direction = 'sendrecv';
            stream.addTrack(track);
          } else {
            pc.addTrack(track, stream);
          }
        }
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        const desc = pc.localDescription || answer;
        hubSend({ t: 'call:reanswer', to: cur.peerUid, callId: cur.id, answer: { type: desc.type, sdp: desc.sdp || '' } });
        if (cur.type !== 'video') becomeVideo(track);
      } catch (e) {
        console.warn('[calls] video answer failed', e);
        toast('ما زبط التحويل لفيديو');
      }
    },
  };

  /** «فيديو» in a voice call: ask him (he gets «قبول / لا»). Again while waiting = cancel. */
  const requestVideo = () => {
    const cur = callRef.current;
    if (!cur || cur.type !== 'voice' || cur.phase !== 'active') return;
    if (videoAskRef.current === 'asking') {
      hubSend({ t: 'call:vcancel', to: cur.peerUid, callId: cur.id });
      setAsk('idle');
      return;
    }
    if (!hubSend({ t: 'call:vreq', to: cur.peerUid, callId: cur.id })) {
      toast('الخط ضعيف، جرّب بعد شوي');
      return;
    }
    setAsk('asking');
    videoAskTimerRef.current = window.setTimeout(() => {
      if (videoAskRef.current !== 'asking') return;
      setAsk('idle');
      hubSend({ t: 'call:vcancel', to: cur.peerUid, callId: cur.id });
      toast('ما رد على طلب الفيديو (يمكن تطبيقه يبي تحديث)');
    }, 30_000);
  };

  const answerVideo = (yes: boolean) => {
    const cur = callRef.current;
    if (!cur || videoAskRef.current !== 'incoming') return;
    setAsk('idle');
    hubSend({ t: yes ? 'call:vyes' : 'call:vno', to: cur.peerUid, callId: cur.id });
  };

  const toggleMute = () => {
    const next = !muted;
    localRef.current?.getAudioTracks().forEach((t) => (t.enabled = !next));
    setMuted(next);
  };

  const toggleCamera = () => {
    const next = !cameraOff;
    localRef.current?.getVideoTracks().forEach((t) => (t.enabled = !next));
    setCameraOff(next);
  };

  /* ---------- filters and «تجميل» ---------- */
  const [shape, setShape] = useState<{ status: 'off' | 'loading' | 'on'; progress: number; strength: number }>({ status: 'off', progress: 0, strength: 0.6 });
  const shapeRef = useRef(shape);
  shapeRef.current = shape;

  /** Puts the filter step between the camera and the call (once). */
  const ensurePipeline = async (): Promise<FilterPipeline | null> => {
    if (pipelineRef.current) return pipelineRef.current;
    const stream = localRef.current;
    const raw = rawVideoRef.current;
    if (!stream || !raw) return null;
    if (!FilterPipeline.supported()) {
      toast('جوالك ما يدعم الفلاتر');
      return null;
    }
    try {
      const p = new FilterPipeline(raw);
      p.output.enabled = !cameraOff;
      raw.enabled = true;
      const sender = pcRef.current?.getSenders().find((s) => s.track?.kind === 'video');
      await sender?.replaceTrack(p.output).catch(() => {});
      stream.removeTrack(raw);
      stream.addTrack(p.output);
      pipelineRef.current = p;
      setLocalStream(new MediaStream(stream.getTracks()));
      return p;
    } catch {
      toast('ما قدرنا نشغّل الفلتر');
      return null;
    }
  };

  /** Back to the plain camera when no filter and no «تجميل» are on. */
  const releasePipelineIfIdle = async () => {
    const p = pipelineRef.current;
    const stream = localRef.current;
    const raw = rawVideoRef.current;
    if (!p || p.active || !stream || !raw) return;
    raw.enabled = !cameraOff;
    const sender = pcRef.current?.getSenders().find((s) => s.track?.kind === 'video');
    await sender?.replaceTrack(raw).catch(() => {});
    stream.removeTrack(p.output);
    stream.addTrack(raw);
    p.stop();
    pipelineRef.current = null;
    setLocalStream(new MediaStream(stream.getTracks()));
  };

  /** Picks a colour filter: the others see the filtered picture too. */
  const pickFilter = async (id: string) => {
    const filter = CALL_FILTERS.find((x) => x.id === id) || CALL_FILTERS[0];
    setFilterId(filter.id);
    saveFilterId(filter.id);
    if (filter.id === 'none') {
      pipelineRef.current?.setFilter(filter);
      await releasePipelineIfIdle();
      return;
    }
    const p = await ensurePipeline();
    if (!p) return setFilterId('none');
    p.setFilter(filter);
  };

  /** «تجميل» on (downloads the face finder the first time, with progress) or off. */
  const pickShape = async (on: boolean, strength = shapeRef.current.strength) => {
    if (!on) {
      setShape((s) => ({ ...s, status: 'off' }));
      pipelineRef.current?.setShape(null, 0);
      await releasePipelineIfIdle();
      return;
    }
    if (shapeRef.current.status === 'loading') return;
    setShape((s) => ({ ...s, status: 'loading', progress: 0, strength }));
    try {
      const { loadLandmarker } = await import('./faceShape');
      const lm = await loadLandmarker((progress) => setShape((s) => (s.status === 'loading' ? { ...s, progress } : s)));
      if ((shapeRef.current.status as string) !== 'loading') return; // turned off while it downloaded
      const p = await ensurePipeline();
      if (!p) {
        setShape((s) => ({ ...s, status: 'off' }));
        return;
      }
      p.onTooSlow = () => {
        setShape((s) => ({ ...s, status: 'off' }));
        toast('جوالك ما لحق على «تجميل»، طفيناه عشان ما يقطّع الفيديو');
      };
      p.setShape(lm, strength);
      setShape((s) => ({ ...s, status: 'on', progress: 1, strength }));
    } catch {
      setShape((s) => ({ ...s, status: 'off' }));
      toast('ما قدرنا ننزّل «تجميل»، جرّب بعدين');
    }
  };

  const setShapeStrength = (strength: number) => {
    setShape((s) => ({ ...s, strength }));
    if (shapeRef.current.status === 'on') pipelineRef.current?.setStrength(strength);
  };

  const flipCamera = async () => {
    const pc = pcRef.current;
    const stream = localRef.current;
    if (!pc || !stream) return;
    const nextFacing = facing === 'user' ? 'environment' : 'user';
    try {
      if (pipelineRef.current) {
        // With a filter on, only the camera under it changes.
        rawVideoRef.current?.stop();
        const fresh = await navigator.mediaDevices.getUserMedia({ video: videoConstraints(nextFacing) });
        const track = fresh.getVideoTracks()[0];
        if (!track) return;
        rawVideoRef.current = track;
        pipelineRef.current.setSource(track);
        setFacing(nextFacing);
        return;
      }
      const old = stream.getVideoTracks()[0];
      old?.stop();
      const fresh = await navigator.mediaDevices.getUserMedia({ video: videoConstraints(nextFacing) });
      const track = fresh.getVideoTracks()[0];
      if (!track) return;
      rawVideoRef.current = track;
      track.enabled = !cameraOff;
      const sender = pc.getSenders().find((s) => s.track?.kind === 'video' || (!s.track && old));
      await sender?.replaceTrack(track);
      if (old) stream.removeTrack(old);
      stream.addTrack(track);
      setLocalStream(new MediaStream(stream.getTracks()));
      setFacing(nextFacing);
    } catch {
      toast('ما قدرنا نقلب الكاميرا');
    }
  };

  // Close everything when the page goes away.
  useEffect(() => {
    const onHide = () => {
      if (callRef.current && callRef.current.phase !== 'ended') endCall(null);
    };
    window.addEventListener('pagehide', onHide);
    return () => window.removeEventListener('pagehide', onHide);
  }, [endCall]);

  /* ======================= المجلس الصوتي (mesh, signals over the hub) ======================= */

  const [allParticipants, setAllParticipants] = useState<MajlisParticipant[]>([]);
  const [inMajlis, setInMajlis] = useState(false);
  useEffect(() => {
    if (inMajlis) stopAllMedia();
    hubHold('majlis', inMajlis);
  }, [inMajlis]);
  const [majlisOpen, setMajlisOpen] = useState(false);
  const [majlisBusy, setMajlisBusy] = useState(false);
  const [majlisMuted, setMajlisMuted] = useState(false);
  const majlisMutedRef = useRef(false);
  majlisMutedRef.current = majlisMuted;
  const [speaking, setSpeaking] = useState<Set<string>>(new Set());
  inMajlisRef.current = inMajlis;

  const sessionRef = useRef<string>('');
  const majlisStreamRef = useRef<MediaStream | null>(null);
  const peersRef = useRef<Map<string, { pc: RTCPeerConnection; pairId: string; audio: HTMLAudioElement; stream: MediaStream; pending: RTCIceCandidateInit[] }>>(new Map());
  /** Candidates that came before their offer was handled. */
  const earlyCandsRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const analysersRef = useRef<Map<string, AnalyserNode>>(new Map());
  const participantsRef = useRef<MajlisParticipant[]>([]);
  participantsRef.current = allParticipants;

  const toParticipants = (list: unknown): MajlisParticipant[] =>
    (Array.isArray(list) ? list : []).map((x: Record<string, unknown>) => ({
      uid: String(x.uid || ''),
      name: String(x.name || ''),
      avatarKey: String(x.avatarKey || 'svg:1'),
      session: String(x.session || ''),
      muted: Boolean(x.muted),
      lastSeen: null,
    }));

  const majlisParticipants = allParticipants;

  const attachAnalyser = (uid: string, stream: MediaStream) => {
    const ctx = getSharedAudioContext();
    if (!ctx || stream.getAudioTracks().length === 0) return;
    try {
      const src = ctx.createMediaStreamSource(stream);
      const an = ctx.createAnalyser();
      an.fftSize = 512;
      src.connect(an);
      analysersRef.current.set(uid, an);
    } catch {
      // ignore
    }
  };

  // Speaking detection (gold glow).
  useEffect(() => {
    if (!inMajlis) return;
    const buf = new Uint8Array(512);
    const t = window.setInterval(() => {
      const next = new Set<string>();
      analysersRef.current.forEach((an, uid) => {
        an.getByteTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i += 1) {
          const v = (buf[i] - 128) / 128;
          sum += v * v;
        }
        if (Math.sqrt(sum / buf.length) > 0.045) next.add(uid);
      });
      if (majlisMuted) next.delete(currentUid);
      setSpeaking((prev) => {
        if (prev.size === next.size && [...next].every((u) => prev.has(u))) return prev;
        return next;
      });
    }, 160);
    return () => window.clearInterval(t);
  }, [inMajlis, majlisMuted, currentUid]);

  const closePeer = (uid: string) => {
    const p = peersRef.current.get(uid);
    if (!p) return;
    p.pc.close();
    p.audio.pause();
    p.audio.srcObject = null;
    p.audio.remove();
    peersRef.current.delete(uid);
    analysersRef.current.delete(uid);
  };

  const createMajlisPeer = async (remoteUid: string, pairId: string) => {
    const iceServers = await getIceServers();
    const pc = new RTCPeerConnection({ iceServers });
    const stream = new MediaStream();
    const audio = document.createElement('audio');
    audio.autoplay = true;
    audio.setAttribute('playsinline', '');
    audio.style.display = 'none';
    document.body.appendChild(audio);
    const entry = { pc, pairId, audio, stream, pending: earlyCandsRef.current.get(pairId) || [] };
    earlyCandsRef.current.delete(pairId);
    peersRef.current.set(remoteUid, entry);
    majlisStreamRef.current?.getTracks().forEach((t) => pc.addTrack(t, majlisStreamRef.current!));
    pc.ontrack = (e) => {
      if (!stream.getTracks().includes(e.track)) stream.addTrack(e.track);
      audio.srcObject = stream;
      audio.play().catch(() => {});
      if (!analysersRef.current.has(remoteUid)) attachAnalyser(remoteUid, stream);
    };
    pc.onicecandidate = (e) => {
      if (e.candidate) hubSend({ t: 'mj:cand', to: remoteUid, pair: pairId, c: e.candidate.toJSON() });
    };
    watchPair(pc, pairId.startsWith(`${sessionRef.current}_`), () => {
      if (!inMajlisRef.current || peersRef.current.get(remoteUid)?.pc !== pc) return;
      const p = participantsRef.current.find((x) => x.uid === remoteUid);
      if (!p || pairId !== `${sessionRef.current}_${p.session}`) return;
      closePeer(remoteUid);
      void offerToOne(p, pairId);
    });
    const flush = () => {
      entry.pending.splice(0).forEach((c) => pc.addIceCandidate(c).catch(() => {}));
    };
    return { pc, flush };
  };

  const offerToOne = async (p: MajlisParticipant, pairId: string) => {
    try {
      const { pc } = await createMajlisPeer(p.uid, pairId);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await gathered(pc, 1500);
      if (peersRef.current.get(p.uid)?.pc !== pc) return;
      const desc = pc.localDescription || offer;
      hubSend({ t: 'mj:offer', to: p.uid, pair: pairId, toSession: p.session, offer: { type: desc.type, sdp: desc.sdp || '' } });
    } catch (e) {
      console.warn('[majlis] offer failed', e);
      closePeer(p.uid);
    }
  };

  /**
   * Keeps one connection per person inside. For each pair, the one whose session id sorts first
   * makes the offer, so two people never offer to each other at once — also after a reconnect.
   */
  const syncPeers = (list: MajlisParticipant[]) => {
    const mine = sessionRef.current;
    if (!inMajlisRef.current || !mine) return;
    const present = new Set<string>();
    for (const p of list) {
      if (p.uid === currentUid || !p.session) continue;
      present.add(p.uid);
      const iOffer = mine < p.session;
      const pairId = iOffer ? `${mine}_${p.session}` : `${p.session}_${mine}`;
      const cur = peersRef.current.get(p.uid);
      if (cur && cur.pairId === pairId) continue;
      if (cur) closePeer(p.uid);
      if (iOffer) void offerToOne(p, pairId);
    }
    [...peersRef.current.keys()].forEach((uid) => {
      if (!present.has(uid)) closePeer(uid);
    });
  };

  /** Take a seat (new session); the connections follow from the room's state. */
  const enterRoom = () => {
    const session = createSafeId('s');
    sessionRef.current = session;
    [...peersRef.current.keys()].forEach(closePeer);
    hubSend({ t: 'mj:join', session, name: currentName.slice(0, 60), avatarKey: currentAvatarKey.slice(0, 128), muted: majlisMutedRef.current });
  };

  const leaveMajlis = useCallback(async () => {
    if (sessionRef.current) hubSend({ t: 'mj:leave' });
    [...peersRef.current.keys()].forEach(closePeer);
    earlyCandsRef.current.clear();
    majlisStreamRef.current?.getTracks().forEach((t) => t.stop());
    majlisStreamRef.current = null;
    analysersRef.current.clear();
    setSpeaking(new Set());
    setInMajlis(false);
    inMajlisRef.current = false;
    setMajlisMuted(false);
    sessionRef.current = '';
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUid]);

  const joinMajlis = useCallback(async () => {
    if (!enabled || inMajlisRef.current || majlisBusy) return;
    if (callRef.current) {
      toast('خلّص مكالمتك أول');
      return;
    }
    const others = participantsRef.current.filter((p) => p.uid !== currentUid);
    if (others.length >= MAJLIS_MAX) {
      toast(`المجلس مليان (${toArabicDigits(MAJLIS_MAX)} بس)`);
      return;
    }
    setMajlisBusy(true);
    try {
      const [stream, ready] = await Promise.all([
        navigator.mediaDevices.getUserMedia({ audio: AUDIO_CONSTRAINTS, video: false }),
        hubReady(8000),
      ]);
      if (!ready) {
        stream.getTracks().forEach((t) => t.stop());
        toast('ما قدرنا نوصل لسيرفر المجلس، تأكد من النت وجرّب');
        return;
      }
      majlisStreamRef.current = stream;
      attachAnalyser(currentUid, stream);
      getSharedAudioContext()?.resume().catch(() => {});
      setInMajlis(true);
      inMajlisRef.current = true;
      const now = participantsRef.current.filter((p) => p.uid !== currentUid);
      enterRoom();
      if (now.length === 0) {
        sendPush({
          type: 'majlis',
          title: currentName,
          body: 'فتح المجلس الصوتي، تعال 🎙',
          url: pushUrls.majlis(),
          tag: 'majlis',
        });
      }
    } catch (err) {
      const denied = err instanceof DOMException && err.name === 'NotAllowedError';
      toast(denied ? 'لازم تسمح للمايك عشان تدخل المجلس' : 'ما قدرنا ندخلك المجلس');
      await leaveMajlis();
    } finally {
      setMajlisBusy(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, majlisBusy, currentUid, currentName, currentAvatarKey, toast, leaveMajlis]);

  // The room's signals.
  useEffect(() => {
    if (!enabled || !currentUid) {
      setAllParticipants([]);
      return;
    }
    const offs = [
      onHub('hello', (d) => {
        const list = toParticipants(d.majlis);
        setAllParticipants(list);
        // The line dropped and came back while I'm inside: take my seat again (connections follow).
        if (inMajlisRef.current) enterRoom();
      }),
      onHub('mj:state', (d) => {
        const list = toParticipants(d.list);
        participantsRef.current = list;
        setAllParticipants(list);
        syncPeers(list);
      }),
      onHub('mj:full', () => {
        toast(`المجلس مليان (${toArabicDigits(MAJLIS_MAX)} بس)`);
        void leaveMajlis();
      }),
      onHub('mj:offer', async (d) => {
        if (!inMajlisRef.current || d.toSession !== sessionRef.current || !d.offer) return;
        const remoteUid = String(d.from || '');
        const pairId = String(d.pair || '');
        if (!remoteUid || !pairId.endsWith(`_${sessionRef.current}`)) return;
        closePeer(remoteUid);
        try {
          const { pc, flush } = await createMajlisPeer(remoteUid, pairId);
          await pc.setRemoteDescription(d.offer as RTCSessionDescriptionInit);
          flush();
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          await gathered(pc, 1500);
          const desc = pc.localDescription || answer;
          hubSend({ t: 'mj:answer', to: remoteUid, pair: pairId, answer: { type: desc.type, sdp: desc.sdp || '' } });
        } catch (e) {
          console.warn('[majlis] answer failed', e);
          closePeer(remoteUid);
        }
      }),
      onHub('mj:answer', async (d) => {
        const p = peersRef.current.get(String(d.from || ''));
        if (!p || p.pairId !== d.pair || !d.answer || p.pc.currentRemoteDescription) return;
        try {
          await p.pc.setRemoteDescription(d.answer as RTCSessionDescriptionInit);
          p.pending.splice(0).forEach((c) => p.pc.addIceCandidate(c).catch(() => {}));
        } catch (e) {
          console.warn('[majlis] answer not applied', e);
        }
      }),
      onHub('mj:cand', (d) => {
        if (!inMajlisRef.current || !d.c) return;
        const pairId = String(d.pair || '');
        const p = peersRef.current.get(String(d.from || ''));
        const cand = d.c as RTCIceCandidateInit;
        if (p && p.pairId === pairId) {
          if (p.pc.remoteDescription) p.pc.addIceCandidate(cand).catch(() => {});
          else p.pending.push(cand);
        } else {
          const early = earlyCandsRef.current.get(pairId) || [];
          if (early.length < 40) early.push(cand);
          earlyCandsRef.current.set(pairId, early);
        }
      }),
    ];
    return () => offs.forEach((off) => off());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, currentUid]);

  const toggleMajlisMute = () => {
    const next = !majlisMuted;
    majlisStreamRef.current?.getAudioTracks().forEach((t) => (t.enabled = !next));
    setMajlisMuted(next);
    hubSend({ t: 'mj:mute', muted: next });
  };

  useEffect(() => {
    const onHide = () => {
      if (inMajlisRef.current) leaveMajlis();
    };
    window.addEventListener('pagehide', onHide);
    return () => window.removeEventListener('pagehide', onHide);
  }, [leaveMajlis]);

  useEffect(() => {
    if (!enabled && inMajlisRef.current) leaveMajlis();
  }, [enabled, leaveMajlis]);

  useEffect(() => {
    if (majlisOpenNonce > 0 && enabled) setMajlisOpen(true);
  }, [majlisOpenNonce, enabled]);

  const value = useMemo<CallContextValue>(
    () => ({
      enabled,
      call,
      startCall,
      majlisParticipants,
      inMajlis,
      openMajlis: () => setMajlisOpen(true),
    }),
    [enabled, call, startCall, majlisParticipants, inMajlis]
  );

  return (
    <CallContext.Provider value={value}>
      {children}
      {majlisOpen && (
        <MajlisSheet
          currentUid={currentUid}
          participants={majlisParticipants}
          memberByUid={memberByUid}
          inMajlis={inMajlis}
          busy={majlisBusy}
          muted={majlisMuted}
          speaking={speaking}
          onJoin={joinMajlis}
          onLeave={leaveMajlis}
          onToggleMute={toggleMajlisMute}
          onClose={() => setMajlisOpen(false)}
        />
      )}
      {call && call.phase === 'incoming' && (
        <IncomingCallScreen call={call} uid={call.peerUid} onAccept={acceptCall} onDecline={() => endCall(null)} />
      )}
      {call && call.phase !== 'incoming' && (
        <InCallScreen
          call={call}
          localStream={localStream}
          remoteStream={remoteStream}
          net={{ ...net, sent: sigStats.sent, got: sigStats.got }}
          muted={muted}
          cameraOff={cameraOff}
          onToggleMute={toggleMute}
          onToggleCamera={toggleCamera}
          onFlipCamera={flipCamera}
          videoAsk={videoAsk}
          onRequestVideo={requestVideo}
          onAnswerVideo={answerVideo}
          filterId={filterId}
          onPickFilter={(id) => void pickFilter(id)}
          shape={shape}
          onShape={(on) => void pickShape(on)}
          onShapeStrength={setShapeStrength}
          onEnd={() => endCall(null)}
        />
      )}
    </CallContext.Provider>
  );
};
