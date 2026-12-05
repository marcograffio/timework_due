import { useState, type FormEvent, type ReactNode } from 'react';
import {
  AlertTriangle,
  Building2,
  Check,
  Circle,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Fingerprint,
  Mail,
  QrCode,
  Shield,
} from 'lucide-react';
import type { BiometricEnrollment } from '../utils/biometrics';
import type { PasswordRuleStatus } from '../utils/passwordPolicy';
import type { ThemeMode } from '../utils/theme';
import { BauhausBanner, BrandMark } from './BauhausArt';
import type { LegalTab } from './LegalComplianceModal';
import { OfflineIndicator } from './OfflineIndicator';
import { PWAInstallButton } from './PWAInstallButton';
import { RefreshButton } from './RefreshButton';
import { ThemeToggle } from './ThemeToggle';

const PREVIEW_DEV_HOST =
  'ais-dev-doh6fvxbnagqmmk4lksd3z-556420018132.europe-west2.run.app';
const PREVIEW_SHARED_HOST =
  'ais-pre-doh6fvxbnagqmmk4lksd3z-556420018132.europe-west2.run.app';
const FIREBASE_AUTH_SETTINGS_URL =
  'https://console.firebase.google.com/project/gen-lang-client-0213779749/authentication/settings';

interface UnauthorizedDomainHelpPanelProps {
  authErrorCode: string;
  onUseEmailAuth: () => void;
}

function UnauthorizedDomainHelpPanel({
  authErrorCode,
  onUseEmailAuth,
}: UnauthorizedDomainHelpPanelProps) {
  const [copiedDomain, setCopiedDomain] = useState(false);

  if (
    authErrorCode !== 'auth/unauthorized-domain' &&
    authErrorCode !== 'auth/unauthorized-continue-uri'
  ) {
    return null;
  }

  const handleCopyCurrentHost = async () => {
    const host =
      typeof window !== 'undefined' ? window.location.hostname : PREVIEW_DEV_HOST;
    try {
      await navigator.clipboard.writeText(host);
      setCopiedDomain(true);
      window.setTimeout(() => setCopiedDomain(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700/60 rounded-xl p-3.5 space-y-2.5 text-xs text-amber-950 dark:text-amber-100">
      <div className="flex items-start gap-2">
        <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <div className="font-bold">
            {authErrorCode === 'auth/unauthorized-continue-uri'
              ? 'Dominio da autorizzare per il ritorno automatico dalle email'
              : 'Dominio da autorizzare per Google Sign-In'}
          </div>
          <p className="text-[11px] leading-relaxed text-amber-900 dark:text-amber-200">
            Copia questo hostname e aggiungilo in Firebase Console → Authentication → Settings → Authorized domains:
          </p>
        </div>
      </div>
      <div className="flex items-center justify-between gap-2 bg-white dark:bg-[#1D1A17] border border-amber-200 dark:border-amber-800 rounded-lg px-2.5 py-1.5">
        <code className="text-[11px] font-mono truncate select-all text-[#2D251F] dark:text-[#F5F3EE]">
          {typeof window !== 'undefined' ? window.location.hostname : PREVIEW_DEV_HOST}
        </code>
        <button
          type="button"
          onClick={() => void handleCopyCurrentHost()}
          className="px-2 py-1 text-[11px] font-semibold bg-amber-100 dark:bg-amber-900/60 text-amber-950 dark:text-amber-100 rounded-md inline-flex items-center gap-1 shrink-0"
        >
          {copiedDomain ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
          {copiedDomain ? 'Copiato' : 'Copia'}
        </button>
      </div>
      <div className="text-[10px] text-amber-800 dark:text-amber-300 space-y-0.5 break-all">
        <div>Preview dev: {PREVIEW_DEV_HOST}</div>
        <div>Preview condiviso: {PREVIEW_SHARED_HOST}</div>
      </div>
      <div className="flex flex-wrap items-center gap-2 pt-0.5">
        <a
          href={FIREBASE_AUTH_SETTINGS_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold bg-[#2D251F] text-white rounded-lg hover:opacity-90"
        >
          <ExternalLink className="w-3 h-3" />
          Apri Firebase Auth Settings
        </a>
        <button
          type="button"
          onClick={onUseEmailAuth}
          className="px-2.5 py-1.5 text-[11px] font-semibold bg-white dark:bg-[#1D1A17] border border-amber-300 dark:border-amber-700 rounded-lg text-[#2D251F] dark:text-[#F5F3EE]"
        >
          Usa Email e Password ora
        </button>
      </div>
    </div>
  );
}

interface AdminLoginViewProps {
  isSuperadminRoute: boolean;
  theme: ThemeMode;
  onToggleTheme: () => void;
  authError: string;
  authErrorCode: string;
  authNotice: string;
  authBusy: boolean;
  emailMode: 'signin' | 'signup';
  loginEmail: string;
  loginPassword: string;
  showPassword: boolean;
  onToggleShowPassword: () => void;
  confirmPassword: string;
  onSetConfirmPassword: (value: string) => void;
  showConfirmPassword: boolean;
  onToggleShowConfirmPassword: () => void;
  onSetEmailMode: (mode: 'signin' | 'signup') => void;
  onSetLoginEmail: (value: string) => void;
  onSetLoginPassword: (value: string) => void;
  onClearFeedback: () => void;
  onUseEmailAuthFallback: () => void;
  onSubmitEmailAuth: (e: FormEvent) => void;
  onPasswordReset: () => void;
  onGoogleSignIn: () => void;
  onOpenLegalModal: (tab: LegalTab) => void;
  globalDialogs: ReactNode;
}

export function AdminLoginView({
  isSuperadminRoute,
  theme,
  onToggleTheme,
  authError,
  authErrorCode,
  authNotice,
  authBusy,
  emailMode,
  loginEmail,
  loginPassword,
  showPassword,
  onToggleShowPassword,
  confirmPassword,
  onSetConfirmPassword,
  showConfirmPassword,
  onToggleShowConfirmPassword,
  onSetEmailMode,
  onSetLoginEmail,
  onSetLoginPassword,
  onClearFeedback,
  onUseEmailAuthFallback,
  onSubmitEmailAuth,
  onPasswordReset,
  onGoogleSignIn,
  onOpenLegalModal,
  globalDialogs,
}: AdminLoginViewProps) {
  return (
    <div className="min-h-screen bg-[#F7F7F5] dark:bg-[#141210] flex flex-col">
      <div className="no-print sticky top-0 z-50 pt-safe bg-white dark:bg-[#1D1A17]">
        <div className="mac-titlebar-spacer" aria-hidden="true" />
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
            <RefreshButton />
            <ThemeToggle theme={theme} onToggle={onToggleTheme} compact />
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

          <UnauthorizedDomainHelpPanel
            authErrorCode={authErrorCode}
            onUseEmailAuth={onUseEmailAuthFallback}
          />

          {authNotice && (
            <div className="text-xs text-emerald-900 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl p-3 font-medium">
              {authNotice}
            </div>
          )}

          <div className="flex rounded-xl bg-[#F7F7F5] dark:bg-[#26221E] p-1 border border-[#E4E2DD] dark:border-[#332D27]">
            <button
              type="button"
              onClick={() => {
                onSetEmailMode('signin');
                onClearFeedback();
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
                onSetEmailMode('signup');
                onClearFeedback();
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

          <form onSubmit={onSubmitEmailAuth} className="space-y-3.5">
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
                onChange={(e) => onSetLoginEmail(e.target.value)}
                placeholder="amministrazione@azienda.it"
                className="w-full min-h-[44px] px-3 py-2 text-sm bg-white dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-[#E6A100]/30 focus:border-[#E6A100]"
              />
              {emailMode === 'signup' && isSuperadminRoute && (
                <p className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6] mt-1">
                  Email abilitate per Superadmin Master: marco.madison@gmail.com, marcomadison@gmail.com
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
                    onClick={onPasswordReset}
                    className="text-xs font-medium text-[#D63F34] hover:underline"
                  >
                    Password dimenticata?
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
                  onChange={(e) => onSetLoginPassword(e.target.value)}
                  placeholder={
                    emailMode === 'signup'
                      ? 'Min. 8 caratteri, 1 Maiuscola, 1 Numero, 1 Speciale'
                      : 'Inserisci la tua password'
                  }
                  className="w-full min-h-[44px] pl-3 pr-11 py-2 text-sm bg-white dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-[#E6A100]/30 focus:border-[#E6A100]"
                />
                <button
                  type="button"
                  onClick={onToggleShowPassword}
                  aria-label={showPassword ? 'Nascondi password' : 'Mostra password'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 inline-flex items-center justify-center rounded-lg text-[#6B635B] dark:text-[#B8B0A6] hover:text-[#2D251F] dark:hover:text-[#F5F3EE]"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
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
                    value={confirmPassword}
                    onChange={(e) => onSetConfirmPassword(e.target.value)}
                    placeholder="Digita di nuovo la password"
                    className="w-full min-h-[44px] pl-3 pr-11 py-2 text-sm bg-white dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-[#E6A100]/30 focus:border-[#E6A100]"
                  />
                  <button
                    type="button"
                    onClick={onToggleShowConfirmPassword}
                    aria-label={showConfirmPassword ? 'Nascondi password' : 'Mostra password'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 inline-flex items-center justify-center rounded-lg text-[#6B635B] dark:text-[#B8B0A6] hover:text-[#2D251F] dark:hover:text-[#F5F3EE]"
                  >
                    {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {confirmPassword.length > 0 && (
                  <div
                    className={`flex items-center gap-1.5 mt-1 text-[11px] font-semibold ${
                      loginPassword === confirmPassword
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-amber-700 dark:text-amber-400'
                    }`}
                  >
                    {loginPassword === confirmPassword ? (
                      <>
                        <Check className="w-3.5 h-3.5 shrink-0" />
                        <span>Le password coincidono</span>
                      </>
                    ) : (
                      <>
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span>Le password non coincidono</span>
                      </>
                    )}
                  </div>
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
            onClick={onGoogleSignIn}
            className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-[#2D251F] bg-[#E6A100] rounded-xl hover:bg-[#CF8E00] disabled:opacity-50 transition-colors"
          >
            <QrCode className="w-4 h-4" />
            Continua con Google
          </button>

          <div className="pt-2 border-t border-[#EFEFED] dark:border-[#332D27] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">
            <button
              type="button"
              onClick={() => onOpenLegalModal('privacy')}
              className="hover:underline"
            >
              Privacy GDPR &amp; Garante Lavoro
            </button>
            <a href="/" className="font-semibold text-[#2D251F] dark:text-[#F5F3EE] hover:underline">
              App Dipendenti →
            </a>
          </div>
        </div>
      </main>
      {globalDialogs}
    </div>
  );
}

interface EmployeeLandingLoginViewProps {
  theme: ThemeMode;
  onToggleTheme: () => void;
  authTab: 'email' | 'google' | 'biometric';
  onSetAuthTab: (tab: 'email' | 'google' | 'biometric') => void;
  emailMode: 'signin' | 'signup';
  onSetEmailMode: (mode: 'signin' | 'signup') => void;
  authError: string;
  authErrorCode: string;
  authNotice: string;
  authBusy: boolean;
  regFirstName: string;
  onSetRegFirstName: (value: string) => void;
  regLastName: string;
  onSetRegLastName: (value: string) => void;
  loginEmail: string;
  onSetLoginEmail: (value: string) => void;
  loginPassword: string;
  onSetLoginPassword: (value: string) => void;
  showPassword: boolean;
  onToggleShowPassword: () => void;
  confirmPassword: string;
  onSetConfirmPassword: (value: string) => void;
  showConfirmPassword: boolean;
  onToggleShowConfirmPassword: () => void;
  passwordRules: PasswordRuleStatus;
  consentPrivacy: boolean;
  onSetConsentPrivacy: (value: boolean) => void;
  consentGps: boolean;
  onSetConsentGps: (value: boolean) => void;
  bioEnrollment: BiometricEnrollment | null;
  onClearError: () => void;
  onUseEmailAuthFallback: () => void;
  onSubmitEmailAuth: (e: FormEvent) => void;
  onPasswordReset: () => void;
  onGoogleSignIn: () => void;
  onSwitchToCompanyAdmin: () => void;
  onOpenLegalModal: (tab: LegalTab) => void;
  globalDialogs: ReactNode;
}

export function EmployeeLandingLoginView({
  theme,
  onToggleTheme,
  authTab,
  onSetAuthTab,
  emailMode,
  onSetEmailMode,
  authError,
  authErrorCode,
  authNotice,
  authBusy,
  regFirstName,
  onSetRegFirstName,
  regLastName,
  onSetRegLastName,
  loginEmail,
  onSetLoginEmail,
  loginPassword,
  onSetLoginPassword,
  showPassword,
  onToggleShowPassword,
  confirmPassword,
  onSetConfirmPassword,
  showConfirmPassword,
  onToggleShowConfirmPassword,
  passwordRules,
  consentPrivacy,
  onSetConsentPrivacy,
  consentGps,
  onSetConsentGps,
  bioEnrollment,
  onClearError,
  onUseEmailAuthFallback,
  onSubmitEmailAuth,
  onPasswordReset,
  onGoogleSignIn,
  onSwitchToCompanyAdmin,
  onOpenLegalModal,
  globalDialogs,
}: EmployeeLandingLoginViewProps) {
  return (
    <div className="min-h-screen bg-[#F7F7F5] dark:bg-[#141210] flex flex-col">
      <div className="no-print sticky top-0 z-50 pt-safe bg-white dark:bg-[#1D1A17]">
        <div className="mac-titlebar-spacer" aria-hidden="true" />
        <OfflineIndicator />
        <header className="bg-white dark:bg-[#1D1A17] border-b border-[#E4E2DD] dark:border-[#332D27] px-3 sm:px-6 px-safe h-14 flex items-center justify-between gap-2 sm:gap-3">
          <div className="inline-flex items-center gap-2 text-base sm:text-lg font-bold tracking-tight text-[#2D251F] dark:text-[#F5F3EE] whitespace-nowrap min-w-0">
            <BrandMark className="w-5 h-5 sm:w-6 sm:h-6 shrink-0" />
            <span className="truncate">PresenzeQR</span>
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <PWAInstallButton />
            <RefreshButton />
            <ThemeToggle theme={theme} onToggle={onToggleTheme} compact />
          </div>
        </header>
      </div>

      <main className="flex-1 max-w-5xl w-full mx-auto px-3 sm:px-6 py-4 sm:py-10 lg:py-12 flex flex-col justify-center">
        <section className="grid grid-cols-1 md:grid-cols-12 gap-4 sm:gap-6 lg:gap-8 items-stretch">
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
                      onSetAuthTab('email');
                      onClearError();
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
                      onSetAuthTab('google');
                      onClearError();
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
                      onSetAuthTab('biometric');
                      onClearError();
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

              <UnauthorizedDomainHelpPanel
                authErrorCode={authErrorCode}
                onUseEmailAuth={onUseEmailAuthFallback}
              />

              {authNotice && (
                <div className="text-xs text-emerald-900 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl p-3 font-medium">
                  {authNotice}
                </div>
              )}

              {authTab === 'email' && (
                <form onSubmit={onSubmitEmailAuth} className="space-y-3.5">
                  <div className="inline-flex w-full p-1 bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl">
                    <button
                      type="button"
                      onClick={() => {
                        onSetEmailMode('signin');
                        onClearError();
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
                        onSetEmailMode('signup');
                        onClearError();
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
                          onChange={(e) => onSetRegFirstName(e.target.value)}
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
                          onChange={(e) => onSetRegLastName(e.target.value)}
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
                      onChange={(e) => onSetLoginEmail(e.target.value)}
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
                          onClick={onPasswordReset}
                          className="text-xs font-medium text-[#D63F34] hover:underline"
                        >
                          Password dimenticata?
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
                        onChange={(e) => onSetLoginPassword(e.target.value)}
                        placeholder={
                          emailMode === 'signup'
                            ? 'Min. 8 caratteri, 1 Maiuscola, 1 Numero, 1 Speciale'
                            : 'Inserisci la password'
                        }
                        className="w-full min-h-[44px] pl-3 pr-11 py-2 text-sm bg-white dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-[#E6A100]/30 focus:border-[#E6A100]"
                      />
                      <button
                        type="button"
                        onClick={onToggleShowPassword}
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

                      <div>
                        <label
                          htmlFor="signup-confirm-password"
                          className="block text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE] mb-1"
                        >
                          Conferma Password
                        </label>
                        <div className="relative">
                          <input
                            id="signup-confirm-password"
                            type={showConfirmPassword ? 'text' : 'password'}
                            autoComplete="new-password"
                            required
                            value={confirmPassword}
                            onChange={(e) => onSetConfirmPassword(e.target.value)}
                            placeholder="Digita di nuovo la password"
                            className="w-full min-h-[44px] pl-3 pr-11 py-2 text-sm bg-white dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-[#E6A100]/30 focus:border-[#E6A100]"
                          />
                          <button
                            type="button"
                            onClick={onToggleShowConfirmPassword}
                            aria-label={
                              showConfirmPassword ? 'Nascondi password' : 'Mostra password'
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
                        {confirmPassword.length > 0 && (
                          <div
                            className={`flex items-center gap-1.5 mt-1.5 text-[11px] font-semibold ${
                              loginPassword === confirmPassword
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {loginPassword === confirmPassword ? (
                            <>
                              <Check className="w-3.5 h-3.5 shrink-0" />
                              <span>Le password coincidono</span>
                            </>
                          ) : (
                            <>
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                              <span>Le password non coincidono</span>
                            </>
                          )}
                        </div>
                      )}
                    </div>

                      <div className="space-y-2 pt-1 text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">
                        <label className="flex items-start gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={consentPrivacy}
                            onChange={(e) => onSetConsentPrivacy(e.target.checked)}
                            className="mt-0.5 w-4 h-4 rounded border-[#E4E2DD] text-[#D63F34] focus:ring-[#D63F34]"
                          />
                          <span>
                            Ho letto e accetto l’{' '}
                            <button
                              type="button"
                              onClick={() => onOpenLegalModal('privacy')}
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
                            onChange={(e) => onSetConsentGps(e.target.checked)}
                            className="mt-0.5 w-4 h-4 rounded border-[#E4E2DD] text-[#D63F34] focus:ring-[#D63F34]"
                          />
                          <span>
                            Prendo atto dell’{' '}
                            <button
                              type="button"
                              onClick={() => onOpenLegalModal('gps')}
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
                    onClick={onGoogleSignIn}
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
                      onClick={() => onSetAuthTab('email')}
                      className="flex-1 min-h-[44px] px-4 py-2 text-xs font-semibold text-white bg-[#2D251F] dark:bg-[#D63F34] rounded-xl"
                    >
                      Accedi con Email
                    </button>
                    <button
                      type="button"
                      onClick={onGoogleSignIn}
                      className="flex-1 min-h-[44px] px-4 py-2 text-xs font-semibold text-[#2D251F] bg-[#E6A100] rounded-xl hover:bg-[#CF8E00]"
                    >
                      Google
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="pt-2 text-center">
              <button
                type="button"
                onClick={onSwitchToCompanyAdmin}
                className="text-xs font-medium text-[#6B635B] dark:text-[#B8B0A6] hover:text-[#2D251F] dark:hover:text-[#F5F3EE] transition-colors"
              >
                Accesso Backend Aziendale / Admin
              </button>
            </div>

            <div className="border-t border-[#EFEFED] dark:border-[#332D27] pt-3.5 text-[11px] text-[#6B635B] dark:text-[#B8B0A6] flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => onOpenLegalModal('privacy')}
                  className="hover:text-[#2D251F] dark:hover:text-[#F5F3EE] underline"
                >
                  Privacy GDPR
                </button>
                <button
                  type="button"
                  onClick={() => onOpenLegalModal('gps')}
                  className="hover:text-[#2D251F] dark:hover:text-[#F5F3EE] underline"
                >
                  GPS &amp; Art. 4
                </button>
                <button
                  type="button"
                  onClick={() => onOpenLegalModal('cookies')}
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
