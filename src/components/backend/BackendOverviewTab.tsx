import { useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  Grid,
  List,
  MapPin,
  Pencil,
  QrCode,
  Radio,
  UserCheck,
  Users,
} from 'lucide-react';
import type {
  AttendanceLog,
  Employee,
  LeaveRequest,
  Terminal,
  WorkSession,
} from '../../types';
import {
  formatDateIT,
  formatMinutesAsHHMM,
  formatTimeIT,
  leaveTypeLabel,
} from '../../utils/calculations';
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
  const [viewMode, setViewMode] = useState<'cards' | 'table'>('cards');

  return (
    <div className="space-y-6">
      {/* KPI Stats Top Grid (Double size on desktop) */}
      <div className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-2xl grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-[#332D27] shadow-xs">
        <div className="p-5 lg:p-7 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs sm:text-sm font-semibold text-slate-500 dark:text-[#B8B0A6]">
              Dipendenti Registrati
            </span>
            <Users className="w-5 h-5 text-slate-400 dark:text-[#B8B0A6]" />
          </div>
          <div className="text-3xl lg:text-4xl font-bold text-slate-900 dark:text-[#F5F3EE] font-mono tabular-nums">
            {employees.filter((e) => e.status === 'active').length}
          </div>
          <div className="text-xs sm:text-sm text-slate-500 dark:text-[#B8B0A6] tabular-nums">
            In attesa attivazione: <strong>{pendingEmployees.length}</strong>
          </div>
        </div>

        <div className="p-5 lg:p-7 space-y-2 bg-emerald-50/30 dark:bg-emerald-950/10">
          <div className="flex items-center justify-between">
            <span className="text-xs sm:text-sm font-semibold text-emerald-800 dark:text-emerald-300">
              In Servizio Oggi (Operativi)
            </span>
            <div className="relative flex h-3.5 w-3.5">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-3.5 w-3.5 bg-emerald-500" />
            </div>
          </div>
          <div className="text-3xl lg:text-4xl font-bold text-emerald-700 dark:text-emerald-400 font-mono tabular-nums">
            {currentlyClockedIn.length}
          </div>
          <div className="text-xs sm:text-sm text-emerald-800/80 dark:text-emerald-300/80">
            Turni attivi con timbratura QR
          </div>
        </div>

        <div className="p-5 lg:p-7 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs sm:text-sm font-semibold text-slate-500 dark:text-[#B8B0A6]">
              Richieste da Approvare
            </span>
            <CalendarClock className="w-5 h-5 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="text-3xl lg:text-4xl font-bold text-amber-700 dark:text-amber-400 font-mono tabular-nums">
            {pendingLeaves.length}
          </div>
          <div className="text-xs sm:text-sm text-slate-500 dark:text-[#B8B0A6]">
            Ferie, permessi, malattia o infortuni
          </div>
        </div>

        <div className="p-5 lg:p-7 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs sm:text-sm font-semibold text-slate-500 dark:text-[#B8B0A6]">
              Terminali QR Attivi
            </span>
            <QrCode className="w-5 h-5 text-slate-400 dark:text-[#B8B0A6]" />
          </div>
          <div className="text-3xl lg:text-4xl font-bold text-slate-900 dark:text-[#F5F3EE] font-mono tabular-nums">
            {terminals.filter((t) => t.active).length}
          </div>
          <div className="text-xs sm:text-sm text-slate-500 dark:text-[#B8B0A6]">
            Su {terminals.length} postazioni configurate
          </div>
        </div>
      </div>

      {pastOpenShifts.length > 0 && (
        <section className="bg-amber-50/70 dark:bg-amber-950/20 border border-amber-300 dark:border-amber-800/60 rounded-2xl overflow-hidden shadow-xs">
          <div className="px-5 py-4 border-b border-amber-200 dark:border-amber-800/50 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-amber-700 dark:text-amber-400 shrink-0" />
              <h2 className="text-sm sm:text-base font-bold text-amber-950 dark:text-amber-200">
                Turni Aperti Senza Uscita ({pastOpenShifts.length})
              </h2>
            </div>
            <span className="text-xs text-amber-800 dark:text-amber-300">
              Richiede chiusura manuale o correzione
            </span>
          </div>
          <ul className="divide-y divide-amber-200/70 dark:divide-amber-800/40">
            {pastOpenShifts.map((s) => (
              <li
                key={s.id}
                className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-sm"
              >
                <div>
                  <span className="font-bold text-slate-900 dark:text-[#F5F3EE]">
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
                        className="min-h-[40px] px-3.5 py-2 font-semibold text-xs text-slate-700 dark:text-[#F5F3EE] bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] hover:bg-slate-50 dark:hover:bg-[#26221E] rounded-xl inline-flex items-center gap-1.5 cursor-pointer"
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
                    className="min-h-[40px] px-4 py-2 font-semibold text-xs text-white bg-[#D63F34] hover:bg-[#BC3329] rounded-xl whitespace-nowrap shrink-0 cursor-pointer shadow-xs"
                  >
                    Chiudi uscita dimenticata
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* OPERATIVE VIEW: PRESENT TODAY / CURRENTLY IN SERVICE (DOUBLED SIZE ON COMPUTER) */}
      <section className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-2xl overflow-hidden shadow-xs">
        <div className="px-5 py-4 lg:px-7 lg:py-5 border-b border-slate-200 dark:border-[#332D27] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 flex items-center justify-center shrink-0">
              <Radio className="w-5 h-5 text-emerald-600 animate-pulse" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-[#F5F3EE]">
                  Dipendenti Operativi in Servizio Oggi ({currentlyClockedIn.length})
                </h2>
                <span className="hidden sm:inline-block px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/80 dark:text-emerald-300">
                  LIVE
                </span>
              </div>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-[#B8B0A6] mt-0.5">
                Stato presenze in tempo reale · Data: {formatDateIT(todayIso)}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {/* View switcher: Cards (Double size) vs Large Table */}
            <div className="flex rounded-xl bg-[#F7F7F5] dark:bg-[#26221E] p-1 border border-slate-200 dark:border-[#332D27]">
              <button
                type="button"
                onClick={() => setViewMode('cards')}
                className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                  viewMode === 'cards'
                    ? 'bg-white dark:bg-[#1D1A17] text-slate-900 dark:text-[#F5F3EE] shadow-xs'
                    : 'text-slate-500 dark:text-[#B8B0A6] hover:text-slate-800 dark:hover:text-[#F5F3EE]'
                }`}
                title="Vista Schede Grandi (Doppia Dimensione)"
              >
                <Grid className="w-3.5 h-3.5" />
                <span className="hidden md:inline">Schede Grandi</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('table')}
                className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                  viewMode === 'table'
                    ? 'bg-white dark:bg-[#1D1A17] text-slate-900 dark:text-[#F5F3EE] shadow-xs'
                    : 'text-slate-500 dark:text-[#B8B0A6] hover:text-slate-800 dark:hover:text-[#F5F3EE]'
                }`}
                title="Vista Tabella Allargata"
              >
                <List className="w-3.5 h-3.5" />
                <span className="hidden md:inline">Tabella</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => onNavigateTab('logs')}
              className="text-xs sm:text-sm font-semibold text-blue-700 dark:text-[#E6A100] hover:underline"
            >
              Vedi registro completo →
            </button>
          </div>
        </div>

        {currentlyClockedIn.length === 0 ? (
          <div className="p-8 sm:p-12 text-center space-y-3">
            <div className="w-16 h-16 rounded-2xl bg-slate-100 dark:bg-[#26221E] text-slate-400 mx-auto flex items-center justify-center">
              <Users className="w-8 h-8" />
            </div>
            <div className="text-base font-bold text-slate-700 dark:text-[#F5F3EE]">
              Nessun dipendente attualmente operativo in servizio oggi
            </div>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-[#B8B0A6] max-w-md mx-auto">
              Quando i dipendenti timbrano all’ingresso tramite QR Code, le loro schede operative
              compariranno qui a dimensione raddoppiata con la durata in tempo reale del turno.
            </p>
          </div>
        ) : viewMode === 'cards' ? (
          /* SCHEDE GRANDI (DOPPIA DIMENSIONE PER COMPUTER / DESKTOP) */
          <div className="p-5 lg:p-7 grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-5 lg:gap-6 bg-[#FBFBFA] dark:bg-[#171513]">
            {currentlyClockedIn.map((s) => {
              const inLog = logs.find((l) => l.id === s.inLogId);
              const elapsedMinutes = Math.max(0, Math.round((Date.now() - s.inTimeMs) / 60000));
              const initials = s.employeeName
                .split(' ')
                .map((n) => n[0])
                .join('')
                .slice(0, 2)
                .toUpperCase();

              return (
                <div
                  key={s.id}
                  className="bg-white dark:bg-[#1D1A17] border-2 border-emerald-500/30 dark:border-emerald-500/40 rounded-2xl p-5 sm:p-6 shadow-sm hover:shadow-md transition-all space-y-4"
                >
                  {/* Header riga dipendente con avatar doppio */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-gradient-to-br from-emerald-100 to-emerald-200 dark:from-emerald-950/80 dark:to-emerald-900/60 text-emerald-900 dark:text-emerald-200 font-bold text-xl sm:text-2xl flex items-center justify-center shrink-0 border border-emerald-300 dark:border-emerald-700 shadow-xs">
                        {initials}
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-[#F5F3EE] truncate leading-tight">
                          {s.employeeName}
                        </h3>
                        <div className="text-xs sm:text-sm font-semibold text-slate-600 dark:text-[#B8B0A6] mt-0.5">
                          Matricola: <span className="font-mono">{s.badgeCode}</span> · Reparto:{' '}
                          <span className="font-semibold text-slate-800 dark:text-[#F5F3EE]">
                            {s.department}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/80 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800 shrink-0">
                      <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                      <span>OPERATIVO</span>
                    </div>
                  </div>

                  {/* Box Orario Entrata e Durata (Grande e Ben Visibile) */}
                  <div className="bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 rounded-xl p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-900 dark:text-emerald-300">
                        Entrata Registrata
                      </div>
                      <div className="text-xl sm:text-2xl font-mono font-bold text-emerald-950 dark:text-emerald-200 mt-0.5">
                        {formatTimeIT(s.inTimeMs)}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-900 dark:text-emerald-300">
                        Tempo al Lavoro
                      </div>
                      <div className="text-base sm:text-lg font-mono font-bold text-emerald-900 dark:text-emerald-300 mt-0.5">
                        {formatMinutesAsHHMM(elapsedMinutes)}
                      </div>
                    </div>
                  </div>

                  {/* Sede / Terminale */}
                  <div className="flex items-center gap-2 text-xs sm:text-sm text-slate-600 dark:text-[#B8B0A6]">
                    <MapPin className="w-4 h-4 text-slate-400 shrink-0" />
                    <span className="truncate">
                      Postazione d’ingresso:{' '}
                      <strong className="text-slate-900 dark:text-[#F5F3EE]">
                        {s.inTerminal}
                      </strong>
                    </span>
                  </div>

                  {/* Pulsanti Azione (Aumentati di dimensione) */}
                  <div className="pt-2 border-t border-slate-100 dark:border-[#332D27] flex flex-wrap items-center gap-2.5">
                    {inLog && (
                      <button
                        type="button"
                        onClick={() => onEditLog(inLog)}
                        title="Modifica orario di entrata in corso"
                        className="flex-1 min-h-[44px] px-3.5 py-2.5 text-xs sm:text-sm font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/40 hover:bg-blue-100 border border-blue-200 dark:border-blue-800/50 rounded-xl inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
                      >
                        <Pencil className="w-4 h-4" />
                        <span>Modifica entrata</span>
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
                      className="flex-1 min-h-[44px] px-4 py-2.5 text-xs sm:text-sm font-semibold text-white bg-[#D63F34] hover:bg-[#BC3329] rounded-xl inline-flex items-center justify-center gap-2 cursor-pointer shadow-xs transition-colors"
                    >
                      <span>Chiudi uscita</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          /* TABELLA ALLARGATA (DIMENSIONE DOPPIA RISPETTO ALLA PRECEDENTE) */
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-[#332D27] text-xs sm:text-sm font-semibold text-slate-500 dark:text-[#B8B0A6] bg-slate-50/70 dark:bg-[#26221E]">
                  <th className="py-4 px-6">Dipendente Operativo</th>
                  <th className="py-4 px-6">Reparto</th>
                  <th className="py-4 px-6">Ora Entrata</th>
                  <th className="py-4 px-6">Tempo al Lavoro</th>
                  <th className="py-4 px-6">Terminale</th>
                  <th className="py-4 px-6 text-right">Azioni Rapide</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#332D27] text-base">
                {currentlyClockedIn.map((s) => {
                  const inLog = logs.find((l) => l.id === s.inLogId);
                  const elapsedMinutes = Math.max(
                    0,
                    Math.round((Date.now() - s.inTimeMs) / 60000)
                  );
                  return (
                    <tr
                      key={s.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-[#26221E]/60 transition-colors"
                    >
                      <td className="py-4 px-6">
                        <div className="flex items-center gap-3">
                          <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse shrink-0" />
                          <div>
                            <div className="font-bold text-slate-900 dark:text-[#F5F3EE]">
                              {s.employeeName}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-[#B8B0A6] font-mono">
                              Matr. {s.badgeCode}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-4 px-6 text-sm font-medium text-slate-700 dark:text-[#B8B0A6]">
                        {s.department}
                      </td>
                      <td className="py-4 px-6 font-mono text-base font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                        {formatTimeIT(s.inTimeMs)}
                      </td>
                      <td className="py-4 px-6 font-mono text-sm font-semibold text-slate-700 dark:text-[#B8B0A6] tabular-nums">
                        {formatMinutesAsHHMM(elapsedMinutes)}
                      </td>
                      <td className="py-4 px-6 text-sm text-slate-700 dark:text-[#B8B0A6]">
                        {s.inTerminal}
                      </td>
                      <td className="py-4 px-6 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          {inLog && (
                            <button
                              type="button"
                              onClick={() => onEditLog(inLog)}
                              title="Modifica orario di entrata in corso"
                              className="min-h-[38px] px-3.5 py-1.5 text-xs font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/40 hover:bg-blue-100 border border-blue-200 dark:border-blue-800/50 rounded-xl inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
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
                            className="min-h-[38px] px-3.5 py-1.5 text-xs font-semibold text-white bg-[#D63F34] hover:bg-[#BC3329] rounded-xl cursor-pointer"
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

      {/* PENDING ACTIONS (LEAVES & REGISTRATIONS) */}
      <div className="grid grid-cols-1 gap-6">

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
