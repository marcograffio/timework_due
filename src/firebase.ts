import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  inMemoryPersistence,
  sendEmailVerification,
  sendPasswordResetEmail,
  setPersistence,
  signOut as firebaseSignOut,
  updateProfile,
  type ActionCodeSettings,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = (() => {
  try {
    return initializeFirestore(
      app,
      {
        experimentalAutoDetectLongPolling: true,
        localCache: memoryLocalCache(),
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
})();
export const auth = getAuth(app);
auth.languageCode = 'it';
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export function buildAppReturnUrl(
  returnPath?: string,
  params?: Record<string, string>
): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const basePath =
      returnPath && returnPath.startsWith('/')
        ? returnPath
        : window.location.pathname || '/';
    const url = new URL(basePath, window.location.origin);
    if (params) {
      for (const [key, value] of Object.entries(params)) {
        if (value) {
          url.searchParams.set(key, value);
        }
      }
    }
    return url.toString();
  } catch {
    return null;
  }
}

export interface EmailActionSendResult {
  usedContinueUrl: boolean;
  continueUrl: string | null;
  unauthorizedContinueDomain: boolean;
}

function getFirebaseErrorCode(err: unknown): string {
  return typeof err === 'object' && err && 'code' in err
    ? String((err as { code?: unknown }).code)
    : '';
}

export async function sendPasswordResetWithReturn(
  email: string,
  returnPath?: string
): Promise<EmailActionSendResult> {
  const cleanEmail = email.trim().toLowerCase();
  const continueUrl = buildAppReturnUrl(returnPath, { passwordReset: 'done' });
  if (!continueUrl) {
    await sendPasswordResetEmail(auth, cleanEmail);
    return {
      usedContinueUrl: false,
      continueUrl: null,
      unauthorizedContinueDomain: false,
    };
  }
  const actionCodeSettings: ActionCodeSettings = {
    url: continueUrl,
    handleCodeInApp: false,
  };
  try {
    await sendPasswordResetEmail(auth, cleanEmail, actionCodeSettings);
    return {
      usedContinueUrl: true,
      continueUrl,
      unauthorizedContinueDomain: false,
    };
  } catch (err) {
    const code = getFirebaseErrorCode(err);
    if (
      code === 'auth/unauthorized-continue-uri' ||
      code === 'auth/invalid-continue-uri' ||
      code === 'auth/missing-continue-uri'
    ) {
      await sendPasswordResetEmail(auth, cleanEmail);
      return {
        usedContinueUrl: false,
        continueUrl,
        unauthorizedContinueDomain: code === 'auth/unauthorized-continue-uri',
      };
    }
    throw err;
  }
}

export async function sendEmailVerificationWithReturn(
  targetUser: User,
  returnPath?: string
): Promise<EmailActionSendResult> {
  const continueUrl = buildAppReturnUrl(returnPath, { emailVerified: 'done' });
  if (!continueUrl) {
    await sendEmailVerification(targetUser);
    return {
      usedContinueUrl: false,
      continueUrl: null,
      unauthorizedContinueDomain: false,
    };
  }
  const actionCodeSettings: ActionCodeSettings = {
    url: continueUrl,
    handleCodeInApp: false,
  };
  try {
    await sendEmailVerification(targetUser, actionCodeSettings);
    return {
      usedContinueUrl: true,
      continueUrl,
      unauthorizedContinueDomain: false,
    };
  } catch (err) {
    const code = getFirebaseErrorCode(err);
    if (
      code === 'auth/unauthorized-continue-uri' ||
      code === 'auth/invalid-continue-uri' ||
      code === 'auth/missing-continue-uri'
    ) {
      await sendEmailVerification(targetUser);
      return {
        usedContinueUrl: false,
        continueUrl,
        unauthorizedContinueDomain: code === 'auth/unauthorized-continue-uri',
      };
    }
    throw err;
  }
}

const PROVISIONER_APP_NAME = 'employee-provisioner';

export type ProvisionEmployeeAuthResult =
  | { status: 'created'; uid: string; verificationEmailSent: boolean }
  | { status: 'already_exists' };

/**
 * Provisions a new Firebase Auth account for an employee using an isolated
 * in-memory secondary Firebase App instance so the active Admin/Superadmin
 * session in the primary app is never interrupted or replaced.
 */
export async function provisionEmployeeAuthAccount(
  email: string,
  tempPassword: string,
  fullName: string
): Promise<ProvisionEmployeeAuthResult> {
  const secondaryApp = getApps().some((a) => a.name === PROVISIONER_APP_NAME)
    ? getApp(PROVISIONER_APP_NAME)
    : initializeApp(firebaseConfig, PROVISIONER_APP_NAME);

  const secondaryAuth = getAuth(secondaryApp);
  secondaryAuth.languageCode = 'it';
  await setPersistence(secondaryAuth, inMemoryPersistence);

  const cleanEmail = email.trim().toLowerCase();
  try {
    const cred = await createUserWithEmailAndPassword(
      secondaryAuth,
      cleanEmail,
      tempPassword
    );
    if (fullName.trim()) {
      await updateProfile(cred.user, {
        displayName: fullName.trim().slice(0, 120),
      }).catch(() => {});
    }
    let verificationEmailSent = false;
    try {
      await sendEmailVerificationWithReturn(cred.user, '/');
      verificationEmailSent = true;
    } catch {
      verificationEmailSent = false;
    }
    return {
      status: 'created',
      uid: cred.user.uid,
      verificationEmailSent,
    };
  } catch (err) {
    const code =
      typeof err === 'object' && err && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';
    if (code === 'auth/email-already-in-use') {
      return { status: 'already_exists' };
    }
    throw err;
  } finally {
    await firebaseSignOut(secondaryAuth).catch(() => {});
  }
}

export const BOOTSTRAP_SUPERADMIN_EMAIL = 'marco.madison@gmail.com';
export const BOOTSTRAP_SUPERADMIN_EMAILS = [
  'marco.madison@gmail.com',
  'marcomadison@gmail.com',
  'marcocanullo@gmail.com',
] as const;

export function isBootstrapSuperadminEmail(
  email: string | null | undefined
): boolean {
  if (!email) return false;
  return (BOOTSTRAP_SUPERADMIN_EMAILS as readonly string[]).includes(
    email.trim().toLowerCase()
  );
}

export async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Verifica la configurazione di Firebase: il client risulta offline.');
    }
  }
}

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
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}
