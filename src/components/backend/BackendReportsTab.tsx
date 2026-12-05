import {
  AlertTriangle,
  Archive,
  Calendar,
  CalendarDays,
  Clock,
  Download,
  FileSpreadsheet,
  FileText,
  Save,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type {
  CompanySettings,
  DailyPayrollRow,
  Employee,
  EmployeePeriodSummary,
  LeaveRequest,
  ReportFormatType,
  SavedReport,
  Terminal,
  WorkSession,
} from '../../types';
import {
  countCalendarDays,
  formatDateIT,
  formatHours,
  formatMinutesAsHHMM,
  formatTimeIT,
  getMonthBounds,
  getPreviousMonthBounds,
  getPreviousWeekBounds,
  getWeekBounds,
  validationStatusLabel,
} from '../../utils/calculations';
import {
  exportReportCSV,
  exportReportExcel,
  exportReportPDF,
  exportSavedReportAs,
} from '../../utils/exports';
import { type AdminTab, isForgottenCloseNote } from './types';

interface BackendReportsTabProps {
  company: CompanySettings;
  employees: Employee[];
  terminals: Terminal[];
  departments: string[];
  reportStart: string;
  setReportStart: (val: string) => void;
  reportEnd: string;
  setReportEnd: (val: string) => void;
  reportEmpId: string;
  setReportEmpId: (val: string) => void;
  reportTerminalId: string;
  setReportTerminalId: (val: string) => void;
  reportDept: string;
  setReportDept: (val: string) => void;
  reportSummaries: EmployeePeriodSummary[];
  reportSessions: WorkSession[];
  reportLeaves: LeaveRequest[];
  reportPayrollRows: DailyPayrollRow[];
  cleanReportPayrollRows: DailyPayrollRow[];
  unresolvedReportAnomalies: DailyPayrollRow[];
  activeReports: SavedReport[];
  trashedReports: SavedReport[];
  savingReport: boolean;
  resolvingLogKey: string | null;
  onNavigateTab: (tab: AdminTab) => void;
  onSaveReportSnapshot: (
    format: ReportFormatType,
    customTitle?: string,
    silent?: boolean
  ) => void;
  onMoveReportToTrash: (report: SavedReport) => void;
  onApproveLogs: (logIds: string[], rowKey?: string) => void;
  onCompleteExitForRow: (row: DailyPayrollRow) => void;
  onLinkLeaveForRow: (row: DailyPayrollRow) => void;
}

export function BackendReportsTab({
  company,
  employees,
  terminals,
  departments,
  reportStart,
  setReportStart,
  reportEnd,
  setReportEnd,
  reportEmpId,
  setReportEmpId,
  reportTerminalId,
  setReportTerminalId,
  reportDept,
  setReportDept,
  reportSummaries,
  reportSessions,
  reportLeaves,
  reportPayrollRows,
  cleanReportPayrollRows,
  unresolvedReportAnomalies,
  activeReports,
  trashedReports,
  savingReport,
  resolvingLogKey,
  onNavigateTab,
  onSaveReportSnapshot,
  onMoveReportToTrash,
  onApproveLogs,
  onCompleteExitForRow,
  onLinkLeaveForRow,
}: BackendReportsTabProps) {
  const currentWeek = getWeekBounds();
  const previousWeek = getPreviousWeekBounds();
  const currentMonth = getMonthBounds();
  const previousMonth = getPreviousMonthBounds();

  const isCurrentWeek = reportStart === currentWeek.start && reportEnd === currentWeek.end;
  const isPreviousWeek = reportStart === previousWeek.start && reportEnd === previousWeek.end;
  const isCurrentMonth = reportStart === currentMonth.start && reportEnd === currentMonth.end;
  const isPreviousMonth = reportStart === previousMonth.start && reportEnd === previousMonth.end;
  const daysSelected = countCalendarDays(reportStart, reportEnd);

  return (
    <div className="space-y-6">
      {/* Filter & Export Bar */}
      <section className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl p-5 space-y-4">
        {/* Quick Period Selector for Weekly and Monthly Reports */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pb-3 border-b border-slate-200 dark:border-[#332D27]">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-[#F5F3EE]">
            <CalendarDays className="w-4 h-4 text-[#D63F34]" />
            <span>Filtro Rapido Periodo:</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setReportStart(currentWeek.start);
                setReportEnd(currentWeek.end);
              }}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-all cursor-pointer ${
                isCurrentWeek
                  ? 'bg-[#2D251F] text-white dark:bg-[#E6A100] dark:text-[#2D251F] border-transparent shadow-xs'
                  : 'bg-white dark:bg-[#26221E] text-slate-700 dark:text-[#B8B0A6] border-slate-200 dark:border-[#332D27] hover:bg-slate-50 dark:hover:bg-[#332D27]'
              }`}
            >
              📅 Questa Settimana (Lun - Dom)
            </button>
            <button
              type="button"
              onClick={() => {
                setReportStart(previousWeek.start);
                setReportEnd(previousWeek.end);
              }}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-all cursor-pointer ${
                isPreviousWeek
                  ? 'bg-[#2D251F] text-white dark:bg-[#E6A100] dark:text-[#2D251F] border-transparent shadow-xs'
                  : 'bg-white dark:bg-[#26221E] text-slate-700 dark:text-[#B8B0A6] border-slate-200 dark:border-[#332D27] hover:bg-slate-50 dark:hover:bg-[#332D27]'
              }`}
            >
              📅 Settimana Scorsa
            </button>
            <button
              type="button"
              onClick={() => {
                setReportStart(currentMonth.start);
                setReportEnd(currentMonth.end);
              }}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-all cursor-pointer ${
                isCurrentMonth
                  ? 'bg-[#2D251F] text-white dark:bg-[#E6A100] dark:text-[#2D251F] border-transparent shadow-xs'
                  : 'bg-white dark:bg-[#26221E] text-slate-700 dark:text-[#B8B0A6] border-slate-200 dark:border-[#332D27] hover:bg-slate-50 dark:hover:bg-[#332D27]'
              }`}
            >
              🗓️ Questo Mese
            </button>
            <button
              type="button"
              onClick={() => {
                setReportStart(previousMonth.start);
                setReportEnd(previousMonth.end);
              }}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-all cursor-pointer ${
                isPreviousMonth
                  ? 'bg-[#2D251F] text-white dark:bg-[#E6A100] dark:text-[#2D251F] border-transparent shadow-xs'
                  : 'bg-white dark:bg-[#26221E] text-slate-700 dark:text-[#B8B0A6] border-slate-200 dark:border-[#332D27] hover:bg-slate-50 dark:hover:bg-[#332D27]'
              }`}
            >
              🗓️ Mese Scorso
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
              Data Inizio (Da)
            </label>
            <div className="relative">
              <input
                id="report-date-start"
                type="date"
                value={reportStart}
                onClick={(e) => (e.target as HTMLInputElement).showPicker?.()}
                onChange={(e) => setReportStart(e.target.value)}
                className="w-full pl-3 pr-9 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700 cursor-pointer"
              />
              <button
                type="button"
                onClick={() => {
                  const el = document.getElementById(
                    'report-date-start'
                  ) as HTMLInputElement | null;
                  el?.showPicker?.();
                  el?.focus();
                }}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-[#F5F3EE] p-1"
                title="Apri calendario data inizio"
                aria-label="Apri calendario data inizio"
              >
                <Calendar className="w-4 h-4 pointer-events-none" />
              </button>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
              Data Fine (A)
            </label>
            <div className="relative">
              <input
                id="report-date-end"
                type="date"
                value={reportEnd}
                onClick={(e) => (e.target as HTMLInputElement).showPicker?.()}
                onChange={(e) => setReportEnd(e.target.value)}
                className="w-full pl-3 pr-9 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700 cursor-pointer"
              />
              <button
                type="button"
                onClick={() => {
                  const el = document.getElementById(
                    'report-date-end'
                  ) as HTMLInputElement | null;
                  el?.showPicker?.();
                  el?.focus();
                }}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-[#F5F3EE] p-1"
                title="Apri calendario data fine"
                aria-label="Apri calendario data fine"
              >
                <Calendar className="w-4 h-4 pointer-events-none" />
              </button>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
              Dipendente
            </label>
            <select
              value={reportEmpId}
              onChange={(e) => setReportEmpId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] rounded-lg bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            >
              <option value="all">Tutti i dipendenti</option>
              {employees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.firstName} {e.lastName} ({e.badgeCode})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
              Sede / Terminale
            </label>
            <select
              value={reportTerminalId}
              onChange={(e) => setReportTerminalId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] rounded-lg bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            >
              <option value="all">Tutte le sedi</option>
              {terminals.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
              Reparto
            </label>
            <select
              value={reportDept}
              onChange={(e) => setReportDept(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] rounded-lg bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            >
              <option value="all">Tutti i reparti</option>
              {departments.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Selected Period Info Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 bg-[#F7F7F5] dark:bg-[#26221E] border border-slate-200 dark:border-[#332D27] rounded-xl text-xs">
          <div className="flex items-center gap-2 text-slate-700 dark:text-[#F5F3EE]">
            <Clock className="w-4 h-4 text-[#E6A100] shrink-0" />
            <span>
              Periodo selezionato:{' '}
              <strong className="font-mono font-semibold">
                {formatDateIT(reportStart)} → {formatDateIT(reportEnd)}
              </strong>{' '}
              ({daysSelected} {daysSelected === 1 ? 'giorno' : 'giorni'}
              {daysSelected === 7 ? ' · 1 Settimana' : ''})
            </span>
          </div>
          <div className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
            ✓ I report scaricati dividono automaticamente le ore per ciascun dipendente
          </div>
        </div>

        {/* Payroll Cleanliness Check Banner */}
        <div
          className={`rounded-xl border p-3.5 text-xs flex flex-wrap items-center justify-between gap-3 ${
            unresolvedReportAnomalies.length > 0
              ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800/50 text-amber-900 dark:text-amber-200'
              : 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/50 text-emerald-900 dark:text-emerald-200'
          }`}
        >
          <div className="space-y-0.5">
            <div className="font-semibold flex items-center gap-1.5">
              {unresolvedReportAnomalies.length > 0 ? (
                <>
                  <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" />
                  <span>
                    {unresolvedReportAnomalies.length} anomalie non risolte escluse automaticamente dal tracciato buste paga
                  </span>
                </>
              ) : (
                <>
                  <ShieldCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                  <span>
                    Tracciato buste paga pulito: nessuna anomalia aperta ({cleanReportPayrollRows.length} righe pronte per il consulente del lavoro)
                  </span>
                </>
              )}
            </div>
            <p className="text-[11px] opacity-90">
              Ogni report esportato o salvato viene archiviato automaticamente nel database e resta ripristinabile dal Cestino.
            </p>
          </div>
          {unresolvedReportAnomalies.length > 0 && (
            <button
              type="button"
              onClick={() => onNavigateTab('logs')}
              className="px-3 py-1.5 font-semibold text-amber-950 bg-amber-200 hover:bg-amber-300 rounded-lg shrink-0"
            >
              Risolvi anomalie →
            </button>
          )}
        </div>

        <div className="pt-3 border-t border-slate-200 dark:border-[#332D27] flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="text-xs text-slate-600 dark:text-[#B8B0A6]">
              Anteprima di{' '}
              <strong className="text-slate-900 dark:text-[#F5F3EE]">
                {reportSummaries.length}
              </strong>{' '}
              dipendenti ·{' '}
              <strong className="text-slate-900 dark:text-[#F5F3EE]">
                {cleanReportPayrollRows.length}
              </strong>{' '}
              giornate pulite buste paga ·{' '}
              <strong className="text-slate-900 dark:text-[#F5F3EE]">
                {reportSessions.length}
              </strong>{' '}
              sessioni
            </div>
            <p className="text-[11px] text-slate-500 dark:text-[#B8B0A6]">
              &ldquo;Salva Snapshot Report&rdquo; congela i totali e il riepilogo del periodo nell&apos;archivio sottostante per scaricarli in Excel, CSV o PDF in qualsiasi momento.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={savingReport}
              onClick={() => onSaveReportSnapshot('snapshot')}
              title="Congela questo report nell'archivio per poterlo riscaricare in Excel, CSV o PDF anche dopo eventuali modifiche"
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE] bg-[#E6A100]/20 dark:bg-[#E6A100]/15 border border-[#E6A100]/40 rounded-lg hover:bg-[#E6A100]/30 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Save className="w-4 h-4 text-[#B57D00] dark:text-[#E6A100]" />
              {savingReport ? 'Salvataggio...' : 'Salva Snapshot Report'}
            </button>
            <button
              type="button"
              onClick={() => {
                exportReportCSV(
                  reportSummaries,
                  reportSessions,
                  reportPayrollRows,
                  reportStart,
                  reportEnd
                );
                onSaveReportSnapshot('csv', undefined, true);
              }}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-[#F5F3EE] bg-white dark:bg-[#26221E] border border-slate-200 dark:border-[#332D27] rounded-lg hover:bg-slate-50 dark:hover:bg-[#332D27] transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-4 h-4" />
              Esporta CSV Buste Paga
            </button>
            <button
              type="button"
              onClick={() => {
                exportReportExcel(
                  reportSummaries,
                  reportSessions,
                  reportLeaves,
                  reportPayrollRows,
                  reportStart,
                  reportEnd
                );
                onSaveReportSnapshot('xlsx', undefined, true);
              }}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 transition-colors whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="w-4 h-4" />
              Esporta Excel (.xlsx)
            </button>
            <button
              type="button"
              onClick={() => {
                exportReportPDF(
                  company,
                  reportSummaries,
                  reportSessions,
                  reportLeaves,
                  reportStart,
                  reportEnd
                );
                onSaveReportSnapshot('pdf', undefined, true);
              }}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-[#D63F34] rounded-lg hover:bg-slate-800 dark:hover:bg-[#b53228] transition-colors whitespace-nowrap shrink-0"
            >
              <FileText className="w-4 h-4" />
              Esporta PDF
            </button>
          </div>
        </div>
      </section>

      {/* Saved Reports Archive */}
      <section className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Archive className="w-4 h-4 text-[#D63F34]" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-[#F5F3EE]">
                Archivio Report Salvati su Database
              </h2>
              <p className="text-xs text-slate-500 dark:text-[#B8B0A6] mt-0.5">
                Tutti i report esportati o salvati rimangono archiviati in formato pronto per il download in Excel, CSV o PDF; se rimossi finiscono nel Cestino.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-xs font-mono text-slate-500 dark:text-[#B8B0A6] tabular-nums">
              {activeReports.length} archiviati
            </span>
            {trashedReports.length > 0 && (
              <button
                type="button"
                onClick={() => onNavigateTab('trash')}
                className="text-xs font-semibold text-[#D63F34] hover:underline"
              >
                Cestino ({trashedReports.length}) →
              </button>
            )}
          </div>
        </div>
        {activeReports.length === 0 ? (
          <p className="p-6 text-center text-xs text-slate-500 dark:text-[#B8B0A6]">
            Nessun report ancora salvato. Esporta un CSV/Excel/PDF oppure clicca &ldquo;Salva Snapshot Report&rdquo;.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-[#332D27] text-xs font-medium text-slate-500 dark:text-[#B8B0A6] bg-slate-50/70 dark:bg-[#26221E]">
                  <th className="py-2.5 px-4">Titolo Report</th>
                  <th className="py-2.5 px-4">Periodo</th>
                  <th className="py-2.5 px-4">Origine</th>
                  <th className="py-2.5 px-4 text-right">Dipendenti / Ore</th>
                  <th className="py-2.5 px-4">Creato da</th>
                  <th className="py-2.5 px-4 text-right">Scarica / Azioni</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#332D27] text-xs">
                {activeReports.map((rep) => (
                  <tr
                    key={rep.id}
                    className="hover:bg-slate-50/70 dark:hover:bg-[#26221E]/60"
                  >
                    <td className="py-2.5 px-4 font-semibold text-slate-900 dark:text-[#F5F3EE]">
                      {rep.title}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-700 dark:text-[#B8B0A6] whitespace-nowrap">
                      {formatDateIT(rep.startDate)} → {formatDateIT(rep.endDate)}
                    </td>
                    <td className="py-2.5 px-4">
                      <span className="inline-block px-2 py-0.5 rounded-md font-mono font-semibold uppercase bg-slate-100 dark:bg-[#26221E] text-slate-700 dark:text-[#E6A100]">
                        {rep.format === 'snapshot' ? 'Snapshot' : rep.format}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-[#F5F3EE]">
                      {rep.employeeCount} dip. · {rep.totalWorkedHours.toFixed(1)}h
                    </td>
                    <td className="py-2.5 px-4 text-slate-600 dark:text-[#B8B0A6]">
                      {rep.createdBy}
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => exportSavedReportAs(rep, 'xlsx', company)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 border border-emerald-200 dark:border-emerald-800/60 rounded-md transition-colors"
                          title="Scarica report in formato Excel (.xlsx)"
                        >
                          <FileSpreadsheet className="w-3 h-3" />
                          Excel
                        </button>
                        <button
                          type="button"
                          onClick={() => exportSavedReportAs(rep, 'csv', company)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:text-[#F5F3EE] bg-slate-100 dark:bg-[#26221E] hover:bg-slate-200 dark:hover:bg-[#332D27] border border-slate-200 dark:border-[#332D27] rounded-md transition-colors"
                          title="Scarica report in formato CSV"
                        >
                          <Download className="w-3 h-3" />
                          CSV
                        </button>
                        <button
                          type="button"
                          onClick={() => exportSavedReportAs(rep, 'pdf', company)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-slate-900 dark:bg-[#D63F34] hover:bg-slate-800 dark:hover:bg-[#b53228] rounded-md transition-colors"
                          title="Scarica report in formato PDF"
                        >
                          <FileText className="w-3 h-3" />
                          PDF
                        </button>
                        <button
                          type="button"
                          onClick={() => onMoveReportToTrash(rep)}
                          className="p-1.5 text-slate-400 hover:text-red-700 dark:hover:text-red-400 rounded-md"
                          title="Sposta nel Cestino (ripristinabile)"
                          aria-label={`Sposta ${rep.title} nel cestino`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Clean Payroll Daily Preview Table */}
      <section className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-[#F5F3EE]">
              Tracciato Giornaliero Buste Paga (Colonne Consulente del Lavoro)
            </h2>
            <p className="text-xs text-slate-500 dark:text-[#B8B0A6] mt-0.5">
              Le righe anomale o mancanti sono evidenziate per la risoluzione e vengono omesse dall’export Excel/CSV finché non vengono approvate o giustificate.
            </p>
          </div>
          <span className="text-xs font-mono text-slate-600 dark:text-[#B8B0A6] tabular-nums">
            {cleanReportPayrollRows.length} pulite / {reportPayrollRows.length} totali
          </span>
        </div>
        {reportPayrollRows.length === 0 ? (
          <p className="p-6 text-center text-xs text-slate-500 dark:text-[#B8B0A6]">
            Nessuna giornata rilevata per i filtri selezionati.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-[#332D27] text-xs font-medium text-slate-500 dark:text-[#B8B0A6] bg-slate-50/70 dark:bg-[#26221E]">
                  <th className="py-2.5 px-4">Dipendente</th>
                  <th className="py-2.5 px-4">Data</th>
                  <th className="py-2.5 px-4 text-right">Ore Ordinarie</th>
                  <th className="py-2.5 px-4 text-right">Straordinario</th>
                  <th className="py-2.5 px-4 text-right">Ferie</th>
                  <th className="py-2.5 px-4 text-right">Permessi</th>
                  <th className="py-2.5 px-4 text-right">Malattia</th>
                  <th className="py-2.5 px-4">Note/Anomalie</th>
                  <th className="py-2.5 px-4">Stato Validazione</th>
                  <th className="py-2.5 px-4 text-right">Azione</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#332D27] text-xs">
                {reportPayrollRows.map((row) => (
                  <tr
                    key={row.id}
                    className={
                      row.isClean
                        ? 'hover:bg-slate-50/70 dark:hover:bg-[#26221E]/60'
                        : 'bg-red-50/40 dark:bg-red-950/20'
                    }
                  >
                    <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-[#F5F3EE] whitespace-nowrap">
                      {row.employeeName}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-700 dark:text-[#B8B0A6] tabular-nums whitespace-nowrap">
                      {formatDateIT(row.date)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-[#F5F3EE]">
                      {row.ordinaryHours.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono text-amber-700 dark:text-amber-400 tabular-nums">
                      {row.overtimeHours.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-[#F5F3EE]">
                      {row.vacationHours.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-[#F5F3EE]">
                      {row.permitHours.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-[#F5F3EE]">
                      {row.sickHours.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600 dark:text-[#B8B0A6] max-w-[240px]">
                      {isForgottenCloseNote(row.notesAndAnomalies) && (
                        <span className="inline-block mb-0.5 mr-1.5 text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-300 border border-amber-300 dark:border-amber-700/60">
                          Chiusura dimenticata
                        </span>
                      )}
                      <span className="block truncate">{row.notesAndAnomalies || '-'}</span>
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <span
                        className={`inline-block font-semibold px-2 py-0.5 rounded-md ${
                          row.validationStatus === 'approved'
                            ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                            : row.validationStatus === 'valid'
                              ? 'bg-slate-100 dark:bg-[#26221E] text-slate-700 dark:text-[#B8B0A6]'
                              : row.validationStatus === 'anomalous'
                                ? 'bg-red-100 dark:bg-red-950/40 text-red-800 dark:text-red-300'
                                : 'bg-amber-100 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
                        }`}
                      >
                        {validationStatusLabel(row.validationStatus)}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      {!row.isClean ? (
                        <div className="inline-flex items-center gap-1">
                          {row.logIds.length > 0 && (
                            <button
                              type="button"
                              disabled={resolvingLogKey === row.id}
                              onClick={() => onApproveLogs(row.logIds, row.id)}
                              className="px-2 py-1 text-[11px] font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded"
                            >
                              Approva
                            </button>
                          )}
                          {row.anomalyKinds.includes('missing_out') && (
                            <button
                              type="button"
                              onClick={() => onCompleteExitForRow(row)}
                              className="px-2 py-1 text-[11px] font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/50 rounded"
                            >
                              Uscita
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onLinkLeaveForRow(row)}
                            className="px-2 py-1 text-[11px] font-semibold text-slate-700 dark:text-[#F5F3EE] bg-slate-100 dark:bg-[#26221E] rounded"
                          >
                            Giustifica
                          </button>
                        </div>
                      ) : (
                        <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                          Pulito
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Summary Table */}
      <section className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl overflow-hidden space-y-3">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-[#F5F3EE]">
              Riepilogo Ore Lavorate, Ferie, Permessi e Straordinari
            </h2>
            <p className="text-xs text-slate-500 dark:text-[#B8B0A6] mt-0.5">
              Dopo il raggiungimento delle ore giornaliere da contratto vengono segnate le ore extra / straordinari. Le ferie sono indicate sia in ore (come da busta paga) sia in giorni decimali liberi.
            </p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-[#332D27] text-xs font-medium text-slate-500 dark:text-[#B8B0A6] bg-slate-50/70 dark:bg-[#26221E]">
                <th className="py-2.5 px-4">Nome e Cognome</th>
                <th className="py-2.5 px-4">Contratto &amp; Giornaliero</th>
                <th className="py-2.5 px-4 text-right">Ore Lav.</th>
                <th
                  className="py-2.5 px-4 text-right"
                  title="Ore lavorate oltre l'orario contrattuale giornaliero"
                >
                  Ore Extra / Str.
                </th>
                <th className="py-2.5 px-4 text-right">Ferie Res. (h / gg)</th>
                <th className="py-2.5 px-4 text-right">Perm. Res. (h)</th>
                <th className="py-2.5 px-4 text-right">Malattia</th>
                <th className="py-2.5 px-4 text-right">Infortunio</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-[#332D27] text-xs">
              {reportSummaries.map((s) => (
                <tr
                  key={s.employee.id}
                  className="hover:bg-slate-50/70 dark:hover:bg-[#26221E]/60"
                >
                  <td className="py-2.5 px-4">
                    <div className="font-medium text-slate-900 dark:text-[#F5F3EE]">
                      {s.employee.firstName} {s.employee.lastName}
                    </div>
                    <div className="text-slate-500 dark:text-[#B8B0A6]">
                      {s.employee.badgeCode} · {s.employee.department}
                    </div>
                  </td>
                  <td className="py-2.5 px-4 text-slate-700 dark:text-[#B8B0A6] tabular-nums">
                    <div>
                      {s.employee.weeklyHours}h/sett · {s.employee.workDaysPerWeek}gg
                    </div>
                    <div className="text-xs text-slate-500 dark:text-[#8E867D] font-mono">
                      Media: {formatHours(s.dailyStandardHours)} h/giorno
                    </div>
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono font-semibold text-slate-900 dark:text-[#F5F3EE] tabular-nums">
                    {formatHours(s.workedHours)} h
                  </td>
                  <td
                    className="py-2.5 px-4 text-right font-mono text-amber-700 dark:text-amber-400 tabular-nums font-semibold"
                    title="Ore extra / straordinari oltre l'orario contrattuale"
                  >
                    {formatHours(s.overtimeHours)} h
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono text-slate-900 dark:text-[#F5F3EE] tabular-nums">
                    <div className="font-semibold">
                      {formatHours(s.vacationBalanceHours)} h
                    </div>
                    <div className="text-xs text-slate-500 dark:text-[#B8B0A6]">
                      ({formatHours(s.vacationBalanceDays)} gg)
                    </div>
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono text-slate-900 dark:text-[#F5F3EE] tabular-nums font-semibold">
                    {formatHours(s.permitBalanceHours)} h
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono text-slate-700 dark:text-[#B8B0A6] tabular-nums">
                    {formatHours(s.sickHours)} h
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono text-red-700 dark:text-red-400 tabular-nums">
                    {formatHours(s.injuryHours)} h
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Detailed Sessions Preview */}
      <section className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27]">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-[#F5F3EE]">
            Dettaglio Giornaliero Entrate e Uscite
          </h2>
        </div>
        {reportSessions.length === 0 ? (
          <p className="p-6 text-center text-xs text-slate-500 dark:text-[#B8B0A6]">
            Nessuna timbratura nel periodo selezionato.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-[#332D27] text-xs font-medium text-slate-500 dark:text-[#B8B0A6] bg-slate-50/70 dark:bg-[#26221E]">
                  <th className="py-2.5 px-4">Data</th>
                  <th className="py-2.5 px-4">Dipendente</th>
                  <th className="py-2.5 px-4">Entrata</th>
                  <th className="py-2.5 px-4">Uscita</th>
                  <th className="py-2.5 px-4">Terminale</th>
                  <th className="py-2.5 px-4 text-right">Ore Fatte</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#332D27] text-xs">
                {reportSessions.map((sess) => (
                  <tr
                    key={sess.id}
                    className="hover:bg-slate-50/70 dark:hover:bg-[#26221E]/60"
                  >
                    <td className="py-2.5 px-4 font-mono text-slate-700 dark:text-[#B8B0A6] tabular-nums">
                      {formatDateIT(sess.date)}
                    </td>
                    <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-[#F5F3EE]">
                      {sess.employeeName}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-900 dark:text-[#F5F3EE] tabular-nums">
                      {formatTimeIT(sess.inTimeMs)}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-900 dark:text-[#F5F3EE] tabular-nums">
                      {sess.outTimeMs ? formatTimeIT(sess.outTimeMs) : 'In corso'}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600 dark:text-[#B8B0A6]">
                      {sess.inTerminal}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono font-semibold text-slate-900 dark:text-[#F5F3EE] tabular-nums">
                      {formatMinutesAsHHMM(sess.workedMinutes)}
                      {company.latePenaltyEnabled &&
                        (sess.latePenaltyMinutes ?? 0) > 0 && (
                          <div className="text-[11px] font-normal text-amber-700 dark:text-amber-400">
                            -{sess.latePenaltyMinutes}m ritardo
                          </div>
                        )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
