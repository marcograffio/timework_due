import { AlertTriangle, Pencil, UserCheck } from 'lucide-react';
import type {
  AttendanceLog,
  Employee,
  LeaveRequest,
  Terminal,
  WorkSession,
} from '../../types';
import { formatDateIT, formatTimeIT, leaveTypeLabel } from '../../utils/calculations';
import type { AdminTab } from './types';

interface BackendOverviewTabProps {
  todayIso: string;
  employees: Employee[];
  terminals: Terminal[];
  logs: AttendanceLog[];
  pendingEmployees: Employee[];
  pendingLeaves: LeaveRequest[];
  currentlyClockedIn: WorkSession[];
  pastOpenShifts: WorkSession[];
  onNavigateTab: (tab: AdminTab) => void;
  onEditLog: (log: AttendanceLog) => void;
  onCloseForgottenPunch: (opts: {
    employeeId?: string;
    date?: string;
    terminalId?: string;
  }) => void;
  onQuickApproveEmployee: (emp: Employee) => void;
  onLeaveDecision: (req: LeaveRequest, decision: 'approved' | 'rejected') => void;
}

export function BackendOverviewTab({
  todayIso,
  employees,
  terminals,
  logs,
  pendingEmployees,
  pendingLeaves,
  currentlyClockedIn,
  pastOpenShifts,
  onNavigateTab,
  onEditLog,
  onCloseForgottenPunch,
  onQuickApproveEmployee,
  onLeaveDecision,
}: BackendOverviewTabProps) {
  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-[#332D27]">
        <div className="p-5 space-y-1">
          <div className="text-xs font-medium text-slate-500 dark:text-[#B8B0A6]">
            Dipendenti Registrati
          </div>
          <div className="text-2xl font-semibold text-slate-900 dark:text-[#F5F3EE] font-mono tabular-nums">
            {employees.filter((e) => e.status === 'active').length}
          </div>
          <div className="text-xs text-slate-500 dark:text-[#B8B0A6] tabular-nums">
            In attesa attivazione: {pendingEmployees.length}
          </div>
        </div>
        <div className="p-5 space-y-1">
          <div className="text-xs font-medium text-slate-500 dark:text-[#B8B0A6]">
            In Servizio Oggi
          </div>
          <div className="text-2xl font-semibold text-emerald-700 dark:text-emerald-400 font-mono tabular-nums">
            {currentlyClockedIn.length}
          </div>
          <div className="text-xs text-slate-500 dark:text-[#B8B0A6]">
            Turni aperti con timbratura QR
          </div>
        </div>
        <div className="p-5 space-y-1">
          <div className="text-xs font-medium text-slate-500 dark:text-[#B8B0A6]">
            Richieste da Approvare
          </div>
          <div className="text-2xl font-semibold text-amber-700 dark:text-amber-400 font-mono tabular-nums">
            {pendingLeaves.length}
          </div>
          <div className="text-xs text-slate-500 dark:text-[#B8B0A6]">
            Ferie, permessi, malattia o infortuni
          </div>
        </div>
        <div className="p-5 space-y-1">
          <div className="text-xs font-medium text-slate-500 dark:text-[#B8B0A6]">
            Terminali QR Attivi
          </div>
          <div className="text-2xl font-semibold text-slate-900 dark:text-[#F5F3EE] font-mono tabular-nums">
            {terminals.filter((t) => t.active).length}
          </div>
          <div className="text-xs text-slate-500 dark:text-[#B8B0A6]">
            Su {terminals.length} configurati
          </div>
        </div>
      </div>

      {pastOpenShifts.length > 0 && (
        <section className="bg-amber-50/70 dark:bg-amber-950/20 border border-amber-300 dark:border-amber-800/60 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-amber-200 dark:border-amber-800/50 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" />
              <h2 className="text-sm font-semibold text-amber-950 dark:text-amber-200">
                Turni Aperti Senza Uscita ({pastOpenShifts.length})
              </h2>
            </div>
          </div>
          <ul className="divide-y divide-amber-200/70 dark:divide-amber-800/40">
            {pastOpenShifts.map((s) => (
              <li
                key={s.id}
                className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div>
                  <span className="font-semibold text-slate-900 dark:text-[#F5F3EE]">
                    {s.employeeName}
                  </span>{' '}
                  <span className="text-slate-600 dark:text-[#B8B0A6]">
                    ({s.badgeCode}) · Entrata il{' '}
                    <span className="font-mono font-semibold">{formatDateIT(s.date)}</span> alle{' '}
                    <span className="font-mono font-semibold">{formatTimeIT(s.inTimeMs)}</span> su{' '}
                    {s.inTerminal}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {(() => {
                    const inLog = logs.find((l) => l.id === s.inLogId);
                    if (!inLog) return null;
                    return (
                      <button
                        type="button"
                        onClick={() => onEditLog(inLog)}
                        title="Modifica orario timbratura di entrata"
                        className="px-2.5 py-1.5 font-semibold text-xs text-slate-700 dark:text-[#F5F3EE] bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] hover:bg-slate-50 dark:hover:bg-[#26221E] rounded-lg inline-flex items-center gap-1"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        Modifica entrata
                      </button>
                    );
                  })()}
                  <button
                    type="button"
                    onClick={() =>
                      onCloseForgottenPunch({
                        employeeId: s.employeeId,
                        date: s.date,
                        terminalId: s.inTerminalId,
                      })
                    }
                    className="px-3 py-1.5 font-semibold text-white bg-[#D63F34] hover:bg-[#BC3329] rounded-lg whitespace-nowrap shrink-0"
                  >
                    Chiudi uscita dimenticata
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* Present Today */}
        <section className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-[#F5F3EE]">
              Presenti in Sede Oggi ({formatDateIT(todayIso)})
            </h2>
            <button
              type="button"
              onClick={() => onNavigateTab('logs')}
              className="text-xs font-medium text-blue-700 dark:text-[#E6A100] hover:underline"
            >
              Vedi registro completo
            </button>
          </div>
          {currentlyClockedIn.length === 0 ? (
            <p className="p-6 text-xs text-slate-500 dark:text-[#B8B0A6] text-center">
              Nessun dipendente attualmente in servizio oggi.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-[#332D27] text-xs font-medium text-slate-500 dark:text-[#B8B0A6] bg-slate-50/70 dark:bg-[#26221E]">
                    <th className="py-2.5 px-4">Dipendente</th>
                    <th className="py-2.5 px-4">Reparto</th>
                    <th className="py-2.5 px-4">Entrata</th>
                    <th className="py-2.5 px-4">Terminale</th>
                    <th className="py-2.5 px-4 text-right">Azione</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-[#332D27] text-sm">
                  {currentlyClockedIn.map((s) => {
                    const inLog = logs.find((l) => l.id === s.inLogId);
                    return (
                      <tr key={s.id}>
                        <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-[#F5F3EE]">
                          {s.employeeName}
                        </td>
                        <td className="py-2.5 px-4 text-xs text-slate-600 dark:text-[#B8B0A6]">
                          {s.department}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-xs text-emerald-700 dark:text-emerald-400 tabular-nums">
                          {formatTimeIT(s.inTimeMs)}
                        </td>
                        <td className="py-2.5 px-4 text-xs text-slate-600 dark:text-[#B8B0A6]">
                          {s.inTerminal}
                        </td>
                        <td className="py-2.5 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {inLog && (
                              <button
                                type="button"
                                onClick={() => onEditLog(inLog)}
                                title="Modifica orario di entrata in corso"
                                className="px-2.5 py-1 text-[11px] font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/40 hover:bg-blue-100 border border-blue-200 dark:border-blue-800/50 rounded-md inline-flex items-center gap-1"
                              >
                                <Pencil className="w-3 h-3" />
                                Modifica entrata
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                onCloseForgottenPunch({
                                  employeeId: s.employeeId,
                                  date: s.date,
                                  terminalId: s.inTerminalId,
                                })
                              }
                              className="px-2.5 py-1 text-[11px] font-semibold text-amber-950 bg-amber-200 hover:bg-amber-300 rounded-md"
                            >
                              Chiudi uscita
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

        {/* Pending Approvals */}
        <section className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-[#F5F3EE]">
              Azioni in Attesa
            </h2>
            <button
              type="button"
              onClick={() => onNavigateTab('leaves')}
              className="text-xs font-medium text-blue-700 dark:text-[#E6A100] hover:underline"
            >
              Gestisci assenze
            </button>
          </div>

          {pendingEmployees.length === 0 && pendingLeaves.length === 0 ? (
            <p className="p-6 text-xs text-slate-500 dark:text-[#B8B0A6] text-center">
              Nessuna registrazione o richiesta in sospeso.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-[#332D27]">
              {pendingEmployees.map((emp) => (
                <li
                  key={emp.id}
                  className="px-5 py-3 flex items-center justify-between gap-3 text-xs"
                >
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-[#F5F3EE]">
                      Nuova registrazione: {emp.firstName} {emp.lastName}
                    </div>
                    <div className="text-slate-500 dark:text-[#B8B0A6]">
                      {emp.email} · Reparto {emp.department}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onQuickApproveEmployee(emp)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 font-medium text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 whitespace-nowrap shrink-0"
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    Attiva
                  </button>
                </li>
              ))}
              {pendingLeaves.map((req) => (
                <li
                  key={req.id}
                  className="px-5 py-3 flex items-center justify-between gap-3 text-xs"
                >
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-[#F5F3EE]">
                      {leaveTypeLabel(req.type)} · {req.employeeName} (
                      <span className="font-mono tabular-nums">{req.hours} h</span>)
                    </div>
                    <div className="text-slate-500 dark:text-[#B8B0A6] font-mono tabular-nums">
                      {formatDateIT(req.startDate)} → {formatDateIT(req.endDate)}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onLeaveDecision(req, 'approved')}
                      className="px-2.5 py-1.5 font-medium text-white bg-emerald-700 rounded-lg hover:bg-emerald-800"
                    >
                      Approva
                    </button>
                    <button
                      type="button"
                      onClick={() => onLeaveDecision(req, 'rejected')}
                      className="px-2.5 py-1.5 font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800/50 rounded-lg hover:bg-red-100"
                    >
                      Rifiuta
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
