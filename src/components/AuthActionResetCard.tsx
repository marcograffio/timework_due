import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  applyActionCode,
  confirmPasswordReset,
  signInWithEmailAndPassword,
  verifyPasswordResetCode,
} from 'firebase/auth';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Circle,
  Eye,
  EyeOff,
  KeyRound,
  RefreshCw,
} from 'lucide-react';
import { auth, isBootstrapSuperadminEmail } from '../firebase';
import { evaluatePasswordPolicy, PASSWORD_POLICY_ERROR } from '../utils/passwordPolicy';
import { BrandMark } from './BauhausArt';
import { OfflineIndicator } from './OfflineIndicator';
import { RefreshButton } from './RefreshButton';
import { ThemeToggle } from './ThemeToggle';

export type FirebaseEmailActionMode = 'resetPassword' | 'verifyEmail';

export interface PendingEmailAction {
  mode: FirebaseEmailActionMode;
  oobCode: string;
  continueUrl: string | null;
}

interface AuthActionResetCardProps {
  action: PendingEmailAction;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onCompleteAutoLogin: (email: string, continueUrl: string | null) => void;
  onFallbackToLogin: (email: string | null, notice: string, continueUrl: string | null) => void;
  onCancel: () => void;
}

function getAuthErrorCode(err: unknown): string {
  return typeof err === 'object' && err && 'code' in err
    ? String((err as { code?: unknown }).code)
    : '';
}

export function AuthActionResetCard({
  action,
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

  const rules = useMemo(() => evaluatePasswordPolicy(newPassword), [newPassword]);

  useEffect(() => {
    let active = true;
    const run = async () => {
      setCheckingCode(true);
      setErrorMsg('');
      try {
        if (action.mode === 'verifyEmail') {
          await applyActionCode(auth, action.oobCode);
          if (!active) return;
          setVerifyDone(true);
          if (auth.currentUser) {
            await auth.currentUser.reload().catch(() => {});
            await auth.currentUser.getIdToken(true).catch(() => {});
            onCompleteAutoLogin(auth.currentUser.email || '', action.continueUrl);
            return;
          }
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

        const email = await verifyPasswordResetCode(auth, action.oobCode);
        if (!active) return;
        setVerifiedEmail(email);
      } catch (err) {
        if (!active) return;
        const code = getAuthErrorCode(err);
        if (code === 'auth/expired-action-code') {
          setErrorMsg(
            'Questo link è scaduto. Torna al login e clicca di nuovo su "Password dimenticata?" per riceverne uno nuovo.'
          );
        } else if (code === 'auth/invalid-action-code') {
          setErrorMsg(
            'Questo link è già stato utilizzato oppure non è più valido. Richiedi un nuovo reset dalla schermata di accesso.'
          );
        } else {
          setErrorMsg(
            err instanceof Error
              ? err.message
              : 'Impossibile verificare il link ricevuto via email.'
          );
        }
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
      await confirmPasswordReset(auth, action.oobCode, newPassword);
      try {
        const cred = await signInWithEmailAndPassword(auth, verifiedEmail, newPassword);
        onCompleteAutoLogin(
          cred.user.email || verifiedEmail,
          isBootstrapSuperadminEmail(cred.user.email || verifiedEmail)
            ? '/superadmin'
            : action.continueUrl
        );
      } catch {
        onFallbackToLogin(
          verifiedEmail,
          'Password aggiornata con successo! Accedi ora con la nuova password.',
          action.continueUrl
        );
      }
    } catch (err) {
      const code = getAuthErrorCode(err);
      if (code === 'auth/weak-password') {
        setErrorMsg(PASSWORD_POLICY_ERROR);
      } else if (code === 'auth/expired-action-code' || code === 'auth/invalid-action-code') {
        setErrorMsg(
          'Il link di ripristino è scaduto o già utilizzato. Torna al login e richiedine uno nuovo.'
        );
      } else {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Impossibile salvare la nuova password.'
        );
      }
    } finally {
      setSubmitting(false);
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
                    : 'Verifica del link di ripristino in corso...'}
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
