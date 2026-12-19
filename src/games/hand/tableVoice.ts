import { useCallback, useEffect, useRef, useState } from 'react';
import { hubBusy, hubHold, hubReady, hubSend, onHub } from '../../realtime/hub';
import { getIceServers } from '../../utils/iceServers';
import { createSafeId } from '../../utils/media';
import { getSharedAudioContext } from '../../calls/ringtone';
import { watchPair } from '../../calls/meshWatch';
import { setVoiceActive } from '../iosAudio';
import { setGameSoundDuck } from '../plot4/sfx';
import { setMusicDuck } from './music';

/**
 * صوت طاولة الهاند: مثل المجلس، الصوت من جوال لجوال (أو عن طريق TURN)، والـ Hub يعرّفهم على بعض
 * (hv:join / hv:state / hv:offer / hv:answer / hv:cand). صفر Firebase.
 * المايك مفتوح أول ما تدخل، ويتسكّر بزر. والسماعة تسكّر صوت الباقين عندك.
 */

const AUDIO: MediaTrackConstraints = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };

interface Peer {
  pc: RTCPeerConnection;
  pairId: string;
  audio: HTMLAudioElement;
  stream: MediaStream;
  pending: RTCIceCandidateInit[];
}

interface Inside {
  uid: string;
  session: string;
  muted: boolean;
}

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

export interface TableVoice {
  /** داخل الصوت (حتى لو المايك مسكّر) */
  on: boolean;
  /** المايك مسكّر */
  muted: boolean;
  /** ما سمح بالمايك: يسمع بس */
  listenOnly: boolean;
  /** صوت الباقين مسكّر عندي */
  deaf: boolean;
  /** مين داخل الصوت ومين مسكّر مايكه */
  inside: Inside[];
  speaking: Set<string>;
  toggleMute: () => void | Promise<void>;
  toggleDeaf: () => void;
  note: string;
}

export function useTableVoice(tableId: string | null, uid: string, active: boolean): TableVoice {
  const [on, setOn] = useState(false);
  const [muted, setMuted] = useState(false);
  const [listenOnly, setListenOnly] = useState(false);
  const [deaf, setDeaf] = useState(false);
  const [inside, setInside] = useState<Inside[]>([]);
  const [speaking, setSpeaking] = useState<Set<string>>(new Set());
  const [note, setNote] = useState('');

  const streamRef = useRef<MediaStream | null>(null);
  const sessionRef = useRef('');
  const peers = useRef(new Map<string, Peer>());
  const early = useRef(new Map<string, RTCIceCandidateInit[]>());
  const analysers = useRef(new Map<string, AnalyserNode>());
  const mutedRef = useRef(false);
  mutedRef.current = muted;
  const deafRef = useRef(false);
  deafRef.current = deaf;
  const onRef = useRef(false);
  const insideRef = useRef<Inside[]>([]);
  const idRef = useRef(tableId);
  idRef.current = tableId;

  const attach = (who: string, stream: MediaStream) => {
    const ctx = getSharedAudioContext();
    if (!ctx || !stream.getAudioTracks().length || analysers.current.has(who)) return;
    try {
      const src = ctx.createMediaStreamSource(stream);
      const an = ctx.createAnalyser();
      an.fftSize = 512;
      src.connect(an);
      analysers.current.set(who, an);
    } catch {
      // ignore
    }
  };

  const closePeer = (who: string) => {
    const p = peers.current.get(who);
    if (!p) return;
    p.pc.close();
    p.audio.pause();
    p.audio.srcObject = null;
    p.audio.remove();
    peers.current.delete(who);
    analysers.current.delete(who);
  };

  const makePeer = async (who: string, pairId: string, offerer: boolean) => {
    const pc = new RTCPeerConnection({ iceServers: await getIceServers() });
    const stream = new MediaStream();
    const audio = document.createElement('audio');
    audio.autoplay = true;
    audio.setAttribute('playsinline', '');
    audio.style.display = 'none';
    audio.muted = deafRef.current;
    document.body.appendChild(audio);
    const entry: Peer = { pc, pairId, audio, stream, pending: early.current.get(pairId) || [] };
    early.current.delete(pairId);
    peers.current.set(who, entry);
    // خط صوت بالاتجاهين دايماً: لو المايك جا بعدين نحطه فيه بدون ما نعيد التوصيل
    if (offerer) {
      const tr = pc.addTransceiver('audio', { direction: 'sendrecv' });
      const mic = streamRef.current?.getAudioTracks()[0];
      if (mic) void tr.sender.replaceTrack(mic);
    }
    pc.ontrack = (e) => {
      if (!stream.getTracks().includes(e.track)) stream.addTrack(e.track);
      audio.srcObject = stream;
      audio.play().catch(() => {});
      attach(who, stream);
    };
    pc.onicecandidate = (e) => {
      if (e.candidate) hubSend({ t: 'hv:cand', to: who, pair: pairId, c: e.candidate.toJSON() });
    };
    // ضاع الخط مع واحد: نعيد التوصيل معه لحاله (meshWatch.ts)
    watchPair(pc, offerer, () => {
      if (!onRef.current || peers.current.get(who)?.pc !== pc) return;
      const p = insideRef.current.find((x) => x.uid === who);
      if (!p || pairId !== `${sessionRef.current}_${p.session}`) return;
      closePeer(who);
      void offerTo(p, pairId);
    });
    const flush = () => entry.pending.splice(0).forEach((c) => pc.addIceCandidate(c).catch(() => {}));
    return { pc, flush };
  };

  const offerTo = async (p: Inside, pairId: string) => {
    try {
      const { pc } = await makePeer(p.uid, pairId, true);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await gathered(pc, 1500);
      if (peers.current.get(p.uid)?.pc !== pc) return;
      const d = pc.localDescription || offer;
      hubSend({ t: 'hv:offer', to: p.uid, pair: pairId, toSession: p.session, offer: { type: d.type, sdp: d.sdp || '' } });
    } catch {
      closePeer(p.uid);
    }
  };

  /** وصلة وحدة لكل واحد داخل. اللي جلسته أصغر هو اللي يبدأ، فما يبدون الاثنين سوا. */
  const sync = (list: Inside[]) => {
    const mine = sessionRef.current;
    if (!onRef.current || !mine) return;
    const present = new Set<string>();
    for (const p of list) {
      if (p.uid === uid || !p.session) continue;
      present.add(p.uid);
      const iOffer = mine < p.session;
      const pairId = iOffer ? `${mine}_${p.session}` : `${p.session}_${mine}`;
      const cur = peers.current.get(p.uid);
      if (cur && cur.pairId === pairId) continue;
      if (cur) closePeer(p.uid);
      if (iOffer) void offerTo(p, pairId);
    }
    [...peers.current.keys()].forEach((k) => {
      if (!present.has(k)) closePeer(k);
    });
  };

  const join = () => {
    if (!idRef.current) return;
    sessionRef.current = createSafeId('v');
    [...peers.current.keys()].forEach(closePeer);
    hubSend({ t: 'hv:join', id: idRef.current, session: sessionRef.current, muted: mutedRef.current || !streamRef.current });
  };

  const stop = useCallback(() => {
    if (sessionRef.current) hubSend({ t: 'hv:leave' });
    sessionRef.current = '';
    [...peers.current.keys()].forEach(closePeer);
    early.current.clear();
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    analysers.current.clear();
    onRef.current = false;
    setOn(false);
    setInside([]);
    setSpeaking(new Set());
    hubHold('handvoice', false);
    setVoiceActive(false);
    setGameSoundDuck(1);
    setMusicDuck(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** يطلب المايك (الآيفون: نحوّل الصوت لوضع التسجيل أول، وإلا يرفض) */
  const askMic = async (): Promise<MediaStream | null> => {
    setVoiceActive(true);
    try {
      return await navigator.mediaDevices.getUserMedia({ audio: AUDIO, video: false });
    } catch {
      return null;
    }
  };

  /* ندخل الصوت أول ما نقعد على الطاولة، ونطلع لما نقوم */
  useEffect(() => {
    if (!active || !tableId) return;
    let cancelled = false;
    void (async () => {
      if (hubBusy()) {
        setNote('أنت بمكالمة أو بالمجلس، صوت الطاولة مسكّر');
        return;
      }
      const stream = await askMic();
      if (!stream) {
        setListenOnly(true);
        setNote('المايك ما انفتح: اضغط زر المايك تجرّب مرة ثانية');
      }
      if (cancelled) {
        stream?.getTracks().forEach((t) => t.stop());
        return;
      }
      if (!(await hubReady(8000)) || cancelled) {
        stream?.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      if (stream) attach(uid, stream);
      setVoiceActive(true);
      getSharedAudioContext()?.resume().catch(() => {});
      hubHold('handvoice', true);
      onRef.current = true;
      setOn(true);
      join();
    })();
    return () => {
      cancelled = true;
      stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, tableId, uid]);

  /* إشارات الـ Hub */
  useEffect(() => {
    const offs = [
      onHub('hello', () => {
        if (onRef.current) join();
      }),
      onHub('hv:state', (d) => {
        if (d.id !== idRef.current) return;
        const list = (Array.isArray(d.list) ? d.list : []).map((x: Record<string, unknown>) => ({
          uid: String(x.uid || ''),
          session: String(x.session || ''),
          muted: x.muted === true,
        }));
        insideRef.current = list;
        setInside(list);
        sync(list);
      }),
      onHub('hv:offer', async (d) => {
        if (!onRef.current || d.toSession !== sessionRef.current || !d.offer) return;
        const who = String(d.from || '');
        const pairId = String(d.pair || '');
        if (!who || !pairId.endsWith(`_${sessionRef.current}`)) return;
        closePeer(who);
        try {
          const { pc, flush } = await makePeer(who, pairId, false);
          await pc.setRemoteDescription(d.offer as RTCSessionDescriptionInit);
          const mic = streamRef.current?.getAudioTracks()[0] || null;
          pc.getTransceivers().forEach((t) => {
            if (t.receiver.track.kind !== 'audio' || t.currentDirection === 'stopped') return;
            try {
              t.direction = 'sendrecv';
            } catch {
              // stopped
            }
            if (mic) void t.sender.replaceTrack(mic);
          });
          flush();
          const ans = await pc.createAnswer();
          await pc.setLocalDescription(ans);
          await gathered(pc, 1500);
          const desc = pc.localDescription || ans;
          hubSend({ t: 'hv:answer', to: who, pair: pairId, answer: { type: desc.type, sdp: desc.sdp || '' } });
        } catch {
          closePeer(who);
        }
      }),
      onHub('hv:answer', async (d) => {
        const p = peers.current.get(String(d.from || ''));
        if (!p || p.pairId !== d.pair || !d.answer || p.pc.currentRemoteDescription) return;
        try {
          await p.pc.setRemoteDescription(d.answer as RTCSessionDescriptionInit);
          p.pending.splice(0).forEach((c) => p.pc.addIceCandidate(c).catch(() => {}));
        } catch {
          // ignore
        }
      }),
      onHub('hv:cand', (d) => {
        if (!onRef.current || !d.c) return;
        const pairId = String(d.pair || '');
        const p = peers.current.get(String(d.from || ''));
        const c = d.c as RTCIceCandidateInit;
        if (p && p.pairId === pairId) {
          if (p.pc.remoteDescription) p.pc.addIceCandidate(c).catch(() => {});
          else p.pending.push(c);
        } else {
          const list = early.current.get(pairId) || [];
          if (list.length < 40) list.push(c);
          early.current.set(pairId, list);
        }
      }),
    ];
    return () => offs.forEach((f) => f());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid]);

  /* مين يتكلم (حلقة حول وجهه)، وأصوات اللعبة تخف وقت الكلام */
  useEffect(() => {
    if (!on) return;
    const buf = new Uint8Array(512);
    const t = window.setInterval(() => {
      const next = new Set<string>();
      analysers.current.forEach((an, who) => {
        an.getByteTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i += 1) {
          const v = (buf[i] - 128) / 128;
          sum += v * v;
        }
        if (Math.sqrt(sum / buf.length) > 0.045) next.add(who);
      });
      if (mutedRef.current) next.delete(uid);
      if (deafRef.current) [...next].forEach((w) => w !== uid && next.delete(w));
      const talking = [...next].some((w) => w !== uid);
      setGameSoundDuck(talking ? 0.4 : 1);
      setMusicDuck(talking ? 0.3 : 1);
      setSpeaking((prev) => (prev.size === next.size && [...next].every((u) => prev.has(u)) ? prev : next));
    }, 160);
    return () => window.clearInterval(t);
  }, [on, uid]);

  const toggleMute = async () => {
    if (!streamRef.current) {
      // يعيد المحاولة بضغطة (الآيفون يحب يكون الطلب من ضغطة)
      const stream = await askMic();
      if (!stream) {
        setNote('الجوال رافض المايك: الإعدادات ← Safari (أو التطبيق) ← المايكروفون ← اسمح');
        return;
      }
      streamRef.current = stream;
      attach(uid, stream);
      const mic = stream.getAudioTracks()[0];
      peers.current.forEach((p) =>
        p.pc.getTransceivers().forEach((t) => {
          if (t.receiver.track.kind === 'audio' && t.currentDirection !== 'stopped') void t.sender.replaceTrack(mic);
        })
      );
      setListenOnly(false);
      setMuted(false);
      hubSend({ t: 'hv:mute', muted: false });
      setNote('المايك انفتح 🎙');
      return;
    }
    const next = !mutedRef.current;
    streamRef.current.getAudioTracks().forEach((t) => (t.enabled = !next));
    setMuted(next);
    hubSend({ t: 'hv:mute', muted: next });
  };
  const toggleDeaf = () => {
    const next = !deafRef.current;
    setDeaf(next);
    peers.current.forEach((p) => (p.audio.muted = next));
  };

  useEffect(() => {
    if (!note) return;
    const t = window.setTimeout(() => setNote(''), 4000);
    return () => window.clearTimeout(t);
  }, [note]);

  return { on, muted: muted || listenOnly, listenOnly, deaf, inside, speaking, toggleMute, toggleDeaf, note };
}
