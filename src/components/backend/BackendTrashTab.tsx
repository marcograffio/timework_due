import { AlertTriangle, RotateCcw, Trash2 } from 'lucide-react';
import type { AttendanceLog, SavedReport } from '../../types';
import { formatDateIT, formatTimeIT } from '../../utils/calculations';
import type { ConfirmTrashAction } from './types';

interface BackendTrashTabProps {
  trashedLogs: AttendanceLog[];
  trashedReports: SavedReport[];
  totalTrashCount: number;
  validSelectedTrashLogIds: string[];
  validSelectedTrashReportIds: string[];
  totalSelectedTrashCount: number;
  onClearSelections: () => void;
  onConfirmTrashAction: (action: ConfirmTrashAction) => void;
  onToggleAllTrashLogs: () => void;
  onToggleTrashLogSelection: (logId: string) => void;
  onRestoreLog: (logId: string) => void;
  onToggleAllTrashReports: () => void;
  onToggleTrashReportSelection: (reportId: string) => void;
  onRestoreReport: (report: SavedReport) => void;
}

export function BackendTrashTab({
  trashedLogs,
  trashedReports,
  totalTrashCount,
  validSelectedTrashLogIds,
  validSelectedTrashReportIds,
  totalSelectedTrashCount,
  onClearSelections,
  onConfirmTrashAction,
  onToggleAllTrashLogs,
  onToggleTrashLogSelection,
  onRestoreLog,
  onToggleAllTrashReports,
  onToggleTrashReportSelection,
  onRestoreReport,
}: BackendTrashTabProps) {
  return (
    <div className="space-y-6">
      <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 rounded-xl p-4 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-3">
        <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <div className="font-semibold">Cestino di Protezione Dati Aziendali</div>
          <p>
            Timbrature e report eliminati dalle schermate operative restano salvati qui nel database. Puoi{' '}
            <strong>ripristinarli</strong> in qualsiasi momento oppure selezionare con le caselle solo gli elementi da eliminare definitivamente.
          </p>
        </div>
      </div>

      {totalTrashCount > 0 && (
        <div className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="font-semibold text-slate-900 dark:text-[#F5F3EE]">
              {totalSelectedTrashCount === 0
                ? 'Seleziona i flag delle righe da eliminare'
                : `${totalSelectedTrashCount} element${
                    totalSelectedTrashCount === 1 ? 'o selezionato' : 'i selezionati'
                  }`}
            </span>
            {totalSelectedTrashCount > 0 && (
              <button
                type="button"
                onClick={onClearSelections}
                className="font-semibold text-slate-600 dark:text-[#B8B0A6] hover:underline"
              >
                Deseleziona tutto
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={totalSelectedTrashCount === 0}
              onClick={() =>
                onConfirmTrashAction({
                  kind: 'delete_selected',
                  logIds: validSelectedTrashLogIds,
                  reportIds: validSelectedTrashReportIds,
                })
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#D63F34] hover:bg-[#b53228] rounded-lg disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Cancella i selezionati ({totalSelectedTrashCount})
            </button>
          </div>
        </div>
      )}

      {/* Trashed Attendance Logs */}
      <section className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-[#F5F3EE]">
              Timbrature nel Cestino
            </h2>
            {validSelectedTrashLogIds.length > 0 && (
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800/50">
                {validSelectedTrashLogIds.length} selezionat
                {validSelectedTrashLogIds.length === 1 ? 'a' : 'e'}
              </span>
            )}
          </div>
          <span className="text-xs font-mono text-slate-500 dark:text-[#B8B0A6] tabular-nums">
            {trashedLogs.length} elementi
          </span>
        </div>
        {trashedLogs.length === 0 ? (
          <p className="p-6 text-center text-xs text-slate-500 dark:text-[#B8B0A6]">
            Nessuna timbratura nel cestino.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-[#332D27] text-xs font-medium text-slate-500 dark:text-[#B8B0A6] bg-slate-50/70 dark:bg-[#26221E]">
                  <th className="py-2.5 pl-4 pr-2 w-10">
                    <input
                      type="checkbox"
                      aria-label="Seleziona tutte le timbrature nel cestino"
                      checked={
                        trashedLogs.length > 0 &&
                        trashedLogs.every((l) => validSelectedTrashLogIds.includes(l.id))
                      }
                      onChange={onToggleAllTrashLogs}
                      className="w-4 h-4 rounded border-slate-300 dark:border-[#4A4239] text-[#D63F34] focus:ring-[#D63F34] cursor-pointer"
                    />
                  </th>
                  <th className="py-2.5 px-4">Data / Ora</th>
                  <th className="py-2.5 px-4">Dipendente</th>
                  <th className="py-2.5 px-4">Tipo</th>
                  <th className="py-2.5 px-4">Terminale</th>
                  <th className="py-2.5 px-4">Spostata nel Cestino</th>
                  <th className="py-2.5 px-4 text-right">Azioni</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#332D27] text-xs">
                {trashedLogs.map((log) => {
                  const isChecked = validSelectedTrashLogIds.includes(log.id);
                  return (
                    <tr
                      key={log.id}
                      className={
                        isChecked
                          ? 'bg-red-50/50 dark:bg-red-950/20 hover:bg-red-50/80 dark:hover:bg-red-950/30'
                          : 'hover:bg-slate-50/70 dark:hover:bg-[#26221E]/60'
                      }
                    >
                      <td className="py-2.5 pl-4 pr-2 w-10">
                        <input
                          type="checkbox"
                          aria-label={`Seleziona timbratura di ${log.employeeName} del ${formatDateIT(
                            log.date
                          )}`}
                          checked={isChecked}
                          onChange={() => onToggleTrashLogSelection(log.id)}
                          className="w-4 h-4 rounded border-slate-300 dark:border-[#4A4239] text-[#D63F34] focus:ring-[#D63F34] cursor-pointer"
                        />
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-800 dark:text-[#F5F3EE] whitespace-nowrap">
                        {formatDateIT(log.date)} · {formatTimeIT(log.timestampMs)}
                      </td>
                      <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-[#F5F3EE]">
                        {log.employeeName} ({log.badgeCode})
                      </td>
                      <td className="py-2.5 px-4 font-semibold text-slate-700 dark:text-[#B8B0A6]">
                        {log.type === 'IN' ? 'ENTRATA' : 'USCITA'}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 dark:text-[#B8B0A6]">
                        {log.terminalName}
                      </td>
                      <td className="py-2.5 px-4 text-slate-500 dark:text-[#B8B0A6]">
                        {log.deletedBy || 'Admin'}
                        {log.deletedAtMs ? ` · ${formatTimeIT(log.deletedAtMs)}` : ''}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onRestoreLog(log.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 border border-emerald-200 dark:border-emerald-800/50 rounded-md"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            Ripristina
                          </button>
                          <button
                            type="button"
                            onClick={() => onConfirmTrashAction({ kind: 'log', log })}
                            className="inline-flex items-center gap-1 px-2.5 py-1 font-semibold text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 hover:bg-red-100 border border-red-200 dark:border-red-800/50 rounded-md"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Elimina definitivamente
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Trashed Saved Reports */}
      <section className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-[#F5F3EE]">
              Report nel Cestino
            </h2>
            {validSelectedTrashReportIds.length > 0 && (
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800/50">
                {validSelectedTrashReportIds.length} selezionat
                {validSelectedTrashReportIds.length === 1 ? 'o' : 'i'}
              </span>
            )}
          </div>
          <span className="text-xs font-mono text-slate-500 dark:text-[#B8B0A6] tabular-nums">
            {trashedReports.length} elementi
          </span>
        </div>
        {trashedReports.length === 0 ? (
          <p className="p-6 text-center text-xs text-slate-500 dark:text-[#B8B0A6]">
            Nessun report nel cestino.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-[#332D27] text-xs font-medium text-slate-500 dark:text-[#B8B0A6] bg-slate-50/70 dark:bg-[#26221E]">
                  <th className="py-2.5 pl-4 pr-2 w-10">
                    <input
                      type="checkbox"
                      aria-label="Seleziona tutti i report nel cestino"
                      checked={
                        trashedReports.length > 0 &&
                        trashedReports.every((r) => validSelectedTrashReportIds.includes(r.id))
                      }
                      onChange={onToggleAllTrashReports}
                      className="w-4 h-4 rounded border-slate-300 dark:border-[#4A4239] text-[#D63F34] focus:ring-[#D63F34] cursor-pointer"
                    />
                  </th>
                  <th className="py-2.5 px-4">Titolo Report</th>
                  <th className="py-2.5 px-4">Periodo</th>
                  <th className="py-2.5 px-4">Formato</th>
                  <th className="py-2.5 px-4">Eliminato da</th>
                  <th className="py-2.5 px-4 text-right">Azioni</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#332D27] text-xs">
                {trashedReports.map((rep) => {
                  const isChecked = validSelectedTrashReportIds.includes(rep.id);
                  return (
                    <tr
                      key={rep.id}
                      className={
                        isChecked
                          ? 'bg-red-50/50 dark:bg-red-950/20 hover:bg-red-50/80 dark:hover:bg-red-950/30'
                          : 'hover:bg-slate-50/70 dark:hover:bg-[#26221E]/60'
                      }
                    >
                      <td className="py-2.5 pl-4 pr-2 w-10">
                        <input
                          type="checkbox"
                          aria-label={`Seleziona report ${rep.title}`}
                          checked={isChecked}
                          onChange={() => onToggleTrashReportSelection(rep.id)}
                          className="w-4 h-4 rounded border-slate-300 dark:border-[#4A4239] text-[#D63F34] focus:ring-[#D63F34] cursor-pointer"
                        />
                      </td>
                      <td className="py-2.5 px-4 font-semibold text-slate-900 dark:text-[#F5F3EE]">
                        {rep.title}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-700 dark:text-[#B8B0A6]">
                        {formatDateIT(rep.startDate)} → {formatDateIT(rep.endDate)}
                      </td>
                      <td className="py-2.5 px-4 font-mono uppercase text-slate-700 dark:text-[#E6A100]">
                        {rep.format}
                      </td>
                      <td className="py-2.5 px-4 text-slate-500 dark:text-[#B8B0A6]">
                        {rep.deletedBy || 'Admin'}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onRestoreReport(rep)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 border border-emerald-200 dark:border-emerald-800/50 rounded-md"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            Ripristina
                          </button>
                          <button
                            type="button"
                            onClick={() => onConfirmTrashAction({ kind: 'report', report: rep })}
                            className="inline-flex items-center gap-1 px-2.5 py-1 font-semibold text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 hover:bg-red-100 border border-red-200 dark:border-red-800/50 rounded-md"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Elimina definitivamente
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
