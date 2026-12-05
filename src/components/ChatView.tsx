import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  arrayUnion,
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  ArrowRight,
  ArrowUUpLeft,
  Checks,
  FileText,
  FilmStrip,
  Image as ImageIcon,
  MapPin,
  Microphone,
  PaperPlaneTilt,
  Pause,
  Play,
  Plus,
  Smiley,
  X,
} from '@phosphor-icons/react';
import { db, handleFirestoreError, OperationType } from '../firebaseConfig';
import {
  ChatMessage,
  ChatMessageType,
  Member,
  PrivateThread,
  STICKER_OPTIONS,
  TypingIndicator,
  VALIDATION_LIMITS,
  getStatusMeta,
} from '../types/diwaniya';
import { formatTimeArabic } from '../utils/arabicTime';
import {
  blobToDataUrl,
  compressImageToDataUrl,
  createSafeId,
  fetchMediaDataUrl,
  fetchVoiceBlobUrl,
  uploadChunkedVoiceAsset,
  uploadMediaAsset,
} from '../utils/media';
import { CharacterAvatar } from './CharacterAvatar';
import { StatusPhosphorIcon, StickerPhosphorIcon } from './DiwaniyaIcons';

interface ChatViewProps {
  currentUid: string;
  currentName: string;
  currentAvatarKey: string;
  isGuest: boolean;
  members: Member[];
  initialPrivateTarget: Member | null;
  forceGroupNonce?: number;
  onClearInitialTarget: () => void;
}

const ChatImageBubble: React.FC<{ mediaId: string }> = ({ mediaId }) => {
  const [src, setSrc] = useState<string | null>(null);
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    let active = true;
    fetchMediaDataUrl(mediaId)
      .then((url) => {
        if (active) setSrc(url);
      })
      .catch(() => {
        if (active) setSrc(null);
      });
    return () => {
      active = false;
    };
  }, [mediaId]);

  if (!src) {
    return (
      <div className="h-36 w-48 animate-pulse rounded-xl bg-[#2A1B12]" />
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setZoomed(true)}
        className="block overflow-hidden rounded-xl border border-[#D4AF37]/25"
      >
        <img
          src={src}
          alt="صورة مرسلة"
          decoding="async"
          referrerPolicy="no-referrer"
          className="max-h-56 w-auto object-cover"
        />
      </button>
      {zoomed && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
          onClick={() => setZoomed(false)}
        >
          <img
            src={src}
            alt="معاينة الصورة"
            decoding="async"
            referrerPolicy="no-referrer"
            className="max-h-[85vh] max-w-full rounded-2xl object-contain"
          />
        </div>
      )}
    </>
  );
};

const formatClockSec = (s: number) => {
  const safe = Math.max(0, Math.floor(s || 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
};

const VoiceWaveformPlayer: React.FC<{
  mediaId: string;
  durationSec: number;
  voiceMimeType?: string;
  waveform: number[];
  isOwn: boolean;
}> = ({ mediaId, durationSec, voiceMimeType, isOwn }) => {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [audioDuration, setAudioDuration] = useState(durationSec || 0);
  const [loadingAudio, setLoadingAudio] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const pendingPlayRef = useRef(false);

  const effectiveDuration =
    audioDuration > 0 && Number.isFinite(audioDuration)
      ? audioDuration
      : Math.max(1, durationSec || 1);
  const progressPct = Math.min(100, Math.max(0, (currentTime / effectiveDuration) * 100));

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
      }
    };
  }, []);

  useEffect(() => {
    if (blobUrl && pendingPlayRef.current && audioRef.current) {
      pendingPlayRef.current = false;
      audioRef.current
        .play()
        .then(() => setPlaying(true))
        .catch(() => setPlaying(false));
    }
  }, [blobUrl]);

  const togglePlay = async () => {
    if (playing && audioRef.current) {
      audioRef.current.pause();
      setPlaying(false);
      return;
    }

    if (!blobUrl) {
      setLoadingAudio(true);
      setLoadFailed(false);
      try {
        const url = await fetchVoiceBlobUrl(mediaId, voiceMimeType);
        if (!url) {
          setLoadFailed(true);
          return;
        }
        pendingPlayRef.current = true;
        setBlobUrl(url);
      } catch {
        setLoadFailed(true);
      } finally {
        setLoadingAudio(false);
      }
      return;
    }

    if (audioRef.current) {
      try {
        await audioRef.current.play();
        setPlaying(true);
      } catch {
        setPlaying(false);
      }
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nextTime = Number(e.target.value);
    setCurrentTime(nextTime);
    if (audioRef.current && Number.isFinite(nextTime)) {
      audioRef.current.currentTime = nextTime;
    }
  };

  return (
    <div className="flex items-center gap-2.5 min-w-[215px] sm:min-w-[250px]">
      <audio
        ref={audioRef}
        src={blobUrl ?? undefined}
        preload="metadata"
        className="hidden"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (d && Number.isFinite(d) && d > 0) {
            setAudioDuration(d);
          }
        }}
        onTimeUpdate={(e) => {
          setCurrentTime(e.currentTarget.currentTime);
        }}
        onEnded={() => {
          setPlaying(false);
          setCurrentTime(0);
        }}
        onPause={() => setPlaying(false)}
        onPlay={() => setPlaying(true)}
      />

      <button
        type="button"
        onClick={togglePlay}
        disabled={loadingAudio}
        aria-label={playing ? 'إيقاف الصوت' : 'تشغيل الرسالة الصوتية'}
        className={`h-10 w-10 shrink-0 rounded-full flex items-center justify-center transition-colors ${
          isOwn
            ? 'bg-[#1A110B]/25 text-[#1A110B] hover:bg-[#1A110B]/35'
            : 'bg-[#D4AF37] text-[#1A110B] hover:bg-[#F3D98B]'
        } disabled:opacity-60`}
      >
        {loadingAudio ? (
          <span className="h-4 w-4 rounded-full border-2 border-current border-t-transparent animate-spin" />
        ) : playing ? (
          <Pause weight="duotone" className="h-4 w-4" />
        ) : (
          <Play weight="duotone" className="h-4 w-4 mr-0.5" />
        )}
      </button>

      <div className="flex-1 min-w-0 space-y-1.5">
        <div className="relative flex h-4 items-center">
          <div
            className={`h-1.5 w-full overflow-hidden rounded-full ${
              isOwn ? 'bg-[#1A110B]/25' : 'bg-[#B9A590]/30'
            }`}
          >
            <div
              style={{ width: `${progressPct}%` }}
              className={`h-full rounded-full transition-[width] duration-100 ${
                isOwn ? 'bg-[#1A110B]' : 'bg-[#D4AF37]'
              }`}
            />
          </div>
          <input
            type="range"
            min={0}
            max={effectiveDuration}
            step={0.1}
            value={Math.min(currentTime, effectiveDuration)}
            onChange={handleSeek}
            disabled={!blobUrl}
            aria-label="شريط تقدم الرسالة الصوتية"
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-default"
          />
        </div>

        <div
          className={`flex items-center justify-between text-[10px] font-bold tabular-nums ${
            isOwn ? 'text-[#1A110B]/80' : 'text-[#B9A590]'
          }`}
        >
          <span>
            {playing || currentTime > 0
              ? `${formatClockSec(currentTime)} / ${formatClockSec(effectiveDuration)}`
              : formatClockSec(effectiveDuration)}
          </span>
          {loadFailed && <span className="text-red-300">تعذر التحميل</span>}
        </div>
      </div>
    </div>
  );
};

export const ChatView: React.FC<ChatViewProps> = ({
  currentUid,
  currentName,
  currentAvatarKey,
  isGuest,
  members,
  initialPrivateTarget,
  forceGroupNonce = 0,
  onClearInitialTarget,
}) => {
  const [mode, setMode] = useState<'group' | 'private'>('group');
  const [activePeer, setActivePeer] = useState<Member | null>(initialPrivateTarget);
  const [groupMessages, setGroupMessages] = useState<ChatMessage[]>([]);
  const [privateThreads, setPrivateThreads] = useState<PrivateThread[]>([]);
  const [privateMessages, setPrivateMessages] = useState<ChatMessage[]>([]);
  const [typingList, setTypingList] = useState<TypingIndicator[]>([]);

  const [draftText, setDraftText] = useState('');
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [showEmoji, setShowEmoji] = useState(false);
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [sending, setSending] = useState(false);
  const [errorNote, setErrorNote] = useState('');

  // Voice recording state
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordStartRef = useRef<number>(0);
  const recordTimerRef = useRef<number | null>(null);
  const cancelledRef = useRef<boolean>(false);

  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const lastTypingSentRef = useRef<number>(0);
  const typingClearTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (initialPrivateTarget && !isGuest) {
      setMode('private');
      setActivePeer(initialPrivateTarget);
      onClearInitialTarget();
    }
  }, [initialPrivateTarget, isGuest, onClearInitialTarget]);

  useEffect(() => {
    if (forceGroupNonce > 0) {
      setMode('group');
      setActivePeer(null);
    }
  }, [forceGroupNonce]);

  const activeThreadId = useMemo(() => {
    if (mode === 'group') return 'group';
    if (!activePeer) return null;
    return [currentUid, activePeer.uid].sort().join('_');
  }, [mode, activePeer, currentUid]);

  // Listen to Group Messages
  useEffect(() => {
    const q = query(
      collection(db, 'groupMessages'),
      orderBy('createdAt', 'desc'),
      limit(60)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<ChatMessage, 'id'>) }))
          .reverse();
        setGroupMessages(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'groupMessages')
    );
    return unsub;
  }, []);

  // Listen to Private Threads (Approved Members only)
  useEffect(() => {
    if (isGuest) return;
    const q = query(
      collection(db, 'privateThreads'),
      where('participants', 'array-contains', currentUid),
      limit(30)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<PrivateThread, 'id'>),
        }));
        setPrivateThreads(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'privateThreads')
    );
    return unsub;
  }, [currentUid, isGuest]);

  // Listen to Active Private Thread Messages
  useEffect(() => {
    if (isGuest || mode !== 'private' || !activeThreadId) {
      setPrivateMessages([]);
      return;
    }
    const threadExists = privateThreads.some((t) => t.id === activeThreadId);
    if (!threadExists) {
      setPrivateMessages([]);
      return;
    }
    const path = `privateThreads/${activeThreadId}/messages`;
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(60));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<ChatMessage, 'id'>) }))
          .reverse();
        setPrivateMessages(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, path)
    );
    return unsub;
  }, [isGuest, mode, activeThreadId, privateThreads]);

  // Listen to Typing Indicators
  useEffect(() => {
    const q = query(collection(db, 'typingIndicators'), limit(20));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const now = Date.now();
        const active = snap.docs
          .map((d) => d.data() as TypingIndicator)
          .filter((t) => {
            if (!t.isTyping || t.uid === currentUid) return false;
            const updatedMs = t.updatedAt ? t.updatedAt.toMillis() : now;
            return now - updatedMs < 8000;
          });
        setTypingList(active);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'typingIndicators')
    );
    return unsub;
  }, [currentUid]);

  const displayedMessages = mode === 'group' ? groupMessages : privateMessages;

  // Scroll to bottom on new messages
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [displayedMessages.length, mode, activeThreadId]);

  // Mark incoming messages as read (throttled per unread message)
  useEffect(() => {
    if (!activeThreadId || displayedMessages.length === 0) return;
    const unread = displayedMessages
      .filter((m) => m.senderUid !== currentUid && !(m.readBy || []).includes(currentUid))
      .slice(-5);
    unread.forEach((m) => {
      const path =
        mode === 'group'
          ? `groupMessages/${m.id}`
          : `privateThreads/${activeThreadId}/messages/${m.id}`;
      updateDoc(doc(db, path), {
        readBy: arrayUnion(currentUid),
      }).catch(() => {
        // Ignore read receipt race quietly
      });
    });
  }, [displayedMessages, activeThreadId, currentUid, mode]);

  const updateTyping = (isTyping: boolean) => {
    if (!activeThreadId) return;
    const now = Date.now();
    if (isTyping && now - lastTypingSentRef.current < 1300) return;
    lastTypingSentRef.current = now;
    setDoc(doc(db, 'typingIndicators', currentUid), {
      uid: currentUid,
      name: currentName,
      targetId: activeThreadId,
      isTyping,
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  };

  const handleTextChange = (val: string) => {
    setDraftText(val);
    if (val.trim().length > 0) {
      updateTyping(true);
      if (typingClearTimerRef.current) window.clearTimeout(typingClearTimerRef.current);
      typingClearTimerRef.current = window.setTimeout(() => updateTyping(false), 3200);
    } else {
      updateTyping(false);
    }
  };

  const getPreviewLabel = (
    msgType: ChatMessageType,
    textVal: string,
    fileNameVal?: string
  ) => {
    switch (msgType) {
      case 'image':
        return 'صورة';
      case 'voice':
        return 'رسالة صوتية';
      case 'video':
        return 'مقطع فيديو';
      case 'file':
        return fileNameVal || 'ملف';
      case 'location':
        return 'موقع';
      case 'sticker':
        return 'ملصق';
      default:
        return textVal.slice(0, 120);
    }
  };

  const sendMessagePayload = async (payload: {
    type: ChatMessageType;
    text: string;
    mediaId: string;
    voiceDurationSec: number;
    voiceMimeType?: string;
    videoDurationSec?: number;
    fileName?: string;
    waveform: number[];
  }) => {
    if (!activeThreadId) return;
    setSending(true);
    setErrorNote('');
    updateTyping(false);

    const replyFields = replyTo
      ? {
          replyToId: replyTo.id,
          replyToName: replyTo.senderName.slice(0, 60),
          replyToPreview: getPreviewLabel(
            replyTo.type,
            replyTo.text,
            replyTo.fileName
          ).slice(0, 120),
        }
      : {
          replyToId: '',
          replyToName: '',
          replyToPreview: '',
        };

    const extraFields: Record<string, unknown> = {};
    if (payload.voiceMimeType) {
      extraFields.voiceMimeType = payload.voiceMimeType.slice(0, 64);
    }
    if (typeof payload.videoDurationSec === 'number') {
      extraFields.videoDurationSec = payload.videoDurationSec;
    }
    if (payload.fileName) {
      extraFields.fileName = payload.fileName.slice(0, 120);
    }

    try {
      if (mode === 'group') {
        const msgId = createSafeId('gm');
        await setDoc(doc(db, 'groupMessages', msgId), {
          senderUid: currentUid,
          senderName: currentName.slice(0, VALIDATION_LIMITS.NAME_MAX),
          senderAvatarKey: currentAvatarKey.slice(0, 128),
          isGuest,
          type: payload.type,
          text: payload.text.slice(0, VALIDATION_LIMITS.MESSAGE_MAX),
          mediaId: payload.mediaId,
          voiceDurationSec: payload.voiceDurationSec,
          ...extraFields,
          waveform: payload.waveform.slice(0, 40),
          ...replyFields,
          readBy: [currentUid],
          createdAt: serverTimestamp(),
        });
      } else if (activePeer) {
        const preview = getPreviewLabel(
          payload.type,
          payload.text,
          payload.fileName
        ).slice(0, 150);
        await setDoc(doc(db, 'privateThreads', activeThreadId), {
          participants: [currentUid, activePeer.uid].sort(),
          lastMessageText: preview,
          lastSenderUid: currentUid,
          lastMessageAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        const msgId = createSafeId('pm');
        await setDoc(doc(db, `privateThreads/${activeThreadId}/messages`, msgId), {
          senderUid: currentUid,
          senderName: currentName.slice(0, VALIDATION_LIMITS.NAME_MAX),
          type: payload.type,
          text: payload.text.slice(0, VALIDATION_LIMITS.MESSAGE_MAX),
          mediaId: payload.mediaId,
          voiceDurationSec: payload.voiceDurationSec,
          ...extraFields,
          waveform: payload.waveform.slice(0, 40),
          ...replyFields,
          readBy: [currentUid],
          createdAt: serverTimestamp(),
        });
      }
      setReplyTo(null);
      setShowEmoji(false);
      setShowAttachMenu(false);
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.CREATE,
        mode === 'group' ? 'groupMessages' : `privateThreads/${activeThreadId}`
      );
    } finally {
      setSending(false);
    }
  };

  const handleSendText = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = draftText.trim();
    if (!clean || sending) return;
    setDraftText('');
    await sendMessagePayload({
      type: 'text',
      text: clean,
      mediaId: '',
      voiceDurationSec: 0,
      waveform: [],
    });
  };

  const handleSendSticker = async (sticker: string) => {
    if (sending) return;
    await sendMessagePayload({
      type: 'sticker',
      text: sticker,
      mediaId: '',
      voiceDurationSec: 0,
      waveform: [],
    });
  };

  const handleSendLocationPin = async () => {
    if (sending) return;
    await sendMessagePayload({
      type: 'location',
      text: 'موقع',
      mediaId: '',
      voiceDurationSec: 0,
      waveform: [],
    });
  };

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSending(true);
    setErrorNote('');
    try {
      const { dataUrl, mimeType } = await compressImageToDataUrl(file, 900, 0.78);
      const mediaId = await uploadMediaAsset({
        ownerUid: currentUid,
        kind: 'chat_image',
        mimeType,
        dataUrl,
      });
      await sendMessagePayload({
        type: 'image',
        text: '',
        mediaId,
        voiceDurationSec: 0,
        waveform: [],
      });
    } catch (err) {
      setErrorNote(err instanceof Error ? err.message : 'ما قدرنا نرسل الصورة');
    } finally {
      setSending(false);
      e.target.value = '';
    }
  };

  const handleVideoPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSending(true);
    setErrorNote('');
    try {
      const dataUrl = await blobToDataUrl(file);
      if (dataUrl.length > VALIDATION_LIMITS.MEDIA_DATA_URL_MAX) {
        setErrorNote('حجم المقطع كبير، اختر فيديو أقصر أو أصغر.');
        setSending(false);
        return;
      }
      const durationSec = await new Promise<number>((resolve) => {
        const videoEl = document.createElement('video');
        videoEl.preload = 'metadata';
        videoEl.onloadedmetadata = () => {
          resolve(Math.max(1, Math.round(videoEl.duration || 5)));
        };
        videoEl.onerror = () => resolve(5);
        videoEl.src = dataUrl;
      });
      const mediaId = await uploadMediaAsset({
        ownerUid: currentUid,
        kind: 'chat_video',
        mimeType: file.type || 'video/mp4',
        dataUrl,
      });
      await sendMessagePayload({
        type: 'video',
        text: '',
        mediaId,
        voiceDurationSec: 0,
        videoDurationSec: durationSec,
        waveform: [],
      });
    } catch (err) {
      setErrorNote(err instanceof Error ? err.message : 'ما قدرنا نرسل الفيديو');
    } finally {
      setSending(false);
      e.target.value = '';
    }
  };

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSending(true);
    setErrorNote('');
    try {
      const dataUrl = await blobToDataUrl(file);
      let mediaId = '';
      if (dataUrl.length <= VALIDATION_LIMITS.MEDIA_DATA_URL_MAX) {
        mediaId = await uploadMediaAsset({
          ownerUid: currentUid,
          kind: 'chat_file',
          mimeType: file.type || 'application/octet-stream',
          dataUrl,
        });
      }
      await sendMessagePayload({
        type: 'file',
        text: file.name.slice(0, 120),
        mediaId,
        voiceDurationSec: 0,
        fileName: file.name.slice(0, 120),
        waveform: [],
      });
    } catch (err) {
      setErrorNote(err instanceof Error ? err.message : 'ما قدرنا نرسل الملف');
    } finally {
      setSending(false);
      e.target.value = '';
    }
  };

  // Hold-to-record Voice Note (48kHz, Opus 64kbps / AAC 96kbps, chunked lossless storage up to 3 mins)
  const startVoiceRecording = async () => {
    if (recording || sending) return;
    setErrorNote('');
    cancelledRef.current = false;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
          sampleRate: 48000,
        },
      });

      let chosenMime = '';
      let chosenBitrate = 64000;
      if (
        typeof MediaRecorder !== 'undefined' &&
        typeof MediaRecorder.isTypeSupported === 'function'
      ) {
        // Prefer AAC (audio/mp4): it plays on every iPhone and Android,
        // whereas WebM/Opus recordings don't play in Safari on older iOS.
        if (MediaRecorder.isTypeSupported('audio/mp4;codecs=mp4a.40.2')) {
          chosenMime = 'audio/mp4;codecs=mp4a.40.2';
          chosenBitrate = 96000;
        } else if (MediaRecorder.isTypeSupported('audio/mp4')) {
          chosenMime = 'audio/mp4';
          chosenBitrate = 96000;
        } else if (MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) {
          chosenMime = 'audio/webm;codecs=opus';
          chosenBitrate = 64000;
        }
      }

      const recorder = chosenMime
        ? new MediaRecorder(stream, {
            mimeType: chosenMime,
            audioBitsPerSecond: chosenBitrate,
          })
        : new MediaRecorder(stream);

      recordChunksRef.current = [];
      recordStartRef.current = Date.now();
      setRecordSeconds(0);
      setRecording(true);

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        if (recordTimerRef.current) {
          window.clearInterval(recordTimerRef.current);
          recordTimerRef.current = null;
        }
        const durationSec = Math.min(
          VALIDATION_LIMITS.VOICE_MAX_SECONDS,
          Math.max(1, Math.round((Date.now() - recordStartRef.current) / 1000))
        );
        setRecording(false);
        setRecordSeconds(0);

        if (cancelledRef.current || durationSec < 1 || recordChunksRef.current.length === 0) {
          return;
        }

        const mimeType = recorder.mimeType || chosenMime || 'audio/webm';
        const blob = new Blob(recordChunksRef.current, { type: mimeType });
        try {
          setSending(true);
          const mediaId = await uploadChunkedVoiceAsset({
            ownerUid: currentUid,
            mimeType,
            blob,
          });
          await sendMessagePayload({
            type: 'voice',
            text: '',
            mediaId,
            voiceDurationSec: durationSec,
            voiceMimeType: mimeType,
            waveform: [],
          });
        } catch (err) {
          setErrorNote(err instanceof Error ? err.message : 'تعذر إرسال الرسالة الصوتية');
          setSending(false);
        }
      };

      recorder.start(250);
      mediaRecorderRef.current = recorder;
      recordTimerRef.current = window.setInterval(() => {
        const secs = Math.floor((Date.now() - recordStartRef.current) / 1000);
        setRecordSeconds(secs);
        if (
          secs >= VALIDATION_LIMITS.VOICE_MAX_SECONDS &&
          mediaRecorderRef.current?.state === 'recording'
        ) {
          mediaRecorderRef.current.stop();
        }
      }, 300);
    } catch {
      setErrorNote('يرجى السماح بالوصول إلى الميكروفون لتسجيل رسالة صوتية.');
      setRecording(false);
    }
  };

  const stopVoiceRecording = (cancel = false) => {
    cancelledRef.current = cancel;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      mediaRecorderRef.current.stop();
    }
  };

  const activeTypers = typingList.filter((t) => t.targetId === activeThreadId);
  const approvedPeers = members.filter(
    (m) => m.approvalStatus === 'approved' && m.uid !== currentUid
  );

  return (
    <div className="flex flex-col h-[calc(100dvh-5.75rem)] rounded-3xl border border-[#D4AF37]/30 bg-[#1B110A] overflow-hidden shadow-2xl">
      {/* Top Chat Mode Switcher */}
      <div className="border-b border-[#D4AF37]/20 bg-[#140C07] px-4 py-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 rounded-xl bg-[#1E130C] p-1 border border-[#D4AF37]/15">
          <button
            type="button"
            onClick={() => {
              setMode('group');
              setActivePeer(null);
            }}
            className={`min-h-[40px] rounded-lg px-3.5 text-xs font-bold transition-colors whitespace-nowrap ${
              mode === 'group'
                ? 'bg-[#8B1E1E] text-[#FFF8EB]'
                : 'text-[#B9A590] hover:text-white'
            }`}
          >
            السوالف
          </button>
          {!isGuest && (
            <button
              type="button"
              onClick={() => setMode('private')}
              className={`min-h-[40px] rounded-lg px-3.5 text-xs font-bold transition-colors whitespace-nowrap ${
                mode === 'private'
                  ? 'bg-[#8B1E1E] text-[#FFF8EB]'
                  : 'text-[#B9A590] hover:text-white'
              }`}
            >
              الرسائل الخاصة
            </button>
          )}
        </div>

        {mode === 'private' && activePeer && (
          <button
            type="button"
            onClick={() => setActivePeer(null)}
            className="min-h-[40px] inline-flex items-center gap-1.5 text-xs font-bold text-[#F3D98B]"
          >
            <ArrowRight weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
            <span>السوالف الخاصة</span>
          </button>
        )}
      </div>

      {/* Private Chat Member Selector */}
      {mode === 'private' && !activePeer ? (
        <div className="flex-1 overflow-y-auto p-4 space-y-2">
          <p className="text-xs font-semibold text-[#B9A590] mb-3">
            اختر واحد من الربع تسولف معه خاص
          </p>
          {approvedPeers.map((peer) => {
            const tid = [currentUid, peer.uid].sort().join('_');
            const thread = privateThreads.find((t) => t.id === tid);
            return (
              <button
                key={peer.uid}
                type="button"
                onClick={() => setActivePeer(peer)}
                className="w-full min-h-[64px] flex items-center justify-between gap-3 rounded-2xl border border-[#D4AF37]/15 bg-[#1E130C] px-4 py-3 text-right hover:border-[#D4AF37]/45 transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <CharacterAvatar
                    avatarKey={peer.avatarKey}
                    name={peer.displayName}
                    offline={peer.presence !== 'online'}
                    sizeClass="h-12 w-12"
                  />
                  <div className="min-w-0">
                    <p className="font-bold text-sm text-[#F7EFE4] truncate">
                      {peer.displayName}
                    </p>
                    <p className="flex items-center gap-1 text-xs text-[#B9A590] truncate">
                      {thread?.lastMessageText ? (
                        <span className="truncate">{thread.lastMessageText}</span>
                      ) : (
                        <>
                          <StatusPhosphorIcon
                            status={peer.statusLocation}
                            className="h-3.5 w-3.5 shrink-0"
                          />
                          <span className="truncate">
                            {getStatusMeta(peer.statusLocation).label} · اضغط للمراسلة
                          </span>
                        </>
                      )}
                    </p>
                  </div>
                </div>
                <span className="text-[11px] text-[#D4AF37] whitespace-nowrap">
                  {thread?.lastMessageAt ? formatTimeArabic(thread.lastMessageAt) : 'جديد'}
                </span>
              </button>
            );
          })}
          {approvedPeers.length === 0 && (
            <p className="py-10 text-center text-sm text-[#8E7963]">
              ما فيه أعضاء ثانين بالديوانية للحين.
            </p>
          )}
        </div>
      ) : (
        <>
          {/* Active Private Header */}
          {mode === 'private' && activePeer && (
            <div className="flex items-center gap-3 border-b border-[#D4AF37]/15 bg-[#1E130C]/70 px-4 py-2.5">
              <CharacterAvatar
                avatarKey={activePeer.avatarKey}
                name={activePeer.displayName}
                offline={activePeer.presence !== 'online'}
                sizeClass="h-10 w-10"
              />
              <div>
                <p className="text-sm font-bold text-[#F7EFE4]">
                  {activePeer.displayName}
                </p>
                <p className="flex items-center gap-1 text-[11px] text-[#B9A590]">
                  {activePeer.presence === 'online' ? (
                    <span>متواجد الحين</span>
                  ) : (
                    <>
                      <StatusPhosphorIcon
                        status={activePeer.statusLocation}
                        className="h-3.5 w-3.5 shrink-0"
                      />
                      <span>{getStatusMeta(activePeer.statusLocation).label}</span>
                    </>
                  )}
                </p>
              </div>
            </div>
          )}

          {/* Message Feed */}
          <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-3">
            {displayedMessages.length === 0 && (
              <div className="py-12 text-center text-sm text-[#8E7963]">
                ما فيه سوالف للحين — ابدأ السلام والسوالف بالمجلس.
              </div>
            )}

            {displayedMessages.map((msg) => {
              const isOwn = msg.senderUid === currentUid;
              const readCount = Math.max(0, (msg.readBy?.length || 1) - 1);
              return (
                <div
                  key={msg.id}
                  className={`flex items-end gap-2 ${isOwn ? 'justify-start' : 'justify-end flex-row-reverse'}`}
                >
                  {!isOwn && mode === 'group' && (
                    <CharacterAvatar
                      avatarKey={msg.senderAvatarKey || 'svg:1'}
                      name={msg.senderName}
                      sizeClass="h-8 w-8 shrink-0"
                    />
                  )}

                  <div
                    className={`group relative max-w-[82%] sm:max-w-[70%] rounded-2xl px-3.5 py-2.5 shadow ${
                      isOwn
                        ? 'bg-[#D4AF37] text-[#1A110B] rounded-br-sm'
                        : 'bg-[#2A1B12] text-[#F7EFE4] border border-[#D4AF37]/20 rounded-bl-sm'
                    }`}
                  >
                    {!isOwn && mode === 'group' && (
                      <p className="mb-1 text-[11px] font-bold text-[#F3D98B]">
                        {msg.senderName} {msg.isGuest ? '· ضيف' : ''}
                      </p>
                    )}

                    {/* Quoted Reply */}
                    {msg.replyToId && (
                      <div
                        className={`mb-2 rounded-xl px-2.5 py-1.5 text-[11px] border-r-2 ${
                          isOwn
                            ? 'bg-[#1A110B]/10 border-[#1A110B]/50 text-[#1A110B]/85'
                            : 'bg-[#140C07]/70 border-[#D4AF37] text-[#B9A590]'
                        }`}
                      >
                        <p className="font-bold">{msg.replyToName}</p>
                        <p className="truncate">{msg.replyToPreview}</p>
                      </div>
                    )}

                    {/* Content */}
                    {msg.type === 'text' && (
                      <p className="text-sm leading-relaxed whitespace-pre-wrap break-words">
                        {msg.text}
                      </p>
                    )}
                    {msg.type === 'sticker' && (
                      <div className="py-1 flex items-center justify-center">
                        <StickerPhosphorIcon
                          value={msg.text}
                          color={isOwn ? '#1A110B' : '#D4AF37'}
                          className="h-10 w-10"
                        />
                      </div>
                    )}
                    {msg.type === 'location' && (
                      <div className="inline-flex items-center gap-1.5 text-sm font-bold">
                        <MapPin
                          weight="duotone"
                          color={isOwn ? '#1A110B' : '#D4AF37'}
                          className="h-4 w-4 shrink-0"
                        />
                        <span>موقع</span>
                      </div>
                    )}
                    {msg.type === 'file' && (
                      <div className="inline-flex items-center gap-2 text-xs font-bold max-w-full">
                        <FileText
                          weight="duotone"
                          color={isOwn ? '#1A110B' : '#D4AF37'}
                          className="h-4 w-4 shrink-0"
                        />
                        <span className="truncate">{msg.fileName || msg.text || 'ملف'}</span>
                      </div>
                    )}
                    {msg.type === 'video' && (
                      <div className="inline-flex items-center gap-2 text-xs font-bold tabular-nums">
                        <FilmStrip
                          weight="duotone"
                          color={isOwn ? '#1A110B' : '#D4AF37'}
                          className="h-4 w-4 shrink-0"
                        />
                        <span>
                          مقطع فيديو ({Math.floor((msg.videoDurationSec || 0) / 60)}:
                          {((msg.videoDurationSec || 0) % 60).toString().padStart(2, '0')})
                        </span>
                      </div>
                    )}
                    {msg.type === 'image' && msg.mediaId && (
                      <ChatImageBubble mediaId={msg.mediaId} />
                    )}
                    {msg.type === 'voice' && msg.mediaId && (
                      <VoiceWaveformPlayer
                        mediaId={msg.mediaId}
                        durationSec={msg.voiceDurationSec}
                        voiceMimeType={msg.voiceMimeType}
                        waveform={msg.waveform || []}
                        isOwn={isOwn}
                      />
                    )}

                    {/* Footer: Time, Read Receipt, Reply trigger */}
                    <div
                      className={`mt-1 flex items-center justify-between gap-3 text-[10px] ${
                        isOwn ? 'text-[#1A110B]/70' : 'text-[#B9A590]'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 tabular-nums">
                        <span>{formatTimeArabic(msg.createdAt)}</span>
                        {isOwn && (
                          <span className="inline-flex items-center gap-0.5">
                            <Checks
                              weight="duotone"
                              className={`h-3.5 w-3.5 ${
                                readCount > 0
                                  ? isOwn
                                    ? 'text-[#1A110B]'
                                    : 'text-[#D4AF37]'
                                  : 'opacity-45'
                              }`}
                            />
                            {mode === 'group' && readCount > 0 && <span>{readCount}</span>}
                          </span>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => setReplyTo(msg)}
                        aria-label="رد على الرسالة"
                        className="p-1 opacity-70 hover:opacity-100"
                      >
                        <ArrowUUpLeft weight="duotone" className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
            <div ref={messagesEndRef} />
          </div>

          {/* Typing Indicator */}
          {activeTypers.length > 0 && (
            <div className="px-4 py-1 text-[11px] font-medium text-[#D4AF37]">
              {activeTypers.map((t) => t.name).join('، ')} يكتب الحين...
            </div>
          )}

          {errorNote && (
            <div className="mx-3 mb-2 rounded-xl bg-red-950/70 border border-red-500/40 px-3 py-2 text-xs text-red-200">
              {errorNote}
            </div>
          )}

          {/* Reply Preview Bar */}
          {replyTo && (
            <div className="mx-3 mb-2 flex items-center justify-between rounded-xl border border-[#D4AF37]/30 bg-[#140C07] px-3 py-2">
              <div className="min-w-0">
                <p className="text-[11px] font-bold text-[#D4AF37]">
                  الرد على {replyTo.senderName}
                </p>
                <p className="truncate text-xs text-[#B9A590]">
                  {getPreviewLabel(replyTo.type, replyTo.text, replyTo.fileName)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReplyTo(null)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center text-[#B9A590]"
              >
                <X weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
              </button>
            </div>
          )}

          {/* Quick Phosphor Gold Sticker Tray */}
          {showEmoji && (
            <div className="border-t border-[#D4AF37]/15 bg-[#140C07] px-3 py-2.5">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[11px] font-bold text-[#B9A590] ml-1">ملصقات المجلس:</span>
                {STICKER_OPTIONS.map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => handleSendSticker(st.id)}
                    aria-label={st.label}
                    className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-[#D4AF37]/25 bg-[#1E130C] px-2.5 text-xs font-bold text-[#F3D98B] hover:border-[#D4AF37]"
                  >
                    <StickerPhosphorIcon value={st.id} className="h-5 w-5" />
                    <span>{st.label}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Extra Attachment Menu (Image / Video / File / Location) */}
          {showAttachMenu && (
            <div className="border-t border-[#D4AF37]/15 bg-[#140C07] px-3 py-2 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => imageInputRef.current?.click()}
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-[#D4AF37]/25 bg-[#1E130C] px-3 text-xs font-bold text-[#F7EFE4]"
              >
                <ImageIcon weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
                <span>صورة</span>
              </button>
              <button
                type="button"
                onClick={() => videoInputRef.current?.click()}
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-[#D4AF37]/25 bg-[#1E130C] px-3 text-xs font-bold text-[#F7EFE4]"
              >
                <FilmStrip weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
                <span>فيديو</span>
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-[#D4AF37]/25 bg-[#1E130C] px-3 text-xs font-bold text-[#F7EFE4]"
              >
                <FileText weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
                <span>ملف</span>
              </button>
              <button
                type="button"
                onClick={handleSendLocationPin}
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-[#D4AF37]/25 bg-[#1E130C] px-3 text-xs font-bold text-[#F7EFE4]"
              >
                <MapPin weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
                <span>موقع</span>
              </button>
            </div>
          )}

          {/* Composer */}
          <form
            onSubmit={handleSendText}
            className="border-t border-[#D4AF37]/20 bg-[#140C07] p-2.5 flex items-center gap-1.5"
          >
            <input
              ref={imageInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={handleImagePick}
            />
            <input
              ref={videoInputRef}
              type="file"
              accept="video/*"
              className="hidden"
              onChange={handleVideoPick}
            />
            <input
              ref={fileInputRef}
              type="file"
              className="hidden"
              onChange={handleFilePick}
            />

            {recording ? (
              <div className="flex-1 flex items-center justify-between rounded-2xl border border-red-500/40 bg-red-950/40 px-4 py-2.5">
                <div className="flex items-center gap-2 text-xs font-bold text-red-200">
                  <Microphone weight="duotone" className="h-4 w-4 text-red-400" />
                  <span className="tabular-nums">
                    جاري التسجيل... {formatClockSec(recordSeconds)} / 3:00
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => stopVoiceRecording(true)}
                  className="text-xs font-bold text-red-300 underline"
                >
                  إلغاء
                </button>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setShowEmoji((s) => !s);
                    setShowAttachMenu(false);
                  }}
                  aria-label="ملصقات"
                  className="min-h-[44px] min-w-[40px] flex items-center justify-center rounded-xl text-[#D4AF37]"
                >
                  <Smiley weight="duotone" className="h-5 w-5 text-[#D4AF37]" />
                </button>
                <button
                  type="button"
                  disabled={sending}
                  onClick={() => {
                    setShowAttachMenu((s) => !s);
                    setShowEmoji(false);
                  }}
                  aria-label="مرفقات"
                  className="min-h-[44px] min-w-[40px] flex items-center justify-center rounded-xl text-[#D4AF37]"
                >
                  <Plus weight="duotone" className="h-5 w-5 text-[#D4AF37]" />
                </button>
                <input
                  type="text"
                  maxLength={VALIDATION_LIMITS.MESSAGE_MAX}
                  value={draftText}
                  onChange={(e) => handleTextChange(e.target.value)}
                  placeholder="سولف مع الربع..."
                  className="flex-1 min-h-[44px] rounded-xl border border-[#D4AF37]/25 bg-[#1E130C] px-3.5 text-sm text-[#F7EFE4] placeholder:text-[#8E7963] focus:border-[#D4AF37] focus:outline-none"
                />
              </>
            )}

            {draftText.trim().length > 0 && !recording ? (
              <button
                type="submit"
                disabled={sending}
                aria-label="ارسل"
                className="min-h-[44px] min-w-[48px] flex items-center justify-center rounded-xl bg-[#D4AF37] text-[#1A110B] font-bold"
              >
                <PaperPlaneTilt weight="duotone" className="h-5 w-5 text-[#1A110B]" />
              </button>
            ) : (
              <button
                type="button"
                disabled={sending}
                onPointerDown={startVoiceRecording}
                onPointerUp={() => stopVoiceRecording(false)}
                onPointerCancel={() => stopVoiceRecording(true)}
                aria-label="اضغط باستمرار لتسجيل صوت"
                className={`min-h-[44px] min-w-[48px] flex items-center justify-center rounded-xl select-none touch-none transition-colors ${
                  recording
                    ? 'bg-red-600 text-white scale-105'
                    : 'bg-[#8B1E1E] text-[#D4AF37] hover:bg-[#A32424]'
                }`}
              >
                <Microphone weight="duotone" className="h-5 w-5 text-[#D4AF37]" />
              </button>
            )}
          </form>
        </>
      )}
    </div>
  );
};
