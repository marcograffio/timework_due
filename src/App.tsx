import { useEffect, useMemo, useRef, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  onAuthStateChanged,
  reauthenticateWithCredential,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updatePassword,
  updateProfile,
  type User,
} from 'firebase/auth';
import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  Building2,
  Fingerprint,
  Lock,
  LogOut,
  Shield,
  ShieldAlert,
  Smartphone,
} from 'lucide-react';
import {
  AuthActionResetCard,
  type PendingEmailAction,
} from './components/AuthActionResetCard';
import {
  AdminLoginView,
  EmployeeLandingLoginView,
} from './components/AuthPortalViews';
import { BrandMark } from './components/BauhausArt';
import {
  CookieConsentBanner,
  getStoredCookieConsent,
  type StoredCookieConsent,
} from './components/CookieConsentBanner';
import { EmployeePortal } from './components/EmployeePortal';
import { ErrorBoundary } from './components/ErrorBoundary';
import {
  LEGAL_POLICY_VERSION,
  LegalComplianceModal,
  type LegalTab,
} from './components/LegalComplianceModal';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallButton } from './components/PWAInstallButton';
import { RefreshButton } from './components/RefreshButton';
import {
  AccessDeniedGateView,
  BiometricLockGateView,
  EmailVerificationGateView,
  EmployeeSelfRegisterGateView,
  FirstPasswordChangeGateView,
  SuspendedEmployeeGateView,
} from './components/SessionGateViews';
import { SuperadminBackend } from './components/SuperadminBackend';
import { SuperadminMasterDashboard } from './components/SuperadminMasterDashboard';
import { ThemeToggle } from './components/ThemeToggle';
import {
  getLocalUserTwoFactorStatus,
  setLocalUserSecurityCache,
} from './components/TwoFactorGate';
import {
  auth,
  BOOTSTRAP_SUPERADMIN_EMAIL,
  BOOTSTRAP_SUPERADMIN_EMAILS,
  db,
  googleProvider,
  handleFirestoreError,
  isBootstrapSuperadminEmail,
  OperationType,
  sendEmailVerificationWithReturn,
  sendPasswordResetWithReturn,
  testConnection,
} from './firebase';
import type {
  AttendanceLog,
  CompanyBackupSnapshot,
  CompanySettings,
  CompanyTenant,
  Employee,
  LeaveRequest,
  SavedReport,
  Terminal,
  UserSecurityProfile,
} from './types';
import {
  readCachedCompanyBackups,
  writeCachedCompanyBackups,
} from './utils/backupStorage';
import {
  enrollBiometricLock,
  getBiometricEnrollment,
  verifyBiometricUnlock,
  type BiometricEnrollment,
} from './utils/biometrics';
import { formatIsoDate } from './utils/calculations';
import { DEFAULT_GEOFENCE_METERS } from './utils/geo';
import { syncOfflineQueue, syncServerTime } from './utils/offlineQueue';
import { evaluatePasswordPolicy, PASSWORD_POLICY_ERROR } from './utils/passwordPolicy';
import { readCachedSavedReports, writeCachedSavedReports } from './utils/reportStorage';
import { recordAuditLog } from './utils/audit';
import {
  formatRemainingCountdown,
  getRemainingBypassMs,
  isDevSecurityBypassEnvironmentAllowed,
  readDevSecurityBypassState,
  touchDevSecurityBypassActivity,
  writeDevSecurityBypassState,
  type DevSecurityBypassState,
} from './utils/devSecurityBypass';
import { useMacInlineTitlebarSync, useTheme } from './utils/theme';
import { generateTotpSeed } from './utils/totp';

type PortalRoute = 'employee' | 'company_admin' | 'superadmin';

function parsePortalRoute(pathname: string): PortalRoute {
  const clean = pathname.toLowerCase().replace(/\/+$/, '') || '/';
  if (clean === '/superadmin' || clean.startsWith('/superadmin/')) {
    return 'superadmin';
  }
  if (
    clean === '/azienda' ||
    clean.startsWith('/azienda/') ||
    clean === '/backend' ||
    clean.startsWith('/backend/') ||
    clean === '/admin' ||
    clean.startsWith('/admin/')
  ) {
    return 'company_admin';
  }
  return 'employee';
}

const PENDING_RESET_EMAIL_KEY = 'presenzaqr_pending_reset_email';

interface InitialAuthReturnState {
  pendingEmailAction: PendingEmailAction | null;
  initialEmail: string;
  initialNotice: string;
}

function readPendingResetEmail(): string {
  if (typeof window === 'undefined') return '';
  try {
    const raw = window.localStorage.getItem(PENDING_RESET_EMAIL_KEY);
    if (!raw) return '';
    const parsed = JSON.parse(raw) as { email?: string; expiresAt?: number };
    if (!parsed.email || !parsed.expiresAt || Date.now() > parsed.expiresAt) {
      window.localStorage.removeItem(PENDING_RESET_EMAIL_KEY);
      return '';
    }
    return parsed.email;
  } catch {
    return '';
  }
}

function savePendingResetEmail(email: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      PENDING_RESET_EMAIL_KEY,
      JSON.stringify({
        email: email.trim().toLowerCase(),
        expiresAt: Date.now() + 15 * 60 * 1000,
      })
    );
  } catch {
    // ignore storage errors
  }
}

function clearPendingResetEmail(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(PENDING_RESET_EMAIL_KEY);
  } catch {
    // ignore storage errors
  }
}

function resolveSameOriginPath(rawUrl: string | null): string | null {
  if (!rawUrl || typeof window === 'undefined') return null;
  try {
    const parsed = new URL(rawUrl, window.location.origin);
    if (parsed.origin !== window.location.origin) return null;
    return parsed.pathname || '/';
  } catch {
    return null;
  }
}

function consumeInitialAuthReturnState(): InitialAuthReturnState {
  if (typeof window === 'undefined') {
    return { pendingEmailAction: null, initialEmail: '', initialNotice: '' };
  }
  try {
    const url = new URL(window.location.href);
    const mode = url.searchParams.get('mode');
    const oobCode = url.searchParams.get('oobCode');
    const continueUrl = url.searchParams.get('continueUrl');
    const passwordReset = url.searchParams.get('passwordReset');
    const emailVerified = url.searchParams.get('emailVerified');

    if ((mode === 'resetPassword' || mode === 'verifyEmail') && oobCode) {
      url.searchParams.delete('mode');
      url.searchParams.delete('oobCode');
      url.searchParams.delete('apiKey');
      url.searchParams.delete('lang');
      url.searchParams.delete('continueUrl');
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
      return {
        pendingEmailAction: { mode, oobCode, continueUrl },
        initialEmail: '',
        initialNotice: '',
      };
    }

    if (passwordReset === 'done') {
      url.searchParams.delete('passwordReset');
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
      const savedEmail = readPendingResetEmail();
      clearPendingResetEmail();
      return {
        pendingEmailAction: null,
        initialEmail: savedEmail,
        initialNotice:
          'Password aggiornata con successo! Inserisci la nuova password qui sotto per accedere subito.',
      };
    }

    if (emailVerified === 'done') {
      url.searchParams.delete('emailVerified');
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
      return {
        pendingEmailAction: null,
        initialEmail: '',
        initialNotice: 'Indirizzo email confermato! Ora puoi accedere all’app.',
      };
    }
  } catch {
    // ignore malformed query URL
  }
  return { pendingEmailAction: null, initialEmail: '', initialNotice: '' };
}

interface PendingSignupProfile {
  firstName: string;
  lastName: string;
  department: string;
  privacyConsentAt: string;
}

const PENDING_SIGNUP_PREFIX = 'presenzaqr_pending_signup_';

function savePendingSignupProfile(uid: string, profile: PendingSignupProfile): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    window.localStorage.setItem(`${PENDING_SIGNUP_PREFIX}${uid}`, JSON.stringify(profile));
  } catch {
    // ignore storage errors
  }
}

function readPendingSignupProfile(uid: string): PendingSignupProfile | null {
  if (typeof window === 'undefined' || !uid) return null;
  try {
    const raw = window.localStorage.getItem(`${PENDING_SIGNUP_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingSignupProfile>;
    if (!parsed.firstName || !parsed.lastName) return null;
    return {
      firstName: String(parsed.firstName).trim().slice(0, 60),
      lastName: String(parsed.lastName).trim().slice(0, 60),
      department: String(parsed.department || 'Operativo').trim().slice(0, 60) || 'Operativo',
      privacyConsentAt: String(parsed.privacyConsentAt || new Date().toISOString()),
    };
  } catch {
    return null;
  }
}

function clearPendingSignupProfile(uid: string): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    window.localStorage.removeItem(`${PENDING_SIGNUP_PREFIX}${uid}`);
  } catch {
    // ignore storage errors
  }
}

interface CachedSessionProfile {
  employee: Employee | null;
  companyAdminAllowed: boolean;
  resolvedAdminCompany: CompanyTenant | null;
  updatedAt: number;
}

const SESSION_PROFILE_CACHE_PREFIX = 'presenzaqr_session_profile_';
const SESSION_PROFILE_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SESSION_LOOKUP_TIMEOUT_MS = 3500;

function readCachedSessionProfile(uid: string): CachedSessionProfile | null {
  if (typeof window === 'undefined' || !uid) return null;
  try {
    const raw = window.localStorage.getItem(`${SESSION_PROFILE_CACHE_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedSessionProfile>;
    if (!parsed.updatedAt || Date.now() - parsed.updatedAt > SESSION_PROFILE_CACHE_TTL_MS) {
      window.localStorage.removeItem(`${SESSION_PROFILE_CACHE_PREFIX}${uid}`);
      return null;
    }
    return {
      employee: parsed.employee ?? null,
      companyAdminAllowed: Boolean(parsed.companyAdminAllowed),
      resolvedAdminCompany: parsed.resolvedAdminCompany ?? null,
      updatedAt: parsed.updatedAt,
    };
  } catch {
    return null;
  }
}

function writeCachedSessionProfile(
  uid: string,
  partial: Partial<Omit<CachedSessionProfile, 'updatedAt'>>
): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    const existing = readCachedSessionProfile(uid);
    const next: CachedSessionProfile = {
      employee: partial.employee !== undefined ? partial.employee : (existing?.employee ?? null),
      companyAdminAllowed:
        partial.companyAdminAllowed !== undefined
          ? partial.companyAdminAllowed
          : (existing?.companyAdminAllowed ?? false),
      resolvedAdminCompany:
        partial.resolvedAdminCompany !== undefined
          ? partial.resolvedAdminCompany
          : (existing?.resolvedAdminCompany ?? null),
      updatedAt: Date.now(),
    };
    window.localStorage.setItem(`${SESSION_PROFILE_CACHE_PREFIX}${uid}`, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}

type TimedResult<T> = { timedOut: false; value: T } | { timedOut: true };

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<TimedResult<T>> {
  let timerId: number | undefined;
  const timeoutPromise = new Promise<TimedResult<T>>((resolve) => {
    timerId = window.setTimeout(() => resolve({ timedOut: true }), ms);
  });
  try {
    return await Promise.race([
      promise.then((value): TimedResult<T> => ({ timedOut: false, value })),
      timeoutPromise,
    ]);
  } finally {
    if (timerId !== undefined) {
      window.clearTimeout(timerId);
    }
  }
}

const DEFAULT_COMPANY: CompanySettings = {
  ragioneSociale: 'Azienda S.r.l.',
  companyName: 'Azienda',
  vatNumber: '',
  address: '',
  street: '',
  postalCode: '',
  city: '',
  province: '',
  defaultWeeklyHours: 40,
  defaultAnnualVacationDays: 26,
  defaultAnnualPermitHours: 104,
  logoDataUrl: '',
  qrTagline: 'Unico QR per tutti i dipendenti · Entrata e Uscita automatiche',
  qrTheme: 'bauhaus',
  qrCenterLogo: true,
  latePenaltyEnabled: false,
  latePenaltyMinutes: 15,
  workStartTime: '09:00',
  dynamicQrReaderEnabled: false,
  totpCheckEnabled: false,
  gpsRandomCodeEnabled: true,
  leaveRequestsEnabled: true,
};

function AppContent() {
  const { theme, toggleTheme } = useTheme();
  useMacInlineTitlebarSync();
  const [portalRoute, setPortalRoute] = useState<PortalRoute>(() =>
    typeof window !== 'undefined' ? parsePortalRoute(window.location.pathname) : 'employee'
  );

  useEffect(() => {
    const onPopState = () => {
      setPortalRoute(parsePortalRoute(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState('');
  const [authErrorCode, setAuthErrorCode] = useState('');

  useEffect(() => {
    void testConnection();
  }, []);

  const [company, setCompany] = useState<CompanySettings>(DEFAULT_COMPANY);
  const [employeeCompanyDoc, setEmployeeCompanyDoc] = useState<CompanySettings | null>(null);
  const [companies, setCompanies] = useState<CompanyTenant[]>([]);
  const [selectedCompany, setSelectedCompany] = useState<CompanyTenant | null>(null);
  const [myEmployee, setMyEmployee] = useState<Employee | null>(null);
  const [employeeChecked, setEmployeeChecked] = useState(false);

  // Company Admin authorization resolution for /azienda route
  const [companyAdminResolved, setCompanyAdminResolved] = useState(false);
  const [companyAdminAllowed, setCompanyAdminAllowed] = useState(false);
  const [resolvedAdminCompany, setResolvedAdminCompany] = useState<CompanyTenant | null>(null);

  const [employees, setEmployees] = useState<Employee[]>([]);
  const [terminals, setTerminals] = useState<Terminal[]>([]);
  const [logs, setLogs] = useState<AttendanceLog[]>([]);
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [savedReports, setSavedReports] = useState<SavedReport[]>(() =>
    readCachedSavedReports()
  );
  const [companyBackups, setCompanyBackups] = useState<CompanyBackupSnapshot[]>(() =>
    readCachedCompanyBackups()
  );
  const [logsLoaded, setLogsLoaded] = useState(false);
  const [leavesLoaded, setLeavesLoaded] = useState(false);
  const [companyBackupsLoaded, setCompanyBackupsLoaded] = useState(false);

  // Security & Legal state
  const [userSecurity, setUserSecurity] = useState<UserSecurityProfile | null>(null);
  const [twoFactorVerifiedLocal, setTwoFactorVerifiedLocal] = useState(false);

  // Self-registration form for new employees
  const [regFirstName, setRegFirstName] = useState('');
  const [regLastName, setRegLastName] = useState('');
  const [regDepartment, setRegDepartment] = useState('Operativo');
  const [regSubmitting, setRegSubmitting] = useState(false);
  const [sessionError, setSessionError] = useState<string | null>(null);

  const [initialAuthReturn] = useState<InitialAuthReturnState>(() =>
    consumeInitialAuthReturnState()
  );
  const [pendingEmailAction, setPendingEmailAction] = useState<PendingEmailAction | null>(
    () => initialAuthReturn.pendingEmailAction
  );

  // Auth panel state (Email/Password + Google + Face ID/Impronta)
  const [authTab, setAuthTab] = useState<'email' | 'google' | 'biometric'>('email');
  const [emailMode, setEmailMode] = useState<'signin' | 'signup'>('signin');
  const [loginEmail, setLoginEmail] = useState(() => initialAuthReturn.initialEmail);
  const [loginPassword, setLoginPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [consentPrivacy, setConsentPrivacy] = useState(false);
  const [consentGps, setConsentGps] = useState(false);
  const [pendingConsentAt, setPendingConsentAt] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [authNotice, setAuthNotice] = useState(() => initialAuthReturn.initialNotice);
  const [verificationBusy, setVerificationBusy] = useState(false);
  const [isEmailVerified, setIsEmailVerified] = useState(false);

  // Legal modal state
  const [legalModalOpen, setLegalModalOpen] = useState(false);
  const [legalModalTab, setLegalModalTab] = useState<LegalTab>('privacy');

  // First-login temporary password change state
  const [personalPassNew, setPersonalPassNew] = useState('');
  const [personalPassShow, setPersonalPassShow] = useState(false);
  const [personalPassConfirm, setPersonalPassConfirm] = useState('');
  const [personalPassConfirmShow, setPersonalPassConfirmShow] = useState(false);
  const [personalPassCurrent, setPersonalPassCurrent] = useState('');
  const [personalPassNeedsReauth, setPersonalPassNeedsReauth] = useState(false);
  const [personalPassBusy, setPersonalPassBusy] = useState(false);
  const [personalPassError, setPersonalPassError] = useState('');

  // Biometric lock gate state for returning users on enrolled devices
  const [bioEnrollment, setBioEnrollment] = useState<BiometricEnrollment | null>(() =>
    getBiometricEnrollment()
  );
  const [biometricLocked, setBiometricLocked] = useState(false);
  const [biometricError, setBiometricError] = useState('');
  const [biometricBusy, setBiometricBusy] = useState(false);
  const justSignedInRef = useRef(false);
  const pendingSignOutRef = useRef<Promise<void> | null>(null);

  // Superadmin Development Security Bypass (only in dev/localhost preview, auto-rearms after 15m idle)
  const devBypassEnvAllowed = isDevSecurityBypassEnvironmentAllowed();
  const [initialBypassBoot] = useState(() => readDevSecurityBypassState());
  const [devBypassState, setDevBypassState] = useState<DevSecurityBypassState>(
    () => initialBypassBoot.state
  );
  const [devBypassNowMs, setDevBypassNowMs] = useState(() => Date.now());
  const [devSecurityNotice, setDevSecurityNotice] = useState(() =>
    devBypassEnvAllowed && initialBypassBoot.autoReactivated
      ? 'Sistema di sicurezza riattivato automaticamente dopo 15 minuti di inattività.'
      : ''
  );
  const devBypassDisabledRef = useRef(
    devBypassEnvAllowed && initialBypassBoot.state.disabled
  );
  const hasAutoRoutedDevRef = useRef(false);

  useEffect(() => {
    devBypassDisabledRef.current = devBypassEnvAllowed && devBypassState.disabled;
  }, [devBypassEnvAllowed, devBypassState.disabled]);

  const isBootstrapSuperadmin =
    Boolean(user && isEmailVerified) && isBootstrapSuperadminEmail(user?.email);

  const navigatePortal = (
    target: PortalRoute,
    options?: { clearSelectedCompany?: boolean }
  ) => {
    hasAutoRoutedDevRef.current = true;
    if (options?.clearSelectedCompany) {
      setSelectedCompany(null);
    }
    const targetPath =
      target === 'superadmin'
        ? '/superadmin'
        : target === 'company_admin'
          ? '/azienda'
          : '/';
    if (target === 'employee' && !myEmployee) {
      setEmployeeChecked(false);
    }
    setPortalRoute(target);
    if (typeof window !== 'undefined' && window.location.pathname !== targetPath) {
      window.history.pushState(null, '', targetPath);
    }
  };

  const handleToggleDevSecurityBypass = (disableSecurity: boolean) => {
    if (!isBootstrapSuperadmin || !devBypassEnvAllowed) return;
    const next = writeDevSecurityBypassState(disableSecurity);
    devBypassDisabledRef.current = next.disabled;
    setDevBypassState(next);
    setDevBypassNowMs(Date.now());
    if (disableSecurity) {
      setBiometricLocked(false);
      setDevSecurityNotice('');
      void recordAuditLog({
        action: 'DEV_SECURITY_DISABLED',
        severity: 'WARNING',
        resource: 'system/security',
        details:
          'Sistema di sicurezza disattivato manualmente dal Superadmin (Modalità Sviluppo, auto-riattivazione 15 min)',
        actorRole: 'SUPERADMIN',
      });
    } else {
      setDevSecurityNotice('Sistema di sicurezza riattivato.');
      void recordAuditLog({
        action: 'DEV_SECURITY_ENABLED',
        severity: 'INFO',
        resource: 'system/security',
        details: 'Sistema di sicurezza riattivato manualmente dal Superadmin',
        actorRole: 'SUPERADMIN',
      });
    }
  };

  const remainingDevBypassMs = devBypassEnvAllowed
    ? getRemainingBypassMs(devBypassState, devBypassNowMs)
    : 0;

  useEffect(() => {
    if (
      devBypassEnvAllowed &&
      isBootstrapSuperadmin &&
      devBypassState.disabled &&
      biometricLocked
    ) {
      setBiometricLocked(false);
    }
  }, [devBypassEnvAllowed, isBootstrapSuperadmin, devBypassState.disabled, biometricLocked]);

  useEffect(() => {
    if (!devBypassEnvAllowed || !isBootstrapSuperadmin || !devBypassState.disabled) return;
    let lastTouchMs = 0;

    const markAutoReactivated = (nextState: DevSecurityBypassState) => {
      devBypassDisabledRef.current = false;
      setDevBypassState(nextState);
      setDevSecurityNotice(
        'Sistema di sicurezza riattivato automaticamente dopo 15 minuti di inattività.'
      );
      void recordAuditLog({
        action: 'DEV_SECURITY_AUTO_REACTIVATED',
        severity: 'INFO',
        resource: 'system/security',
        details:
          'Sistema di sicurezza riattivato automaticamente dopo 15 minuti di inattività',
        actorRole: 'SUPERADMIN',
      });
    };

    const handleActivity = () => {
      const now = Date.now();
      if (now - lastTouchMs < 4000) return;
      lastTouchMs = now;
      const touched = touchDevSecurityBypassActivity(now);
      setDevBypassNowMs(now);
      if (touched.autoReactivated) {
        markAutoReactivated(touched.state);
      } else {
        setDevBypassState(touched.state);
      }
    };

    const events: (keyof WindowEventMap)[] = [
      'pointerdown',
      'keydown',
      'mousemove',
      'scroll',
      'touchstart',
    ];
    for (const evt of events) {
      window.addEventListener(evt, handleActivity, { passive: true });
    }

    const interval = window.setInterval(() => {
      const now = Date.now();
      setDevBypassNowMs(now);
      const checked = readDevSecurityBypassState(now);
      if (checked.autoReactivated || !checked.state.disabled) {
        markAutoReactivated(checked.state);
      }
    }, 1000);

    return () => {
      for (const evt of events) {
        window.removeEventListener(evt, handleActivity);
      }
      window.clearInterval(interval);
    };
  }, [devBypassEnvAllowed, isBootstrapSuperadmin, devBypassState.disabled]);

  useEffect(() => {
    if (!devSecurityNotice) return;
    const t = window.setTimeout(() => setDevSecurityNotice(''), 6000);
    return () => window.clearTimeout(t);
  }, [devSecurityNotice]);

  const passwordRules = useMemo(
    () => evaluatePasswordPolicy(loginPassword),
    [loginPassword]
  );

  const personalPassRules = useMemo(
    () => evaluatePasswordPolicy(personalPassNew),
    [personalPassNew]
  );

  const openLegalModal = (tab: LegalTab) => {
    setLegalModalTab(tab);
    setLegalModalOpen(true);
  };

  useEffect(() => {
    const unsub = onAuthStateChanged(
      auth,
      (nextUser) => {
        if (pendingSignOutRef.current && nextUser) {
          return;
        }
        setUser(nextUser);
        setIsEmailVerified(Boolean(nextUser?.emailVerified));
        setAuthReady(true);
        setSessionError(null);
        const enrollment = getBiometricEnrollment();
        setBioEnrollment(enrollment);
        if (!nextUser) {
          justSignedInRef.current = false;
          setBiometricLocked(false);
          setMyEmployee(null);
          setEmployeeChecked(false);
          setCompanyAdminResolved(false);
          setCompanyAdminAllowed(false);
          setResolvedAdminCompany(null);
          setSelectedCompany(null);
          setUserSecurity(null);
          setTwoFactorVerifiedLocal(false);
          setEmployees([]);
          setTerminals([]);
          setLogs([]);
          setLeaves([]);
          setCompanies([]);
        } else {
          setTwoFactorVerifiedLocal(getLocalUserTwoFactorStatus(nextUser.uid));
          const devBypassApplies =
            devBypassEnvAllowed &&
            devBypassDisabledRef.current &&
            Boolean(nextUser.emailVerified) &&
            isBootstrapSuperadminEmail(nextUser.email);
          if (devBypassApplies) {
            setBiometricLocked(false);
            if (!hasAutoRoutedDevRef.current) {
              hasAutoRoutedDevRef.current = true;
              const currentRoute =
                typeof window !== 'undefined'
                  ? parsePortalRoute(window.location.pathname)
                  : 'employee';
              if (currentRoute === 'employee') {
                setPortalRoute('superadmin');
                if (typeof window !== 'undefined') {
                  window.history.replaceState(null, '', '/superadmin');
                }
              }
            }
          } else if (
            enrollment &&
            enrollment.uid === nextUser.uid &&
            !justSignedInRef.current
          ) {
            setBiometricLocked(true);
          }
        }
      },
      (err) => {
        setAuthError(
          err instanceof Error
            ? err.message
            : 'Errore di inizializzazione autenticazione.'
        );
        setAuthReady(true);
      }
    );
    return () => unsub();
  }, []);

  // Non-blocking userSecurity profile sync (never delays portal entry)
  useEffect(() => {
    if (!authReady || !user || !isEmailVerified || biometricLocked) return;
    let cancelled = false;
    const emailLower = (user.email || '').toLowerCase();

    const syncUserSecurity = async () => {
      try {
        const secSnap = await getDoc(doc(db, 'userSecurity', user.uid));
        let loadedSec: UserSecurityProfile | null = null;
        if (secSnap.exists()) {
          loadedSec = secSnap.data() as UserSecurityProfile;
        } else if (pendingConsentAt) {
          const cookieChoice = getStoredCookieConsent();
          await setDoc(
            doc(db, 'userSecurity', user.uid),
            {
              uid: user.uid,
              email: emailLower,
              twoFactorEnabled: getLocalUserTwoFactorStatus(user.uid),
              privacyConsentAt: pendingConsentAt,
              privacyPolicyVersion: LEGAL_POLICY_VERSION,
              gpsConsentAccepted: true,
              cookieConsentMode: cookieChoice?.mode || 'essential',
              analyticsCookies: cookieChoice?.analyticsCookies ?? false,
              marketingCookies: cookieChoice?.marketingCookies ?? false,
              cookieConsentAt: cookieChoice?.acceptedAtIso || pendingConsentAt,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          );
        }
        if (!cancelled) {
          setUserSecurity(loadedSec);
          if (loadedSec?.twoFactorEnabled) {
            setTwoFactorVerifiedLocal(true);
            setLocalUserSecurityCache(user.uid, { twoFactorEnabled: true });
          }
        }
      } catch {
        // Non-fatal if userSecurity rules haven't been deployed on external project yet
      }
    };

    void syncUserSecurity();
    return () => {
      cancelled = true;
    };
  }, [authReady, user, isEmailVerified, biometricLocked, pendingConsentAt]);

  // Fast-path + parallel role & profile resolution (with cache hydration & timeout guard)
  useEffect(() => {
    if (!authReady || !user || !isEmailVerified || biometricLocked) return;
    let cancelled = false;

    const emailLower = (user.email || '').toLowerCase();
    const cached = readCachedSessionProfile(user.uid);

    if (cached) {
      if (cached.employee) {
        setMyEmployee(cached.employee);
        setEmployeeChecked(true);
      }
      if (cached.companyAdminAllowed) {
        setResolvedAdminCompany(cached.resolvedAdminCompany);
        setCompanyAdminAllowed(true);
        setCompanyAdminResolved(true);
      }
    }

    const ensureSuperadminBootstrap = async () => {
      try {
        const initBatch = await withTimeout(
          Promise.allSettled([
            getDoc(doc(db, 'admins', user.uid)),
            getDoc(doc(db, 'companySettings', 'main')),
            getDocs(collection(db, 'companies')),
            getDocs(collection(db, 'terminals')),
            getDocs(query(collection(db, 'employees'), where('uid', '==', user.uid))),
          ]),
          SESSION_LOOKUP_TIMEOUT_MS
        );
        if (initBatch.timedOut) {
          return;
        }
        const [adminRes, settingsRes, compRes, termsRes, empRes] = initBatch.value;

        const tasks: Promise<unknown>[] = [];

        if (adminRes.status === 'fulfilled' && !adminRes.value.exists()) {
          tasks.push(
            setDoc(doc(db, 'admins', user.uid), {
              uid: user.uid,
              email: emailLower,
              role: 'superadmin',
              createdAt: serverTimestamp(),
            })
          );
        }

        if (settingsRes.status === 'fulfilled' && !settingsRes.value.exists()) {
          tasks.push(
            setDoc(doc(db, 'companySettings', 'main'), {
              ...DEFAULT_COMPANY,
              updatedAt: serverTimestamp(),
            })
          );
        }

        let defaultCompanyId =
          compRes.status === 'fulfilled' && !compRes.value.empty
            ? compRes.value.docs[0].id
            : 'main';

        if (compRes.status === 'fulfilled' && compRes.value.empty) {
          const addedCompRes = await withTimeout(
            addDoc(collection(db, 'companies'), {
              companyName: DEFAULT_COMPANY.companyName,
              vatNumber: DEFAULT_COMPANY.vatNumber,
              address: DEFAULT_COMPANY.address,
              adminEmail: emailLower,
              subscriptionPlan: '1_year',
              startDate: formatIsoDate(new Date()),
              endDate: formatIsoDate(new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)),
              priceEur: 990,
              status: 'active',
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            }),
            SESSION_LOOKUP_TIMEOUT_MS
          );
          if (!addedCompRes.timedOut) {
            defaultCompanyId = addedCompRes.value.id;
          }
        }

        if (termsRes.status === 'fulfilled' && termsRes.value.empty) {
          const baseTerminal = {
            companyId: defaultCompanyId,
            name: 'Ingresso Principale',
            location: 'Sede Centrale - Piano Terra',
            qrSecret: 'QR-INGRESSO-01',
            active: true,
            createdBy: user.uid,
            geoEnabled: false,
            latitude: 0,
            longitude: 0,
            radiusMeters: DEFAULT_GEOFENCE_METERS,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          tasks.push(
            addDoc(collection(db, 'terminals'), {
              ...baseTerminal,
              totpSeed: generateTotpSeed(),
            }).catch((termErr: unknown) => {
              const msg = termErr instanceof Error ? termErr.message : String(termErr);
              if (
                msg.toLowerCase().includes('permission') ||
                msg.toLowerCase().includes('insufficient')
              ) {
                return addDoc(collection(db, 'terminals'), baseTerminal);
              }
              throw termErr;
            })
          );
        }

        if (empRes.status === 'fulfilled') {
          if (empRes.value.empty) {
            const parts = (user.displayName || 'Admin Aziendale').split(' ');
            const firstName = parts[0] || 'Admin';
            const lastName = parts.slice(1).join(' ') || 'Aziendale';
            const createdPayload = {
              companyId: defaultCompanyId,
              uid: user.uid,
              email: emailLower,
              firstName: firstName.slice(0, 60),
              lastName: lastName.slice(0, 60),
              badgeCode: 'ADM-001',
              department: 'Direzione',
              role: 'superadmin' as const,
              status: 'active' as const,
              contractType: 'indeterminato' as const,
              ccnlLevel: 'Dirigenza / Amministrazione',
              weeklyHours: 40,
              workDaysPerWeek: 5,
              hireDate: formatIsoDate(new Date()),
              contractEndDate: '',
              annualVacationDays: 26,
              annualPermitHours: 104,
              initialVacationHours: 0,
              initialPermitHours: 0,
              twoFactorEnabled: true,
              privacyConsentAt: new Date().toISOString(),
              privacyPolicyVersion: LEGAL_POLICY_VERSION,
              gpsConsentAccepted: true,
            };
            tasks.push(
              addDoc(collection(db, 'employees'), {
                ...createdPayload,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              }).then((ref) => {
                const resolvedEmp: Employee = { id: ref.id, ...createdPayload };
                writeCachedSessionProfile(user.uid, {
                  employee: resolvedEmp,
                  companyAdminAllowed: true,
                });
                if (!cancelled) {
                  setMyEmployee(resolvedEmp);
                  setEmployeeChecked(true);
                }
              })
            );
          } else {
            const d = empRes.value.docs[0];
            const resolvedEmp: Employee = { id: d.id, ...(d.data() as Omit<Employee, 'id'>) };
            writeCachedSessionProfile(user.uid, {
              employee: resolvedEmp,
              companyAdminAllowed: true,
            });
            if (!cancelled) {
              setMyEmployee(resolvedEmp);
              setEmployeeChecked(true);
            }
          }
        }

        if (tasks.length > 0) {
          await withTimeout(Promise.allSettled(tasks), SESSION_LOOKUP_TIMEOUT_MS);
        }
      } catch (err) {
        console.warn('Background bootstrap check skipped:', err);
      } finally {
        if (!cancelled) {
          setEmployeeChecked(true);
        }
      }
    };

    const resolveRegularAdminAccess = async (): Promise<void> => {
      const cached = readCachedSessionProfile(user.uid);
      let allowedAdmin = cached?.companyAdminAllowed ?? false;
      let matchedCompany: CompanyTenant | null = cached?.resolvedAdminCompany ?? null;
      try {
        const [adminSettled, compByEmailSettled] = await Promise.all([
          withTimeout(
            getDoc(doc(db, 'admins', user.uid)),
            SESSION_LOOKUP_TIMEOUT_MS
          ).catch(() => ({ timedOut: true as const })),
          emailLower
            ? withTimeout(
                getDocs(query(collection(db, 'companies'), where('adminEmail', '==', emailLower))),
                SESSION_LOOKUP_TIMEOUT_MS
              ).catch(() => ({ timedOut: true as const }))
            : Promise.resolve({ timedOut: true as const }),
        ]);

        const adminExists = !adminSettled.timedOut && adminSettled.value.exists();
        if (adminExists) {
          allowedAdmin = true;
          const adminData = adminSettled.value.data() as { companyId?: string };
          if (adminData.companyId) {
            try {
              const compRes = await withTimeout(
                getDoc(doc(db, 'companies', adminData.companyId)),
                SESSION_LOOKUP_TIMEOUT_MS
              );
              if (!compRes.timedOut && compRes.value.exists()) {
                matchedCompany = {
                  id: compRes.value.id,
                  ...(compRes.value.data() as Omit<CompanyTenant, 'id'>),
                };
              }
            } catch {
              // ignore if company doc unreadable
            }
          }
        }
        if (!matchedCompany && !compByEmailSettled.timedOut && !compByEmailSettled.value.empty) {
          const first = compByEmailSettled.value.docs[0];
          matchedCompany = {
            id: first.id,
            ...(first.data() as Omit<CompanyTenant, 'id'>),
          };
          allowedAdmin = true;
          if (!adminExists) {
            void setDoc(doc(db, 'admins', user.uid), {
              uid: user.uid,
              email: emailLower,
              role: 'admin',
              companyId: first.id,
              createdAt: serverTimestamp(),
            }).catch(() => {});
          }
        }
      } catch {
        // Not an admin or rules block companies query for regular employees
      }

      writeCachedSessionProfile(user.uid, {
        companyAdminAllowed: allowedAdmin,
        resolvedAdminCompany: matchedCompany,
      });

      if (!cancelled) {
        setResolvedAdminCompany(matchedCompany);
        setCompanyAdminAllowed(allowedAdmin);
        setCompanyAdminResolved(true);
      }
    };

    const resolveEmployeeProfile = async (): Promise<void> => {
      try {
        // Run uid + email employee queries concurrently so invited employees resolve in 1 round-trip
        const byUidPromise = withTimeout(
          getDocs(query(collection(db, 'employees'), where('uid', '==', user.uid))),
          SESSION_LOOKUP_TIMEOUT_MS
        );
        const byEmailPromise = emailLower
          ? withTimeout(
              getDocs(query(collection(db, 'employees'), where('email', '==', emailLower))),
              SESSION_LOOKUP_TIMEOUT_MS
            )
          : null;

        const byUidRes = await byUidPromise;
        if (!byUidRes.timedOut && !byUidRes.value.empty) {
          const d = byUidRes.value.docs[0];
          const empData = d.data() as Omit<Employee, 'id'>;
          if (empData.status === 'pending') {
            empData.status = 'active';
            void updateDoc(doc(db, 'employees', d.id), {
              status: 'active',
              updatedAt: serverTimestamp(),
            }).catch(() => {});
          }
          const resolvedEmp: Employee = { id: d.id, ...empData };
          writeCachedSessionProfile(user.uid, { employee: resolvedEmp });
          if (!cancelled) {
            setMyEmployee(resolvedEmp);
            setEmployeeChecked(true);
          }
          return;
        }

        if (byEmailPromise) {
          const byEmailRes = await byEmailPromise;
          if (!byEmailRes.timedOut && !byEmailRes.value.empty) {
            const d = byEmailRes.value.docs[0];
            const data = d.data() as Omit<Employee, 'id'>;
            const updates: Record<string, unknown> = { updatedAt: serverTimestamp() };
            if (!data.uid) {
              updates.uid = user.uid;
            }
            if (data.status === 'pending') {
              updates.status = 'active';
              data.status = 'active';
            }
            if (!data.uid || updates.status) {
              void updateDoc(doc(db, 'employees', d.id), updates).catch(() => {});
            }
            const resolvedEmp: Employee = { id: d.id, ...data, uid: user.uid };
            writeCachedSessionProfile(user.uid, { employee: resolvedEmp });
            if (!cancelled) {
              setMyEmployee(resolvedEmp);
              setEmployeeChecked(true);
            }
            return;
          }

          if (byUidRes.timedOut && byEmailRes.timedOut) {
            if (!cancelled) {
              if (!cached?.employee && portalRoute === 'employee') {
                setSessionError(
                  'Connessione al database troppo lenta: verifica la rete e premi Riprova.'
                );
              }
              setEmployeeChecked(true);
            }
            return;
          }

          const pendingReg = readPendingSignupProfile(user.uid);
          if (pendingReg && portalRoute === 'employee') {
            const randomBadge = `EMP-${Math.floor(1000 + Math.random() * 9000)}`;
            const createdEmpPayload = {
              uid: user.uid,
              email: emailLower,
              firstName: pendingReg.firstName,
              lastName: pendingReg.lastName,
              badgeCode: randomBadge,
              department: pendingReg.department,
              role: 'employee' as const,
              status: 'active' as const,
              contractType: 'indeterminato' as const,
              ccnlLevel: 'Da definire',
              weeklyHours: company.defaultWeeklyHours || 40,
              workDaysPerWeek: 5,
              hireDate: formatIsoDate(new Date()),
              contractEndDate: '',
              annualVacationDays: company.defaultAnnualVacationDays || 26,
              annualPermitHours: company.defaultAnnualPermitHours || 104,
              initialVacationHours: 0,
              initialPermitHours: 0,
              twoFactorEnabled: false,
              privacyConsentAt: pendingReg.privacyConsentAt,
              privacyPolicyVersion: LEGAL_POLICY_VERSION,
              gpsConsentAccepted: true,
            };
            const docRefRes = await withTimeout(
              addDoc(collection(db, 'employees'), {
                ...createdEmpPayload,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              }),
              SESSION_LOOKUP_TIMEOUT_MS
            );
            clearPendingSignupProfile(user.uid);
            if (!docRefRes.timedOut) {
              const resolvedEmp: Employee = { id: docRefRes.value.id, ...createdEmpPayload };
              writeCachedSessionProfile(user.uid, { employee: resolvedEmp });
              if (!cancelled) {
                setMyEmployee(resolvedEmp);
                setEmployeeChecked(true);
              }
              return;
            }
          }

          const parts = (user.displayName || '').split(' ');
          writeCachedSessionProfile(user.uid, { employee: null });
          if (!cancelled) {
            setRegFirstName(parts[0] || '');
            setRegLastName(parts.slice(1).join(' ') || '');
            setMyEmployee(null);
            setEmployeeChecked(true);
          }
          return;
        }

        if (byUidRes.timedOut) {
          if (!cancelled && !cached?.employee && portalRoute === 'employee') {
            setSessionError(
              'Connessione al database troppo lenta: verifica la rete e premi Riprova.'
            );
          }
        }
        if (!cancelled) {
          setEmployeeChecked(true);
        }
      } catch (error) {
        if (!cancelled) {
          const msg =
            error instanceof Error
              ? error.message
              : 'Errore durante la verifica della sessione.';
          console.error('Employee profile resolution error:', error);
          if (!cached?.employee) {
            setSessionError(msg);
          }
          setEmployeeChecked(true);
        }
      }
    };

    const initSession = async () => {
      if (isBootstrapSuperadmin) {
        setCompanyAdminAllowed(true);
        setCompanyAdminResolved(true);
        if (portalRoute !== 'employee') {
          setEmployeeChecked(true);
        } else if (!cached?.employee) {
          const [fastUid, fastEmail] = await Promise.all([
            withTimeout(
              getDocs(query(collection(db, 'employees'), where('uid', '==', user.uid))),
              SESSION_LOOKUP_TIMEOUT_MS
            ),
            emailLower
              ? withTimeout(
                  getDocs(query(collection(db, 'employees'), where('email', '==', emailLower))),
                  SESSION_LOOKUP_TIMEOUT_MS
                )
              : Promise.resolve({ timedOut: false as const, value: null }),
          ]);
          const matchedDoc =
            !fastUid.timedOut && !fastUid.value.empty
              ? fastUid.value.docs[0]
              : !fastEmail.timedOut && fastEmail.value && !fastEmail.value.empty
                ? fastEmail.value.docs[0]
                : null;
          if (!cancelled && matchedDoc) {
            const resolvedEmp: Employee = {
              id: matchedDoc.id,
              ...(matchedDoc.data() as Omit<Employee, 'id'>),
            };
            writeCachedSessionProfile(user.uid, {
              employee: resolvedEmp,
              companyAdminAllowed: true,
            });
            setMyEmployee(resolvedEmp);
            setEmployeeChecked(true);
          } else if (!cancelled && (fastUid.timedOut || (emailLower && fastEmail.timedOut))) {
            setEmployeeChecked(true);
          }
        }
        void ensureSuperadminBootstrap();
        return;
      }

      if (portalRoute === 'company_admin') {
        void resolveRegularAdminAccess().finally(() => {
          if (!cancelled) {
            setEmployeeChecked(true);
          }
        });
        void resolveEmployeeProfile();
      } else if (portalRoute === 'employee') {
        await resolveEmployeeProfile();
      } else {
        await resolveEmployeeProfile();
        void resolveRegularAdminAccess();
      }
    };

    void initSession();
    return () => {
      cancelled = true;
    };
  }, [
    authReady,
    user,
    isEmailVerified,
    isBootstrapSuperadmin,
    biometricLocked,
    portalRoute,
  ]);

  // Hard failsafe watchdog: never allow the verification spinner to stall beyond 4.5s
  useEffect(() => {
    if (!authReady || !user || !isEmailVerified || biometricLocked) return;
    if (employeeChecked && (portalRoute !== 'company_admin' || companyAdminResolved)) return;

    const timer = window.setTimeout(() => {
      setEmployeeChecked(true);
      setCompanyAdminResolved(true);
    }, SESSION_LOOKUP_TIMEOUT_MS + 1000);

    return () => window.clearTimeout(timer);
  }, [
    authReady,
    user,
    isEmailVerified,
    biometricLocked,
    employeeChecked,
    portalRoute,
    companyAdminResolved,
  ]);

  const activeAdminMode =
    (portalRoute === 'superadmin' && isBootstrapSuperadmin) ||
    (portalRoute === 'company_admin' && (isBootstrapSuperadmin || companyAdminAllowed));

  const loggedDeniedPortalRef = useRef<string>('');
  useEffect(() => {
    if (!authReady || !user || !isEmailVerified || !employeeChecked) return;
    const isDeniedSuperadmin = portalRoute === 'superadmin' && !isBootstrapSuperadmin;
    const isDeniedCompanyAdmin =
      portalRoute === 'company_admin' && !isBootstrapSuperadmin && !companyAdminAllowed;
    if (!isDeniedSuperadmin && !isDeniedCompanyAdmin) return;

    const key = `${user.uid}:${portalRoute}`;
    if (loggedDeniedPortalRef.current === key) return;
    loggedDeniedPortalRef.current = key;

    void recordAuditLog({
      action: 'PORTAL_ACCESS_DENIED',
      severity: 'BLOCKED',
      resource: `route/${portalRoute}`,
      details: `Tentativo di accesso bloccato al portale ${portalRoute} da utente privo di privilegi (${user.email || user.uid})`,
      actorRole: 'USER',
    });
  }, [authReady, user, isEmailVerified, employeeChecked, portalRoute, isBootstrapSuperadmin, companyAdminAllowed]);

  // Real-time Firestore listeners scoped by active portal & privileges
  useEffect(() => {
    if (
      !authReady ||
      !user ||
      !isEmailVerified ||
      biometricLocked ||
      !employeeChecked
    ) {
      return;
    }

    const reportListenerError = (error: unknown, op: OperationType, path: string) => {
      try {
        handleFirestoreError(error, op, path);
      } catch (wrapped) {
        setSessionError(
          wrapped instanceof Error ? wrapped.message : String(wrapped)
        );
      }
    };

    let unsubCompanies = () => {};
    const adminCompanyId = resolvedAdminCompany?.id;
    if (isBootstrapSuperadmin) {
      unsubCompanies = onSnapshot(
        collection(db, 'companies'),
        (snap) => {
          setCompanies(
            snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<CompanyTenant, 'id'>),
            }))
          );
        },
        (error) => {
          reportListenerError(error, OperationType.LIST, 'companies');
        }
      );
    } else if (portalRoute === 'company_admin' && companyAdminAllowed && adminCompanyId) {
      unsubCompanies = onSnapshot(
        doc(db, 'companies', adminCompanyId),
        (snap) => {
          if (snap.exists()) {
            const updated: CompanyTenant = {
              id: snap.id,
              ...(snap.data() as Omit<CompanyTenant, 'id'>),
            };
            setResolvedAdminCompany(updated);
            writeCachedSessionProfile(user.uid, { resolvedAdminCompany: updated });
          }
        },
        () => {
          // fallback gracefully to cached resolvedAdminCompany
        }
      );
    }

    const unsubSettings = onSnapshot(
      doc(db, 'companySettings', 'main'),
      (snap) => {
        if (snap.exists()) {
          setCompany(snap.data() as CompanySettings);
        }
      },
      (error) => {
        reportListenerError(error, OperationType.GET, 'companySettings/main');
      }
    );

    const terminalsSource = activeAdminMode
      ? collection(db, 'terminals')
      : query(collection(db, 'terminals'), where('active', '==', true));

    const unsubTerminals = onSnapshot(
      terminalsSource,
      (snap) => {
        setTerminals(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<Terminal, 'id'>),
          }))
        );
      },
      (error) => {
        reportListenerError(error, OperationType.LIST, 'terminals');
      }
    );

    const employeesSource = activeAdminMode
      ? collection(db, 'employees')
      : query(collection(db, 'employees'), where('uid', '==', user.uid));

    const unsubEmployees = onSnapshot(
      employeesSource,
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<Employee, 'id'>),
        }));
        setEmployees(list);
        const mine = list.find((e) => e.uid === user.uid) ?? null;
        if (mine) {
          setMyEmployee(mine);
          writeCachedSessionProfile(user.uid, { employee: mine });
        }
      },
      (error) => {
        reportListenerError(error, OperationType.LIST, 'employees');
      }
    );

    const logsSource = activeAdminMode
      ? collection(db, 'attendanceLogs')
      : query(collection(db, 'attendanceLogs'), where('uid', '==', user.uid));

    const unsubLogs = onSnapshot(
      logsSource,
      (snap) => {
        setLogs(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<AttendanceLog, 'id'>),
          }))
        );
        setLogsLoaded(true);
      },
      (error) => {
        reportListenerError(error, OperationType.LIST, 'attendanceLogs');
        setLogsLoaded(true);
      }
    );

    const leavesSource = activeAdminMode
      ? collection(db, 'leaveRequests')
      : query(collection(db, 'leaveRequests'), where('uid', '==', user.uid));

    const unsubLeaves = onSnapshot(
      leavesSource,
      (snap) => {
        setLeaves(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<LeaveRequest, 'id'>),
          }))
        );
        setLeavesLoaded(true);
      },
      (error) => {
        reportListenerError(error, OperationType.LIST, 'leaveRequests');
        setLeavesLoaded(true);
      }
    );

    // Saved Reports listener (falls back gracefully to local cache if rules haven't deployed on external project)
    let unsubSavedReports = () => {};
    let unsubCompanyBackups = () => {};
    if (activeAdminMode) {
      unsubSavedReports = onSnapshot(
        collection(db, 'savedReports'),
        (snap) => {
          const remoteReports = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<SavedReport, 'id'>),
          }));
          setSavedReports(remoteReports);
          writeCachedSavedReports(remoteReports);
        },
        (error) => {
          console.warn(
            'savedReports listener fallback to local cache (deploy firestore.rules to enable cloud sync):',
            error
          );
        }
      );

      unsubCompanyBackups = onSnapshot(
        collection(db, 'companyBackups'),
        (snap) => {
          const remoteBackups = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<CompanyBackupSnapshot, 'id'>),
          }));
          setCompanyBackups(remoteBackups);
          writeCachedCompanyBackups(remoteBackups);
          setCompanyBackupsLoaded(true);
        },
        (error) => {
          console.warn(
            'companyBackups listener fallback to local cache (deploy firestore.rules to enable cloud sync):',
            error
          );
          setCompanyBackupsLoaded(true);
        }
      );
    }

    return () => {
      unsubCompanies();
      unsubSettings();
      unsubTerminals();
      unsubEmployees();
      unsubLogs();
      unsubLeaves();
      unsubSavedReports();
      unsubCompanyBackups();
    };
  }, [
    authReady,
    user,
    isEmailVerified,
    employeeChecked,
    isBootstrapSuperadmin,
    biometricLocked,
    portalRoute,
    activeAdminMode,
    companyAdminAllowed,
    resolvedAdminCompany?.id,
  ]);

  // Global server time anchoring & automatic offline attendance sync on reconnect
  useEffect(() => {
    if (!authReady || !user || !isEmailVerified || biometricLocked) return;
    let cancelled = false;

    const runSync = async () => {
      await syncServerTime();
      if (!cancelled && (typeof navigator === 'undefined' || navigator.onLine)) {
        await syncOfflineQueue(user.uid);
      }
    };

    void runSync();
    const interval = window.setInterval(() => {
      if (!cancelled) {
        void syncServerTime();
      }
    }, 120_000);

    const onOnline = () => {
      void runSync();
    };
    window.addEventListener('online', onOnline);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
      window.removeEventListener('online', onOnline);
    };
  }, [authReady, user, isEmailVerified, biometricLocked]);

  // Per-employee company settings subscription (so each tenant's rules reach its employees)
  useEffect(() => {
    if (
      !authReady ||
      !user ||
      !isEmailVerified ||
      biometricLocked ||
      !myEmployee?.companyId ||
      myEmployee.companyId === 'main'
    ) {
      setEmployeeCompanyDoc(null);
      return;
    }
    const unsub = onSnapshot(
      doc(db, 'companySettings', myEmployee.companyId),
      (snap) => {
        if (snap.exists()) {
          setEmployeeCompanyDoc(snap.data() as CompanySettings);
        }
      },
      () => {
        // fallback gracefully to global main company settings
      }
    );
    return () => unsub();
  }, [authReady, user, isEmailVerified, biometricLocked, myEmployee?.companyId]);

  const effectiveEmployeeCompany = useMemo<CompanySettings>(
    () => (employeeCompanyDoc ? { ...company, ...employeeCompanyDoc } : company),
    [company, employeeCompanyDoc]
  );

  const currentSelectedCompany = useMemo<CompanyTenant | null>(() => {
    if (!selectedCompany) return null;
    return companies.find((c) => c.id === selectedCompany.id) ?? selectedCompany;
  }, [companies, selectedCompany]);

  // Active Company Tenant & Scoped Multi-Tenant Data for Company Admin / Superadmin Assist Mode
  const activeTenant = useMemo<CompanyTenant | null>(() => {
    if (portalRoute === 'superadmin') return currentSelectedCompany;
    if (portalRoute === 'company_admin') {
      if (isBootstrapSuperadmin) {
        return currentSelectedCompany || resolvedAdminCompany || companies[0] || null;
      }
      return resolvedAdminCompany || companies[0] || null;
    }
    return null;
  }, [portalRoute, currentSelectedCompany, resolvedAdminCompany, companies, isBootstrapSuperadmin]);

  const effectiveCompanySettings = useMemo<CompanySettings>(() => {
    if (!activeTenant) return company;
    return {
      ...company,
      companyId: activeTenant.id,
      companyName: activeTenant.companyName || company.companyName,
      ragioneSociale: activeTenant.ragioneSociale || activeTenant.companyName || company.ragioneSociale,
      vatNumber: activeTenant.vatNumber ?? company.vatNumber,
      address: activeTenant.address ?? company.address,
      street:
        [activeTenant.street, activeTenant.streetNumber]
          .filter((part): part is string => Boolean(part && part.trim()))
          .join(' ')
          .slice(0, 120) || company.street,
      postalCode: activeTenant.postalCode ?? company.postalCode,
      city: activeTenant.city ?? company.city,
      province: activeTenant.province ?? company.province,
      logoDataUrl: activeTenant.logoDataUrl ?? company.logoDataUrl,
      qrTagline: activeTenant.qrTagline ?? company.qrTagline,
      qrTheme: activeTenant.qrTheme ?? company.qrTheme,
      qrCenterLogo: activeTenant.qrCenterLogo ?? company.qrCenterLogo,
      defaultWeeklyHours: activeTenant.defaultWeeklyHours ?? company.defaultWeeklyHours,
      defaultAnnualVacationDays:
        activeTenant.defaultAnnualVacationDays ?? company.defaultAnnualVacationDays,
      defaultAnnualPermitHours:
        activeTenant.defaultAnnualPermitHours ?? company.defaultAnnualPermitHours,
      latePenaltyEnabled:
        activeTenant.latePenaltyEnabled ?? company.latePenaltyEnabled ?? false,
      latePenaltyMinutes:
        activeTenant.latePenaltyMinutes ?? company.latePenaltyMinutes ?? 15,
      workStartTime:
        activeTenant.workStartTime ?? company.workStartTime ?? '09:00',
      dynamicQrReaderEnabled:
        activeTenant.dynamicQrReaderEnabled ?? company.dynamicQrReaderEnabled ?? false,
      totpCheckEnabled:
        activeTenant.totpCheckEnabled ?? company.totpCheckEnabled ?? false,
      gpsRandomCodeEnabled:
        activeTenant.gpsRandomCodeEnabled ?? company.gpsRandomCodeEnabled ?? true,
      leaveRequestsEnabled:
        activeTenant.leaveRequestsEnabled ?? company.leaveRequestsEnabled ?? true,
    };
  }, [activeTenant, company]);

  const scopedEmployees = useMemo(() => {
    if (!activeTenant) return employees;
    const isPrimaryCompany = companies.length <= 1 || companies[0]?.id === activeTenant.id;
    return employees.filter(
      (e) =>
        e.companyId === activeTenant.id ||
        (isPrimaryCompany && (!e.companyId || e.companyId === 'main'))
    );
  }, [employees, activeTenant, companies]);

  const scopedTerminals = useMemo(() => {
    if (!activeTenant) return terminals;
    const isPrimaryCompany = companies.length <= 1 || companies[0]?.id === activeTenant.id;
    const filtered = terminals.filter(
      (t) =>
        t.companyId === activeTenant.id ||
        (isPrimaryCompany && (!t.companyId || t.companyId === 'main'))
    );
    const seen = new Set<string>();
    return filtered.filter((t) => {
      if (seen.has(t.id)) return false;
      seen.add(t.id);
      return true;
    });
  }, [terminals, activeTenant, companies]);

  const scopedLogs = useMemo(() => {
    if (!activeTenant) return logs;
    const isPrimaryCompany = companies.length <= 1 || companies[0]?.id === activeTenant.id;
    return logs.filter(
      (l) =>
        l.companyId === activeTenant.id ||
        (isPrimaryCompany && (!l.companyId || l.companyId === 'main'))
    );
  }, [logs, activeTenant, companies]);

  const scopedLeaves = useMemo(() => {
    if (!activeTenant) return leaves;
    const isPrimaryCompany = companies.length <= 1 || companies[0]?.id === activeTenant.id;
    return leaves.filter(
      (l) =>
        l.companyId === activeTenant.id ||
        (isPrimaryCompany && (!l.companyId || l.companyId === 'main'))
    );
  }, [leaves, activeTenant, companies]);

  const scopedSavedReports = useMemo(() => {
    if (!activeTenant) return savedReports;
    const isPrimaryCompany = companies.length <= 1 || companies[0]?.id === activeTenant.id;
    return savedReports.filter(
      (r) =>
        r.companyId === activeTenant.id ||
        (isPrimaryCompany && (!r.companyId || r.companyId === 'main'))
    );
  }, [savedReports, activeTenant, companies]);

  const scopedCompanyBackups = useMemo(() => {
    if (!activeTenant) return companyBackups;
    const isPrimaryCompany = companies.length <= 1 || companies[0]?.id === activeTenant.id;
    return companyBackups.filter(
      (b) =>
        b.companyId === activeTenant.id ||
        (isPrimaryCompany && (!b.companyId || b.companyId === 'main'))
    );
  }, [companyBackups, activeTenant, companies]);

  const employeeScopedTerminals = useMemo(() => {
    // Superadmin testing App Utenti can scan active terminals across any managed company
    if (isBootstrapSuperadmin) return terminals;
    if (!myEmployee) return terminals;

    const empCompId = myEmployee.companyId || resolvedAdminCompany?.id;
    const isPrimary =
      !empCompId ||
      empCompId === 'main' ||
      (companies.length > 0 && companies[0].id === empCompId);

    if (empCompId && empCompId !== 'main') {
      const exactMatches = terminals.filter((t) => t.companyId === empCompId);
      const legacyMainMatches = terminals.filter(
        (t) => !t.companyId || t.companyId === 'main'
      );
      if (isPrimary || exactMatches.length === 0) {
        const seen = new Set<string>();
        return [...exactMatches, ...legacyMainMatches].filter((t) => {
          if (seen.has(t.id)) return false;
          seen.add(t.id);
          return true;
        });
      }
      return exactMatches;
    }

    const mainMatches = terminals.filter(
      (t) => !t.companyId || t.companyId === 'main'
    );
    if (mainMatches.length > 0) return mainMatches;

    // Self-registered employee in a single-company environment: allow that company's terminals
    const distinctCompanyIds = new Set(
      terminals.map((t) => t.companyId).filter((id): id is string => Boolean(id))
    );
    if (distinctCompanyIds.size <= 1) {
      return terminals;
    }
    return mainMatches;
  }, [terminals, myEmployee, companies, isBootstrapSuperadmin, resolvedAdminCompany]);

  // Helper to update local savedReports immediately + sync local cache
  const handleUpsertSavedReportLocal = (report: SavedReport) => {
    setSavedReports((prev) => {
      const exists = prev.some((r) => r.id === report.id);
      const next = exists
        ? prev.map((r) => (r.id === report.id ? report : r))
        : [report, ...prev];
      writeCachedSavedReports(next);
      return next;
    });
  };

  const handleRemoveSavedReportLocal = (reportId: string) => {
    setSavedReports((prev) => {
      const next = prev.filter((r) => r.id !== reportId);
      writeCachedSavedReports(next);
      return next;
    });
  };

  const handleUpsertCompanyBackupLocal = (backup: CompanyBackupSnapshot) => {
    setCompanyBackups((prev) => {
      const exists = prev.some((b) => b.id === backup.id);
      const next = exists
        ? prev.map((b) => (b.id === backup.id ? backup : b))
        : [backup, ...prev];
      writeCachedCompanyBackups(next);
      return next;
    });
  };

  const handleRemoveCompanyBackupLocal = (backupId: string) => {
    setCompanyBackups((prev) => {
      const next = prev.filter((b) => b.id !== backupId);
      writeCachedCompanyBackups(next);
      return next;
    });
  };

  const mapFirebaseAuthError = (err: unknown): { code: string; message: string } => {
    const code =
      typeof err === 'object' && err && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';
    switch (code) {
      case 'auth/unauthorized-domain':
        return {
          code,
          message:
            'Questo dominio non è ancora autorizzato nelle impostazioni Firebase Authentication per l’accesso con Google.',
        };
      case 'auth/popup-closed-by-user':
        return {
          code,
          message: 'Finestra di accesso Google chiusa prima del completamento.',
        };
      case 'auth/invalid-credential':
      case 'auth/wrong-password':
      case 'auth/user-not-found':
        return { code, message: 'Email o password non validi.' };
      case 'auth/email-already-in-use':
        return { code, message: 'Questa email è già registrata: prova ad accedere.' };
      case 'auth/weak-password':
        return { code, message: PASSWORD_POLICY_ERROR };
      case 'auth/invalid-email':
        return { code, message: 'Inserisci un indirizzo email valido.' };
      case 'auth/operation-not-allowed':
        return {
          code,
          message:
            'L’accesso con Email e Password va abilitato in Firebase Console → Authentication → Sign-in method.',
        };
      case 'auth/too-many-requests':
        return {
          code,
          message: 'Troppi tentativi ravvicinati: attendi qualche minuto prima di riprovare.',
        };
      default:
        return {
          code,
          message:
            err instanceof Error
              ? err.message
              : 'Impossibile completare l’autenticazione.',
        };
    }
  };

  const handleSignOut = async () => {
    setAuthError('');
    setAuthErrorCode('');
    setAuthNotice('');
    setSessionError(null);
    setPersonalPassNew('');
    setPersonalPassConfirm('');
    setPersonalPassCurrent('');
    setPersonalPassError('');
    setPersonalPassNeedsReauth(false);
    justSignedInRef.current = false;

    // Optimistically clear local React state so all Firestore listeners detach immediately
    setUser(null);
    setIsEmailVerified(false);
    setBiometricLocked(false);
    setMyEmployee(null);
    setEmployeeChecked(false);
    setCompanyAdminResolved(false);
    setCompanyAdminAllowed(false);
    setResolvedAdminCompany(null);
    setSelectedCompany(null);
    setUserSecurity(null);
    setTwoFactorVerifiedLocal(false);
    setEmployees([]);
    setTerminals([]);
    setLogs([]);
    setLeaves([]);
    setCompanies([]);

    const task = (async () => {
      try {
        await withTimeout(signOut(auth), 4000);
      } catch {
        // Session state already reset cleanly for the user
      } finally {
        pendingSignOutRef.current = null;
      }
    })();
    pendingSignOutRef.current = task;
    await task;
  };

  const handleGoogleSignIn = async () => {
    setAuthError('');
    setAuthErrorCode('');
    setAuthNotice('');
    setAuthBusy(true);
    justSignedInRef.current = true;
    try {
      if (pendingSignOutRef.current) {
        await pendingSignOutRef.current;
      }
      const res = await signInWithPopup(auth, googleProvider);
      setBiometricLocked(false);
      if (res.user && isBootstrapSuperadminEmail(res.user.email)) {
        setPortalRoute('superadmin');
        window.history.replaceState(null, '', '/superadmin');
      }
    } catch (err) {
      justSignedInRef.current = false;
      const mapped = mapFirebaseAuthError(err);
      setAuthErrorCode(mapped.code);
      setAuthError(mapped.message);
    } finally {
      setAuthBusy(false);
    }
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setAuthErrorCode('');
    setAuthNotice('');
    const trimmedEmail = loginEmail.trim();
    if (!trimmedEmail || !loginPassword) {
      setAuthError('Inserisci email e password.');
      return;
    }

    const isEmployeeSignup = portalRoute === 'employee' && emailMode === 'signup';
    const isAdminSignup = (portalRoute === 'superadmin' || portalRoute === 'company_admin') && emailMode === 'signup';

    if (emailMode === 'signup') {
      if (!confirmPassword) {
        setAuthError('Conferma la password digitandola una seconda volta.');
        return;
      }
      if (loginPassword !== confirmPassword) {
        setAuthError('Le password non coincidono. Verifica e riprova.');
        return;
      }
    }

    const cleanFirst = regFirstName.trim().slice(0, 60);
    const cleanLast = regLastName.trim().slice(0, 60);
    const cleanDept = regDepartment.trim().slice(0, 60) || 'Operativo';

    if (isEmployeeSignup) {
      if (!cleanFirst || !cleanLast) {
        setAuthError('Inserisci Nome e Cognome per attivare il tuo profilo.');
        return;
      }
      if (!passwordRules.isValid) {
        setAuthError(PASSWORD_POLICY_ERROR);
        return;
      }
      if (!consentPrivacy || !consentGps) {
        setAuthError(
          'Per registrarti devi accettare l’Informativa Privacy GDPR e l’Informativa GPS.'
        );
        return;
      }
    } else if (isAdminSignup) {
      if (!passwordRules.isValid) {
        setAuthError(PASSWORD_POLICY_ERROR);
        return;
      }
      if (portalRoute === 'superadmin' && !isBootstrapSuperadminEmail(trimmedEmail)) {
        setAuthError(
          `Solo gli indirizzi autorizzati come Superadmin Master (${BOOTSTRAP_SUPERADMIN_EMAILS.join(', ')}) possono creare l'account superadmin iniziale.`
        );
        return;
      }
    }

    setAuthBusy(true);
    justSignedInRef.current = true;
    try {
      if (pendingSignOutRef.current) {
        await pendingSignOutRef.current;
      }
      if (isEmployeeSignup) {
        const consentIso = new Date().toISOString();
        setPendingConsentAt(consentIso);
        const cred = await createUserWithEmailAndPassword(
          auth,
          trimmedEmail,
          loginPassword
        );
        savePendingSignupProfile(cred.user.uid, {
          firstName: cleanFirst,
          lastName: cleanLast,
          department: cleanDept,
          privacyConsentAt: consentIso,
        });
        await updateProfile(cred.user, {
          displayName: `${cleanFirst} ${cleanLast}`.trim(),
        }).catch(() => {});
        setLocalUserSecurityCache(cred.user.uid, {
          uid: cred.user.uid,
          email: trimmedEmail.toLowerCase(),
          twoFactorEnabled: false,
          privacyConsentAt: consentIso,
          privacyPolicyVersion: LEGAL_POLICY_VERSION,
          gpsConsentAccepted: true,
        });
        try {
          await sendEmailVerificationWithReturn(cred.user, '/');
          setAuthNotice(
            'Account creato! Apri l’email ricevuta e clicca sul link di conferma per entrare subito.'
          );
        } catch (verifyErr) {
          const mappedVerify = mapFirebaseAuthError(verifyErr);
          setAuthErrorCode(mappedVerify.code);
          setAuthError(
            `Account creato, ma l’invio dell’email di conferma non è riuscito: ${mappedVerify.message}`
          );
        }
      } else if (isAdminSignup) {
        const cred = await createUserWithEmailAndPassword(
          auth,
          trimmedEmail,
          loginPassword
        );
        await updateProfile(cred.user, {
          displayName: isBootstrapSuperadminEmail(trimmedEmail) ? 'Superadmin Master' : 'Amministratore Aziendale',
        }).catch(() => {});
        try {
          const currentPath =
            portalRoute === 'superadmin'
              ? '/superadmin'
              : portalRoute === 'company_admin'
                ? '/azienda'
                : '/';
          await sendEmailVerificationWithReturn(cred.user, currentPath);
          setAuthNotice(
            'Account e password creati con successo! Verifica la tua email o accedi.'
          );
        } catch {
          setAuthNotice('Account e password creati con successo!');
        }
      } else {
        await signInWithEmailAndPassword(auth, trimmedEmail, loginPassword);
        if (isBootstrapSuperadminEmail(trimmedEmail)) {
          setPortalRoute('superadmin');
          window.history.replaceState(null, '', '/superadmin');
        }
      }
      setBiometricLocked(false);
    } catch (err) {
      justSignedInRef.current = false;
      const mapped = mapFirebaseAuthError(err);
      setAuthErrorCode(mapped.code);
      setAuthError(mapped.message);
    } finally {
      setAuthBusy(false);
    }
  };

  const handlePasswordReset = async () => {
    setAuthError('');
    setAuthErrorCode('');
    setAuthNotice('');
    const trimmedEmail = loginEmail.trim();
    if (!trimmedEmail) {
      setAuthError('Inserisci prima la tua email nel campo sopra per ricevere il link di reset password.');
      return;
    }
    setAuthBusy(true);
    try {
      const currentPath =
        portalRoute === 'superadmin'
          ? '/superadmin'
          : portalRoute === 'company_admin'
            ? '/azienda'
            : '/';
      savePendingResetEmail(trimmedEmail);
      const res = await sendPasswordResetWithReturn(trimmedEmail, currentPath);
      if (res.unauthorizedContinueDomain) {
        setAuthErrorCode('auth/unauthorized-continue-uri');
      }
      setAuthNotice(
        res.usedContinueUrl
          ? `Link di reset inviato a ${trimmedEmail}! Dopo aver scelto la nuova password, clicca su "Continua" nella pagina di conferma per tornare subito in PresenzeQR. (Controlla anche SPAM / Posta Indesiderata).`
          : `Richiesta inviata per ${trimmedEmail}! ⚠️ Controlla subito la cartella SPAM / Posta Indesiderata (il mittente è solitamente noreply@${auth.app.options.projectId}.firebaseapp.com). Per far comparire il pulsante di ritorno automatico all'app su questo dominio, autorizza l'hostname indicato sotto in Firebase Auth.`
      );
    } catch (err) {
      const mapped = mapFirebaseAuthError(err);
      setAuthErrorCode(mapped.code);
      if (mapped.code === 'auth/user-not-found' || mapped.message.toLowerCase().includes('user')) {
        setAuthError(
          `Nessun account trovato con l'email "${trimmedEmail}". Seleziona la scheda "Primo Accesso" per impostare la tua password oppure accedi con Google.`
        );
      } else {
        setAuthError(mapped.message);
      }
    } finally {
      setAuthBusy(false);
    }
  };

  const handleRefreshEmailVerification = async () => {
    if (!auth.currentUser) return;
    setVerificationBusy(true);
    setAuthError('');
    setAuthNotice('');
    try {
      await auth.currentUser.reload();
      await auth.currentUser.getIdToken(true);
      if (auth.currentUser.emailVerified) {
        setIsEmailVerified(true);
        if (isBootstrapSuperadminEmail(auth.currentUser.email)) {
          setPortalRoute('superadmin');
          window.history.replaceState(null, '', '/superadmin');
        }
      } else {
        setAuthNotice(
          'Email non ancora confermata. Clicca sul link ricevuto via email e poi premi di nuovo questo pulsante.'
        );
      }
    } catch (err) {
      const mapped = mapFirebaseAuthError(err);
      setAuthError(mapped.message);
    } finally {
      setVerificationBusy(false);
    }
  };

  const handleResendVerification = async () => {
    if (!auth.currentUser) return;
    setVerificationBusy(true);
    setAuthError('');
    setAuthNotice('');
    try {
      const currentPath =
        portalRoute === 'superadmin'
          ? '/superadmin'
          : portalRoute === 'company_admin'
            ? '/azienda'
            : '/';
      await sendEmailVerificationWithReturn(auth.currentUser, currentPath);
      setAuthNotice('Nuova email di conferma inviata. Controlla la posta in arrivo.');
    } catch (err) {
      const mapped = mapFirebaseAuthError(err);
      setAuthError(mapped.message);
    } finally {
      setVerificationBusy(false);
    }
  };

  // Automatically complete verification when the user clicks the link in Mail and returns to the app
  useEffect(() => {
    if (!authReady || !user || isEmailVerified) return;

    const checkVerification = async () => {
      if (!auth.currentUser) return;
      try {
        await auth.currentUser.reload();
        if (auth.currentUser.emailVerified) {
          await auth.currentUser.getIdToken(true);
          setIsEmailVerified(true);
          if (isBootstrapSuperadminEmail(auth.currentUser.email)) {
            setPortalRoute('superadmin');
            window.history.replaceState(null, '', '/superadmin');
          }
        }
      } catch {
        // ignore transient errors during background polling
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void checkVerification();
      }
    };
    const onFocus = () => {
      void checkVerification();
    };

    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    const interval = window.setInterval(() => {
      void checkVerification();
    }, 2000);

    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(interval);
    };
  }, [authReady, user, isEmailVerified]);

  const handleUnlockWithBiometrics = async () => {
    if (!bioEnrollment) return;
    setBiometricBusy(true);
    setBiometricError('');
    try {
      const ok = await verifyBiometricUnlock(bioEnrollment);
      if (ok) {
        justSignedInRef.current = true;
        setBiometricLocked(false);
      }
    } catch (err) {
      setBiometricError(
        err instanceof Error
          ? err.message
          : 'Impossibile verificare Face ID / Impronta.'
      );
    } finally {
      setBiometricBusy(false);
    }
  };

  const handleEnrollBiometricsForCurrentUser = async () => {
    if (!user || !user.email) return;
    setBiometricBusy(true);
    setBiometricError('');
    try {
      const enrollment = await enrollBiometricLock({
        uid: user.uid,
        email: user.email,
        displayName: user.displayName || user.email.split('@')[0],
      });
      setBioEnrollment(enrollment);
    } catch (err) {
      setBiometricError(
        err instanceof Error
          ? err.message
          : 'Impossibile registrare Face ID / Impronta su questo dispositivo.'
      );
    } finally {
      setBiometricBusy(false);
    }
  };

  const handleSelfRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !user.email) return;
    const cleanFirst = regFirstName.trim().slice(0, 60);
    const cleanLast = regLastName.trim().slice(0, 60);
    if (!cleanFirst || !cleanLast) return;
    setRegSubmitting(true);
    const consentAt =
      pendingConsentAt || userSecurity?.privacyConsentAt || new Date().toISOString();
    try {
      const randomBadge = `EMP-${Math.floor(1000 + Math.random() * 9000)}`;
      const docRef = await addDoc(collection(db, 'employees'), {
        uid: user.uid,
        email: user.email.toLowerCase(),
        firstName: cleanFirst,
        lastName: cleanLast,
        badgeCode: randomBadge,
        department: regDepartment.trim().slice(0, 60) || 'Operativo',
        role: 'employee',
        status: 'active',
        contractType: 'indeterminato',
        ccnlLevel: 'Da definire',
        weeklyHours: company.defaultWeeklyHours || 40,
        workDaysPerWeek: 5,
        hireDate: formatIsoDate(new Date()),
        contractEndDate: '',
        annualVacationDays: company.defaultAnnualVacationDays || 26,
        annualPermitHours: company.defaultAnnualPermitHours || 104,
        initialVacationHours: 0,
        initialPermitHours: 0,
        twoFactorEnabled: twoFactorVerifiedLocal || Boolean(userSecurity?.twoFactorEnabled),
        privacyConsentAt: consentAt,
        privacyPolicyVersion: LEGAL_POLICY_VERSION,
        gpsConsentAccepted: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setMyEmployee({
        id: docRef.id,
        uid: user.uid,
        email: user.email.toLowerCase(),
        firstName: cleanFirst,
        lastName: cleanLast,
        badgeCode: randomBadge,
        department: regDepartment.trim() || 'Operativo',
        role: 'employee',
        status: 'active',
        contractType: 'indeterminato',
        ccnlLevel: 'Da definire',
        weeklyHours: company.defaultWeeklyHours || 40,
        workDaysPerWeek: 5,
        hireDate: formatIsoDate(new Date()),
        contractEndDate: '',
        annualVacationDays: company.defaultAnnualVacationDays || 26,
        annualPermitHours: company.defaultAnnualPermitHours || 104,
        initialVacationHours: 0,
        initialPermitHours: 0,
        twoFactorEnabled: twoFactorVerifiedLocal || Boolean(userSecurity?.twoFactorEnabled),
        privacyConsentAt: consentAt,
        privacyPolicyVersion: LEGAL_POLICY_VERSION,
        gpsConsentAccepted: true,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'employees');
    } finally {
      setRegSubmitting(false);
    }
  };

  const handleCompleteFirstPasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!auth.currentUser || !myEmployee) return;
    setPersonalPassError('');
    if (!personalPassRules.isValid) {
      setPersonalPassError(PASSWORD_POLICY_ERROR);
      return;
    }
    if (personalPassNew !== personalPassConfirm) {
      setPersonalPassError('Le due password non coincidono. Controlla e riprova.');
      return;
    }

    setPersonalPassBusy(true);
    try {
      if (
        personalPassNeedsReauth &&
        personalPassCurrent &&
        auth.currentUser.email
      ) {
        const cred = EmailAuthProvider.credential(
          auth.currentUser.email,
          personalPassCurrent
        );
        await reauthenticateWithCredential(auth.currentUser, cred);
      }

      await updatePassword(auth.currentUser, personalPassNew);
      await updateDoc(doc(db, 'employees', myEmployee.id), {
        mustChangePassword: false,
        updatedAt: serverTimestamp(),
      });
      setMyEmployee((prev) =>
        prev ? { ...prev, mustChangePassword: false } : prev
      );
      setPersonalPassNew('');
      setPersonalPassConfirm('');
      setPersonalPassConfirmShow(false);
      setPersonalPassCurrent('');
      setPersonalPassNeedsReauth(false);
    } catch (err) {
      const code =
        typeof err === 'object' && err && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      if (code === 'auth/requires-recent-login') {
        setPersonalPassNeedsReauth(true);
        setPersonalPassError(
          'Per conferma di sicurezza inserisci qui sotto la password provvisoria ricevuta dall’azienda e poi salva.'
        );
      } else if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        setPersonalPassError('La password provvisoria inserita non è corretta.');
      } else {
        setPersonalPassError(
          err instanceof Error
            ? err.message
            : 'Impossibile salvare la nuova password.'
        );
      }
    } finally {
      setPersonalPassBusy(false);
    }
  };

  const handleCookieConsentSaved = (consent: StoredCookieConsent) => {
    if (user) {
      setLocalUserSecurityCache(user.uid, {
        cookieConsentMode: consent.mode,
        analyticsCookies: consent.analyticsCookies,
        marketingCookies: consent.marketingCookies,
        cookieConsentAt: consent.acceptedAtIso,
      });
      void setDoc(
        doc(db, 'userSecurity', user.uid),
        {
          uid: user.uid,
          email: (user.email || '').toLowerCase(),
          cookieConsentMode: consent.mode,
          analyticsCookies: consent.analyticsCookies,
          marketingCookies: consent.marketingCookies,
          cookieConsentAt: consent.acceptedAtIso,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      ).catch(() => {});

      void recordAuditLog({
        action: 'GDPR_COOKIE_CONSENT_UPDATED',
        severity: 'INFO',
        resource: 'userSecurity/cookies',
        details: `Preferenze cookie aggiornate: mode=${consent.mode}, analytics=${String(consent.analyticsCookies)}, marketing=${String(consent.marketingCookies)}`,
        actorRole: isBootstrapSuperadmin
          ? 'SUPERADMIN'
          : companyAdminAllowed
            ? 'ADMIN'
            : 'USER',
      });
    }
  };

  const globalDialogs = (
    <>
      <LegalComplianceModal
        open={legalModalOpen}
        initialTab={legalModalTab}
        companyName={effectiveCompanySettings.ragioneSociale || effectiveCompanySettings.companyName}
        onClose={() => setLegalModalOpen(false)}
        onConsentUpdated={handleCookieConsentSaved}
      />
      <CookieConsentBanner
        onOpenPolicy={openLegalModal}
        onConsentSaved={handleCookieConsentSaved}
      />
    </>
  );

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F7F7F5] dark:bg-[#141210] flex flex-col">
        <OfflineIndicator />
        <div className="flex-1 flex items-center justify-center p-6">
          <div className="flex items-center gap-3 text-sm font-medium text-[#6B635B] dark:text-[#B8B0A6]">
            <BrandMark className="w-6 h-6" />
            <span>Caricamento PresenzeQR...</span>
          </div>
        </div>
        {globalDialogs}
      </div>
    );
  }

  if (pendingEmailAction) {
    return (
      <>
        <AuthActionResetCard
          action={pendingEmailAction}
          theme={theme}
          onToggleTheme={toggleTheme}
          onCompleteAutoLogin={(email, continueUrl) => {
            clearPendingResetEmail();
            justSignedInRef.current = true;
            setBiometricLocked(false);
            setPendingEmailAction(null);
            const targetPath = resolveSameOriginPath(continueUrl);
            if (targetPath) {
              setPortalRoute(parsePortalRoute(targetPath));
              window.history.replaceState(null, '', targetPath);
            } else if (isBootstrapSuperadminEmail(email)) {
              setPortalRoute('superadmin');
              window.history.replaceState(null, '', '/superadmin');
            }
          }}
          onFallbackToLogin={(email, notice, continueUrl) => {
            clearPendingResetEmail();
            setPendingEmailAction(null);
            if (email) setLoginEmail(email);
            setAuthTab('email');
            setEmailMode('signin');
            setAuthError('');
            setAuthNotice(notice);
            const targetPath = resolveSameOriginPath(continueUrl);
            if (targetPath) {
              setPortalRoute(parsePortalRoute(targetPath));
              window.history.replaceState(null, '', targetPath);
            }
          }}
          onCancel={() => {
            setPendingEmailAction(null);
          }}
        />
        {globalDialogs}
      </>
    );
  }

  // ============================================================================
  // UNAUTHENTICATED VIEWS — STRICTLY ISOLATED BY PORTAL ROUTE
  // ============================================================================
  if (!user) {
    if (portalRoute === 'company_admin' || portalRoute === 'superadmin') {
      return (
        <AdminLoginView
          isSuperadminRoute={portalRoute === 'superadmin'}
          theme={theme}
          onToggleTheme={toggleTheme}
          authError={authError}
          authErrorCode={authErrorCode}
          authNotice={authNotice}
          authBusy={authBusy}
          emailMode={emailMode}
          loginEmail={loginEmail}
          loginPassword={loginPassword}
          showPassword={showPassword}
          onToggleShowPassword={() => setShowPassword((prev) => !prev)}
          confirmPassword={confirmPassword}
          onSetConfirmPassword={setConfirmPassword}
          showConfirmPassword={showConfirmPassword}
          onToggleShowConfirmPassword={() => setShowConfirmPassword((prev) => !prev)}
          onSetEmailMode={(mode) => {
            setEmailMode(mode);
            setConfirmPassword('');
            setAuthError('');
          }}
          onSetLoginEmail={setLoginEmail}
          onSetLoginPassword={setLoginPassword}
          onClearFeedback={() => {
            setAuthError('');
            setAuthNotice('');
          }}
          onUseEmailAuthFallback={() => {
            setAuthTab('email');
            setAuthError('');
            setAuthErrorCode('');
          }}
          onSubmitEmailAuth={(e) => void handleEmailAuth(e)}
          onPasswordReset={() => void handlePasswordReset()}
          onGoogleSignIn={() => void handleGoogleSignIn()}
          onOpenLegalModal={openLegalModal}
          globalDialogs={globalDialogs}
        />
      );
    }

    return (
      <EmployeeLandingLoginView
        theme={theme}
        onToggleTheme={toggleTheme}
        authTab={authTab}
        onSetAuthTab={setAuthTab}
        emailMode={emailMode}
        onSetEmailMode={(mode) => {
          setEmailMode(mode);
          setConfirmPassword('');
          setAuthError('');
        }}
        authError={authError}
        authErrorCode={authErrorCode}
        authNotice={authNotice}
        authBusy={authBusy}
        regFirstName={regFirstName}
        onSetRegFirstName={setRegFirstName}
        regLastName={regLastName}
        onSetRegLastName={setRegLastName}
        loginEmail={loginEmail}
        onSetLoginEmail={setLoginEmail}
        loginPassword={loginPassword}
        onSetLoginPassword={setLoginPassword}
        showPassword={showPassword}
        onToggleShowPassword={() => setShowPassword((prev) => !prev)}
        confirmPassword={confirmPassword}
        onSetConfirmPassword={setConfirmPassword}
        showConfirmPassword={showConfirmPassword}
        onToggleShowConfirmPassword={() => setShowConfirmPassword((prev) => !prev)}
        passwordRules={passwordRules}
        consentPrivacy={consentPrivacy}
        onSetConsentPrivacy={setConsentPrivacy}
        consentGps={consentGps}
        onSetConsentGps={setConsentGps}
        bioEnrollment={bioEnrollment}
        onClearError={() => {
          setAuthError('');
          setAuthErrorCode('');
        }}
        onUseEmailAuthFallback={() => {
          setAuthTab('email');
          setAuthError('');
          setAuthErrorCode('');
        }}
        onSubmitEmailAuth={(e) => void handleEmailAuth(e)}
        onPasswordReset={() => void handlePasswordReset()}
        onGoogleSignIn={() => void handleGoogleSignIn()}
        onSwitchToCompanyAdmin={() => setPortalRoute('company_admin')}
        onOpenLegalModal={openLegalModal}
        globalDialogs={globalDialogs}
      />
    );
  }

  // ============================================================================
  // BIOMETRIC APP LOCK GATE (FOR RETURNING USERS WITH FACE ID / TOUCH ID ENROLLED)
  // ============================================================================
  if (biometricLocked && bioEnrollment) {
    return (
      <BiometricLockGateView
        theme={theme}
        onToggleTheme={toggleTheme}
        userEmail={user.email}
        bioEnrollment={bioEnrollment}
        biometricError={biometricError}
        biometricBusy={biometricBusy}
        onUnlock={() => void handleUnlockWithBiometrics()}
        onSignOut={() => void handleSignOut()}
        globalDialogs={globalDialogs}
      />
    );
  }

  // ============================================================================
  // EMAIL VERIFICATION GATE (STREAMLINED DOUBLE VERIFICATION VIA EMAIL)
  // ============================================================================
  if (!isEmailVerified) {
    return (
      <EmailVerificationGateView
        theme={theme}
        onToggleTheme={toggleTheme}
        userEmail={user.email}
        isSuperadminEmail={isBootstrapSuperadminEmail(user?.email)}
        authError={authError}
        authNotice={authNotice}
        verificationBusy={verificationBusy}
        onRefreshVerification={() => void handleRefreshEmailVerification()}
        onResendVerification={() => void handleResendVerification()}
        onSignOut={() => void handleSignOut()}
        globalDialogs={globalDialogs}
      />
    );
  }

  // ============================================================================
  // AUTHENTICATED TOP BAR (SCOPED STRICTLY PER PORTAL)
  // ============================================================================
  const canSwitchAdminToEmployee = isBootstrapSuperadmin || companyAdminAllowed;

  const topBar = (
    <div className="no-print sticky top-0 z-50 pt-safe bg-white dark:bg-[#1D1A17]">
      <div className="mac-titlebar-spacer" aria-hidden="true" />
      <OfflineIndicator />
      {devBypassEnvAllowed && isBootstrapSuperadmin && devBypassState.disabled && (
        <div
          role="alert"
          className="bg-[#D63F34] text-white px-3 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs font-semibold shadow-sm"
        >
          <div className="flex items-center gap-2 min-w-0">
            <ShieldAlert className="w-4 h-4 shrink-0 animate-pulse" />
            <span className="uppercase tracking-wide font-bold">
              ATTENZIONE: Sistema di sicurezza disattivato
            </span>
            <span className="hidden sm:inline opacity-95 font-normal">
              (Modalità sviluppo — riattivazione automatica tra{' '}
              <span className="font-mono font-bold tabular-nums">
                {formatRemainingCountdown(remainingDevBypassMs)}
              </span>{' '}
              di inattività)
            </span>
            <span className="sm:hidden font-mono font-bold tabular-nums opacity-95">
              ({formatRemainingCountdown(remainingDevBypassMs)})
            </span>
          </div>
          <button
            type="button"
            onClick={() => handleToggleDevSecurityBypass(false)}
            className="px-2.5 py-1 text-[11px] font-bold bg-white text-[#9E261E] rounded-lg hover:bg-red-50 transition-colors shrink-0 cursor-pointer select-none touch-manipulation"
          >
            Riattiva sicurezza ora
          </button>
        </div>
      )}
      {devBypassEnvAllowed && isBootstrapSuperadmin && devSecurityNotice && !devBypassState.disabled && (
        <div
          role="status"
          className="bg-emerald-700 text-white px-3 sm:px-6 py-1.5 flex items-center justify-between gap-2 text-xs font-medium"
        >
          <span>{devSecurityNotice}</span>
          <button
            type="button"
            onClick={() => setDevSecurityNotice('')}
            className="text-[11px] underline shrink-0 cursor-pointer select-none touch-manipulation"
          >
            Chiudi
          </button>
        </div>
      )}
      {biometricError && (
        <div
          role="alert"
          className="bg-[#D63F34] text-white px-3 sm:px-6 py-2 flex items-center justify-between gap-2 text-xs font-medium shadow-sm"
        >
          <div className="flex items-center gap-2 min-w-0">
            <Fingerprint className="w-4 h-4 shrink-0" />
            <span className="truncate">{biometricError}</span>
          </div>
          <button
            type="button"
            onClick={() => setBiometricError('')}
            className="text-[11px] underline shrink-0 cursor-pointer select-none touch-manipulation"
          >
            Chiudi
          </button>
        </div>
      )}
      <header className="bg-white dark:bg-[#1D1A17] border-b border-[#E4E2DD] dark:border-[#332D27] px-3 sm:px-6 px-safe h-14 flex items-center justify-between gap-2 sm:gap-3">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <div className="inline-flex items-center gap-1.5 sm:gap-2 text-sm sm:text-base font-bold tracking-tight text-[#2D251F] dark:text-[#F5F3EE] whitespace-nowrap min-w-0">
            <BrandMark className="w-5 h-5 shrink-0" />
            <span className="truncate">PresenzeQR</span>
          </div>
          {canSwitchAdminToEmployee && (
            <nav
              aria-label="Selettore area portale"
              className="inline-flex items-center gap-1 p-1 bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl shrink-0"
            >
              {isBootstrapSuperadmin && (
                <button
                  type="button"
                  onClick={() =>
                    navigatePortal('superadmin', { clearSelectedCompany: true })
                  }
                  className={`min-h-[34px] inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer select-none touch-manipulation ${
                    portalRoute === 'superadmin' && !selectedCompany
                      ? 'bg-[#D63F34] text-white'
                      : 'text-[#6B635B] dark:text-[#B8B0A6] hover:text-[#2D251F] dark:hover:text-[#F5F3EE]'
                  }`}
                >
                  <Shield className="w-3.5 h-3.5 shrink-0 pointer-events-none" />
                  <span className="hidden sm:inline pointer-events-none">Superadmin</span>
                </button>
              )}
              {!isBootstrapSuperadmin && (
                <button
                  type="button"
                  onClick={() => navigatePortal('company_admin')}
                  className={`min-h-[34px] inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer select-none touch-manipulation ${
                    portalRoute === 'company_admin'
                      ? 'bg-[#E6A100] text-[#2D251F]'
                      : 'text-[#6B635B] dark:text-[#B8B0A6] hover:text-[#2D251F] dark:hover:text-[#F5F3EE]'
                  }`}
                >
                  <Building2 className="w-3.5 h-3.5 shrink-0 pointer-events-none" />
                  <span className="hidden sm:inline pointer-events-none">Backend Azienda</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => navigatePortal('employee')}
                className={`min-h-[34px] inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer select-none touch-manipulation ${
                  portalRoute === 'employee'
                    ? 'bg-[#2D251F] dark:bg-[#F5F3EE] text-white dark:text-[#141210]'
                    : 'text-[#6B635B] dark:text-[#B8B0A6] hover:text-[#2D251F] dark:hover:text-[#F5F3EE]'
                }`}
              >
                <Smartphone className="w-3.5 h-3.5 shrink-0 pointer-events-none" />
                <span className="hidden sm:inline pointer-events-none">App Utenti</span>
              </button>
            </nav>
          )}
        </div>

        <div className="flex items-center gap-1 sm:gap-2 shrink-0">
          <span className="hidden lg:inline text-xs text-[#6B635B] dark:text-[#B8B0A6] truncate max-w-[180px]">
            {user.email}
          </span>
          <PWAInstallButton />
          <RefreshButton />
          <ThemeToggle theme={theme} onToggle={toggleTheme} compact />
          {bioEnrollment && bioEnrollment.uid === user.uid ? (
            <button
              type="button"
              onClick={() => {
                setBiometricError('');
                setBiometricLocked(true);
              }}
              title="Blocca con Face ID / Impronta"
              aria-label="Blocca con Face ID o Impronta"
              className="min-h-[38px] sm:min-h-[40px] inline-flex items-center gap-1 px-2 sm:px-2.5 py-1.5 text-xs font-semibold text-[#2D251F] dark:text-[#E6A100] bg-[#E6A100]/20 rounded-xl hover:bg-[#E6A100]/30 transition-colors whitespace-nowrap shrink-0 cursor-pointer select-none touch-manipulation"
            >
              <Lock className="w-3.5 h-3.5 pointer-events-none" />
              <span className="hidden sm:inline pointer-events-none">Blocca</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={biometricBusy}
              onClick={() => void handleEnrollBiometricsForCurrentUser()}
              title="Attiva Face ID / Impronta Digitale su questo dispositivo"
              aria-label="Attiva Face ID o Impronta Digitale"
              className="min-h-[38px] sm:min-h-[40px] inline-flex items-center gap-1 px-2 sm:px-2.5 py-1.5 text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE] bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl hover:bg-[#E4E2DD] dark:hover:bg-[#332D27] transition-colors whitespace-nowrap shrink-0 cursor-pointer select-none touch-manipulation"
            >
              <Fingerprint className="w-3.5 h-3.5 text-[#E6A100] shrink-0 pointer-events-none" />
              <span className="hidden md:inline pointer-events-none">
                {biometricBusy ? 'Attivazione...' : 'Attiva Face ID'}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="min-h-[38px] sm:min-h-[40px] inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE] bg-white dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl hover:bg-[#F7F7F5] dark:hover:bg-[#332D27] transition-colors whitespace-nowrap shrink-0 cursor-pointer select-none touch-manipulation"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0 pointer-events-none" />
            <span className="pointer-events-none">Esci</span>
          </button>
        </div>
      </header>
    </div>
  );

  if (!employeeChecked || (portalRoute === 'company_admin' && !companyAdminResolved)) {
    return (
      <div className="min-h-screen bg-[#F7F7F5] dark:bg-[#141210] flex flex-col">
        {topBar}
        <div className="flex-1 flex items-center justify-center p-6">
          <div className="flex items-center gap-2.5 text-sm font-medium text-[#6B635B] dark:text-[#B8B0A6]">
            <BrandMark className="w-5 h-5" />
            <span>Verifica profilo e permessi di accesso...</span>
          </div>
        </div>
        {globalDialogs}
      </div>
    );
  }

  if (sessionError) {
    return (
      <div className="min-h-screen bg-[#F7F7F5] dark:bg-[#141210] flex flex-col">
        {topBar}
        <main className="flex-1 flex items-center justify-center p-6">
          <div className="bg-white dark:bg-[#1D1A17] border border-[#D63F34]/30 rounded-2xl p-6 max-w-md w-full space-y-4">
            <h1 className="text-base font-bold text-[#2D251F] dark:text-[#F5F3EE]">
              Impossibile caricare i dati aziendali
            </h1>
            <p className="text-xs text-[#9E261E] dark:text-[#FFB4AC] break-words">
              {sessionError}
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="min-h-[40px] px-4 py-2 text-xs font-semibold text-white bg-[#2D251F] dark:bg-[#D63F34] rounded-xl"
              >
                Riprova
              </button>
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="min-h-[40px] px-4 py-2 text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE] bg-white dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl"
              >
                Cambia account
              </button>
            </div>
          </div>
        </main>
        {globalDialogs}
      </div>
    );
  }

  // ============================================================================
  // PORTAL 1: /superadmin — STRICTLY BOOTSTRAP SUPERADMIN ONLY
  // ============================================================================
  if (portalRoute === 'superadmin') {
    if (!isBootstrapSuperadmin) {
      return (
        <AccessDeniedGateView
          topBar={topBar}
          globalDialogs={globalDialogs}
          title="Accesso Superadmin Negato"
          description={
            <>
              L’account <strong>{user.email}</strong> non dispone dei privilegi di Superadmin
              Master per questa console.
            </>
          }
          primaryCtaBgClass="bg-[#2D251F] dark:bg-[#D63F34]"
          onSignOut={() => void handleSignOut()}
        />
      );
    }

    if (currentSelectedCompany) {
      return (
        <div className="min-h-screen bg-[#F7F7F5] dark:bg-[#141210] flex flex-col">
          {topBar}
          <SuperadminBackend
            currentUserEmail={user.email || BOOTSTRAP_SUPERADMIN_EMAIL}
            currentUserUid={user.uid}
            company={effectiveCompanySettings}
            companyTenant={currentSelectedCompany}
            isSuperadminAssistMode
            onExitAssistMode={() => setSelectedCompany(null)}
            employees={scopedEmployees}
            terminals={scopedTerminals}
            logs={scopedLogs}
            leaves={scopedLeaves}
            savedReports={scopedSavedReports}
            onUpsertSavedReportLocal={handleUpsertSavedReportLocal}
            onRemoveSavedReportLocal={handleRemoveSavedReportLocal}
            companyBackups={scopedCompanyBackups}
            backupsDataReady={logsLoaded && leavesLoaded && companyBackupsLoaded}
            onUpsertCompanyBackupLocal={handleUpsertCompanyBackupLocal}
            onRemoveCompanyBackupLocal={handleRemoveCompanyBackupLocal}
            onOpenLegalModal={openLegalModal}
          />
          {globalDialogs}
        </div>
      );
    }

    return (
      <div className="min-h-screen bg-[#F7F7F5] dark:bg-[#141210] flex flex-col">
        {topBar}
        <SuperadminMasterDashboard
          currentUserEmail={user.email || BOOTSTRAP_SUPERADMIN_EMAIL}
          companies={companies}
          onSelectCompany={(comp) => setSelectedCompany(comp)}
          onOpenEmployeeApp={() => navigatePortal('employee')}
          devSecurityDisabled={devBypassEnvAllowed ? devBypassState.disabled : false}
          devSecurityRemainingMs={devBypassEnvAllowed ? remainingDevBypassMs : 0}
          onToggleDevSecurity={
            devBypassEnvAllowed ? handleToggleDevSecurityBypass : undefined
          }
        />
        {globalDialogs}
      </div>
    );
  }

  // ============================================================================
  // PORTAL 2: /azienda (/backend, /admin) — COMPANY ADMIN BACKEND ONLY
  // ============================================================================
  if (portalRoute === 'company_admin') {
    if (!isBootstrapSuperadmin && !companyAdminAllowed) {
      return (
        <AccessDeniedGateView
          topBar={topBar}
          globalDialogs={globalDialogs}
          title="Accesso Backend Aziendale Negato"
          description={
            <>
              L’account <strong>{user.email}</strong> è registrato come dipendente e non è
              abilitato all’area amministrativa aziendale.
            </>
          }
          primaryCtaBgClass="bg-[#D63F34]"
          onSignOut={() => void handleSignOut()}
        />
      );
    }

    return (
      <div className="min-h-screen bg-[#F7F7F5] dark:bg-[#141210] flex flex-col">
        {topBar}
        <SuperadminBackend
          currentUserEmail={user.email || BOOTSTRAP_SUPERADMIN_EMAIL}
          currentUserUid={user.uid}
          company={effectiveCompanySettings}
          companyTenant={activeTenant}
          employees={scopedEmployees}
          terminals={scopedTerminals}
          logs={scopedLogs}
          leaves={scopedLeaves}
          savedReports={scopedSavedReports}
          onUpsertSavedReportLocal={handleUpsertSavedReportLocal}
          onRemoveSavedReportLocal={handleRemoveSavedReportLocal}
          companyBackups={scopedCompanyBackups}
          backupsDataReady={logsLoaded && leavesLoaded && companyBackupsLoaded}
          onUpsertCompanyBackupLocal={handleUpsertCompanyBackupLocal}
          onRemoveCompanyBackupLocal={handleRemoveCompanyBackupLocal}
          onOpenLegalModal={openLegalModal}
        />
        {globalDialogs}
      </div>
    );
  }

  // ============================================================================
  // PORTAL 3: / — END-USER EMPLOYEE PWA ONLY (COMPLETELY SEPARATE FROM BACKEND)
  // ============================================================================
  if (!myEmployee) {
    return (
      <EmployeeSelfRegisterGateView
        topBar={topBar}
        globalDialogs={globalDialogs}
        userEmail={user.email}
        regFirstName={regFirstName}
        regLastName={regLastName}
        regDepartment={regDepartment}
        regSubmitting={regSubmitting}
        onSetRegFirstName={setRegFirstName}
        onSetRegLastName={setRegLastName}
        onSetRegDepartment={setRegDepartment}
        onSubmit={(e) => void handleSelfRegister(e)}
      />
    );
  }

  if (myEmployee.status === 'suspended') {
    return (
      <SuspendedEmployeeGateView topBar={topBar} globalDialogs={globalDialogs} />
    );
  }

  if (myEmployee.mustChangePassword) {
    return (
      <FirstPasswordChangeGateView
        topBar={topBar}
        globalDialogs={globalDialogs}
        employeeFirstName={myEmployee.firstName}
        personalPassError={personalPassError}
        personalPassNeedsReauth={personalPassNeedsReauth}
        personalPassCurrent={personalPassCurrent}
        personalPassNew={personalPassNew}
        personalPassConfirm={personalPassConfirm}
        personalPassShow={personalPassShow}
        personalPassConfirmShow={personalPassConfirmShow}
        personalPassBusy={personalPassBusy}
        personalPassRules={personalPassRules}
        onSetCurrent={setPersonalPassCurrent}
        onSetNew={setPersonalPassNew}
        onSetConfirm={setPersonalPassConfirm}
        onToggleShowNew={() => setPersonalPassShow((p) => !p)}
        onToggleShowConfirm={() => setPersonalPassConfirmShow((p) => !p)}
        onSubmit={(e) => void handleCompleteFirstPasswordChange(e)}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#F7F7F5] dark:bg-[#141210] flex flex-col">
      {topBar}
      <EmployeePortal
        employee={myEmployee}
        company={effectiveEmployeeCompany}
        terminals={employeeScopedTerminals}
        logs={logs}
        leaves={leaves}
        onBiometricChange={(enrolled) =>
          setBioEnrollment(enrolled ? getBiometricEnrollment() : null)
        }
        onOpenLegalModal={openLegalModal}
        onEmployeeUpdated={(updated) => setMyEmployee(updated)}
      />
      {globalDialogs}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppContent />
    </ErrorBoundary>
  );
}
