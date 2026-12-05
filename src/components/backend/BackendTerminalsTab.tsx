import type { ChangeEvent, Dispatch, FormEvent, SetStateAction } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Image as ImageIcon,
  KeyRound,
  MapPin,
  Maximize2,
  Palette,
  Trash2,
  Upload,
} from 'lucide-react';
import type { Terminal } from '../../types';
import { DEFAULT_GEOFENCE_METERS } from '../../utils/geo';
import { getCountdownVisualState, TOTP_PERIOD_SECONDS } from '../../utils/totp';
import { QrCodeDisplay } from '../QrCodeDisplay';
import type { QrBrandFormState } from './types';

interface BackendTerminalsTabProps {
  terminals: Terminal[];
  qrBrandForm: QrBrandFormState;
  setQrBrandForm: Dispatch<SetStateAction<QrBrandFormState>>;
  savingQrBrand: boolean;
  qrBrandSaved: boolean;
  logoUploadError: string;
  totpByTerminal: Record<string, { code: string; remainingSeconds: number }>;
  totpCheckEnabled: boolean;
  gpsRandomCodeEnabled: boolean;
  copiedTermSecretId: string | null;
  onSaveQrBrand: (e: FormEvent) => void;
  onLogoFileChange: (e: ChangeEvent<HTMLInputElement>) => void;
  onDeleteTerminal: (term: Terminal) => void;
  onToggleTerminalPrintCode: (term: Terminal, nextPrintCodeUnderQr: boolean) => void;
  onOpenKioskTerminal: (term: Terminal) => void;
  onEditTerminal: (term: Terminal) => void;
  onCopyTerminalCode: (secret: string, keyId: string) => void;
  onToggleTerminalActive: (term: Terminal) => void;
}

export function BackendTerminalsTab({
  terminals,
  qrBrandForm,
  setQrBrandForm,
  savingQrBrand,
  qrBrandSaved,
  logoUploadError,
  totpByTerminal,
  totpCheckEnabled,
  gpsRandomCodeEnabled,
  copiedTermSecretId,
  onSaveQrBrand,
  onLogoFileChange,
  onDeleteTerminal,
  onToggleTerminalPrintCode,
  onOpenKioskTerminal,
  onEditTerminal,
  onCopyTerminalCode,
  onToggleTerminalActive,
}: BackendTerminalsTabProps) {
  return (
    <div className="space-y-6">
      {/* Customizer Studio for Unified Company HD QR */}
      <form
        onSubmit={onSaveQrBrand}
        className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl p-5 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 dark:border-[#332D27] pb-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-[#F5F3EE]">
              QR Code Unico HD — Personalizzazione Azienda &amp; Logo
            </h2>
            <p className="text-xs text-slate-500 dark:text-[#B8B0A6] mt-0.5">
              Ogni terminale genera <strong>un unico QR Code ad alta definizione</strong> valido per tutti i dipendenti: inquadrandolo si registrano sia l’Entrata sia l’Uscita.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {qrBrandSaved && (
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                Salvato correttamente
              </span>
            )}
            <button
              type="submit"
              disabled={savingQrBrand}
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-[#D63F34] rounded-lg hover:bg-slate-800 dark:hover:bg-[#b53228] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {savingQrBrand ? 'Salvataggio...' : 'Salva Personalizzazione'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
          <div className="md:col-span-4 space-y-3">
            <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6]">
              Logo Aziendale (PNG, JPG o WebP)
            </label>
            <div className="flex items-center gap-3">
              <div className="w-16 h-16 rounded-xl border border-slate-200 dark:border-[#332D27] bg-slate-50 dark:bg-[#26221E] flex items-center justify-center overflow-hidden shrink-0">
                {qrBrandForm.logoDataUrl ? (
                  <img
                    src={qrBrandForm.logoDataUrl}
                    alt="Anteprima logo azienda"
                    className="w-full h-full object-contain p-1.5"
                  />
                ) : (
                  <ImageIcon className="w-6 h-6 text-slate-400" />
                )}
              </div>
              <div className="flex flex-col gap-1.5">
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-[#F5F3EE] bg-white dark:bg-[#26221E] border border-slate-200 dark:border-[#332D27] rounded-lg hover:bg-slate-50 dark:hover:bg-[#332D27] cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  {qrBrandForm.logoDataUrl ? 'Cambia logo' : 'Carica logo'}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={onLogoFileChange}
                    className="hidden"
                  />
                </label>
                {qrBrandForm.logoDataUrl && (
                  <button
                    type="button"
                    onClick={() =>
                      setQrBrandForm((prev) => ({ ...prev, logoDataUrl: '' }))
                    }
                    className="text-left text-[11px] font-medium text-red-700 dark:text-red-400 hover:underline"
                  >
                    Rimuovi logo
                  </button>
                )}
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-[#B8B0A6] cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={qrBrandForm.qrCenterLogo}
                onChange={(e) =>
                  setQrBrandForm((prev) => ({
                    ...prev,
                    qrCenterLogo: e.target.checked,
                  }))
                }
                className="rounded border-slate-300 text-slate-900 focus:ring-slate-900"
              />
              Inserisci logo anche al centro del QR Code
            </label>
            {logoUploadError && (
              <p className="text-xs text-red-700 dark:text-red-400">{logoUploadError}</p>
            )}
          </div>

          <div className="md:col-span-5 space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                Nome Azienda sul Cartello
              </label>
              <input
                type="text"
                required
                maxLength={120}
                value={qrBrandForm.companyName}
                onChange={(e) =>
                  setQrBrandForm((prev) => ({
                    ...prev,
                    companyName: e.target.value,
                  }))
                }
                placeholder="Es. Studio Rossi S.r.l."
                className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                Messaggio / Istruzione sul Cartello
              </label>
              <input
                type="text"
                maxLength={120}
                value={qrBrandForm.qrTagline}
                onChange={(e) =>
                  setQrBrandForm((prev) => ({
                    ...prev,
                    qrTagline: e.target.value,
                  }))
                }
                placeholder="Es. Inquadra all'ingresso e all'uscita"
                className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15"
              />
            </div>
          </div>

          <div className="md:col-span-3 space-y-2">
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-[#B8B0A6]">
              <Palette className="w-3.5 h-3.5" />
              Stile Cartello HD
            </label>
            <div className="grid grid-cols-1 gap-1.5">
              {(
                [
                  { id: 'bauhaus', label: 'Bauhaus (Ocra & Rosso)' },
                  { id: 'classic', label: 'Classico (Blu & Ardesia)' },
                  { id: 'emerald', label: 'Smeraldo (Verde & Oro)' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() =>
                    setQrBrandForm((prev) => ({ ...prev, qrTheme: opt.id }))
                  }
                  className={`px-3 py-2 text-left text-xs font-medium rounded-lg border transition-colors ${
                    qrBrandForm.qrTheme === opt.id
                      ? 'bg-slate-900 dark:bg-[#D63F34] text-white border-slate-900 dark:border-[#D63F34]'
                      : 'bg-white dark:bg-[#26221E] text-slate-700 dark:text-[#B8B0A6] border-slate-200 dark:border-[#332D27] hover:bg-slate-50 dark:hover:bg-[#332D27]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </form>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
        {terminals.length === 0 ? (
          <div className="col-span-full bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl p-8 text-center space-y-2">
            <p className="text-sm font-medium text-slate-700 dark:text-[#F5F3EE]">
              Nessun terminale QR configurato
            </p>
            <p className="text-xs text-slate-500 dark:text-[#B8B0A6]">
              Crea un terminale QR per generare il codice da stampare ed esporre all’ingresso aziendale.
            </p>
          </div>
        ) : (
          terminals.map((term) => (
            <div
              key={term.id}
              className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl p-5 flex flex-col justify-between gap-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-[#F5F3EE]">
                    {term.name}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-[#B8B0A6] mt-0.5">
                    {term.location} ·{' '}
                    <span
                      className={
                        term.active
                          ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                          : 'text-red-700 dark:text-red-400 font-medium'
                      }
                    >
                      {term.active ? 'Attivo' : 'Disattivato'}
                    </span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onDeleteTerminal(term)}
                  className="p-1.5 text-slate-400 hover:text-red-700 dark:hover:text-red-400 rounded-lg"
                  aria-label={`Elimina ${term.name}`}
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>

              <QrCodeDisplay
                terminal={term}
                companyName={qrBrandForm.companyName}
                logoDataUrl={qrBrandForm.logoDataUrl}
                tagline={qrBrandForm.qrTagline}
                theme={qrBrandForm.qrTheme}
                centerLogo={qrBrandForm.qrCenterLogo}
                size={180}
                onTogglePrintCode={onToggleTerminalPrintCode}
              />

              {/* Live 6-digit TOTP Code Box */}
              {(() => {
                const liveTotp = totpByTerminal[term.id];
                const remSec = liveTotp ? liveTotp.remainingSeconds : TOTP_PERIOD_SECONDS;
                const ratio = Math.max(0, Math.min(1, remSec / TOTP_PERIOD_SECONDS));
                const visual = getCountdownVisualState(remSec);
                return (
                  <div className="rounded-xl bg-slate-900 dark:bg-[#26221E] text-white p-3.5 space-y-2 border border-slate-800 dark:border-[#332D27]">
                    <div className="flex items-center justify-between text-[11px] text-slate-300">
                      <span className="inline-flex items-center gap-1 font-semibold">
                        <KeyRound className="w-3.5 h-3.5 text-amber-400" />
                        Codice Verifica 6 Cifre ({TOTP_PERIOD_SECONDS}s)
                      </span>
                      <span
                        className={`font-mono tabular-nums font-semibold ${visual.textColorClass}`}
                      >
                        {visual.label} · {remSec}s
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span
                        draggable={false}
                        onCopy={(e) => e.preventDefault()}
                        onCut={(e) => e.preventDefault()}
                        onContextMenu={(e) => e.preventDefault()}
                        onDragStart={(e) => e.preventDefault()}
                        className="font-mono text-2xl font-bold tracking-[0.28em] tabular-nums text-white select-none cursor-default"
                      >
                        {liveTotp ? liveTotp.code : '------'}
                      </span>
                      <button
                        type="button"
                        onClick={() => onOpenKioskTerminal(term)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-slate-900 bg-amber-400 hover:bg-amber-300 rounded-lg whitespace-nowrap shrink-0"
                      >
                        <Maximize2 className="w-3 h-3" />
                        Display Sede
                      </button>
                    </div>
                    <div className="w-full h-2 bg-slate-700 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-transform duration-500 ${visual.barColorClass}`}
                        style={{
                          transform: `scaleX(${ratio})`,
                          transformOrigin: 'left',
                        }}
                      />
                    </div>
                    {!totpCheckEnabled && (
                      <div className="text-[11px] text-amber-300/90 font-medium pt-0.5">
                        {gpsRandomCodeEnabled
                          ? 'Display Sede disattivato · Attivo codice random automatico su app via GPS + QR'
                          : 'Controllo numerico Display Sede disattivato in Impostazioni & Regole'}
                      </div>
                    )}
                  </div>
                );
              })()}

              <div className="text-xs text-slate-600 dark:text-[#B8B0A6] flex items-center justify-between gap-2 bg-slate-50 dark:bg-[#26221E] border border-slate-200 dark:border-[#332D27] rounded-lg px-3 py-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <MapPin
                    className={`w-3.5 h-3.5 shrink-0 ${
                      term.geoEnabled
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-slate-400'
                    }`}
                  />
                  <span className="truncate">
                    {term.geoEnabled
                      ? `Geofence · raggio ${term.radiusMeters ?? DEFAULT_GEOFENCE_METERS} m`
                      : 'Anti-fake GPS attivo (senza raggio)'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => onEditTerminal(term)}
                  className="font-medium text-blue-700 dark:text-[#E6A100] hover:underline whitespace-nowrap shrink-0"
                >
                  Modifica / GPS
                </button>
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-[#332D27] flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="font-mono text-slate-600 dark:text-[#B8B0A6] truncate">
                    Codice:{' '}
                    <strong className="text-slate-900 dark:text-[#F5F3EE]">
                      {term.qrSecret}
                    </strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => onCopyTerminalCode(term.qrSecret, term.id)}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-medium text-slate-600 dark:text-[#B8B0A6] hover:text-slate-900 dark:hover:text-[#F5F3EE] bg-slate-100 dark:bg-[#26221E] rounded shrink-0"
                    title="Copia codice terminale"
                  >
                    {copiedTermSecretId === term.id ? (
                      <Check className="w-3 h-3 text-emerald-600" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => onToggleTerminalActive(term)}
                  className="font-medium text-blue-700 dark:text-[#E6A100] hover:underline whitespace-nowrap shrink-0"
                >
                  {term.active ? 'Disattiva' : 'Attiva'}
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
