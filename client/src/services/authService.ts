import type { Session, User } from '@supabase/supabase-js';
import { supabase } from '../supabaseClient';
import type { UserProfile, UserRole } from '../../../shared/types';
import type { CookieConsentPreferences } from '../types';
import { logAuditEvent } from '../utils/auditLogger';

export const BOOTSTRAP_SUPERADMIN_EMAIL = 'marcomadison@gmail.com';
export const BOOTSTRAP_SUPERADMIN_EMAILS = [
  'marcomadison@gmail.com',
  'marco.madison@gmail.com',
  'marcocanullo@gmail.com',
] as const;

export function isBootstrapSuperadminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return (BOOTSTRAP_SUPERADMIN_EMAILS as readonly string[]).includes(
    email.trim().toLowerCase()
  );
}

export function isSupabaseUserEmailVerified(user: User | null): boolean {
  if (!user) return false;
  return Boolean(user.email_confirmed_at || user.confirmed_at);
}

export function buildSupabaseReturnUrl(
  returnPath?: string,
  params?: Record<string, string>
): string | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    const basePath =
      returnPath && returnPath.startsWith('/')
        ? returnPath
        : window.location.pathname || '/';
    const url = new URL(basePath, window.location.origin);
    if (params) {
      for (const [key, value] of Object.entries(params)) {
        if (value) url.searchParams.set(key, value);
      }
    }
    return url.toString();
  } catch {
    return undefined;
  }
}

export function extractSupabaseRetrySeconds(err: unknown): number | null {
  const raw =
    err && typeof err === 'object' && 'message' in err && typeof err.message === 'string'
      ? err.message
      : err instanceof Error
        ? err.message
        : String(err || '');
  const secMatch = /(?:after|in|wait)\s+(\d+)\s*seconds?/i.exec(raw);
  if (secMatch) {
    const secs = Number.parseInt(secMatch[1], 10);
    if (Number.isFinite(secs) && secs > 0) return secs;
  }
  const minMatch = /(?:after|in|wait)\s+(\d+)\s*minutes?/i.exec(raw);
  if (minMatch) {
    const mins = Number.parseInt(minMatch[1], 10);
    if (Number.isFinite(mins) && mins > 0) return mins * 60;
  }
  return null;
}

export function mapSupabaseAuthError(err: unknown): {
  code: string;
  message: string;
  retryAfterSeconds?: number;
} {
  const msg = err instanceof Error ? err.message : String(err || '');
  const lower = msg.toLowerCase();
  const retryAfterSeconds = extractSupabaseRetrySeconds(err);

  if (lower.includes('invalid login credentials')) {
    return { code: 'invalid_credentials', message: 'Email o password non validi.' };
  }
  if (lower.includes('email not confirmed')) {
    return {
      code: 'email_not_confirmed',
      message: 'Email non ancora confermata. Apri il link ricevuto nella tua casella di posta.',
    };
  }
  if (lower.includes('user already registered') || lower.includes('already been registered')) {
    return { code: 'user_exists', message: 'Questa email è già registrata: prova ad accedere.' };
  }
  if (lower.includes('password should be at least')) {
    return {
      code: 'weak_password',
      message: 'La password non soddisfa i requisiti minimi di sicurezza.',
    };
  }
  if (
    lower.includes('only request this after') ||
    (retryAfterSeconds !== null && (lower.includes('security purposes') || lower.includes('rate limit')))
  ) {
    const secs = retryAfterSeconds ?? 60;
    return {
      code: 'cooldown_seconds',
      message: `Per sicurezza tra una richiesta e l'altra devi attendere esattamente ${secs} secondi.`,
      retryAfterSeconds: secs,
    };
  }
  if (
    lower.includes('email rate limit') ||
    lower.includes('over_email_send_rate_limit')
  ) {
    return {
      code: 'email_rate_limit',
      message:
        'Limite invii email di Supabase raggiunto: il server email gratuito di Supabase consente al massimo 2 email ogni 60 minuti (tempo di sblocco fino a 60 minuti).',
      retryAfterSeconds: 3600,
    };
  }
  if (lower.includes('rate limit') || lower.includes('too many requests')) {
    if (retryAfterSeconds !== null) {
      return {
        code: 'rate_limit',
        message: `Troppi tentativi: attendi esattamente ${retryAfterSeconds} secondi prima di riprovare.`,
        retryAfterSeconds,
      };
    }
    return {
      code: 'rate_limit',
      message:
        'Limite di richieste raggiunto su Supabase (massimo 2 email ogni 60 minuti con il servizio gratuito). Riprova tra 60 minuti o accedi con Google / Primo Accesso.',
      retryAfterSeconds: 3600,
    };
  }
  if (lower.includes('provider is not enabled')) {
    return {
      code: 'provider_disabled',
      message: 'Provider Google OAuth non ancora abilitato nelle impostazioni Supabase Auth.',
    };
  }
  return {
    code: 'auth_error',
    message: msg || 'Impossibile completare l’autenticazione.',
  };
}

export async function getCurrentSession(): Promise<Session | null> {
  const { data } = await supabase.auth.getSession();
  return data.session ?? null;
}

export async function getCurrentUserProfile(): Promise<UserProfile | null> {
  try {
    const {
      data: { session },
      error: sessionError,
    } = await supabase.auth.getSession();
    if (sessionError || !session || !session.user) return null;

    const authUser = session.user;
    const { data: profileData, error: profileError } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', authUser.id)
      .single();

    if (profileError || !profileData) {
      const meta = (authUser.user_metadata ?? {}) as Record<string, unknown>;
      const fallbackRole: UserRole = isBootstrapSuperadminEmail(authUser.email)
        ? 'SUPERADMIN'
        : ((typeof meta.role === 'string' ? meta.role : 'USER') as UserRole);
      return {
        id: authUser.id,
        email: authUser.email || '',
        displayName:
          (typeof meta.display_name === 'string' ? meta.display_name : '') ||
          authUser.email ||
          'Utente',
        role: fallbackRole,
        companyId: null,
        isSuspended: false,
        createdAt: authUser.created_at,
      };
    }

    return {
      id: String(profileData.id),
      email: String(profileData.email),
      displayName: String(profileData.display_name || ''),
      role: profileData.role as UserRole,
      companyId: profileData.company_id ? String(profileData.company_id) : null,
      isSuspended: Boolean(profileData.is_suspended),
      createdAt: String(profileData.created_at),
    };
  } catch (err) {
    console.warn('Errore recupero profilo utente corrente:', err);
    return null;
  }
}

export async function ensureUserProfileRow(params: {
  uid: string;
  email: string;
  displayName: string;
  role: 'SUPERADMIN' | 'ADMIN' | 'USER';
  companyId?: string | null;
}): Promise<void> {
  try {
    const { data: existing } = await supabase
      .from('profiles')
      .select('id, role, company_id')
      .eq('id', params.uid)
      .maybeSingle();

    if (!existing) {
      await supabase.from('profiles').insert({
        id: params.uid,
        email: params.email.toLowerCase(),
        display_name: params.displayName,
        role: params.role,
        company_id: params.companyId ?? null,
        is_suspended: false,
      });
      return;
    }

    const updates: Record<string, unknown> = {};
    if (params.role === 'SUPERADMIN' && existing.role !== 'SUPERADMIN') {
      updates.role = 'SUPERADMIN';
    }
    if (params.companyId && !existing.company_id) {
      updates.company_id = params.companyId;
    }
    if (Object.keys(updates).length > 0) {
      await supabase.from('profiles').update(updates).eq('id', params.uid);
    }
  } catch {
    // Non-blocking if profile trigger already inserted or RLS restricts role elevation
  }
}

export async function saveUserGdprConsent(
  userId: string,
  consent: CookieConsentPreferences
): Promise<void> {
  try {
    const { data: sessionData } = await supabase.auth.getSession();
    const accessToken = sessionData.session?.access_token;
    if (accessToken) {
      const resp = await fetch('/api/gdpr/consent', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          analyticsCookies: consent.analyticsCookies,
          marketingCookies: consent.marketingCookies,
          policyVersion: consent.policyVersion,
        }),
      });
      if (resp.ok) return;
    }

    await supabase.from('gdpr_consents').insert({
      user_id: userId,
      necessary_cookies: true,
      analytics_cookies: consent.analyticsCookies,
      marketing_cookies: consent.marketingCookies,
      policy_version: consent.policyVersion,
      updated_at: consent.acceptedAtIso || new Date().toISOString(),
    });
  } catch {
    // Non-blocking persistence
  }
}

export async function signInWithEmailPassword(
  email: string,
  pass: string
): Promise<{ user: UserProfile | null; error: string | null }> {
  try {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password: pass,
    });

    if (error) {
      return { user: null, error: mapSupabaseAuthError(error).message };
    }

    if (!data.user) {
      return { user: null, error: 'Autenticazione fallita.' };
    }

    const profile = await getCurrentUserProfile();
    if (profile && profile.isSuspended) {
      await supabase.auth.signOut();
      return { user: null, error: 'Account sospeso. Contatta il Superadmin.' };
    }

    void logAuditEvent(
      'USER_SIGN_IN',
      'INFO',
      'auth/signin',
      `Utente ${email} autenticato con successo`,
      profile?.role || 'USER',
      profile?.companyId
    );

    return { user: profile, error: null };
  } catch (err) {
    return {
      user: null,
      error: err instanceof Error ? err.message : 'Errore sconosciuto durante il login.',
    };
  }
}

export async function signOutUser(): Promise<void> {
  try {
    const profile = await getCurrentUserProfile();
    void logAuditEvent(
      'USER_SIGN_OUT',
      'INFO',
      'auth/signout',
      'Disconnessione utente',
      profile?.role || 'SYSTEM',
      profile?.companyId
    );
    await supabase.auth.signOut();
  } catch {
    await supabase.auth.signOut();
  }
}

export type ProvisionEmployeeAuthOutcome =
  | { readonly status: 'created'; readonly uid: string; readonly verificationEmailSent: boolean }
  | { readonly status: 'already_exists'; readonly uid?: string };

export async function provisionEmployeeAuthAccount(
  email: string,
  tempPassword: string,
  displayName: string,
  companyId?: string
): Promise<ProvisionEmployeeAuthOutcome> {
  const { data: sessionData } = await supabase.auth.getSession();
  const accessToken = sessionData.session?.access_token;
  if (!accessToken) {
    throw new Error('Sessione amministratore non trovata. Rieffettua l’accesso.');
  }

  const resp = await fetch('/api/admin/provision-employee', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      email,
      tempPassword,
      displayName,
      companyId,
    }),
  });

  const payload = (await resp.json().catch(() => ({}))) as {
    error?: unknown;
    status?: unknown;
    uid?: unknown;
    verificationEmailSent?: unknown;
  };

  if (!resp.ok) {
    const errMsg =
      typeof payload.error === 'string' && payload.error
        ? payload.error
        : 'Impossibile creare l’account di accesso dipendente.';
    throw new Error(errMsg);
  }

  if (payload.status === 'already_exists') {
    return {
      status: 'already_exists',
      uid: typeof payload.uid === 'string' ? payload.uid : undefined,
    };
  }

  return {
    status: 'created',
    uid: typeof payload.uid === 'string' ? payload.uid : '',
    verificationEmailSent: Boolean(payload.verificationEmailSent),
  };
}

export async function sendEmployeePasswordResetEmail(
  email: string,
  returnPath = '/'
): Promise<void> {
  const redirectTo = buildSupabaseReturnUrl(returnPath, { passwordReset: '1' });
  const { error } = await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
    ...(redirectTo ? { redirectTo } : {}),
  });
  if (error) {
    throw new Error(mapSupabaseAuthError(error).message);
  }
}

export async function bootstrapSuperadminAccount(
  email: string,
  password: string
): Promise<{ readonly uid: string }> {
  const resp = await fetch('/api/auth/bootstrap-superadmin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: email.trim().toLowerCase(),
      password,
    }),
  });

  const payload = (await resp.json().catch(() => ({}))) as {
    error?: unknown;
    uid?: unknown;
  };

  if (!resp.ok) {
    const errMsg =
      typeof payload.error === 'string' && payload.error
        ? payload.error
        : 'Impossibile attivare l’account Superadmin iniziale.';
    throw new Error(errMsg);
  }

  return {
    uid: typeof payload.uid === 'string' ? payload.uid : '',
  };
}

const RESET_COOLDOWN_UNTIL_KEY = 'presenzaqr_reset_cooldown_until_ms';

export function saveResetCooldownSeconds(seconds: number): number {
  const safeSecs = Math.max(1, Math.ceil(seconds));
  const untilMs = Date.now() + safeSecs * 1000;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(RESET_COOLDOWN_UNTIL_KEY, String(untilMs));
    } catch {
      // ignore storage errors
    }
  }
  return untilMs;
}

export function readResetCooldownRemainingSeconds(): number {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = window.localStorage.getItem(RESET_COOLDOWN_UNTIL_KEY);
    if (!raw) return 0;
    const untilMs = Number.parseInt(raw, 10);
    if (!Number.isFinite(untilMs) || untilMs <= Date.now()) {
      window.localStorage.removeItem(RESET_COOLDOWN_UNTIL_KEY);
      return 0;
    }
    return Math.ceil((untilMs - Date.now()) / 1000);
  } catch {
    return 0;
  }
}

export function formatExactDurationIt(totalSeconds: number): string {
  const safe = Math.max(0, Math.ceil(totalSeconds));
  if (safe < 60) {
    return `${safe}s`;
  }
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

