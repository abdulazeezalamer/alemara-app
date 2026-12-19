import { hubOnline, hubStatus, onHubOnline, onHubStatus } from './realtime/hub';
import { HandInviteBanner } from './games/hand/HandInviteBanner';
import { TrixInviteBanner } from './games/trix/TrixInviteBanner';
import { closeMemoryWall, useMemoryWallOpen } from './components/memoryWallStore';
import { GameInviteBanner } from './games/GameInviteBanner';
import { toGroupMessage } from './utils/systemMessages';
import { SharedStickerHost } from './stickers/SharedStickerHost';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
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
  CalendarHeart,
  ChatsCircle,
  Coins,
  Crown,
  GameController,
  House,
  MapTrifold,
} from '@phosphor-icons/react';
import {
  ADMIN_BOOTSTRAP_EMAIL,
  ADMIN_BOOTSTRAP_PHONE,
  auth,
  db,
  handleFirestoreError,
  OperationType,
} from './firebaseConfig';
import {
  ChatMessage,
  DiwaniyaSettings,
  FamilyEvent,
  GuestSession,
  JamiaCollection,
  Member,
} from './types/diwaniya';
import { LocationSharingProvider } from './utils/LocationSharing';
import { unreadLabel, useChatUnread } from './utils/chatUnread';
import { AuthGate } from './components/AuthGate';
import { QuotaClosed, isQuotaError } from './components/QuotaClosed';
import { OnboardingBanner } from './components/OnboardingBanner';
import { ChatView } from './components/ChatView';
import { DiwaniyaRoom } from './components/DiwaniyaRoom';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OfflineIndicator } from './components/PWABanner';
import { MemberMenuProvider } from './components/MemberActionSheet';
import { SheetPortal } from './components/SheetPortal';
import { CallProvider } from './calls/CallProvider';
import { StoriesProvider } from './stories/StoriesProvider';
import { RadioProvider } from './radio/RadioProvider';
import { ViewportProvider, useViewportState } from './utils/viewport';
import {
  refreshPushToken,
  reportOpenView,
  setBadgeCount,
  signOutWithPushCleanup,
  usePushPrefs,
} from './utils/push';
import { useDiwaniyaPreload } from './utils/preloadAssets';
import { MemberNamesProvider } from './utils/memberNames';
import { useAppUpdate } from './utils/appUpdate';
import {
  AvatarResolverProvider,
  buildMemberByCharacterId,
  buildSeatByUid,
} from './utils/seating';

type NavTab = 'room' | 'chat' | 'map' | 'events' | 'jamia' | 'games';

// Leaflet only loads when the map is opened.
import {
  MapViewLazy as MapView,
  RetroLauncherLazy,
  LocationPickerSheetLazy,
  GamesViewLazy as GamesView,
  EventsViewLazy as EventsView,
  JamiaViewLazy as JamiaView,
  AdminPanelLazy as AdminPanel,
  FamilyTreeViewLazy,
  MemoryWallLazy,
} from './lazyParts';
import { ChunkBoundary, preloadSoon } from './utils/lazyChunk';
import type { MapPinRequest } from './components/MapView';

const DEFAULT_SETTINGS: DiwaniyaSettings = {
  roomTitle: 'ديوانية الإمارة',
  portraitLeftMediaKey: 'default:elder',
  portraitLeftTitle: 'تراث الأجداد',
  portraitRightMediaKey: 'default:baghdad',
  portraitRightTitle: 'بغداد الأصالة',
  updatedAt: null,
};

function DiwaniyaAppShell() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [isAdminDoc, setIsAdminDoc] = useState(false);
  const [currentMember, setCurrentMember] = useState<Member | null>(null);
  const [gameLink, setGameLink] = useState<{ game: 'plot4' | 'arcane' | 'se2d' | 'colorize' | 'hand' | 'trix'; id: string; nonce: number } | null>(null);
  const [currentGuest, setCurrentGuest] = useState<GuestSession | null>(null);
  const [profileLoaded, setProfileLoaded] = useState(false);
  // Reading members/{uid} failed (not "no doc"): show the error, never the sign-up screen.
  const [memberError, setMemberError] = useState<string | null>(null);
  const [memberRetry, setMemberRetry] = useState(0);

  const [rawMembers, setMembers] = useState<Member[]>([]);
  // Who's online comes from the live hub (Cloudflare), not from Firestore writes.
  const [hubOnlineUids, setHubOnlineUids] = useState<string[] | null>(null);
  useEffect(() => {
    const offOnline = onHubOnline((uids) => setHubOnlineUids(hubStatus() === 'open' ? uids : null));
    const offStatus = onHubStatus((st) => setHubOnlineUids(st === 'open' ? hubOnline() : null));
    return () => {
      offOnline();
      offStatus();
    };
  }, []);
  const members = useMemo<Member[]>(() => {
    if (!hubOnlineUids) return rawMembers;
    const on = new Set(hubOnlineUids);
    return rawMembers.map((m) => {
      const presence: Member['presence'] = on.has(m.uid) ? 'online' : 'offline';
      return m.presence === presence ? m : { ...m, presence };
    });
  }, [rawMembers, hubOnlineUids]);
  const [guestSessions, setGuestSessions] = useState<GuestSession[]>([]);
  const [settings, setSettings] = useState<DiwaniyaSettings>(DEFAULT_SETTINGS);
  const [events, setEvents] = useState<FamilyEvent[]>([]);
  const [collections, setCollections] = useState<JamiaCollection[]>([]);
  /** Open a given event (or the "new event" form, id null) in the المناسبات tab. */
  const [eventFocus, setEventFocus] = useState<{ id: string | null; nonce: number } | null>(null);
  const [groupMessages, setGroupMessages] = useState<ChatMessage[]>([]);

  const [activeTab, setActiveTab] = useState<NavTab>('room');
  // A newer version reloads the app by itself — not while a game is open.
  useAppUpdate(activeTab === 'games');
  // Keyboard / visible-viewport state, shared with the chat screen.
  const viewport = useViewportState();
  // A conversation (not the list) is open: it takes the whole screen above the nav.
  const [chatThreadOpen, setChatThreadOpen] = useState(false);
  const [privateChatTarget, setPrivateChatTarget] = useState<Member | null>(null);
  const [forceGroupNonce, setForceGroupNonce] = useState(0);
  const [showAdminPanel, setShowAdminPanel] = useState(false);
  const [mentionDraft, setMentionDraft] = useState<{ text: string; nonce: number } | null>(null);
  const [mapFocus, setMapFocus] = useState<{ uid: string; nonce: number } | null>(null);
  /** A location message opened from the chat, and the chat to go back to. */
  const [mapPin, setMapPin] = useState<(MapPinRequest & { peer: Member | null }) | null>(null);
  useEffect(() => {
    if (activeTab !== 'map') setMapPin(null);
  }, [activeTab]);
  const [majlisNonce, setMajlisNonce] = useState(0);
  const [storyRequest, setStoryRequest] = useState<{ uid: string; nonce: number } | null>(null);
  const [pendingLink, setPendingLink] = useState<string | null>(() =>
    window.location.search && !new URLSearchParams(window.location.search).get('guest')
      ? window.location.search
      : null
  );
  const [appToast, setAppToast] = useState<string | null>(null);
  const toastTimerRef = useRef(0);
  // The tab bar's real height (without its safe-area padding) → --bottom-nav-h, so
  // anything fixed at the bottom of a screen sits above it on every phone (0 while hidden).
  const navObserverRef = useRef<ResizeObserver | null>(null);
  const navRef = useCallback((nav: HTMLElement | null) => {
    navObserverRef.current?.disconnect();
    navObserverRef.current = null;
    const root = document.documentElement;
    if (!nav) {
      root.style.setProperty('--bottom-nav-h', '0px');
      return;
    }
    const apply = () => {
      const pad = parseFloat(getComputedStyle(nav).paddingBottom) || 0;
      const h = nav.offsetHeight > 0 ? Math.max(0, nav.offsetHeight - pad) : 0;
      root.style.setProperty('--bottom-nav-h', `${h}px`);
    };
    apply();
    if (typeof ResizeObserver !== 'undefined') {
      navObserverRef.current = new ResizeObserver(apply);
      navObserverRef.current.observe(nav);
    }
  }, []);
  const toast = useCallback((text: string) => {
    window.clearTimeout(toastTimerRef.current);
    setAppToast(text);
    toastTimerRef.current = window.setTimeout(() => setAppToast(null), 2600);
  }, []);

  const assetsReady = useDiwaniyaPreload();
  const [splashUnmounted, setSplashUnmounted] = useState(assetsReady);

  useEffect(() => {
    if (!assetsReady) return;
    const timer = window.setTimeout(() => setSplashUnmounted(true), 520);
    return () => window.clearTimeout(timer);
  }, [assetsReady]);

  const guestInviteParam = React.useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('guest');
  }, []);

  // 1. Auth Listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthReady(true);
      if (!u) {
        setCurrentMember(null);
        setCurrentGuest(null);
        setIsAdminDoc(false);
        setProfileLoaded(true);
      }
    });
    return unsub;
  }, []);

  const isBootstrappedAdmin = Boolean(
    user &&
      ((user.email &&
        user.email.toLowerCase() === ADMIN_BOOTSTRAP_EMAIL.toLowerCase() &&
        user.emailVerified) ||
        user.phoneNumber === ADMIN_BOOTSTRAP_PHONE)
  );

  // 2. Listen to Admin Doc, Own Member Doc, and Own Guest Session
  useEffect(() => {
    if (!authReady || !user) return;
    setProfileLoaded(false);
    setMemberError(null);

    let gotMember = false;
    let gotGuest = false;
    const checkDone = () => {
      if (gotMember && gotGuest) setProfileLoaded(true);
    };

    const unsubAdmin = onSnapshot(
      doc(db, 'admins', user.uid),
      (snap) => setIsAdminDoc(snap.exists()),
      () => setIsAdminDoc(false)
    );

    const unsubMember = onSnapshot(
      doc(db, 'members', user.uid),
      { includeMetadataChanges: false },
      (snap) => {
        // With the on-phone cache, "not in the cache" isn't "not a member": wait for the server.
        if (!snap.exists() && snap.metadata.fromCache) return;
        setCurrentMember(snap.exists() ? (snap.data() as Member) : null);
        setMemberError(null);
        gotMember = true;
        checkDone();
      },
      (err) => {
        const code = (err as { code?: string }).code;
        setMemberError(`${code ? `${code}: ` : ''}${err.message || String(err)}`);
        gotMember = true;
        checkDone();
        try {
          handleFirestoreError(err, OperationType.GET, `members/${user.uid}`);
        } catch {
          /* logged; shown on screen */
        }
      }
    );

    const unsubGuest = onSnapshot(
      doc(db, 'guestSessions', user.uid),
      (snap) => {
        if (snap.exists()) {
          const g = snap.data() as GuestSession;
          setCurrentGuest(g.expiresAtMs > Date.now() ? g : null);
        } else {
          setCurrentGuest(null);
        }
        gotGuest = true;
        checkDone();
      },
      () => {
        gotGuest = true;
        checkDone();
      }
    );

    return () => {
      unsubAdmin();
      unsubMember();
      unsubGuest();
    };
  }, [authReady, user, memberRetry]);

  const isAdmin = isBootstrappedAdmin || isAdminDoc;

  // Auto-upgrade bootstrapped admin if their member doc was previously created as pending
  // Runs once per session (it used to re-read the settings on every change of my profile).
  const adminSetupDoneRef = useRef(false);
  const meApproval = currentMember?.approvalStatus;
  const meAvatar = currentMember?.avatarKey;
  useEffect(() => {
    if (!authReady || !profileLoaded || !user || !isBootstrappedAdmin) return;
    const needsFix = Boolean(currentMember && (meApproval !== 'approved' || meAvatar === 'preset:sadr'));
    if (adminSetupDoneRef.current && !needsFix) return;
    adminSetupDoneRef.current = true;
    const ensureAdminSetup = async () => {
      try {
        if (!isAdminDoc) {
          const adminRef = doc(db, 'admins', user.uid);
          const adminSnap = await getDoc(adminRef);
          if (!adminSnap.exists()) {
            await setDoc(adminRef, {
              uid: user.uid,
              email: user.email || '',
              createdAt: serverTimestamp(),
            });
          }
        }
        if (
          currentMember &&
          (currentMember.approvalStatus !== 'approved' ||
            currentMember.avatarKey === 'preset:sadr')
        ) {
          await updateDoc(doc(db, 'members', user.uid), {
            approvalStatus: 'approved',
            seatRole: 'sadr_admin',
            seatSide: 'center',
            seatOrder: 1,
            avatarKey:
              currentMember.avatarKey === 'preset:sadr'
                ? 'char:azeez'
                : currentMember.avatarKey,
            presence: 'online',
            lastSeen: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        const settingsRef = doc(db, 'diwaniyaSettings', 'main');
        const settingsSnap = await getDoc(settingsRef);
        if (!settingsSnap.exists()) {
          await setDoc(settingsRef, {
            roomTitle: 'ديوانية الإمارة',
            portraitLeftMediaKey: 'default:elder',
            portraitLeftTitle: 'تراث الأجداد',
            portraitRightMediaKey: 'default:baghdad',
            portraitRightTitle: 'بغداد الأصالة',
            updatedAt: serverTimestamp(),
          });
        }
      } catch (err) {
        console.error('Admin bootstrap sync error:', err);
      }
    };
    ensureAdminSetup();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, profileLoaded, user, isBootstrappedAdmin, isAdminDoc, meApproval, meAvatar]);

  const isApproved = Boolean(
    currentMember && (currentMember.approvalStatus === 'approved' || isAdmin)
  );
  const isActiveGuest = Boolean(!isApproved && currentGuest);
  const memoryWallOpen = useMemoryWallOpen();
  const canEnterRoom = Boolean(user && (isApproved || isActiveGuest));

  // The map and the retro games are loaded only when opened: fetch them quietly once, a few seconds in,
  // so an update that lands meanwhile can't leave this app without them (utils/lazyChunk.tsx).
  useEffect(() => {
    if (!isApproved) return;
    preloadSoon([GamesView, EventsView, JamiaView, FamilyTreeViewLazy, MemoryWallLazy, MapView, LocationPickerSheetLazy, RetroLauncherLazy, AdminPanel]);
  }, [isApproved]);

  // 3. Real-time Presence & Privacy-Safe Approximate Location on Open
  useEffect(() => {
    if (!user || (!isApproved && !isActiveGuest)) return;

    const targetPath = isApproved ? `members/${user.uid}` : `guestSessions/${user.uid}`;
    // Each write is read by every member's phone: skip repeats (pagehide + hidden both fire).
    let lastPresence: 'online' | 'offline' | null = null;
    const setPresence = (presence: 'online' | 'offline', extraStatus?: string) => {
      if (presence === lastPresence && !extraStatus) return;
      lastPresence = presence;
      const payload: Record<string, unknown> = {
        presence,
        lastSeen: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (extraStatus && isApproved) {
        payload.statusLocation = extraStatus;
      }
      updateDoc(doc(db, targetPath), payload).catch(() => {});
    };

    // Members: "online" now comes from the live hub, so only going away is written (for «آخر ظهور»).
    // Guests aren't on the hub and keep both writes.
    const writesOnline = !isApproved;
    if (writesOnline) setPresence('online');

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        setPresence('offline');
      } else if (writesOnline) {
        setPresence('online');
      } else {
        lastPresence = 'online';
      }
    };
    const onPageHide = () => setPresence('offline');

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      setPresence('offline');
    };
  }, [user, isApproved, isActiveGuest]);

  // 4. Listen to Shared Room Collections when allowed
  useEffect(() => {
    if (!authReady || !user || !canEnterRoom) return;

    const membersQuery = isAdmin
      ? query(collection(db, 'members'), limit(30))
      : query(
          collection(db, 'members'),
          where('approvalStatus', '==', 'approved'),
          limit(30)
        );

    const unsubMembers = onSnapshot(
      membersQuery,
      (snap) => {
        setMembers(snap.docs.map((d) => d.data() as Member));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'members')
    );

    const unsubGuests = onSnapshot(
      query(collection(db, 'guestSessions'), where('seatNumber', '>=', 1), limit(10)),
      (snap) => {
        setGuestSessions(snap.docs.map((d) => d.data() as GuestSession));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'guestSessions')
    );

    const unsubSettings = onSnapshot(
      doc(db, 'diwaniyaSettings', 'main'),
      (snap) => {
        if (snap.exists()) {
          setSettings(snap.data() as DiwaniyaSettings);
        }
      },
      () => {}
    );

    let unsubEvents = () => {};
    let unsubCollections = () => {};
    if (isApproved) {
      unsubEvents = onSnapshot(
        query(collection(db, 'events'), orderBy('dateTimeIso', 'asc'), limit(30)),
        (snap) => {
          setEvents(
            snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<FamilyEvent, 'id'>),
            }))
          );
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'events')
      );

      unsubCollections = onSnapshot(
        query(collection(db, 'collections'), orderBy('createdAt', 'desc'), limit(25)),
        (snap) => {
          setCollections(
            snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<JamiaCollection, 'id'>),
            }))
          );
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'collections')
      );
    }

    const unsubGroupMessages = onSnapshot(
      query(
        collection(db, 'groupMessages'),
        orderBy('createdAt', 'desc'),
        limit(40)
      ),
      (snap) => {
        setGroupMessages(snap.docs.map((d) => toGroupMessage(d.id, d.data())));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'groupMessages')
    );

    return () => {
      unsubMembers();
      unsubGuests();
      unsubSettings();
      unsubEvents();
      unsubCollections();
      unsubGroupMessages();
    };
  }, [authReady, user, canEnterRoom, isAdmin, isApproved]);

  // Unread السوالف (group + private) for the list rows and the nav badge.
  const chatUnread = useChatUnread(user?.uid ?? null, isApproved, groupMessages);

  const seatByUid = useMemo(() => buildSeatByUid(buildMemberByCharacterId(members)), [members]);

  // Push: keep this device's token fresh on each open (members and pending members).
  useEffect(() => {
    if (user && currentMember) refreshPushToken(user.uid);
  }, [user, Boolean(currentMember)]); // eslint-disable-line react-hooks/exhaustive-deps

  const pushPrefs = usePushPrefs(isApproved && user ? user.uid : null);

  // App icon badge = unread السوالف.
  useEffect(() => {
    if (isApproved) setBadgeCount(chatUnread.total);
  }, [isApproved, chatUnread.total]);

  useEffect(() => {
    if (activeTab !== 'chat') reportOpenView(null);
  }, [activeTab]);

  // Deep links from notification taps: "/?chat=dm&peer=…", "/?tab=events", "/?majlis=1", "/?story=…".
  useEffect(() => {
    const onSwMessage = (e: MessageEvent) => {
      const d = e.data as { type?: string; url?: string } | null;
      if (d?.type === 'alemara:navigate' && d.url) {
        try {
          setPendingLink(new URL(d.url, window.location.origin).search);
        } catch {
          // ignore
        }
      }
    };
    navigator.serviceWorker?.addEventListener('message', onSwMessage);
    return () => navigator.serviceWorker?.removeEventListener('message', onSwMessage);
  }, []);

  useEffect(() => {
    if (!pendingLink || !user || !isApproved) return;
    const params = new URLSearchParams(pendingLink);
    const chat = params.get('chat');
    const peerUid = params.get('peer');
    const tab = params.get('tab');
    if (chat === 'group') {
      setPrivateChatTarget(null);
      setForceGroupNonce((n) => n + 1);
      setActiveTab('chat');
    } else if (chat === 'dm' && peerUid) {
      const peer = members.find((m) => m.uid === peerUid);
      if (!peer) return; // wait for members to load
      setPrivateChatTarget(peer);
      setActiveTab('chat');
    } else if (tab === 'events' || tab === 'jamia' || tab === 'map') {
      setActiveTab(tab);
    } else if (tab === 'games') {
      for (const game of ['plot4', 'arcane', 'se2d', 'colorize', 'hand', 'trix'] as const) {
        const id = params.get(game);
        if (id && /^[A-Za-z0-9_-]{1,80}$/.test(id)) setGameLink({ game, id, nonce: Date.now() });
      }
      setActiveTab('games');
    } else if (params.get('majlis')) {
      setActiveTab('room');
      setMajlisNonce((n) => n + 1);
    } else if (params.get('story')) {
      setStoryRequest({ uid: params.get('story')!, nonce: Date.now() });
    } else if (params.get('admin') && isAdmin) {
      setShowAdminPanel(true);
    }
    // "?call=…" needs nothing: the ringing call shows by itself.
    setPendingLink(null);
    if (window.location.search && !params.get('guest')) window.history.replaceState({}, '', '/');
  }, [pendingLink, user, isApproved, isAdmin, members]);

  // One-time migration: legacy 'preset:*' avatar keys -> the character the member is
  // seated on (e.g. the sadr_admin -> 'char:azeez'). A member migrates himself; the
  // admin also migrates everyone else. Members who aren't seated keep the generic avatar.
  const presetMigratedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!user || !currentMember || currentMember.approvalStatus !== 'approved') return;
    members.forEach((m) => {
      if (m.approvalStatus !== 'approved' || !m.avatarKey.startsWith('preset:')) return;
      if (m.uid !== user.uid && !isAdmin) return;
      const seat = seatByUid.get(m.uid);
      if (!seat || presetMigratedRef.current.has(m.uid)) return;
      presetMigratedRef.current.add(m.uid);
      updateDoc(doc(db, 'members', m.uid), {
        avatarKey: `char:${seat}`,
        updatedAt: serverTimestamp(),
      }).catch(() => {
        // Refused or offline: don't retry on every change of the members list (it used to).
      });
    });
  }, [members, seatByUid, currentMember, user, isAdmin]);

  if (!authReady || (user && !profileLoaded)) {
    return (
      <div
        dir="rtl"
        className="min-h-screen bg-[#140C07] flex flex-col items-center justify-center p-6 text-center"
      >
        <Crown weight="duotone" className="h-16 w-16 text-[#D4AF37] animate-pulse" />
        <p className="mt-3 font-display text-2xl font-extrabold text-[#F3D98B] tracking-wide">
          الإمارة
        </p>
      </div>
    );
  }

  if (user && memberError && isQuotaError(memberError)) {
    return (
      <QuotaClosed
        onRetry={() => {
          setProfileLoaded(false);
          setMemberError(null);
          setMemberRetry((n) => n + 1);
        }}
      />
    );
  }

  if (user && memberError) {
    return (
      <div
        dir="rtl"
        role="alert"
        className="min-h-screen bg-[#140C07] flex flex-col items-center justify-center gap-4 p-6 text-center"
      >
        <Crown weight="duotone" className="h-14 w-14 text-[#D4AF37]" />
        <p className="font-display text-2xl font-extrabold text-[#F3D98B]">صار خطأ</p>
        <p dir="ltr" className="max-w-md break-words rounded-xl bg-[#1E130C] px-3 py-2 text-xs text-[#E8DAC6]">
          {memberError}
        </p>
        <button
          type="button"
          onClick={() => {
            // Back to the loading screen (not the sign-up one) while it reads again.
            setProfileLoaded(false);
            setMemberError(null);
            setMemberRetry((n) => n + 1);
          }}
          className="min-h-[48px] rounded-2xl bg-[#D4AF37] px-6 text-sm font-extrabold text-[#1A110B]"
        >
          حاول مرة ثانية
        </button>
      </div>
    );
  }

  if (!user || !canEnterRoom) {
    return (
      <>
        <AuthGate
          user={user}
          member={currentMember}
          isAdmin={isAdmin}
          guestInviteId={guestInviteParam}
          isActiveGuest={isActiveGuest}
          onGuestEntered={() => {
            window.history.replaceState({}, '', '/');
          }}
        />
        <OfflineIndicator />
      </>
    );
  }

  const navItems: { id: NavTab; label: string; icon: React.ReactNode }[] = isApproved
    ? [
        {
          id: 'room',
          label: 'الديوانية',
          icon: <House weight="duotone" className="h-6 w-6 text-[#D4AF37]" />,
        },
        {
          id: 'chat',
          label: 'السوالف',
          icon: <ChatsCircle weight="duotone" className="h-6 w-6 text-[#D4AF37]" />,
        },
        {
          id: 'map',
          label: 'الخريطة',
          icon: <MapTrifold weight="duotone" className="h-6 w-6 text-[#D4AF37]" />,
        },
        {
          id: 'events',
          label: 'المناسبات',
          icon: <CalendarHeart weight="duotone" className="h-6 w-6 text-[#D4AF37]" />,
        },
        {
          id: 'jamia',
          label: 'الجمعية',
          icon: <Coins weight="duotone" className="h-6 w-6 text-[#D4AF37]" />,
        },
        {
          id: 'games',
          label: 'الألعاب',
          icon: <GameController weight="duotone" className="h-6 w-6 text-[#D4AF37]" />,
        },
      ]
    : [
        {
          id: 'room',
          label: 'الديوانية',
          icon: <House weight="duotone" className="h-6 w-6 text-[#D4AF37]" />,
        },
        {
          id: 'chat',
          label: 'السوالف',
          icon: <ChatsCircle weight="duotone" className="h-6 w-6 text-[#D4AF37]" />,
        },
        {
          id: 'games',
          label: 'الألعاب',
          icon: <GameController weight="duotone" className="h-6 w-6 text-[#D4AF37]" />,
        },
      ];

  const myDisplayName = currentMember?.displayName || currentGuest?.guestName || 'ضيف';
  function openPrivateChat(target: Member) {
    setPrivateChatTarget(target);
    setActiveTab('chat');
  }
  const mySeat = currentMember ? seatByUid.get(currentMember.uid) : undefined;
  const myAvatarKey = mySeat ? `char:${mySeat}` : currentMember?.avatarKey || 'svg:5';

  return (
    <AvatarResolverProvider members={members}>
    <MemberNamesProvider members={members}>
    <LocationSharingProvider
      uid={user.uid}
      enabled={isApproved}
      members={members}
      myStatus={currentMember?.statusLocation}
      promptReady={splashUnmounted || activeTab !== 'room'}
    >
    <CallProvider
      enabled={isApproved}
      currentUid={user.uid}
      currentName={myDisplayName}
      currentAvatarKey={myAvatarKey}
      members={members}
      majlisOpenNonce={majlisNonce}
      toast={toast}
    >
    <StoriesProvider
      enabled={isApproved}
      currentUid={user.uid}
      currentName={myDisplayName}
      members={members}
      openUidRequest={storyRequest}
      toast={toast}
    >
    <RadioProvider
      enabled={isApproved}
      currentUid={user.uid}
      isAdmin={isAdmin}
      inRoom={activeTab === 'room'}
      hideMiniBar={viewport.keyboardOpen || (activeTab === 'chat' && chatThreadOpen)}
      groupMessages={groupMessages}
      toast={toast}
      onOpenRoom={() => setActiveTab('room')}
    >
    <MemberMenuProvider
      currentUid={user.uid}
      isAdmin={isAdmin}
      isGuest={isActiveGuest}
      members={members}
      mutedUids={pushPrefs.mutedUids}
      onStartPrivateChat={openPrivateChat}
      onMention={(m) => {
        setMentionDraft({ text: `@${m.displayName} `, nonce: Date.now() });
        setPrivateChatTarget(null);
        setForceGroupNonce((n) => n + 1);
        setActiveTab('chat');
      }}
      onShowOnMap={(m) => {
        setMapFocus({ uid: m.uid, nonce: Date.now() });
        setActiveTab('map');
      }}
      toast={toast}
    >
    <ViewportProvider value={viewport}>
    <div dir="rtl" className="min-h-screen diwaniya-wood-surface flex flex-col">
      {activeTab === 'room' ? (
        <DiwaniyaRoom
          currentUid={user.uid}
          currentMember={currentMember}
          currentGuest={currentGuest}
          isAdmin={isAdmin}
          isGuest={isActiveGuest}
          members={members}
          onlineUids={hubOnlineUids}
          guestSessions={guestSessions}
          groupMessages={groupMessages}
          events={events}
          collections={collections}
          onOpenEvent={(id) => {
            setEventFocus({ id, nonce: Date.now() });
            setActiveTab('events');
          }}
          onNavigateJamia={() => setActiveTab('jamia')}
          onStartPrivateChat={openPrivateChat}
          onOpenGroupChat={() => {
            setPrivateChatTarget(null);
            setForceGroupNonce((n) => n + 1);
            setActiveTab('chat');
          }}
          onNavigateEvents={() => setActiveTab('events')}
          onOpenMap={() => setActiveTab('map')}
          onOpenAdminPanel={() => setShowAdminPanel(true)}
          onSignOut={() => signOutWithPushCleanup()}
          assetsReady={assetsReady}
        />
      ) : activeTab === 'map' && isApproved ? (
        <ChunkBoundary>
        <React.Suspense
          fallback={
            <div className="fixed inset-x-0 top-0 bottom-14 flex items-center justify-center bg-[#0E0A07]">
              <span className="h-9 w-9 animate-spin rounded-full border-2 border-[#D4AF37] border-t-transparent" />
            </div>
          }
        >
          <MapView
            currentUid={user.uid}
            members={members}
            focusRequest={mapFocus}
            onStartPrivateChat={openPrivateChat}
            pinRequest={mapPin}
            onClearPin={() => setMapPin(null)}
            onBackToChat={() => {
              const peer = mapPin?.peer ?? null;
              setMapPin(null);
              if (peer) {
                setPrivateChatTarget(peer);
              } else {
                setPrivateChatTarget(null);
                setForceGroupNonce((n) => n + 1);
              }
              setActiveTab('chat');
            }}
          />
        </React.Suspense>
        </ChunkBoundary>
      ) : (
        <main
          className={
            activeTab === 'chat' && chatThreadOpen
              ? 'w-full flex-1'
              : 'mx-auto w-full max-w-5xl flex-1 px-3 sm:px-6 pt-safe pt-3 pb-24'
          }
          style={activeTab === 'chat' && chatThreadOpen ? undefined : { paddingBottom: 'calc(6rem + var(--radio-bar-h))' }}
        >
          {activeTab === 'chat' && (
            <ChatView
              currentUid={user.uid}
              currentName={myDisplayName}
              currentAvatarKey={myAvatarKey}
              isGuest={isActiveGuest}
              members={members}
              initialPrivateTarget={privateChatTarget}
              forceGroupNonce={forceGroupNonce}
              onClearInitialTarget={() => setPrivateChatTarget(null)}
              isAdmin={isAdmin}
              unreadGroup={chatUnread.group}
              unreadByThread={chatUnread.byThread}
              onMarkRead={chatUnread.markRead}
              mentionDraft={mentionDraft}
              onThreadOpenChange={setChatThreadOpen}
              onOpenLocation={
                isApproved
                  ? (req) => {
                      setMapPin({ ...req, nonce: Date.now() });
                      setActiveTab('map');
                    }
                  : undefined
              }
            />
          )}

          <ChunkBoundary>
          <React.Suspense fallback={<div className="py-16 flex justify-center"><span className="h-8 w-8 animate-spin rounded-full border-2 border-[#D4AF37] border-t-transparent" /></div>}>
          {activeTab === 'events' && currentMember && (
            <EventsView
              currentUid={user.uid}
              currentMember={currentMember}
              isAdmin={isAdmin}
              events={events}
              focus={eventFocus}
            />
          )}

          {activeTab === 'jamia' && currentMember && (
            <JamiaView
              currentUid={user.uid}
              currentMember={currentMember}
              isAdmin={isAdmin}
              members={members}
              collections={collections}
            />
          )}

          {activeTab === 'games' && (
            <GamesView currentUid={user.uid} isAdmin={isAdmin} canPlay={isApproved} members={members} openGame={gameLink} />
          )}
          </React.Suspense>
          </ChunkBoundary>
        </main>
      )}

      {isApproved && user && (
        <HandInviteBanner
          uid={user.uid}
          members={members}
          onOpen={(id) => {
            setGameLink({ game: 'hand', id, nonce: Date.now() });
            setActiveTab('games');
          }}
        />
      )}

      {/* جدار الذكريات: ينفتح من برواز الديوانية اليمين أو من زر رسالة البوت (للأعضاء بس) */}
      {isApproved && user && memoryWallOpen && (
        <ChunkBoundary>
          <React.Suspense fallback={null}>
            <MemoryWallLazy currentUid={user.uid} currentMember={currentMember} isAdmin={isAdmin} members={members} onClose={closeMemoryWall} />
          </React.Suspense>
        </ChunkBoundary>
      )}

      {isApproved && user && (
        <TrixInviteBanner
          uid={user.uid}
          members={members}
          onOpen={(id) => {
            setGameLink({ game: 'trix', id, nonce: Date.now() });
            setActiveTab('games');
          }}
        />
      )}

      {isApproved && user && (
        <GameInviteBanner
          uid={user.uid}
          members={members}
          openId={activeTab === 'games' ? gameLink?.id ?? null : null}
          onOpen={(game, id) => {
            setGameLink({ game, id, nonce: Date.now() });
            setActiveTab('games');
          }}
        />
      )}

      {/* Fixed Bottom Navigation Bar (6 Tabs) */}
      <nav
        ref={navRef}
        aria-label="التنقل الرئيسي"
        className={`app-bottom-nav fixed bottom-0 left-0 right-0 z-40 border-t border-[#D4AF37]/25 bg-[#140C07]/88 backdrop-blur-md pb-safe ${
          viewport.keyboardOpen ? 'hidden' : ''
        }`}
      >
        <div
          className={`mx-auto grid h-14 max-w-xl items-center px-0.5 ${
            navItems.length === 6 ? 'grid-cols-6' : 'grid-cols-3'
          }`}
        >
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-opacity ${
                  active ? 'opacity-100 text-[#F3D98B]' : 'opacity-65 text-[#B9A590] hover:opacity-100'
                }`}
              >
                <span className="relative">
                  {item.icon}
                  {item.id === 'chat' && chatUnread.total > 0 && (
                    <span className="absolute -top-1.5 -right-2.5 flex h-[17px] min-w-[17px] items-center justify-center rounded-full bg-[#E5484D] px-1 text-[10px] font-extrabold leading-none text-white ring-2 ring-[#140C07]">
                      {unreadLabel(chatUnread.total)}
                    </span>
                  )}
                </span>
                <span className="text-[11px] font-bold leading-tight tracking-tight whitespace-nowrap">
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Admin Panel Modal (triggered from حسابي for Admin only) */}
      <ChunkBoundary compact>
      <React.Suspense fallback={null}>
      {showAdminPanel && isAdmin && (
        <AdminPanel
          currentUid={user.uid}
          members={members}
          settings={settings}
          onClose={() => setShowAdminPanel(false)}
        />
      )}
      </React.Suspense>
      </ChunkBoundary>

      {/* Preload Splash Overlay until background and all 9 WebP characters finish decoding */}
      {!splashUnmounted && activeTab === 'room' && (
        <div
          dir="rtl"
          aria-hidden={assetsReady}
          className={`fixed inset-0 z-50 bg-[#140C07] flex flex-col items-center justify-center p-6 text-center transition-opacity duration-500 ${
            assetsReady ? 'opacity-0 pointer-events-none' : 'opacity-100'
          }`}
        >
          <Crown weight="duotone" className="h-16 w-16 text-[#D4AF37] animate-pulse" />
          <p className="mt-3 font-display text-2xl font-extrabold text-[#F3D98B] tracking-wide">
            الإمارة
          </p>
        </div>
      )}

      {appToast && (
        <SheetPortal>
          <div
            className="pointer-events-none fixed inset-x-0 z-[130] flex justify-center px-6"
            style={{ bottom: 'calc(env(safe-area-inset-bottom) + 96px)' }}
          >
            <span className="chat-pop-in rounded-full border border-[#D4AF37]/30 bg-[#2B1D13]/95 px-4 py-2 text-center text-[14px] font-bold text-[#F7EFE4] shadow-[0_8px_24px_rgba(0,0,0,0.5)]">
              {appToast}
            </span>
          </div>
        </SheetPortal>
      )}

      <OfflineIndicator />
      <SharedStickerHost uid={user?.uid ?? null} enabled={isApproved} isAdmin={isAdmin} />
      {user && <OnboardingBanner uid={user.uid} enabled={isApproved} />}
    </div>
    </ViewportProvider>
    </MemberMenuProvider>
    </RadioProvider>
    </StoriesProvider>
    </CallProvider>
    </LocationSharingProvider>
    </MemberNamesProvider>
    </AvatarResolverProvider>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <DiwaniyaAppShell />
    </ErrorBoundary>
  );
}
