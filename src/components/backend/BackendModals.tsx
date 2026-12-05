import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  KeyRound,
  Mail,
  PauseCircle,
  PlayCircle,
  Save,
  ShieldAlert,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import type { Employee, Terminal } from '../../types';
import { contractTypeLabel, formatDateIT } from '../../utils/calculations';
import { getCountdownVisualState, TOTP_PERIOD_SECONDS } from '../../utils/totp';
import { QrCodeDisplay } from '../QrCodeDisplay';
import type { ConfirmTrashAction, QrBrandFormState } from './types';

interface ResetPasswordModalProps {
  employee: Employee;
  resetMustChangePassword: boolean;
  setResetMustChangePassword: (v: boolean) => void;
  savingResetModal: boolean;
  sendingResetModalEmail: boolean;
  resetModalError: string;
  resetModalNotice: string;
  resetUnauthorizedDomain: boolean;
  copiedResetHost: boolean;
  onCopyHost: () => void;
  onSaveFlag: () => void;
  onSendResetEmail: () => void;
  onClose: () => void;
}

export function ResetPasswordModal({
  employee,
  resetMustChangePassword,
  setResetMustChangePassword,
  savingResetModal,
  sendingResetModalEmail,
  resetModalError,
  resetModalNotice,
  resetUnauthorizedDomain,
  copiedResetHost,
  onCopyHost,
  onSaveFlag,
  onSendResetEmail,
  onClose,
}: ResetPasswordModalProps) {
  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/65 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl max-w-lg w-full overflow-hidden flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] flex items-center justify-between">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 flex items-center justify-center shrink-0">
              <KeyRound className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-semibold text-slate-900 dark:text-[#F5F3EE] truncate">
                Resetta Password — {employee.firstName} {employee.lastName}
              </h3>
              <p className="text-xs text-slate-500 dark:text-[#B8B0A6] truncate">
                {employee.email}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-[#F5F3EE]"
            aria-label="Chiudi finestra reset password"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {resetModalError && (
            <div className="text-xs text-red-900 dark:text-red-200 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-xl p-3 font-medium">
              {resetModalError}
            </div>
          )}

          {resetModalNotice && (
            <div className="text-xs text-emerald-900 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl p-3 font-medium leading-relaxed">
              {resetModalNotice}
            </div>
          )}

          {resetUnauthorizedDomain && typeof window !== 'undefined' && (
            <div className="bg-amber-50 dark:bg-amber-950/35 border border-amber-300 dark:border-amber-700/60 rounded-xl p-3.5 space-y-2.5 text-xs text-amber-950 dark:text-amber-100">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="font-bold">
                    Autorizza questo dominio per il ritorno automatico all’app
                  </div>
                  <p className="text-[11px] leading-relaxed text-amber-900 dark:text-amber-200">
                    Copia questo hostname e aggiungilo in Firebase Console → Authentication → Settings → Authorized domains:
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-between gap-2 bg-white dark:bg-[#26221E] border border-amber-200 dark:border-amber-800 rounded-lg px-2.5 py-1.5">
                <code className="text-[11px] font-mono truncate select-all text-[#2D251F] dark:text-[#F5F3EE]">
                  {window.location.hostname}
                </code>
                <button
                  type="button"
                  onClick={onCopyHost}
                  className="px-2 py-1 text-[11px] font-semibold bg-amber-100 dark:bg-amber-900/60 text-amber-950 dark:text-amber-100 rounded-md inline-flex items-center gap-1 shrink-0"
                >
                  {copiedResetHost ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  {copiedResetHost ? 'Copiato' : 'Copia'}
                </button>
              </div>
              <a
                href="https://console.firebase.google.com/project/gen-lang-client-0213779749/authentication/settings"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold bg-[#2D251F] dark:bg-[#E6A100] text-white dark:text-[#1D1A17] rounded-lg hover:opacity-90"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Apri Firebase Auth Settings
              </a>
            </div>
          )}

          <div className="bg-slate-50 dark:bg-[#26221E] border border-slate-200 dark:border-[#332D27] rounded-xl p-4 space-y-3">
            <label className="flex items-start gap-2.5 text-xs text-slate-800 dark:text-[#F5F3EE] cursor-pointer">
              <input
                type="checkbox"
                checked={resetMustChangePassword}
                onChange={(e) => setResetMustChangePassword(e.target.checked)}
                className="mt-0.5 w-4 h-4 rounded border-slate-300 dark:border-[#332D27] text-blue-700"
              />
              <span>
                <strong className="block font-semibold">
                  Richiedi cambio password al prossimo accesso in app
                </strong>
                <span className="text-[11px] text-slate-600 dark:text-[#B8B0A6]">
                  Quando entra nell’app, il dipendente dovrà scegliere subito una nuova password personale.
                </span>
              </span>
            </label>
            <div className="flex justify-end">
              <button
                type="button"
                disabled={savingResetModal}
                onClick={onSaveFlag}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                {savingResetModal ? 'Salvataggio...' : 'Salva Impostazione'}
              </button>
            </div>
          </div>

          <div className="bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/50 rounded-xl p-4 space-y-3">
            <div className="space-y-1">
              <h4 className="text-xs font-semibold text-slate-900 dark:text-[#F5F3EE]">
                Invia Link di Reset Password via Email
              </h4>
              <p className="text-[11px] text-slate-600 dark:text-[#B8B0A6] leading-relaxed">
                Invia un’email a <strong>{employee.email}</strong> con il link per reimpostare la password e tornare subito a PresenzeQR.
              </p>
            </div>
            <button
              type="button"
              disabled={sendingResetModalEmail}
              onClick={onSendResetEmail}
              className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-[#2D251F] dark:text-[#1D1A17] bg-[#E6A100] rounded-lg hover:bg-[#CF8E00] disabled:opacity-50 transition-colors"
            >
              <Mail className="w-4 h-4" />
              {sendingResetModalEmail
                ? 'Invio email in corso...'
                : 'Invia Email Reset Password'}
            </button>
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-[#332D27] flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-slate-700 dark:text-[#F5F3EE] bg-white dark:bg-[#26221E] border border-slate-200 dark:border-[#332D27] rounded-lg hover:bg-slate-50 dark:hover:bg-[#332D27]"
          >
            Chiudi
          </button>
        </div>
      </div>
    </div>
  );
}

interface ConfirmDeleteEmployeeModalProps {
  employee: Employee;
  currentUserEmail: string;
  deletingEmp: boolean;
  suspendingEmpId: string | null;
  onToggleSuspend: (emp: Employee, nextStatus: 'suspended' | 'active') => void;
  onConfirmDelete: () => void;
  onClose: () => void;
}

export function ConfirmDeleteEmployeeModal({
  employee,
  currentUserEmail,
  deletingEmp,
  suspendingEmpId,
  onToggleSuspend,
  onConfirmDelete,
  onClose,
}: ConfirmDeleteEmployeeModalProps) {
  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-2xl max-w-lg w-full overflow-hidden shadow-2xl">
        <div className="p-6 space-y-4">
          <div className="flex items-start gap-4">
            <div
              className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 ${
                employee.status === 'suspended'
                  ? 'bg-red-100 dark:bg-red-950/50 text-red-700 dark:text-red-400'
                  : 'bg-amber-100 dark:bg-amber-950/50 text-amber-700 dark:text-amber-400'
              }`}
            >
              {employee.status === 'suspended' ? (
                <Trash2 className="w-6 h-6" />
              ) : (
                <AlertTriangle className="w-6 h-6" />
              )}
            </div>
            <div className="space-y-1 min-w-0 flex-1">
              <h3 className="text-base font-bold text-slate-900 dark:text-[#F5F3EE]">
                {employee.status === 'suspended'
                  ? 'Conferma eliminazione definitiva'
                  : 'Sospensione o eliminazione dipendente'}
              </h3>
              <p className="text-sm font-semibold text-slate-800 dark:text-[#F5F3EE]">
                {employee.firstName} {employee.lastName}{' '}
                <span className="font-mono text-xs text-slate-500 dark:text-[#B8B0A6] font-normal">
                  ({employee.badgeCode})
                </span>
              </p>
              <p className="text-xs text-slate-500 dark:text-[#B8B0A6] truncate">
                {employee.email} · Reparto {employee.department}
              </p>
            </div>
          </div>

          <div className="bg-slate-50 dark:bg-[#26221E] border border-slate-200 dark:border-[#332D27] rounded-xl p-3 text-xs flex items-center justify-between">
            <span className="text-slate-600 dark:text-[#B8B0A6] font-medium">
              Stato contrattuale attuale:
            </span>
            {employee.status === 'active' ? (
              <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 px-2.5 py-0.5 rounded-full border border-emerald-200 dark:border-emerald-800/50">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Attivo (abilitato a timbrare)
              </span>
            ) : employee.status === 'suspended' ? (
              <span className="inline-flex items-center gap-1 font-semibold text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 px-2.5 py-0.5 rounded-full border border-red-200 dark:border-red-800/50">
                <PauseCircle className="w-3.5 h-3.5" />
                Sospeso (bloccato)
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 font-semibold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 px-2.5 py-0.5 rounded-full border border-amber-200 dark:border-amber-800/50">
                <Clock className="w-3.5 h-3.5" />
                In attesa di approvazione
              </span>
            )}
          </div>

          {employee.status === 'active' ? (
            <div className="text-xs text-slate-600 dark:text-[#B8B0A6] leading-relaxed bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/70 dark:border-amber-800/50 rounded-xl p-3.5 space-y-1.5">
              <div className="font-semibold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                <PauseCircle className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" />
                Consiglio: puoi sospenderlo prima di eliminarlo
              </div>
              <p>
                Se <strong>sospendi</strong> il dipendente, il suo accesso e le timbrature QR vengono immediatamente bloccate, ma manterrai salvato lo storico dei turni e dei dati contrattuali.
              </p>
              <p className="text-slate-500 dark:text-[#8E867D]">
                Se invece confermi l&apos;<strong>eliminazione definitiva</strong>, l&apos;anagrafica e il contratto verranno rimossi per sempre.
              </p>
            </div>
          ) : (
            <div className="text-xs text-slate-600 dark:text-[#B8B0A6] leading-relaxed bg-red-50/70 dark:bg-red-950/30 border border-red-200/70 dark:border-red-800/50 rounded-xl p-3.5 space-y-1">
              <div className="font-semibold text-red-900 dark:text-red-200">
                Attenzione: operazione irreversibile
              </div>
              <p>
                L’eliminazione cancellerà definitivamente il record anagrafico e contrattuale di{' '}
                <strong>
                  {employee.firstName} {employee.lastName}
                </strong>{' '}
                dal database.
              </p>
            </div>
          )}

          {employee.email.trim().toLowerCase() === currentUserEmail.trim().toLowerCase() && (
            <div className="text-xs text-blue-900 dark:text-blue-200 bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800/50 rounded-xl p-3 flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 text-blue-700 dark:text-blue-400 shrink-0 mt-0.5" />
              <div>
                <strong>Nota sull&apos;account amministratore:</strong> Questo profilo dipendente corrisponde alla tua email. Il tuo accesso e privilegi Superadmin rimarranno garantiti, ma il profilo badge da dipendente associato verrà eliminato.
              </div>
            </div>
          )}
        </div>

        <div className="px-6 py-4 bg-slate-50 dark:bg-[#26221E] border-t border-slate-200 dark:border-[#332D27] flex flex-wrap items-center justify-between gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-slate-700 dark:text-[#F5F3EE] bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-lg hover:bg-slate-100 dark:hover:bg-[#332D27] transition-colors"
          >
            Annulla
          </button>

          <div className="flex flex-wrap items-center gap-2">
            {employee.status === 'active' && (
              <button
                type="button"
                disabled={deletingEmp || suspendingEmpId === employee.id}
                onClick={() => onToggleSuspend(employee, 'suspended')}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-amber-900 bg-amber-100 hover:bg-amber-200 border border-amber-300 rounded-lg transition-colors disabled:opacity-50"
              >
                <PauseCircle className="w-4 h-4" />
                {suspendingEmpId === employee.id
                  ? 'Sospensione...'
                  : 'Sospendi Dipendente'}
              </button>
            )}

            {employee.status === 'suspended' && (
              <button
                type="button"
                disabled={deletingEmp || suspendingEmpId === employee.id}
                onClick={() => onToggleSuspend(employee, 'active')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-emerald-800 bg-emerald-100 hover:bg-emerald-200 border border-emerald-300 rounded-lg transition-colors disabled:opacity-50"
              >
                <PlayCircle className="w-4 h-4" />
                {suspendingEmpId === employee.id ? 'Attivazione...' : 'Riattiva'}
              </button>
            )}

            <button
              type="button"
              disabled={deletingEmp}
              onClick={onConfirmDelete}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg transition-colors disabled:opacity-50"
            >
              <Trash2 className="w-4 h-4" />
              {deletingEmp ? 'Eliminazione...' : 'Elimina Definitivamente'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

interface ConfirmDeleteTerminalModalProps {
  terminal: Terminal;
  deletingTerm: boolean;
  onConfirmDelete: () => void;
  onClose: () => void;
}

export function ConfirmDeleteTerminalModal({
  terminal,
  deletingTerm,
  onConfirmDelete,
  onClose,
}: ConfirmDeleteTerminalModalProps) {
  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-2xl max-w-md w-full overflow-hidden shadow-2xl">
        <div className="p-6 space-y-3">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-xl bg-red-100 dark:bg-red-950/50 text-red-700 dark:text-red-400 flex items-center justify-center shrink-0">
              <Trash2 className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-[#F5F3EE]">
                Eliminare il terminale QR?
              </h3>
              <p className="text-xs text-slate-600 dark:text-[#B8B0A6] mt-1">
                Stai per eliminare <strong>{terminal.name}</strong> ({terminal.location}). I QR esposti su questo terminale non saranno più validi per la timbratura.
              </p>
            </div>
          </div>
        </div>
        <div className="px-6 py-4 bg-slate-50 dark:bg-[#26221E] border-t border-slate-200 dark:border-[#332D27] flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-slate-700 dark:text-[#F5F3EE] bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-lg"
          >
            Annulla
          </button>
          <button
            type="button"
            disabled={deletingTerm}
            onClick={onConfirmDelete}
            className="px-4 py-2 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg disabled:opacity-50"
          >
            {deletingTerm ? 'Eliminazione...' : 'Elimina Terminale'}
          </button>
        </div>
      </div>
    </div>
  );
}

interface ConfirmTrashActionModalProps {
  action: ConfirmTrashAction;
  trashedLogsCount: number;
  trashedReportsCount: number;
  executing: boolean;
  onExecute: () => void;
  onClose: () => void;
}

export function ConfirmTrashActionModal({
  action,
  trashedLogsCount,
  trashedReportsCount,
  executing,
  onExecute,
  onClose,
}: ConfirmTrashActionModalProps) {
  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-2xl max-w-md w-full overflow-hidden shadow-2xl">
        <div className="p-6 space-y-3">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-xl bg-red-100 dark:bg-red-950/50 text-red-700 dark:text-red-400 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div className="space-y-1.5">
              <h3 className="text-base font-bold text-slate-900 dark:text-[#F5F3EE]">
                {action.kind === 'empty_trash'
                  ? 'Svuotare definitivamente il Cestino?'
                  : action.kind === 'delete_selected'
                    ? `Eliminare definitivamente ${
                        action.logIds.length + action.reportIds.length
                      } element${
                        action.logIds.length + action.reportIds.length === 1
                          ? 'o selezionato'
                          : 'i selezionati'
                      }?`
                    : action.kind === 'log'
                      ? 'Eliminare definitivamente questa timbratura?'
                      : 'Eliminare definitivamente questo report?'}
              </h3>
              <p className="text-xs text-slate-600 dark:text-[#B8B0A6] leading-relaxed">
                {action.kind === 'empty_trash' ? (
                  <>
                    Verranno eliminati in modo irreversibile{' '}
                    <strong>{trashedLogsCount} timbrature</strong> e{' '}
                    <strong>{trashedReportsCount} report</strong> presenti nel cestino. Vuoi procedere comunque?
                  </>
                ) : action.kind === 'delete_selected' ? (
                  <>
                    Verranno eliminati definitivamente dal database{' '}
                    {action.logIds.length > 0 && (
                      <strong>
                        {action.logIds.length} timbratur
                        {action.logIds.length === 1 ? 'a' : 'e'}
                      </strong>
                    )}
                    {action.logIds.length > 0 && action.reportIds.length > 0 && ' e '}
                    {action.reportIds.length > 0 && (
                      <strong>{action.reportIds.length} report</strong>
                    )}
                    . Gli altri elementi non selezionati resteranno nel cestino.
                  </>
                ) : action.kind === 'log' ? (
                  <>
                    La timbratura di <strong>{action.log.employeeName}</strong> del{' '}
                    <strong>{formatDateIT(action.log.date)}</strong> verrà cancellata per sempre e non potrà più essere ripristinata.
                  </>
                ) : (
                  <>
                    Il report <strong>&ldquo;{action.report.title}&rdquo;</strong> verrà cancellato per sempre dal database e non potrà più essere ripristinato.
                  </>
                )}
              </p>
            </div>
          </div>
        </div>
        <div className="px-6 py-4 bg-slate-50 dark:bg-[#26221E] border-t border-slate-200 dark:border-[#332D27] flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={executing}
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-slate-700 dark:text-[#F5F3EE] bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-lg"
          >
            Annulla
          </button>
          <button
            type="button"
            disabled={executing}
            onClick={onExecute}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg disabled:opacity-50"
          >
            <Trash2 className="w-3.5 h-3.5" />
            {executing
              ? 'Eliminazione...'
              : action.kind === 'empty_trash'
                ? 'Conferma Svuota Cestino'
                : action.kind === 'delete_selected'
                  ? 'Conferma Cancella Selezionati'
                  : 'Elimina per sempre'}
          </button>
        </div>
      </div>
    </div>
  );
}

interface KioskDisplayModalProps {
  terminal: Terminal;
  qrBrandForm: QrBrandFormState;
  liveTotp?: { code: string; remainingSeconds: number };
  totpCheckEnabled: boolean;
  gpsRandomCodeEnabled: boolean;
  onTogglePrintCode: (term: Terminal, nextPrintCodeUnderQr: boolean) => void;
  onClose: () => void;
}

export function KioskDisplayModal({
  terminal,
  qrBrandForm,
  liveTotp,
  totpCheckEnabled,
  gpsRandomCodeEnabled,
  onTogglePrintCode,
  onClose,
}: KioskDisplayModalProps) {
  const remSec = liveTotp ? liveTotp.remainingSeconds : TOTP_PERIOD_SECONDS;
  const ratio = Math.max(0, Math.min(1, remSec / TOTP_PERIOD_SECONDS));
  const visual = getCountdownVisualState(remSec);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/80 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-2xl max-w-lg w-full overflow-hidden shadow-2xl">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-[#F5F3EE]">
              Display Sede — {terminal.name}
            </h3>
            <p className="text-xs text-slate-500 dark:text-[#B8B0A6]">
              {terminal.location}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-[#F5F3EE]"
            aria-label="Chiudi display sede"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-6 space-y-5 flex flex-col items-center">
          <QrCodeDisplay
            terminal={terminal}
            companyName={qrBrandForm.companyName}
            logoDataUrl={qrBrandForm.logoDataUrl}
            tagline={qrBrandForm.qrTagline}
            theme={qrBrandForm.qrTheme}
            centerLogo={qrBrandForm.qrCenterLogo}
            size={210}
            onTogglePrintCode={onTogglePrintCode}
          />

          <div className="w-full rounded-2xl bg-slate-900 dark:bg-[#26221E] text-white p-5 text-center space-y-3">
            <div className="text-xs font-semibold uppercase tracking-wider text-amber-400">
              Codice di Verifica a 6 Cifre (Valido {TOTP_PERIOD_SECONDS} secondi)
            </div>
            <div
              draggable={false}
              onCopy={(e) => e.preventDefault()}
              onCut={(e) => e.preventDefault()}
              onContextMenu={(e) => e.preventDefault()}
              onDragStart={(e) => e.preventDefault()}
              className="font-mono text-4xl sm:text-5xl font-bold tracking-[0.3em] tabular-nums text-white select-none cursor-default"
            >
              {liveTotp ? liveTotp.code : '------'}
            </div>
            <div className="w-full h-2.5 bg-slate-700 rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full transition-transform duration-500 ${visual.barColorClass}`}
                style={{
                  transform: `scaleX(${ratio})`,
                  transformOrigin: 'left',
                }}
              />
            </div>
            <div className="text-xs text-slate-300 tabular-nums">
              <span className={`font-semibold ${visual.textColorClass}`}>
                {visual.label}
              </span>
              {' · '}
              Aggiornamento automatico tra{' '}
              <strong className="text-white">{remSec}s</strong>
            </div>
            <div className="text-[11px] text-slate-400">
              {totpCheckEnabled
                ? 'Codice anti-copia: va letto e digitato manualmente al momento della timbratura.'
                : gpsRandomCodeEnabled
                  ? 'Display Sede disattivato: sull’app dipendenti viene generato un codice random automatico dopo verifica GPS + QR.'
                  : 'Controllo numerico a 6 cifre attualmente disattivato in Impostazioni & Regole.'}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

interface ViewEmployeeModalProps {
  employee: Employee;
  onClose: () => void;
}

export function ViewEmployeeModal({ employee, onClose }: ViewEmployeeModalProps) {
  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl max-w-xl w-full max-h-[90vh] overflow-hidden flex flex-col shadow-2xl">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <UserCheck className="w-5 h-5 text-blue-600 dark:text-blue-400" />
            <h3 className="text-base font-semibold text-slate-900 dark:text-[#F5F3EE]">
              Scheda Anagrafica &amp; Contratto — {employee.firstName} {employee.lastName}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-6 overflow-y-auto space-y-4 text-sm">
          <div className="grid grid-cols-2 gap-4 bg-slate-50 dark:bg-[#26221E] p-4 rounded-xl border border-slate-200 dark:border-[#332D27]">
            <div>
              <span className="text-xs text-slate-500 dark:text-[#B8B0A6] block">
                Nome e Cognome
              </span>
              <span className="font-bold text-slate-900 dark:text-[#F5F3EE]">
                {employee.firstName} {employee.lastName}
              </span>
            </div>
            <div>
              <span className="text-xs text-slate-500 dark:text-[#B8B0A6] block">
                Matricola / Badge
              </span>
              <span className="font-mono font-semibold text-blue-600 dark:text-blue-400">
                {employee.badgeCode}
              </span>
            </div>
            <div>
              <span className="text-xs text-slate-500 dark:text-[#B8B0A6] block">
                Email Aziendale / Login
              </span>
              <span className="font-mono text-slate-800 dark:text-[#F5F3EE]">
                {employee.email}
              </span>
            </div>
            <div>
              <span className="text-xs text-slate-500 dark:text-[#B8B0A6] block">
                Reparto
              </span>
              <span className="text-slate-800 dark:text-[#F5F3EE]">
                {employee.department}
              </span>
            </div>
          </div>

          <div className="space-y-2">
            <h4 className="text-xs font-semibold text-slate-900 dark:text-[#F5F3EE] uppercase tracking-wider">
              Indirizzo e Recapiti Personali
            </h4>
            <div className="grid grid-cols-2 gap-3 p-3 bg-slate-50 dark:bg-[#26221E] rounded-xl border border-slate-200 dark:border-[#332D27]">
              <div className="col-span-2">
                <span className="text-xs text-slate-500 dark:text-[#B8B0A6] block">
                  Indirizzo Residenza
                </span>
                <span className="text-slate-800 dark:text-[#F5F3EE]">
                  {employee.street
                    ? `${employee.street}${employee.streetNumber ? `, ${employee.streetNumber}` : ''}`
                    : '—'}
                  {employee.postalCode || employee.city || employee.province
                    ? ` — ${employee.postalCode || ''} ${employee.city || ''} (${employee.province || ''})`
                    : ''}
                </span>
              </div>
              <div>
                <span className="text-xs text-slate-500 dark:text-[#B8B0A6] block">
                  Email Personale
                </span>
                <span className="text-slate-800 dark:text-[#F5F3EE]">
                  {employee.personalEmail || '—'}
                </span>
              </div>
              <div>
                <span className="text-xs text-slate-500 dark:text-[#B8B0A6] block">
                  Cellulare / Telefono
                </span>
                <span className="text-slate-800 dark:text-[#F5F3EE]">
                  {employee.mobile || '—'}
                </span>
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <h4 className="text-xs font-semibold text-slate-900 dark:text-[#F5F3EE] uppercase tracking-wider">
              Dati Contrattuali
            </h4>
            <div className="grid grid-cols-2 gap-3 p-3 bg-slate-50 dark:bg-[#26221E] rounded-xl border border-slate-200 dark:border-[#332D27]">
              <div>
                <span className="text-xs text-slate-500 dark:text-[#B8B0A6] block">
                  Tipologia Contratto
                </span>
                <span className="font-medium text-slate-900 dark:text-[#F5F3EE]">
                  {contractTypeLabel(employee.contractType)}
                </span>
              </div>
              <div>
                <span className="text-xs text-slate-500 dark:text-[#B8B0A6] block">
                  CCNL e Livello
                </span>
                <span className="font-medium text-slate-900 dark:text-[#F5F3EE]">
                  {employee.ccnlLevel}
                </span>
              </div>
              <div>
                <span className="text-xs text-slate-500 dark:text-[#B8B0A6] block">
                  Orario e Giorni
                </span>
                <span className="font-mono text-slate-800 dark:text-[#F5F3EE]">
                  {employee.weeklyHours}h / settimana ({employee.workDaysPerWeek} gg)
                </span>
              </div>
              <div>
                <span className="text-xs text-slate-500 dark:text-[#B8B0A6] block">
                  Data Assunzione
                </span>
                <span className="font-mono text-slate-800 dark:text-[#F5F3EE]">
                  {formatDateIT(employee.hireDate)}
                </span>
              </div>
            </div>
          </div>
        </div>
        <div className="px-5 py-3 border-t border-slate-200 dark:border-[#332D27] flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-slate-700 dark:text-[#F5F3EE] bg-slate-100 dark:bg-[#26221E] hover:bg-slate-200 dark:hover:bg-[#332D27] rounded-lg transition-colors"
          >
            Chiudi
          </button>
        </div>
      </div>
    </div>
  );
}
