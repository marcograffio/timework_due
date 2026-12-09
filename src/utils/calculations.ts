import type {
  AttendanceLog,
  ContractType,
  DailyPayrollRow,
  Employee,
  EmployeePeriodSummary,
  LeaveRequest,
  LeaveType,
  ValidationStatus,
  WorkSession,
} from '../types';
import { formatGeoStatusLabel } from './geo';

export function formatIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getMonthBounds(date = new Date()): { start: string; end: string } {
  const start = new Date(date.getFullYear(), date.getMonth(), 1);
  const end = new Date(date.getFullYear(), date.getMonth() + 1, 0);
  return { start: formatIsoDate(start), end: formatIsoDate(end) };
}

export function isFullMonthRange(startDate: string, endDate: string): boolean {
  if (!startDate || !endDate || startDate.length !== 10 || endDate.length !== 10) return false;
  const [startY, startM, startD] = startDate.split('-').map(Number);
  const [endY, endM, endD] = endDate.split('-').map(Number);
  if (startY !== endY || startM !== endM || startD !== 1) return false;
  const lastDay = new Date(startY, startM, 0).getDate();
  return endD === lastDay;
}


export function formatTimeIT(ms: number): string {
  return new Date(ms).toLocaleTimeString('it-IT', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDateIT(isoDate: string): string {
  if (!isoDate || isoDate.length !== 10) return isoDate;
  const [y, m, d] = isoDate.split('-');
  return `${d}/${m}/${y}`;
}

export function formatHours(hours: number): string {
  return hours.toFixed(2).replace('.', ',');
}

export function formatMinutesAsHHMM(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

export function validationStatusLabel(status: ValidationStatus): string {
  switch (status) {
    case 'approved':
      return 'Approvato';
    case 'valid':
      return 'Automatico';
    case 'anomalous':
      return 'Da verificare';
    case 'missing':
      return 'Mancante';
  }
}

export function contractTypeLabel(type: ContractType): string {
  switch (type) {
    case 'indeterminato':
      return 'Tempo Indeterminato';
    case 'determinato':
      return 'Tempo Determinato';
    case 'apprendistato':
      return 'Apprendistato';
    case 'part_time':
      return 'Part-Time';
    case 'collaborazione':
      return 'Collaborazione';
  }
}

export function leaveTypeLabel(type: LeaveType): string {
  switch (type) {
    case 'ferie':
      return 'Ferie';
    case 'permesso':
      return 'Permesso / ROL';
    case 'malattia':
      return 'Malattia';
    case 'infortunio':
      return 'Infortunio';
    case 'congedo':
      return 'Congedo';
    case 'riposo':
      return 'Riposo';
  }
}

export type CompanyClosureKind = 'full' | 'half';

export interface CompanyClosuresConfig {
  closureFullDays?: number[];
  closureHalfDays?: number[];
}

export function getCompanyClosureForWeekday(
  company: CompanyClosuresConfig | null | undefined,
  weekday: number
): CompanyClosureKind | null {
  if (!company) return null;
  if (Array.isArray(company.closureFullDays) && company.closureFullDays.includes(weekday)) {
    return 'full';
  }
  if (Array.isArray(company.closureHalfDays) && company.closureHalfDays.includes(weekday)) {
    return 'half';
  }
  return null;
}

const CLOSURE_DAY_LABELS_MON_SUN: { day: number; label: string; short: string }[] = [
  { day: 1, label: 'Lunedì', short: 'Lun' },
  { day: 2, label: 'Martedì', short: 'Mar' },
  { day: 3, label: 'Mercoledì', short: 'Mer' },
  { day: 4, label: 'Giovedì', short: 'Gio' },
  { day: 5, label: 'Venerdì', short: 'Ven' },
  { day: 6, label: 'Sabato', short: 'Sab' },
  { day: 0, label: 'Domenica', short: 'Dom' },
];

export function formatCompanyClosuresSummary(
  company: CompanyClosuresConfig | null | undefined
): string {
  if (!company) return '';
  const parts: string[] = [];
  for (const d of CLOSURE_DAY_LABELS_MON_SUN) {
    const kind = getCompanyClosureForWeekday(company, d.day);
    if (kind === 'full') {
      parts.push(d.label);
    } else if (kind === 'half') {
      parts.push(`${d.label} (Mezza giornata)`);
    }
  }
  return parts.join(', ');
}

export function getDefaultRestDays(workDaysPerWeek: number): number[] {
  if (workDaysPerWeek >= 7) return [];
  if (workDaysPerWeek === 6) return [0]; // Domenica
  return [6, 0]; // Sabato e Domenica
}

export function countCalendarDays(startIso: string, endIso: string): number {
  const start = new Date(`${startIso}T00:00:00`);
  const end = new Date(`${endIso}T00:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) return 0;
  return Math.round((end.getTime() - start.getTime()) / 86400000) + 1;
}

export interface RangeDayInfo {
  iso: string;
  weekday: number; // 0 = Dom ... 6 = Sab
  shortDay: string;
  dayNum: number;
  monthNum: number;
}

const SHORT_DAY_NAMES = ['Dom', 'Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab'];

export function listDatesInRange(
  startIso: string,
  endIso: string,
  maxDays = 45
): RangeDayInfo[] {
  const start = new Date(`${startIso}T00:00:00`);
  const end = new Date(`${endIso}T00:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) {
    return [];
  }
  const total = countCalendarDays(startIso, endIso);
  if (total > maxDays) return [];

  const out: RangeDayInfo[] = [];
  const cursor = new Date(start);
  while (cursor <= end) {
    const weekday = cursor.getDay();
    out.push({
      iso: formatIsoDate(cursor),
      weekday,
      shortDay: SHORT_DAY_NAMES[weekday],
      dayNum: cursor.getDate(),
      monthNum: cursor.getMonth() + 1,
    });
    cursor.setDate(cursor.getDate() + 1);
  }
  return out;
}

export interface LeavePeriodBreakdown {
  calendarDays: number;
  fullClosureDays: number;
  halfClosureDays: number;
  excludedClosureDaysEquiv: number;
  effectiveWorkDays: number;
  computedHours: number;
  closureLabels: string[];
}

/**
 * Calcola il conteggio ferie/assenze in ore escludendo esclusivamente i giorni di chiusura aziendale del locale.
 */
export function computeLeavePeriodBreakdown(
  startIso: string,
  endIso: string,
  dailyStandardHours: number,
  company?: CompanyClosuresConfig | null,
  excludeClosures = true
): LeavePeriodBreakdown {
  const start = new Date(`${startIso}T00:00:00`);
  const end = new Date(`${endIso}T00:00:00`);
  if (
    Number.isNaN(start.getTime()) ||
    Number.isNaN(end.getTime()) ||
    end < start
  ) {
    return {
      calendarDays: 0,
      fullClosureDays: 0,
      halfClosureDays: 0,
      excludedClosureDaysEquiv: 0,
      effectiveWorkDays: 0,
      computedHours: 0,
      closureLabels: [],
    };
  }

  let calendarDays = 0;
  let fullClosureDays = 0;
  let halfClosureDays = 0;
  const matchedLabelSet = new Set<string>();

  const cursor = new Date(start);
  while (cursor <= end) {
    calendarDays++;
    if (excludeClosures && company) {
      const weekday = cursor.getDay();
      const kind = getCompanyClosureForWeekday(company, weekday);
      if (kind === 'full') {
        fullClosureDays++;
        const lbl = CLOSURE_DAY_LABELS_MON_SUN.find((x) => x.day === weekday)?.label;
        if (lbl) matchedLabelSet.add(lbl);
      } else if (kind === 'half') {
        halfClosureDays++;
        const lbl = CLOSURE_DAY_LABELS_MON_SUN.find((x) => x.day === weekday)?.label;
        if (lbl) matchedLabelSet.add(`${lbl} (mezza giornata)`);
      }
    }
    cursor.setDate(cursor.getDate() + 1);
  }

  const excludedClosureDaysEquiv = Number(
    (fullClosureDays + halfClosureDays * 0.5).toFixed(2)
  );
  const effectiveWorkDays = Number(
    Math.max(0, calendarDays - excludedClosureDaysEquiv).toFixed(2)
  );
  const computedHours = Number(
    Math.max(0, effectiveWorkDays * dailyStandardHours).toFixed(2)
  );

  return {
    calendarDays,
    fullClosureDays,
    halfClosureDays,
    excludedClosureDaysEquiv,
    effectiveWorkDays,
    computedHours,
    closureLabels: Array.from(matchedLabelSet),
  };
}

export function countBusinessDays(
  startIso: string,
  endIso: string,
  workDaysPerWeek: number,
  customRestDays?: number[]
): number {
  const start = new Date(`${startIso}T00:00:00`);
  const end = new Date(`${endIso}T00:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) return 0;

  const restSet = new Set(
    Array.isArray(customRestDays) && customRestDays.length > 0
      ? customRestDays
      : getDefaultRestDays(workDaysPerWeek)
  );

  let count = 0;
  const cursor = new Date(start);
  while (cursor <= end) {
    const day = cursor.getDay(); // 0 = Sun, 6 = Sat
    if (!restSet.has(day)) {
      count++;
    }
    cursor.setDate(cursor.getDate() + 1);
  }
  return count;
}

export interface LatePenaltyConfig {
  enabled?: boolean;
  penaltyMinutes?: 15 | 30;
  workStartTime?: string; // HH:MM
}

function parseTimeMinutes(hhmm?: string): number | null {
  if (!hhmm || !/^([01]\d|2[0-3]):[0-5]\d$/.test(hhmm)) return null;
  const [hh, mm] = hhmm.split(':').map(Number);
  return hh * 60 + mm;
}

/**
 * Pairs chronological IN / OUT logs into WorkSessions per employee and evaluates validationStatus & anomalies.
 */
export function buildWorkSessions(
  logs: AttendanceLog[],
  employeesById: Map<string, Employee>,
  nowMs = Date.now(),
  latePenaltyConfig?: LatePenaltyConfig
): WorkSession[] {
  const sorted = [...logs].sort((a, b) => a.timestampMs - b.timestampMs);
  const openByEmp = new Map<string, AttendanceLog>();
  const sessions: WorkSession[] = [];
  const todayIso = formatIsoDate(new Date(nowMs));

  const penaltyStartMin =
    latePenaltyConfig?.enabled === true
      ? parseTimeMinutes(latePenaltyConfig.workStartTime || '09:00')
      : null;
  const configuredPenalty =
    latePenaltyConfig?.penaltyMinutes === 30 ? 30 : 15;

  const firstInLogIdByEmpDate = new Map<string, string>();
  if (penaltyStartMin !== null) {
    for (const log of sorted) {
      if (log.type === 'IN') {
        const key = `${log.employeeId}_${log.date}`;
        if (!firstInLogIdByEmpDate.has(key)) {
          firstInLogIdByEmpDate.set(key, log.id);
        }
      }
    }
  }

  const computeLateForInLog = (inLog: AttendanceLog): number => {
    if (penaltyStartMin === null) return 0;
    const key = `${inLog.employeeId}_${inLog.date}`;
    if (firstInLogIdByEmpDate.get(key) !== inLog.id) return 0;
    const d = new Date(inLog.timestampMs);
    const inMinutesOfDay = d.getHours() * 60 + d.getMinutes();
    return inMinutesOfDay > penaltyStartMin ? inMinutesOfDay - penaltyStartMin : 0;
  };

  for (const log of sorted) {
    const emp = employeesById.get(log.employeeId);
    const dailyStdHours = emp ? emp.weeklyHours / Math.max(1, emp.workDaysPerWeek) : 8;
    const dailyStdMinutes = Math.round(dailyStdHours * 60);

    if (log.type === 'IN') {
      const existingOpen = openByEmp.get(log.employeeId);
      if (existingOpen) {
        const anomalies = ['Timbratura senza uscita'];
        if (existingOpen.validationStatus === 'anomalous' && existingOpen.anomalyReason) {
          anomalies.push(existingOpen.anomalyReason);
        }
        const isApproved = existingOpen.validationStatus === 'approved';
        sessions.push({
          id: `${existingOpen.id}_open`,
          employeeId: existingOpen.employeeId,
          employeeName: existingOpen.employeeName,
          badgeCode: existingOpen.badgeCode,
          department: existingOpen.department,
          date: existingOpen.date,
          inTimeMs: existingOpen.timestampMs,
          outTimeMs: null,
          inTerminal: existingOpen.terminalName,
          inTerminalId: existingOpen.terminalId,
          outTerminal: 'Mancata uscita',
          workedMinutes: 0,
          ordinaryMinutes: 0,
          overtimeMinutes: 0,
          isOpen: true,
          note: existingOpen.note || 'Sessione senza timbratura di uscita',
          geoLabel: formatGeoStatusLabel(existingOpen.geoStatus, existingOpen.distanceMeters),
          validationStatus: isApproved ? 'approved' : 'anomalous',
          anomalyReasons: isApproved ? [] : anomalies,
          approvedBy: existingOpen.approvedBy,
          inLogId: existingOpen.id,
        });
      }
      openByEmp.set(log.employeeId, log);
    } else {
      const openIn = openByEmp.get(log.employeeId);
      if (openIn) {
        const rawDiffMin = Math.max(0, Math.round((log.timestampMs - openIn.timestampMs) / 60000));
        const lateMinutes = computeLateForInLog(openIn);
        const appliedLatePenalty =
          lateMinutes > 0 ? Math.min(rawDiffMin, configuredPenalty) : 0;
        const diffMin = Math.max(0, rawDiffMin - appliedLatePenalty);
        const ordinaryMinutes = Math.min(diffMin, dailyStdMinutes);
        const overtimeMinutes = Math.max(0, diffMin - dailyStdMinutes);

        const isLogApproved = (entry: AttendanceLog) =>
          entry.validationStatus === 'approved' ||
          (entry.note || '').toLowerCase().includes('[approvato da');

        const bothApproved = isLogApproved(openIn) && isLogApproved(log);
        const eitherApproved = isLogApproved(openIn) || isLogApproved(log);
        const eitherAnomalous =
          openIn.validationStatus === 'anomalous' || log.validationStatus === 'anomalous';

        const anomalies: string[] = [];
        if (openIn.validationStatus === 'anomalous') {
          anomalies.push(openIn.anomalyReason || 'Anomalia timbratura di entrata');
        }
        if (log.validationStatus === 'anomalous') {
          anomalies.push(log.anomalyReason || 'Anomalia timbratura di uscita');
        }
        if (overtimeMinutes > 0 && !eitherApproved) {
          anomalies.push(
            `Ore eccedenti il contratto (+${(overtimeMinutes / 60).toFixed(2).replace('.', ',')} h)`
          );
        }

        let validationStatus: ValidationStatus = 'valid';
        if (bothApproved || (eitherApproved && !eitherAnomalous)) {
          validationStatus = 'approved';
        } else if (anomalies.length > 0) {
          validationStatus = 'anomalous';
        }

        sessions.push({
          id: `${openIn.id}_${log.id}`,
          employeeId: openIn.employeeId,
          employeeName: openIn.employeeName,
          badgeCode: openIn.badgeCode,
          department: openIn.department,
          date: openIn.date,
          inTimeMs: openIn.timestampMs,
          outTimeMs: log.timestampMs,
          inTerminal: openIn.terminalName,
          inTerminalId: openIn.terminalId,
          outTerminal: log.terminalName,
          outTerminalId: log.terminalId,
          workedMinutes: diffMin,
          ordinaryMinutes,
          overtimeMinutes,
          ...(appliedLatePenalty > 0
            ? { lateMinutes, latePenaltyMinutes: appliedLatePenalty }
            : {}),
          isOpen: false,
          note: [openIn.note, log.note].filter(Boolean).join(' · '),
          geoLabel: formatGeoStatusLabel(openIn.geoStatus, openIn.distanceMeters),
          validationStatus,
          anomalyReasons: anomalies,
          approvedBy: log.approvedBy || openIn.approvedBy,
          inLogId: openIn.id,
          outLogId: log.id,
        });
        openByEmp.delete(log.employeeId);
      } else {
        const isApproved =
          log.validationStatus === 'approved' ||
          (log.note || '').toLowerCase().includes('[approvato da');
        const anomalies = ['Timbratura di uscita senza entrata'];
        if (log.validationStatus === 'anomalous' && log.anomalyReason) {
          anomalies.push(log.anomalyReason);
        }
        sessions.push({
          id: `${log.id}_orphan_out`,
          employeeId: log.employeeId,
          employeeName: log.employeeName,
          badgeCode: log.badgeCode,
          department: log.department,
          date: log.date,
          inTimeMs: log.timestampMs,
          outTimeMs: log.timestampMs,
          inTerminal: 'Mancata entrata',
          outTerminal: log.terminalName,
          outTerminalId: log.terminalId,
          workedMinutes: 0,
          ordinaryMinutes: 0,
          overtimeMinutes: 0,
          isOpen: false,
          note: log.note || 'Timbratura di uscita senza entrata',
          geoLabel: formatGeoStatusLabel(log.geoStatus, log.distanceMeters),
          validationStatus: isApproved ? 'approved' : 'anomalous',
          anomalyReasons: isApproved ? [] : anomalies,
          approvedBy: log.approvedBy,
          outLogId: log.id,
        });
      }
    }
  }

  for (const [, openIn] of openByEmp) {
    const liveMin = Math.max(0, Math.round((nowMs - openIn.timestampMs) / 60000));
    const isPastDayOrStale = openIn.date < todayIso || liveMin > 16 * 60;
    const anomalies: string[] = [];
    if (isPastDayOrStale) {
      anomalies.push('Timbratura senza uscita');
    }
    if (openIn.validationStatus === 'anomalous') {
      anomalies.push(openIn.anomalyReason || 'Anomalia timbratura di entrata');
    }
    const isApproved = openIn.validationStatus === 'approved';
    const status: ValidationStatus = isApproved
      ? 'approved'
      : anomalies.length > 0
        ? 'anomalous'
        : 'valid';

    const liveLateMinutes = isPastDayOrStale ? 0 : computeLateForInLog(openIn);
    const livePenalty =
      liveLateMinutes > 0 ? Math.min(liveMin, configuredPenalty) : 0;
    const effectiveLiveMin = isPastDayOrStale ? 0 : Math.max(0, liveMin - livePenalty);

    sessions.push({
      id: `${openIn.id}_live`,
      employeeId: openIn.employeeId,
      employeeName: openIn.employeeName,
      badgeCode: openIn.badgeCode,
      department: openIn.department,
      date: openIn.date,
      inTimeMs: openIn.timestampMs,
      outTimeMs: null,
      inTerminal: openIn.terminalName,
      inTerminalId: openIn.terminalId,
      outTerminal: isPastDayOrStale ? 'Mancata uscita' : 'In corso',
      workedMinutes: effectiveLiveMin,
      ordinaryMinutes: effectiveLiveMin,
      overtimeMinutes: 0,
      ...(livePenalty > 0
        ? { lateMinutes: liveLateMinutes, latePenaltyMinutes: livePenalty }
        : {}),
      isOpen: true,
      note: openIn.note || (isPastDayOrStale ? 'Timbratura senza uscita' : 'Turno attualmente attivo'),
      geoLabel: formatGeoStatusLabel(openIn.geoStatus, openIn.distanceMeters),
      validationStatus: status,
      anomalyReasons: isApproved ? [] : anomalies,
      approvedBy: openIn.approvedBy,
      inLogId: openIn.id,
    });
  }

  return sessions.sort((a, b) => b.inTimeMs - a.inTimeMs);
}

/**
 * Calcola automaticamente le ore di Permesso / ROL per ogni giornata passata già conclusa (< todayIso)
 * in cui il dipendente ha lavorato con timbrature chiuse e validate ma per meno delle ore giornaliere
 * da contratto (al netto di eventuali chiusure parziali e giustificativi già approvati).
 */
export function computeAutoRolByDateForEmployee(
  employee: Employee,
  empSessions: WorkSession[],
  approvedLeaves: LeaveRequest[],
  todayIso: string,
  companyClosures?: CompanyClosuresConfig
): Map<string, number> {
  const result = new Map<string, number>();
  const dailyStdMinutes = Math.round(
    (employee.weeklyHours / Math.max(1, employee.workDaysPerWeek)) * 60
  );
  if (dailyStdMinutes <= 0) return result;

  const sessionsByDate = new Map<string, WorkSession[]>();
  for (const s of empSessions) {
    if (s.employeeId !== employee.id) continue;
    if (s.date >= todayIso) continue;
    if (s.date < employee.hireDate) continue;
    if (employee.contractEndDate && s.date > employee.contractEndDate) continue;
    const arr = sessionsByDate.get(s.date) ?? [];
    arr.push(s);
    sessionsByDate.set(s.date, arr);
  }
  if (sessionsByDate.size === 0) return result;

  const approvedLeaveByDate = new Map<
    string,
    { paidHours: number; hasRiposo: boolean }
  >();
  for (const lv of approvedLeaves) {
    if (lv.employeeId !== employee.id || lv.status !== 'approved') continue;
    const alloc = allocateLeaveHoursByDate(
      lv,
      employee,
      lv.startDate,
      lv.endDate,
      companyClosures
    );
    for (const [iso, hrs] of alloc) {
      const cur = approvedLeaveByDate.get(iso) ?? { paidHours: 0, hasRiposo: false };
      if (lv.type === 'riposo') {
        cur.hasRiposo = true;
      } else {
        cur.paidHours += hrs;
      }
      approvedLeaveByDate.set(iso, cur);
    }
  }

  const hasCompanyClosures =
    Boolean(companyClosures?.closureFullDays?.length) ||
    Boolean(companyClosures?.closureHalfDays?.length);

  const restSet = new Set(
    employee.variableRestDays
      ? []
      : Array.isArray(employee.restDays) && employee.restDays.length > 0
        ? employee.restDays
        : getDefaultRestDays(employee.workDaysPerWeek)
  );

  for (const [dateIso, daySessions] of sessionsByDate) {
    // Richiede tutte le timbrature del giorno chiuse e validate/approvate
    if (daySessions.some((s) => s.isOpen || s.validationStatus === 'anomalous')) {
      continue;
    }

    const dayWorkedMin = daySessions.reduce((acc, s) => acc + s.workedMinutes, 0);
    if (dayWorkedMin <= 0) continue;

    const dObj = new Date(`${dateIso}T00:00:00`);
    if (Number.isNaN(dObj.getTime())) continue;
    const weekday = dObj.getDay();

    const closure = getCompanyClosureForWeekday(companyClosures, weekday);
    const leaveInfo = approvedLeaveByDate.get(dateIso);

    if (closure === 'full' || leaveInfo?.hasRiposo) continue;
    if (!hasCompanyClosures && !employee.variableRestDays && restSet.has(weekday)) {
      continue;
    }

    const targetMinutes =
      closure === 'half' ? Math.round(dailyStdMinutes * 0.5) : dailyStdMinutes;
    const coveredMinutes = Math.round((leaveInfo?.paidHours ?? 0) * 60);
    const shortfallMin = targetMinutes - dayWorkedMin - coveredMinutes;
    if (shortfallMin <= 0) continue;

    const targetHours = Number((targetMinutes / 60).toFixed(2));
    const workedHours = Number((dayWorkedMin / 60).toFixed(2));
    const coveredHours = Number((coveredMinutes / 60).toFixed(2));
    const autoRolHours = Number(
      Math.max(0, targetHours - workedHours - coveredHours).toFixed(2)
    );
    if (autoRolHours > 0) {
      result.set(dateIso, autoRolHours);
    }
  }

  return result;
}

/**
 * Computes comprehensive contractual accruals & balances for an employee:
 * Only validated/approved closed sessions feed contractual worked hours & accruals.
 * Automatically accounts for ROL shortfall hours on completed past days worked below daily target.
 */
export function computeEmployeeSummary(
  employee: Employee,
  allLogs: AttendanceLog[],
  allLeaves: LeaveRequest[],
  startDate: string,
  endDate: string,
  latePenaltyConfig?: LatePenaltyConfig,
  companyClosures?: CompanyClosuresConfig
): EmployeePeriodSummary {
  const empMap = new Map<string, Employee>([[employee.id, employee]]);
  const empAllLogs = allLogs.filter((l) => l.employeeId === employee.id);
  const allSessions = buildWorkSessions(empAllLogs, empMap, Date.now(), latePenaltyConfig);
  const todayIso = formatIsoDate(new Date());

  const isValidatedSession = (s: WorkSession) =>
    !s.isOpen && (s.validationStatus === 'valid' || s.validationStatus === 'approved');

  const dailyStandardHours = employee.weeklyHours / Math.max(1, employee.workDaysPerWeek);
  const dailyStdMinutes = Math.round(dailyStandardHours * 60);

  const periodSessions = allSessions.filter((s) => s.date >= startDate && s.date <= endDate);
  const closedAllSessions = allSessions.filter(isValidatedSession);
  const closedPeriodSessions = periodSessions.filter(isValidatedSession);

  // Raggruppa per giornata per calcolare correttamente ordinario vs straordinario
  // anche in presenza di turni spezzati (2+ timbrature nello stesso giorno)
  const closedByDate = new Map<string, WorkSession[]>();
  for (const s of closedPeriodSessions) {
    const arr = closedByDate.get(s.date) ?? [];
    arr.push(s);
    closedByDate.set(s.date, arr);
  }

  let workedMinutesPeriod = 0;
  let ordinaryMinutesPeriod = 0;
  let overtimeMinutesPeriod = 0;

  for (const daySessions of closedByDate.values()) {
    const dayWorkedMin = daySessions.reduce((acc, s) => acc + s.workedMinutes, 0);
    workedMinutesPeriod += dayWorkedMin;
    const dayOrdMin =
      dailyStdMinutes > 0 ? Math.min(dayWorkedMin, dailyStdMinutes) : dayWorkedMin;
    const dayOtMin = Math.max(0, dayWorkedMin - dayOrdMin);
    ordinaryMinutesPeriod += dayOrdMin;
    overtimeMinutesPeriod += dayOtMin;
  }

  const workedHoursPeriod = workedMinutesPeriod / 60;
  const ordinaryHoursPeriod = ordinaryMinutesPeriod / 60;
  const overtimeHoursPeriod = overtimeMinutesPeriod / 60;

  const totalWorkedHoursAllTime =
    closedAllSessions.reduce((acc, s) => acc + s.workedMinutes, 0) / 60;
  const isFullMonth = isFullMonthRange(startDate, endDate);
  const businessDaysInPeriod = employee.variableRestDays
    ? Number(
        (
          (countCalendarDays(startDate, endDate) / 7) *
          employee.workDaysPerWeek
        ).toFixed(2)
      )
    : countBusinessDays(
        startDate,
        endDate,
        employee.workDaysPerWeek,
        employee.restDays
      );
  const expectedPeriodHours = isFullMonth
    ? Number(((employee.weeklyHours * 52) / 12).toFixed(2))
    : Number((businessDaysInPeriod * dailyStandardHours).toFixed(2));


  const approvedLeavesAll = allLeaves.filter(
    (r) => r.employeeId === employee.id && r.status === 'approved'
  );
  const approvedLeavesPeriod = approvedLeavesAll.filter(
    (r) => r.endDate >= startDate && r.startDate <= endDate
  );

  const autoRolByDate = computeAutoRolByDateForEmployee(
    employee,
    allSessions,
    approvedLeavesAll,
    todayIso,
    companyClosures
  );
  let autoRolAllHours = 0;
  let autoRolPeriodHours = 0;
  for (const [iso, hrs] of autoRolByDate) {
    autoRolAllHours += hrs;
    if (iso >= startDate && iso <= endDate) {
      autoRolPeriodHours += hrs;
    }
  }
  autoRolAllHours = Number(autoRolAllHours.toFixed(2));
  autoRolPeriodHours = Number(autoRolPeriodHours.toFixed(2));

  const sumHours = (items: LeaveRequest[], type: LeaveType) =>
    items.filter((i) => i.type === type).reduce((acc, i) => acc + i.hours, 0);

  const vacationTakenAll = sumHours(approvedLeavesAll, 'ferie');
  const permitTakenAll = Number((sumHours(approvedLeavesAll, 'permesso') + autoRolAllHours).toFixed(2));
  const permitTakenPeriod = Number((sumHours(approvedLeavesPeriod, 'permesso') + autoRolPeriodHours).toFixed(2));
  const sickPeriod = sumHours(approvedLeavesPeriod, 'malattia');
  const injuryPeriod = sumHours(approvedLeavesPeriod, 'infortunio');
  const congedoPeriod = sumHours(approvedLeavesPeriod, 'congedo');

  const paidLeaveAll =
    approvedLeavesAll
      .filter((r) => r.type !== 'riposo')
      .reduce((acc, r) => acc + r.hours, 0) + autoRolAllHours;
  const paidLeavePeriod =
    approvedLeavesPeriod
      .filter((r) => r.type !== 'riposo')
      .reduce((acc, r) => acc + r.hours, 0) + autoRolPeriodHours;

  // Contractual accrual rates per hour developed (standard Italian CCNL proportional logic)
  const annualContractHours = Math.max(1, employee.weeklyHours * 52);
  const annualVacationHours = employee.annualVacationDays * dailyStandardHours;

  const vacationPerHour = annualVacationHours / annualContractHours;
  const permitPerHour = employee.annualPermitHours / annualContractHours;

  // Hours developed (validated worked + paid statutory absences like malattia/infortunio/ferie/permessi)
  const developedPeriodHours = workedHoursPeriod + paidLeavePeriod;
  const developedAllTimeHours = totalWorkedHoursAllTime + paidLeaveAll;

  const vacationAccruedPeriodHours = developedPeriodHours * vacationPerHour;
  const permitAccruedPeriodHours = developedPeriodHours * permitPerHour;

  const vacationAccruedTotalHours = employee.initialVacationHours + developedAllTimeHours * vacationPerHour;
  const permitAccruedTotalHours = employee.initialPermitHours + developedAllTimeHours * permitPerHour;

  const vacationBalanceHours = vacationAccruedTotalHours - vacationTakenAll;
  const permitBalanceHours = permitAccruedTotalHours - permitTakenAll;

  return {
    employee,
    workedHours: workedHoursPeriod,
    ordinaryHours: ordinaryHoursPeriod,
    overtimeHours: overtimeHoursPeriod,
    expectedPeriodHours,
    vacationAccruedPeriodHours,
    permitAccruedPeriodHours,
    vacationAccruedTotalHours,
    permitAccruedTotalHours,
    vacationTakenHours: sumHours(approvedLeavesPeriod, 'ferie'),
    permitTakenHours: permitTakenPeriod,
    vacationBalanceHours,
    vacationBalanceDays: dailyStandardHours > 0 ? vacationBalanceHours / dailyStandardHours : 0,
    permitBalanceHours,
    sickHours: sickPeriod,
    injuryHours: injuryPeriod,
    congedoHours: congedoPeriod,
    sessionsCount: periodSessions.length,
    dailyStandardHours,
  };
}

/**
 * Calcola le ore di straordinario in attesa di approvazione del responsabile
 * (sessioni chiuse segnalate solo per eccedenza orario contrattuale e non ancora validate).
 */
export function computePendingOvertimeHours(
  employee: Employee,
  sessions: WorkSession[],
  startDate: string,
  endDate: string
): number {
  const dailyStdMinutes = Math.round(
    (employee.weeklyHours / Math.max(1, employee.workDaysPerWeek)) * 60
  );
  if (dailyStdMinutes <= 0) return 0;

  const byDate = new Map<string, WorkSession[]>();
  for (const s of sessions) {
    if (s.employeeId !== employee.id) continue;
    if (s.isOpen || s.date < startDate || s.date > endDate) continue;
    const arr = byDate.get(s.date) ?? [];
    arr.push(s);
    byDate.set(s.date, arr);
  }

  let pendingOtMin = 0;
  for (const daySessions of byDate.values()) {
    const hasOnlyExcessAnomaly = daySessions.some(
      (s) =>
        s.validationStatus === 'anomalous' &&
        s.anomalyReasons.length > 0 &&
        s.anomalyReasons.every((r) => r.toLowerCase().includes('eccedenti'))
    );
    if (!hasOnlyExcessAnomaly) continue;
    const hasBlockingAnomaly = daySessions.some(
      (s) =>
        s.validationStatus === 'anomalous' &&
        !s.anomalyReasons.every((r) => r.toLowerCase().includes('eccedenti'))
    );
    if (hasBlockingAnomaly) continue;

    const totalDayMin = daySessions.reduce((acc, s) => acc + s.workedMinutes, 0);
    if (totalDayMin > dailyStdMinutes) {
      pendingOtMin += totalDayMin - dailyStdMinutes;
    }
  }

  return Number((pendingOtMin / 60).toFixed(2));
}

function getMondayIso(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  const day = d.getDay();
  const offset = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + offset);
  return formatIsoDate(d);
}

/**
 * Distributes a LeaveRequest's total hours across the working days in its [startDate, endDate] range.
 */
function allocateLeaveHoursByDate(
  leave: LeaveRequest,
  employee: Employee,
  rangeStart: string,
  rangeEnd: string,
  companyClosures?: CompanyClosuresConfig
): Map<string, number> {
  const result = new Map<string, number>();
  const effStart = leave.startDate > rangeStart ? leave.startDate : rangeStart;
  const effEnd = leave.endDate < rangeEnd ? leave.endDate : rangeEnd;
  if (effEnd < effStart) return result;

  const allLeaveDays = listDatesInRange(leave.startDate, leave.endDate, 366);
  if (allLeaveDays.length === 0) return result;

  if (leave.type === 'riposo') {
    for (const d of allLeaveDays) {
      if (d.iso >= effStart && d.iso <= effEnd) {
        result.set(d.iso, 0);
      }
    }
    return result;
  }

  const hasCompanyClosures =
    Boolean(companyClosures?.closureFullDays?.length) ||
    Boolean(companyClosures?.closureHalfDays?.length);

  if (hasCompanyClosures) {
    const weightedDays = allLeaveDays.map((d) => {
      const kind = getCompanyClosureForWeekday(companyClosures, d.weekday);
      const weight = kind === 'full' ? 0 : kind === 'half' ? 0.5 : 1;
      return { iso: d.iso, weight };
    });
    const totalWeight = weightedDays.reduce((acc, item) => acc + item.weight, 0);
    if (totalWeight > 0) {
      const hoursPerWeight = leave.hours / totalWeight;
      for (const item of weightedDays) {
        if (item.weight > 0 && item.iso >= effStart && item.iso <= effEnd) {
          result.set(item.iso, hoursPerWeight * item.weight);
        }
      }
      return result;
    }
  }

  const restSet = new Set(
    employee.variableRestDays
      ? []
      : Array.isArray(employee.restDays) && employee.restDays.length > 0
        ? employee.restDays
        : getDefaultRestDays(employee.workDaysPerWeek)
  );
  const workingDays = allLeaveDays.filter((d) => !restSet.has(d.weekday));
  const targetDays = workingDays.length > 0 ? workingDays : allLeaveDays;
  const hoursPerDay = leave.hours / Math.max(1, targetDays.length);

  for (const d of targetDays) {
    if (d.iso >= effStart && d.iso <= effEnd) {
      result.set(d.iso, hoursPerDay);
    }
  }
  return result;
}

/**
 * Builds daily reconciliation & payroll rows combining validated sessions,
 * justifications (ferie, permessi, malattia, infortunio, congedo), and automatic anomalies.
 */
export function buildDailyTimesheetRows(
  employees: Employee[],
  logs: AttendanceLog[],
  leaves: LeaveRequest[],
  startDate: string,
  endDate: string,
  terminalFilterId = 'all',
  nowMs = Date.now(),
  latePenaltyConfig?: LatePenaltyConfig,
  companyClosures?: CompanyClosuresConfig
): DailyPayrollRow[] {
  const todayIso = formatIsoDate(new Date(nowMs));
  const empMap = new Map(employees.map((e) => [e.id, e]));
  const sessions = buildWorkSessions(logs, empMap, nowMs, latePenaltyConfig);
  const daysInRange = listDatesInRange(startDate, endDate, 180);

  const rows: DailyPayrollRow[] = [];

  for (const emp of employees) {
    if (emp.status === 'suspended') continue;

    const allEmpSessions = sessions.filter((s) => s.employeeId === emp.id);
    const empSessions = allEmpSessions.filter(
      (s) =>
        s.date >= startDate &&
        s.date <= endDate &&
        (terminalFilterId === 'all' ||
          s.inTerminalId === terminalFilterId ||
          s.outTerminalId === terminalFilterId)
    );

    const allEmpApprovedLeaves = leaves.filter(
      (l) => l.employeeId === emp.id && l.status === 'approved'
    );
    const empApprovedLeaves = allEmpApprovedLeaves.filter(
      (l) => l.endDate >= startDate && l.startDate <= endDate
    );
    const autoRolByDate = computeAutoRolByDateForEmployee(
      emp,
      allEmpSessions,
      allEmpApprovedLeaves,
      todayIso,
      companyClosures
    );
    const empPendingLeaves = leaves.filter(
      (l) =>
        l.employeeId === emp.id &&
        l.status === 'pending' &&
        l.endDate >= startDate &&
        l.startDate <= endDate
    );

    const leaveByDate = new Map<
      string,
      {
        ferie: number;
        permesso: number;
        malattia: number;
        infortunio: number;
        congedo: number;
        riposo: number;
        notes: string[];
        leaveIds: string[];
        hasPending: boolean;
      }
    >();

    const ensureLeaveBucket = (iso: string) => {
      let b = leaveByDate.get(iso);
      if (!b) {
        b = {
          ferie: 0,
          permesso: 0,
          malattia: 0,
          infortunio: 0,
          congedo: 0,
          riposo: 0,
          notes: [],
          leaveIds: [],
          hasPending: false,
        };
        leaveByDate.set(iso, b);
      }
      return b;
    };

    for (const lv of empApprovedLeaves) {
      const alloc = allocateLeaveHoursByDate(lv, emp, startDate, endDate, companyClosures);
      for (const [iso, hrs] of alloc) {
        const b = ensureLeaveBucket(iso);
        b[lv.type] += hrs;
        b.leaveIds.push(lv.id);
        const tag =
          lv.type === 'riposo'
            ? 'Riposo'
            : `${leaveTypeLabel(lv.type)} (${hrs.toFixed(1).replace('.', ',')}h${
                lv.protocolCode ? ` · Prot. ${lv.protocolCode}` : ''
              })`;
        b.notes.push(tag);
      }
    }

    for (const lv of empPendingLeaves) {
      const alloc = allocateLeaveHoursByDate(lv, emp, startDate, endDate, companyClosures);
      for (const [iso] of alloc) {
        const b = ensureLeaveBucket(iso);
        b.hasPending = true;
        b.leaveIds.push(lv.id);
        b.notes.push(`${leaveTypeLabel(lv.type)} (in attesa approvazione)`);
      }
    }

    const sessionsByDate = new Map<string, WorkSession[]>();
    for (const sess of empSessions) {
      const arr = sessionsByDate.get(sess.date) ?? [];
      arr.push(sess);
      sessionsByDate.set(sess.date, arr);
    }

    const restSet = new Set(
      emp.variableRestDays
        ? []
        : Array.isArray(emp.restDays) && emp.restDays.length > 0
          ? emp.restDays
          : getDefaultRestDays(emp.workDaysPerWeek)
    );

    // Track variable-rest-day missing quota per week
    const weekRestAllowanceUsed = new Map<string, number>();
    const maxRestDaysPerWeek = Math.max(0, 7 - emp.workDaysPerWeek);

    for (const d of daysInRange) {
      if (d.iso < emp.hireDate) continue;
      if (emp.contractEndDate && d.iso > emp.contractEndDate) continue;

      const daySessions = sessionsByDate.get(d.iso) ?? [];
      const dayLeaves = leaveByDate.get(d.iso);
      const hasActivity = daySessions.length > 0 || Boolean(dayLeaves);

      // When filtering by a specific terminal, skip missing-day synthesis for non-matching days
      if (!hasActivity && terminalFilterId !== 'all') {
        continue;
      }

      const companyClosure = getCompanyClosureForWeekday(companyClosures, d.weekday);

      if (!hasActivity) {
        if (d.iso > todayIso) continue;
        if (companyClosure === 'full') {
          continue;
        }
        if (!emp.variableRestDays && restSet.has(d.weekday)) {
          continue;
        }
        if (emp.variableRestDays) {
          const wk = getMondayIso(d.iso);
          const usedRest = weekRestAllowanceUsed.get(wk) ?? 0;
          if (usedRest < maxRestDaysPerWeek) {
            weekRestAllowanceUsed.set(wk, usedRest + 1);
            continue;
          }
        }

        rows.push({
          id: `${emp.id}_${d.iso}_missing`,
          employeeId: emp.id,
          employeeName: `${emp.firstName} ${emp.lastName}`.trim(),
          badgeCode: emp.badgeCode,
          department: emp.department,
          terminalId: 'none',
          terminalName: '-',
          date: d.iso,
          ordinaryHours: 0,
          overtimeHours: 0,
          vacationHours: 0,
          permitHours: 0,
          sickHours: 0,
          injuryHours: 0,
          congedoHours: 0,
          notesAndAnomalies: 'Giorno lavorativo senza timbratura né giustificativo',
          validationStatus: 'missing',
          isClean: false,
          anomalyKinds: ['missing_day'],
          logIds: [],
          leaveIds: [],
        });
        continue;
      }

      // Compute combined sessions + leaves for the day
      let ordinaryMin = 0;
      let overtimeMin = 0;
      const notesList: string[] = [];
      const anomalyKinds = new Set<
        'missing_out' | 'orphan_out' | 'overtime_excess' | 'missing_day' | 'clock_or_sync'
      >();
      const logIds: string[] = [];
      let anyAnomalous = false;
      let anyApproved = false;
      let terminalId = 'none';
      let terminalName = '-';

      let dayLatePenaltyMinutes = 0;
      for (const s of daySessions) {
        if (s.inLogId) logIds.push(s.inLogId);
        if (s.outLogId) logIds.push(s.outLogId);
        if (s.inTerminalId && s.inTerminal !== 'Mancata entrata') {
          terminalId = s.inTerminalId;
          terminalName = s.inTerminal;
        } else if (s.outTerminalId) {
          terminalId = s.outTerminalId;
          terminalName = s.outTerminal;
        }

        if (s.validationStatus === 'approved') {
          anyApproved = true;
        }
        if (s.validationStatus === 'anomalous') {
          anyAnomalous = true;
          if (s.outTerminal === 'Mancata uscita') anomalyKinds.add('missing_out');
          if (s.inTerminal === 'Mancata entrata') anomalyKinds.add('orphan_out');
          if (s.overtimeMinutes > 0 && s.anomalyReasons.some((r) => r.includes('eccedenti'))) {
            anomalyKinds.add('overtime_excess');
          }
          if (
            s.anomalyReasons.some(
              (r) =>
                r.toLowerCase().includes('orologio') ||
                r.toLowerCase().includes('totp') ||
                r.toLowerCase().includes('server')
            )
          ) {
            anomalyKinds.add('clock_or_sync');
          }
        }

        if (!s.isOpen) {
          ordinaryMin += s.ordinaryMinutes;
          overtimeMin += s.overtimeMinutes;
          if (s.latePenaltyMinutes && s.latePenaltyMinutes > 0) {
            dayLatePenaltyMinutes += s.latePenaltyMinutes;
            notesList.push(
              `Ritardo ${s.lateMinutes ?? 0} min (-${s.latePenaltyMinutes} min applicati)`
            );
          }
        }
        if (s.note) notesList.push(s.note);
        for (const r of s.anomalyReasons) {
          notesList.push(r);
        }
      }

      if (dayLeaves) {
        notesList.push(...dayLeaves.notes);
      }

      // Check daily total against contract daily standard across multiple sessions in same day
      const dailyStdMinutes = Math.round(
        (emp.weeklyHours / Math.max(1, emp.workDaysPerWeek)) * 60
      );
      const totalDayWorked = ordinaryMin + overtimeMin;
      if (totalDayWorked > dailyStdMinutes) {
        ordinaryMin = dailyStdMinutes;
        overtimeMin = totalDayWorked - dailyStdMinutes;
        if (!anyApproved && !anyAnomalous) {
          anyAnomalous = true;
          anomalyKinds.add('overtime_excess');
          notesList.push(
            `Ore eccedenti il contratto (+${(overtimeMin / 60).toFixed(2).replace('.', ',')} h)`
          );
        }
      }

      let finalStatus: ValidationStatus = 'valid';
      if (anyAnomalous) {
        finalStatus = 'anomalous';
      } else if (anyApproved || (dayLeaves && !dayLeaves.hasPending && daySessions.length === 0)) {
        finalStatus = 'approved';
      }

      const autoRolHours =
        daySessions.length > 0 ? (autoRolByDate.get(d.iso) ?? 0) : 0;
      if (autoRolHours > 0) {
        notesList.push(`ROL automatico (${autoRolHours.toFixed(2).replace('.', ',')}h)`);
      }

      rows.push({
        id: `${emp.id}_${d.iso}`,
        employeeId: emp.id,
        employeeName: `${emp.firstName} ${emp.lastName}`.trim(),
        badgeCode: emp.badgeCode,
        department: emp.department,
        terminalId,
        terminalName,
        date: d.iso,
        ordinaryHours: Number((ordinaryMin / 60).toFixed(2)),
        overtimeHours: Number((overtimeMin / 60).toFixed(2)),
        vacationHours: Number((dayLeaves?.ferie ?? 0).toFixed(2)),
        permitHours: Number(((dayLeaves?.permesso ?? 0) + autoRolHours).toFixed(2)),
        sickHours: Number(((dayLeaves?.malattia ?? 0) + (dayLeaves?.infortunio ?? 0)).toFixed(2)),
        injuryHours: Number((dayLeaves?.infortunio ?? 0).toFixed(2)),
        congedoHours: Number((dayLeaves?.congedo ?? 0).toFixed(2)),
        ...(dayLatePenaltyMinutes > 0 ? { latePenaltyMinutes: dayLatePenaltyMinutes } : {}),
        notesAndAnomalies: Array.from(new Set(notesList.filter(Boolean))).join(' · '),
        validationStatus: finalStatus,
        isClean: finalStatus === 'valid' || finalStatus === 'approved',
        anomalyKinds: Array.from(anomalyKinds),
        logIds: Array.from(new Set(logIds)),
        leaveIds: Array.from(new Set(dayLeaves?.leaveIds ?? [])),
      });
    }
  }

  return rows.sort((a, b) => b.date.localeCompare(a.date) || a.employeeName.localeCompare(b.employeeName));
}

export function isForgottenCloseNote(text?: string): boolean {
  return Boolean(text && text.toLowerCase().includes('chiusura dimenticata'));
}

export function isAdminModifiedLog(log: AttendanceLog): boolean {
  if (log.source === 'admin_manual') return true;
  if (log.updatedAt) return true;
  if (log.approvedBy && log.approvedBy.trim().length > 0) return true;
  const note = (log.note || '').toLowerCase();
  if (note.includes('corretto da') || note.includes('[approvato da')) return true;
  return false;
}

export function resolveCompanyAdminFullName(
  companyTenant?: {
    referentFirstName?: string;
    referentLastName?: string;
    adminEmail?: string;
  } | null,
  employees?: Employee[],
  fallbackEmail?: string
): string {
  const fromReferent = [
    companyTenant?.referentFirstName,
    companyTenant?.referentLastName,
  ]
    .map((s) => (s || '').trim())
    .filter(Boolean)
    .join(' ');
  if (fromReferent) return fromReferent;

  const targetEmails = [companyTenant?.adminEmail, fallbackEmail]
    .map((e) => (e || '').trim().toLowerCase())
    .filter(Boolean);

  if (employees && employees.length > 0) {
    for (const targetEmail of targetEmails) {
      const matched = employees.find(
        (e) => e.email.trim().toLowerCase() === targetEmail
      );
      if (matched) {
        const name = `${matched.firstName} ${matched.lastName}`.trim();
        if (name) return name;
      }
    }
    const adminEmp = employees.find(
      (e) => e.role === 'superadmin' || e.badgeCode === 'ADM-001'
    );
    if (adminEmp) {
      const name = `${adminEmp.firstName} ${adminEmp.lastName}`.trim();
      if (name) return name;
    }
  }

  return 'Admin Aziendale';
}

export function formatAdminDisplayActor(
  rawActor?: string | null,
  companyAdminName?: string,
  employees?: Employee[]
): string {
  const cleaned = (rawActor || '').trim();
  if (!cleaned) return '';
  if (!cleaned.includes('@')) return cleaned;

  const lower = cleaned.toLowerCase();
  if (employees && employees.length > 0) {
    const matched = employees.find(
      (e) => e.email.trim().toLowerCase() === lower
    );
    if (matched) {
      const name = `${matched.firstName} ${matched.lastName}`.trim();
      if (name) return name;
    }
  }

  const safeFallback = (companyAdminName || '').trim();
  if (safeFallback && !safeFallback.includes('@')) {
    return safeFallback;
  }
  return 'Admin Aziendale';
}

export function formatAdminDisplayNote(
  note?: string | null,
  companyAdminName?: string,
  employees?: Employee[]
): string {
  const raw = (note || '').trim();
  if (!raw) return '';

  const fallbackActor =
    companyAdminName && !companyAdminName.includes('@')
      ? companyAdminName.trim()
      : 'Admin Aziendale';

  return raw
    .replace(
      /(Corretto da )([^\s(]+@[^\s)]+)/gi,
      (_m, prefix: string, email: string) =>
        `${prefix}${formatAdminDisplayActor(email, fallbackActor, employees) || fallbackActor}`
    )
    .replace(
      /(\[Approvato da )([^\]]*@[^\]]+)(\])/gi,
      (_m, prefix: string, email: string, suffix: string) =>
        `${prefix}${formatAdminDisplayActor(email, fallbackActor, employees) || fallbackActor}${suffix}`
    );
}


