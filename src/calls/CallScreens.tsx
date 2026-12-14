import React, { useEffect, useRef, useState } from 'react';
import {
  CameraRotate,
  MagicWand,
  Microphone,
  MicrophoneSlash,
  Phone,
  PhoneDisconnect,
  Ear,
  SpeakerHigh,
  VideoCamera,
  VideoCameraSlash,
} from '@phosphor-icons/react';
import { FaceCircle } from '../components/FaceCircle';
import { SheetPortal } from '../components/SheetPortal';
import type { ActiveCall, CallNetInfo } from './CallProvider';
import { CALL_FILTERS } from './videoFilter';
import { formatCallDuration } from './CallProvider';
import { applyCallRoute, resetCallRoute, type CallRoute, type RouteResult } from './audioRoute';
import { useMemberNames } from '../utils/memberNames';

const FONT: React.CSSProperties = { fontFamily: "'Tajawal', 'Cairo', sans-serif" };
const BG: React.CSSProperties = {
  ...FONT,
  background: 'radial-gradient(ellipse 120% 70% at 50% 18%, #3A2414 0%, #1A110B 55%, #0C0704 100%)',
};

/** Big face with a breathing gold ring. */
const BreathingFace: React.FC<{ uid: string; avatarKey: string; name: string; size?: number; calm?: boolean }> = ({
  uid,
  avatarKey,
  name,
  size = 148,
  calm,
}) => (
  <div className="relative flex items-center justify-center" style={{ width: size + 56, height: size + 56 }}>
    {!calm && (
      <>
        <span className="call-breath absolute inset-0 rounded-full border-2 border-[#D4AF37]/60" />
        <span className="call-breath call-breath-delay absolute inset-0 rounded-full border border-[#D4AF37]/35" />
      </>
    )}
    <span
      className="absolute rounded-full"
      style={{
        width: size + 10,
        height: size + 10,
        boxShadow: '0 0 0 3px #D4AF37, 0 0 38px rgba(212,175,55,0.45)',
      }}
    />
    <FaceCircle uid={uid} avatarKey={avatarKey} name={name} size={size} borderClass="border-[#D4AF37]" />
  </div>
);

const RoundBtn: React.FC<{
  onClick: () => void;
  label: string;
  tone?: 'red' | 'green' | 'glass' | 'on';
  size?: number;
  children: React.ReactNode;
}> = ({ onClick, label, tone = 'glass', size = 64, children }) => (
  <div className="flex flex-col items-center gap-1.5">
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      style={{ width: size, height: size }}
      className={`flex items-center justify-center rounded-full shadow-[0_8px_24px_rgba(0,0,0,0.45)] transition-transform active:scale-90 ${
        tone === 'red'
          ? 'bg-[#E5484D] text-white'
          : tone === 'green'
            ? 'bg-[#30A46C] text-white'
            : tone === 'on'
              ? 'bg-[#F3D98B] text-[#1A110B]'
              : 'border border-white/15 bg-white/10 text-[#F7EFE4] backdrop-blur-md'
      }`}
    >
      {children}
    </button>
    <span className="text-[12px] font-bold text-[#E8DAC6]">{label}</span>
  </div>
);

export const IncomingCallScreen: React.FC<{
  call: ActiveCall;
  uid: string;
  onAccept: () => void;
  onDecline: () => void;
}> = ({ call, uid, onAccept, onDecline }) => {
  // The live name by uid: a rename shows even on a ringing call.
  const peerName = useMemberNames().getFirstName(call.peerUid, call.peerName);
  return (
  <SheetPortal>
    <div
      dir="rtl"
      style={BG}
      className="chat-fade-in fixed inset-0 z-[120] flex flex-col items-center justify-between px-6 pt-[calc(env(safe-area-inset-top)+56px)] pb-[calc(env(safe-area-inset-bottom)+48px)] select-none"
    >
      <div className="flex flex-col items-center text-center">
        <BreathingFace uid={uid} avatarKey={call.peerAvatarKey} name={peerName} />
        <h2 className="mt-5 font-display text-[28px] font-extrabold text-[#F7EFE4]">{peerName}</h2>
        <p className="mt-1.5 flex items-center gap-1.5 text-[16px] font-bold text-[#D4AF37]">
          {call.type === 'video' ? (
            <VideoCamera weight="duotone" className="h-5 w-5" />
          ) : (
            <Phone weight="duotone" className="h-5 w-5" />
          )}
          {call.type === 'video' ? 'مكالمة فيديو…' : 'يتصل عليك…'}
        </p>
      </div>
      <div className="flex w-full max-w-xs items-center justify-between">
        <RoundBtn onClick={onDecline} label="رفض" tone="red" size={72}>
          <PhoneDisconnect weight="fill" className="h-8 w-8" />
        </RoundBtn>
        <RoundBtn onClick={onAccept} label="رد" tone="green" size={72}>
          {call.type === 'video' ? (
            <VideoCamera weight="fill" className="h-8 w-8" />
          ) : (
            <Phone weight="fill" className="h-8 w-8" />
          )}
        </RoundBtn>
      </div>
    </div>
  </SheetPortal>
  );
};

const useTicker = (on: boolean) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [on]);
  return now;
};

type SinkEl = HTMLMediaElement & { setSinkId?: (id: string) => Promise<void> };

export const InCallScreen: React.FC<{
  call: ActiveCall;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  net: CallNetInfo;
  muted: boolean;
  cameraOff: boolean;
  onToggleMute: () => void;
  onToggleCamera: () => void;
  onFlipCamera: () => void;
  /** Voice → video: 'asking' = I asked and wait, 'incoming' = he asked me. */
  videoAsk: 'idle' | 'asking' | 'incoming';
  onRequestVideo: () => void;
  onAnswerVideo: (yes: boolean) => void;
  filterId: string;
  onPickFilter: (id: string) => void;
  shape: { status: 'off' | 'loading' | 'on'; progress: number; strength: number };
  onShape: (on: boolean) => void;
  onShapeStrength: (n: number) => void;
  onEnd: () => void;
}> = ({ call, localStream, remoteStream, net, muted, cameraOff, onToggleMute, onToggleCamera, onFlipCamera, videoAsk, onRequestVideo, onAnswerVideo, filterId, onPickFilter, shape, onShape, onShapeStrength, onEnd }) => {
  const isVideo = call.type === 'video';
  const [showFilters, setShowFilters] = useState(false);
  const peerName = useMemberNames().getFirstName(call.peerUid, call.peerName);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const [route, setRoute] = useState<CallRoute>('loud');
  const [routeResult, setRouteResult] = useState<RouteResult>('loud');
  const now = useTicker(call.phase === 'active');

  useEffect(() => {
    const el = isVideo ? remoteVideoRef.current : remoteAudioRef.current;
    if (!el) return;
    if (el.srcObject !== remoteStream) el.srcObject = remoteStream;
    el.play().catch(() => {});
  }, [remoteStream, isVideo]);

  useEffect(() => {
    const el = localVideoRef.current;
    if (el && el.srcObject !== localStream) {
      el.srcObject = localStream;
      el.play().catch(() => {});
    }
  }, [localStream]);

  // Where the voice comes out: loudspeaker or earpiece (best effort per phone, see audioRoute.ts).
  useEffect(() => {
    const el = (isVideo ? remoteVideoRef.current : remoteAudioRef.current) as HTMLMediaElement | null;
    let alive = true;
    void applyCallRoute(el, route).then((r) => alive && setRouteResult(r));
    return () => {
      alive = false;
    };
  }, [route, isVideo, remoteStream]);

  // Call over: give the browser its own route back.
  useEffect(
    () => () => resetCallRoute(),
    []
  );

  /* Draggable local preview */
  const [pos, setPos] = useState<{ x: number; y: number }>({ x: 16, y: 96 });
  const dragRef = useRef<{ dx: number; dy: number } | null>(null);
  const onPreviewDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    dragRef.current = { dx: e.clientX - rect.left, dy: e.clientY - rect.top };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPreviewMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const w = e.currentTarget.offsetWidth;
    const h = e.currentTarget.offsetHeight;
    setPos({
      x: Math.min(Math.max(8, e.clientX - d.dx), window.innerWidth - w - 8),
      y: Math.min(Math.max(8, e.clientY - d.dy), window.innerHeight - h - 8),
    });
  };
  const onPreviewUp = () => {
    dragRef.current = null;
  };

  // Filter pictures: load them all as soon as the call screen opens (no lazy loading in the strip).
  const [thumbsReady, setThumbsReady] = useState<Set<string>>(new Set());
  const [applying, setApplying] = useState<string | null>(null);
  useEffect(() => {
    if (!isVideo) return;
    CALL_FILTERS.forEach((f) => {
      const img = new Image();
      img.onload = () => setThumbsReady((s) => new Set(s).add(f.id));
      img.src = `/filters/${f.id}.webp`;
    });
  }, [isVideo]);
  useEffect(() => {
    if (!applying) return;
    // The ring spins a moment (like Snapchat) while the filter goes on.
    const t = window.setTimeout(() => setApplying(null), 550);
    return () => window.clearTimeout(t);
  }, [applying]);

  const status =
    call.phase === 'ended'
      ? call.endNote || 'انتهت المكالمة'
      : call.phase === 'outgoing'
        ? 'يرن…'
        : call.phase === 'connecting'
          ? 'يتصل…'
          : net.lost
            ? `انقطع الاتصال عند ${call.peerName}…`
            : formatCallDuration((now - (call.connectedAt || now)) / 1000);

  // Small diagnostics line: ICE / connection state, then the route once connected.
  const netLine =
    call.phase === 'ended' || call.phase === 'incoming'
      ? ''
      : call.phase === 'active'
        ? net.route === 'relay'
          ? 'المسار: relay (عبر TURN)'
          : net.route === 'direct'
            ? 'المسار: مباشر'
            : ''
        : net.ice || net.conn
          ? `ice: ${net.ice || '—'} · conn: ${net.conn || '—'}${net.sent !== undefined ? ` · ↑${net.sent} ↓${net.got}` : ''}`
          : '';

  const hasRemoteVideo = isVideo && Boolean(remoteStream?.getVideoTracks().some((t) => t.readyState === 'live'));

  return (
    <SheetPortal>
      <div dir="rtl" style={BG} className="chat-fade-in fixed inset-0 z-[120] overflow-hidden select-none chat-no-callout">
        {isVideo ? (
          <video
            ref={remoteVideoRef}
            autoPlay
            playsInline
            className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-500 ${
              hasRemoteVideo && call.phase === 'active' ? 'opacity-100' : 'opacity-0'
            }`}
          />
        ) : (
          <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />
        )}

        {/* Face + name while not showing video */}
        <div
          className={`absolute inset-x-0 top-0 flex flex-col items-center px-6 pt-[calc(env(safe-area-inset-top)+48px)] text-center transition-opacity ${
            isVideo && hasRemoteVideo && call.phase === 'active' ? 'pointer-events-none opacity-0' : 'opacity-100'
          }`}
        >
          <BreathingFace
            uid={call.peerUid}
            avatarKey={call.peerAvatarKey}
            name={peerName}
            size={128}
            calm={call.phase === 'active' || call.phase === 'ended'}
          />
          <h2 className="mt-4 font-display text-[26px] font-extrabold text-[#F7EFE4]">{peerName}</h2>
          <p className="mt-1 text-[16px] font-bold tabular-nums text-[#D4AF37]">{status}</p>
          {netLine && (
            <p dir="ltr" className="mt-1 font-mono text-[10.5px] text-[#B9A590]/80">
              {netLine}
            </p>
          )}
        </div>

        {/* Compact top bar over video */}
        {isVideo && hasRemoteVideo && call.phase === 'active' && (
          <div className="absolute inset-x-0 top-0 bg-gradient-to-b from-black/60 to-transparent px-5 pb-8 pt-[calc(env(safe-area-inset-top)+14px)] text-center">
            <p className="text-[17px] font-extrabold text-white drop-shadow">{peerName}</p>
            <p className="text-[13px] font-bold tabular-nums text-[#F3D98B]">{status}</p>
          </div>
        )}

        {/* Local preview */}
        {isVideo && localStream && (
          <div
            onPointerDown={onPreviewDown}
            onPointerMove={onPreviewMove}
            onPointerUp={onPreviewUp}
            onPointerCancel={onPreviewUp}
            style={{ left: pos.x, top: `calc(env(safe-area-inset-top) + ${pos.y}px)`, touchAction: 'none' }}
            className="absolute z-10 h-[150px] w-[104px] overflow-hidden rounded-2xl border border-[#D4AF37]/50 bg-black shadow-[0_10px_30px_rgba(0,0,0,0.55)]"
          >
            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              className={`h-full w-full object-cover ${cameraOff ? 'opacity-0' : ''}`}
              style={{ transform: 'scaleX(-1)' }}
            />
            {cameraOff && (
              <div className="absolute inset-0 flex items-center justify-center">
                <VideoCameraSlash weight="duotone" className="h-7 w-7 text-[#D4AF37]" />
              </div>
            )}
          </div>
        )}

        {/* Controls */}
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 via-black/30 to-transparent px-4 pb-[calc(env(safe-area-inset-bottom)+28px)] pt-12">
          {isVideo && showFilters && (
            <>
            {shape.status === 'on' && (
              <div className="mx-auto mb-3 flex max-w-xs items-center gap-3 rounded-full bg-black/45 px-4 py-2" dir="rtl">
                <span className="text-[12px] font-bold text-[#F3D98B]">تجميل</span>
                <input
                  type="range"
                  min={0.2}
                  max={1}
                  step={0.05}
                  value={shape.strength}
                  onChange={(e) => onShapeStrength(Number(e.target.value))}
                  className="flex-1 accent-[#D4AF37]"
                  aria-label="قوة التجميل"
                />
              </div>
            )}
            <div className="mb-4 flex gap-3 overflow-x-auto px-1 pb-1" dir="rtl" style={{ scrollbarWidth: 'none' }}>
              <button type="button" onClick={() => onShape(shape.status === 'off')} className="flex shrink-0 flex-col items-center gap-1">
                <span className="relative block h-12 w-12">
                  <span
                    className={`absolute inset-0 flex items-center justify-center rounded-full border-2 transition ${shape.status === 'on' ? 'scale-110 border-[#F3D98B]' : 'border-white/40'}`}
                    style={{ background: 'radial-gradient(circle at 35% 30%, #fff, #F6C9D6 55%, #B86A86)' }}
                  >
                    <MagicWand weight="fill" className="h-5 w-5 text-[#7A2A48]" />
                  </span>
                  {shape.status === 'loading' && (
                    <svg viewBox="0 0 48 48" className="absolute -inset-1 h-14 w-14 -rotate-90">
                      <circle cx="24" cy="24" r="22" fill="none" stroke="rgba(255,255,255,0.2)" strokeWidth="3" />
                      <circle cx="24" cy="24" r="22" fill="none" stroke="#F3D98B" strokeWidth="3" strokeLinecap="round" strokeDasharray={`${Math.max(4, shape.progress * 138)} 138`} />
                    </svg>
                  )}
                </span>
                <span className={`text-[11px] font-bold ${shape.status === 'on' ? 'text-[#F3D98B]' : 'text-white/80'}`}>
                  {shape.status === 'loading' ? `${Math.round(shape.progress * 100)}٪` : 'تجميل'}
                </span>
              </button>
              {CALL_FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => {
                    if (f.id !== filterId) setApplying(f.id);
                    onPickFilter(f.id);
                  }}
                  className="flex shrink-0 flex-col items-center gap-1"
                >
                  <span className="relative block h-12 w-12">
                    <span
                      className={`absolute inset-0 overflow-hidden rounded-full border-2 transition ${filterId === f.id ? 'scale-110 border-[#F3D98B]' : 'border-white/40'}`}
                      style={{ background: f.swatch }}
                    >
                      <img
                        src={`/filters/${f.id}.webp`}
                        alt=""
                        draggable={false}
                        className={`h-full w-full object-cover transition-opacity duration-200 ${thumbsReady.has(f.id) ? 'opacity-100' : 'opacity-0'}`}
                        onLoad={() => setThumbsReady((s) => (s.has(f.id) ? s : new Set(s).add(f.id)))}
                      />
                    </span>
                    {(applying === f.id || !thumbsReady.has(f.id)) && (
                      <svg viewBox="0 0 48 48" className="pointer-events-none absolute -inset-1 h-14 w-14 animate-spin" style={{ animationDuration: '0.8s' }}>
                        <circle cx="24" cy="24" r="22" fill="none" stroke="rgba(255,255,255,0.18)" strokeWidth="3" />
                        <circle cx="24" cy="24" r="22" fill="none" stroke="#F3D98B" strokeWidth="3" strokeLinecap="round" strokeDasharray="34 138" />
                      </svg>
                    )}
                  </span>
                  <span className={`text-[11px] font-bold ${filterId === f.id ? 'text-[#F3D98B]' : 'text-white/80'}`}>{f.name}</span>
                </button>
              ))}
            </div>
            </>
          )}
          {videoAsk === 'incoming' && (
            <div className="mx-auto mb-4 max-w-sm rounded-2xl border border-[#D4AF37]/40 bg-black/55 p-3 text-center backdrop-blur-md">
              <p className="text-sm font-extrabold text-[#F7EFE4]">
                <VideoCamera weight="fill" className="ml-1 inline h-4 w-4 text-[#F3D98B]" />
                {peerName} يبي يحوّلها فيديو
              </p>
              <div className="mt-2.5 flex gap-2">
                <button type="button" onClick={() => onAnswerVideo(true)} className="flex-1 rounded-full bg-[#2E8B57] py-2 text-sm font-extrabold text-white active:opacity-80">
                  قبول
                </button>
                <button type="button" onClick={() => onAnswerVideo(false)} className="flex-1 rounded-full bg-white/15 py-2 text-sm font-extrabold text-white active:opacity-80">
                  لا، صوت بس
                </button>
              </div>
            </div>
          )}
          <div className="mx-auto flex max-w-sm flex-wrap items-start justify-center gap-x-5 gap-y-4">
            <RoundBtn onClick={onToggleMute} label={muted ? 'مكتوم' : 'المايك'} tone={muted ? 'on' : 'glass'} size={58}>
              {muted ? <MicrophoneSlash weight="duotone" className="h-6 w-6" /> : <Microphone weight="duotone" className="h-6 w-6" />}
            </RoundBtn>
            <RoundBtn onClick={() => setRoute('loud')} label="خارجي" tone={route === 'loud' ? 'on' : 'glass'} size={58}>
              <SpeakerHigh weight="duotone" className="h-6 w-6" />
            </RoundBtn>
            <RoundBtn onClick={() => setRoute('ear')} label="أذن (هادي)" tone={route === 'ear' ? 'on' : 'glass'} size={58}>
              <Ear weight="duotone" className="h-6 w-6" />
            </RoundBtn>
            {!isVideo && call.phase === 'active' && (
              <RoundBtn onClick={onRequestVideo} label={videoAsk === 'asking' ? 'إلغاء' : 'فيديو'} tone={videoAsk === 'asking' ? 'on' : 'glass'} size={58}>
                {videoAsk === 'asking' ? (
                  <span className="h-6 w-6 animate-spin rounded-full border-2 border-current border-t-transparent" />
                ) : (
                  <VideoCamera weight="duotone" className="h-6 w-6" />
                )}
              </RoundBtn>
            )}
            {isVideo && (
              <>
                <RoundBtn onClick={onToggleCamera} label="الكاميرا" tone={cameraOff ? 'on' : 'glass'} size={58}>
                  {cameraOff ? (
                    <VideoCameraSlash weight="duotone" className="h-6 w-6" />
                  ) : (
                    <VideoCamera weight="duotone" className="h-6 w-6" />
                  )}
                </RoundBtn>
                <RoundBtn onClick={onFlipCamera} label="اقلب" size={58}>
                  <CameraRotate weight="duotone" className="h-6 w-6" />
                </RoundBtn>
                <RoundBtn onClick={() => setShowFilters((v) => !v)} label="فلاتر" tone={showFilters || filterId !== 'none' || shape.status === 'on' ? 'on' : 'glass'} size={58}>
                  <MagicWand weight="duotone" className="h-6 w-6" />
                </RoundBtn>
              </>
            )}
            <RoundBtn onClick={onEnd} label="سكّر" tone="red" size={58}>
              <PhoneDisconnect weight="fill" className="h-6 w-6" />
            </RoundBtn>
          </div>
          {route === 'ear' && routeResult === 'quieter' && (
            <p className="mx-auto mt-3 max-w-xs text-center text-[11.5px] font-bold text-[#E8DAC6]/80">
              جوالك ما يخلّي المتصفح يحوّل لسماعة الأذن، فنزّلنا الصوت بس.
            </p>
          )}
        </div>
      </div>
    </SheetPortal>
  );
};
