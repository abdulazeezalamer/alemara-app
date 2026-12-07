import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../firebaseConfig';
import { Member } from '../types/diwaniya';
import { getIceServers } from '../utils/iceServers';
import { createSafeId } from '../utils/media';
import { sendPrivateMessage } from '../utils/privateChat';
import { pushUrls, sendPush } from '../utils/push';
import { toArabicDigits } from '../utils/memberLocations';
import { getSharedAudioContext, installAudioUnlock, playEndTone, RingHandle, startRing } from './ringtone';
import { IncomingCallScreen, InCallScreen } from './CallScreens';
import { stopAllMedia } from '../utils/mediaPlayback';
import { MajlisSheet } from './MajlisSheet';
import { CALL_FILTERS, FilterPipeline, saveFilterId, savedFilterId } from './videoFilter';

/* ============================================================================
 * Free voice/video calls: WebRTC peer-to-peer with Firestore signaling.
 *  - calls/{callId} + callerCandidates / calleeCandidates   (1:1)
 *  - rooms/majlis/participants, rooms/majlis/pairs/{id}/candidates (group voice, mesh ≤ 6)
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
const STALE_RING_MS = 60 * 60 * 1000;
const MAJLIS_HEARTBEAT_MS = 25_000;
const MAJLIS_STALE_MS = 75_000;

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

interface CallContextValue {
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

const tsMs = (t: unknown): number | null =>
  t && typeof (t as Timestamp).toMillis === 'function' ? (t as Timestamp).toMillis() : null;

async function deleteCollectionDocs(path: string) {
  try {
    const snap = await getDocs(query(collection(db, path), limit(100)));
    if (snap.empty) return;
    const batch = writeBatch(db);
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  } catch {
    // best effort
  }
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

  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const [facing, setFacing] = useState<'user' | 'environment'>('user');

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
  const startSignalingRef = useRef<(() => void) | null>(null);
  const endCallRef = useRef<(note?: string | null) => void>(() => {});
  const [net, setNet] = useState<CallNetInfo>(EMPTY_NET);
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
    startSignalingRef.current = null;
    setNet(EMPTY_NET);
    setLocalStream(null);
    setRemoteStream(null);
    setMuted(false);
    setCameraOff(false);
    setFacing('user');
  }, []);

  /** Shows the end note briefly, then clears the screen. */
  const finishCall = useCallback(
    (note: string | null) => {
      teardownMedia();
      const cur = callRef.current;
      if (!cur) return;
      if (cur.phase === 'active' || cur.phase === 'connecting') playEndTone();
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
    async (callId: string, role: 'caller' | 'callee') => {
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
      const myCands = collection(
        db,
        'calls',
        callId,
        role === 'caller' ? 'callerCandidates' : 'calleeCandidates'
      );
      // Candidates can't be written (or read) before calls/{id} exists — the rules
      // look the call doc up. So they wait in a queue until startSignaling().
      const sig = { ready: false, queue: [] as RTCIceCandidateInit[] };
      const writeCand = (c: RTCIceCandidateInit) =>
        addDoc(myCands, c).catch((err) => console.warn('[calls] candidate write failed', err));
      pc.onicecandidate = (e) => {
        if (!e.candidate) return;
        const c = e.candidate.toJSON();
        if (sig.ready) writeCand(c);
        else sig.queue.push(c);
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
      pc.oniceconnectionstatechange = () => {
        const st = pc.iceConnectionState;
        setNet((n) => ({ ...n, ice: st }));
        if (st === 'connected' || st === 'completed') markActive();
        else if (st === 'failed') endCallRef.current('ما زبط الاتصال، جرّب مرة ثانية');
      };
      pc.onconnectionstatechange = () => {
        const st = pc.connectionState;
        setNet((n) => ({ ...n, conn: st }));
        if (st === 'connected') markActive();
        else if (st === 'failed') endCallRef.current('ما زبط الاتصال، جرّب مرة ثانية');
      };
      // Their candidates.
      const theirs = collection(
        db,
        'calls',
        callId,
        role === 'caller' ? 'calleeCandidates' : 'callerCandidates'
      );
      startSignalingRef.current = () => {
        if (sig.ready || pcRef.current !== pc) return;
        sig.ready = true;
        sig.queue.splice(0).forEach(writeCand);
        unsubsRef.current.push(
          onSnapshot(
            theirs,
            (snap) => {
              snap.docChanges().forEach((ch) => {
                if (ch.type !== 'added') return;
                const cand = ch.doc.data() as RTCIceCandidateInit;
                if (pc.remoteDescription) pc.addIceCandidate(cand).catch(() => {});
                else pendingCandidatesRef.current.push(cand);
              });
            },
            (err) => console.warn('[calls] candidates listener failed', err)
          )
        );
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
      const ref = doc(db, 'calls', cur.id);
      if (cur.phase === 'outgoing') {
        // Caller gave up before an answer.
        updateDoc(ref, { status: 'missed', endedAt: serverTimestamp(), endedBy: currentUid }).catch(() => {});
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
        updateDoc(ref, { status: 'declined', endedAt: serverTimestamp(), endedBy: currentUid }).catch(() => {});
      } else {
        const dur = cur.connectedAt ? (Date.now() - cur.connectedAt) / 1000 : 0;
        updateDoc(ref, {
          status: 'ended',
          endedAt: serverTimestamp(),
          endedBy: currentUid,
          durationSec: Math.round(dur),
        }).catch(() => {});
        postCallLog(cur, cur.connectedAt ? 'done' : 'missed', dur);
      }
      // Candidates are only needed while connecting.
      deleteCollectionDocs(`calls/${cur.id}/callerCandidates`);
      deleteCollectionDocs(`calls/${cur.id}/calleeCandidates`);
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

  /* ---------- watch the call doc ---------- */

  const watchCallDoc = useCallback(
    (callId: string) => {
      unsubsRef.current.push(
        onSnapshot(
          doc(db, 'calls', callId),
          async (snap) => {
            const cur = callRef.current;
            if (!cur || cur.id !== callId || cur.phase === 'ended') return;
            const d = snap.data();
            if (!d) return;
            const pc = pcRef.current;
            if (cur.role === 'caller' && d.answer && pc && !pc.currentRemoteDescription) {
              try {
                await pc.setRemoteDescription(d.answer);
                flushCandidates(pc);
              } catch {
                // ignore
              }
              stopRing();
              window.clearTimeout(ringTimerRef.current);
              if (callRef.current?.phase === 'outgoing') {
                setCall({ ...callRef.current, phase: 'connecting' });
              }
            }
            if (d.endedBy === currentUid) return;
            if (d.status === 'declined') {
              if (cur.role === 'caller') {
                const busy = d.reason === 'busy';
                if (!busy) postCallLog(cur, 'missed');
                finishCall(busy ? 'مشغول بمكالمة ثانية' : 'ما يقدر يرد الحين');
              } else finishCall(null);
            } else if (d.status === 'ended' || d.status === 'missed') {
              if (cur.role === 'caller') {
                const dur = cur.connectedAt ? (Date.now() - cur.connectedAt) / 1000 : 0;
                postCallLog(cur, cur.connectedAt ? 'done' : 'missed', dur);
                deleteCollectionDocs(`calls/${cur.id}/callerCandidates`);
                deleteCollectionDocs(`calls/${cur.id}/calleeCandidates`);
              }
              finishCall(cur.phase === 'incoming' ? null : 'انتهت المكالمة');
            }
          },
          () => {}
        )
      );
    },
    [currentUid, finishCall, postCallLog]
  );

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
      try {
        const stream = await getMedia(type);
        const pc = await makePeer(callId, 'caller');
        stream.getTracks().forEach((t) => pc.addTrack(t, stream));
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await setDoc(doc(db, 'calls', callId), {
          callerUid: currentUid,
          callerName: currentName.slice(0, 60),
          callerAvatarKey: currentAvatarKey.slice(0, 128),
          calleeUid: peer.uid,
          type,
          status: 'ringing',
          offer: { type: offer.type, sdp: offer.sdp || '' },
          createdAt: serverTimestamp(),
        });
        if (callRef.current?.id !== callId) return;
        startSignalingRef.current?.();
        watchCallDoc(callId);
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
        toast(callErrorNote(err, type, 'ما قدرنا نبدأ المكالمة'));
      }
    },
    [enabled, currentUid, currentName, currentAvatarKey, makePeer, watchCallDoc, endCall, teardownMedia, toast]
  );

  /* ---------- callee ---------- */

  const incomingDataRef = useRef<Record<string, unknown> | null>(null);

  useEffect(() => {
    if (!enabled || !currentUid) return;
    const q = query(
      collection(db, 'calls'),
      where('calleeUid', '==', currentUid),
      where('status', '==', 'ringing'),
      limit(5)
    );
    return onSnapshot(
      q,
      (snap) => {
        snap.docChanges().forEach((ch) => {
          const id = ch.doc.id;
          const d = ch.doc.data();
          if (ch.type === 'removed') {
            // No longer ringing (caller hung up, timed out or someone answered).
            const cur = callRef.current;
            if (cur && cur.id === id && cur.phase === 'incoming') {
              incomingDataRef.current = null;
              finishCall(null);
            }
            return;
          }
          if (ch.type !== 'added' || handledIncomingRef.current.has(id)) return;
          handledIncomingRef.current.add(id);
          const created = tsMs(d.createdAt) ?? Date.now();
          const age = Date.now() - created;
          if (age > STALE_RING_MS) {
            updateDoc(ch.doc.ref, { status: 'missed', endedAt: serverTimestamp(), endedBy: currentUid }).catch(() => {});
            return;
          }
          if (age > RING_TIMEOUT_MS + 5000) return;
          if (callRef.current || inMajlisRef.current) {
            updateDoc(ch.doc.ref, {
              status: 'declined',
              reason: 'busy',
              endedAt: serverTimestamp(),
              endedBy: currentUid,
            }).catch(() => {});
            return;
          }
          const caller = membersRef.current.find((m) => m.uid === d.callerUid);
          const next: ActiveCall = {
            id,
            role: 'callee',
            peerUid: String(d.callerUid),
            peerName: caller?.displayName || String(d.callerName || 'واحد من الربع'),
            peerAvatarKey: caller?.avatarKey || String(d.callerAvatarKey || 'svg:1'),
            type: d.type === 'video' ? 'video' : 'voice',
            phase: 'incoming',
            connectedAt: null,
            endNote: null,
          };
          incomingDataRef.current = d;
          setCall(next);
          callRef.current = next;
          ringRef.current = startRing('incoming');
          watchCallDoc(id);
          // Caller's own timeout normally ends it; this is a safety net.
          ringTimerRef.current = window.setTimeout(() => {
            if (callRef.current?.id === id && callRef.current.phase === 'incoming') finishCall(null);
          }, RING_TIMEOUT_MS + 3000);
        });
      },
      () => {}
    );
  }, [enabled, currentUid, finishCall, watchCallDoc]);

  const acceptCall = useCallback(async () => {
    const cur = callRef.current;
    const d = incomingDataRef.current;
    if (!cur || cur.phase !== 'incoming' || !d) return;
    stopRing();
    window.clearTimeout(ringTimerRef.current);
    setCall({ ...cur, phase: 'connecting' });
    callRef.current = { ...cur, phase: 'connecting' };
    try {
      const stream = await getMedia(cur.type);
      const pc = await makePeer(cur.id, 'callee');
      startSignalingRef.current?.();
      stream.getTracks().forEach((t) => pc.addTrack(t, stream));
      await pc.setRemoteDescription(d.offer as RTCSessionDescriptionInit);
      flushCandidates(pc);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await updateDoc(doc(db, 'calls', cur.id), {
        answer: { type: answer.type, sdp: answer.sdp || '' },
        status: 'accepted',
        acceptedAt: serverTimestamp(),
      });
    } catch (err) {
      console.warn('[calls] answer failed', err);
      endCall(callErrorNote(err, cur.type, 'ما قدرنا نرد'));
    }
  }, [makePeer, endCall]);

  /* ---------- in-call controls ---------- */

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

  /* ======================= المجلس الصوتي (mesh) ======================= */

  const [allParticipants, setAllParticipants] = useState<MajlisParticipant[]>([]);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [inMajlis, setInMajlis] = useState(false);
  useEffect(() => {
    if (inMajlis) stopAllMedia();
  }, [inMajlis]);
  const [majlisOpen, setMajlisOpen] = useState(false);
  const [majlisBusy, setMajlisBusy] = useState(false);
  const [majlisMuted, setMajlisMuted] = useState(false);
  const [speaking, setSpeaking] = useState<Set<string>>(new Set());
  inMajlisRef.current = inMajlis;

  const sessionRef = useRef<string>('');
  const majlisStreamRef = useRef<MediaStream | null>(null);
  const peersRef = useRef<Map<string, { pc: RTCPeerConnection; pairId: string; audio: HTMLAudioElement; stream: MediaStream; unsubs: (() => void)[] }>>(new Map());
  const majlisUnsubsRef = useRef<(() => void)[]>([]);
  const heartbeatRef = useRef<number>(0);
  const analysersRef = useRef<Map<string, AnalyserNode>>(new Map());

  useEffect(() => {
    if (!enabled) {
      setAllParticipants([]);
      return;
    }
    return onSnapshot(
      query(collection(db, 'rooms', 'majlis', 'participants'), limit(12)),
      (snap) =>
        setAllParticipants(
          snap.docs.map((d) => {
            const x = d.data();
            return {
              uid: d.id,
              name: String(x.name || ''),
              avatarKey: String(x.avatarKey || 'svg:1'),
              session: String(x.session || ''),
              muted: Boolean(x.muted),
              lastSeen: (x.lastSeen as Timestamp) || null,
            };
          })
        ),
      () => {}
    );
  }, [enabled]);

  useEffect(() => {
    const t = window.setInterval(() => setNowTick(Date.now()), 20_000);
    return () => window.clearInterval(t);
  }, []);

  const majlisParticipants = useMemo(
    () =>
      allParticipants.filter((p) => {
        const seen = tsMs(p.lastSeen);
        return seen == null || nowTick - seen < MAJLIS_STALE_MS;
      }),
    [allParticipants, nowTick]
  );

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
    p.unsubs.forEach((u) => u());
    p.pc.close();
    p.audio.pause();
    p.audio.srcObject = null;
    p.audio.remove();
    peersRef.current.delete(uid);
    analysersRef.current.delete(uid);
  };

  const createMajlisPeer = async (remoteUid: string, pairId: string, iAmOfferer: boolean) => {
    const iceServers = await getIceServers();
    const pc = new RTCPeerConnection({ iceServers });
    const stream = new MediaStream();
    const audio = document.createElement('audio');
    audio.autoplay = true;
    audio.setAttribute('playsinline', '');
    audio.style.display = 'none';
    document.body.appendChild(audio);
    const entry = { pc, pairId, audio, stream, unsubs: [] as (() => void)[] };
    peersRef.current.set(remoteUid, entry);
    majlisStreamRef.current?.getTracks().forEach((t) => pc.addTrack(t, majlisStreamRef.current!));
    pc.ontrack = (e) => {
      if (!stream.getTracks().includes(e.track)) stream.addTrack(e.track);
      audio.srcObject = stream;
      audio.play().catch(() => {});
      if (!analysersRef.current.has(remoteUid)) attachAnalyser(remoteUid, stream);
    };
    const pending: RTCIceCandidateInit[] = [];
    // Like 1:1 calls: the pair doc must exist before candidates go in or get read
    // (the rules look it up), so the offerer queues until start().
    const sig = { ready: false, queue: [] as RTCIceCandidateInit[] };
    const writeCand = (c: RTCIceCandidateInit) =>
      addDoc(collection(db, 'rooms', 'majlis', 'pairs', pairId, 'candidates'), {
        from: currentUid,
        candidate: c,
      }).catch((err) => console.warn('[majlis] candidate write failed', err));
    pc.onicecandidate = (e) => {
      if (!e.candidate) return;
      const c = e.candidate.toJSON();
      if (sig.ready) writeCand(c);
      else sig.queue.push(c);
    };
    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === 'failed') console.warn('[majlis] ICE failed with', remoteUid);
    };
    const start = () => {
      if (sig.ready) return;
      sig.ready = true;
      sig.queue.splice(0).forEach(writeCand);
      entry.unsubs.push(
        onSnapshot(
          collection(db, 'rooms', 'majlis', 'pairs', pairId, 'candidates'),
          (snap) => {
            snap.docChanges().forEach((ch) => {
              if (ch.type !== 'added') return;
              const d = ch.doc.data();
              if (d.from === currentUid) return;
              const cand = d.candidate as RTCIceCandidateInit;
              if (pc.remoteDescription) pc.addIceCandidate(cand).catch(() => {});
              else pending.push(cand);
            });
          },
          (err) => console.warn('[majlis] candidates listener failed', err)
        )
      );
    };
    if (!iAmOfferer) start();
    const flush = () => {
      pending.splice(0).forEach((c) => pc.addIceCandidate(c).catch(() => {}));
    };
    return { pc, flush, start, iAmOfferer };
  };

  const leaveMajlis = useCallback(async () => {
    window.clearInterval(heartbeatRef.current);
    majlisUnsubsRef.current.forEach((u) => u());
    majlisUnsubsRef.current = [];
    const pairIds = [...peersRef.current.values()].map((p) => p.pairId);
    [...peersRef.current.keys()].forEach(closePeer);
    majlisStreamRef.current?.getTracks().forEach((t) => t.stop());
    majlisStreamRef.current = null;
    analysersRef.current.clear();
    setSpeaking(new Set());
    setInMajlis(false);
    setMajlisMuted(false);
    sessionRef.current = '';
    await deleteDoc(doc(db, 'rooms', 'majlis', 'participants', currentUid)).catch(() => {});
    for (const id of pairIds) {
      await deleteCollectionDocs(`rooms/majlis/pairs/${id}/candidates`);
      await deleteDoc(doc(db, 'rooms', 'majlis', 'pairs', id)).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUid]);

  const joinMajlis = useCallback(async () => {
    if (!enabled || inMajlisRef.current || majlisBusy) return;
    if (callRef.current) {
      toast('خلّص مكالمتك أول');
      return;
    }
    const others = majlisParticipants.filter((p) => p.uid !== currentUid);
    if (others.length >= MAJLIS_MAX) {
      toast(`المجلس مليان (${toArabicDigits(MAJLIS_MAX)} بس)`);
      return;
    }
    setMajlisBusy(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: AUDIO_CONSTRAINTS, video: false });
      majlisStreamRef.current = stream;
      attachAnalyser(currentUid, stream);
      getSharedAudioContext()?.resume().catch(() => {});
      const session = createSafeId('s');
      sessionRef.current = session;
      // Old pairs of mine (from a crash) go first.
      try {
        const mine = await getDocs(
          query(collection(db, 'rooms', 'majlis', 'pairs'), where('from', '==', currentUid), limit(20))
        );
        await Promise.all(mine.docs.map((d) => deleteDoc(d.ref).catch(() => {})));
      } catch {
        // ignore
      }
      await setDoc(doc(db, 'rooms', 'majlis', 'participants', currentUid), {
        uid: currentUid,
        name: currentName.slice(0, 60),
        avatarKey: currentAvatarKey.slice(0, 128),
        session,
        muted: false,
        joinedAt: serverTimestamp(),
        lastSeen: serverTimestamp(),
      });
      setInMajlis(true);
      inMajlisRef.current = true;

      if (others.length === 0) {
        sendPush({
          type: 'majlis',
          title: currentName,
          body: 'فتح المجلس الصوتي، تعال 🎙',
          url: pushUrls.majlis(),
          tag: 'majlis',
        });
      }

      heartbeatRef.current = window.setInterval(() => {
        updateDoc(doc(db, 'rooms', 'majlis', 'participants', currentUid), {
          lastSeen: serverTimestamp(),
        }).catch(() => {});
      }, MAJLIS_HEARTBEAT_MS);

      // I offer to everyone already inside.
      for (const p of others) {
        const pairId = `${session}_${p.uid}`;
        const { pc, flush, start } = await createMajlisPeer(p.uid, pairId, true);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await setDoc(doc(db, 'rooms', 'majlis', 'pairs', pairId), {
          from: currentUid,
          to: p.uid,
          fromSession: session,
          toSession: p.session,
          offer: { type: offer.type, sdp: offer.sdp || '' },
          createdAt: serverTimestamp(),
        });
        start();
        const entry = peersRef.current.get(p.uid);
        entry?.unsubs.push(
          onSnapshot(
            doc(db, 'rooms', 'majlis', 'pairs', pairId),
            async (snap) => {
              const d = snap.data();
              if (d?.answer && !pc.currentRemoteDescription) {
                try {
                  await pc.setRemoteDescription(d.answer);
                  flush();
                } catch {
                  // ignore
                }
              }
            },
            () => {}
          )
        );
      }

      // Newcomers offer to me.
      majlisUnsubsRef.current.push(
        onSnapshot(
          query(collection(db, 'rooms', 'majlis', 'pairs'), where('to', '==', currentUid), limit(20)),
          (snap) => {
            snap.docChanges().forEach(async (ch) => {
              if (ch.type !== 'added') return;
              const d = ch.doc.data();
              if (d.toSession !== sessionRef.current || d.answer) return;
              const remoteUid = String(d.from);
              closePeer(remoteUid);
              const { pc, flush } = await createMajlisPeer(remoteUid, ch.doc.id, false);
              try {
                await pc.setRemoteDescription(d.offer);
                flush();
                const answer = await pc.createAnswer();
                await pc.setLocalDescription(answer);
                await updateDoc(ch.doc.ref, { answer: { type: answer.type, sdp: answer.sdp || '' } });
              } catch {
                closePeer(remoteUid);
              }
            });
          },
          () => {}
        )
      );
    } catch (err) {
      const denied = err instanceof DOMException && err.name === 'NotAllowedError';
      toast(denied ? 'لازم تسمح للمايك عشان تدخل المجلس' : 'ما قدرنا ندخلك المجلس');
      await leaveMajlis();
    } finally {
      setMajlisBusy(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, majlisBusy, majlisParticipants, currentUid, currentName, currentAvatarKey, toast, leaveMajlis]);

  // Someone left (or went stale): drop their connection.
  useEffect(() => {
    if (!inMajlis) return;
    const present = new Set(majlisParticipants.map((p) => p.uid));
    [...peersRef.current.keys()].forEach((uid) => {
      if (!present.has(uid)) closePeer(uid);
    });
    // I was removed (e.g. stale cleanup) -> leave locally.
    if (!present.has(currentUid) && allParticipants.length >= 0 && sessionRef.current) {
      const meDoc = allParticipants.find((p) => p.uid === currentUid);
      if (!meDoc) leaveMajlis();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [majlisParticipants, inMajlis]);

  const toggleMajlisMute = () => {
    const next = !majlisMuted;
    majlisStreamRef.current?.getAudioTracks().forEach((t) => (t.enabled = !next));
    setMajlisMuted(next);
    updateDoc(doc(db, 'rooms', 'majlis', 'participants', currentUid), {
      muted: next,
      lastSeen: serverTimestamp(),
    }).catch(() => {});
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
          net={net}
          muted={muted}
          cameraOff={cameraOff}
          onToggleMute={toggleMute}
          onToggleCamera={toggleCamera}
          onFlipCamera={flipCamera}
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
