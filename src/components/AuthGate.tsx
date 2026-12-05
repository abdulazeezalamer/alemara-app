import React, { useEffect, useRef, useState } from 'react';
import {
  ConfirmationResult,
  RecaptchaVerifier,
  signInWithPhoneNumber,
  signInWithPopup,
  User,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  Clock,
  Phone,
  ShieldCheck,
  SignOut,
  Sparkle,
  UserCheck,
  UserMinus,
} from '@phosphor-icons/react';
import {
  ADMIN_BOOTSTRAP_EMAIL,
  ADMIN_BOOTSTRAP_PHONE,
  auth,
  db,
  FIREBASE_CONFIG,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from '../firebaseConfig';
import { GuestInvite, Member, VALIDATION_LIMITS } from '../types/diwaniya';
import { AVATAR_PRESET_OPTIONS, CharacterAvatar } from './CharacterAvatar';
import { NotificationSettings } from './NotificationSettings';
import { pushUrls, sendPush, signOutWithPushCleanup } from '../utils/push';
import { PWAInstallButton } from './PWABanner';

interface AuthGateProps {
  user: User | null;
  member: Member | null;
  isAdmin: boolean;
  guestInviteId: string | null;
  isActiveGuest: boolean;
  onGuestEntered: () => void;
}

export const AuthGate: React.FC<AuthGateProps> = ({
  user,
  member,
  isAdmin,
  guestInviteId,
  isActiveGuest,
  onGuestEntered,
}) => {
  const [authTab, setAuthTab] = useState<'google' | 'phone'>('google');
  const [phoneInput, setPhoneInput] = useState('+964');
  const [otpCode, setOtpCode] = useState('');
  const [confirmation, setConfirmation] = useState<ConfirmationResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [phoneProviderMissing, setPhoneProviderMissing] = useState(false);
  const [phoneRawError, setPhoneRawError] = useState('');

  // Profile completion / registration state
  const [displayName, setDisplayName] = useState('');
  const [avatarKey, setAvatarKey] = useState('char:badr');
  const [inviteInfo, setInviteInfo] = useState<GuestInvite | null>(null);
  const [inviteError, setInviteError] = useState('');

  const recaptchaRef = useRef<RecaptchaVerifier | null>(null);
  const recaptchaHostRef = useRef<HTMLDivElement | null>(null);
  const recaptchaChildRef = useRef<HTMLDivElement | null>(null);

  const clearRecaptcha = () => {
    if (recaptchaRef.current) {
      try {
        recaptchaRef.current.clear();
      } catch {
        // Ignore widget clear errors
      }
      recaptchaRef.current = null;
    }
    if (recaptchaChildRef.current) {
      recaptchaChildRef.current.remove();
      recaptchaChildRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      clearRecaptcha();
    };
  }, []);

  const isBootstrapUser = Boolean(
    user &&
      ((user.email?.toLowerCase() === ADMIN_BOOTSTRAP_EMAIL.toLowerCase() &&
        user.emailVerified) ||
        user.phoneNumber === ADMIN_BOOTSTRAP_PHONE)
  );

  useEffect(() => {
    if (!user || displayName) return;
    if (isBootstrapUser || isAdmin) {
      setDisplayName('عبدالعزيز');
    } else if (user.displayName) {
      setDisplayName(user.displayName.slice(0, VALIDATION_LIMITS.NAME_MAX));
    }
  }, [user, displayName, isAdmin, isBootstrapUser]);

  useEffect(() => {
    if (!user || !guestInviteId) return;
    let active = true;
    const loadInvite = async () => {
      try {
        const snap = await getDoc(doc(db, 'guestInvites', guestInviteId));
        if (!active) return;
        if (!snap.exists()) {
          setInviteError('رابط الضيافة غير موجود أو منتهي الصلاحية.');
          return;
        }
        const data = snap.data() as GuestInvite;
        if (data.status === 'expired' || data.expiresAtMs < Date.now()) {
          setInviteError('انتهت صلاحية دعوة الضيافة.');
          return;
        }
        if (data.status === 'active' && data.guestUid && data.guestUid !== user.uid) {
          setInviteError('تم استخدام هذا المقعد من قبل ضيف آخر.');
          return;
        }
        setInviteInfo(data);
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, `guestInvites/${guestInviteId}`);
      }
    };
    loadInvite();
    return () => {
      active = false;
    };
  }, [user, guestInviteId]);

  const handleGoogleSignIn = async () => {
    setErrorMsg('');
    setPhoneProviderMissing(false);
    setLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'تعذر تسجيل الدخول عبر Google';
      if (msg.includes('popup-closed')) {
        setErrorMsg('تم إغلاق نافذة تسجيل الدخول قبل إتمام العملية.');
      } else if (msg.includes('popup-blocked')) {
        setErrorMsg(
          'المتصفح منع النافذة المنبثقة. يرجى السماح بالنوافذ المنبثقة لهذا الموقع أو فتح التطبيق في متصفح Safari مباشرة.'
        );
      } else if (msg.includes('unauthorized-domain')) {
        setErrorMsg(
          'هذا النطاق غير مضاف في Firebase Console -> Authentication -> Settings -> Authorized domains.'
        );
      } else {
        setErrorMsg(msg);
      }
    } finally {
      setLoading(false);
    }
  };

  const getOrCreateRecaptcha = (): RecaptchaVerifier => {
    if (recaptchaRef.current) {
      return recaptchaRef.current;
    }
    const host = recaptchaHostRef.current;
    if (!host) {
      throw new Error('تعذر تهيئة عنصر التحقق الأمني');
    }
    // Always mount into a brand-new child element so it is never rendered twice in the same element
    if (recaptchaChildRef.current) {
      recaptchaChildRef.current.remove();
      recaptchaChildRef.current = null;
    }
    const freshEl = document.createElement('div');
    host.appendChild(freshEl);
    recaptchaChildRef.current = freshEl;

    const verifier = new RecaptchaVerifier(auth, freshEl, {
      size: 'invisible',
    });
    recaptchaRef.current = verifier;
    return verifier;
  };

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setPhoneProviderMissing(false);
    const normalized = phoneInput.trim().replace(/\s+/g, '');
    if (normalized.length < 8 || !normalized.startsWith('+')) {
      setErrorMsg('يرجى إدخال رقم الهاتف بصيغة دولية مثل 9647701234567+');
      return;
    }
    setLoading(true);
    try {
      const verifier = getOrCreateRecaptcha();
      const res = await signInWithPhoneNumber(auth, normalized, verifier);
      setConfirmation(res);
    } catch (err: unknown) {
      // Clear before creating a new one on retry
      clearRecaptcha();
      const fbCode = (err as { code?: string })?.code || '';
      const msg = err instanceof Error ? err.message : 'تعذر إرسال رمز التحقق';
      const combined = `${fbCode} ${msg}`;
      if (combined.includes('operation-not-allowed')) {
        setPhoneProviderMissing(true);
        setPhoneRawError(combined.trim());
        setErrorMsg('');
      } else if (combined.includes('billing-not-enabled')) {
        setErrorMsg(
          'إرسال رسائل SMS الحقيقية يتطلب تفعيل خطة Blaze في Firebase، أو يمكنك إضافة رقم هاتفك ضمن "Phone numbers for testing" في إعدادات Phone بـ Firebase Console، أو الدخول بحساب Google مباشرة.'
        );
      } else if (combined.includes('unauthorized-domain') || combined.includes('captcha-check-failed')) {
        setErrorMsg(
          `تأكد من إضافة نطاق التطبيق الحالي ضمن Authorized domains في Firebase Authentication، أو جرّب الدخول بحساب Google. (${fbCode || msg})`
        );
      } else if (combined.includes('invalid-phone-number')) {
        setErrorMsg('رقم الهاتف غير صالح. تأكد من كتابة رمز الدولة مثل 964+ متبوعاً بالرقم دون الصفر الأول.');
      } else if (combined.includes('too-many-requests')) {
        setErrorMsg('تم إرسال عدة محاولات متتالية، يرجى الانتظار قليلاً ثم إعادة المحاولة.');
      } else {
        setErrorMsg(msg);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmation || !otpCode.trim()) return;
    setErrorMsg('');
    setLoading(true);
    try {
      await confirmation.confirm(otpCode.trim());
    } catch {
      setErrorMsg('رمز التحقق غير صحيح، يرجى المحاولة مرة أخرى.');
    } finally {
      setLoading(false);
    }
  };

  const handleRegisterMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const cleanName = displayName.trim().slice(0, VALIDATION_LIMITS.NAME_MAX);
    if (!cleanName) {
      setErrorMsg('يرجى كتابة اسمك كما يعرفك أهل الديوانية.');
      return;
    }
    setLoading(true);
    setErrorMsg('');
    try {
      const isBootstrapAdmin = isBootstrapUser;

      if (isBootstrapAdmin) {
        await setDoc(doc(db, 'admins', user.uid), {
          uid: user.uid,
          email: user.email || '',
          createdAt: serverTimestamp(),
        });
      }

      const isAdminAccount = isAdmin || isBootstrapAdmin;

      await setDoc(doc(db, 'members', user.uid), {
        uid: user.uid,
        displayName: cleanName,
        seatRole: isAdminAccount ? 'sadr_admin' : 'member',
        seatSide: isAdminAccount ? 'center' : 'right',
        seatOrder: isAdminAccount ? 1 : 5,
        avatarKey: isAdminAccount ? 'char:azeez' : avatarKey,
        approvalStatus: isAdminAccount ? 'approved' : 'pending',
        presence: 'online',
        statusLocation: 'بالبيت',
        lastSeen: serverTimestamp(),
        joinedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (!isAdminAccount) {
        // Let the admin know someone is waiting at the door.
        sendPush({
          type: 'approval',
          title: 'طلب انضمام جديد',
          body: `${cleanName} يبي يدخل الديوانية، وافق عليه`,
          url: pushUrls.admin(),
          tag: `approval-${user.uid}`,
        });
      }

      await setDoc(doc(db, 'memberPrivate', user.uid), {
        uid: user.uid,
        email: user.email || '',
        phone: user.phoneNumber || '',
        updatedAt: serverTimestamp(),
      });

      if (isAdminAccount) {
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
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `members/${user.uid}`);
    } finally {
      setLoading(false);
    }
  };

  const handleJoinAsGuest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !inviteInfo) return;
    const cleanName = displayName.trim().slice(0, VALIDATION_LIMITS.NAME_MAX);
    if (!cleanName) {
      setErrorMsg('يرجى إدخال اسمك للانضمام كمقعد ضيف.');
      return;
    }
    setLoading(true);
    setErrorMsg('');
    try {
      if (inviteInfo.status === 'open') {
        await updateDoc(doc(db, 'guestInvites', inviteInfo.inviteId), {
          guestUid: user.uid,
          guestName: cleanName,
          status: 'active',
          updatedAt: serverTimestamp(),
        });
      }
      await setDoc(doc(db, 'guestSessions', user.uid), {
        uid: user.uid,
        inviteId: inviteInfo.inviteId,
        guestName: cleanName,
        seatNumber: inviteInfo.seatNumber,
        presence: 'online',
        expiresAtMs: inviteInfo.expiresAtMs,
        lastSeen: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      onGuestEntered();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `guestSessions/${user.uid}`);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      dir="rtl"
      className="min-h-screen diwaniya-wood-surface flex flex-col justify-between p-4 sm:p-6"
    >
      <div className="mx-auto flex w-full max-w-lg items-center justify-between pt-safe">
        <div className="flex items-center gap-2.5">
          <img draggable={false} src="/icon.svg" alt="الإمارة" className="h-9 w-9 rounded-xl" />
          <span className="font-display text-lg font-extrabold text-[#F3D98B]">
            الإمارة
          </span>
        </div>
        <div className="flex items-center gap-2">
          <PWAInstallButton />
          {user && (
            <button
              type="button"
              onClick={() => signOutWithPushCleanup()}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-[#D4AF37]/25 px-3 text-xs font-medium text-[#B9A590] hover:text-white"
            >
              <SignOut weight="duotone" className="h-4 w-4 text-[#D4AF37]" />
              <span>خروج</span>
            </button>
          )}
        </div>
      </div>

      <main className="mx-auto my-auto w-full max-w-md py-8">
        <div className="rounded-3xl border border-[#D4AF37]/30 bg-[#1E130C]/95 p-6 sm:p-8 shadow-2xl">
          {/* 1. Not Signed In */}
          {!user && (
            <>
              <div className="text-center">
                <p className="text-xs font-medium text-[#D4AF37]">
                  مجلس العائلة الخاص
                </p>
                <h1 className="mt-1 font-display text-2xl sm:text-3xl font-extrabold text-[#F7EFE4]">
                  ارحب في ديوانية الإمارة
                </h1>
                <p className="mt-2 text-sm leading-relaxed text-[#B9A590]">
                  {guestInviteId
                    ? 'تمت دعوتك للجلوس في مقعد الضيوف. سجّل دخولك للمشاركة في الدردشة.'
                    : 'سجّل دخولك للانضمام إلى مجلس الشباب، الدردشة، المناسبات، والجمعية.'}
                </p>
              </div>

              <div className="mt-6 grid grid-cols-2 gap-1.5 rounded-xl bg-[#140C07] p-1 border border-[#D4AF37]/15">
                <button
                  type="button"
                  onClick={() => {
                    setAuthTab('google');
                    setErrorMsg('');
                    setPhoneProviderMissing(false);
                  }}
                  className={`min-h-[44px] rounded-lg text-xs font-bold transition-colors ${
                    authTab === 'google'
                      ? 'bg-[#8B1E1E] text-[#FFF8EB]'
                      : 'text-[#B9A590] hover:text-white'
                  }`}
                >
                  حساب Google
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthTab('phone');
                    setErrorMsg('');
                  }}
                  className={`min-h-[44px] rounded-lg text-xs font-bold transition-colors ${
                    authTab === 'phone'
                      ? 'bg-[#8B1E1E] text-[#FFF8EB]'
                      : 'text-[#B9A590] hover:text-white'
                  }`}
                >
                  رقم الهاتف
                </button>
              </div>

              {phoneProviderMissing && (
                <div className="mt-4 rounded-2xl border border-[#D4AF37]/40 bg-[#2A1B12] p-4 text-xs leading-relaxed text-[#F7EFE4] space-y-3">
                  <p className="font-bold text-[#F3D98B]">
                    يجب تفعيل منطقة العراق (+964) في سياسة SMS:
                  </p>
                  <ol className="space-y-1.5 text-[#B9A590] list-decimal list-inside">
                    <li>
                      افتح صفحة <strong>Settings</strong> في Firebase Authentication للمشروع{' '}
                      <span dir="ltr" className="font-mono text-[#F7EFE4]">
                        {FIREBASE_CONFIG.projectId}
                      </span>
                    </li>
                    <li>
                      اختر <strong>SMS region policy</strong> ثم اختر <strong>Allow</strong> وأضف <strong>Iraq (+964)</strong> (أو اختر Deny واتركها فارغة) ثم <strong>Save</strong>.
                    </li>
                    <li>
                      بعدها سيعمل رقمك التجريبي والحقيقي فوراً، أو يمكنك الدخول الآن بحساب Google.
                    </li>
                  </ol>
                  {phoneRawError && (
                    <p dir="ltr" className="rounded-lg bg-[#140C07] px-2.5 py-1.5 font-mono text-[10px] text-amber-200/80 break-all">
                      {phoneRawError}
                    </p>
                  )}
                  <div className="flex flex-col gap-2 pt-1">
                    <button
                      type="button"
                      disabled={loading}
                      onClick={handleGoogleSignIn}
                      className="w-full min-h-[44px] rounded-xl bg-[#D4AF37] px-3 text-xs font-extrabold text-[#1A110B]"
                    >
                      الدخول السريع بحساب Google الآن
                    </button>
                    <a
                      draggable={false}
                      href={`https://console.firebase.google.com/project/${FIREBASE_CONFIG.projectId}/authentication/settings`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full min-h-[40px] flex items-center justify-center rounded-xl border border-[#D4AF37]/30 text-xs font-semibold text-[#F3D98B]"
                    >
                      فتح SMS region policy في Firebase
                    </a>
                  </div>
                </div>
              )}

              {errorMsg && (
                <div className="mt-4 rounded-xl border border-red-500/40 bg-red-950/50 p-3 text-xs leading-relaxed text-red-200">
                  {errorMsg}
                </div>
              )}

              {authTab === 'google' ? (
                <div className="mt-6 space-y-3">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={handleGoogleSignIn}
                    className="w-full min-h-[48px] flex items-center justify-center gap-3 rounded-xl bg-[#D4AF37] px-4 py-3 text-sm font-extrabold text-[#1A110B] shadow-lg transition-transform active:scale-[0.98] disabled:opacity-60"
                  >
                    <ShieldCheck weight="duotone" className="h-5 w-5 text-[#1A110B]" />
                    <span>{loading ? 'جاري الدخول...' : 'الدخول بحساب Google'}</span>
                  </button>
                </div>
              ) : (
                <div className="mt-6">
                  {!confirmation ? (
                    <form onSubmit={handleSendOtp} className="space-y-4">
                      <div>
                        <label className="block text-xs font-semibold text-[#B9A590] mb-1.5">
                          رقم الهاتف (بالصيغة الدولية)
                        </label>
                        <div className="relative">
                          <Phone weight="duotone" className="absolute right-3.5 top-3.5 h-4 w-4 text-[#D4AF37]" />
                          <input
                            type="tel"
                            dir="ltr"
                            value={phoneInput}
                            onChange={(e) => setPhoneInput(e.target.value)}
                            placeholder="+9647701234567"
                            className="w-full min-h-[46px] rounded-xl border border-[#D4AF37]/30 bg-[#140C07] pr-10 pl-3 text-left text-sm text-white focus:border-[#D4AF37] focus:outline-none"
                          />
                        </div>
                      </div>
                      <button
                        type="submit"
                        disabled={loading}
                        className="w-full min-h-[48px] rounded-xl bg-[#D4AF37] text-sm font-extrabold text-[#1A110B] disabled:opacity-60"
                      >
                        {loading ? 'جاري الإرسال...' : 'إرسال رمز التحقق'}
                      </button>
                    </form>
                  ) : (
                    <form onSubmit={handleVerifyOtp} className="space-y-4">
                      <div>
                        <label className="block text-xs font-semibold text-[#B9A590] mb-1.5">
                          رمز التحقق (SMS)
                        </label>
                        <input
                          type="text"
                          dir="ltr"
                          value={otpCode}
                          onChange={(e) => setOtpCode(e.target.value)}
                          placeholder="123456"
                          className="w-full min-h-[46px] rounded-xl border border-[#D4AF37]/30 bg-[#140C07] px-4 text-center text-lg tracking-widest text-white focus:border-[#D4AF37] focus:outline-none"
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={loading}
                        className="w-full min-h-[48px] rounded-xl bg-[#D4AF37] text-sm font-extrabold text-[#1A110B] disabled:opacity-60"
                      >
                        {loading ? 'جاري التحقق...' : 'تأكيد الرمز'}
                      </button>
                    </form>
                  )}
                </div>
              )}
              <div ref={recaptchaHostRef} />
            </>
          )}

          {/* 2. Signed in + Guest Invite Flow */}
          {user && !member && guestInviteId && !isActiveGuest && (
            <div>
              <h2 className="font-display text-xl font-bold text-[#F3D98B] text-center">
                دخول مقعد الضيف
              </h2>
              {inviteError ? (
                <div className="mt-4 rounded-xl border border-red-500/40 bg-red-950/50 p-4 text-center text-sm text-red-200">
                  {inviteError}
                </div>
              ) : inviteInfo ? (
                <form onSubmit={handleJoinAsGuest} className="mt-5 space-y-4">
                  <p className="text-xs text-center text-[#B9A590]">
                    دعوة من {inviteInfo.createdByName} — مقعد الضيف رقم {inviteInfo.seatNumber}
                  </p>
                  <div>
                    <label className="block text-xs font-semibold text-[#B9A590] mb-1.5">
                      اسمك في الديوانية
                    </label>
                    <input
                      type="text"
                      maxLength={VALIDATION_LIMITS.NAME_MAX}
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="مثال: مصطفى علاء"
                      className="w-full min-h-[46px] rounded-xl border border-[#D4AF37]/30 bg-[#140C07] px-4 text-sm text-white focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>
                  {errorMsg && (
                    <p className="text-xs text-red-300">{errorMsg}</p>
                  )}
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full min-h-[48px] rounded-xl bg-[#D4AF37] text-sm font-extrabold text-[#1A110B]"
                  >
                    {loading ? 'جاري الدخول...' : 'الجلوس في مقعد الضيف'}
                  </button>
                </form>
              ) : (
                <p className="mt-4 text-center text-sm text-[#B9A590]">
                  جاري التحقق من رابط الدعوة...
                </p>
              )}
            </div>
          )}

          {/* 3. Signed in + New Family Member Registration */}
          {user && !member && !guestInviteId && (
            <form onSubmit={handleRegisterMember} className="space-y-5">
              <div className="text-center">
                <Sparkle weight="duotone" className="mx-auto h-7 w-7 text-[#D4AF37]" />
                <h2 className="mt-2 font-display text-xl font-bold text-[#F7EFE4]">
                  {isBootstrapUser
                    ? 'إعداد حساب مدير الديوانية (عبدالعزيز)'
                    : 'طلب الانضمام للعائلة'}
                </h2>
                <p className="mt-1 text-xs text-[#B9A590]">
                  {isBootstrapUser
                    ? 'ارحب يا عبدالعزيز، ثبّت اسمك وشخصيتك لافتتاح الديوانية'
                    : 'اختر اسمك وشخصيتك المبدئية لين يعتمدها مدير الديوانية عبدالعزيز'}
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#B9A590] mb-1.5">
                  اسمك أو كنيتك
                </label>
                <input
                  type="text"
                  maxLength={VALIDATION_LIMITS.NAME_MAX}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="مثال: أبو فهد"
                  className="w-full min-h-[46px] rounded-xl border border-[#D4AF37]/30 bg-[#140C07] px-4 text-sm text-white focus:border-[#D4AF37] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#B9A590] mb-2">
                  اختر شخصية مبدئية
                </label>
                <div className="grid grid-cols-5 gap-2">
                  {AVATAR_PRESET_OPTIONS.slice(0, 5).map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setAvatarKey(opt.key)}
                      className={`flex flex-col items-center rounded-xl p-1.5 border transition-colors ${
                        avatarKey === opt.key
                          ? 'border-[#D4AF37] bg-[#D4AF37]/15'
                          : 'border-transparent bg-[#140C07]'
                      }`}
                    >
                      <CharacterAvatar
                        avatarKey={opt.key}
                        name={opt.label}
                        sizeClass="h-11 w-11"
                      />
                    </button>
                  ))}
                </div>
              </div>

              {errorMsg && <p className="text-xs text-red-300">{errorMsg}</p>}

              <button
                type="submit"
                disabled={loading}
                className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#D4AF37] text-sm font-extrabold text-[#1A110B] disabled:opacity-60"
              >
                <UserCheck weight="duotone" className="h-5 w-5 text-[#1A110B]" />
                <span>
                  {loading
                    ? 'جاري الحفظ...'
                    : isBootstrapUser
                      ? 'افتتاح الديوانية'
                      : 'إرسال طلب الانضمام'}
                </span>
              </button>
            </form>
          )}

          {/* 4. Pending Approval */}
          {user && member && member.approvalStatus === 'pending' && (
            <div className="text-center py-4">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#D4AF37]/15 text-[#F3D98B]">
                <Clock weight="duotone" className="h-7 w-7 text-[#D4AF37]" />
              </div>
              <h2 className="mt-4 font-display text-xl font-bold text-[#F7EFE4]">
                حياك الله يا {member.displayName}
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-[#B9A590]">
                طلبك وصل إلى مدير الديوانية (عبدالعزيز) وبانتظار الموافقة لتحديد مقعدك في المجلس.
              </p>
              <div className="mt-5 text-right">
                <p className="mb-2 text-center text-[12.5px] text-[#B9A590]">
                  فعّل الإشعارات عشان تدري أول ما ينقبل طلبك
                </p>
                <NotificationSettings uid={user.uid} />
              </div>
            </div>
          )}

          {/* 5. Removed Member */}
          {user && member && member.approvalStatus === 'removed' && (
            <div className="text-center py-4">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#8B1E1E]/30 text-red-300">
                <UserMinus weight="duotone" className="h-7 w-7 text-[#D4AF37]" />
              </div>
              <h2 className="mt-4 font-display text-xl font-bold text-[#F7EFE4]">
                تم إيقاف العضوية
              </h2>
              <p className="mt-2 text-sm text-[#B9A590]">
                تمت إزالة هذا الحساب من قائمة ديوانية الإمارة بواسطة المدير.
              </p>
            </div>
          )}
        </div>
      </main>

      <footer className="pb-safe text-center text-xs text-[#8E7963]">
        ديوانية الإمارة — مجلس العائلة الخاص
      </footer>
    </div>
  );
};
