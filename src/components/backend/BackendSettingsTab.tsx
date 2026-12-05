import type { Dispatch, FormEvent, SetStateAction } from 'react';
import { CheckCircle2 } from 'lucide-react';
import type { CompanyTenant } from '../../types';
import { formatDateIT } from '../../utils/calculations';
import {
  COMPANY_CONTROL_CLASS,
  COMPANY_LABEL_CLASS,
  CompanyAddressAndContactsFields,
} from '../CompanyProfileFormFields';
import type { CompanySettingsFormState } from './types';

interface BackendSettingsTabProps {
  settingsForm: CompanySettingsFormState;
  setSettingsForm: Dispatch<SetStateAction<CompanySettingsFormState>>;
  companyTenant: CompanyTenant | null;
  savingSettings: boolean;
  saved: boolean;
  onSubmit: (e: FormEvent) => void;
}

export function BackendSettingsTab({
  settingsForm,
  setSettingsForm,
  companyTenant,
  savingSettings,
  saved,
  onSubmit,
}: BackendSettingsTabProps) {
  return (
    <form onSubmit={onSubmit} className="max-w-3xl space-y-6">
      {/* Card 1: Dati Aziendali e Anagrafica */}
      <section className="bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[#2D251F] dark:text-[#F5F3EE]">
              Dati Aziendali e Anagrafica
            </h2>
            <p className="text-xs text-[#6B635B] dark:text-[#B8B0A6] mt-0.5">
              Denominazione legale, nome brand per i QR Code, partita IVA, sede operativa/legale e recapiti dell’azienda.
            </p>
          </div>
          {companyTenant && (
            <div className="text-right text-[11px] text-[#6B635B] dark:text-[#B8B0A6] bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-lg px-3 py-1.5">
              <div>
                Admin:{' '}
                <strong className="text-[#2D251F] dark:text-[#F5F3EE]">
                  {companyTenant.adminEmail}
                </strong>
              </div>
              <div>
                Scadenza:{' '}
                <span className="font-mono">{formatDateIT(companyTenant.endDate)}</span>
              </div>
            </div>
          )}
        </div>

        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
            <div>
              <label className={COMPANY_LABEL_CLASS}>
                Ragione Sociale (Denominazione Legale)
              </label>
              <input
                type="text"
                required
                maxLength={120}
                value={settingsForm.ragioneSociale}
                onChange={(e) =>
                  setSettingsForm({
                    ...settingsForm,
                    ragioneSociale: e.target.value,
                  })
                }
                placeholder="Es. Alfa Industrie S.r.l."
                className={COMPANY_CONTROL_CLASS}
              />
              <p className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6] mt-1">
                Nome fiscale completo dell’azienda.
              </p>
            </div>
            <div>
              <label className={COMPANY_LABEL_CLASS}>
                Nome Azienda / Brand (per QR Code)
              </label>
              <input
                type="text"
                required
                maxLength={120}
                value={settingsForm.companyName}
                onChange={(e) =>
                  setSettingsForm({
                    ...settingsForm,
                    companyName: e.target.value,
                  })
                }
                placeholder="Es. Alfa Industrie"
                className={COMPANY_CONTROL_CLASS}
              />
              <p className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6] mt-1">
                Nome mostrato sui QR Code e sul badge.
              </p>
            </div>
          </div>

          <div>
            <label className={COMPANY_LABEL_CLASS}>Partita IVA / Codice Fiscale</label>
            <input
              type="text"
              maxLength={40}
              value={settingsForm.vatNumber}
              onChange={(e) =>
                setSettingsForm({
                  ...settingsForm,
                  vatNumber: e.target.value,
                })
              }
              placeholder="IT12345678901"
              className={`${COMPANY_CONTROL_CLASS} font-mono`}
            />
          </div>

          <CompanyAddressAndContactsFields
            value={settingsForm}
            onChange={setSettingsForm}
          />
        </div>
      </section>

      {/* Card 2: Regole Operative App & Sicurezza */}
      <section className="bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl p-6 space-y-5">
        <div>
          <h2 className="text-base font-semibold text-[#2D251F] dark:text-[#F5F3EE]">
            Regole Operative App &amp; Sicurezza
          </h2>
          <p className="text-xs text-[#6B635B] dark:text-[#B8B0A6] mt-0.5">
            Attiva o disattiva le regole su ritardi, codici di verifica QR/GPS, richieste ferie/ROL da app e QR dinamico con Lettore Sede.
          </p>
        </div>

        <div className="space-y-4">
          {/* 1. Penalità Ritardi in Entrata */}
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="block text-xs font-semibold text-slate-900 dark:text-[#F5F3EE]">
                  Penalità Ritardi in Entrata (Opzionale)
                </span>
                <p className="text-xs text-slate-500 dark:text-[#B8B0A6] mt-0.5">
                  Se disattivato, nessuna trattenuta o voce relativa ai ritardi verrà mostrata nell’app dipendenti o nei report.
                </p>
              </div>
              <label className="inline-flex items-center gap-2 cursor-pointer shrink-0 select-none">
                <input
                  type="checkbox"
                  checked={settingsForm.latePenaltyEnabled}
                  onChange={(e) =>
                    setSettingsForm({
                      ...settingsForm,
                      latePenaltyEnabled: e.target.checked,
                    })
                  }
                  className="w-4 h-4 rounded border-slate-300 text-red-600 focus:ring-red-600"
                />
                <span className="text-xs font-semibold text-slate-800 dark:text-[#F5F3EE]">
                  {settingsForm.latePenaltyEnabled ? 'Attivo' : 'Disattivato'}
                </span>
              </label>
            </div>

            {settingsForm.latePenaltyEnabled && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/40 rounded-xl p-4">
                <div>
                  <label className="block text-xs font-medium text-slate-800 dark:text-[#F5F3EE] mb-1">
                    Orario ingresso previsto
                  </label>
                  <input
                    type="time"
                    required
                    value={settingsForm.workStartTime}
                    onChange={(e) =>
                      setSettingsForm({
                        ...settingsForm,
                        workStartTime: e.target.value,
                      })
                    }
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-lg"
                  />
                  <p className="text-[11px] text-slate-500 dark:text-[#B8B0A6] mt-1">
                    Chi timbra l’entrata dopo quest’orario (salvo tolleranza/turno individuale) subisce la detrazione.
                  </p>
                </div>

                <div>
                  <span className="block text-xs font-medium text-slate-800 dark:text-[#F5F3EE] mb-1">
                    Minuti scalati per ritardo
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    {([15, 30] as const).map((mins) => (
                      <button
                        key={mins}
                        type="button"
                        onClick={() =>
                          setSettingsForm({
                            ...settingsForm,
                            latePenaltyMinutes: mins,
                          })
                        }
                        className={`min-h-[40px] px-3 py-2 text-xs font-semibold rounded-lg border transition-colors ${
                          settingsForm.latePenaltyMinutes === mins
                            ? 'bg-slate-900 dark:bg-[#D63F34] text-white border-slate-900 dark:border-[#D63F34]'
                            : 'bg-white dark:bg-[#26221E] text-slate-700 dark:text-[#B8B0A6] border-slate-200 dark:border-[#332D27]'
                        }`}
                      >
                        -{mins} minuti
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* 2. Controllo Codice Display Sede */}
          <div className="pt-4 border-t border-slate-100 dark:border-[#332D27]">
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="block text-xs font-semibold text-slate-900 dark:text-[#F5F3EE]">
                  Controllo Codice Display Sede (Tablet / Monitor Aziendale a 6 Cifre)
                </span>
                <p className="text-xs text-slate-500 dark:text-[#B8B0A6] mt-0.5">
                  Attivalo solo se hai tablet o monitor accesi in zona timbratura: il dipendente dovrà digitare il codice rotativo mostrato sullo schermo aziendale. Se disattivato, non servono monitor in sede.
                </p>
              </div>
              <label className="inline-flex items-center gap-2 cursor-pointer shrink-0 select-none">
                <input
                  type="checkbox"
                  checked={settingsForm.totpCheckEnabled}
                  onChange={(e) =>
                    setSettingsForm({
                      ...settingsForm,
                      totpCheckEnabled: e.target.checked,
                    })
                  }
                  className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                />
                <span className="text-xs font-semibold text-slate-800 dark:text-[#F5F3EE]">
                  {settingsForm.totpCheckEnabled ? 'Attivato' : 'Disattivato'}
                </span>
              </label>
            </div>
          </div>

          {/* 3. Codice Random Automatico su App dopo Verifica GPS + QR */}
          <div className="pt-4 border-t border-slate-100 dark:border-[#332D27]">
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="block text-xs font-semibold text-slate-900 dark:text-[#F5F3EE]">
                  Codice Random Automatico su App dopo Verifica GPS + QR
                </span>
                <p className="text-xs text-slate-500 dark:text-[#B8B0A6] mt-0.5">
                  Quando il Display Sede è disattivato, l’app genera un codice random a 6 cifre sul terminale dell’utente da inserire per confermare la presenza in loco: il codice viene prodotto{' '}
                  <strong className="text-slate-700 dark:text-[#F5F3EE]">
                    solo se vengono rilevati entrambi
                  </strong>{' '}
                  — scansione del QR Code e presenza fisica reale tramite GPS.
                </p>
                {settingsForm.totpCheckEnabled && (
                  <p className="text-[11px] text-amber-700 dark:text-[#F8D477] mt-1 font-medium">
                    Nota: finché il Controllo Display Sede è attivo, ha priorità sul codice random automatico.
                  </p>
                )}
              </div>
              <label className="inline-flex items-center gap-2 cursor-pointer shrink-0 select-none">
                <input
                  type="checkbox"
                  checked={settingsForm.gpsRandomCodeEnabled}
                  onChange={(e) =>
                    setSettingsForm({
                      ...settingsForm,
                      gpsRandomCodeEnabled: e.target.checked,
                    })
                  }
                  className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                />
                <span className="text-xs font-semibold text-slate-800 dark:text-[#F5F3EE]">
                  {settingsForm.gpsRandomCodeEnabled ? 'Attivato' : 'Disattivato'}
                </span>
              </label>
            </div>
          </div>

          {/* 4. Richieste Ferie, Permessi ROL e Assenze da App Dipendenti */}
          <div className="pt-4 border-t border-slate-100 dark:border-[#332D27]">
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="block text-xs font-semibold text-slate-900 dark:text-[#F5F3EE]">
                  Richieste Ferie, Permessi ROL e Assenze da App Dipendenti
                </span>
                <p className="text-xs text-slate-500 dark:text-[#B8B0A6] mt-0.5">
                  Consente ai dipendenti di visualizzare la sezione “Richieste” sull’app mobile/web e inviare domande di ferie, permessi ROL o malattia. Se disattivato, il tasto e la sezione richieste vengono nascosti ai dipendenti e le assenze si gestiscono solo dal backend aziendale.
                </p>
              </div>
              <label className="inline-flex items-center gap-2 cursor-pointer shrink-0 select-none">
                <input
                  type="checkbox"
                  checked={settingsForm.leaveRequestsEnabled}
                  onChange={(e) =>
                    setSettingsForm({
                      ...settingsForm,
                      leaveRequestsEnabled: e.target.checked,
                    })
                  }
                  className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                />
                <span className="text-xs font-semibold text-slate-800 dark:text-[#F5F3EE]">
                  {settingsForm.leaveRequestsEnabled ? 'Attivato' : 'Disattivato'}
                </span>
              </label>
            </div>
          </div>

          {/* 5. Lettore Sede & QR Dinamico Dipendente */}
          <div className="pt-4 border-t border-slate-100 dark:border-[#332D27]">
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="block text-xs font-semibold text-slate-900 dark:text-[#F5F3EE]">
                  Lettore Sede &amp; QR Dinamico Dipendente (Anti-Clonazione)
                </span>
                <p className="text-xs text-slate-500 dark:text-[#B8B0A6] mt-0.5">
                  Abilita nell’app dipendenti il QR code dinamico rotativo ogni 30s da mostrare al Lettore Sede aziendale (disponibile nella sezione Terminali QR) per timbrare senza foto o clonazioni cartacee.
                </p>
              </div>
              <label className="inline-flex items-center gap-2 cursor-pointer shrink-0 select-none">
                <input
                  type="checkbox"
                  checked={settingsForm.dynamicQrReaderEnabled}
                  onChange={(e) =>
                    setSettingsForm({
                      ...settingsForm,
                      dynamicQrReaderEnabled: e.target.checked,
                    })
                  }
                  className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                />
                <span className="text-xs font-semibold text-slate-800 dark:text-[#F5F3EE]">
                  {settingsForm.dynamicQrReaderEnabled ? 'Attivato' : 'Disattivato'}
                </span>
              </label>
            </div>
          </div>
        </div>

        <div className="pt-3 border-t border-slate-100 dark:border-[#332D27] flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={savingSettings}
            className="px-5 py-2.5 text-sm font-semibold text-white bg-slate-900 dark:bg-[#D63F34] rounded-lg hover:bg-slate-800 dark:hover:bg-[#b53228] disabled:opacity-50 transition-colors"
          >
            {savingSettings ? 'Salvataggio...' : 'Salva Impostazioni & Regole'}
          </button>
          {saved && (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              Salvato correttamente
            </span>
          )}
        </div>
      </section>
    </form>
  );
}
