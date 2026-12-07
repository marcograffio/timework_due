import { useCallback, useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { Check, Copy, KeyRound, LogOut, RefreshCw, ShieldCheck } from 'lucide-react';
import { db } from '../firebase';
import { BrandMark } from './BauhausArt';
import { LEGAL_POLICY_VERSION } from './LegalComplianceModal';

interface TwoFactorGateProps {
  uid: string;
  email: string;
  onVerified: () => void;
  onSignOut: () => void;
}

const LOCAL_2FA_KEY_PREFIX = 'presenzaqr_user_security_';

export function getLocalUserTwoFactorStatus(uid: string): boolean {
  if (typeof window === 'undefined' || !uid) return false;
  try {
    const raw = window.localStorage.getItem(`${LOCAL_2FA_KEY_PREFIX}${uid}`);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { twoFactorEnabled?: boolean };
    return Boolean(parsed.twoFactorEnabled);
  } catch {
    return false;
  }
}

export function setLocalUserSecurityCache(
  uid: string,
  payload: Record<string, unknown>
): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    const existingRaw = window.localStorage.getItem(`${LOCAL_2FA_KEY_PREFIX}${uid}`);
    const existing = existingRaw ? (JSON.parse(existingRaw) as Record<string, unknown>) : {};
    window.localStorage.setItem(
      `${LOCAL_2FA_KEY_PREFIX}${uid}`,
      JSON.stringify({ ...existing, ...payload })
    );
  } catch {
    // ignore storage failures
  }
}

export function TwoFactorGate({
  uid,
  email,
  onVerified,
  onSignOut,
}: TwoFactorGateProps) {
  const [loadingSetup, setLoadingSetup] = useState(true);
  const [setupToken, setSetupToken] = useState('');
  const [secret, setSecret] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [code, setCode] = useState('');
  const [copied, setCopied] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState('');

  const loadSetup = useCallback(async () => {
    setLoadingSetup(true);
    setError('');
    try {
      const res = await fetch('/api/auth/2fa/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uid, email }),
      });
      const data = (await res.json()) as {
        secret?: string;
        otpauthUri?: string;
        setupToken?: string;
        error?: string;
      };
      if (!res.ok || !data.secret || !data.otpauthUri || !data.setupToken) {
        throw new Error(data.error || 'Impossibile generare la chiave di doppia verifica 2FA.');
      }
      setSecret(data.secret);
      setSetupToken(data.setupToken);
      const dataUrl = await QRCode.toDataURL(data.otpauthUri, {
        width: 220,
        margin: 1,
        color: {
          dark: '#2D251F',
          light: '#FFFFFF',
        },
      });
      setQrDataUrl(dataUrl);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Errore di connessione durante la configurazione 2FA.'
      );
    } finally {
      setLoadingSetup(false);
    }
  }, [uid, email]);

  useEffect(() => {
    void loadSetup();
  }, [loadSetup]);

  const handleCopySecret = async () => {
    if (!secret) return;
    try {
      await navigator.clipboard.writeText(secret);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = code.replace(/\D/g, '').slice(0, 6);
    if (cleaned.length !== 6) {
      setError('Inserisci il codice a 6 cifre generato dalla tua app Authenticator.');
      return;
    }

    setVerifying(true);
    setError('');
    try {
      const res = await fetch('/api/auth/2fa/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          uid,
          setupToken,
          code: cleaned,
        }),
      });
      const data = (await res.json()) as {
        verified?: boolean;
        verifiedAtIso?: string;
        error?: string;
      };
      if (!res.ok || !data.verified) {
        throw new Error(data.error || 'Codice 2FA non valido. Controlla e riprova.');
      }

      const verifiedAtIso = data.verifiedAtIso || new Date().toISOString();
      setLocalUserSecurityCache(uid, {
        uid,
        email: email.toLowerCase(),
        twoFactorEnabled: true,
        twoFactorVerifiedAt: verifiedAtIso,
        privacyPolicyVersion: LEGAL_POLICY_VERSION,
      });

      // Persist in Firestore /userSecurity/{uid}; tolerate permission-denied if external rules are pending deploy
      try {
        await setDoc(
          doc(db, 'userSecurity', uid),
          {
            uid,
            email: email.toLowerCase(),
            twoFactorEnabled: true,
            twoFactorVerifiedAt: verifiedAtIso,
            privacyPolicyVersion: LEGAL_POLICY_VERSION,
            updatedAt: serverTimestamp(),
            createdAt: serverTimestamp(),
          },
          { merge: true }
        );
      } catch (fsErr) {
        console.warn('Firestore userSecurity write fallback to local cache:', fsErr);
      }

      onVerified();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verifica 2FA fallita.');
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F7F7F5] dark:bg-[#141210] flex items-center justify-center p-4 sm:p-6 px-safe-page">
      <div className="bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl p-6 sm:p-8 max-w-md w-full space-y-5 shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-[#D63F34]/15 text-[#D63F34] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-[#2D251F] dark:text-[#F5F3EE]">
                Doppia Verifica Registrazione (2FA)
              </h1>
              <p className="text-xs text-[#6B635B] dark:text-[#B8B0A6] truncate max-w-[230px]">
                {email}
              </p>
            </div>
          </div>
          <BrandMark className="w-6 h-6 shrink-0" />
        </div>

        <p className="text-xs sm:text-sm text-[#6B635B] dark:text-[#B8B0A6] leading-relaxed">
          Per completare la registrazione in sicurezza, scansiona questo codice QR con{' '}
          <strong className="text-[#2D251F] dark:text-[#F5F3EE]">
            Google Authenticator, Microsoft Authenticator o Apple Password
          </strong>{' '}
          e inserisci il codice temporaneo a 6 cifre.
        </p>

        {error && (
          <div className="text-xs text-[#9E261E] dark:text-[#FFB4AC] bg-[#D63F34]/10 border border-[#D63F34]/30 rounded-xl p-3 font-medium">
            {error}
          </div>
        )}

        {loadingSetup ? (
          <div className="py-10 flex items-center justify-center gap-2 text-xs font-medium text-[#6B635B] dark:text-[#B8B0A6]">
            <RefreshCw className="w-4 h-4 animate-spin" />
            <span>Generazione chiave 2FA sicura...</span>
          </div>
        ) : (
          <form onSubmit={handleVerify} className="space-y-4">
            {qrDataUrl && (
              <div className="flex flex-col items-center justify-center p-4 bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl space-y-3">
                <div className="p-2 bg-white rounded-xl border border-[#E4E2DD]">
                  <img
                    src={qrDataUrl}
                    alt="QR Code per app Authenticator 2FA"
                    className="w-40 h-40 object-contain"
                  />
                </div>
                <div className="w-full space-y-1">
                  <div className="text-[11px] font-semibold text-[#6B635B] dark:text-[#B8B0A6] text-center">
                    Oppure inserisci la chiave manuale:
                  </div>
                  <div className="flex items-center justify-between gap-2 px-3 py-2 bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl">
                    <code className="text-[11px] font-mono text-[#2D251F] dark:text-[#F5F3EE] break-all select-all">
                      {secret}
                    </code>
                    <button
                      type="button"
                      onClick={() => void handleCopySecret()}
                      className="min-h-[32px] px-2.5 py-1 text-[11px] font-semibold text-[#2D251F] dark:text-[#F5F3EE] bg-[#ECECE9] dark:bg-[#332D27] rounded-lg inline-flex items-center gap-1 shrink-0"
                    >
                      {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      {copied ? 'Copiata' : 'Copia'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            <div>
              <label
                htmlFor="two-factor-code"
                className="block text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE] mb-1.5"
              >
                Codice Authenticator (6 cifre)
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-[#6B635B] dark:text-[#B8B0A6] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="two-factor-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="000000"
                  className="w-full min-h-[48px] pl-10 pr-4 py-2 text-center text-lg tracking-[0.35em] font-mono font-bold bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-[#D63F34]/30 focus:border-[#D63F34]"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={verifying || code.replace(/\D/g, '').length !== 6}
              className="w-full min-h-[48px] px-5 py-3 text-sm font-semibold text-white bg-[#D63F34] rounded-xl hover:bg-[#BC3329] disabled:opacity-50 transition-colors"
            >
              {verifying ? 'Verifica codice...' : 'Conferma Doppia Verifica'}
            </button>

            <div className="flex items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={() => void loadSetup()}
                className="min-h-[40px] px-3 py-1.5 text-xs font-medium text-[#6B635B] dark:text-[#B8B0A6] hover:text-[#2D251F] dark:hover:text-[#F5F3EE] inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Rigenera QR
              </button>
              <button
                type="button"
                onClick={onSignOut}
                className="min-h-[40px] px-3 py-1.5 text-xs font-medium text-[#6B635B] dark:text-[#B8B0A6] hover:text-[#2D251F] dark:hover:text-[#F5F3EE] inline-flex items-center gap-1.5"
              >
                <LogOut className="w-3.5 h-3.5" />
                Esci
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
