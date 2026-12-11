import { useEffect, useMemo, useState, type FormEvent } from 'react';
import type { EmailOtpType, User } from '@supabase/supabase-js';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Circle,
  Eye,
  EyeOff,
  KeyRound,
  Mail,
  RefreshCw,
} from 'lucide-react';
import {
  buildSupabaseReturnUrl,
  formatExactDurationIt,
  isBootstrapSuperadminEmail,
  mapSupabaseAuthError,
  readResetCooldownRemainingSeconds,
  saveResetCooldownSeconds,
} from '../services/authService';
import { supabase } from '../supabaseClient';
import { evaluatePasswordPolicy, PASSWORD_POLICY_ERROR } from '../utils/passwordPolicy';
import { BrandMark } from './BauhausArt';
import { OfflineIndicator } from './OfflineIndicator';
import { RefreshButton } from './RefreshButton';
import { ThemeToggle } from './ThemeToggle';

export type EmailActionMode = 'resetPassword' | 'verifyEmail';

export interface PendingEmailAction {
  mode: EmailActionMode;
  continueUrl: string | null;
}

interface AuthActionResetCardProps {
  action: PendingEmailAction;
  initialEmail?: string;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onCompleteAutoLogin: (
    email: string,
    continueUrl: string | null,
    authenticatedUser?: User | null
  ) => void;
  onFallbackToLogin: (email: string | null, notice: string, continueUrl: string | null) => void;
  onCancel: () => void;
}

const VALID_OTP_TYPES = new Set<EmailOtpType>([
  'signup',
  'invite',
  'magiclink',
  'recovery',
  'email_change',
  'email',
]);

function stripAuthTokensFromUrl(): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    const keysToRemove = [
      'code',
      'token_hash',
      'type',
      'mode',
      'passwordReset',
      'emailVerified',
      'error',
      'error_code',
      'error_description',
    ];
    for (const k of keysToRemove) {
      url.searchParams.delete(k);
    }
    const cleanSearch = url.searchParams.toString();
    const nextUrl = `${url.pathname}${cleanSearch ? `?${cleanSearch}` : ''}`;
    window.history.replaceState(null, '', nextUrl);
  } catch {
    // ignore history errors
  }
}

function mapUrlRecoveryError(errorCode: string, errorDescription: string): string {
  const combined = `${errorCode} ${errorDescription}`.toLowerCase();
  if (combined.includes('otp_expired') || combined.includes('expired') || combined.includes('invalid')) {
    return 'Questo link di ripristino è già stato utilizzato oppure è scaduto (alcuni provider email aprono i link in anteprima). Richiedi un nuovo link qui sotto.';
  }
  if (combined.includes('access_denied')) {
    return 'Accesso negato dal link ricevuto. Richiedi un nuovo link di ripristino qui sotto.';
  }
  return errorDescription || 'Link di ripristino non valido o scaduto. Richiedi un nuovo link qui sotto.';
}

export function AuthActionResetCard({
  action,
  initialEmail = '',
  theme,
  onToggleTheme,
  onCompleteAutoLogin,
  onFallbackToLogin,
  onCancel,
}: AuthActionResetCardProps) {
  const [checkingCode, setCheckingCode] = useState(true);
  const [verifiedEmail, setVerifiedEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [verifyDone, setVerifyDone] = useState(false);
  const [resendEmail, setResendEmail] = useState(initialEmail);
  const [resendingLink, setResendingLink] = useState(false);
  const [resendNotice, setResendNotice] = useState('');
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

  const rules = useMemo(() => evaluatePasswordPolicy(newPassword), [newPassword]);

  useEffect(() => {
    let active = true;
    const run = async () => {
      setCheckingCode(true);
      setErrorMsg('');
      try {
        const url = new URL(window.location.href);
        const hashParams = new URLSearchParams(url.hash.replace(/^#/, ''));
        const urlError = url.searchParams.get('error') || hashParams.get('error') || '';
        const urlErrorCode =
          url.searchParams.get('error_code') || hashParams.get('error_code') || '';
        const urlErrorDesc =
          url.searchParams.get('error_description') || hashParams.get('error_description') || '';

        if (urlError || urlErrorCode) {
          stripAuthTokensFromUrl();
          if (!active) return;
          setErrorMsg(mapUrlRecoveryError(urlErrorCode, urlErrorDesc));
          return;
        }

        const codeParam = url.searchParams.get('code');
        const tokenHashParam = url.searchParams.get('token_hash');
        const typeParam = url.searchParams.get('type') || hashParams.get('type') || '';
        const hashAccessToken = hashParams.get('access_token');
        const hashRefreshToken = hashParams.get('refresh_token');
        const hasUrlTokens = Boolean(
          codeParam || tokenHashParam || (hashAccessToken && hashRefreshToken)
        );

        let resolvedUser: User | null = null;

        // 1. Check if Supabase already decoded session from URL or storage
        const { data: initialSessionData } = await supabase.auth.getSession();
        if (initialSessionData.session?.user) {
          resolvedUser = initialSessionData.session.user;
        }

        // 2. PKCE ?code= exchange
        if (!resolvedUser && codeParam) {
          const { data: exchData, error: exchErr } =
            await supabase.auth.exchangeCodeForSession(codeParam);
          if (!exchErr && (exchData.session?.user || exchData.user)) {
            resolvedUser = exchData.session?.user ?? exchData.user ?? null;
          } else {
            // Re-check getSession in case detectSessionInUrl already consumed the code
            const { data: retrySess } = await supabase.auth.getSession();
            if (retrySess.session?.user) {
              resolvedUser = retrySess.session.user;
            } else if (exchErr) {
              throw exchErr;
            }
          }
        }

        // 3. Token-hash OTP verification (?token_hash=...&type=recovery|signup|email)
        if (!resolvedUser && tokenHashParam) {
          const fallbackType: EmailOtpType =
            action.mode === 'resetPassword' ? 'recovery' : 'email';
          const otpType: EmailOtpType = VALID_OTP_TYPES.has(typeParam as EmailOtpType)
            ? (typeParam as EmailOtpType)
            : fallbackType;
          const { data: otpData, error: otpErr } = await supabase.auth.verifyOtp({
            token_hash: tokenHashParam,
            type: otpType,
          });
          if (otpErr) throw otpErr;
          resolvedUser = otpData.session?.user ?? otpData.user ?? null;
        }

        // 4. Implicit hash tokens (#access_token=...&refresh_token=...)
        if (!resolvedUser && hashAccessToken && hashRefreshToken) {
          const { data: setSessData, error: setSessErr } = await supabase.auth.setSession({
            access_token: hashAccessToken,
            refresh_token: hashRefreshToken,
          });
          if (setSessErr) throw setSessErr;
          resolvedUser = setSessData.session?.user ?? setSessData.user ?? null;
        }

        // 5. Fallback wait for async Supabase URL initialization event
        if (!resolvedUser && hasUrlTokens) {
          resolvedUser = await new Promise<User | null>((resolve) => {
            let settled = false;
            const finish = (u: User | null) => {
              if (settled) return;
              settled = true;
              window.clearTimeout(timer);
              subscription.unsubscribe();
              resolve(u);
            };
            const {
              data: { subscription },
            } = supabase.auth.onAuthStateChange((_event, session) => {
              if (session?.user) {
                finish(session.user);
              }
            });
            const timer = window.setTimeout(async () => {
              const { data: finalUserData } = await supabase.auth.getUser().catch(() => ({
                data: { user: null },
              }));
              finish(finalUserData.user ?? null);
            }, 1800);
          });
        }

        if (!resolvedUser) {
          const { data: finalCheck } = await supabase.auth.getUser();
          resolvedUser = finalCheck.user ?? null;
        }

        if (!active) return;

        if (action.mode === 'verifyEmail') {
          stripAuthTokensFromUrl();
          if (resolvedUser) {
            setVerifyDone(true);
            const verifiedTargetUser = resolvedUser;
            window.setTimeout(() => {
              if (active) {
                onCompleteAutoLogin(
                  verifiedTargetUser.email || '',
                  action.continueUrl,
                  verifiedTargetUser
                );
              }
            }, 900);
            return;
          }
          setVerifyDone(true);
          window.setTimeout(() => {
            if (active) {
              onFallbackToLogin(
                null,
                'Email confermata con successo! Inserisci le tue credenziali per accedere.',
                action.continueUrl
              );
            }
          }, 1200);
          return;
        }

        if (!resolvedUser) {
          stripAuthTokensFromUrl();
          setErrorMsg(
            'Il link di ripristino password è scaduto, già utilizzato o non valido. Richiedi un nuovo link qui sotto.'
          );
          return;
        }

        stripAuthTokensFromUrl();
        setVerifiedEmail(resolvedUser.email || '');
      } catch (err) {
        stripAuthTokensFromUrl();
        if (!active) return;
        const mapped = mapSupabaseAuthError(err);
        setErrorMsg(
          mapped.message ||
            'Il link di ripristino password è scaduto o non valido. Richiedi un nuovo link qui sotto.'
        );
      } finally {
        if (active) {
          setCheckingCode(false);
        }
      }
    };

    void run();
    return () => {
      active = false;
    };
  }, [action, onCompleteAutoLogin, onFallbackToLogin]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!rules.isValid) {
      setErrorMsg(PASSWORD_POLICY_ERROR);
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMsg('Le due password non coincidono. Controlla e riprova.');
      return;
    }
    setSubmitting(true);
    try {
      const { data, error } = await supabase.auth.updateUser({
        password: newPassword,
      });
      if (error) {
        throw error;
      }
      const { data: refreshed } = await supabase.auth.refreshSession().catch(() => ({
        data: { user: null },
      }));
      const finalUser = refreshed.user ?? data.user ?? null;
      const userEmail = finalUser?.email || verifiedEmail;
      onCompleteAutoLogin(
        userEmail,
        isBootstrapSuperadminEmail(userEmail) ? '/superadmin' : action.continueUrl,
        finalUser
      );
    } catch (err) {
      const mapped = mapSupabaseAuthError(err);
      setErrorMsg(mapped.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendResetLink = async (e: FormEvent) => {
    e.preventDefault();
    setResendNotice('');
    setErrorMsg('');
    if (resetCooldownSecs > 0) {
      setErrorMsg(
        `Attendi esattamente ${formatExactDurationIt(resetCooldownSecs)} prima di richiedere un nuovo link.`
      );
      return;
    }
    const targetEmail = resendEmail.trim().toLowerCase();
    if (!targetEmail || !targetEmail.includes('@')) {
      setErrorMsg('Inserisci un indirizzo email valido per ricevere un nuovo link.');
      return;
    }
    setResendingLink(true);
    try {
      const targetPath =
        isBootstrapSuperadminEmail(targetEmail)
          ? '/superadmin'
          : action.continueUrl || '/';
      const redirectTo = buildSupabaseReturnUrl(targetPath, { passwordReset: '1' });
      const { error } = await supabase.auth.resetPasswordForEmail(targetEmail, {
        ...(redirectTo ? { redirectTo } : {}),
      });
      if (error) throw error;
      saveResetCooldownSeconds(60);
      setResetCooldownSecs(60);
      setResendNotice(
        `Nuovo link inviato a ${targetEmail}! Controlla la posta (anche SPAM) e clicca sull'ultimo messaggio ricevuto. Prossimo eventuale invio tra 60s.`
      );
    } catch (err) {
      const mapped = mapSupabaseAuthError(err);
      if (mapped.retryAfterSeconds && mapped.retryAfterSeconds > 0) {
        saveResetCooldownSeconds(mapped.retryAfterSeconds);
        setResetCooldownSecs(mapped.retryAfterSeconds);
      }
      setErrorMsg(mapped.message);
    } finally {
      setResendingLink(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F7F7F5] dark:bg-[#141210] flex flex-col">
      <div className="no-print sticky top-0 z-50 pt-safe bg-white dark:bg-[#1D1A17]">
        <OfflineIndicator />
        <header className="bg-white dark:bg-[#1D1A17] border-b border-[#E4E2DD] dark:border-[#332D27] px-3 sm:px-6 px-safe h-14 flex items-center justify-between gap-2 sm:gap-4">
          <div className="inline-flex items-center gap-2 text-sm sm:text-base font-bold tracking-tight text-[#2D251F] dark:text-[#F5F3EE] min-w-0">
            <BrandMark className="w-5 h-5 sm:w-6 sm:h-6 shrink-0" />
            <span className="truncate">PresenzeQR</span>
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <RefreshButton compact />
            <ThemeToggle theme={theme} onToggle={onToggleTheme} compact />
          </div>
        </header>
      </div>

      <main className="flex-1 flex items-center justify-center p-3 sm:p-6">
        <div className="bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl p-5 sm:p-8 max-w-md w-full space-y-5 shadow-sm">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-xl bg-[#D63F34]/12 text-[#D63F34] flex items-center justify-center shrink-0">
              {verifyDone ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <KeyRound className="w-5 h-5" />
              )}
            </div>
            <div>
              <h1 className="text-lg font-bold text-[#2D251F] dark:text-[#F5F3EE]">
                {action.mode === 'verifyEmail'
                  ? 'Conferma indirizzo email'
                  : 'Imposta nuova password'}
              </h1>
              <p className="text-xs text-[#6B635B] dark:text-[#B8B0A6] mt-0.5 leading-relaxed">
                {action.mode === 'verifyEmail'
                  ? 'Verifica in corso per riportarti subito nell’app PresenzeQR.'
                  : verifiedEmail
                    ? `Account: ${verifiedEmail}. Dopo il salvataggio entrerai automaticamente nell’app.`
                    : checkingCode
                      ? 'Verifica del link di ripristino in corso...'
                      : 'Link di ripristino non attivo: puoi richiederne subito uno nuovo.'}
              </p>
            </div>
          </div>

          {checkingCode && (
            <div className="flex items-center gap-2.5 text-xs font-medium text-[#6B635B] dark:text-[#B8B0A6] bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl p-4">
              <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
              <span>Controllo sicurezza del link ricevuto...</span>
            </div>
          )}

          {verifyDone && !checkingCode && (
            <div className="text-xs text-emerald-900 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl p-3.5 font-medium">
              Email verificata! Ritorno automatico all’app in corso...
            </div>
          )}

          {errorMsg && !checkingCode && (
            <div className="flex items-start gap-2 text-xs text-[#9E261E] dark:text-[#FFB4AC] bg-[#D63F34]/10 border border-[#D63F34]/30 rounded-xl p-3 font-medium">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {resendNotice && !checkingCode && (
            <div className="text-xs text-emerald-900 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl p-3.5 font-medium">
              {resendNotice}
            </div>
          )}

          {action.mode === 'resetPassword' && !checkingCode && !verifiedEmail && (
            <form onSubmit={handleResendResetLink} className="space-y-3 pt-1">
              <div>
                <label
                  htmlFor="resend-reset-email"
                  className="block text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE] mb-1"
                >
                  Invia un nuovo link di ripristino a
                </label>
                <input
                  id="resend-reset-email"
                  type="email"
                  required
                  value={resendEmail}
                  onChange={(e) => setResendEmail(e.target.value)}
                  placeholder="marcomadison@gmail.com"
                  className="w-full min-h-[44px] px-3 py-2 text-sm bg-white dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-[#E6A100]/30 focus:border-[#E6A100]"
                />
              </div>
              <button
                type="submit"
                disabled={resendingLink || resetCooldownSecs > 0}
                className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#D63F34] rounded-xl hover:bg-[#BC3329] disabled:opacity-50 transition-colors"
              >
                <Mail className="w-4 h-4" />
                {resendingLink
                  ? 'Invio in corso...'
                  : resetCooldownSecs > 0
                    ? `Attendi ${formatExactDurationIt(resetCooldownSecs)}`
                    : 'Invia Nuovo Link Password'}
              </button>
            </form>
          )}

          {action.mode === 'resetPassword' && !checkingCode && verifiedEmail && (
            <form onSubmit={handleSubmit} className="space-y-3.5">
              <div>
                <label
                  htmlFor="action-new-password"
                  className="block text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE] mb-1"
                >
                  Nuova Password
                </label>
                <div className="relative">
                  <input
                    id="action-new-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Scegli la nuova password"
                    className="w-full min-h-[44px] pl-3 pr-11 py-2 text-sm bg-white dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-[#E6A100]/30 focus:border-[#E6A100]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Nascondi password' : 'Mostra password'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 inline-flex items-center justify-center rounded-lg text-[#6B635B] dark:text-[#B8B0A6]"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="action-confirm-password"
                  className="block text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE] mb-1"
                >
                  Ripeti Nuova Password
                </label>
                <div className="relative">
                  <input
                    id="action-confirm-password"
                    type={showConfirmPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Conferma la nuova password"
                    className="w-full min-h-[44px] pl-3 pr-11 py-2 text-sm bg-white dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-[#E6A100]/30 focus:border-[#E6A100]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword((prev) => !prev)}
                    aria-label={showConfirmPassword ? 'Nascondi password di conferma' : 'Mostra password di conferma'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 inline-flex items-center justify-center rounded-lg text-[#6B635B] dark:text-[#B8B0A6]"
                  >
                    {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl p-3 grid grid-cols-2 gap-1.5 text-[11px]">
                <div
                  className={`flex items-center gap-1.5 ${
                    rules.minLength
                      ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                      : 'text-[#6B635B] dark:text-[#B8B0A6]'
                  }`}
                >
                  {rules.minLength ? (
                    <Check className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <Circle className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>Almeno 8 caratteri</span>
                </div>
                <div
                  className={`flex items-center gap-1.5 ${
                    rules.hasUppercase
                      ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                      : 'text-[#6B635B] dark:text-[#B8B0A6]'
                  }`}
                >
                  {rules.hasUppercase ? (
                    <Check className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <Circle className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>1 Maiuscola</span>
                </div>
                <div
                  className={`flex items-center gap-1.5 ${
                    rules.hasDigit
                      ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                      : 'text-[#6B635B] dark:text-[#B8B0A6]'
                  }`}
                >
                  {rules.hasDigit ? (
                    <Check className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <Circle className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>1 Numero (0–9)</span>
                </div>
                <div
                  className={`flex items-center gap-1.5 ${
                    rules.hasSpecial
                      ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                      : 'text-[#6B635B] dark:text-[#B8B0A6]'
                  }`}
                >
                  {rules.hasSpecial ? (
                    <Check className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <Circle className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>1 Carattere Speciale</span>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-[#D63F34] rounded-xl hover:bg-[#BC3329] disabled:opacity-50 transition-colors"
              >
                <KeyRound className="w-4 h-4" />
                {submitting ? 'Salvataggio e accesso...' : 'Salva Password e Torna all’App'}
              </button>
            </form>
          )}

          <button
            type="button"
            onClick={onCancel}
            className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE] bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl hover:bg-[#ECECE9]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Torna al Login PresenzeQR
          </button>
        </div>
      </main>
    </div>
  );
}
