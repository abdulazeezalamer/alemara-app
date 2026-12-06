import { initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  GoogleAuthProvider,
  setPersistence,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';
import defaultFirebaseConfig from '../firebase-applet-config.json';

/**
 * ============================================================================
 * ملف إعدادات Firebase الوحيد لتطبيق «الإمارة»
 * يمكنك استبدال القيم أدناه بمفاتيح مشروعك الخاص في Firebase بسهولة.
 * ============================================================================
 */
export const FIREBASE_CONFIG = {
  apiKey: defaultFirebaseConfig.apiKey,
  authDomain: defaultFirebaseConfig.authDomain,
  projectId: defaultFirebaseConfig.projectId,
  storageBucket: defaultFirebaseConfig.storageBucket,
  messagingSenderId: defaultFirebaseConfig.messagingSenderId,
  appId: defaultFirebaseConfig.appId,
  firestoreDatabaseId: defaultFirebaseConfig.firestoreDatabaseId,
};

// البريد الإلكتروني ورقم هاتف مدير الديوانية الأساسي (عبدالعزيز)
export const ADMIN_BOOTSTRAP_EMAIL = 'Stararabss@gmail.com';
export const ADMIN_BOOTSTRAP_PHONE = '+9647710777768';

const app = initializeApp(FIREBASE_CONFIG);
export const firebaseApp = app;

// Documents are kept on the phone (IndexedDB): reopening the app within 30 minutes only reads
// what changed, instead of every listener's whole result again (the free read quota).
function firestoreSettings() {
  const base = { experimentalForceLongPolling: true };
  try {
    if (typeof indexedDB === 'undefined') return base;
    return { ...base, localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) };
  } catch {
    return base;
  }
}

export const db = FIREBASE_CONFIG.firestoreDatabaseId
  ? initializeFirestore(app, firestoreSettings(), FIREBASE_CONFIG.firestoreDatabaseId)
  : initializeFirestore(app, firestoreSettings());

export const auth = getAuth(app);
auth.languageCode = 'ar';
setPersistence(auth, browserLocalPersistence).catch(() => {
  // Fallback quietly if browser restricts persistence in private browsing
});

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<boolean> {
  const attempt = async () => {
    await getDocFromServer(doc(db, 'test', 'connection'));
  };

  try {
    await attempt();
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      if (typeof navigator !== 'undefined' && navigator.onLine) {
        await new Promise((resolve) => setTimeout(resolve, 1200));
        try {
          await attempt();
          return true;
        } catch (retryError) {
          if (
            retryError instanceof Error &&
            retryError.message.includes('the client is offline')
          ) {
            console.error('يرجى التحقق من إعدادات الاتصال بـ Firebase.');
            return false;
          }
          return true;
        }
      }
      console.error('يرجى التحقق من إعدادات الاتصال بـ Firebase.');
      return false;
    }
    return true;
  }
}

testConnection();
