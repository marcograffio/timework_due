import { useEffect, useState } from 'react';
import { Cookie, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import type { CookieConsentMode, CookieConsentPreferences } from '../types';
import type { LegalTab } from './LegalComplianceModal';

const COOKIE_CONSENT_KEY = 'presenzaqr_cookie_consent_v1';
const POLICY_VERSION = '2026.1';

export type StoredCookieConsent = CookieConsentPreferences;

export function getStoredCookieConsent(): StoredCookieConsent | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(COOKIE_CONSENT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredCookieConsent>;
    if (
      (parsed.mode === 'all' || parsed.mode === 'essential' || parsed.mode === 'custom') &&
      typeof parsed.acceptedAtIso === 'string'
    ) {
      const analyticsCookies =
        typeof parsed.analyticsCookies === 'boolean'
          ? parsed.analyticsCookies
          : parsed.mode === 'all';
      const marketingCookies =
        typeof parsed.marketingCookies === 'boolean'
          ? parsed.marketingCookies
          : parsed.mode === 'all';
      return {
        necessaryCookies: true,
        analyticsCookies,
        marketingCookies,
        mode: parsed.mode,
        acceptedAtIso: parsed.acceptedAtIso,
        policyVersion: parsed.policyVersion || POLICY_VERSION,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveStoredCookieConsent(params: {
  analyticsCookies: boolean;
  marketingCookies: boolean;
  mode?: CookieConsentMode;
}): StoredCookieConsent {
  const resolvedMode: CookieConsentMode =
    params.mode ??
    (params.analyticsCookies && params.marketingCookies
      ? 'all'
      : !params.analyticsCookies && !params.marketingCookies
        ? 'essential'
        : 'custom');

  const payload: StoredCookieConsent = {
    necessaryCookies: true,
    analyticsCookies: params.analyticsCookies,
    marketingCookies: params.marketingCookies,
    mode: resolvedMode,
    acceptedAtIso: new Date().toISOString(),
    policyVersion: POLICY_VERSION,
  };

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(COOKIE_CONSENT_KEY, JSON.stringify(payload));
      window.dispatchEvent(new CustomEvent('presenzeqr-cookie-updated'));
    } catch {
      // ignore storage errors
    }
  }
  return payload;
}

export function openCookieConsentManager(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('presenzeqr-open-cookie-banner'));
  }
}

interface CookieConsentBannerProps {
  onOpenPolicy: (tab: LegalTab) => void;
  onConsentSaved?: (consent: StoredCookieConsent) => void;
}

export function CookieConsentBanner({
  onOpenPolicy,
  onConsentSaved,
}: CookieConsentBannerProps) {
  const [visible, setVisible] = useState(false);
  const [showCustom, setShowCustom] = useState(false);
  const [analyticsCookies, setAnalyticsCookies] = useState(false);
  const [marketingCookies, setMarketingCookies] = useState(false);

  useEffect(() => {
    const existing = getStoredCookieConsent();
    if (!existing) {
      setVisible(true);
    } else {
      setAnalyticsCookies(existing.analyticsCookies);
      setMarketingCookies(existing.marketingCookies);
    }

    const handleReopen = () => {
      const current = getStoredCookieConsent();
      setAnalyticsCookies(current?.analyticsCookies ?? false);
      setMarketingCookies(current?.marketingCookies ?? false);
      setShowCustom(true);
      setVisible(true);
    };

    window.addEventListener('presenzeqr-open-cookie-banner', handleReopen);
    return () => {
      window.removeEventListener('presenzeqr-open-cookie-banner', handleReopen);
    };
  }, []);

  if (!visible) return null;

  const commitChoice = (
    analytics: boolean,
    marketing: boolean,
    mode?: CookieConsentMode
  ) => {
    const payload = saveStoredCookieConsent({
      analyticsCookies: analytics,
      marketingCookies: marketing,
      mode,
    });
    setVisible(false);
    setShowCustom(false);
    onConsentSaved?.(payload);
  };

  return (
    <aside
      aria-label="Consenso Cookie e Dati Tecnici"
      className="fixed bottom-[calc(4rem+env(safe-area-inset-bottom,0px))] md:bottom-4 left-3 right-3 sm:left-auto sm:right-4 sm:max-w-md z-40 no-print"
    >
      <div className="bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl p-4 shadow-xl space-y-3">
        <div className="flex items-start gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-[#E6A100]/20 text-[#2D251F] dark:text-[#E6A100] flex items-center justify-center shrink-0 mt-0.5">
            <Cookie className="w-4 h-4" />
          </div>
          <div className="space-y-1">
            <h3 className="text-xs font-bold text-[#2D251F] dark:text-[#F5F3EE]">
              Cookie Tecnici, Privacy &amp; GPS Lavoro
            </h3>
            <p className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6] leading-relaxed">
              Usiamo cookie tecnici essenziali per autenticazione, coda offline, tema e 2FA.
              Nessun tracciamento non essenziale viene attivato senza il tuo consenso esplicito.
            </p>
          </div>
        </div>

        {showCustom && (
          <div className="bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl p-3 space-y-2 text-[11px]">
            <label className="flex items-center justify-between gap-2 text-[#2D251F] dark:text-[#F5F3EE]">
              <div>
                <div className="font-semibold">Cookie Tecnici Necessari</div>
                <div className="text-[10px] text-[#6B635B] dark:text-[#B8B0A6]">
                  Login, 2FA, timbrature offline (sempre attivi)
                </div>
              </div>
              <input
                type="checkbox"
                checked
                disabled
                className="w-4 h-4 rounded accent-[#2D251F]"
              />
            </label>
            <label className="flex items-center justify-between gap-2 text-[#2D251F] dark:text-[#F5F3EE] cursor-pointer">
              <div>
                <div className="font-semibold">Preferenze &amp; Diagnostica Locale</div>
                <div className="text-[10px] text-[#6B635B] dark:text-[#B8B0A6]">
                  Miglioramenti interfaccia e diagnostica sessione
                </div>
              </div>
              <input
                type="checkbox"
                checked={analyticsCookies}
                onChange={(e) => setAnalyticsCookies(e.target.checked)}
                className="w-4 h-4 rounded accent-[#D63F34]"
              />
            </label>
            <label className="flex items-center justify-between gap-2 text-[#2D251F] dark:text-[#F5F3EE] cursor-pointer">
              <div>
                <div className="font-semibold">Marketing &amp; Terze Parti</div>
                <div className="text-[10px] text-[#6B635B] dark:text-[#B8B0A6]">
                  Disattivo di default (nessuna profilazione attiva)
                </div>
              </div>
              <input
                type="checkbox"
                checked={marketingCookies}
                onChange={(e) => setMarketingCookies(e.target.checked)}
                className="w-4 h-4 rounded accent-[#D63F34]"
              />
            </label>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => onOpenPolicy('cookies')}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#D63F34] hover:underline"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              Policy &amp; Revoca
            </button>
            <button
              type="button"
              onClick={() => setShowCustom((prev) => !prev)}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#6B635B] dark:text-[#B8B0A6] hover:text-[#2D251F] dark:hover:text-[#F5F3EE]"
            >
              <SlidersHorizontal className="w-3 h-3" />
              {showCustom ? 'Nascondi' : 'Personalizza'}
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => commitChoice(false, false, 'essential')}
              className="min-h-[38px] px-3 py-1.5 text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE] bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl hover:bg-[#ECECE9] dark:hover:bg-[#332D27] transition-colors"
            >
              Solo essenziali
            </button>
            {showCustom ? (
              <button
                type="button"
                onClick={() => commitChoice(analyticsCookies, marketingCookies, 'custom')}
                className="min-h-[38px] px-3.5 py-1.5 text-xs font-semibold text-white bg-[#2D251F] dark:bg-[#D63F34] rounded-xl hover:opacity-90 transition-opacity"
              >
                Salva scelte
              </button>
            ) : (
              <button
                type="button"
                onClick={() => commitChoice(true, true, 'all')}
                className="min-h-[38px] px-3.5 py-1.5 text-xs font-semibold text-white bg-[#2D251F] dark:bg-[#D63F34] rounded-xl hover:opacity-90 transition-opacity"
              >
                Accetta tutti
              </button>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
}
