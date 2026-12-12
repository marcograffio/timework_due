import { useEffect, useState } from 'react';
import { CheckCircle2, Cookie, MapPin, ShieldCheck, X } from 'lucide-react';
import {
  getStoredCookieConsent,
  saveStoredCookieConsent,
  type StoredCookieConsent,
} from './CookieConsentBanner';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';

export type LegalTab = 'privacy' | 'gps' | 'cookies';

export const LEGAL_POLICY_VERSION = '2026.1';

interface LegalComplianceModalProps {
  open: boolean;
  initialTab?: LegalTab;
  companyName?: string;
  onClose: () => void;
  onConsentUpdated?: (consent: StoredCookieConsent) => void;
}

export function LegalComplianceModal({
  open,
  initialTab = 'privacy',
  companyName = 'Azienda Datore di Lavoro',
  onClose,
  onConsentUpdated,
}: LegalComplianceModalProps) {
  const [activeTab, setActiveTab] = useState<LegalTab>(initialTab);
  const [analyticsCookies, setAnalyticsCookies] = useState(false);
  const [marketingCookies, setMarketingCookies] = useState(false);
  const [currentConsent, setCurrentConsent] = useState<StoredCookieConsent | null>(null);
  const [savedNotice, setSavedNotice] = useState('');

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
      const stored = getStoredCookieConsent();
      setCurrentConsent(stored);
      setAnalyticsCookies(stored?.analyticsCookies ?? false);
      setMarketingCookies(stored?.marketingCookies ?? false);
      setSavedNotice('');
    }
  }, [open, initialTab]);

  useBodyScrollLock(open);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[70] bg-[#2D251F]/65 dark:bg-black/75 backdrop-blur-xs overflow-y-auto overflow-x-auto flex items-end sm:items-center justify-center p-0 sm:p-4 overscroll-contain"
      role="dialog"
      aria-modal="true"
      aria-labelledby="legal-modal-title"
    >
      <div className="my-auto bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-t-2xl sm:rounded-2xl max-w-2xl w-full min-w-0 max-h-[92dvh] flex flex-col shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E4E2DD] dark:border-[#332D27] flex items-center justify-between gap-4">
          <div>
            <h2
              id="legal-modal-title"
              className="text-base sm:text-lg font-bold text-[#2D251F] dark:text-[#F5F3EE]"
            >
              Informativa Privacy, GPS Lavoro e Cookie
            </h2>
            <p className="text-xs text-[#6B635B] dark:text-[#B8B0A6]">
              Reg. UE 2016/679 (GDPR) · Statuto dei Lavoratori Art. 4 · Garante Privacy · Versione {LEGAL_POLICY_VERSION}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi informativa"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-[#6B635B] hover:text-[#2D251F] dark:hover:text-[#F5F3EE] hover:bg-[#F7F7F5] dark:hover:bg-[#26221E]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-5 pt-3 border-b border-[#E4E2DD] dark:border-[#332D27] flex items-center gap-2 overflow-x-auto bg-[#F7F7F5] dark:bg-[#141210]">
          <button
            type="button"
            onClick={() => setActiveTab('privacy')}
            className={`min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-t-xl border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'privacy'
                ? 'border-[#D63F34] text-[#D63F34] bg-white dark:bg-[#1D1A17]'
                : 'border-transparent text-[#6B635B] dark:text-[#B8B0A6] hover:text-[#2D251F] dark:hover:text-[#F5F3EE]'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            Privacy &amp; GDPR
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('gps')}
            className={`min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-t-xl border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'gps'
                ? 'border-[#D63F34] text-[#D63F34] bg-white dark:bg-[#1D1A17]'
                : 'border-transparent text-[#6B635B] dark:text-[#B8B0A6] hover:text-[#2D251F] dark:hover:text-[#F5F3EE]'
            }`}
          >
            <MapPin className="w-3.5 h-3.5" />
            GPS &amp; Art. 4 Lavoro
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('cookies')}
            className={`min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-t-xl border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'cookies'
                ? 'border-[#D63F34] text-[#D63F34] bg-white dark:bg-[#1D1A17]'
                : 'border-transparent text-[#6B635B] dark:text-[#B8B0A6] hover:text-[#2D251F] dark:hover:text-[#F5F3EE]'
            }`}
          >
            <Cookie className="w-3.5 h-3.5" />
            Cookie &amp; Dati Locali
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4 text-xs sm:text-sm text-[#2D251F] dark:text-[#E7E2DA] leading-relaxed">
          {activeTab === 'privacy' && (
            <div className="space-y-3.5">
              <section className="space-y-1.5">
                <h3 className="font-bold text-[#2D251F] dark:text-[#F5F3EE]">
                  1. Titolare del Trattamento e Finalità (Art. 13 GDPR)
                </h3>
                <p className="text-[#6B635B] dark:text-[#B8B0A6]">
                  Il Titolare del trattamento dei dati personali è{' '}
                  <strong className="text-[#2D251F] dark:text-[#F5F3EE]">{companyName}</strong>.
                  I dati raccolti tramite PresenzeQR (anagrafica lavoratore, email, badge,
                  timbrature di entrata/uscita, richieste di ferie, permessi, malattia e report
                  presenze) sono trattati esclusivamente per l’esecuzione del contratto di lavoro,
                  la rilevazione delle presenze e l’adempimento degli obblighi retributivi,
                  contributivi e fiscali (Art. 6, par. 1, lett. b e c GDPR).
                </p>
              </section>

              <section className="space-y-1.5">
                <h3 className="font-bold text-[#2D251F] dark:text-[#F5F3EE]">
                  2. Autenticazione, Doppia Verifica (2FA) e Biometria
                </h3>
                <p className="text-[#6B635B] dark:text-[#B8B0A6]">
                  Per proteggere l’account da accessi non autorizzati sono richieste password
                  complesse e doppia verifica in fase di registrazione (verifica email + codice
                  TOTP 2FA). Eventuali dati biometrici (Face ID / Impronta tramite standard
                  WebAuthn) rimangono esclusivamente nel chip sicuro del dispositivo dell’utente e
                  non vengono mai trasmessi né archiviati su server aziendali.
                </p>
              </section>

              <section className="space-y-1.5">
                <h3 className="font-bold text-[#2D251F] dark:text-[#F5F3EE]">
                  3. Conservazione, Cestino di Sicurezza e Diritti dell’Interessato
                </h3>
                <p className="text-[#6B635B] dark:text-[#B8B0A6]">
                  Le timbrature e i report eliminati dalle viste operative vengono conservati in un
                  Cestino recuperabile per prevenire perdite accidentali di dati lavoristici e
                  consentire il ripristino prima di eventuale cancellazione definitiva confermata.
                  In conformità agli artt. 15–22 GDPR puoi esercitare in qualsiasi momento i diritti
                  di accesso, rettifica, limitazione o reclamo all’Autorità Garante per la
                  Protezione dei Dati Personali (www.garanteprivacy.it).
                </p>
              </section>
            </div>
          )}

          {activeTab === 'gps' && (
            <div className="space-y-3.5">
              <section className="space-y-1.5">
                <h3 className="font-bold text-[#2D251F] dark:text-[#F5F3EE]">
                  1. Conformità all’Art. 4 Statuto dei Lavoratori (L. 300/1970)
                </h3>
                <p className="text-[#6B635B] dark:text-[#B8B0A6]">
                  In linea con i provvedimenti del Garante Privacy in materia di rapporto di lavoro
                  e geolocalizzazione, PresenzeQR applica il principio di minimizzazione: l’app NON
                  effettua tracciamento continuo in background e NON registra spostamenti durante
                  l’orario di lavoro o le pause.
                </p>
              </section>

              <section className="space-y-1.5">
                <h3 className="font-bold text-[#2D251F] dark:text-[#F5F3EE]">
                  2. Rilevamento Puntuale Esclusivo al Momento della Timbratura
                </h3>
                <p className="text-[#6B635B] dark:text-[#B8B0A6]">
                  Se il terminale QR aziendale ha la verifica geografica attiva, la posizione GPS
                  viene letta in modo istantaneo e singolo esclusivamente nell’istante in cui il
                  lavoratore avvia volontariamente la scansione QR per confermare Entrata o Uscita,
                  al solo fine di attestare la presenza presso la sede autorizzata (geofencing) e
                  prevenire simulazioni GPS (Mock GPS).
                </p>
              </section>

              <section className="space-y-1.5">
                <h3 className="font-bold text-[#2D251F] dark:text-[#F5F3EE]">
                  3. Trasparenza e Dati Registrati
                </h3>
                <p className="text-[#6B635B] dark:text-[#B8B0A6]">
                  Ogni timbratura mostra chiaramente al lavoratore l’esito della verifica sede e la
                  distanza rilevata. L’accesso alla fotocamera (per scansione QR) e alla posizione
                  può essere revocato in ogni momento dalle impostazioni del browser o del sistema
                  operativo.
                </p>
              </section>
            </div>
          )}

          {activeTab === 'cookies' && (
            <div className="space-y-3.5">
              <section className="space-y-1.5">
                <h3 className="font-bold text-[#2D251F] dark:text-[#F5F3EE]">
                  1. Cookie Tecnici e Archiviazione Locale (LocalStorage / Cache PWA)
                </h3>
                <p className="text-[#6B635B] dark:text-[#B8B0A6]">
                  PresenzeQR utilizza esclusivamente cookie tecnici strettamente necessari
                  all’autenticazione sicura (Supabase Auth) e chiavi di archiviazione locale
                  (LocalStorage / Cache Service Worker PWA) per:
                </p>
                <ul className="list-disc list-inside space-y-1 text-[#6B635B] dark:text-[#B8B0A6]">
                  <li>mantenere la sessione di accesso e lo stato di verifica 2FA;</li>
                  <li>memorizzare la preferenza tema Chiaro / Scuro e consenso cookie;</li>
                  <li>accodare in sicurezza le timbrature offline fino al ritorno della rete;</li>
                  <li>collegare opzionalmente lo sblocco biometrico locale del dispositivo.</li>
                </ul>
              </section>

              <section className="space-y-1.5">
                <h3 className="font-bold text-[#2D251F] dark:text-[#F5F3EE]">
                  2. Assenza di Cookie di Profilazione o Marketing
                </h3>
                <p className="text-[#6B635B] dark:text-[#B8B0A6]">
                  Questa applicazione non installa cookie pubblicitari, tracker di terze parti o
                  strumenti di profilazione comportamentale.
                </p>
              </section>

              <section className="bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-bold text-[#2D251F] dark:text-[#F5F3EE] text-xs sm:text-sm">
                      3. Gestione e Revoca del Consenso Cookie (GDPR)
                    </h3>
                    <p className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">
                      {currentConsent
                        ? `Ultimo salvataggio: ${new Date(currentConsent.acceptedAtIso).toLocaleString('it-IT')} (${
                            currentConsent.mode === 'all'
                              ? 'Tutti accettati'
                              : currentConsent.mode === 'essential'
                                ? 'Solo essenziali'
                                : 'Scelta personalizzata'
                          })`
                        : 'Nessuna preferenza salvata finora (attivi solo i cookie tecnici necessari).'}
                    </p>
                  </div>
                </div>

                <div className="space-y-2 text-xs">
                  <label className="flex items-center justify-between gap-3 bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl px-3 py-2.5">
                    <div>
                      <div className="font-semibold text-[#2D251F] dark:text-[#F5F3EE]">
                        Cookie Tecnici Necessari
                      </div>
                      <div className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">
                        Autenticazione, sicurezza 2FA e coda offline (obbligatori)
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked
                      disabled
                      className="w-4 h-4 rounded accent-[#2D251F]"
                    />
                  </label>

                  <label className="flex items-center justify-between gap-3 bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl px-3 py-2.5 cursor-pointer">
                    <div>
                      <div className="font-semibold text-[#2D251F] dark:text-[#F5F3EE]">
                        Preferenze &amp; Diagnostica Locale
                      </div>
                      <div className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">
                        Salvataggio impostazioni tema e diagnostica interfaccia
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={analyticsCookies}
                      onChange={(e) => {
                        setAnalyticsCookies(e.target.checked);
                        setSavedNotice('');
                      }}
                      className="w-4 h-4 rounded accent-[#D63F34]"
                    />
                  </label>

                  <label className="flex items-center justify-between gap-3 bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl px-3 py-2.5 cursor-pointer">
                    <div>
                      <div className="font-semibold text-[#2D251F] dark:text-[#F5F3EE]">
                        Marketing &amp; Comunicazioni Facoltative
                      </div>
                      <div className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">
                        Nessun tracker pubblicitario esterno attivo
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={marketingCookies}
                      onChange={(e) => {
                        setMarketingCookies(e.target.checked);
                        setSavedNotice('');
                      }}
                      className="w-4 h-4 rounded accent-[#D63F34]"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      const updated = saveStoredCookieConsent({
                        analyticsCookies: false,
                        marketingCookies: false,
                        mode: 'essential',
                      });
                      setAnalyticsCookies(false);
                      setMarketingCookies(false);
                      setCurrentConsent(updated);
                      setSavedNotice('Consensi facoltativi revocati: attivi solo cookie essenziali.');
                      onConsentUpdated?.(updated);
                    }}
                    className="min-h-[38px] px-3 py-1.5 text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE] bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl hover:bg-[#ECECE9] dark:hover:bg-[#332D27] transition-colors"
                  >
                    Revoca facoltativi
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const updated = saveStoredCookieConsent({
                        analyticsCookies,
                        marketingCookies,
                      });
                      setCurrentConsent(updated);
                      setSavedNotice('Preferenze cookie aggiornate e salvate.');
                      onConsentUpdated?.(updated);
                    }}
                    className="min-h-[38px] px-3.5 py-1.5 text-xs font-semibold text-white bg-[#2D251F] dark:bg-[#D63F34] rounded-xl hover:opacity-90 transition-opacity"
                  >
                    Salva Preferenze Cookie
                  </button>
                </div>

                {savedNotice && (
                  <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>{savedNotice}</span>
                  </div>
                )}
              </section>
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-[#E4E2DD] dark:border-[#332D27] bg-[#F7F7F5] dark:bg-[#141210] flex items-center justify-end">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-5 py-2 text-xs font-semibold text-white bg-[#2D251F] dark:bg-[#D63F34] rounded-xl hover:opacity-90 transition-opacity"
          >
            Chiudi Informativa
          </button>
        </div>
      </div>
    </div>
  );
}
