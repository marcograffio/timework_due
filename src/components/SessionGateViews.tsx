import type { FormEvent, ReactNode } from 'react';
import {
  Check,
  Circle,
  ExternalLink,
  Eye,
  EyeOff,
  Fingerprint,
  KeyRound,
  Mail,
  ShieldAlert,
  UserCheck,
} from 'lucide-react';
import {
  isBiometricIframeBlocked,
  type BiometricEnrollment,
} from '../utils/biometrics';
import type { PasswordRuleStatus } from '../utils/passwordPolicy';
import type { ThemeMode } from '../utils/theme';
import { BrandMark } from './BauhausArt';
import { OfflineIndicator } from './OfflineIndicator';
import { RefreshButton } from './RefreshButton';
import { ThemeToggle } from './ThemeToggle';

interface BiometricLockGateViewProps {
  theme: ThemeMode;
  onToggleTheme: () => void;
  userEmail: string | null | undefined;
  bioEnrollment: BiometricEnrollment;
  biometricError: string;
  biometricBusy: boolean;
  onUnlock: () => void;
  onSignOut: () => void;
  globalDialogs: ReactNode;
}

export function BiometricLockGateView({
  theme,
  onToggleTheme,
  userEmail,
  bioEnrollment,
  biometricError,
  biometricBusy,
  onUnlock,
  onSignOut,
  globalDialogs,
}: BiometricLockGateViewProps) {
  return (
    <div className="min-h-screen bg-[#F7F7F5] dark:bg-[#141210] flex flex-col">
      <div className="no-print sticky top-0 z-50 pt-safe bg-white dark:bg-[#1D1A17]">
        <div className="mac-titlebar-spacer" aria-hidden="true" />
        <OfflineIndicator />
        <header className="bg-white dark:bg-[#1D1A17] border-b border-[#E4E2DD] dark:border-[#332D27] px-3 sm:px-6 px-safe h-14 flex items-center justify-between gap-2 sm:gap-3">
          <div className="inline-flex items-center gap-2 text-sm sm:text-base font-bold tracking-tight text-[#2D251F] dark:text-[#F5F3EE] whitespace-nowrap min-w-0">
            <BrandMark className="w-5 h-5 shrink-0" />
            <span className="truncate">PresenzeQR</span>
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <RefreshButton />
            <ThemeToggle theme={theme} onToggle={onToggleTheme} compact />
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
              {userEmail} · Sessione protetta con Face ID / Impronta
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
                onClick={onUnlock}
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
              onClick={onSignOut}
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

interface EmailVerificationGateViewProps {
  theme: ThemeMode;
  onToggleTheme: () => void;
  userEmail: string | null | undefined;
  isSuperadminEmail: boolean;
  authError: string;
  authNotice: string;
  verificationBusy: boolean;
  onRefreshVerification: () => void;
  onResendVerification: () => void;
  onSignOut: () => void;
  globalDialogs: ReactNode;
}

export function EmailVerificationGateView({
  theme,
  onToggleTheme,
  userEmail,
  isSuperadminEmail,
  authError,
  authNotice,
  verificationBusy,
  onRefreshVerification,
  onResendVerification,
  onSignOut,
  globalDialogs,
}: EmailVerificationGateViewProps) {
  return (
    <div className="min-h-screen bg-[#F7F7F5] dark:bg-[#141210] flex flex-col">
      <div className="no-print sticky top-0 z-50 pt-safe bg-white dark:bg-[#1D1A17]">
        <div className="mac-titlebar-spacer" aria-hidden="true" />
        <OfflineIndicator />
        <header className="bg-white dark:bg-[#1D1A17] border-b border-[#E4E2DD] dark:border-[#332D27] px-3 sm:px-6 px-safe h-14 flex items-center justify-between gap-2 sm:gap-3">
          <div className="inline-flex items-center gap-2 text-sm sm:text-base font-bold tracking-tight text-[#2D251F] dark:text-[#F5F3EE] whitespace-nowrap min-w-0">
            <BrandMark className="w-5 h-5 shrink-0" />
            <span className="truncate">PresenzeQR</span>
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <RefreshButton />
            <ThemeToggle theme={theme} onToggle={onToggleTheme} compact />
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
              <p className="text-xs text-[#6B635B] dark:text-[#B8B0A6]">{userEmail}</p>
            </div>
          </div>

          <p className="text-sm text-[#6B635B] dark:text-[#B8B0A6] leading-relaxed">
            Ti abbiamo inviato un link di conferma via email. Clicca sul link ricevuto:
            l’app rileverà la verifica in automatico{' '}
            {isSuperadminEmail
              ? 'e ti farà accedere direttamente alla Console Superadmin'
              : 'e sbloccherà l’accesso'}
            .
          </p>

          <div className="flex items-center gap-2.5 p-3 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/50 rounded-xl text-xs text-emerald-900 dark:text-emerald-200">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse shrink-0" />
            <span>
              Rilevamento automatico attivo (ogni 2 sec): appena clicchi sul link ricevuto via
              email, l’app si sblocca da sola.
            </span>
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
              onClick={onRefreshVerification}
              className="w-full min-h-[48px] px-4 py-3 text-sm font-semibold text-white bg-[#D63F34] rounded-xl hover:bg-[#BC3329] disabled:opacity-50 transition-colors"
            >
              {verificationBusy ? 'Verifica in corso...' : 'Ho confermato, entra ora'}
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={verificationBusy}
                onClick={onResendVerification}
                className="flex-1 min-h-[44px] px-3 py-2 text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE] bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl hover:bg-[#ECECE9] dark:hover:bg-[#332D27]"
              >
                Invia di nuovo email
              </button>
              <button
                type="button"
                onClick={onSignOut}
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

interface AccessDeniedGateViewProps {
  topBar: ReactNode;
  globalDialogs: ReactNode;
  title: string;
  description: ReactNode;
  primaryCtaBgClass: string;
  onSignOut: () => void;
}

export function AccessDeniedGateView({
  topBar,
  globalDialogs,
  title,
  description,
  primaryCtaBgClass,
  onSignOut,
}: AccessDeniedGateViewProps) {
  return (
    <div className="min-h-screen bg-[#F7F7F5] dark:bg-[#141210] flex flex-col">
      {topBar}
      <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
        <div className="bg-white dark:bg-[#1D1A17] border border-[#D63F34]/35 rounded-2xl p-6 sm:p-8 max-w-md w-full space-y-4 text-center">
          <div className="mx-auto w-12 h-12 rounded-2xl bg-[#D63F34]/15 text-[#D63F34] flex items-center justify-center">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <h1 className="text-lg font-bold text-[#2D251F] dark:text-[#F5F3EE]">{title}</h1>
          <p className="text-xs sm:text-sm text-[#6B635B] dark:text-[#B8B0A6] leading-relaxed">
            {description}
          </p>
          <div className="flex flex-col sm:flex-row gap-2 pt-2">
            <a
              href="/"
              className={`flex-1 min-h-[44px] inline-flex items-center justify-center px-4 py-2 text-xs font-semibold text-white rounded-xl ${primaryCtaBgClass}`}
            >
              Vai all’App Dipendenti
            </a>
            <button
              type="button"
              onClick={onSignOut}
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

interface EmployeeSelfRegisterGateViewProps {
  topBar: ReactNode;
  globalDialogs: ReactNode;
  userEmail: string | null | undefined;
  regFirstName: string;
  regLastName: string;
  regDepartment: string;
  regSubmitting: boolean;
  onSetRegFirstName: (value: string) => void;
  onSetRegLastName: (value: string) => void;
  onSetRegDepartment: (value: string) => void;
  onSubmit: (e: FormEvent) => void;
}

export function EmployeeSelfRegisterGateView({
  topBar,
  globalDialogs,
  userEmail,
  regFirstName,
  regLastName,
  regDepartment,
  regSubmitting,
  onSetRegFirstName,
  onSetRegLastName,
  onSetRegDepartment,
  onSubmit,
}: EmployeeSelfRegisterGateViewProps) {
  return (
    <div className="min-h-screen bg-[#F7F7F5] dark:bg-[#141210] flex flex-col">
      {topBar}
      <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
        <form
          onSubmit={onSubmit}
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
                Il tuo account ({userEmail}) è verificato. Inserisci i tuoi dati per entrare
                subito nel tuo badge digitale.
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
              onChange={(e) => onSetRegFirstName(e.target.value)}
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
              onChange={(e) => onSetRegLastName(e.target.value)}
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
              onChange={(e) => onSetRegDepartment(e.target.value)}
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

interface SuspendedEmployeeGateViewProps {
  topBar: ReactNode;
  globalDialogs: ReactNode;
}

export function SuspendedEmployeeGateView({
  topBar,
  globalDialogs,
}: SuspendedEmployeeGateViewProps) {
  return (
    <div className="min-h-screen bg-[#F7F7F5] dark:bg-[#141210] flex flex-col">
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

interface FirstPasswordChangeGateViewProps {
  topBar: ReactNode;
  globalDialogs: ReactNode;
  employeeFirstName: string;
  personalPassError: string;
  personalPassNeedsReauth: boolean;
  personalPassCurrent: string;
  personalPassNew: string;
  personalPassConfirm: string;
  personalPassShow: boolean;
  personalPassConfirmShow: boolean;
  personalPassBusy: boolean;
  personalPassRules: PasswordRuleStatus;
  onSetCurrent: (value: string) => void;
  onSetNew: (value: string) => void;
  onSetConfirm: (value: string) => void;
  onToggleShowNew: () => void;
  onToggleShowConfirm: () => void;
  onSubmit: (e: FormEvent) => void;
}

export function FirstPasswordChangeGateView({
  topBar,
  globalDialogs,
  employeeFirstName,
  personalPassError,
  personalPassNeedsReauth,
  personalPassCurrent,
  personalPassNew,
  personalPassConfirm,
  personalPassShow,
  personalPassConfirmShow,
  personalPassBusy,
  personalPassRules,
  onSetCurrent,
  onSetNew,
  onSetConfirm,
  onToggleShowNew,
  onToggleShowConfirm,
  onSubmit,
}: FirstPasswordChangeGateViewProps) {
  return (
    <div className="min-h-screen bg-[#F7F7F5] dark:bg-[#141210] flex flex-col">
      {topBar}
      <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
        <form
          onSubmit={onSubmit}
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
                Ciao <strong>{employeeFirstName}</strong>, il tuo account è stato preparato
                dall’azienda con una password provvisoria. Scegli ora la tua password personale per
                entrare nel badge.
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
                onChange={(e) => onSetCurrent(e.target.value)}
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
                onChange={(e) => onSetNew(e.target.value)}
                placeholder="Min. 8 caratteri, 1 Maiuscola, 1 Numero, 1 Speciale"
                className="w-full min-h-[44px] pl-3 pr-11 py-2 text-sm bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-[#E6A100]/30 focus:border-[#E6A100]"
              />
              <button
                type="button"
                onClick={onToggleShowNew}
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
                onChange={(e) => onSetConfirm(e.target.value)}
                placeholder="Ripeti esattamente la nuova password"
                className="w-full min-h-[44px] pl-3 pr-11 py-2 text-sm bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-[#E6A100]/30 focus:border-[#E6A100]"
              />
              <button
                type="button"
                onClick={onToggleShowConfirm}
                aria-label={
                  personalPassConfirmShow
                    ? 'Nascondi password di conferma'
                    : 'Mostra password di conferma'
                }
                className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 inline-flex items-center justify-center rounded-lg text-[#6B635B] dark:text-[#B8B0A6]"
              >
                {personalPassConfirmShow ? (
                  <EyeOff className="w-4 h-4" />
                ) : (
                  <Eye className="w-4 h-4" />
                )}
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
            <div
              className={`flex items-center gap-1.5 ${
                personalPassRules.minLength
                  ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                  : 'text-[#6B635B] dark:text-[#B8B0A6]'
              }`}
            >
              {personalPassRules.minLength ? (
                <Check className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Circle className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>Almeno 8 caratteri</span>
            </div>
            <div
              className={`flex items-center gap-1.5 ${
                personalPassRules.hasUppercase
                  ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                  : 'text-[#6B635B] dark:text-[#B8B0A6]'
              }`}
            >
              {personalPassRules.hasUppercase ? (
                <Check className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Circle className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>1 Lettera Maiuscola</span>
            </div>
            <div
              className={`flex items-center gap-1.5 ${
                personalPassRules.hasDigit
                  ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                  : 'text-[#6B635B] dark:text-[#B8B0A6]'
              }`}
            >
              {personalPassRules.hasDigit ? (
                <Check className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Circle className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>1 Numero (0–9)</span>
            </div>
            <div
              className={`flex items-center gap-1.5 ${
                personalPassRules.hasSpecial
                  ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                  : 'text-[#6B635B] dark:text-[#B8B0A6]'
              }`}
            >
              {personalPassRules.hasSpecial ? (
                <Check className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Circle className="w-3.5 h-3.5 shrink-0" />
              )}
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
