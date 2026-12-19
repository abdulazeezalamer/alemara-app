import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BOT_MEMBER, botAsleep } from '../bot/bot';
import { BotSeat } from '../bot/BotSeat';
import { DiwaniyaAmbience } from './DiwaniyaAmbience';
import { useDiwaniyaMood } from '../diwaniya/season';
import { useHubLights } from '../realtime/hub';
import { Bell, Coffee, Crown, FilmStrip, House, MapPin, Paperclip, Phone, SpeakerHigh, UserCircle, UserPlus, Users } from '@phosphor-icons/react';
import { collection, doc, getDoc, limit, onSnapshot, orderBy, query, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { MEMORIES_SEEN_KEY, openMemoryWall, useMemoryWallOpen } from './memoryWallStore';
import { db, handleFirestoreError, OperationType } from '../firebaseConfig';
import { CanonicalStatusLocation, CharacterId, ChatMessage, DIWANIYA_CHARACTERS, DIWANIYA_ROOM_BG, DiwaniyaCharacterSlot, FamilyEvent, GUEST_SEAT_COORDS, GuestSession, JamiaCollection, Member, getStatusMeta } from '../types/diwaniya';
import { DiwaniyaClock } from './DiwaniyaClock';
import { DiwaniyaTV } from './DiwaniyaTV';
import { FloorObjects } from './floor/FloorObjects';
import { isTodayIso } from '../utils/arabicTime';
import { useLocationSharing } from '../utils/LocationSharing';
import { createSafeId } from '../utils/media';
import { getPreloadedCharAspects } from '../utils/preloadAssets';
import { buildMemberByCharacterId } from '../utils/seating';
import { lightHaptic } from '../utils/chatLocal';
import { StatusPhosphorIcon, StickerPhosphorIcon } from './DiwaniyaIcons';
import { StickerView } from '../stickers/StickerView';
import { useCalls } from '../calls/CallProvider';
import { StoriesStrip } from '../stories/StoriesStrip';
import { useStories } from '../stories/StoriesProvider';
import { useMemberMenu } from './MemberActionSheet';
import { useMemberNames } from '../utils/memberNames';
import { toArabicDigits } from '../utils/memberLocations';
import { DiwaniyaCat } from './DiwaniyaCat';
import { BakhoorSmoke, Mabkhara } from './DiwaniyaBakhoor';
import { pollEnded } from './Poll';
import { StatusPickerSheet, QuickContactsSheet, AlertsSheet } from './DiwaniyaQuickSheets';
import { MyAccountSheet } from './DiwaniyaAccountSheet';
import { CharacterDetailSheet, GuestDetailSheet, GuestInviteSheet, CharacterLongPressMenu } from './DiwaniyaMemberSheets';
import { ROOM_ASPECT_RATIO, BUBBLE_TTL_MS, BUBBLE_FADE_MS, SelectedSeatInfo, ActiveBubbleItem, formatDurationShort, isEmojiOrStickerOnly, BubbleImageThumb, SeatedGuestSilhouette, GatheringFeedCard, seatFirstName, SEAT_LABEL_SHIFT_PCT, unstackSeatLabels } from './diwaniyaRoomShared';

interface DiwaniyaRoomProps {
  currentUid: string;
  currentMember: Member | null;
  currentGuest: GuestSession | null;
  isAdmin: boolean;
  isGuest: boolean;
  members: Member[];
  guestSessions: GuestSession[];
  groupMessages?: ChatMessage[];
  events: FamilyEvent[];
  collections?: JamiaCollection[];
  onOpenEvent?: (eventId: string | null) => void;
  onNavigateJamia?: () => void;
  onStartPrivateChat: (targetMember: Member) => void;
  onOpenGroupChat: () => void;
  onNavigateEvents: () => void;
  onOpenMap?: () => void;
  onOpenAdminPanel: () => void;
  onSignOut: () => void;
  assetsReady?: boolean;
  /** Who's on the live hub now (null = unknown): «بوت عبدالعزيز» sleeps at night when nobody else is. */
  onlineUids?: string[] | null;
}

export const DiwaniyaRoom: React.FC<DiwaniyaRoomProps> = ({
  currentUid,
  currentMember,
  currentGuest,
  isAdmin,
  isGuest,
  members,
  guestSessions,
  onlineUids = null,
  groupMessages = [],
  events,
  collections = [],
  onOpenEvent,
  onNavigateJamia,
  onStartPrivateChat,
  onOpenGroupChat,
  onNavigateEvents,
  onOpenMap,
  onOpenAdminPanel,
  onSignOut,
  assetsReady = true,
}) => {
  const names = useMemberNames();
  const [selectedSeat, setSelectedSeat] = useState<SelectedSeatInfo | null>(null);
  const calls = useCalls();
  const stories = useStories();
  const memberMenu = useMemberMenu();
  const majlisUids = useMemo(
    () => new Set(calls.majlisParticipants.map((p) => p.uid)),
    [calls.majlisParticipants]
  );

  /* Stories strip placement: it sits under the toolbar and must stay above the heads
     of the back row; if it would cover one, the whole room shifts down just enough. */
  const headerRef = useRef<HTMLElement | null>(null);
  const [headerBottom, setHeaderBottom] = useState(56);
  const [viewport, setViewport] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  useEffect(() => {
    const measure = () => {
      setViewport({ w: window.innerWidth, h: window.innerHeight });
      const el = headerRef.current;
      if (el) {
        const row = el.lastElementChild as HTMLElement | null;
        setHeaderBottom(Math.round((row || el).getBoundingClientRect().bottom));
      }
    };
    measure();
    window.addEventListener('resize', measure);
    window.visualViewport?.addEventListener('resize', measure);
    const ro = typeof ResizeObserver !== 'undefined' && headerRef.current ? new ResizeObserver(measure) : null;
    if (ro && headerRef.current) ro.observe(headerRef.current);
    return () => {
      window.removeEventListener('resize', measure);
      window.visualViewport?.removeEventListener('resize', measure);
      ro?.disconnect();
    };
  }, []);
  const STRIP_HEIGHT = 82;
  const [showStatusPicker, setShowStatusPicker] = useState(false);
  const [selectedGuest, setSelectedGuest] = useState<GuestSession | null>(null);

  // Toolbar sheets
  const [showContactsSheet, setShowContactsSheet] = useState(false);
  const [showAlertsSheet, setShowAlertsSheet] = useState(false);
  const [showProfileSheet, setShowProfileSheet] = useState(false);
  /** «نسب الإمارة» (members only, not guests). */
  const [showFamily, setShowFamily] = useState(false);
  // جدار الذكريات: آخر ذكرى (قراءة وحدة)، عشان البرواز اليمين يلمع أقوى لو فيه جديد ما شفته
  const [latestMemory, setLatestMemory] = useState(0);
  const wallOpen = useMemoryWallOpen();
  const canWall = !isGuest && currentMember?.approvalStatus === 'approved';
  useEffect(() => {
    if (!canWall) return;
    return onSnapshot(
      query(collection(db, 'memories'), orderBy('createdAt', 'desc'), limit(1)),
      (snap) => {
        const ts = snap.docs[0]?.data().createdAt as { toMillis?: () => number } | undefined;
        setLatestMemory(ts && typeof ts.toMillis === 'function' ? ts.toMillis() : 0);
      },
      () => undefined
    );
  }, [canWall]);
  const seenMemory = (() => {
    void wallOpen; // re-read after the wall closes
    try {
      return Number(localStorage.getItem(MEMORIES_SEEN_KEY)) || 0;
    } catch {
      return 0;
    }
  })();
  const newMemory = latestMemory > seenMemory + 1000;
  const [showNameEdit, setShowNameEdit] = useState(false);
  const [nameToast, setNameToast] = useState(false);
  useEffect(() => {
    if (!nameToast) return;
    const t = window.setTimeout(() => setNameToast(false), 2200);
    return () => window.clearTimeout(t);
  }, [nameToast]);

  // Exact height ratio per character image to anchor speech bubbles right above name/status pill
  const [charAspectById, setCharAspectById] = useState<Record<string, number>>(() =>
    getPreloadedCharAspects()
  );
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const mood = useDiwaniyaMood();
  const lights = useHubLights();
  // Keep the seat labels from sitting on each other (every render: names, seats and sizes change).
  useLayoutEffect(() => {
    unstackSeatLabels();
  });
  useEffect(() => {
    const onResize = () => unstackSeatLabels();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const showStoriesStrip = stories.enabled && !isGuest;
  const roomShiftPx = useMemo(() => {
    if (!showStoriesStrip) return 0;
    const roomW = Math.max(viewport.w, (viewport.h * 1080) / 2341);
    const roomH = (roomW * 2341) / 1080;
    const backRow: CharacterId[] = ['mishari', 'eisa', 'azeez', 'dhari'];
    let minTop = Infinity;
    for (const char of DIWANIYA_CHARACTERS) {
      if (!backRow.includes(char.id)) continue;
      const ratio = charAspectById[char.id] ?? 1.25;
      const headTopPct = char.feetYPct - char.widthPct * ratio * ROOM_ASPECT_RATIO;
      // Name/status pill sits ~22px above the head.
      minTop = Math.min(minTop, (roomH * headTopPct) / 100 - 24);
    }
    const stripBottom = headerBottom + STRIP_HEIGHT + 4;
    return Math.max(0, Math.ceil(stripBottom - minTop));
  }, [showStoriesStrip, viewport, charAspectById, headerBottom]);

  // Members gathering together (3+ within 150 m for 10+ minutes), from the map.
  const { gatherings } = useLocationSharing();

  // Guest invite modal
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [generatedLink, setGeneratedLink] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);
  const [inviteBusy, setInviteBusy] = useState(false);

  const [linkingBusy, setLinkingBusy] = useState(false);

  const approvedMembers = useMemo(
    () =>
      members
        .filter((m) => m.approvalStatus === 'approved')
        .sort((a, b) => a.seatOrder - b.seatOrder),
    [members]
  );

  const memberByCharacterId = useMemo(
    () => buildMemberByCharacterId(approvedMembers),
    [approvedMembers]
  );

  const activeGuest = useMemo(() => {
    return guestSessions.find((g) => g.expiresAtMs > nowMs) || null;
  }, [guestSessions, nowMs]);

  const todayEvents = useMemo(
    () => events.filter((ev) => isTodayIso(ev.dateTimeIso)),
    [events]
  );

  const onlineCount = useMemo(() => {
    let count = 0;
    for (const char of DIWANIYA_CHARACTERS) {
      const m = memberByCharacterId.get(char.id);
      if (m && m.presence === 'online') count += 1;
    }
    if (activeGuest && activeGuest.presence === 'online') count += 1;
    return count;
  }, [memberByCharacterId, activeGuest]);


  // Build map of each sender's latest group message
  const latestMessageByUid = useMemo(() => {
    const map = new Map<string, { msg: ChatMessage; sentAtMs: number }>();
    for (const msg of groupMessages) {
      if (msg.type === 'system') continue;
      const sentAtMs = msg.createdAt ? msg.createdAt.toMillis() : Date.now();
      const prev = map.get(msg.senderUid);
      if (!prev || sentAtMs >= prev.sentAtMs) {
        map.set(msg.senderUid, { msg, sentAtMs });
      }
    }
    return map;
  }, [groupMessages]);

  // Refresh clock smoothly whenever bubbles are within 10-minute lifecycle
  useEffect(() => {
    if (latestMessageByUid.size === 0) return;
    const currentNow = Date.now();
    // Only catch up when the clock is stale: setting it on every run (nowMs is a dependency)
    // made this effect re-run itself without end while any message was on screen.
    if (currentNow - nowMs > 1000) setNowMs(currentNow);

    let nextWakeMs = 30000;
    latestMessageByUid.forEach(({ sentAtMs }) => {
      const fadeAt = sentAtMs + BUBBLE_TTL_MS - BUBBLE_FADE_MS;
      const expireAt = sentAtMs + BUBBLE_TTL_MS;
      if (fadeAt > currentNow) {
        nextWakeMs = Math.min(nextWakeMs, fadeAt - currentNow + 30);
      } else if (expireAt > currentNow) {
        nextWakeMs = Math.min(nextWakeMs, expireAt - currentNow + 30);
      }
    });

    const timer = window.setTimeout(() => {
      setNowMs(Date.now());
    }, Math.max(250, nextWakeMs));

    return () => window.clearTimeout(timer);
  }, [latestMessageByUid, nowMs]);

  // Compute active comic speech bubbles for seated characters (+ guest seat)
  const activeBubbles = useMemo(() => {
    const list: ActiveBubbleItem[] = [];

    for (const char of DIWANIYA_CHARACTERS) {
      const linkedMember = memberByCharacterId.get(char.id);
      if (!linkedMember) continue;
      const latest = latestMessageByUid.get(linkedMember.uid);
      if (!latest) continue;

      const ageMs = nowMs - latest.sentAtMs;
      if (ageMs >= BUBBLE_TTL_MS) continue;

      const imgRatio = charAspectById[char.id] ?? 1.25;
      const charHeightPct = char.widthPct * imgRatio * ROOM_ASPECT_RATIO;
      const headTopPct = char.feetYPct - charHeightPct;

      list.push({
        key: `${char.id}-${latest.msg.id}`,
        message: latest.msg,
        sentAtMs: latest.sentAtMs,
        centerX: char.leftPct + char.widthPct / 2,
        headTopPct,
        isFading: ageMs >= BUBBLE_TTL_MS - BUBBLE_FADE_MS,
      });
    }

    if (activeGuest) {
      const latest = latestMessageByUid.get(activeGuest.uid);
      if (latest) {
        const ageMs = nowMs - latest.sentAtMs;
        if (ageMs < BUBBLE_TTL_MS) {
          const guestHeightPct =
            GUEST_SEAT_COORDS.widthPct * (210 / 180) * ROOM_ASPECT_RATIO;
          list.push({
            key: `guest-${latest.msg.id}`,
            message: latest.msg,
            sentAtMs: latest.sentAtMs,
            centerX: GUEST_SEAT_COORDS.leftPct + GUEST_SEAT_COORDS.widthPct / 2,
            headTopPct: GUEST_SEAT_COORDS.feetYPct - guestHeightPct,
            isFading: ageMs >= BUBBLE_TTL_MS - BUBBLE_FADE_MS,
          });
        }
      }
    }

    // Sort oldest -> newest so newest renders last with highest z-index
    list.sort((a, b) => a.sentAtMs - b.sentAtMs);
    return list;
  }, [memberByCharacterId, activeGuest, latestMessageByUid, nowMs, charAspectById]);

  /**
   * A reaction in the group chat pops up over the head of whoever reacted (👍 over أمير…), rises and
   * fades in 3 seconds. Found by comparing the group messages we already listen to: no Firebase.
   */
  const [reactionPops, setReactionPops] = useState<{ id: string; uid: string; emoji: string }[]>([]);
  const seenReactionsRef = useRef<Map<string, Record<string, string>> | null>(null);
  useEffect(() => {
    const prev = seenReactionsRef.current;
    const next = new Map<string, Record<string, string>>();
    const fresh: { id: string; uid: string; emoji: string }[] = [];
    for (const msg of groupMessages) {
      const now = msg.reactions || {};
      next.set(msg.id, now);
      const before = prev?.get(msg.id);
      if (!prev || !before) continue;
      for (const [uid, emoji] of Object.entries(now)) {
        if (before[uid] !== emoji) fresh.push({ id: `${msg.id}-${uid}-${emoji}-${Date.now()}`, uid, emoji });
      }
    }
    seenReactionsRef.current = next;
    if (!fresh.length) return;
    setReactionPops((cur) => [...cur, ...fresh].slice(-8));
    const ids = new Set(fresh.map((f) => f.id));
    window.setTimeout(() => setReactionPops((cur) => cur.filter((p) => !ids.has(p.id))), 3300);
  }, [groupMessages]);

  /** The newest open group poll (it takes the TV until it ends). */
  const [pollTick, setPollTick] = useState(0);
  const openPoll = useMemo(() => {
    const now = Date.now();
    for (let i = groupMessages.length - 1; i >= 0; i--) {
      const m = groupMessages[i];
      if (m.type === 'poll' && m.poll && !m.deleted && !pollEnded(m.poll, now)) return m;
    }
    return null;
    // pollTick: re-check when a timed poll runs out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupMessages, pollTick]);
  useEffect(() => {
    const ends = openPoll?.poll?.endsAt || 0;
    if (!ends) return;
    const t = window.setTimeout(() => setPollTick((n) => n + 1), Math.max(0, ends - Date.now()) + 500);
    return () => window.clearTimeout(t);
  }, [openPoll]);

  /** Where a member's head is in the room (his seat, or the guest seat). */
  const headOf = (uid: string): { x: number; top: number } | null => {
    for (const char of DIWANIYA_CHARACTERS) {
      if (memberByCharacterId.get(char.id)?.uid !== uid) continue;
      const ratio = charAspectById[char.id] ?? 1.25;
      return { x: char.leftPct + char.widthPct / 2, top: char.feetYPct - char.widthPct * ratio * ROOM_ASPECT_RATIO };
    }
    if (activeGuest?.uid === uid) {
      const h = GUEST_SEAT_COORDS.widthPct * (210 / 180) * ROOM_ASPECT_RATIO;
      return { x: GUEST_SEAT_COORDS.leftPct + GUEST_SEAT_COORDS.widthPct / 2, top: GUEST_SEAT_COORDS.feetYPct - h };
    }
    return null;
  };

  useEffect(() => {
    if (!currentMember || isGuest) return;
    const raw = currentMember.statusLocation as string;
    if (raw === 'في البيت' || raw === 'في الدوام' || raw === 'خارج') {
      const meta = getStatusMeta(raw);
      updateDoc(doc(db, 'members', currentUid), {
        statusLocation: meta.value,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
  }, [currentMember, currentUid, isGuest]);

  const handleManualStatus = async (status: CanonicalStatusLocation) => {
    if (!currentMember || isGuest) return;
    try {
      await updateDoc(doc(db, 'members', currentUid), {
        statusLocation: status,
        lastSeen: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `members/${currentUid}`);
    }
  };

  const handleCreateGuestInvite = async () => {
    if (!isAdmin || !currentMember) return;
    setShowInviteModal(true);
    setInviteBusy(true);
    setGeneratedLink('');
    setCopiedLink(false);
    try {
      const inviteId = createSafeId('gst');
      const expiresAtMs = Date.now() + 6 * 60 * 60 * 1000;
      await setDoc(doc(db, 'guestInvites', inviteId), {
        inviteId,
        createdByUid: currentUid,
        createdByName: currentMember.displayName,
        guestUid: '',
        guestName: '',
        seatNumber: 1,
        status: 'open',
        expiresAtMs,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setGeneratedLink(`${window.location.origin}/?guest=${inviteId}`);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'guestInvites');
    } finally {
      setInviteBusy(false);
    }
  };

  const handleCopyInvite = async () => {
    if (!generatedLink) return;
    try {
      await navigator.clipboard.writeText(generatedLink);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      // Clipboard fallback ignored cleanly
    }
  };

  const handleAdminLinkCharacter = async (
    charId: CharacterId,
    targetUid: string
  ) => {
    if (!isAdmin) return;
    setLinkingBusy(true);
    try {
      const charKey = `char:${charId}`;
      const previousOwner = approvedMembers.find(
        (m) => m.avatarKey === charKey && m.uid !== targetUid
      );
      if (previousOwner) {
        await updateDoc(doc(db, 'members', previousOwner.uid), {
          avatarKey: 'svg:1',
          updatedAt: serverTimestamp(),
        });
      }
      if (targetUid) {
        await updateDoc(doc(db, 'members', targetUid), {
          avatarKey: charKey,
          updatedAt: serverTimestamp(),
        });
        const nextMember = approvedMembers.find((m) => m.uid === targetUid) || null;
        if (selectedSeat && selectedSeat.slot.id === charId) {
          setSelectedSeat({
            slot: selectedSeat.slot,
            member: nextMember ? { ...nextMember, avatarKey: charKey } : null,
          });
        }
      } else if (selectedSeat && selectedSeat.slot.id === charId) {
        setSelectedSeat({ slot: selectedSeat.slot, member: null });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, 'members');
    } finally {
      setLinkingBusy(false);
    }
  };

  const handleCharacterTap = (slot: DiwaniyaCharacterSlot, linkedMember: Member | null) => {
    if (!isGuest && linkedMember && linkedMember.uid === currentUid) {
      setShowStatusPicker(true);
      return;
    }
    if (linkedMember) {
      memberMenu.open(linkedMember);
      return;
    }
    setSelectedSeat({ slot, member: linkedMember });
  };

  /* ---------- Long-press on a character: the app's own menu ---------- */

  const [charMenu, setCharMenu] = useState<{
    slot: DiwaniyaCharacterSlot;
    member: Member | null;
    rect: DOMRect;
  } | null>(null);
  const [roomToast, setRoomToast] = useState<string | null>(null);
  const charPressTimerRef = useRef<number | null>(null);
  const charPressOriginRef = useRef<{ x: number; y: number } | null>(null);
  const charSuppressClickRef = useRef(false);

  const showRoomToast = (text: string) => {
    setRoomToast(text);
    window.setTimeout(() => setRoomToast((cur) => (cur === text ? null : cur)), 2000);
  };

  const cancelCharPress = () => {
    if (charPressTimerRef.current) window.clearTimeout(charPressTimerRef.current);
    charPressTimerRef.current = null;
    charPressOriginRef.current = null;
  };

  const openCharMenu = (el: HTMLElement, slot: DiwaniyaCharacterSlot, member: Member | null) => {
    lightHaptic();
    if (member) {
      memberMenu.open(member);
      return;
    }
    setCharMenu({ slot, member, rect: el.getBoundingClientRect() });
  };

  const characterPressHandlers = (slot: DiwaniyaCharacterSlot, member: Member | null) => ({
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      cancelCharPress();
      charSuppressClickRef.current = false;
      const el = e.currentTarget;
      charPressOriginRef.current = { x: e.clientX, y: e.clientY };
      charPressTimerRef.current = window.setTimeout(() => {
        charPressTimerRef.current = null;
        charSuppressClickRef.current = true;
        openCharMenu(el, slot, member);
      }, 450);
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      const o = charPressOriginRef.current;
      if (o && Math.hypot(e.clientX - o.x, e.clientY - o.y) > 10) cancelCharPress();
    },
    onPointerUp: cancelCharPress,
    onPointerLeave: cancelCharPress,
    onPointerCancel: cancelCharPress,
    onClickCapture: (e: React.MouseEvent) => {
      if (charSuppressClickRef.current) {
        charSuppressClickRef.current = false;
        e.preventDefault();
        e.stopPropagation();
      }
    },
    onContextMenu: (e: React.MouseEvent<HTMLElement>) => {
      e.preventDefault();
      cancelCharPress();
      openCharMenu(e.currentTarget, slot, member);
    },
  });

  // Phone numbers live in memberPrivate, which only the member himself and the admin can read.
  const handleCallMember = async (member: Member) => {
    try {
      const snap = await getDoc(doc(db, 'memberPrivate', member.uid));
      const phone = snap.exists() ? String(snap.data().phone || '') : '';
      if (!phone) {
        showRoomToast('رقم جواله مو مسجّل');
        return;
      }
      window.location.href = `tel:${phone.replace(/[^\d+]/g, '')}`;
    } catch {
      showRoomToast('رقم جواله مو متاح لك، راسله خاص');
    }
  };

  const renderBubbleContent = (msg: ChatMessage) => {
    switch (msg.type) {
      case 'voice':
        return (
          <span
            dir="rtl"
            className="inline-flex items-center gap-1.5 text-[11px] sm:text-xs font-extrabold text-[#1A110B] tabular-nums whitespace-nowrap"
          >
            <SpeakerHigh weight="duotone" className="h-4 w-4 text-[#B6891B] shrink-0" />
            <span>{formatDurationShort(msg.voiceDurationSec)}</span>
          </span>
        );
      case 'image':
        return <BubbleImageThumb mediaId={msg.mediaId} />;
      case 'video':
        return (
          <span
            dir="rtl"
            className="inline-flex items-center gap-1.5 text-[11px] sm:text-xs font-extrabold text-[#1A110B] tabular-nums whitespace-nowrap"
          >
            <FilmStrip weight="duotone" className="h-4 w-4 text-[#B6891B] shrink-0" />
            <span>
              {formatDurationShort(msg.videoDurationSec ?? msg.voiceDurationSec ?? 0)}
            </span>
          </span>
        );
      case 'file':
        return (
          <span
            dir="rtl"
            className="inline-flex items-center gap-1.5 max-w-full text-[11px] sm:text-xs font-bold text-[#1A110B]"
          >
            <Paperclip weight="duotone" className="h-4 w-4 text-[#B6891B] shrink-0" />
            <span className="truncate">{msg.fileName || msg.text || 'ملف'}</span>
          </span>
        );
      case 'location':
        return (
          <span
            dir="rtl"
            className="inline-flex items-center gap-1 text-[11px] sm:text-xs font-extrabold text-[#1A110B] whitespace-nowrap"
          >
            <MapPin weight="duotone" className="h-4 w-4 text-[#B6891B] shrink-0" />
            <span>موقع</span>
          </span>
        );
      case 'sticker':
        return (
          <span className="flex items-center justify-center py-0.5">
            {msg.text.startsWith('sticker:') ? (
              <StickerPhosphorIcon
                value={msg.text}
                color="#B6891B"
                className="h-8 w-8"
              />
            ) : (
              <StickerView value={msg.text} size={40} />
            )}
          </span>
        );
      case 'text':
      default: {
        if (isEmojiOrStickerOnly(msg.text)) {
          if (msg.text.trim().startsWith('sticker:')) {
            return (
              <span className="flex items-center justify-center py-0.5">
                <StickerPhosphorIcon
                  value={msg.text.trim()}
                  color="#B6891B"
                  className="h-8 w-8"
                />
              </span>
            );
          }
          return (
            <span className="block text-center text-2xl sm:text-3xl leading-none py-0.5">
              {msg.text.trim()}
            </span>
          );
        }
        return (
          <p
            dir="rtl"
            className="text-[11px] sm:text-xs font-bold leading-snug text-[#1A110B] line-clamp-2 break-words text-right"
          >
            {msg.text}
          </p>
        );
      }
    }
  };

  const renderFloorFeedPreview = (msg: ChatMessage) => {
    switch (msg.type) {
      case 'voice':
        return (
          <span className="inline-flex items-center gap-1 text-[#B9A590]">
            <SpeakerHigh weight="duotone" className="h-3.5 w-3.5 text-[#D4AF37]" />
            <span className="tabular-nums">رسالة صوتية {formatDurationShort(msg.voiceDurationSec)}</span>
          </span>
        );
      case 'image':
        return <span className="text-[#B9A590]">أرسل صورة</span>;
      case 'video':
        return (
          <span className="inline-flex items-center gap-1 text-[#B9A590]">
            <FilmStrip weight="duotone" className="h-3.5 w-3.5 text-[#D4AF37]" />
            <span>مقطع فيديو</span>
          </span>
        );
      case 'file':
        return (
          <span className="inline-flex items-center gap-1 text-[#B9A590] truncate">
            <Paperclip weight="duotone" className="h-3.5 w-3.5 text-[#D4AF37] shrink-0" />
            <span className="truncate">{msg.fileName || 'ملف'}</span>
          </span>
        );
      case 'location':
        return (
          <span className="inline-flex items-center gap-1 text-[#B9A590]">
            <MapPin weight="duotone" className="h-3.5 w-3.5 text-[#D4AF37]" />
            <span>موقع</span>
          </span>
        );
      case 'sticker':
        return (
          <span className="inline-flex items-center gap-1 text-[#B9A590]">
            {msg.text.startsWith('sticker:') ? (
              <StickerPhosphorIcon value={msg.text} className="h-3.5 w-3.5" />
            ) : (
              <span className="text-[12px] leading-none">🎨</span>
            )}
            <span>ملصق</span>
          </span>
        );
      default:
        return <span className="truncate text-[#E8DAC6]">{names.liveMentions(msg.text, msg.mentions)}</span>;
    }
  };

  const myDisplayName = currentMember?.displayName || currentGuest?.guestName || 'ضيف';
  /** A message's sender as currently named (the admin may have renamed him). */
  const nameOf = (uid: string, stored: string) => names.getFirstName(uid, stored);

  return (
    <div
      className={`fixed inset-0 overflow-hidden bg-[#140C07] select-none transition-opacity duration-500 ${
        assetsReady ? 'opacity-100' : 'opacity-0'
      }`}
    >
      {/* FULL-SCREEN FIXED DIWANIYA ROOM BOX (1080/2341, width max(100vw, 100dvh * 1080 / 2341), centered horizontally, aligned to top) */}
      <div
        dir="ltr"
        style={{
          aspectRatio: '1080 / 2341',
          width: 'max(100vw, calc(100dvh * 1080 / 2341))',
          left: '50%',
          top: roomShiftPx,
          transform: 'translateX(-50%)',
          transition: 'top 0.3s ease',
        }}
        className="absolute select-none"
      >
        {/* Full-bleed Room Background */}
        <img
          draggable={false}
          src={DIWANIYA_ROOM_BG}
          alt="مجلس ديوانية الإمارة"
          decoding="async"
          referrerPolicy="no-referrer"
          className="block h-full w-full object-cover pointer-events-none"
        />

        {/* Time of day and the Islamic year: light, the window, Ramadan and Eid (drawn in code) */}
        <DiwaniyaAmbience mood={mood} lightsOff={lights.off} />

        {/* Live wall clock (Baghdad time) and the TV, above the background, under everyone */}
        <DiwaniyaClock />
        <DiwaniyaTV members={members} visible={assetsReady} lightsOff={lights.off} poll={openPoll} onOpenPoll={onOpenGroupChat} />

        {/* The two portraits on the back wall (measured on diwaniya_bg.webp 1080×2341):
            the left opens «نسب الإمارة», the right (عمي فرحان أبو عيسى) opens جدار الذكريات (١٩ ديسمبر).
            Both have a golden light running round them; the right one runs brighter when there's a new memory. */}
        {canWall &&
          [
            { x: 265, w: 158, wall: false },
            { x: 670, w: 158, wall: true },
          ].map((f) => (
            <button
              key={f.x}
              type="button"
              aria-label={f.wall ? 'جدار الذكريات' : 'نسب الإمارة'}
              onClick={() => {
                lightHaptic();
                if (f.wall) openMemoryWall();
                else setShowFamily(true);
              }}
              className="chat-no-callout absolute rounded-[3px] focus:outline-none active:bg-[#D4AF37]/15"
              style={{
                left: `${(f.x / 1080) * 100}%`,
                top: `${(560 / 2341) * 100}%`,
                width: `${(f.w / 1080) * 100}%`,
                height: `${(213 / 2341) * 100}%`,
              }}
            >
              <span className={`frame-glow ${f.wall && newMemory ? 'frame-glow-new' : ''}`} aria-hidden>
                <span className="frame-glow-run" />
              </span>
              {f.wall && newMemory && <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-[#FFD76A] shadow-[0_0_6px_#FFD76A]" aria-hidden />}
            </button>
          ))}

        {/* The majlis floor: prayer times, next event, notices, the جمعية box… */}
        <FloorObjects
          currentUid={currentUid}
          currentMember={currentMember}
          isAdmin={isAdmin}
          isGuest={isGuest}
          members={members}
          events={events}
          collections={collections}
          onOpenEvent={(id) => (onOpenEvent ? onOpenEvent(id) : onNavigateEvents())}
          onCreateEvent={() => (onOpenEvent ? onOpenEvent(null) : onNavigateEvents())}
          onNavigateJamia={() => onNavigateJamia?.()}
          roomShiftPx={roomShiftPx}
          raised={lights.off || mood.phase !== 'day'}
        />

        {/* المبخرة between the dalla tray and the head of the majlis (hold it to bakhoor the room) */}
        <Mabkhara raised={lights.off || mood.phase !== 'day'} onPress={() => lightHaptic()} />


        {/* 9 Family Member Characters in exact back-to-front order */}
        {DIWANIYA_CHARACTERS.map((char) => {
          const linkedMember = memberByCharacterId.get(char.id) || null;
          const isOnline = Boolean(linkedMember && linkedMember.presence === 'online');
          const isSelf = Boolean(linkedMember && linkedMember.uid === currentUid);
          const labelName = linkedMember ? linkedMember.displayName : char.name;

          return (
            <button
              key={char.id}
              type="button"
              onClick={() => handleCharacterTap(char, linkedMember)}
              {...characterPressHandlers(char, linkedMember)}
              aria-label={labelName}
              style={{
                left: `${char.leftPct}%`,
                width: `${char.widthPct}%`,
                top: `${char.feetYPct}%`,
                transform: 'translateY(-100%)',
              }}
              className="chat-no-callout group absolute cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37] rounded-xl"
            >
              {/* Name & status pill directly above character's head */}
              <div
                dir="rtl"
                data-seat-label=""
                style={{
                  transition: 'opacity 0.6s ease, border-color 0.6s ease',
                  transform: 'translate(-50%, 0px)',
                  left: `${50 + (SEAT_LABEL_SHIFT_PCT[char.id] || 0)}%`,
                }}
                className={`pointer-events-none absolute -top-[18px] sm:-top-6 z-20 inline-flex items-center gap-[3px] rounded-full px-1.5 py-[1px] ${isSelf ? 'text-[8px] sm:text-[9.5px]' : 'text-[8.5px] sm:text-[10px]'} font-bold leading-tight whitespace-nowrap shadow-md backdrop-blur-sm ${
                  isSelf
                    ? 'border border-[#D4AF37]/80 bg-[#140C07]/95 text-[#F3D98B]'
                    : isOnline
                      ? 'border border-[#D4AF37]/30 bg-[#140C07]/90 text-[#F7EFE4]'
                      : 'border border-white/10 bg-[#120A06]/70 text-[#B9A590] opacity-65'
                }`}
              >
                {linkedMember && (
                  <StatusPhosphorIcon
                    status={linkedMember.statusLocation}
                    className="h-2.5 w-2.5 shrink-0"
                  />
                )}
                <span className="max-w-[58px] sm:max-w-[72px] truncate">
                  {seatFirstName(labelName)}
                </span>
                {linkedMember && majlisUids.has(linkedMember.uid) && (
                  <span aria-label="بالمجلس الصوتي" className="text-[10px] leading-none">🎙</span>
                )}
              </div>

              {/* Soft dark elliptical floor shadow underneath the seated character */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute left-1/2 -translate-x-1/2 bottom-[1%] w-[90%] h-[11%] rounded-full"
                style={{
                  background:
                    'radial-gradient(ellipse at center, rgba(10, 6, 3, 0.72) 0%, rgba(10, 6, 3, 0.32) 55%, transparent 80%)',
                }}
              />

              {/* Cutout Character Image */}
              <img
                src={char.imageSrc}
                alt={labelName}
                decoding="async"
                referrerPolicy="no-referrer"
                draggable={false}
                onLoad={(e) => {
                  const img = e.currentTarget;
                  if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                    const ratio = img.naturalHeight / img.naturalWidth;
                    setCharAspectById((prev) =>
                      prev[char.id] === ratio
                        ? prev
                        : { ...prev, [char.id]: ratio }
                    );
                  }
                }}
                style={
                  isOnline
                    ? {
                        animationDuration: `${char.breathDurationSec}s`,
                        animationDelay: `${char.breathDelaySec}s`,
                      }
                    : undefined
                }
                className={`relative z-10 block w-full h-auto diwaniya-char-img ${
                  isOnline ? 'diwaniya-char-online' : 'diwaniya-char-offline'
                }`}
              />
            </button>
          );
        })}

        {/* FRONT-RIGHT GUEST SEAT (left 77.5%, width 19%, feetY 56.33%) */}
        {activeGuest ? (
          <button
            type="button"
            onClick={() => setSelectedGuest(activeGuest)}
            aria-label={`ضيف: ${activeGuest.guestName}`}
            style={{
              left: `${GUEST_SEAT_COORDS.leftPct}%`,
              width: `${GUEST_SEAT_COORDS.widthPct}%`,
              top: `${GUEST_SEAT_COORDS.feetYPct}%`,
              transform: 'translateY(-100%)',
            }}
            className="group absolute cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37] rounded-xl"
          >
            <div
              dir="rtl"
              data-seat-label=""
              style={{ transition: 'opacity 0.6s ease', transform: 'translate(-50%, 0px)' }}
              className={`pointer-events-none absolute -top-5 sm:-top-6 left-1/2 -translate-x-1/2 z-20 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[9px] sm:text-[10.5px] font-bold leading-tight whitespace-nowrap shadow-md backdrop-blur-sm ${
                activeGuest.uid === currentUid
                  ? 'border border-[#D4AF37] bg-[#140C07]/95 text-[#F3D98B]'
                  : activeGuest.presence === 'online'
                    ? 'border border-[#D4AF37]/35 bg-[#140C07]/90 text-[#F7EFE4]'
                    : 'border border-white/10 bg-[#120A06]/70 text-[#B9A590] opacity-65'
              }`}
            >
              <Coffee weight="duotone" className="h-3 w-3 text-[#D4AF37]" />
              <span>ضيف</span>
            </div>

            <div
              aria-hidden="true"
              className="pointer-events-none absolute left-1/2 -translate-x-1/2 bottom-[1%] w-[90%] h-[11%] rounded-full"
              style={{
                background:
                  'radial-gradient(ellipse at center, rgba(10, 6, 3, 0.72) 0%, rgba(10, 6, 3, 0.32) 55%, transparent 80%)',
              }}
            />

            <SeatedGuestSilhouette
              online={activeGuest.presence === 'online'}
              name={activeGuest.guestName}
            />
          </button>
        ) : (
          <>
          {!isGuest && (
            <BotSeat
              asleep={botAsleep(onlineUids, currentUid, nowMs)}
              lightsOff={lights.off}
              onlineUids={onlineUids}
              currentUid={currentUid}
              members={members}
              onOpen={() => onStartPrivateChat(BOT_MEMBER)}
              style={{
                left: `${GUEST_SEAT_COORDS.leftPct}%`,
                width: `${GUEST_SEAT_COORDS.widthPct}%`,
                top: `${GUEST_SEAT_COORDS.feetYPct}%`,
                transform: 'translateY(-100%)',
              }}
              labelClass={`pointer-events-none absolute -top-[18px] sm:-top-6 left-1/2 z-20 inline-flex items-center gap-[3px] rounded-full px-1.5 py-[1px] text-[8.5px] sm:text-[10px] font-bold leading-tight whitespace-nowrap shadow-md backdrop-blur-sm ${
                botAsleep(onlineUids, currentUid, nowMs)
                  ? 'border border-white/10 bg-[#120A06]/70 text-[#B9A590] opacity-75'
                  : 'border border-[#D4AF37]/35 bg-[#140C07]/90 text-[#F7EFE4]'
              }`}
            />
          )}
          {isAdmin && (
            <button
              type="button"
              onClick={handleCreateGuestInvite}
              aria-label="اعزم ضيف للمقعد الأمامي"
              style={{
                left: `${GUEST_SEAT_COORDS.leftPct}%`,
                width: `${GUEST_SEAT_COORDS.widthPct}%`,
                top: `${GUEST_SEAT_COORDS.feetYPct}%`,
                // Under the bot's feet (he sits on the seat until a guest comes).
                transform: isGuest ? 'translateY(-100%)' : 'translateY(2px)',
              }}
              className={`group absolute z-20 flex flex-col items-center cursor-pointer focus:outline-none ${isGuest ? 'justify-end pb-[8%] pt-[12%]' : ''}`}
            >
              <span
                dir="rtl"
                className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-dashed border-[#D4AF37]/65 bg-[#140C07]/85 px-2 py-1 text-[9px] sm:text-[10px] font-bold text-[#F3D98B] shadow-lg group-hover:bg-[#2A1B12] group-active:scale-95 transition-transform"
              >
                <UserPlus weight="duotone" className="h-3.5 w-3.5 text-[#D4AF37] shrink-0" />
                <span>اعزم ضيف</span>
              </span>
            </button>
          )}
          </>
        )}

        {/* قطو الديوانية: every 10 minutes he walks in front of أمير and in front of the bot (after the seats, under the speech bubbles) */}
        <DiwaniyaCat />

        {/* Bakhoor smoke: a thin thread always, thick and spreading while someone holds the mabkhara */}
        <BakhoorSmoke />

        {/* COMIC-STYLE SPEECH BUBBLES OVERLAY (sorted oldest -> newest so newest sits on top) */}
        {activeBubbles.map((bubble, idx) => {
          let newerNearbyCount = 0;
          for (let j = idx + 1; j < activeBubbles.length; j += 1) {
            const newer = activeBubbles[j];
            if (
              Math.abs(bubble.centerX - newer.centerX) < 34 &&
              Math.abs(bubble.headTopPct - newer.headTopPct) < 18
            ) {
              newerNearbyCount += 1;
            }
          }

          const overlapScale =
            newerNearbyCount > 0 ? Math.max(0.84, 1 - newerNearbyCount * 0.06) : 1;
          const overlapOpacity = bubble.isFading
            ? 0
            : newerNearbyCount > 0
              ? Math.max(0.72, 1 - newerNearbyCount * 0.12)
              : 1;

          const anchorBias =
            bubble.centerX <= 22 ? 20 : bubble.centerX >= 78 ? 80 : 50;

          return (
            <div
              key={bubble.key}
              style={{
                left: `${bubble.centerX}%`,
                top: `calc(${bubble.headTopPct}% - 30px)`,
                maxWidth: '40%',
                zIndex: 30 + idx,
                transform: `translate(-${anchorBias}%, -100%) scale(${overlapScale})`,
                transformOrigin: `${anchorBias}% bottom`,
                opacity: overlapOpacity,
                transition: 'opacity 0.8s ease, transform 0.35s ease',
              }}
              className="absolute pointer-events-auto"
            >
              <button
                type="button"
                onClick={onOpenGroupChat}
                aria-label="افتح السوالف"
                className="comic-bubble-pop relative block w-full rounded-2xl bg-white px-2.5 py-1.5 text-[#1A110B] shadow-[0_6px_18px_rgba(0,0,0,0.45)] border border-black/10 hover:brightness-[0.98] active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37]"
              >
                {renderBubbleContent(bubble.message)}
                <span
                  aria-hidden="true"
                  style={{ left: `${anchorBias}%` }}
                  className="pointer-events-none absolute -bottom-1.5 -translate-x-1/2 h-3 w-3 rotate-45 bg-white border-r border-b border-black/10"
                />
              </button>
            </div>
          );
        })}

        {/* Reactions popping over the head of whoever reacted */}
        {reactionPops.map((p) => {
          const head = headOf(p.uid);
          if (!head) return null;
          return (
            <div
              key={p.id}
              aria-hidden="true"
              className="reaction-rise pointer-events-none absolute z-[60] flex h-9 w-9 items-center justify-center rounded-full border border-[#D4AF37]/60 bg-[#1E130C]/90 text-[20px] shadow-[0_4px_12px_rgba(0,0,0,0.5)]"
              style={{ left: `${head.x}%`, top: `${head.top}%` }}
            >
              {p.emoji}
            </div>
          );
        })}
      </div>

      {/* TRANSPARENT FLOATING TOP TOOLBAR */}
      <header
        ref={headerRef}
        dir="rtl"
        className="fixed top-0 left-0 right-0 z-30 pt-safe px-3 py-2 bg-gradient-to-b from-black/70 via-black/30 to-transparent pointer-events-none"
      >
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-2">
          {/* Right side: Crown "الإمارة" + Online count pill */}
          <div className="pointer-events-auto flex items-center gap-2 min-w-0">
            <div className="inline-flex items-center gap-1.5">
              <Crown weight="duotone" className="h-5 w-5 text-[#D4AF37] shrink-0" />
              <span className="font-display text-base sm:text-lg font-extrabold text-[#F3D98B] drop-shadow whitespace-nowrap">
                الإمارة
              </span>
            </div>

            <button
              type="button"
              onClick={() => setShowContactsSheet(true)}
              aria-label="الربع في الديوانية"
              className="inline-flex items-center gap-1 rounded-full border border-[#D4AF37]/35 bg-[#140C07]/65 px-2.5 py-1 text-[11px] font-bold text-[#F7EFE4] backdrop-blur-md tabular-nums whitespace-nowrap active:scale-95"
            >
              <Users weight="duotone" className="h-3.5 w-3.5 text-[#D4AF37] shrink-0" />
              <span>{onlineCount} متواجد</span>
            </button>
          </div>

          {/* Left side: House status, Phone, Bell, UserCircle حسابي */}
          <div className="pointer-events-auto flex items-center gap-1.5 shrink-0">
            {!isGuest && currentMember && (
              <button
                type="button"
                onClick={() => setShowStatusPicker(true)}
                aria-label="حالتي بالمجلس"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full border border-[#D4AF37]/30 bg-[#140C07]/65 backdrop-blur-md hover:border-[#D4AF37]/70 active:scale-95 transition-transform"
              >
                <House weight="duotone" className="h-5 w-5 text-[#D4AF37]" />
              </button>
            )}

            <button
              type="button"
              onClick={() => (isGuest ? setShowContactsSheet(true) : calls.openMajlis())}
              aria-label={isGuest ? 'تواصل سريع مع الربع' : 'المجلس الصوتي'}
              className={`relative min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full border backdrop-blur-md active:scale-95 transition-transform ${
                calls.inMajlis
                  ? 'border-[#3DDC84]/70 bg-[#0F2A1B]/80'
                  : 'border-[#D4AF37]/30 bg-[#140C07]/65 hover:border-[#D4AF37]/70'
              }`}
            >
              <Phone weight="duotone" className={`h-5 w-5 ${calls.inMajlis ? 'text-[#3DDC84]' : 'text-[#D4AF37]'}`} />
              {!isGuest && calls.majlisParticipants.length > 0 && (
                <span className="absolute -top-1 -left-1 flex h-[17px] min-w-[17px] items-center justify-center rounded-full bg-[#3DDC84] px-1 text-[10px] font-extrabold text-[#0C1A11] ring-2 ring-[#140C07]">
                  {toArabicDigits(calls.majlisParticipants.length)}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setShowAlertsSheet(true)}
              aria-label="التنبيهات"
              className="relative min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full border border-[#D4AF37]/30 bg-[#140C07]/65 backdrop-blur-md hover:border-[#D4AF37]/70 active:scale-95 transition-transform"
            >
              <Bell weight="duotone" className="h-5 w-5 text-[#D4AF37]" />
              {todayEvents.length > 0 && (
                <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-[#D4AF37]" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setShowProfileSheet(true)}
              aria-label="حسابي"
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-full border border-[#D4AF37]/35 bg-[#140C07]/70 px-2.5 backdrop-blur-md text-xs font-bold text-[#F3D98B] hover:border-[#D4AF37] active:scale-95 transition-transform whitespace-nowrap"
            >
              <UserCircle weight="duotone" className="h-5 w-5 text-[#D4AF37] shrink-0" />
              <span>حسابي</span>
            </button>
          </div>
        </div>
        {!isGuest && calls.majlisParticipants.length > 0 && (
          <div className="pointer-events-auto mx-auto mt-1 flex max-w-2xl justify-start">
            <button
              type="button"
              onClick={calls.openMajlis}
              className="inline-flex items-center gap-1 rounded-full border border-[#3DDC84]/40 bg-[#0F2A1B]/70 px-2.5 py-0.5 text-[11px] font-bold text-[#C9F5DA] backdrop-blur-md"
            >
              🎙 بالمجلس الصوتي: {toArabicDigits(calls.majlisParticipants.length)}
            </button>
          </div>
        )}
      </header>

      {showStoriesStrip && (
        <div
          className="fixed left-0 right-0 z-[25] pointer-events-auto"
          style={{
            top: headerBottom,
            background: 'linear-gradient(to bottom, rgba(0,0,0,0.45), rgba(0,0,0,0.12) 70%, transparent)',
          }}
        >
          <StoriesStrip
            currentUid={currentUid}
            myName={myDisplayName}
            myAvatarKey={currentMember?.avatarKey || 'svg:5'}
            variant="room"
            className="mx-auto max-w-2xl py-1.5"
          />
        </div>
      )}

      {/* ACTIVITY FEED CARDS ON THE FLOOR (above bottom navigation) */}
      <div
        dir="rtl"
        className="above-bottom-nav fixed left-0 right-0 z-20 px-3 pointer-events-none"
      >
        <div className="mx-auto max-w-md space-y-1.5">
          {!isGuest &&
            gatherings.slice(0, 1).map((g) => (
              <GatheringFeedCard
                key={g.key}
                count={g.uids.length}
                center={g.center}
                onOpen={onOpenMap}
              />
            ))}


        </div>
      </div>

      <StatusPickerSheet currentMember={currentMember} currentUid={currentUid} handleManualStatus={handleManualStatus} isGuest={isGuest} setShowStatusPicker={setShowStatusPicker} showStatusPicker={showStatusPicker} />
      <QuickContactsSheet approvedMembers={approvedMembers} currentUid={currentUid} handleCreateGuestInvite={handleCreateGuestInvite} isAdmin={isAdmin} isGuest={isGuest} onStartPrivateChat={onStartPrivateChat} setShowContactsSheet={setShowContactsSheet} showContactsSheet={showContactsSheet} />
      <AlertsSheet gatherings={gatherings} groupMessages={groupMessages} isGuest={isGuest} nameOf={nameOf} onNavigateEvents={onNavigateEvents} onOpenGroupChat={onOpenGroupChat} onOpenMap={onOpenMap} renderFloorFeedPreview={renderFloorFeedPreview} setShowAlertsSheet={setShowAlertsSheet} showAlertsSheet={showAlertsSheet} todayEvents={todayEvents} />
      <MyAccountSheet approvedMembers={approvedMembers} currentMember={currentMember} currentUid={currentUid} handleManualStatus={handleManualStatus} isAdmin={isAdmin} isGuest={isGuest} members={members} myDisplayName={myDisplayName} nameToast={nameToast} onOpenAdminPanel={onOpenAdminPanel} onSignOut={onSignOut} onStartPrivateChat={onStartPrivateChat} setNameToast={setNameToast} setShowFamily={setShowFamily} setShowNameEdit={setShowNameEdit} setShowProfileSheet={setShowProfileSheet} setShowStatusPicker={setShowStatusPicker} showFamily={showFamily} showNameEdit={showNameEdit} showProfileSheet={showProfileSheet} />
      <CharacterDetailSheet approvedMembers={approvedMembers} calls={calls} currentUid={currentUid} handleAdminLinkCharacter={handleAdminLinkCharacter} isAdmin={isAdmin} isGuest={isGuest} linkingBusy={linkingBusy} onStartPrivateChat={onStartPrivateChat} selectedSeat={selectedSeat} setSelectedSeat={setSelectedSeat} />
      <GuestDetailSheet selectedGuest={selectedGuest} setSelectedGuest={setSelectedGuest} />
      <GuestInviteSheet copiedLink={copiedLink} generatedLink={generatedLink} handleCopyInvite={handleCopyInvite} inviteBusy={inviteBusy} setShowInviteModal={setShowInviteModal} showInviteModal={showInviteModal} />
      <CharacterLongPressMenu charMenu={charMenu} currentUid={currentUid} events={events} handleCallMember={handleCallMember} isAdmin={isAdmin} isGuest={isGuest} onOpenAdminPanel={onOpenAdminPanel} onStartPrivateChat={onStartPrivateChat} roomToast={roomToast} setCharMenu={setCharMenu} setSelectedSeat={setSelectedSeat} setShowProfileSheet={setShowProfileSheet} />
    </div>
  );
};
