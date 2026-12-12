import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import {
  AlertTriangle,
  ArrowLeft,
  Building2,
  Check,
  Circle,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Fingerprint,
  KeyRound,
  LogOut,
  Mail,
  MoreVertical,
  QrCode,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  UserCheck,
} from 'lucide-react';
import {
  AuthActionResetCard,
  type PendingEmailAction,
} from './components/AuthActionResetCard';
import { BauhausBanner, BrandMark } from './components/BauhausArt';
import {
  CookieConsentBanner,
  getStoredCookieConsent,
  type StoredCookieConsent,
} from './components/CookieConsentBanner';
import { EmployeePortal, type EmployeeMenuModal } from './components/EmployeePortal';
import { ErrorBoundary } from './components/ErrorBoundary';
import {
  LEGAL_POLICY_VERSION,
  LegalComplianceModal,
  type LegalTab,
} from './components/LegalComplianceModal';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallButton } from './components/PWAInstallButton';
import { RefreshButton } from './components/RefreshButton';
import { SuperadminBackend } from './components/SuperadminBackend';
import { SuperadminMasterDashboard } from './components/SuperadminMasterDashboard';
import { ThemeToggle } from './components/ThemeToggle';
import {
  getLocalUserTwoFactorStatus,
  setLocalUserSecurityCache,
} from './components/TwoFactorGate';
import {
  BOOTSTRAP_SUPERADMIN_EMAIL,
  BOOTSTRAP_SUPERADMIN_EMAILS,
  bootstrapSuperadminAccount,
  buildSupabaseReturnUrl,
  ensureUserProfileRow,
  formatExactDurationIt,
  getCurrentUserProfile,
  isBootstrapSuperadminEmail,
  isSupabaseUserEmailVerified,
  mapSupabaseAuthError,
  readResetCooldownRemainingSeconds,
  saveResetCooldownSeconds,
  saveUserGdprConsent,
} from './services/authService';
import {
  createEmployeeRecord,
  createTerminalRecord,
  fetchAttendanceLogsList,
  fetchEmployeesList,
  fetchLeaveRequestsList,
  fetchSavedReportsList,
  fetchTerminalsList,
  findEmployeesByUidOrEmail,
  linkAuthenticatedEmployeeHistory,
  updateEmployeeFields,
} from './services/backendService';
import { fetchAllCompaniesFull, saveCompanyTenant } from './services/companyService';
import { isSupabaseConfigured, supabase } from './supabaseClient';
import type {
  AttendanceLog,
  CompanySettings,
  CompanyTenant,
  Employee,
  LeaveRequest,
  SavedReport,
  Terminal,
  UserSecurityProfile,
} from './types';
import {
  getBiometricEnrollment,
  isBiometricIframeBlocked,
  verifyBiometricUnlock,
  type BiometricEnrollment,
} from './utils/biometrics';
import { formatIsoDate, resolveCompanyAdminFullName } from './utils/calculations';
import { DEFAULT_GEOFENCE_METERS } from './utils/geo';
import { syncOfflineQueue, syncServerTime } from './utils/offlineQueue';
import { evaluatePasswordPolicy, PASSWORD_POLICY_ERROR } from './utils/passwordPolicy';
import { readCachedSavedReports, writeCachedSavedReports } from './utils/reportStorage';
import { recordAuditLog } from './utils/audit';
import { useTheme } from './utils/theme';
import { generateTotpSeed } from './utils/totp';

try {
  if (typeof window !== 'undefined') {
    window.localStorage.removeItem('presenzaqr_employee_device_lock_v1');
  }
} catch {
  // ignore
}

type PortalRoute = 'employee' | 'company_admin' | 'superadmin';

function getSupabaseUserDisplayName(user: User | null): string {
  if (!user) return '';
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  const fromMeta =
    (typeof meta.display_name === 'string' && meta.display_name) ||
    (typeof meta.full_name === 'string' && meta.full_name) ||
    (typeof meta.name === 'string' && meta.name) ||
    '';
  return fromMeta.trim();
}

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
  initialError: string;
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
    return { pendingEmailAction: null, initialEmail: '', initialNotice: '', initialError: '' };
  }
  try {
    const url = new URL(window.location.href);
    const hashParams = new URLSearchParams(url.hash.replace(/^#/, ''));
    const modeParam =
      url.searchParams.get('mode') ||
      url.searchParams.get('type') ||
      hashParams.get('type');
    const passwordReset = url.searchParams.get('passwordReset');
    const emailVerified = url.searchParams.get('emailVerified');
    const hasAuthTokens =
      url.searchParams.has('code') ||
      url.searchParams.has('token_hash') ||
      hashParams.has('access_token') ||
      hashParams.has('error') ||
      url.searchParams.has('error');

    if (modeParam === 'recovery' || passwordReset === '1') {
      return {
        pendingEmailAction: { mode: 'resetPassword', continueUrl: url.pathname || '/' },
        initialEmail: readPendingResetEmail(),
        initialNotice: '',
        initialError: '',
      };
    }

    if (url.searchParams.has('error') || hashParams.has('error')) {
      const errorCode =
        url.searchParams.get('error_code') || hashParams.get('error_code') || '';
      const errorDesc =
        url.searchParams.get('error_description') || hashParams.get('error_description') || '';
      const savedEmail = readPendingResetEmail();
      const friendlyError =
        errorCode.toLowerCase().includes('expired') ||
        errorDesc.toLowerCase().includes('expired') ||
        errorDesc.toLowerCase().includes('invalid')
          ? 'Il link ricevuto via email è scaduto o già stato utilizzato. Richiedi un nuovo link con "Password dimenticata?".'
          : errorDesc || 'Il link di autenticazione non è valido o è scaduto.';
      for (const k of ['error', 'error_code', 'error_description']) {
        url.searchParams.delete(k);
      }
      const cleanSearch = url.searchParams.toString();
      window.history.replaceState(
        null,
        '',
        `${url.pathname}${cleanSearch ? `?${cleanSearch}` : ''}`
      );
      return {
        pendingEmailAction: null,
        initialEmail: savedEmail,
        initialNotice: '',
        initialError: friendlyError,
      };
    }

    if (modeParam === 'signup' || emailVerified === 'done') {
      if (!hasAuthTokens) {
        url.searchParams.delete('emailVerified');
        window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
      }
      return {
        pendingEmailAction: null,
        initialEmail: '',
        initialNotice: 'Indirizzo email confermato! Ora puoi accedere all’app.',
        initialError: '',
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
        initialError: '',
      };
    }
  } catch {
    // ignore malformed query URL
  }
  return { pendingEmailAction: null, initialEmail: '', initialNotice: '', initialError: '' };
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

interface SavedAdminWorkspace {
  portalRoute: PortalRoute;
  selectedCompany: CompanyTenant | null;
  updatedAt: number;
}

const ADMIN_WORKSPACE_PREFIX = 'presenzaqr_admin_workspace_';
const BIO_SESSION_UID_KEY = 'presenzaqr_bio_session_uid';

function readSavedAdminWorkspace(uid: string): SavedAdminWorkspace | null {
  if (typeof window === 'undefined' || !uid) return null;
  try {
    const raw = window.localStorage.getItem(`${ADMIN_WORKSPACE_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedAdminWorkspace>;
    if (
      parsed.portalRoute !== 'employee' &&
      parsed.portalRoute !== 'company_admin' &&
      parsed.portalRoute !== 'superadmin'
    ) {
      return null;
    }
    return {
      portalRoute: parsed.portalRoute,
      selectedCompany: parsed.selectedCompany ?? null,
      updatedAt: parsed.updatedAt || Date.now(),
    };
  } catch {
    return null;
  }
}

function writeSavedAdminWorkspace(
  uid: string,
  workspace: Omit<SavedAdminWorkspace, 'updatedAt'>
): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    window.localStorage.setItem(
      `${ADMIN_WORKSPACE_PREFIX}${uid}`,
      JSON.stringify({
        ...workspace,
        updatedAt: Date.now(),
      })
    );
  } catch {
    // ignore storage errors
  }
}

function clearSavedAdminWorkspace(uid?: string): void {
  if (typeof window === 'undefined') return;
  try {
    if (uid) {
      window.localStorage.removeItem(`${ADMIN_WORKSPACE_PREFIX}${uid}`);
      for (let i = window.localStorage.length - 1; i >= 0; i--) {
        const k = window.localStorage.key(i);
        if (k && k.startsWith(`presenzaqr_backend_tab_${uid}_`)) {
          window.localStorage.removeItem(k);
        }
      }
    }
    window.sessionStorage.removeItem(BIO_SESSION_UID_KEY);
  } catch {
    // ignore storage errors
  }
}

function pickPreferredEmployee(list: Employee[]): Employee | null {
  if (list.length === 0) return null;
  if (list.length === 1) return list[0];
  const score = (e: Employee): number => {
    let s = 0;
    if (e.role !== 'superadmin' && e.badgeCode !== 'ADM-001') s += 100;
    if (e.status === 'active') s += 20;
    else if (e.status === 'pending') s += 10;
    if (e.companyId && e.companyId !== 'main') s += 5;
    if (e.uid) s += 2;
    return s;
  };
  return [...list].sort((a, b) => score(b) - score(a))[0] ?? list[0];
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
  pecEmail: '',
  sdiCode: '',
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
  gpsRandomCodeEnabled: false,
  leaveRequestsEnabled: false,
  leaveRequestsVisibleInBackend: false,
  gpsRandomCodeVisibleInBackend: false,
  totpCheckVisibleInBackend: false,
  dynamicQrReaderVisibleInBackend: false,
  latePenaltyVisibleInBackend: false,
  employeePrintEnabled: false,
  leavePermitMode: 'hours_only',
  leaveVacationMode: 'days_to_hours',
  leavePermitStepHours: 0.5,
  leaveAutoExcludeRestDays: true,
  closureFullDays: [],
  closureHalfDays: [],
};

function AppContent() {
  const { theme, toggleTheme } = useTheme();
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

  const [initialAuthReturn] = useState<InitialAuthReturnState>(() =>
    consumeInitialAuthReturnState()
  );
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState(() => initialAuthReturn.initialError);
  const [profileRoleSuperadmin, setProfileRoleSuperadmin] = useState(false);

  const [company, setCompany] = useState<CompanySettings>(DEFAULT_COMPANY);
  const [employeeCompanyDoc, setEmployeeCompanyDoc] = useState<CompanySettings | null>(null);
  const [companies, setCompanies] = useState<CompanyTenant[]>([]);
  const [supabaseDbError, setSupabaseDbError] = useState<string | null>(null);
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

  // Security & Legal state
  const [userSecurity, setUserSecurity] = useState<UserSecurityProfile | null>(null);
  const [twoFactorVerifiedLocal, setTwoFactorVerifiedLocal] = useState(false);

  // Self-registration form for new employees
  const [regFirstName, setRegFirstName] = useState('');
  const [regLastName, setRegLastName] = useState('');
  const [regDepartment, setRegDepartment] = useState('Operativo');
  const [regSubmitting, setRegSubmitting] = useState(false);
  const [sessionError, setSessionError] = useState<string | null>(null);

  const [pendingEmailAction, setPendingEmailAction] = useState<PendingEmailAction | null>(
    () => initialAuthReturn.pendingEmailAction
  );

  // Auth panel state (Email/Password + Google + Face ID/Impronta)
  const [authTab, setAuthTab] = useState<'email' | 'google' | 'biometric'>('email');
  const [emailMode, setEmailMode] = useState<'signin' | 'signup'>('signin');
  const [loginEmail, setLoginEmail] = useState(() => initialAuthReturn.initialEmail);
  const [loginPassword, setLoginPassword] = useState('');
  const [loginConfirmPassword, setLoginConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [consentPrivacy, setConsentPrivacy] = useState(false);
  const [consentGps, setConsentGps] = useState(false);
  const [pendingConsentAt, setPendingConsentAt] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [authNotice, setAuthNotice] = useState(() => initialAuthReturn.initialNotice);
  const [verificationBusy, setVerificationBusy] = useState(false);
  const [isEmailVerified, setIsEmailVerified] = useState(false);
  const [resetCooldownSecs, setResetCooldownSecs] = useState(() =>
    readResetCooldownRemainingSeconds()
  );

  useEffect(() => {
    if (resetCooldownSecs <= 0) return;
    const timer = window.setInterval(() => {
      setResetCooldownSecs(readResetCooldownRemainingSeconds());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resetCooldownSecs]);

  // Legal modal state
  const [legalModalOpen, setLegalModalOpen] = useState(false);
  const [legalModalTab, setLegalModalTab] = useState<LegalTab>('privacy');

  // Employee header three-dots menu & active modal
  const [employeeMenuOpen, setEmployeeMenuOpen] = useState(false);
  const [employeeActiveModal, setEmployeeActiveModal] =
    useState<EmployeeMenuModal>(null);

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
  const workspaceRestoredUidRef = useRef('');
  const pendingSignOutRef = useRef<Promise<void> | null>(null);

  const isBootstrapSuperadmin =
    Boolean(user && isEmailVerified) &&
    (isBootstrapSuperadminEmail(user?.email) || profileRoleSuperadmin);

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

  const applyAuthenticatedUser = useCallback((nextUser: User | null) => {
    setUser(nextUser);
    setIsEmailVerified(isSupabaseUserEmailVerified(nextUser));
    setAuthReady(true);
    setSessionError(null);
    const enrollment = getBiometricEnrollment();
    setBioEnrollment(enrollment);
    if (!nextUser) {
      justSignedInRef.current = false;
      setProfileRoleSuperadmin(false);
      setBiometricLocked(false);
      setEmployeeMenuOpen(false);
      setEmployeeActiveModal(null);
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
      setTwoFactorVerifiedLocal(getLocalUserTwoFactorStatus(nextUser.id));
      let unlockedInSession = false;
      try {
        unlockedInSession =
          typeof window !== 'undefined' &&
          window.sessionStorage.getItem(BIO_SESSION_UID_KEY) === nextUser.id;
      } catch {
        unlockedInSession = false;
      }
      if (justSignedInRef.current) {
        try {
          window.sessionStorage.setItem(BIO_SESSION_UID_KEY, nextUser.id);
        } catch {
          // ignore storage errors
        }
      }
      if (
        enrollment &&
        enrollment.uid === nextUser.id &&
        !justSignedInRef.current &&
        !unlockedInSession
      ) {
        setBiometricLocked(true);
      }
    }
  }, []);

  useEffect(() => {
    let active = true;

    const initAuth = async () => {
      if (!isSupabaseConfigured) {
        setAuthError(
          'Configurazione Supabase mancante: imposta VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY nelle Environment Variables del tuo pannello di hosting (es. Cloudflare Pages).'
        );
        setAuthReady(true);
        return;
      }
      try {
        const { data, error } = await supabase.auth.getSession();
        if (!active) return;
        if (error) {
          setAuthError(error.message);
        }
        applyAuthenticatedUser(data.session?.user ?? null);
      } catch (err) {
        if (!active) return;
        setAuthError(
          err instanceof Error
            ? err.message
            : 'Errore di inizializzazione autenticazione Supabase.'
        );
        setAuthReady(true);
      }
    };

    void initAuth();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      if (pendingSignOutRef.current && session?.user) {
        return;
      }
      if (event === 'PASSWORD_RECOVERY') {
        setPendingEmailAction({
          mode: 'resetPassword',
          continueUrl: typeof window !== 'undefined' ? window.location.pathname : '/',
        });
      }
      applyAuthenticatedUser(session?.user ?? null);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [applyAuthenticatedUser]);

  // Non-blocking Supabase profile & GDPR consent sync
  useEffect(() => {
    if (!authReady || !user || !isEmailVerified || biometricLocked) return;
    let cancelled = false;
    const emailLower = (user.email || '').toLowerCase();

    const syncUserSecurity = async () => {
      try {
        const profile = await getCurrentUserProfile();
        if (!cancelled && profile) {
          setProfileRoleSuperadmin(profile.role === 'SUPERADMIN');
        }

        const cookieChoice = getStoredCookieConsent();
        if (cookieChoice) {
          await saveUserGdprConsent(user.id, {
            necessaryCookies: true,
            analyticsCookies: cookieChoice.analyticsCookies,
            marketingCookies: cookieChoice.marketingCookies,
            mode: cookieChoice.mode,
            acceptedAtIso: cookieChoice.acceptedAtIso || pendingConsentAt || new Date().toISOString(),
            policyVersion: LEGAL_POLICY_VERSION,
          });
        }

        const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
        const twoFactorMeta = Boolean(meta.two_factor_enabled);
        const loadedSec: UserSecurityProfile = {
          uid: user.id,
          email: emailLower,
          twoFactorEnabled: twoFactorMeta || getLocalUserTwoFactorStatus(user.id),
          privacyConsentAt: pendingConsentAt ?? undefined,
          privacyPolicyVersion: LEGAL_POLICY_VERSION,
          gpsConsentAccepted: true,
        };

        if (!cancelled) {
          setUserSecurity(loadedSec);
          if (loadedSec.twoFactorEnabled) {
            setTwoFactorVerifiedLocal(true);
            setLocalUserSecurityCache(user.id, { twoFactorEnabled: true });
          }
        }
      } catch {
        // Non-blocking security sync
      }
    };

    void syncUserSecurity();
    return () => {
      cancelled = true;
    };
  }, [authReady, user, isEmailVerified, biometricLocked, pendingConsentAt]);

  // Fast-path + parallel role & profile resolution via Supabase
  useEffect(() => {
    if (!authReady || !user || !isEmailVerified || biometricLocked) return;
    let cancelled = false;

    const emailLower = (user.email || '').toLowerCase();
    const cached = readCachedSessionProfile(user.id);

    if (cached) {
      if (
        cached.employee &&
        (isBootstrapSuperadmin ||
          (cached.employee.role !== 'superadmin' && cached.employee.badgeCode !== 'ADM-001'))
      ) {
        setMyEmployee(cached.employee);
        setEmployeeChecked(true);
      }
      if (cached.companyAdminAllowed && (isBootstrapSuperadmin || cached.resolvedAdminCompany)) {
        setResolvedAdminCompany(cached.resolvedAdminCompany);
        setCompanyAdminAllowed(true);
        setCompanyAdminResolved(true);
      }
    }

    const ensureSuperadminBootstrap = async () => {
      try {
        await ensureUserProfileRow({
          uid: user.id,
          email: emailLower,
          displayName: getSupabaseUserDisplayName(user) || 'Superadmin Master',
          role: 'SUPERADMIN',
        });

        const [compsRes, termsRes, empRes] = await Promise.allSettled([
          withTimeout(fetchAllCompaniesFull(), SESSION_LOOKUP_TIMEOUT_MS),
          withTimeout(fetchTerminalsList(false), SESSION_LOOKUP_TIMEOUT_MS),
          withTimeout(findEmployeesByUidOrEmail(user.id, emailLower), SESSION_LOOKUP_TIMEOUT_MS),
        ]);

        let defaultCompanyId = '';
        if (compsRes.status === 'fulfilled' && !compsRes.value.timedOut) {
          if (compsRes.value.value.length > 0) {
            defaultCompanyId = compsRes.value.value[0].id;
          } else {
            const created = await saveCompanyTenant(null, {
              companyName: DEFAULT_COMPANY.companyName,
              ragioneSociale: DEFAULT_COMPANY.ragioneSociale || DEFAULT_COMPANY.companyName,
              vatNumber: DEFAULT_COMPANY.vatNumber || '00000000000',
              pecEmail: '',
              sdiCode: '',
              address: DEFAULT_COMPANY.address || 'Sede Centrale',
              adminEmail: emailLower,
              subscriptionPlan: '1_year',
              startDate: formatIsoDate(new Date()),
              endDate: formatIsoDate(new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)),
              priceEur: 990,
              status: 'active',
              extendedSettings: {
                defaultWeeklyHours: DEFAULT_COMPANY.defaultWeeklyHours,
                defaultAnnualVacationDays: DEFAULT_COMPANY.defaultAnnualVacationDays,
                defaultAnnualPermitHours: DEFAULT_COMPANY.defaultAnnualPermitHours,
              },
            }).catch(() => null);
            if (created?.id) {
              defaultCompanyId = created.id;
            }
          }
        }

        if (
          termsRes.status === 'fulfilled' &&
          !termsRes.value.timedOut &&
          termsRes.value.value.length === 0 &&
          defaultCompanyId
        ) {
          await createTerminalRecord({
            companyId: defaultCompanyId,
            name: 'Ingresso Principale',
            location: 'Sede Centrale - Piano Terra',
            qrSecret: 'QR-INGRESSO-01',
            totpSeed: generateTotpSeed(),
            active: true,
            createdBy: user.id,
            geoEnabled: false,
            latitude: 0,
            longitude: 0,
            radiusMeters: DEFAULT_GEOFENCE_METERS,
          }).catch(() => {});
        }

        if (empRes.status === 'fulfilled' && !empRes.value.timedOut) {
          const list = empRes.value.value;
          if (list.length === 0 && defaultCompanyId) {
            const parts = (getSupabaseUserDisplayName(user) || 'Admin Aziendale').split(' ');
            const firstName = parts[0] || 'Admin';
            const lastName = parts.slice(1).join(' ') || 'Aziendale';
            const createdEmp = await createEmployeeRecord({
              companyId: defaultCompanyId,
              uid: user.id,
              email: emailLower,
              firstName: firstName.slice(0, 60),
              lastName: lastName.slice(0, 60),
              badgeCode: 'ADM-001',
              department: 'Direzione',
              role: 'superadmin',
              status: 'active',
              contractType: 'indeterminato',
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
            }).catch(() => null);

            if (createdEmp) {
              writeCachedSessionProfile(user.id, {
                employee: createdEmp,
                companyAdminAllowed: true,
              });
              if (!cancelled) {
                setMyEmployee(createdEmp);
                setEmployeeChecked(true);
              }
            }
          } else if (list.length > 0) {
            const resolvedEmp = list[0];
            writeCachedSessionProfile(user.id, {
              employee: resolvedEmp,
              companyAdminAllowed: true,
            });
            if (!cancelled) {
              setMyEmployee(resolvedEmp);
              setEmployeeChecked(true);
            }
          }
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
      const currentCache = readCachedSessionProfile(user.id);
      let allowedAdmin = currentCache?.companyAdminAllowed ?? false;
      let matchedCompany: CompanyTenant | null = currentCache?.resolvedAdminCompany ?? null;
      try {
        const [profileRes, compsRes] = await Promise.all([
          withTimeout(getCurrentUserProfile(), SESSION_LOOKUP_TIMEOUT_MS).catch(() => ({
            timedOut: true as const,
          })),
          withTimeout(fetchAllCompaniesFull(), SESSION_LOOKUP_TIMEOUT_MS).catch(() => ({
            timedOut: true as const,
          })),
        ]);

        const allCompanies = !compsRes.timedOut ? compsRes.value : [];
        const profile = !profileRes.timedOut ? profileRes.value : null;

        if (profile?.role === 'SUPERADMIN') {
          if (!cancelled) setProfileRoleSuperadmin(true);
          allowedAdmin = true;
        }

        if (profile?.companyId) {
          const foundById = allCompanies.find((c) => c.id === profile.companyId) || null;
          if (foundById) {
            matchedCompany = foundById;
            allowedAdmin = true;
          }
        }

        if (!matchedCompany && emailLower) {
          const foundByEmail =
            allCompanies.find((c) => c.adminEmail.toLowerCase() === emailLower) || null;
          if (foundByEmail) {
            matchedCompany = foundByEmail;
            allowedAdmin = true;
          }
        }

        if (matchedCompany) {
          await ensureUserProfileRow({
            uid: user.id,
            email: emailLower,
            displayName: getSupabaseUserDisplayName(user) || 'Admin Aziendale',
            role: profile?.role === 'SUPERADMIN' ? 'SUPERADMIN' : 'ADMIN',
            companyId: matchedCompany.id,
          });
        }
      } catch {
        // Ignore if not an admin
      }

      writeCachedSessionProfile(user.id, {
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
        const linkRes = await withTimeout(
          linkAuthenticatedEmployeeHistory(),
          SESSION_LOOKUP_TIMEOUT_MS
        );
        const linkedAnyHistory =
          !linkRes.timedOut &&
          linkRes.value !== null &&
          (linkRes.value.linkedLogs > 0 || linkRes.value.linkedLeaves > 0);

        const res = await withTimeout(
          findEmployeesByUidOrEmail(user.id, emailLower),
          SESSION_LOOKUP_TIMEOUT_MS
        );

        if (res.timedOut) {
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

        const preferredEmp = pickPreferredEmployee(res.value);
        if (preferredEmp) {
          const resolvedEmp: Employee = { ...preferredEmp, uid: user.id };
          const patch: { uid?: string; status?: Employee['status'] } = {};
          if (preferredEmp.uid !== user.id) patch.uid = user.id;
          if (preferredEmp.status === 'pending') {
            patch.status = 'active';
            resolvedEmp.status = 'active';
          }
          if (Object.keys(patch).length > 0) {
            void updateEmployeeFields(preferredEmp.id, patch).catch(() => {});
          }
          writeCachedSessionProfile(user.id, { employee: resolvedEmp });
          if (!cancelled) {
            setMyEmployee(resolvedEmp);
            setEmployeeChecked(true);
            if (linkedAnyHistory && typeof window !== 'undefined') {
              window.dispatchEvent(new CustomEvent('presenzaqr-data-changed'));
            }
          }
          return;
        }

        const pendingReg = readPendingSignupProfile(user.id);
        if (pendingReg && portalRoute === 'employee') {
          const randomBadge = `EMP-${Math.floor(1000 + Math.random() * 9000)}`;
          const createdEmp = await createEmployeeRecord({
            uid: user.id,
            email: emailLower,
            firstName: pendingReg.firstName,
            lastName: pendingReg.lastName,
            badgeCode: randomBadge,
            department: pendingReg.department,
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
            twoFactorEnabled: false,
            privacyConsentAt: pendingReg.privacyConsentAt,
            privacyPolicyVersion: LEGAL_POLICY_VERSION,
            gpsConsentAccepted: true,
          });
          clearPendingSignupProfile(user.id);
          writeCachedSessionProfile(user.id, { employee: createdEmp });
          if (!cancelled) {
            setMyEmployee(createdEmp);
            setEmployeeChecked(true);
          }
          return;
        }

        const parts = getSupabaseUserDisplayName(user).split(' ');
        writeCachedSessionProfile(user.id, { employee: null });
        if (!cancelled) {
          setRegFirstName(parts[0] || '');
          setRegLastName(parts.slice(1).join(' ') || '');
          setMyEmployee(null);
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
          void linkAuthenticatedEmployeeHistory();
          const fastRes = await withTimeout(
            findEmployeesByUidOrEmail(user.id, emailLower),
            SESSION_LOOKUP_TIMEOUT_MS
          );
          if (!cancelled && !fastRes.timedOut && fastRes.value.length > 0) {
            const resolvedEmp = pickPreferredEmployee(fastRes.value);
            if (resolvedEmp) {
              writeCachedSessionProfile(user.id, {
                employee: resolvedEmp,
                companyAdminAllowed: true,
              });
              setMyEmployee(resolvedEmp);
            }
            setEmployeeChecked(true);
          } else if (!cancelled && fastRes.timedOut) {
            setEmployeeChecked(true);
          }
        } else {
          void linkAuthenticatedEmployeeHistory();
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

  // Ripristina automaticamente la sessione di lavoro Admin/Superadmin (portale e azienda aperta) al ricaricamento
  useEffect(() => {
    if (!authReady || !user || !isEmailVerified || biometricLocked) return;
    if (!isBootstrapSuperadmin && !companyAdminResolved) return;
    if (workspaceRestoredUidRef.current === user.id) return;
    workspaceRestoredUidRef.current = user.id;

    const saved = readSavedAdminWorkspace(user.id);
    if (!saved) return;

    const isRootReload =
      typeof window !== 'undefined' &&
      window.location.pathname === '/' &&
      !window.location.search;

    if (saved.portalRoute === 'superadmin' && isBootstrapSuperadmin) {
      if (isRootReload || portalRoute === 'superadmin') {
        if (portalRoute !== 'superadmin') {
          setPortalRoute('superadmin');
          if (typeof window !== 'undefined') {
            window.history.replaceState(null, '', '/superadmin');
          }
        }
        if (saved.selectedCompany && !selectedCompany) {
          setSelectedCompany(saved.selectedCompany);
        }
      }
    } else if (
      saved.portalRoute === 'company_admin' &&
      (isBootstrapSuperadmin || companyAdminAllowed) &&
      isRootReload
    ) {
      setPortalRoute(isBootstrapSuperadmin ? 'superadmin' : 'company_admin');
      if (typeof window !== 'undefined') {
        window.history.replaceState(
          null,
          '',
          isBootstrapSuperadmin ? '/superadmin' : '/azienda'
        );
      }
    }
  }, [
    authReady,
    user,
    isEmailVerified,
    biometricLocked,
    isBootstrapSuperadmin,
    companyAdminResolved,
    companyAdminAllowed,
    portalRoute,
    selectedCompany,
  ]);

  // Salva in modo sicuro il contesto di lavoro corrente per questo utente autorizzato
  useEffect(() => {
    if (!authReady || !user || !isEmailVerified) return;
    if (workspaceRestoredUidRef.current !== user.id) return;
    if (portalRoute === 'superadmin' && !isBootstrapSuperadmin) return;
    if (
      portalRoute === 'company_admin' &&
      !isBootstrapSuperadmin &&
      !companyAdminAllowed
    ) {
      return;
    }
    writeSavedAdminWorkspace(user.id, {
      portalRoute,
      selectedCompany: portalRoute === 'superadmin' ? selectedCompany : null,
    });
  }, [
    authReady,
    user,
    isEmailVerified,
    portalRoute,
    selectedCompany,
    isBootstrapSuperadmin,
    companyAdminAllowed,
  ]);

  // Un Superadmin Bootstrap entra sempre nella Console Superadmin (/superadmin) prima di scegliere il backend aziendale
  useEffect(() => {
    if (
      authReady &&
      user &&
      isEmailVerified &&
      isBootstrapSuperadmin &&
      portalRoute === 'company_admin'
    ) {
      setSelectedCompany(null);
      setPortalRoute('superadmin');
      if (typeof window !== 'undefined') {
        window.history.replaceState(null, '', '/superadmin');
      }
    }
  }, [authReady, user, isEmailVerified, isBootstrapSuperadmin, portalRoute]);

  const loggedDeniedPortalRef = useRef<string>('');
  useEffect(() => {
    if (!authReady || !user || !isEmailVerified || !employeeChecked) return;
    const isDeniedSuperadmin = portalRoute === 'superadmin' && !isBootstrapSuperadmin;
    const isDeniedCompanyAdmin =
      portalRoute === 'company_admin' && !isBootstrapSuperadmin && !companyAdminAllowed;
    if (!isDeniedSuperadmin && !isDeniedCompanyAdmin) return;

    const key = `${user.id}:${portalRoute}`;
    if (loggedDeniedPortalRef.current === key) return;
    loggedDeniedPortalRef.current = key;

    const cleanName = getSupabaseUserDisplayName(user);
    const deniedActorName = myEmployee
      ? `${myEmployee.firstName} ${myEmployee.lastName}`.trim()
      : cleanName && !cleanName.includes('@')
        ? cleanName
        : 'Utente';

    void recordAuditLog({
      action: 'PORTAL_ACCESS_DENIED',
      severity: 'BLOCKED',
      resource: `route/${portalRoute}`,
      details: `Tentativo di accesso bloccato al portale ${portalRoute} da utente privo di privilegi (${deniedActorName})`,
      actorRole: 'USER',
      actorDisplayName: deniedActorName,
    });
  }, [authReady, user, isEmailVerified, employeeChecked, portalRoute, isBootstrapSuperadmin, companyAdminAllowed, myEmployee]);

  const refreshSupabaseData = useCallback(async () => {
    if (
      !authReady ||
      !user ||
      !isEmailVerified ||
      biometricLocked ||
      !employeeChecked
    ) {
      return;
    }

    const uidScope = activeAdminMode ? undefined : user.id;
    const empScope = activeAdminMode ? undefined : myEmployee?.id;
    const [compsRes, termsRes, empsRes, logsRes, leavesRes, reportsRes] =
      await Promise.allSettled([
        fetchAllCompaniesFull(),
        fetchTerminalsList(!activeAdminMode),
        fetchEmployeesList(uidScope),
        fetchAttendanceLogsList(uidScope, empScope),
        fetchLeaveRequestsList(uidScope, empScope),
        activeAdminMode ? fetchSavedReportsList() : Promise.resolve(null),
      ]);

    if (compsRes.status === 'fulfilled') {
      setSupabaseDbError(null);
      const comps = compsRes.value;
      setCompanies(comps);
      if (comps.length > 0) {
        const primary = comps[0];
        setCompany((prev) => ({
          ...prev,
          companyId: primary.id,
          companyName: primary.companyName || prev.companyName,
          ragioneSociale: primary.ragioneSociale || primary.companyName || prev.ragioneSociale,
          vatNumber: primary.vatNumber || prev.vatNumber,
          address: primary.address || prev.address,
        }));
      }
      if (portalRoute === 'company_admin' && companyAdminAllowed) {
        const adminId = resolvedAdminCompany?.id;
        const emailLower = (user.email || '').toLowerCase();
        const refreshedTenant =
          (adminId ? comps.find((c) => c.id === adminId) : null) ||
          comps.find((c) => c.adminEmail.toLowerCase() === emailLower) ||
          null;
        if (refreshedTenant) {
          setResolvedAdminCompany(refreshedTenant);
          writeCachedSessionProfile(user.id, { resolvedAdminCompany: refreshedTenant });
        }
      }
    } else {
      const reasonMsg =
        compsRes.reason instanceof Error
          ? compsRes.reason.message
          : String(compsRes.reason || 'Errore lettura aziende da Supabase.');
      setSupabaseDbError(reasonMsg);
    }

    if (termsRes.status === 'fulfilled') {
      setTerminals(termsRes.value);
    }

    if (empsRes.status === 'fulfilled') {
      const list = empsRes.value;
      setEmployees(list);
      const userEmailLower = (user.email || '').toLowerCase();
      const mine =
        pickPreferredEmployee(
          list.filter(
            (e) =>
              e.uid === user.id ||
              (userEmailLower && e.email?.toLowerCase() === userEmailLower)
          )
        ) ?? null;
      if (mine) {
        setMyEmployee(mine);
        writeCachedSessionProfile(user.id, { employee: mine });
      }
    }

    if (logsRes.status === 'fulfilled') {
      setLogs(logsRes.value);
    }

    if (leavesRes.status === 'fulfilled') {
      setLeaves(leavesRes.value);
    }

    if (reportsRes.status === 'fulfilled' && reportsRes.value !== null) {
      setSavedReports(reportsRes.value);
      writeCachedSavedReports(reportsRes.value);
    }
  }, [
    authReady,
    user,
    isEmailVerified,
    biometricLocked,
    employeeChecked,
    activeAdminMode,
    portalRoute,
    companyAdminAllowed,
    resolvedAdminCompany?.id,
    myEmployee?.id,
  ]);

  // Real-time Supabase sync scoped by active portal & privileges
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

    void refreshSupabaseData();

    const onLocalRefresh = () => {
      void refreshSupabaseData();
    };
    window.addEventListener('presenzaqr-companies-changed', onLocalRefresh);
    window.addEventListener('presenzaqr-data-changed', onLocalRefresh);

    const channel = supabase
      .channel(`presenzaqr_sync_${user.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'companies' }, onLocalRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'terminals' }, onLocalRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'employees' }, onLocalRefresh)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'attendance_logs' },
        onLocalRefresh
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'leave_requests' },
        onLocalRefresh
      )
      .subscribe();

    return () => {
      window.removeEventListener('presenzaqr-companies-changed', onLocalRefresh);
      window.removeEventListener('presenzaqr-data-changed', onLocalRefresh);
      void supabase.removeChannel(channel);
    };
  }, [
    authReady,
    user,
    isEmailVerified,
    employeeChecked,
    biometricLocked,
    refreshSupabaseData,
  ]);

  // Global server time anchoring & automatic offline attendance sync on reconnect
  useEffect(() => {
    if (!authReady || !user || !isEmailVerified || biometricLocked) return;
    let cancelled = false;

    const runSync = async () => {
      await syncServerTime();
      if (!cancelled && (typeof navigator === 'undefined' || navigator.onLine)) {
        await syncOfflineQueue(user.id);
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

  // Sync employee company settings from tenant list
  useEffect(() => {
    if (!myEmployee?.companyId || myEmployee.companyId === 'main') {
      setEmployeeCompanyDoc(null);
      return;
    }
    const matchingTenant = companies.find((c) => c.id === myEmployee.companyId);
    if (!matchingTenant) {
      setEmployeeCompanyDoc(null);
      return;
    }
    setEmployeeCompanyDoc({
      ...DEFAULT_COMPANY,
      companyId: matchingTenant.id,
      companyName: matchingTenant.companyName || DEFAULT_COMPANY.companyName,
      ragioneSociale:
        matchingTenant.ragioneSociale ||
        matchingTenant.companyName ||
        DEFAULT_COMPANY.ragioneSociale,
      vatNumber: matchingTenant.vatNumber || '',
      address: matchingTenant.address || '',
      defaultWeeklyHours: matchingTenant.defaultWeeklyHours ?? 40,
      defaultAnnualVacationDays: matchingTenant.defaultAnnualVacationDays ?? 26,
      defaultAnnualPermitHours: matchingTenant.defaultAnnualPermitHours ?? 104,
      closureFullDays: matchingTenant.closureFullDays ?? [],
      closureHalfDays: matchingTenant.closureHalfDays ?? [],
    });
  }, [companies, myEmployee?.companyId]);

  const effectiveEmployeeCompany = useMemo<CompanySettings>(() => {
    const matchingTenant = myEmployee?.companyId
      ? companies.find((c) => c.id === myEmployee.companyId)
      : undefined;
    return {
      ...company,
      ...(matchingTenant
        ? {
            companyName: matchingTenant.companyName || company.companyName,
            ragioneSociale: matchingTenant.ragioneSociale || company.ragioneSociale,
            closureFullDays: matchingTenant.closureFullDays ?? company.closureFullDays,
            closureHalfDays: matchingTenant.closureHalfDays ?? company.closureHalfDays,
            leaveRequestsEnabled:
              matchingTenant.leaveRequestsEnabled ?? company.leaveRequestsEnabled ?? false,
            leavePermitMode: matchingTenant.leavePermitMode ?? company.leavePermitMode,
            leaveVacationMode:
              matchingTenant.leaveVacationMode ?? company.leaveVacationMode,
            leavePermitStepHours:
              matchingTenant.leavePermitStepHours ?? company.leavePermitStepHours,
            leaveAutoExcludeRestDays:
              matchingTenant.leaveAutoExcludeRestDays ??
              company.leaveAutoExcludeRestDays,
            gpsRandomCodeEnabled:
              matchingTenant.gpsRandomCodeEnabled ?? company.gpsRandomCodeEnabled ?? false,
            totpCheckEnabled:
              matchingTenant.totpCheckEnabled ?? company.totpCheckEnabled ?? false,
            dynamicQrReaderEnabled:
              matchingTenant.dynamicQrReaderEnabled ??
              company.dynamicQrReaderEnabled ??
              false,
            leaveRequestsVisibleInBackend:
              matchingTenant.leaveRequestsVisibleInBackend ??
              company.leaveRequestsVisibleInBackend ??
              false,
            gpsRandomCodeVisibleInBackend:
              matchingTenant.gpsRandomCodeVisibleInBackend ??
              company.gpsRandomCodeVisibleInBackend ??
              false,
            totpCheckVisibleInBackend:
              matchingTenant.totpCheckVisibleInBackend ??
              company.totpCheckVisibleInBackend ??
              false,
            dynamicQrReaderVisibleInBackend:
              matchingTenant.dynamicQrReaderVisibleInBackend ??
              company.dynamicQrReaderVisibleInBackend ??
              false,
            latePenaltyVisibleInBackend:
              matchingTenant.latePenaltyVisibleInBackend ??
              company.latePenaltyVisibleInBackend ??
              false,
            employeePrintEnabled:
              matchingTenant.employeePrintEnabled ??
              company.employeePrintEnabled ??
              false,
          }
        : {}),
      ...(employeeCompanyDoc || {}),
    };
  }, [company, companies, myEmployee?.companyId, employeeCompanyDoc]);

  const currentSelectedCompany = useMemo<CompanyTenant | null>(() => {
    if (!selectedCompany) return null;
    return companies.find((c) => c.id === selectedCompany.id) ?? selectedCompany;
  }, [companies, selectedCompany]);

  // Active Company Tenant & Scoped Multi-Tenant Data for Company Admin / Superadmin Assist Mode
  const activeTenant = useMemo<CompanyTenant | null>(() => {
    if (portalRoute === 'superadmin') return currentSelectedCompany;
    if (portalRoute === 'company_admin') {
      return resolvedAdminCompany || companies[0] || null;
    }
    return null;
  }, [portalRoute, currentSelectedCompany, resolvedAdminCompany, companies]);

  const effectiveCompanySettings = useMemo<CompanySettings>(() => {
    if (!activeTenant) return company;
    return {
      ...company,
      companyId: activeTenant.id,
      companyName: activeTenant.companyName || company.companyName,
      ragioneSociale: activeTenant.ragioneSociale || activeTenant.companyName || company.ragioneSociale,
      vatNumber: activeTenant.vatNumber ?? company.vatNumber,
      pecEmail: activeTenant.pecEmail ?? company.pecEmail,
      sdiCode: activeTenant.sdiCode ?? company.sdiCode,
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
        activeTenant.gpsRandomCodeEnabled ?? company.gpsRandomCodeEnabled ?? false,
      leaveRequestsEnabled:
        activeTenant.leaveRequestsEnabled ?? company.leaveRequestsEnabled ?? false,
      leaveRequestsVisibleInBackend:
        activeTenant.leaveRequestsVisibleInBackend ??
        company.leaveRequestsVisibleInBackend ??
        false,
      gpsRandomCodeVisibleInBackend:
        activeTenant.gpsRandomCodeVisibleInBackend ??
        company.gpsRandomCodeVisibleInBackend ??
        false,
      totpCheckVisibleInBackend:
        activeTenant.totpCheckVisibleInBackend ??
        company.totpCheckVisibleInBackend ??
        false,
      dynamicQrReaderVisibleInBackend:
        activeTenant.dynamicQrReaderVisibleInBackend ??
        company.dynamicQrReaderVisibleInBackend ??
        false,
      latePenaltyVisibleInBackend:
        activeTenant.latePenaltyVisibleInBackend ??
        company.latePenaltyVisibleInBackend ??
        false,
      employeePrintEnabled:
        activeTenant.employeePrintEnabled ??
        company.employeePrintEnabled ??
        false,
      leavePermitMode:
        activeTenant.leavePermitMode ?? company.leavePermitMode ?? 'hours_only',
      leaveVacationMode:
        activeTenant.leaveVacationMode ?? company.leaveVacationMode ?? 'days_to_hours',
      leavePermitStepHours:
        activeTenant.leavePermitStepHours ?? company.leavePermitStepHours ?? 0.5,
      leaveAutoExcludeRestDays:
        activeTenant.leaveAutoExcludeRestDays ?? company.leaveAutoExcludeRestDays ?? true,
      closureFullDays:
        activeTenant.closureFullDays ?? company.closureFullDays ?? [],
      closureHalfDays:
        activeTenant.closureHalfDays ?? company.closureHalfDays ?? [],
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

  const employeeScopedTerminals = useMemo(() => {
    if (!myEmployee) return terminals;
    const empCompId = myEmployee.companyId;
    const hasDedicated = Boolean(
      empCompId && empCompId !== 'main' && terminals.some((t) => t.companyId === empCompId)
    );
    const isPrimary =
      !empCompId ||
      empCompId === 'main' ||
      (companies.length > 0 && companies[0].id === empCompId) ||
      !hasDedicated;
    const filtered = terminals.filter(
      (t) =>
        (empCompId && t.companyId === empCompId) ||
        (isPrimary && (!t.companyId || t.companyId === 'main'))
    );
    if (filtered.length > 0) return filtered;
    if (!empCompId || empCompId === 'main') {
      const distinctCompanyIds = Array.from(
        new Set(terminals.map((t) => t.companyId).filter(Boolean))
      );
      if (distinctCompanyIds.length <= 1) {
        return terminals;
      }
    }
    return filtered;
  }, [terminals, myEmployee, companies]);

  const currentUserDisplayName = useMemo(() => {
    const rawDisplay = getSupabaseUserDisplayName(user);
    const cleanDisplayName = rawDisplay && !rawDisplay.includes('@') ? rawDisplay : '';
    const empName = myEmployee
      ? `${myEmployee.firstName} ${myEmployee.lastName}`.trim()
      : '';

    if (isBootstrapSuperadmin) {
      return empName || cleanDisplayName || 'Superadmin Master';
    }

    const fromTenant = resolveCompanyAdminFullName(
      activeTenant,
      scopedEmployees,
      user?.email || undefined
    );
    if (fromTenant && fromTenant !== 'Admin Aziendale') {
      return fromTenant;
    }
    return empName || cleanDisplayName || 'Admin Aziendale';
  }, [
    user,
    myEmployee,
    isBootstrapSuperadmin,
    activeTenant,
    scopedEmployees,
  ]);

  const employeeCompanyAdminName = useMemo(() => {
    if (!myEmployee) return 'Admin Aziendale';
    const matchingTenant =
      companies.find((c) => c.id === myEmployee.companyId) ||
      (!myEmployee.companyId || myEmployee.companyId === 'main' ? companies[0] : undefined) ||
      null;
    return resolveCompanyAdminFullName(matchingTenant, employees);
  }, [myEmployee, companies, employees]);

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

  const handleSignOut = async () => {
    setAuthError('');
    setAuthNotice('');
    setSessionError(null);
    setLoginEmail('');
    setLoginPassword('');
    setLoginConfirmPassword('');
    setPersonalPassNew('');
    setPersonalPassConfirm('');
    setPersonalPassCurrent('');
    setPersonalPassError('');
    setPersonalPassNeedsReauth(false);
    clearSavedAdminWorkspace(user?.id);
    workspaceRestoredUidRef.current = '';
    justSignedInRef.current = false;

    setUser(null);
    setProfileRoleSuperadmin(false);
    setIsEmailVerified(false);
    setBiometricLocked(false);
    setEmployeeMenuOpen(false);
    setEmployeeActiveModal(null);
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

    setPortalRoute('employee');
    if (typeof window !== 'undefined' && window.location.pathname !== '/') {
      window.history.replaceState(null, '', '/');
    }

    const task = (async () => {
      try {
        await withTimeout(supabase.auth.signOut(), 4000);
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
    setAuthNotice('');
    try {
      if (typeof window !== 'undefined' && window.self !== window.top) {
        setAuthError(
          'L’accesso con Google non può aprirsi dentro il riquadro di anteprima: usa Email e Password (o "Primo Accesso") oppure apri l’app in una nuova scheda del browser.'
        );
        return;
      }
    } catch {
      setAuthError(
        'L’accesso con Google non può aprirsi dentro il riquadro di anteprima: usa Email e Password.'
      );
      return;
    }

    setAuthBusy(true);
    justSignedInRef.current = true;
    try {
      if (pendingSignOutRef.current) {
        await pendingSignOutRef.current;
      }
      const currentPath =
        portalRoute === 'superadmin'
          ? '/superadmin'
          : portalRoute === 'company_admin'
            ? '/azienda'
            : '/';
      const redirectTo = buildSupabaseReturnUrl(currentPath);
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo,
          queryParams: { prompt: 'select_account' },
        },
      });
      if (error) {
        throw error;
      }
    } catch (err) {
      justSignedInRef.current = false;
      const mapped = mapSupabaseAuthError(err);
      setAuthError(mapped.message);
    } finally {
      setAuthBusy(false);
    }
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setAuthNotice('');
    const trimmedEmail = loginEmail.trim();
    if (!trimmedEmail || !loginPassword) {
      setAuthError('Inserisci email e password.');
      return;
    }

    const isEmployeeSignup = portalRoute === 'employee' && emailMode === 'signup';
    const isAdminSignup = (portalRoute === 'superadmin' || portalRoute === 'company_admin') && emailMode === 'signup';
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
      if (loginPassword !== loginConfirmPassword) {
        setAuthError('Le due password non coincidono. Controlla di averle scritte uguali.');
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
      if (loginPassword !== loginConfirmPassword) {
        setAuthError('Le due password non coincidono. Controlla di averle scritte uguali.');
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
        const redirectTo = buildSupabaseReturnUrl('/', { emailVerified: 'done' });
        const { data, error } = await supabase.auth.signUp({
          email: trimmedEmail,
          password: loginPassword,
          options: {
            emailRedirectTo: redirectTo,
            data: {
              display_name: `${cleanFirst} ${cleanLast}`.trim(),
              role: 'USER',
            },
          },
        });
        if (error) throw error;
        if (data.user) {
          savePendingSignupProfile(data.user.id, {
            firstName: cleanFirst,
            lastName: cleanLast,
            department: cleanDept,
            privacyConsentAt: consentIso,
          });
          setLocalUserSecurityCache(data.user.id, {
            uid: data.user.id,
            email: trimmedEmail.toLowerCase(),
            twoFactorEnabled: false,
            privacyConsentAt: consentIso,
            privacyPolicyVersion: LEGAL_POLICY_VERSION,
            gpsConsentAccepted: true,
          });
          if (data.session && isSupabaseUserEmailVerified(data.user)) {
            applyAuthenticatedUser(data.user);
          } else {
            applyAuthenticatedUser(data.user);
            setAuthNotice(
              'Account creato! Apri l’email ricevuta e clicca sul link di conferma per entrare subito.'
            );
          }
        }
      } else if (isAdminSignup && isBootstrapSuperadminEmail(trimmedEmail)) {
        await bootstrapSuperadminAccount(trimmedEmail, loginPassword);
        const { data: signedInData, error: signInErr } =
          await supabase.auth.signInWithPassword({
            email: trimmedEmail,
            password: loginPassword,
          });
        if (signInErr) throw signInErr;
        if (signedInData.user) {
          applyAuthenticatedUser(signedInData.user);
        }
        setSelectedCompany(null);
        setPortalRoute('superadmin');
        if (typeof window !== 'undefined') {
          window.history.replaceState(null, '', '/superadmin');
        }
        setAuthNotice('Account Superadmin attivato su Supabase! Accesso in corso...');
      } else if (isAdminSignup) {
        const currentPath =
          portalRoute === 'superadmin'
            ? '/superadmin'
            : portalRoute === 'company_admin'
              ? '/azienda'
              : '/';
        const redirectTo = buildSupabaseReturnUrl(currentPath, { emailVerified: 'done' });
        const { data, error } = await supabase.auth.signUp({
          email: trimmedEmail,
          password: loginPassword,
          options: {
            emailRedirectTo: redirectTo,
            data: {
              display_name: 'Amministratore Aziendale',
              role: 'ADMIN',
            },
          },
        });
        if (error) throw error;
        if (data.user) {
          applyAuthenticatedUser(data.user);
        }
        setAuthNotice(
          'Account e password creati con successo! Controlla la tua email o accedi.'
        );
      } else {
        const { data, error } = await supabase.auth.signInWithPassword({
          email: trimmedEmail,
          password: loginPassword,
        });
        if (error) throw error;
        if (data.user) {
          applyAuthenticatedUser(data.user);
          if (isBootstrapSuperadminEmail(trimmedEmail)) {
            setSelectedCompany(null);
            setPortalRoute('superadmin');
            window.history.replaceState(null, '', '/superadmin');
          }
        }
      }
      setBiometricLocked(false);
    } catch (err) {
      justSignedInRef.current = false;
      const mapped = mapSupabaseAuthError(err);
      if (
        mapped.code === 'invalid_credentials' &&
        emailMode === 'signin' &&
        isBootstrapSuperadminEmail(trimmedEmail)
      ) {
        setAuthError(
          'Credenziali non trovate su Supabase. Se è il primo accesso dopo la migrazione, clicca su "Primo Accesso (Crea Password)" qui sopra per creare la tua password.'
        );
      } else {
        setAuthError(mapped.message);
      }
    } finally {
      setAuthBusy(false);
    }
  };

  const handlePasswordReset = async () => {
    setAuthError('');
    setAuthNotice('');
    if (resetCooldownSecs > 0) {
      setAuthError(
        `Attendi ancora esattamente ${formatExactDurationIt(resetCooldownSecs)} prima di poter richiedere un'altra email di ripristino.`
      );
      return;
    }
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
      const redirectTo = buildSupabaseReturnUrl(currentPath, { passwordReset: '1' });
      const { error } = await supabase.auth.resetPasswordForEmail(trimmedEmail, {
        redirectTo,
      });
      if (error) throw error;
      saveResetCooldownSeconds(60);
      setResetCooldownSecs(60);
      setAuthNotice(
        `Link di reset inviato a ${trimmedEmail}! Controlla la posta in arrivo (e la cartella SPAM) e clicca sul link per impostare la nuova password. Prossimo eventuale invio tra 60s.`
      );
    } catch (err) {
      const mapped = mapSupabaseAuthError(err);
      if (mapped.retryAfterSeconds && mapped.retryAfterSeconds > 0) {
        saveResetCooldownSeconds(mapped.retryAfterSeconds);
        setResetCooldownSecs(mapped.retryAfterSeconds);
      }
      setAuthError(mapped.message);
    } finally {
      setAuthBusy(false);
    }
  };

  const handleRefreshEmailVerification = async () => {
    setVerificationBusy(true);
    setAuthError('');
    setAuthNotice('');
    try {
      const { data, error } = await supabase.auth.refreshSession();
      if (error) throw error;
      const refreshedUser = data.user ?? (await supabase.auth.getUser()).data.user;
      if (refreshedUser && isSupabaseUserEmailVerified(refreshedUser)) {
        applyAuthenticatedUser(refreshedUser);
        if (isBootstrapSuperadminEmail(refreshedUser.email)) {
          setPortalRoute('superadmin');
          window.history.replaceState(null, '', '/superadmin');
        }
      } else {
        setAuthNotice(
          'Email non ancora confermata. Clicca sul link ricevuto via email e poi premi di nuovo questo pulsante.'
        );
      }
    } catch (err) {
      const mapped = mapSupabaseAuthError(err);
      setAuthError(mapped.message);
    } finally {
      setVerificationBusy(false);
    }
  };

  const handleResendVerification = async () => {
    if (!user?.email) return;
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
      const redirectTo = buildSupabaseReturnUrl(currentPath, { emailVerified: 'done' });
      const { error } = await supabase.auth.resend({
        type: 'signup',
        email: user.email,
        options: { emailRedirectTo: redirectTo },
      });
      if (error) throw error;
      setAuthNotice('Nuova email di conferma inviata. Controlla la posta in arrivo.');
    } catch (err) {
      const mapped = mapSupabaseAuthError(err);
      setAuthError(mapped.message);
    } finally {
      setVerificationBusy(false);
    }
  };

  // Automatically complete verification when the user clicks the link in Mail and returns to the app
  useEffect(() => {
    if (!authReady || !user || isEmailVerified) return;

    const checkVerification = async () => {
      try {
        const { data } = await supabase.auth.getUser();
        if (data.user && isSupabaseUserEmailVerified(data.user)) {
          applyAuthenticatedUser(data.user);
          if (isBootstrapSuperadminEmail(data.user.email)) {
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
    }, 3500);

    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(interval);
    };
  }, [authReady, user, isEmailVerified, applyAuthenticatedUser]);

  const handleUnlockWithBiometrics = async () => {
    if (!bioEnrollment) return;
    setBiometricBusy(true);
    setBiometricError('');
    try {
      const ok = await verifyBiometricUnlock(bioEnrollment);
      if (ok) {
        justSignedInRef.current = true;
        if (user?.id) {
          try {
            window.sessionStorage.setItem(BIO_SESSION_UID_KEY, user.id);
          } catch {
            // ignore storage errors
          }
        }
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
      const createdEmp = await createEmployeeRecord({
        uid: user.id,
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
      });
      setMyEmployee(createdEmp);
      void refreshSupabaseData();
    } catch (error) {
      setSessionError(
        error instanceof Error
          ? error.message
          : 'Impossibile completare la registrazione del profilo su Supabase.'
      );
    } finally {
      setRegSubmitting(false);
    }
  };

  const handleCompleteFirstPasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !myEmployee) return;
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
      if (personalPassNeedsReauth && personalPassCurrent && user.email) {
        const { error: reauthErr } = await supabase.auth.signInWithPassword({
          email: user.email,
          password: personalPassCurrent,
        });
        if (reauthErr) throw reauthErr;
      }

      const { error: updateErr } = await supabase.auth.updateUser({
        password: personalPassNew,
      });
      if (updateErr) throw updateErr;

      await updateEmployeeFields(myEmployee.id, {
        mustChangePassword: false,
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
      const mapped = mapSupabaseAuthError(err);
      setPersonalPassError(mapped.message);
    } finally {
      setPersonalPassBusy(false);
    }
  };

  const handleCookieConsentSaved = (consent: StoredCookieConsent) => {
    if (user) {
      setLocalUserSecurityCache(user.id, {
        cookieConsentMode: consent.mode,
        analyticsCookies: consent.analyticsCookies,
        marketingCookies: consent.marketingCookies,
        cookieConsentAt: consent.acceptedAtIso,
      });
      void saveUserGdprConsent(user.id, {
        necessaryCookies: true,
        analyticsCookies: consent.analyticsCookies,
        marketingCookies: consent.marketingCookies,
        mode: consent.mode,
        acceptedAtIso: consent.acceptedAtIso,
        policyVersion: LEGAL_POLICY_VERSION,
      });

      void recordAuditLog({
        action: 'GDPR_COOKIE_CONSENT_UPDATED',
        severity: 'INFO',
        resource: 'gdpr_consents/cookies',
        details: `Preferenze cookie aggiornate: mode=${consent.mode}, analytics=${String(consent.analyticsCookies)}, marketing=${String(consent.marketingCookies)}`,
        actorRole: isBootstrapSuperadmin
          ? 'SUPERADMIN'
          : companyAdminAllowed
            ? 'ADMIN'
            : 'USER',
        actorDisplayName: currentUserDisplayName,
      });
    }
  };

  const unauthorizedDomainHelpPanel = null;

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
      <div className="min-h-screen min-w-0 w-full bg-[#F7F7F5] dark:bg-[#141210] flex flex-col">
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
          initialEmail={initialAuthReturn.initialEmail || loginEmail || readPendingResetEmail()}
          theme={theme}
          onToggleTheme={toggleTheme}
          onCompleteAutoLogin={(email, continueUrl, authenticatedUser) => {
            clearPendingResetEmail();
            justSignedInRef.current = true;
            setBiometricLocked(false);
            setAuthError('');
            setAuthNotice('');
            setPendingEmailAction(null);
            if (authenticatedUser) {
              applyAuthenticatedUser(authenticatedUser);
            } else {
              void supabase.auth.getUser().then(({ data }) => {
                if (data.user) applyAuthenticatedUser(data.user);
              });
            }
            const targetPath = resolveSameOriginPath(continueUrl);
            if (isBootstrapSuperadminEmail(email)) {
              setSelectedCompany(null);
              const nextRoute: PortalRoute =
                targetPath === '/azienda' || targetPath === '/backend' || targetPath === '/admin'
                  ? 'company_admin'
                  : 'superadmin';
              const nextUrl =
                nextRoute === 'company_admin' && targetPath ? targetPath : '/superadmin';
              setPortalRoute(nextRoute);
              window.history.replaceState(null, '', nextUrl);
            } else if (targetPath) {
              setPortalRoute(parsePortalRoute(targetPath));
              window.history.replaceState(null, '', targetPath);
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
    // 1A. COMPANY ADMIN BACKEND LOGIN (/azienda, /backend, /admin) OR SUPERADMIN LOGIN (/superadmin)
    if (portalRoute === 'company_admin' || portalRoute === 'superadmin') {
      const isSuperadminRoute = portalRoute === 'superadmin';
      return (
        <div className="min-h-screen min-w-0 w-full bg-[#F7F7F5] dark:bg-[#141210] flex flex-col">
          <div className="no-print sticky top-0 z-50 pt-safe bg-white dark:bg-[#1D1A17]">
            <OfflineIndicator />
            <header className="bg-white dark:bg-[#1D1A17] border-b border-[#E4E2DD] dark:border-[#332D27] px-3 sm:px-6 px-safe h-14 flex items-center justify-between gap-2 sm:gap-4">
              <div className="inline-flex items-center gap-2 text-sm sm:text-base font-bold tracking-tight text-[#2D251F] dark:text-[#F5F3EE] min-w-0">
                <BrandMark className="w-5 h-5 sm:w-6 sm:h-6 shrink-0" />
                <span className="truncate">
                  {isSuperadminRoute
                    ? 'PresenzeQR — Console Superadmin'
                    : 'PresenzeQR — Backend Aziendale'}
                </span>
              </div>
              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                <RefreshButton compact />
                <ThemeToggle theme={theme} onToggle={toggleTheme} compact />
              </div>
            </header>
          </div>

          <main className="flex-1 flex items-center justify-center p-3 sm:p-6">
            <div className="bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl p-5 sm:p-8 max-w-md w-full space-y-5 shadow-sm">
              <div className="flex items-start gap-3">
                <div
                  className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${
                    isSuperadminRoute
                      ? 'bg-[#D63F34]/15 text-[#D63F34]'
                      : 'bg-[#E6A100]/20 text-[#2D251F] dark:text-[#E6A100]'
                  }`}
                >
                  {isSuperadminRoute ? (
                    <Shield className="w-5 h-5" />
                  ) : (
                    <Building2 className="w-5 h-5" />
                  )}
                </div>
                <div>
                  <h1 className="text-lg font-bold text-[#2D251F] dark:text-[#F5F3EE]">
                    {isSuperadminRoute
                      ? 'Accesso Superadmin Master'
                      : 'Accesso Backend Aziendale'}
                  </h1>
                  <p className="text-xs text-[#6B635B] dark:text-[#B8B0A6] mt-0.5 leading-relaxed">
                    {isSuperadminRoute
                      ? 'Area riservata alla gestione globale aziende, abbonamenti e supporto tecnico.'
                      : 'Area riservata ai responsabili HR e titolari d’azienda per gestire dipendenti, terminali QR, report e cestino.'}
                  </p>
                </div>
              </div>

              {authError && (
                <div className="text-xs text-[#9E261E] dark:text-[#FFB4AC] bg-[#D63F34]/10 border border-[#D63F34]/30 rounded-xl p-3 font-medium">
                  {authError}
                </div>
              )}
              {unauthorizedDomainHelpPanel}
              {authNotice && (
                <div className="text-xs text-emerald-900 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl p-3 font-medium">
                  {authNotice}
                </div>
              )}

              <div className="flex rounded-xl bg-[#F7F7F5] dark:bg-[#26221E] p-1 border border-[#E4E2DD] dark:border-[#332D27]">
                <button
                  type="button"
                  onClick={() => {
                    setEmailMode('signin');
                    setLoginConfirmPassword('');
                    setAuthError('');
                    setAuthNotice('');
                  }}
                  className={`flex-1 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                    emailMode === 'signin'
                      ? 'bg-white dark:bg-[#1D1A17] text-[#2D251F] dark:text-[#F5F3EE] shadow-xs'
                      : 'text-[#6B635B] dark:text-[#B8B0A6]'
                  }`}
                >
                  Accedi
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEmailMode('signup');
                    setLoginConfirmPassword('');
                    setAuthError('');
                    setAuthNotice('');
                  }}
                  className={`flex-1 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                    emailMode === 'signup'
                      ? 'bg-white dark:bg-[#1D1A17] text-[#2D251F] dark:text-[#F5F3EE] shadow-xs'
                      : 'text-[#6B635B] dark:text-[#B8B0A6]'
                  }`}
                >
                  {isSuperadminRoute ? 'Primo Accesso (Crea Password)' : 'Primo Accesso Admin'}
                </button>
              </div>

              <form onSubmit={handleEmailAuth} className="space-y-3.5">
                <div>
                  <label
                    htmlFor="admin-email"
                    className="block text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE] mb-1"
                  >
                    Email amministratore
                  </label>
                  <input
                    id="admin-email"
                    type="email"
                    autoComplete="email"
                    required
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    placeholder="amministrazione@azienda.it"
                    className="w-full min-h-[44px] px-3 py-2 text-sm bg-white dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-[#E6A100]/30 focus:border-[#E6A100]"
                  />
                  {emailMode === 'signup' && isSuperadminRoute && (
                    <p className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6] mt-1">
                      Email abilitate per Superadmin Master: {BOOTSTRAP_SUPERADMIN_EMAILS.join(', ')}
                    </p>
                  )}
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label
                      htmlFor="admin-password"
                      className="block text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE]"
                    >
                      {emailMode === 'signup' ? 'Crea Password' : 'Password'}
                    </label>
                    {emailMode === 'signin' && (
                      <button
                        type="button"
                        disabled={authBusy || resetCooldownSecs > 0}
                        onClick={() => void handlePasswordReset()}
                        className="text-xs font-medium text-[#D63F34] hover:underline disabled:opacity-60 disabled:no-underline"
                      >
                        {resetCooldownSecs > 0
                          ? `Riprova tra ${formatExactDurationIt(resetCooldownSecs)}`
                          : 'Password dimenticata?'}
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      id="admin-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete={emailMode === 'signup' ? 'new-password' : 'current-password'}
                      required
                      value={loginPassword}
                      onChange={(e) => setLoginPassword(e.target.value)}
                      placeholder={emailMode === 'signup' ? 'Scegli una password sicura' : 'Inserisci la tua password'}
                      className="w-full min-h-[44px] pl-3 pr-11 py-2 text-sm bg-white dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-[#E6A100]/30 focus:border-[#E6A100]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Nascondi password' : 'Mostra password'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 inline-flex items-center justify-center rounded-lg text-[#6B635B] dark:text-[#B8B0A6] hover:text-[#2D251F] dark:hover:text-[#F5F3EE]"
                    >
                      {showPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                  {emailMode === 'signup' && (
                    <p className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6] mt-1">
                      Min. 8 caratteri, 1 maiuscola, 1 numero, 1 carattere speciale (es. !)
                    </p>
                  )}
                </div>

                {emailMode === 'signup' && (
                  <div>
                    <label
                      htmlFor="admin-confirm-password"
                      className="block text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE] mb-1"
                    >
                      Conferma Password
                    </label>
                    <div className="relative">
                      <input
                        id="admin-confirm-password"
                        type={showConfirmPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        required
                        value={loginConfirmPassword}
                        onChange={(e) => setLoginConfirmPassword(e.target.value)}
                        placeholder="Ripeti esattamente la password"
                        className="w-full min-h-[44px] pl-3 pr-11 py-2 text-sm bg-white dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-[#E6A100]/30 focus:border-[#E6A100]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowConfirmPassword((prev) => !prev)}
                        aria-label={showConfirmPassword ? 'Nascondi password di conferma' : 'Mostra password di conferma'}
                        className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 inline-flex items-center justify-center rounded-lg text-[#6B635B] dark:text-[#B8B0A6] hover:text-[#2D251F] dark:hover:text-[#F5F3EE]"
                      >
                        {showConfirmPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                    {loginConfirmPassword.length > 0 && (
                      <p
                        className={`mt-1 text-[11px] font-semibold flex items-center gap-1 ${
                          loginPassword === loginConfirmPassword
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-[#D63F34] dark:text-[#FFB4AC]'
                        }`}
                      >
                        {loginPassword === loginConfirmPassword ? (
                          <>
                            <Check className="w-3.5 h-3.5 shrink-0" />
                            <span>Le password coincidono</span>
                          </>
                        ) : (
                          <span>Le password non coincidono</span>
                        )}
                      </p>
                    )}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={authBusy}
                  className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-[#2D251F] dark:bg-[#D63F34] rounded-xl hover:opacity-95 disabled:opacity-50 transition-opacity"
                >
                  <Mail className="w-4 h-4" />
                  {authBusy
                    ? 'Operazione in corso...'
                    : emailMode === 'signup'
                      ? isSuperadminRoute
                        ? 'Crea Password e Accedi da Superadmin'
                        : 'Crea Account Amministratore'
                      : 'Accedi con Email e Password'}
                </button>
              </form>

              <div className="relative flex items-center py-1">
                <div className="flex-grow border-t border-[#E4E2DD] dark:border-[#332D27]" />
                <span className="shrink mx-3 text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">
                  oppure
                </span>
                <div className="flex-grow border-t border-[#E4E2DD] dark:border-[#332D27]" />
              </div>

              <button
                type="button"
                disabled={authBusy}
                onClick={() => void handleGoogleSignIn()}
                className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-[#2D251F] bg-[#E6A100] rounded-xl hover:bg-[#CF8E00] disabled:opacity-50 transition-colors"
              >
                <QrCode className="w-4 h-4" />
                Continua con Google
              </button>

              <div className="pt-2 border-t border-[#EFEFED] dark:border-[#332D27] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">
                <button
                  type="button"
                  onClick={() => openLegalModal('privacy')}
                  className="hover:underline"
                >
                  Privacy GDPR &amp; Garante Lavoro
                </button>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      const nextRoute = isSuperadminRoute ? 'company_admin' : 'superadmin';
                      setAuthError('');
                      setAuthNotice('');
                      setPortalRoute(nextRoute);
                      window.history.pushState(
                        null,
                        '',
                        nextRoute === 'superadmin' ? '/superadmin' : '/azienda'
                      );
                    }}
                    className="font-semibold text-[#D63F34] hover:underline"
                  >
                    {isSuperadminRoute ? 'Backend Aziendale' : 'Console Superadmin'}
                  </button>
                  <a
                    href="/"
                    onClick={(e) => {
                      e.preventDefault();
                      setPortalRoute('employee');
                      window.history.pushState(null, '', '/');
                    }}
                    className="font-semibold text-[#2D251F] dark:text-[#F5F3EE] hover:underline"
                  >
                    App Dipendenti →
                  </a>
                </div>
              </div>
            </div>
          </main>
          {globalDialogs}
        </div>
      );
    }

    // 1B. END-USER EMPLOYEE PWA LANDING (/) — ZERO ADMIN OR SUPERADMIN ELEMENTS VISIBLE
    return (
      <div className="min-h-screen min-w-0 w-full bg-[#F7F7F5] dark:bg-[#141210] flex flex-col">
        <div className="no-print sticky top-0 z-50 pt-safe bg-white dark:bg-[#1D1A17]">
          <OfflineIndicator />
          <header className="bg-white dark:bg-[#1D1A17] border-b border-[#E4E2DD] dark:border-[#332D27] px-3 sm:px-6 px-safe h-14 flex items-center justify-between gap-2 sm:gap-3">
            <div className="inline-flex items-center gap-2 text-base sm:text-lg font-bold tracking-tight text-[#2D251F] dark:text-[#F5F3EE] whitespace-nowrap min-w-0">
              <BrandMark className="w-5 h-5 sm:w-6 sm:h-6 shrink-0" />
              <span className="truncate">PresenzeQR</span>
            </div>
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <PWAInstallButton />
              <RefreshButton compact />
              <ThemeToggle theme={theme} onToggle={toggleTheme} compact />
            </div>
          </header>
        </div>

        <main className="flex-1 max-w-5xl w-full mx-auto px-3 sm:px-6 px-safe py-4 sm:py-10 lg:py-12 flex flex-col justify-center">
          <section className="grid grid-cols-1 md:grid-cols-12 gap-4 sm:gap-6 lg:gap-8 items-stretch">
            {/* Left: Bauhaus Employee PWA Showcase */}
            <div className="md:col-span-6 lg:col-span-6 bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl overflow-hidden flex flex-col justify-between shadow-xs min-w-0">
              <div className="p-4 sm:p-8 space-y-3.5 sm:space-y-4">
                <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#D63F34]">
                  <QrCode className="w-4 h-4 shrink-0" />
                  <span>App Personale Dipendenti</span>
                </div>
                <h1 className="text-xl sm:text-3xl lg:text-4xl font-bold text-[#2D251F] dark:text-[#F5F3EE] tracking-tight leading-tight text-balance">
                  Timbra in un attimo dal tuo smartphone o tablet
                </h1>
                <p className="text-xs sm:text-sm text-[#6B635B] dark:text-[#B8B0A6] leading-relaxed">
                  Scansiona il QR aziendale all’ingresso e all’uscita, controlla le tue ore
                  lavorate, verifica i saldi di ferie e permessi e proteggi il tuo profilo con
                  verifica email e sblocco biometrico Face ID / Impronta.
                </p>
                <div className="pt-1">
                  <PWAInstallButton variant="banner" />
                </div>
              </div>
              <div className="border-t border-[#EFEFED] dark:border-[#332D27]">
                <BauhausBanner className="w-full h-36 sm:h-48 object-cover" />
              </div>
            </div>

            {/* Right: Employee Login & Registration Card */}
            <div className="md:col-span-6 lg:col-span-6 bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl p-4 sm:p-7 flex flex-col justify-between gap-4 sm:gap-5 shadow-xs min-w-0">
              <div className="space-y-4 min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <h2 className="text-base sm:text-lg font-bold text-[#2D251F] dark:text-[#F5F3EE]">
                    Area Personale
                  </h2>
                  <div className="w-full sm:w-auto grid grid-cols-3 sm:inline-flex items-center gap-1 p-1 bg-[#ECECE9] dark:bg-[#26221E] rounded-xl">
                    <button
                      type="button"
                      onClick={() => {
                        setAuthTab('email');
                        setAuthError('');
                      }}
                      className={`px-2.5 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 text-center ${
                        authTab === 'email'
                          ? 'bg-white dark:bg-[#1D1A17] text-[#2D251F] dark:text-[#F5F3EE] shadow-xs'
                          : 'text-[#6B635B] dark:text-[#B8B0A6] hover:text-[#2D251F] dark:hover:text-[#F5F3EE]'
                      }`}
                    >
                      Email
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAuthTab('google');
                        setAuthError('');
                      }}
                      className={`px-2.5 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 text-center ${
                        authTab === 'google'
                          ? 'bg-white dark:bg-[#1D1A17] text-[#2D251F] dark:text-[#F5F3EE] shadow-xs'
                          : 'text-[#6B635B] dark:text-[#B8B0A6] hover:text-[#2D251F] dark:hover:text-[#F5F3EE]'
                      }`}
                    >
                      Google
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAuthTab('biometric');
                        setAuthError('');
                      }}
                      className={`px-2.5 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 text-center ${
                        authTab === 'biometric'
                          ? 'bg-white dark:bg-[#1D1A17] text-[#2D251F] dark:text-[#F5F3EE] shadow-xs'
                          : 'text-[#6B635B] dark:text-[#B8B0A6] hover:text-[#2D251F] dark:hover:text-[#F5F3EE]'
                      }`}
                    >
                      Face ID
                    </button>
                  </div>
                </div>



                {authError && (
                  <div className="text-xs text-[#9E261E] dark:text-[#FFB4AC] bg-[#D63F34]/10 border border-[#D63F34]/30 rounded-xl p-3 font-medium">
                    {authError}
                  </div>
                )}

                {unauthorizedDomainHelpPanel}

                {authNotice && (
                  <div className="text-xs text-emerald-900 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl p-3 font-medium">
                    {authNotice}
                  </div>
                )}

                {authTab === 'email' && (
                  <form onSubmit={handleEmailAuth} className="space-y-3.5">
                    <div className="inline-flex w-full p-1 bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl">
                      <button
                        type="button"
                        onClick={() => {
                          setEmailMode('signin');
                          setLoginConfirmPassword('');
                          setAuthError('');
                        }}
                        className={`flex-1 min-h-[38px] py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                          emailMode === 'signin'
                            ? 'bg-[#2D251F] dark:bg-[#D63F34] text-white'
                            : 'text-[#6B635B] dark:text-[#B8B0A6]'
                        }`}
                      >
                        Accedi
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEmailMode('signup');
                          setLoginConfirmPassword('');
                          setAuthError('');
                        }}
                        className={`flex-1 min-h-[38px] py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                          emailMode === 'signup'
                            ? 'bg-[#2D251F] dark:bg-[#D63F34] text-white'
                            : 'text-[#6B635B] dark:text-[#B8B0A6]'
                        }`}
                      >
                        Registrati
                      </button>
                    </div>

                    {emailMode === 'signup' && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label
                            htmlFor="reg-first-name"
                            className="block text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE] mb-1"
                          >
                            Nome
                          </label>
                          <input
                            id="reg-first-name"
                            type="text"
                            autoComplete="given-name"
                            required
                            maxLength={60}
                            value={regFirstName}
                            onChange={(e) => setRegFirstName(e.target.value)}
                            placeholder="Mario"
                            className="w-full min-h-[44px] px-3 py-2 text-sm bg-white dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-[#E6A100]/30 focus:border-[#E6A100]"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="reg-last-name"
                            className="block text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE] mb-1"
                          >
                            Cognome
                          </label>
                          <input
                            id="reg-last-name"
                            type="text"
                            autoComplete="family-name"
                            required
                            maxLength={60}
                            value={regLastName}
                            onChange={(e) => setRegLastName(e.target.value)}
                            placeholder="Rossi"
                            className="w-full min-h-[44px] px-3 py-2 text-sm bg-white dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-[#E6A100]/30 focus:border-[#E6A100]"
                          />
                        </div>
                      </div>
                    )}

                    <div>
                      <label
                        htmlFor="login-email"
                        className="block text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE] mb-1"
                      >
                        Email personale o aziendale
                      </label>
                      <input
                        id="login-email"
                        type="email"
                        autoComplete="email"
                        required
                        value={loginEmail}
                        onChange={(e) => setLoginEmail(e.target.value)}
                        placeholder="nome@azienda.it"
                        className="w-full min-h-[44px] px-3 py-2 text-sm bg-white dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-[#E6A100]/30 focus:border-[#E6A100]"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label
                          htmlFor="login-password"
                          className="block text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE]"
                        >
                          Password
                        </label>
                        {emailMode === 'signin' && (
                          <button
                            type="button"
                            disabled={authBusy || resetCooldownSecs > 0}
                            onClick={() => void handlePasswordReset()}
                            className="text-xs font-medium text-[#D63F34] hover:underline disabled:opacity-60 disabled:no-underline"
                          >
                            {resetCooldownSecs > 0
                              ? `Riprova tra ${formatExactDurationIt(resetCooldownSecs)}`
                              : 'Password dimenticata?'}
                          </button>
                        )}
                      </div>
                      <div className="relative">
                        <input
                          id="login-password"
                          type={showPassword ? 'text' : 'password'}
                          autoComplete={
                            emailMode === 'signup' ? 'new-password' : 'current-password'
                          }
                          required
                          minLength={emailMode === 'signup' ? 8 : 6}
                          value={loginPassword}
                          onChange={(e) => setLoginPassword(e.target.value)}
                          placeholder={
                            emailMode === 'signup'
                              ? 'Min. 8 caratteri, 1 Maiuscola, 1 Numero, 1 Speciale'
                              : 'Inserisci la password'
                          }
                          className="w-full min-h-[44px] pl-3 pr-11 py-2 text-sm bg-white dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-[#E6A100]/30 focus:border-[#E6A100]"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((prev) => !prev)}
                          aria-label={showPassword ? 'Nascondi password' : 'Mostra password'}
                          className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 inline-flex items-center justify-center rounded-lg text-[#6B635B] dark:text-[#B8B0A6] hover:text-[#2D251F] dark:hover:text-[#F5F3EE]"
                        >
                          {showPassword ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>

                    {emailMode === 'signup' && (
                      <>
                        <div>
                          <label
                            htmlFor="login-confirm-password"
                            className="block text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE] mb-1"
                          >
                            Conferma Password
                          </label>
                          <div className="relative">
                            <input
                              id="login-confirm-password"
                              type={showConfirmPassword ? 'text' : 'password'}
                              autoComplete="new-password"
                              required
                              minLength={8}
                              value={loginConfirmPassword}
                              onChange={(e) => setLoginConfirmPassword(e.target.value)}
                              placeholder="Ripeti esattamente la password"
                              className="w-full min-h-[44px] pl-3 pr-11 py-2 text-sm bg-white dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-[#E6A100]/30 focus:border-[#E6A100]"
                            />
                            <button
                              type="button"
                              onClick={() => setShowConfirmPassword((prev) => !prev)}
                              aria-label={
                                showConfirmPassword
                                  ? 'Nascondi password di conferma'
                                  : 'Mostra password di conferma'
                              }
                              className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 inline-flex items-center justify-center rounded-lg text-[#6B635B] dark:text-[#B8B0A6] hover:text-[#2D251F] dark:hover:text-[#F5F3EE]"
                            >
                              {showConfirmPassword ? (
                                <EyeOff className="w-4 h-4" />
                              ) : (
                                <Eye className="w-4 h-4" />
                              )}
                            </button>
                          </div>
                          {loginConfirmPassword.length > 0 && (
                            <p
                              className={`mt-1 text-[11px] font-semibold flex items-center gap-1 ${
                                loginPassword === loginConfirmPassword
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-[#D63F34] dark:text-[#FFB4AC]'
                              }`}
                            >
                              {loginPassword === loginConfirmPassword ? (
                                <>
                                  <Check className="w-3.5 h-3.5 shrink-0" />
                                  <span>Le password coincidono</span>
                                </>
                              ) : (
                                <span>Le password non coincidono</span>
                              )}
                            </p>
                          )}
                        </div>
                        <div className="bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl p-3 grid grid-cols-2 gap-1.5 text-[11px]">
                          <div
                            className={`flex items-center gap-1.5 ${
                              passwordRules.minLength
                                ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                                : 'text-[#6B635B] dark:text-[#B8B0A6]'
                            }`}
                          >
                            {passwordRules.minLength ? (
                              <Check className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                              <Circle className="w-3.5 h-3.5 shrink-0" />
                            )}
                            <span>Almeno 8 caratteri</span>
                          </div>
                          <div
                            className={`flex items-center gap-1.5 ${
                              passwordRules.hasUppercase
                                ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                                : 'text-[#6B635B] dark:text-[#B8B0A6]'
                            }`}
                          >
                            {passwordRules.hasUppercase ? (
                              <Check className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                              <Circle className="w-3.5 h-3.5 shrink-0" />
                            )}
                            <span>1 Lettera Maiuscola</span>
                          </div>
                          <div
                            className={`flex items-center gap-1.5 ${
                              passwordRules.hasDigit
                                ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                                : 'text-[#6B635B] dark:text-[#B8B0A6]'
                            }`}
                          >
                            {passwordRules.hasDigit ? (
                              <Check className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                              <Circle className="w-3.5 h-3.5 shrink-0" />
                            )}
                            <span>1 Numero (0–9)</span>
                          </div>
                          <div
                            className={`flex items-center gap-1.5 ${
                              passwordRules.hasSpecial
                                ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                                : 'text-[#6B635B] dark:text-[#B8B0A6]'
                            }`}
                          >
                            {passwordRules.hasSpecial ? (
                              <Check className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                              <Circle className="w-3.5 h-3.5 shrink-0" />
                            )}
                            <span>1 Carattere Speciale</span>
                          </div>
                        </div>

                        <div className="space-y-2 pt-1 text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">
                          <label className="flex items-start gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={consentPrivacy}
                              onChange={(e) => setConsentPrivacy(e.target.checked)}
                              className="mt-0.5 w-4 h-4 rounded border-[#E4E2DD] text-[#D63F34] focus:ring-[#D63F34]"
                            />
                            <span>
                              Ho letto e accetto l’{' '}
                              <button
                                type="button"
                                onClick={() => openLegalModal('privacy')}
                                className="font-semibold text-[#D63F34] hover:underline"
                              >
                                Informativa Privacy GDPR (Art. 13)
                              </button>{' '}
                              per il trattamento dei dati di presenza lavorativa.
                            </span>
                          </label>
                          <label className="flex items-start gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={consentGps}
                              onChange={(e) => setConsentGps(e.target.checked)}
                              className="mt-0.5 w-4 h-4 rounded border-[#E4E2DD] text-[#D63F34] focus:ring-[#D63F34]"
                            />
                            <span>
                              Prendo atto dell’{' '}
                              <button
                                type="button"
                                onClick={() => openLegalModal('gps')}
                                className="font-semibold text-[#D63F34] hover:underline"
                              >
                                Informativa GPS &amp; Art. 4 Statuto Lavoratori
                              </button>{' '}
                              (verifica sede istantanea solo alla timbratura QR, nessun tracciamento continuo).
                            </span>
                          </label>
                        </div>
                      </>
                    )}

                    <button
                      type="submit"
                      disabled={authBusy}
                      className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-[#D63F34] rounded-xl hover:bg-[#BC3329] disabled:opacity-50 transition-colors"
                    >
                      <Mail className="w-4 h-4" />
                      {authBusy
                        ? 'Attendere...'
                        : emailMode === 'signup'
                          ? 'Registrati e Invia Conferma Email'
                          : 'Accedi con Email'}
                    </button>
                  </form>
                )}

                {authTab === 'google' && (
                  <div className="space-y-4 py-2">
                    <p className="text-sm text-[#6B635B] dark:text-[#B8B0A6] leading-relaxed">
                      Entra rapidamente con il tuo account Google personale o aziendale.
                    </p>
                    <button
                      type="button"
                      disabled={authBusy}
                      onClick={() => void handleGoogleSignIn()}
                      className="w-full min-h-[48px] inline-flex items-center justify-center gap-2.5 px-5 py-3 text-sm font-semibold text-[#2D251F] bg-[#E6A100] rounded-xl hover:bg-[#CF8E00] disabled:opacity-50 transition-colors"
                    >
                      <QrCode className="w-4 h-4" />
                      {authBusy ? 'Accesso in corso...' : 'Continua con Google'}
                    </button>
                  </div>
                )}

                {authTab === 'biometric' && (
                  <div className="space-y-4 py-2">
                    <div className="w-12 h-12 rounded-2xl bg-[#E6A100]/20 text-[#2D251F] dark:text-[#E6A100] flex items-center justify-center">
                      <Fingerprint className="w-6 h-6" />
                    </div>
                    <div className="space-y-1.5">
                      <h3 className="text-sm font-bold text-[#2D251F] dark:text-[#F5F3EE]">
                        Face ID, Touch ID o Impronta Digitale
                      </h3>
                      <p className="text-xs text-[#6B635B] dark:text-[#B8B0A6] leading-relaxed">
                        {bioEnrollment
                          ? `Dispositivo associato a ${bioEnrollment.email}. Dopo un logout completo, accedi una volta con Email o Google per riattivare la sessione protetta da biometria.`
                          : 'Accedi prima con Email o Google, poi attiva Face ID / Impronta nella scheda Profilo: alle aperture successive l’app si sbloccherà direttamente con la tua biometria.'}
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setAuthTab('email')}
                        className="flex-1 min-h-[44px] px-4 py-2 text-xs font-semibold text-white bg-[#2D251F] dark:bg-[#D63F34] rounded-xl"
                      >
                        Accedi con Email
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleGoogleSignIn()}
                        className="flex-1 min-h-[44px] px-4 py-2 text-xs font-semibold text-[#2D251F] bg-[#E6A100] rounded-xl hover:bg-[#CF8E00]"
                      >
                        Google
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="pt-2 flex flex-wrap items-center justify-center gap-3 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setAuthError('');
                    setAuthNotice('');
                    setPortalRoute('company_admin');
                    window.history.pushState(null, '', '/azienda');
                  }}
                  className="font-medium text-[#6B635B] dark:text-[#B8B0A6] hover:text-[#2D251F] dark:hover:text-[#F5F3EE] transition-colors"
                >
                  ⚙️ Accesso Backend Aziendale / Admin
                </button>
                <span className="text-[#E4E2DD] dark:text-[#332D27]">|</span>
                <button
                  type="button"
                  onClick={() => {
                    setAuthError('');
                    setAuthNotice('');
                    setPortalRoute('superadmin');
                    window.history.pushState(null, '', '/superadmin');
                  }}
                  className="font-semibold text-[#D63F34] hover:underline transition-colors"
                >
                  🛡️ Console Superadmin
                </button>
              </div>

              <div className="border-t border-[#EFEFED] dark:border-[#332D27] pt-3.5 text-[11px] text-[#6B635B] dark:text-[#B8B0A6] flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => openLegalModal('privacy')}
                    className="hover:text-[#2D251F] dark:hover:text-[#F5F3EE] underline"
                  >
                    Privacy GDPR
                  </button>
                  <button
                    type="button"
                    onClick={() => openLegalModal('gps')}
                    className="hover:text-[#2D251F] dark:hover:text-[#F5F3EE] underline"
                  >
                    GPS &amp; Art. 4
                  </button>
                  <button
                    type="button"
                    onClick={() => openLegalModal('cookies')}
                    className="hover:text-[#2D251F] dark:hover:text-[#F5F3EE] underline"
                  >
                    Cookie
                  </button>
                </div>
                <span className="font-semibold text-[#2D251F] dark:text-[#F5F3EE]">
                  PWA Mobile &amp; Tablet
                </span>
              </div>
            </div>
          </section>
        </main>
        {globalDialogs}
      </div>
    );
  }

  // ============================================================================
  // BIOMETRIC APP LOCK GATE (FOR RETURNING USERS WITH FACE ID / TOUCH ID ENROLLED)
  // ============================================================================
  if (biometricLocked && bioEnrollment) {
    return (
      <div className="min-h-screen min-w-0 w-full bg-[#F7F7F5] dark:bg-[#141210] flex flex-col">
        <div className="no-print sticky top-0 z-50 pt-safe bg-white dark:bg-[#1D1A17]">
          <OfflineIndicator />
          <header className="bg-white dark:bg-[#1D1A17] border-b border-[#E4E2DD] dark:border-[#332D27] px-3 sm:px-6 px-safe h-14 flex items-center justify-between gap-2 sm:gap-3">
            <div className="inline-flex items-center gap-2 text-sm sm:text-base font-bold tracking-tight text-[#2D251F] dark:text-[#F5F3EE] whitespace-nowrap min-w-0">
              <BrandMark className="w-5 h-5 shrink-0" />
              <span className="truncate">PresenzeQR</span>
            </div>
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <RefreshButton compact />
              <ThemeToggle theme={theme} onToggle={toggleTheme} compact />
            </div>
          </header>
        </div>
        <div className="flex-1 flex items-center justify-center p-3 sm:p-6">
          <div className="bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl p-5 sm:p-8 max-w-md w-full space-y-6 text-center shadow-sm">
            <div className="flex justify-center">
              <div className="w-16 h-16 rounded-2xl bg-[#2D251F] dark:bg-[#26221E] text-[#E6A100] flex items-center justify-center">
                <Fingerprint className="w-8 h-8" />
              </div>
            </div>
            <div className="space-y-1.5">
              <h1 className="text-xl font-bold text-[#2D251F] dark:text-[#F5F3EE]">
                Bentornato, {bioEnrollment.displayName}
              </h1>
              <p className="text-xs text-[#6B635B] dark:text-[#B8B0A6]">
                {user.email} · Sessione protetta con Face ID / Impronta
              </p>
            </div>

            {biometricError && (
              <div className="text-xs text-[#9E261E] dark:text-[#FFB4AC] bg-[#D63F34]/10 border border-[#D63F34]/30 rounded-xl p-3 text-left font-medium">
                {biometricError}
              </div>
            )}

            <div className="space-y-2.5">
              {isBiometricIframeBlocked() && typeof window !== 'undefined' ? (
                <a
                  href={window.location.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full min-h-[50px] inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-[#2D251F] bg-[#E6A100] rounded-xl hover:bg-[#CF8E00] transition-colors"
                >
                  <ExternalLink className="w-4 h-4" />
                  Apri nel browser (Safari / Chrome) per Face ID
                </a>
              ) : (
                <button
                  type="button"
                  disabled={biometricBusy}
                  onClick={() => void handleUnlockWithBiometrics()}
                  className="w-full min-h-[50px] inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-[#D63F34] rounded-xl hover:bg-[#BC3329] disabled:opacity-50 transition-colors"
                >
                  <Fingerprint className="w-5 h-5" />
                  {biometricBusy
                    ? 'Verifica in corso...'
                    : 'Sblocca con Face ID / Impronta'}
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="w-full min-h-[44px] px-4 py-2.5 text-xs font-semibold text-[#6B635B] dark:text-[#B8B0A6] hover:text-[#2D251F] dark:hover:text-[#F5F3EE]"
              >
                Esci e usa Email o Google
              </button>
            </div>
          </div>
        </div>
        {globalDialogs}
      </div>
    );
  }

  // ============================================================================
  // EMAIL VERIFICATION GATE (STREAMLINED DOUBLE VERIFICATION VIA EMAIL)
  // ============================================================================
  if (!isEmailVerified) {
    return (
      <div className="min-h-screen min-w-0 w-full bg-[#F7F7F5] dark:bg-[#141210] flex flex-col">
        <div className="no-print sticky top-0 z-50 pt-safe bg-white dark:bg-[#1D1A17]">
          <OfflineIndicator />
          <header className="bg-white dark:bg-[#1D1A17] border-b border-[#E4E2DD] dark:border-[#332D27] px-3 sm:px-6 px-safe h-14 flex items-center justify-between gap-2 sm:gap-3">
            <div className="inline-flex items-center gap-2 text-sm sm:text-base font-bold tracking-tight text-[#2D251F] dark:text-[#F5F3EE] whitespace-nowrap min-w-0">
              <BrandMark className="w-5 h-5 shrink-0" />
              <span className="truncate">PresenzeQR</span>
            </div>
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <RefreshButton compact />
              <ThemeToggle theme={theme} onToggle={toggleTheme} compact />
            </div>
          </header>
        </div>
        <div className="flex-1 flex items-center justify-center p-3 sm:p-6">
          <div className="bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl p-5 sm:p-8 max-w-md w-full space-y-5 shadow-sm">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-[#E6A100]/20 text-[#2D251F] dark:text-[#E6A100] flex items-center justify-center shrink-0">
                <Mail className="w-5 h-5" />
              </div>
              <div>
                <h1 className="text-lg font-bold text-[#2D251F] dark:text-[#F5F3EE]">
                  Conferma la tua email
                </h1>
                <p className="text-xs text-[#6B635B] dark:text-[#B8B0A6]">{user.email}</p>
              </div>
            </div>

            <p className="text-sm text-[#6B635B] dark:text-[#B8B0A6] leading-relaxed">
              Ti abbiamo inviato un link di conferma via email. Clicca sul link ricevuto:
              l’app rileverà la verifica in automatico {isBootstrapSuperadminEmail(user?.email) ? 'e ti farà accedere direttamente alla Console Superadmin' : 'e sbloccherà l’accesso'}.
            </p>

            <div className="flex items-center gap-2.5 p-3 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/50 rounded-xl text-xs text-emerald-900 dark:text-emerald-200">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse shrink-0" />
              <span>Rilevamento automatico attivo (ogni 2 sec): appena clicchi sul link ricevuto via email, l’app si sblocca da sola.</span>
            </div>

            {authError && (
              <div className="text-xs text-[#9E261E] dark:text-[#FFB4AC] bg-[#D63F34]/10 border border-[#D63F34]/30 rounded-xl p-3 font-medium">
                {authError}
              </div>
            )}

            {authNotice && (
              <div className="text-xs text-emerald-900 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl p-3 font-medium">
                {authNotice}
              </div>
            )}

            <div className="space-y-2.5">
              <button
                type="button"
                disabled={verificationBusy}
                onClick={() => void handleRefreshEmailVerification()}
                className="w-full min-h-[48px] px-4 py-3 text-sm font-semibold text-white bg-[#D63F34] rounded-xl hover:bg-[#BC3329] disabled:opacity-50 transition-colors"
              >
                {verificationBusy ? 'Verifica in corso...' : 'Ho confermato, entra ora'}
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={verificationBusy}
                  onClick={() => void handleResendVerification()}
                  className="flex-1 min-h-[44px] px-3 py-2 text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE] bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl hover:bg-[#ECECE9] dark:hover:bg-[#332D27]"
                >
                  Invia di nuovo email
                </button>
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  className="min-h-[44px] px-4 py-2 text-xs font-semibold text-[#6B635B] dark:text-[#B8B0A6] hover:text-[#2D251F] dark:hover:text-[#F5F3EE]"
                >
                  Esci / Torna al Login
                </button>
              </div>
            </div>
          </div>
        </div>
        {globalDialogs}
      </div>
    );
  }

  // ============================================================================
  // AUTHENTICATED TOP BAR (SCOPED STRICTLY PER PORTAL)
  // ============================================================================
  const showEmployeeTopMenu =
    portalRoute === 'employee' &&
    employeeChecked &&
    !sessionError &&
    Boolean(myEmployee) &&
    myEmployee?.status === 'active' &&
    !myEmployee?.mustChangePassword &&
    !biometricLocked &&
    isEmailVerified;

  const openEmployeeMenuModal = (modal: Exclude<EmployeeMenuModal, null>) => {
    setEmployeeMenuOpen(false);
    setEmployeeActiveModal(modal);
  };

  const topBar = (
    <div className="no-print sticky top-0 z-50 pt-safe bg-white dark:bg-[#1D1A17] border-b border-[#E4E2DD] dark:border-[#332D27] shadow-xs">
      <OfflineIndicator />
      {/* Barra superiore: SOLO ed ESCLUSIVAMENTE il logo */}
      <header className="px-3 sm:px-6 px-safe h-12 flex items-center border-b border-[#E4E2DD]/70 dark:border-[#332D27]/70">
        <div className="inline-flex items-center gap-2 text-base font-bold tracking-tight text-[#2D251F] dark:text-[#F5F3EE] whitespace-nowrap min-w-0">
          <BrandMark className="w-5 h-5 shrink-0" />
          <span className="truncate">PresenzeQR</span>
        </div>
      </header>

      {/* Sotto: Navigazione */}
      <div className="px-3 sm:px-6 px-safe min-h-[44px] py-1.5 flex flex-wrap items-center justify-between gap-2 bg-[#FAF9F7] dark:bg-[#191613]">
        <div className="flex items-center gap-2 flex-wrap min-w-0">
          {/* Left area can be empty or used for breadcrumbs */}
        </div>

        <div className="ml-auto flex items-center justify-end gap-1.5 sm:gap-2 flex-wrap shrink-0">
          {isBootstrapSuperadmin && (portalRoute !== 'superadmin' || Boolean(selectedCompany)) && (
            <button
              type="button"
              onClick={() => {
                setSelectedCompany(null);
                setSessionError(null);
                setEmployeeMenuOpen(false);
                setEmployeeActiveModal(null);
                setPortalRoute('superadmin');
                window.history.pushState(null, '', '/superadmin');
              }}
              className="min-h-[32px] inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold text-white bg-[#D63F34] hover:bg-[#BC3329] rounded-xl transition-colors shrink-0 shadow-xs"
              title="Torna alla Console Superadmin Master"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Superadmin</span>
            </button>
          )}

          {((isBootstrapSuperadmin && portalRoute !== 'employee') || (!isBootstrapSuperadmin && portalRoute === 'company_admin' && companyAdminAllowed)) && (
            <button
              type="button"
              onClick={() => {
                setSelectedCompany(null);
                setSessionError(null);
                setPortalRoute('employee');
                window.history.pushState(null, '', '/');
              }}
              className="min-h-[32px] inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE] bg-white dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl hover:bg-[#ECECE9] dark:hover:bg-[#332D27] transition-colors shrink-0"
              title="Apri App Utenti"
            >
              <Smartphone className="w-3.5 h-3.5 text-[#D63F34]" />
              <span>App</span>
            </button>
          )}
          <RefreshButton compact />
          <ThemeToggle theme={theme} onToggle={toggleTheme} compact />
          <PWAInstallButton />
          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="min-h-[32px] inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1 text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE] bg-white dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl hover:bg-[#F7F7F5] dark:hover:bg-[#332D27] transition-colors whitespace-nowrap shrink-0"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            <span>Esci</span>
          </button>
          {showEmployeeTopMenu && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setEmployeeMenuOpen((prev) => !prev)}
                aria-label="Menu opzioni dipendente"
                aria-expanded={employeeMenuOpen}
                title="Badge e Contratto, Face ID, Password e Privacy"
                className={`min-h-[38px] sm:min-h-[40px] w-[38px] sm:w-[40px] inline-flex items-center justify-center rounded-xl border transition-colors shrink-0 ${
                  employeeMenuOpen
                    ? 'bg-[#D63F34] text-white border-[#D63F34]'
                    : 'bg-white dark:bg-[#26221E] text-[#2D251F] dark:text-[#F5F3EE] border-[#E4E2DD] dark:border-[#332D27] hover:bg-[#F7F7F5] dark:hover:bg-[#332D27]'
                }`}
              >
                <MoreVertical className="w-4 h-4" />
              </button>
              {employeeMenuOpen && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setEmployeeMenuOpen(false)}
                    aria-hidden="true"
                  />
                  <div className="absolute right-0 mt-2 w-64 max-w-[calc(100vw-1.5rem)] bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl shadow-xl py-1.5 z-50">
                    <div className="px-3.5 py-2 border-b border-[#E4E2DD] dark:border-[#332D27]">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-[#6B635B] dark:text-[#B8B0A6]">
                        Profilo &amp; Sicurezza
                      </p>
                      <p className="text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE] truncate">
                        {myEmployee?.firstName} {myEmployee?.lastName}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => openEmployeeMenuModal('badge')}
                      className="w-full px-3.5 py-2.5 text-left text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE] hover:bg-[#F7F7F5] dark:hover:bg-[#26221E] flex items-center gap-2.5 transition-colors"
                    >
                      <QrCode className="w-4 h-4 text-[#D63F34] shrink-0" />
                      <span>Badge e Contratto</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openEmployeeMenuModal('biometric')}
                      className="w-full px-3.5 py-2.5 text-left text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE] hover:bg-[#F7F7F5] dark:hover:bg-[#26221E] flex items-center gap-2.5 transition-colors"
                    >
                      <Fingerprint className="w-4 h-4 text-[#E6A100] shrink-0" />
                      <span>Sblocco Face ID / Impronta</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openEmployeeMenuModal('password')}
                      className="w-full px-3.5 py-2.5 text-left text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE] hover:bg-[#F7F7F5] dark:hover:bg-[#26221E] flex items-center gap-2.5 transition-colors"
                    >
                      <KeyRound className="w-4 h-4 text-[#34659D] dark:text-sky-400 shrink-0" />
                      <span>Cambia Password</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openEmployeeMenuModal('privacy')}
                      className="w-full px-3.5 py-2.5 text-left text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE] hover:bg-[#F7F7F5] dark:hover:bg-[#26221E] flex items-center gap-2.5 transition-colors"
                    >
                      <Shield className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <span>Privacy, GPS &amp; Cookie</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );

  if (!employeeChecked || (portalRoute === 'company_admin' && !companyAdminResolved)) {
    return (
      <div className="min-h-screen min-w-0 w-full bg-[#F7F7F5] dark:bg-[#141210] flex flex-col">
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
      <div className="min-h-screen min-w-0 w-full bg-[#F7F7F5] dark:bg-[#141210] flex flex-col">
        {topBar}
        <main className="flex-1 flex items-center justify-center p-6">
          <div className="bg-white dark:bg-[#1D1A17] border border-[#D63F34]/30 rounded-2xl p-6 max-w-md w-full space-y-4">
            <h1 className="text-base font-bold text-[#2D251F] dark:text-[#F5F3EE]">
              Impossibile caricare i dati aziendali
            </h1>
            <p className="text-xs text-[#9E261E] dark:text-[#FFB4AC] break-words">
              {sessionError}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="min-h-[40px] px-4 py-2 text-xs font-semibold text-white bg-[#2D251F] dark:bg-[#D63F34] rounded-xl"
              >
                Riprova
              </button>
              <button
                type="button"
                onClick={() => {
                  setSessionError(null);
                  setSelectedCompany(null);
                  setPortalRoute('employee');
                  window.history.pushState(null, '', '/');
                }}
                className="min-h-[40px] px-4 py-2 text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE] bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl"
              >
                App Dipendenti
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
        <div className="min-h-screen min-w-0 w-full bg-[#F7F7F5] dark:bg-[#141210] flex flex-col">
          {topBar}
          <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
            <div className="bg-white dark:bg-[#1D1A17] border border-[#D63F34]/35 rounded-2xl p-6 sm:p-8 max-w-md w-full space-y-4 text-center">
              <div className="mx-auto w-12 h-12 rounded-2xl bg-[#D63F34]/15 text-[#D63F34] flex items-center justify-center">
                <ShieldAlert className="w-6 h-6" />
              </div>
              <h1 className="text-lg font-bold text-[#2D251F] dark:text-[#F5F3EE]">
                Accesso Superadmin Negato
              </h1>
              <p className="text-xs sm:text-sm text-[#6B635B] dark:text-[#B8B0A6] leading-relaxed">
                L’account <strong>{user.email}</strong> non dispone dei privilegi di Superadmin
                Master per questa console.
              </p>
              <div className="flex flex-col sm:flex-row gap-2 pt-2">
                <a
                  href="/"
                  onClick={(e) => {
                    e.preventDefault();
                    setPortalRoute('employee');
                    window.history.pushState(null, '', '/');
                  }}
                  className="flex-1 min-h-[44px] inline-flex items-center justify-center px-4 py-2 text-xs font-semibold text-white bg-[#2D251F] dark:bg-[#D63F34] rounded-xl"
                >
                  Vai all’App Dipendenti
                </a>
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  className="flex-1 min-h-[44px] px-4 py-2 text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE] bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl"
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

    if (currentSelectedCompany) {
      return (
        <div className="min-h-screen min-w-0 w-full bg-[#F7F7F5] dark:bg-[#141210] flex flex-col">
          {topBar}
          <SuperadminBackend
            currentUserEmail={user.email || BOOTSTRAP_SUPERADMIN_EMAIL}
            currentUserDisplayName={currentUserDisplayName}
            currentUserUid={user.id}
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
            onOpenLegalModal={openLegalModal}
          />
          {globalDialogs}
        </div>
      );
    }

    return (
      <div className="min-h-screen min-w-0 w-full bg-[#F7F7F5] dark:bg-[#141210] flex flex-col">
        {topBar}
        <SuperadminMasterDashboard
          currentUserDisplayName={currentUserDisplayName}
          companies={companies}
          dbError={supabaseDbError}
          onSelectCompany={(comp) => setSelectedCompany(comp)}
          onCompaniesChanged={refreshSupabaseData}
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
        <div className="min-h-screen min-w-0 w-full bg-[#F7F7F5] dark:bg-[#141210] flex flex-col">
          {topBar}
          <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
            <div className="bg-white dark:bg-[#1D1A17] border border-[#D63F34]/35 rounded-2xl p-6 sm:p-8 max-w-md w-full space-y-4 text-center">
              <div className="mx-auto w-12 h-12 rounded-2xl bg-[#D63F34]/15 text-[#D63F34] flex items-center justify-center">
                <ShieldAlert className="w-6 h-6" />
              </div>
              <h1 className="text-lg font-bold text-[#2D251F] dark:text-[#F5F3EE]">
                Accesso Backend Aziendale Negato
              </h1>
              <p className="text-xs sm:text-sm text-[#6B635B] dark:text-[#B8B0A6] leading-relaxed">
                L’account <strong>{user.email}</strong> è registrato come dipendente e non è
                abilitato all’area amministrativa aziendale.
              </p>
              <div className="flex flex-col sm:flex-row gap-2 pt-2">
                <a
                  href="/"
                  onClick={(e) => {
                    e.preventDefault();
                    setPortalRoute('employee');
                    window.history.pushState(null, '', '/');
                  }}
                  className="flex-1 min-h-[44px] inline-flex items-center justify-center px-4 py-2 text-xs font-semibold text-white bg-[#D63F34] rounded-xl"
                >
                  Vai all’App Dipendenti
                </a>
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  className="flex-1 min-h-[44px] px-4 py-2 text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE] bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl"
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

    return (
      <div className="min-h-screen min-w-0 w-full bg-[#F7F7F5] dark:bg-[#141210] flex flex-col">
        {topBar}
        <SuperadminBackend
          currentUserEmail={user.email || BOOTSTRAP_SUPERADMIN_EMAIL}
          currentUserDisplayName={currentUserDisplayName}
          currentUserUid={user.id}
          company={effectiveCompanySettings}
          companyTenant={activeTenant}
          employees={scopedEmployees}
          terminals={scopedTerminals}
          logs={scopedLogs}
          leaves={scopedLeaves}
          savedReports={scopedSavedReports}
          onUpsertSavedReportLocal={handleUpsertSavedReportLocal}
          onRemoveSavedReportLocal={handleRemoveSavedReportLocal}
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
      <div className="min-h-screen min-w-0 w-full bg-[#F7F7F5] dark:bg-[#141210] flex flex-col">
        {topBar}
        <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
          <form
            onSubmit={handleSelfRegister}
            className="bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl p-6 sm:p-7 max-w-md w-full space-y-4 shadow-sm"
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#E6A100]/20 text-[#2D251F] dark:text-[#E6A100] flex items-center justify-center shrink-0">
                <UserCheck className="w-5 h-5" />
              </div>
              <div>
                <h1 className="text-lg font-bold text-[#2D251F] dark:text-[#F5F3EE]">
                  Attiva il tuo Badge Dipendente
                </h1>
                <p className="text-xs text-[#6B635B] dark:text-[#B8B0A6] mt-1 leading-relaxed">
                  Il tuo account ({user.email}) è verificato. Inserisci i tuoi dati per
                  entrare subito nel tuo badge digitale.
                </p>
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE] mb-1">
                Nome
              </label>
              <input
                type="text"
                required
                maxLength={60}
                value={regFirstName}
                onChange={(e) => setRegFirstName(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 text-sm bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-[#D63F34]/20 focus:border-[#D63F34]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE] mb-1">
                Cognome
              </label>
              <input
                type="text"
                required
                maxLength={60}
                value={regLastName}
                onChange={(e) => setRegLastName(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 text-sm bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-[#D63F34]/20 focus:border-[#D63F34]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE] mb-1">
                Reparto
              </label>
              <input
                type="text"
                required
                maxLength={60}
                value={regDepartment}
                onChange={(e) => setRegDepartment(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 text-sm bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-[#D63F34]/20 focus:border-[#D63F34]"
              />
            </div>
            <button
              type="submit"
              disabled={regSubmitting}
              className="w-full min-h-[48px] px-4 py-3 text-sm font-semibold text-white bg-[#D63F34] rounded-xl hover:bg-[#BC3329] disabled:opacity-50 transition-colors"
            >
              {regSubmitting ? 'Attivazione in corso...' : 'Attiva ed Entra'}
            </button>
          </form>
        </main>
        {globalDialogs}
      </div>
    );
  }

  if (myEmployee.status === 'suspended') {
    return (
      <div className="min-h-screen min-w-0 w-full bg-[#F7F7F5] dark:bg-[#141210] flex flex-col">
        {topBar}
        <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
          <div className="bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl p-6 sm:p-7 max-w-md w-full space-y-4 text-center shadow-sm">
            <div className="mx-auto w-12 h-12 rounded-2xl bg-[#D63F34]/15 text-[#D63F34] flex items-center justify-center">
              <ShieldAlert className="w-6 h-6" />
            </div>
            <h1 className="text-lg font-bold text-[#2D251F] dark:text-[#F5F3EE]">
              Account dipendente sospeso
            </h1>
            <p className="text-sm text-[#6B635B] dark:text-[#B8B0A6] leading-relaxed">
              Il tuo profilo risulta momentaneamente sospeso. Contatta la direzione aziendale.
            </p>
          </div>
        </main>
        {globalDialogs}
      </div>
    );
  }

  if (myEmployee.mustChangePassword) {
    return (
      <div className="min-h-screen min-w-0 w-full bg-[#F7F7F5] dark:bg-[#141210] flex flex-col">
        {topBar}
        <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
          <form
            onSubmit={handleCompleteFirstPasswordChange}
            className="bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl p-6 sm:p-7 max-w-md w-full space-y-4 shadow-sm"
          >
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-xl bg-[#E6A100]/20 text-[#2D251F] dark:text-[#E6A100] flex items-center justify-center shrink-0">
                <KeyRound className="w-5 h-5" />
              </div>
              <div>
                <h1 className="text-lg font-bold text-[#2D251F] dark:text-[#F5F3EE]">
                  Imposta la tua Password Personale
                </h1>
                <p className="text-xs text-[#6B635B] dark:text-[#B8B0A6] mt-1 leading-relaxed">
                  Ciao <strong>{myEmployee.firstName}</strong>, il tuo account è stato preparato dall’azienda con una password provvisoria. Scegli ora la tua password personale per entrare nel badge.
                </p>
              </div>
            </div>

            {personalPassError && (
              <div className="text-xs text-[#9E261E] dark:text-[#FFB4AC] bg-[#D63F34]/10 border border-[#D63F34]/30 rounded-xl p-3 font-medium">
                {personalPassError}
              </div>
            )}

            {personalPassNeedsReauth && (
              <div>
                <label
                  htmlFor="first-pass-current"
                  className="block text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE] mb-1"
                >
                  Password provvisoria attuale
                </label>
                <input
                  id="first-pass-current"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={personalPassCurrent}
                  onChange={(e) => setPersonalPassCurrent(e.target.value)}
                  placeholder="Inserisci la password provvisoria"
                  className="w-full min-h-[44px] px-3 py-2 text-sm bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE]"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="first-pass-new"
                className="block text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE] mb-1"
              >
                Nuova Password Personale
              </label>
              <div className="relative">
                <input
                  id="first-pass-new"
                  type={personalPassShow ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  value={personalPassNew}
                  onChange={(e) => setPersonalPassNew(e.target.value)}
                  placeholder="Min. 8 caratteri, 1 Maiuscola, 1 Numero, 1 Speciale"
                  className="w-full min-h-[44px] pl-3 pr-11 py-2 text-sm bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-[#E6A100]/30 focus:border-[#E6A100]"
                />
                <button
                  type="button"
                  onClick={() => setPersonalPassShow((p) => !p)}
                  aria-label={personalPassShow ? 'Nascondi password' : 'Mostra password'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 inline-flex items-center justify-center rounded-lg text-[#6B635B] dark:text-[#B8B0A6]"
                >
                  {personalPassShow ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor="first-pass-confirm"
                className="block text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE] mb-1"
              >
                Conferma Nuova Password
              </label>
              <div className="relative">
                <input
                  id="first-pass-confirm"
                  type={personalPassConfirmShow ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  value={personalPassConfirm}
                  onChange={(e) => setPersonalPassConfirm(e.target.value)}
                  placeholder="Ripeti esattamente la nuova password"
                  className="w-full min-h-[44px] pl-3 pr-11 py-2 text-sm bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-[#E6A100]/30 focus:border-[#E6A100]"
                />
                <button
                  type="button"
                  onClick={() => setPersonalPassConfirmShow((p) => !p)}
                  aria-label={personalPassConfirmShow ? 'Nascondi password di conferma' : 'Mostra password di conferma'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 inline-flex items-center justify-center rounded-lg text-[#6B635B] dark:text-[#B8B0A6]"
                >
                  {personalPassConfirmShow ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              {personalPassConfirm.length > 0 && (
                <p
                  className={`mt-1 text-[11px] font-semibold flex items-center gap-1 ${
                    personalPassNew === personalPassConfirm
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-[#D63F34] dark:text-[#FFB4AC]'
                  }`}
                >
                  {personalPassNew === personalPassConfirm ? (
                    <>
                      <Check className="w-3.5 h-3.5 shrink-0" />
                      <span>Le password coincidono</span>
                    </>
                  ) : (
                    <span>Le password non coincidono</span>
                  )}
                </p>
              )}
            </div>

            <div className="bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl p-3 grid grid-cols-2 gap-1.5 text-[11px]">
              <div className={`flex items-center gap-1.5 ${personalPassRules.minLength ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : 'text-[#6B635B] dark:text-[#B8B0A6]'}`}>
                {personalPassRules.minLength ? <Check className="w-3.5 h-3.5 shrink-0" /> : <Circle className="w-3.5 h-3.5 shrink-0" />}
                <span>Almeno 8 caratteri</span>
              </div>
              <div className={`flex items-center gap-1.5 ${personalPassRules.hasUppercase ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : 'text-[#6B635B] dark:text-[#B8B0A6]'}`}>
                {personalPassRules.hasUppercase ? <Check className="w-3.5 h-3.5 shrink-0" /> : <Circle className="w-3.5 h-3.5 shrink-0" />}
                <span>1 Lettera Maiuscola</span>
              </div>
              <div className={`flex items-center gap-1.5 ${personalPassRules.hasDigit ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : 'text-[#6B635B] dark:text-[#B8B0A6]'}`}>
                {personalPassRules.hasDigit ? <Check className="w-3.5 h-3.5 shrink-0" /> : <Circle className="w-3.5 h-3.5 shrink-0" />}
                <span>1 Numero (0–9)</span>
              </div>
              <div className={`flex items-center gap-1.5 ${personalPassRules.hasSpecial ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : 'text-[#6B635B] dark:text-[#B8B0A6]'}`}>
                {personalPassRules.hasSpecial ? <Check className="w-3.5 h-3.5 shrink-0" /> : <Circle className="w-3.5 h-3.5 shrink-0" />}
                <span>1 Carattere Speciale</span>
              </div>
            </div>

            <button
              type="submit"
              disabled={personalPassBusy}
              className="w-full min-h-[48px] px-4 py-3 text-sm font-semibold text-white bg-[#D63F34] rounded-xl hover:bg-[#BC3329] disabled:opacity-50 transition-colors"
            >
              {personalPassBusy ? 'Salvataggio in corso...' : 'Salva Password ed Entra'}
            </button>
          </form>
        </main>
        {globalDialogs}
      </div>
    );
  }

  return (
    <div className="min-h-screen min-w-0 w-full bg-[#F7F7F5] dark:bg-[#141210] flex flex-col">
      {topBar}
      <EmployeePortal
        employee={myEmployee}
        company={effectiveEmployeeCompany}
        companyAdminName={employeeCompanyAdminName}
        terminals={employeeScopedTerminals}
        allTerminals={terminals}
        logs={logs}
        leaves={leaves}
        activeMenuModal={employeeActiveModal}
        onCloseMenuModal={() => setEmployeeActiveModal(null)}
        onLockApp={() => {
          setBiometricError('');
          setBiometricLocked(true);
        }}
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
