import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import type {
  CompanySettings,
  DailyPayrollRow,
  Employee,
  EmployeePeriodSummary,
  LeaveRequest,
  WorkSession,
} from '../types';
import {
  contractTypeLabel,
  formatDateIT,
  formatIsoDate,
  formatMinutesAsHHMM,
  formatTimeIT,
  getCompanyClosureForWeekday,
  leaveTypeLabel,
  listDatesInRange,
  validationStatusLabel,
} from './calculations';

function escapeCsvCell(val: string | number): string {
  const str = String(val ?? '');
  if (str.includes(';') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Computes and assigns comfortable Excel column widths (!cols) and row heights (!rows)
 * from an array-of-arrays so exported sheets are immediately readable without manual resizing.
 */
function applyAoaColumnWidths(
  ws: XLSX.WorkSheet,
  aoa: (string | number)[][],
  options?: { minWidth?: number; maxWidth?: number; headerRowIndices?: number[] }
): void {
  const minW = options?.minWidth ?? 12;
  const maxW = options?.maxWidth ?? 52;
  const colWidths: number[] = [];

  for (const row of aoa) {
    if (!Array.isArray(row)) continue;
    for (let c = 0; c < row.length; c++) {
      const cellVal = row[c];
      const text = cellVal === null || cellVal === undefined ? '' : String(cellVal);
      const longestLine = text
        .split(/\r?\n/)
        .reduce((max, line) => Math.max(max, line.length), 0);
      const needed = Math.min(maxW, Math.max(minW, longestLine + 4));
      colWidths[c] = Math.max(colWidths[c] ?? minW, needed);
    }
  }

  if (colWidths.length > 0) {
    ws['!cols'] = colWidths.map((wch) => ({ wch }));
  }

  const headerSet = new Set(options?.headerRowIndices ?? [0]);
  if (aoa.length > 0) {
    ws['!rows'] = aoa.map((_, idx) => ({
      hpt: headerSet.has(idx) ? 24 : 20,
    }));
  }
}

function applyJsonColumnWidths(
  ws: XLSX.WorkSheet,
  rows: Record<string, string | number>[],
  minWidth = 12,
  maxWidth = 52
): void {
  if (rows.length === 0) {
    ws['!cols'] = [{ wch: 42 }];
    return;
  }
  const keys = Object.keys(rows[0]);
  const aoa: (string | number)[][] = [
    keys,
    ...rows.map((r) => keys.map((k) => r[k] ?? '')),
  ];
  applyAoaColumnWidths(ws, aoa, { minWidth, maxWidth, headerRowIndices: [0] });
}

/**
 * Filters payroll rows strictly to clean, resolved entries (no unresolved anomalous or missing days).
 */
export function getCleanPayrollRows(rows: DailyPayrollRow[]): DailyPayrollRow[] {
  return rows.filter(
    (r) => r.isClean && (r.validationStatus === 'valid' || r.validationStatus === 'approved')
  );
}

function getEmployeeWeeklyMonthlyBreakdown(
  employeeId: string,
  sessions: WorkSession[],
  startDate: string,
  endDate: string
) {
  const empSessions = sessions.filter(
    (s) =>
      s.employeeId === employeeId &&
      !s.isOpen &&
      (s.validationStatus === 'valid' || s.validationStatus === 'approved') &&
      s.date >= startDate &&
      s.date <= endDate
  );

  let totalMonthlyHours = 0;
  const weeklyMap: Record<string, number> = {};

  for (const s of empSessions) {
    const hours = (s.workedMinutes || 0) / 60;
    totalMonthlyHours += hours;

    const d = new Date(s.date + 'T00:00:00');
    if (!isNaN(d.getTime())) {
      const day = d.getDay();
      const diff = d.getDate() - day + (day === 0 ? -6 : 1);
      const monday = new Date(d.setDate(diff));
      const mondayIso = monday.toISOString().split('T')[0];
      weeklyMap[mondayIso] = (weeklyMap[mondayIso] || 0) + hours;
    }
  }

  const sortedWeeks = Object.entries(weeklyMap).sort(([a], [b]) => a.localeCompare(b));
  return {
    totalMonthlyHours,
    w1: sortedWeeks[0]?.[1] ?? 0,
    w2: sortedWeeks[1]?.[1] ?? 0,
    w3: sortedWeeks[2]?.[1] ?? 0,
    w4: sortedWeeks[3]?.[1] ?? 0,
    w5: sortedWeeks[4]?.[1] ?? 0,
  };
}

function sortSummariesAlphabetically(
  summaries: EmployeePeriodSummary[]
): EmployeePeriodSummary[] {
  return [...summaries].sort((a, b) => {
    const nameA = `${a.employee.lastName} ${a.employee.firstName}`.toLowerCase();
    const nameB = `${b.employee.lastName} ${b.employee.firstName}`.toLowerCase();
    return nameA.localeCompare(nameB, 'it');
  });
}

function buildEmployeeGroups(
  summaries: EmployeePeriodSummary[],
  sessions: WorkSession[],
  payrollRows: DailyPayrollRow[],
  leaves: LeaveRequest[]
) {
  const sortedSummaries = sortSummariesAlphabetically(summaries);
  const cleanPayroll = getCleanPayrollRows(payrollRows);
  const cleanSessions = sessions
    .filter(
      (sess) =>
        !sess.isOpen &&
        (sess.validationStatus === 'valid' || sess.validationStatus === 'approved')
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.inTimeMs - b.inTimeMs);
  const approvedLeaves = leaves
    .filter((l) => l.status === 'approved')
    .sort((a, b) => a.startDate.localeCompare(b.startDate));

  return sortedSummaries.map((summary) => {
    const empId = summary.employee.id;
    const empPayroll = cleanPayroll
      .filter((r) => r.employeeId === empId)
      .sort((a, b) => a.date.localeCompare(b.date));
    const empSessions = cleanSessions.filter((s) => s.employeeId === empId);
    const empLeaves = approvedLeaves.filter((l) => l.employeeId === empId);
    return {
      summary,
      payroll: empPayroll,
      sessions: empSessions,
      leaves: empLeaves,
    };
  });
}

export function exportReportCSV(
  summaries: EmployeePeriodSummary[],
  sessions: WorkSession[],
  payrollRows: DailyPayrollRow[],
  startDate: string,
  endDate: string,
  leaves: LeaveRequest[] = [],
  options?: {
    includePunchesForEmployee?: {
      employee: Employee;
      allSessions: WorkSession[];
      company?: CompanySettings;
      allLeaves?: LeaveRequest[];
    };
  }
): void {
  const groups = buildEmployeeGroups(summaries, sessions, payrollRows, leaves);
  const lines: string[] = [];

  lines.push(
    [
      'Dipendente',
      'Data',
      'Ore Ordinarie',
      'Straordinario',
      'Ferie',
      'Permessi / ROL',
      'Malattia',
    ]
      .map(escapeCsvCell)
      .join(';')
  );

  for (const { summary: s, payroll } of groups) {
    if (payroll.length === 0) continue;
    let sumOrd = 0;
    let sumOt = 0;
    let sumVac = 0;
    let sumPerm = 0;
    let sumSick = 0;
    for (const row of payroll) {
      sumOrd += row.ordinaryHours;
      sumOt += row.overtimeHours;
      sumVac += row.vacationHours;
      sumPerm += row.permitHours;
      sumSick += row.sickHours;
      lines.push(
        [
          `${s.employee.lastName} ${s.employee.firstName}`,
          formatDateIT(row.date),
          row.ordinaryHours.toFixed(2),
          row.overtimeHours.toFixed(2),
          row.vacationHours.toFixed(2),
          row.permitHours.toFixed(2),
          row.sickHours.toFixed(2),
        ]
          .map(escapeCsvCell)
          .join(';')
      );
    }
    lines.push(
      [
        `TOTALE ${s.employee.lastName} ${s.employee.firstName}`,
        `${payroll.length} gg`,
        sumOrd.toFixed(2),
        sumOt.toFixed(2),
        sumVac.toFixed(2),
        sumPerm.toFixed(2),
        sumSick.toFixed(2),
      ]
        .map(escapeCsvCell)
        .join(';')
    );
  }

  if (options?.includePunchesForEmployee) {
    const { employee, allSessions, company, allLeaves = [] } = options.includePunchesForEmployee;
    lines.push('');
    lines.push(...buildEmployeePunchesCsvLines(employee, allSessions, startDate, endDate, company, allLeaves));
  }

  const csvContent = '\uFEFF' + lines.join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  triggerDownload(blob, `report_buste_paga_${startDate}_${endDate}.csv`);
}

export function exportReportExcel(
  summaries: EmployeePeriodSummary[],
  sessions: WorkSession[],
  leaves: LeaveRequest[],
  payrollRows: DailyPayrollRow[],
  startDate: string,
  endDate: string,
  options?: {
    includePunchesSheet?: boolean;
    employees?: Employee[];
    allSessions?: WorkSession[];
    selectedEmployeeId?: string;
    company?: CompanySettings;
    allLeaves?: LeaveRequest[];
  }
): void {
  const wb = XLSX.utils.book_new();
  const groups = buildEmployeeGroups(summaries, sessions, payrollRows, leaves);

  // Sheet 1: Buste Paga (tabella pulita e ordinata alfabeticamente per dipendente, senza timbrature)
  const payrollHeader = [
    'Dipendente',
    'Data',
    'Ore Ordinarie',
    'Straordinario',
    'Ferie',
    'Permessi / ROL',
    'Malattia',
  ];
  const payrollAoa: (string | number)[][] = [payrollHeader];
  const payrollHeaderIndices: number[] = [0];

  for (const { summary: s, payroll } of groups) {
    if (payroll.length === 0) continue;
    let sumOrd = 0;
    let sumOt = 0;
    let sumVac = 0;
    let sumPerm = 0;
    let sumSick = 0;
    const empDisplayName = `${s.employee.lastName} ${s.employee.firstName}`.trim();

    for (const row of payroll) {
      sumOrd += row.ordinaryHours;
      sumOt += row.overtimeHours;
      sumVac += row.vacationHours;
      sumPerm += row.permitHours;
      sumSick += row.sickHours;
      payrollAoa.push([
        empDisplayName,
        formatDateIT(row.date),
        Number(row.ordinaryHours.toFixed(2)),
        Number(row.overtimeHours.toFixed(2)),
        Number(row.vacationHours.toFixed(2)),
        Number(row.permitHours.toFixed(2)),
        Number(row.sickHours.toFixed(2)),
      ]);
    }

    payrollHeaderIndices.push(payrollAoa.length);
    payrollAoa.push([
      `TOTALE ${empDisplayName}`,
      `${payroll.length} gg`,
      Number(sumOrd.toFixed(2)),
      Number(sumOt.toFixed(2)),
      Number(sumVac.toFixed(2)),
      Number(sumPerm.toFixed(2)),
      Number(sumSick.toFixed(2)),
    ]);
    payrollAoa.push([]);
  }

  if (payrollAoa.length === 1) {
    payrollAoa.push(['Nessuna giornata validata nel periodo selezionato']);
  }

  const wsPayroll = XLSX.utils.aoa_to_sheet(payrollAoa);
  applyAoaColumnWidths(wsPayroll, payrollAoa, {
    minWidth: 13,
    maxWidth: 48,
    headerRowIndices: payrollHeaderIndices,
  });
  XLSX.utils.book_append_sheet(wb, wsPayroll, 'Buste Paga');

  // Sheet 2: Riepilogo Dipendenti (ordinato per cognome e nome)
  const summaryRows = groups.map(({ summary: s }) => {
    const bk = getEmployeeWeeklyMonthlyBreakdown(s.employee.id, sessions, startDate, endDate);
    return {
      Cognome: s.employee.lastName,
      Nome: s.employee.firstName,
      Matricola: s.employee.badgeCode,
      Reparto: s.employee.department,
      Contratto: contractTypeLabel(s.employee.contractType),
      'Ore Settimanali': s.employee.weeklyHours,
      'Totale Periodo (h)': Number(bk.totalMonthlyHours.toFixed(2)),
      'Ore Previste Periodo': Number(s.expectedPeriodHours.toFixed(2)),
      'Ore Lavorate': Number(s.workedHours.toFixed(2)),
      'Ore Ordinarie': Number(s.ordinaryHours.toFixed(2)),
      'Ore Straordinario': Number(s.overtimeHours.toFixed(2)),
      'Ferie Maturate (h)': Number(s.vacationAccruedPeriodHours.toFixed(2)),
      'Ferie Godute (h)': Number(s.vacationTakenHours.toFixed(2)),
      'Ferie Residue (h)': Number(s.vacationBalanceHours.toFixed(2)),
      'Permessi/ROL Maturati (h)': Number(s.permitAccruedPeriodHours.toFixed(2)),
      'Permessi/ROL Goduti (h)': Number(s.permitTakenHours.toFixed(2)),
      'Permessi/ROL Residui (h)': Number(s.permitBalanceHours.toFixed(2)),
      'Malattia (h)': Number(s.sickHours.toFixed(2)),
      'Infortunio (h)': Number(s.injuryHours.toFixed(2)),
    };
  });

  const wsSummary = XLSX.utils.json_to_sheet(
    summaryRows.length > 0 ? summaryRows : [{ Messaggio: 'Nessun dipendente nel filtro selezionato' }]
  );
  applyJsonColumnWidths(wsSummary, summaryRows, 13, 34);
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Riepilogo Dipendenti');

  // Sheet 3: Giustificativi Approvati (ordinati per dipendente)
  const leaveRows: Record<string, string | number>[] = [];
  for (const { summary: s, leaves: empLeaves } of groups) {
    for (const l of empLeaves) {
      leaveRows.push({
        Dipendente: `${s.employee.lastName} ${s.employee.firstName}`,
        Reparto: l.department,
        Tipologia: l.type === 'riposo' ? 'Riposo (Non retribuito)' : leaveTypeLabel(l.type),
        Dal: formatDateIT(l.startDate),
        Al: formatDateIT(l.endDate),
        Ore: l.type === 'riposo' ? 0 : l.hours,
        Stato: 'Approvato',
        'Protocollo INPS/INAIL': l.protocolCode || '-',
        Note: l.notes || '-',
      });
    }
  }

  const wsLeaves = XLSX.utils.json_to_sheet(
    leaveRows.length > 0 ? leaveRows : [{ Messaggio: 'Nessuna assenza approvata nel periodo' }]
  );
  applyJsonColumnWidths(wsLeaves, leaveRows, 13, 42);
  XLSX.utils.book_append_sheet(wb, wsLeaves, 'Giustificativi Approvati');

  if (options?.includePunchesSheet && options.employees && options.employees.length > 0) {
    const wsPunches = buildPunchesWorksheet(
      options.employees,
      options.allSessions ?? sessions,
      startDate,
      endDate,
      options.selectedEmployeeId ?? 'all',
      options.company,
      options.allLeaves ?? leaves
    );
    XLSX.utils.book_append_sheet(wb, wsPunches, 'Timbrature');
  }

  const buffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  triggerDownload(blob, `report_buste_paga_${startDate}_${endDate}.xlsx`);
}

function formatSessionEndTime(sess: WorkSession): string {
  if (!sess.outTimeMs) return 'In corso';
  const baseTime = formatTimeIT(sess.outTimeMs);
  const outIso = formatIsoDate(new Date(sess.outTimeMs));
  return outIso !== sess.date ? `${baseTime} (+1g)` : baseTime;
}

function getDayRestMarker(
  empId: string,
  dayIso: string,
  weekday: number,
  company: { closureFullDays?: number[]; closureHalfDays?: number[] } | undefined,
  leaves: LeaveRequest[],
  hasWorkedOnDay: boolean
): { marker: '' | 'R' | 'R (1/2)'; note: string } {
  if (hasWorkedOnDay) {
    return { marker: '', note: '' };
  }
  const hasApprovedRiposo = leaves.some(
    (lv) =>
      lv.employeeId === empId &&
      lv.status === 'approved' &&
      lv.type === 'riposo' &&
      lv.startDate <= dayIso &&
      lv.endDate >= dayIso
  );
  if (hasApprovedRiposo) {
    return { marker: 'R', note: 'Riposo' };
  }
  const closure = getCompanyClosureForWeekday(company, weekday);
  if (closure === 'full') {
    return { marker: 'R', note: 'Riposo' };
  }
  if (closure === 'half') {
    return { marker: 'R (1/2)', note: 'Riposo (Mezza giornata)' };
  }
  return { marker: '', note: '' };
}

function buildPunchesWorksheet(
  employees: Employee[],
  sessions: WorkSession[],
  startDate: string,
  endDate: string,
  selectedEmployeeId: string = 'all',
  company?: CompanySettings,
  leaves: LeaveRequest[] = []
): XLSX.WorkSheet {
  const safeEnd = endDate >= startDate ? endDate : startDate;
  const scopedEmployees = (
    selectedEmployeeId === 'all'
      ? employees
      : employees.filter((e) => e.id === selectedEmployeeId)
  )
    .slice()
    .sort((a, b) =>
      `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`, 'it')
    );

  const days = listDatesInRange(startDate, safeEnd, 366);
  const aoa: (string | number)[][] = [
    ['FOGLIO TIMBRATURE DIPENDENTI', `Periodo: Dal ${formatDateIT(startDate)} al ${formatDateIT(safeEnd)}`],
    [],
  ];
  const headerRows: number[] = [0];

  if (scopedEmployees.length === 0) {
    aoa.push(['Nessun dipendente trovato per il filtro selezionato']);
  } else {
    let maxDailyShifts = 2;
    const empIds = new Set(scopedEmployees.map((e) => e.id));
    const dayShiftCount = new Map<string, number>();
    for (const sess of sessions) {
      if (!empIds.has(sess.employeeId) || sess.date < startDate || sess.date > safeEnd) continue;
      const key = `${sess.employeeId}_${sess.date}`;
      const nextCount = (dayShiftCount.get(key) || 0) + 1;
      dayShiftCount.set(key, nextCount);
      if (nextCount > maxDailyShifts) maxDailyShifts = nextCount;
    }

    const shiftHeaders: string[] = [];
    for (let i = 1; i <= maxDailyShifts; i++) {
      shiftHeaders.push(`Entrata ${i}`, `Uscita ${i}`);
    }

    for (const emp of scopedEmployees) {
      const empFullName = `${emp.lastName} ${emp.firstName}`.trim();
      headerRows.push(aoa.length);
      aoa.push([
        `DIPENDENTE: ${empFullName}`,
        `Matricola: ${emp.badgeCode}`,
        `Reparto: ${emp.department}`,
      ]);

      headerRows.push(aoa.length);
      aoa.push(['Giorno', 'Data', ...shiftHeaders, 'Ore Totali', 'Note']);

      const empSessions = sessions
        .filter((s) => s.employeeId === emp.id && s.date >= startDate && s.date <= safeEnd)
        .sort((a, b) => a.date.localeCompare(b.date) || a.inTimeMs - b.inTimeMs);

      const sessionsByDate = new Map<string, WorkSession[]>();
      for (const sess of empSessions) {
        const list = sessionsByDate.get(sess.date) || [];
        list.push(sess);
        sessionsByDate.set(sess.date, list);
      }

      let totalEmpMinutes = 0;
      let totalEmpShifts = 0;

      for (const day of days) {
        const dayShifts = sessionsByDate.get(day.iso) || [];
        const hasWorked = dayShifts.length > 0;
        const restInfo = getDayRestMarker(emp.id, day.iso, day.weekday, company, leaves, hasWorked);
        const timeCells: string[] = [];
        let dayMinutes = 0;
        const dayNotes: string[] = [];

        for (let i = 0; i < maxDailyShifts; i++) {
          const shift = dayShifts[i];
          if (shift) {
            totalEmpShifts++;
            timeCells.push(formatTimeIT(shift.inTimeMs), formatSessionEndTime(shift));
            if (!shift.isOpen) {
              dayMinutes += shift.workedMinutes || 0;
            }
            const rawNote = (shift.note || '').toLowerCase();
            if (rawNote.includes('dimenticata') || rawNote.includes('mancata') || rawNote.includes('senza uscita')) {
              dayNotes.push('Dimenticata timbratura');
            } else if (shift.note && shift.note.trim()) {
              dayNotes.push(shift.note.trim());
            }
          } else if (i === 0 && dayShifts.length === 0 && restInfo.marker) {
            timeCells.push(restInfo.marker, restInfo.marker);
          } else {
            timeCells.push('', '');
          }
        }

        if (restInfo.note) {
          dayNotes.push(restInfo.note);
        }

        totalEmpMinutes += dayMinutes;
        const uniqueNotes = Array.from(new Set(dayNotes));
        aoa.push([
          day.dayNum,
          `${day.shortDay} ${formatDateIT(day.iso)}`,
          ...timeCells,
          dayMinutes > 0
            ? formatMinutesAsHHMM(dayMinutes)
            : dayShifts.length === 0 && restInfo.marker
              ? restInfo.marker
              : '',
          uniqueNotes.join(' · '),
        ]);
      }

      headerRows.push(aoa.length);
      const emptyShiftSpacers = Array.from({ length: maxDailyShifts * 2 }, () => '');
      aoa.push([
        'TOTALE',
        `${totalEmpShifts} turni`,
        ...emptyShiftSpacers,
        `${formatMinutesAsHHMM(totalEmpMinutes)} (${(totalEmpMinutes / 60).toFixed(2)}h)`,
        empFullName,
      ]);
      aoa.push([]);
      aoa.push([]);
    }
  }

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  applyAoaColumnWidths(ws, aoa, {
    minWidth: 11,
    maxWidth: 46,
    headerRowIndices: headerRows,
  });
  return ws;
}

/**
 * Dedicated Excel export containing ONLY employee punch records,
 * formatted cleanly with employee header, days 1..31 on the left,
 * and double entry/exit columns (Entrata 1 / Uscita 1 / Entrata 2 / Uscita 2) across the top.
 */
export function exportPunchesExcel(
  employees: Employee[],
  sessions: WorkSession[],
  startDate: string,
  endDate: string,
  selectedEmployeeId: string = 'all',
  company?: CompanySettings,
  leaves: LeaveRequest[] = []
): void {
  const wb = XLSX.utils.book_new();
  const safeEnd = endDate >= startDate ? endDate : startDate;
  const scopedEmployees = (
    selectedEmployeeId === 'all'
      ? employees
      : employees.filter((e) => e.id === selectedEmployeeId)
  )
    .slice()
    .sort((a, b) =>
      `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`, 'it')
    );

  const ws = buildPunchesWorksheet(
    employees,
    sessions,
    startDate,
    safeEnd,
    selectedEmployeeId,
    company,
    leaves
  );
  XLSX.utils.book_append_sheet(wb, ws, 'Timbrature');

  const buffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const empSlug =
    selectedEmployeeId !== 'all' && scopedEmployees[0]
      ? `${scopedEmployees[0].lastName}_${scopedEmployees[0].firstName}`
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '_')
      : 'tutti_dipendenti';
  triggerDownload(blob, `timbrature_${empSlug}_${startDate}_${safeEnd}.xlsx`);
}

export function exportReportPDF(
  company: CompanySettings,
  summaries: EmployeePeriodSummary[],
  sessions: WorkSession[],
  leaves: LeaveRequest[],
  startDate: string,
  endDate: string,
  options?: {
    includeTotals?: boolean;
    includePunches?: boolean;
    payrollRows?: DailyPayrollRow[];
    punchEmployee?: Employee;
    punchSessions?: WorkSession[];
    punchLeaves?: LeaveRequest[];
  }
): void {
  const includeTotals = options?.includeTotals !== false;
  const includePunches = options?.includePunches !== false;
  const payrollRows = options?.payrollRows ?? [];
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const groups = buildEmployeeGroups(summaries, sessions, payrollRows, leaves);

  doc.setFontSize(16);
  doc.setTextColor(15, 23, 42);
  doc.text(company.companyName || 'Azienda', 14, 16);

  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  const subParts = [
    company.vatNumber ? `P.IVA: ${company.vatNumber}` : '',
    company.address || '',
  ].filter(Boolean);
  if (subParts.length > 0) {
    doc.text(subParts.join(' · '), 14, 21);
  }

  const reportHeading =
    includeTotals && !includePunches
      ? `Report Totale Ore e Maturazioni (${formatDateIT(startDate)} - ${formatDateIT(endDate)})`
      : `Report Presenze, Ore Sviluppate e Maturazioni — Unico File Diviso per Dipendente (${formatDateIT(startDate)} - ${formatDateIT(endDate)})`;

  doc.setFontSize(11);
  doc.setTextColor(29, 78, 216);
  doc.text(reportHeading, 14, 28);

  if (includeTotals) {
    autoTable(doc, {
      startY: 32,
      head: [
        [
          'Dipendente',
          'Matricola',
          'Reparto',
          'Contratto (h/s)',
          'Ore Lav.',
          'Straord.',
          'Ferie Mat. (h)',
          'Ferie Res. (h)',
          'Perm./ROL Mat. (h)',
          'Perm./ROL Res. (h)',
          'Malattia (h)',
          'Infortunio (h)',
        ],
      ],
      body: groups.map(({ summary: s }) => [
        `${s.employee.lastName} ${s.employee.firstName}`,
        s.employee.badgeCode,
        s.employee.department,
        `${s.employee.weeklyHours}h`,
        s.workedHours.toFixed(2),
        s.overtimeHours.toFixed(2),
        s.vacationAccruedPeriodHours.toFixed(2),
        s.vacationBalanceHours.toFixed(2),
        s.permitAccruedPeriodHours.toFixed(2),
        s.permitBalanceHours.toFixed(2),
        s.sickHours.toFixed(2),
        s.injuryHours.toFixed(2),
      ]),
      styles: { fontSize: 8, cellPadding: 2.2 },
      headStyles: { fillColor: [15, 23, 42], textColor: 255 },
      alternateRowStyles: { fillColor: [248, 250, 252] },
    });
  }

  for (const { summary: s, sessions: empSessions, payroll: empPayroll, leaves: empLeaves } of groups) {
    const prevY =
      (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 30;
    let cursorY = prevY + 10;
    if (cursorY > 155) {
      doc.addPage();
      cursorY = 16;
    }

    // Employee banner
    doc.setFillColor(45, 37, 31);
    doc.rect(14, cursorY, 269, 8, 'F');
    doc.setFontSize(10);
    doc.setTextColor(255, 255, 255);
    doc.text(
      `${s.employee.lastName} ${s.employee.firstName}  ·  Matricola: ${s.employee.badgeCode}  ·  Reparto: ${s.employee.department}  ·  ${contractTypeLabel(s.employee.contractType)} (${s.employee.weeklyHours}h/sett)`,
      17,
      cursorY + 5.5
    );

    cursorY += 10;

    if (includeTotals) {
      autoTable(doc, {
        startY: cursorY,
        head: [
          [
            'Ore Lavorate',
            'Ore Ordinarie',
            'Straordinario',
            'Ferie God./Res.',
            'Permessi/ROL God./Res.',
            'Malattia (h)',
            'Infortunio (h)',
          ],
        ],
        body: [
          [
            `${s.workedHours.toFixed(2)} h`,
            `${s.ordinaryHours.toFixed(2)} h`,
            `${s.overtimeHours.toFixed(2)} h`,
            `${s.vacationTakenHours.toFixed(2)} / ${s.vacationBalanceHours.toFixed(2)} h`,
            `${s.permitTakenHours.toFixed(2)} / ${s.permitBalanceHours.toFixed(2)} h`,
            `${s.sickHours.toFixed(2)} h`,
            `${s.injuryHours.toFixed(2)} h`,
          ],
        ],
        styles: { fontSize: 8, cellPadding: 2 },
        headStyles: { fillColor: [71, 85, 105], textColor: 255 },
      });

      if (empPayroll.length > 0) {
        const afterKpiY =
          (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ??
          cursorY + 16;
        let sumOrd = 0;
        let sumOt = 0;
        let sumVac = 0;
        let sumPerm = 0;
        let sumSick = 0;
        for (const row of empPayroll) {
          sumOrd += row.ordinaryHours;
          sumOt += row.overtimeHours;
          sumVac += row.vacationHours;
          sumPerm += row.permitHours;
          sumSick += row.sickHours;
        }
        autoTable(doc, {
          startY: afterKpiY + 3,
          head: [
            ['Data', 'Ore Ordinarie', 'Straordinario', 'Ferie', 'Permessi / ROL', 'Malattia', 'Note / ROL Auto'],
          ],
          body: empPayroll.map((row) => [
            formatDateIT(row.date),
            row.ordinaryHours.toFixed(2),
            row.overtimeHours.toFixed(2),
            row.vacationHours.toFixed(2),
            row.permitHours.toFixed(2),
            row.sickHours.toFixed(2),
            row.notesAndAnomalies || '-',
          ]),
          foot: [
            [
              `TOTALE (${empPayroll.length} gg)`,
              sumOrd.toFixed(2),
              sumOt.toFixed(2),
              sumVac.toFixed(2),
              sumPerm.toFixed(2),
              sumSick.toFixed(2),
              '',
            ],
          ],
          styles: { fontSize: 8, cellPadding: 1.8 },
          headStyles: { fillColor: [29, 78, 216], textColor: 255 },
          footStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
          alternateRowStyles: { fillColor: [248, 250, 252] },
        });
      }

      if (empLeaves.length > 0) {
        const afterPrevY =
          (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ??
          cursorY + 25;
        autoTable(doc, {
          startY: afterPrevY + 3,
          head: [['Giustificativo', 'Dal', 'Al', 'Ore', 'Stato', 'Protocollo INPS/INAIL', 'Note']],
          body: empLeaves.map((l) => [
            l.type === 'riposo' ? 'Riposo (R · Non retribuito)' : leaveTypeLabel(l.type),
            formatDateIT(l.startDate),
            formatDateIT(l.endDate),
            l.type === 'riposo' ? '0.0' : l.hours.toFixed(1),
            'Approvato',
            l.protocolCode || '-',
            l.notes || '-',
          ]),
          styles: { fontSize: 8, cellPadding: 2 },
          headStyles: { fillColor: [51, 65, 85], textColor: 255 },
        });
      }
    }

    if (includePunches && !options?.punchEmployee) {
      const afterPreviousY =
        (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ??
        cursorY + 2;
      const totalMin = empSessions.reduce((acc, x) => acc + x.workedMinutes, 0);
      const totalOtMin = empSessions.reduce((acc, x) => acc + x.overtimeMinutes, 0);

      autoTable(doc, {
        startY: afterPreviousY + 3,
        head: [
          ['Data', 'Entrata', 'Uscita', 'Terminale Entrata', 'Terminale Uscita', 'Durata', 'Straord.', 'Stato', 'Note'],
        ],
        body:
          empSessions.length > 0
            ? empSessions.map((sess) => [
                formatDateIT(sess.date),
                formatTimeIT(sess.inTimeMs),
                sess.outTimeMs ? formatTimeIT(sess.outTimeMs) : 'In corso',
                sess.inTerminal,
                sess.outTerminal,
                formatMinutesAsHHMM(sess.workedMinutes),
                (sess.overtimeMinutes / 60).toFixed(2) + ' h',
                validationStatusLabel(sess.validationStatus),
                sess.note || '-',
              ])
            : [['-', '-', '-', '-', '-', '00:00', '0.00 h', '-', 'Nessuna timbratura validata nel periodo']],
        ...(empSessions.length > 0
          ? {
              foot: [
                [
                  `Totale (${empSessions.length} turni)`,
                  '',
                  '',
                  '',
                  '',
                  formatMinutesAsHHMM(totalMin),
                  (totalOtMin / 60).toFixed(2) + ' h',
                  '',
                  '',
                ],
              ],
              footStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
            }
          : {}),
        styles: { fontSize: 8, cellPadding: 2 },
        headStyles: { fillColor: [29, 78, 216], textColor: 255 },
        alternateRowStyles: { fillColor: [248, 250, 252] },
      });
    }
  }

  if (includePunches && options?.punchEmployee && options?.punchSessions) {
    doc.addPage();
    appendEmployeePunchesPdfContent(
      doc,
      company,
      options.punchEmployee,
      options.punchSessions,
      startDate,
      endDate,
      options.punchLeaves ?? leaves
    );
  }

  doc.save(
    includeTotals && !includePunches
      ? `totale_ore_${startDate}_${endDate}.pdf`
      : `report_presenze_${startDate}_${endDate}.pdf`
  );
}

function buildEmployeePunchesCsvLines(
  employee: Employee,
  sessions: WorkSession[],
  startDate: string,
  endDate: string,
  company?: CompanySettings,
  leaves: LeaveRequest[] = []
): string[] {
  const safeEnd = endDate >= startDate ? endDate : startDate;
  const days = listDatesInRange(startDate, safeEnd, 366);
  const empSessions = sessions
    .filter((s) => s.employeeId === employee.id && s.date >= startDate && s.date <= safeEnd)
    .sort((a, b) => a.date.localeCompare(b.date) || a.inTimeMs - b.inTimeMs);

  let maxDailyShifts = 2;
  const byDate = new Map<string, WorkSession[]>();
  for (const s of empSessions) {
    const arr = byDate.get(s.date) || [];
    arr.push(s);
    byDate.set(s.date, arr);
    if (arr.length > maxDailyShifts) maxDailyShifts = arr.length;
  }

  const shiftHeaders: string[] = [];
  for (let i = 1; i <= maxDailyShifts; i++) {
    shiftHeaders.push(`Entrata ${i}`, `Uscita ${i}`);
  }

  const empName = `${employee.lastName} ${employee.firstName}`.trim();
  const lines: string[] = [
    [`TIMBRATURE: ${empName}`, `Matricola: ${employee.badgeCode}`, `Periodo: ${formatDateIT(startDate)} - ${formatDateIT(safeEnd)}`]
      .map(escapeCsvCell)
      .join(';'),
    ['Giorno', 'Data', ...shiftHeaders, 'Ore Totali', 'Note']
      .map(escapeCsvCell)
      .join(';'),
  ];

  let totalMinutes = 0;
  let totalShifts = 0;

  for (const day of days) {
    const dayShifts = byDate.get(day.iso) || [];
    const hasWorked = dayShifts.length > 0;
    const restInfo = getDayRestMarker(employee.id, day.iso, day.weekday, company, leaves, hasWorked);
    const timeCells: string[] = [];
    let dayMin = 0;
    const dayNotes: string[] = [];

    for (let i = 0; i < maxDailyShifts; i++) {
      const sh = dayShifts[i];
      if (sh) {
        totalShifts++;
        timeCells.push(formatTimeIT(sh.inTimeMs), formatSessionEndTime(sh));
        if (!sh.isOpen) dayMin += sh.workedMinutes || 0;
        const rawNote = (sh.note || '').toLowerCase();
        if (rawNote.includes('dimenticata') || rawNote.includes('mancata') || rawNote.includes('senza uscita')) {
          dayNotes.push('Dimenticata timbratura');
        } else if (sh.note?.trim()) {
          dayNotes.push(sh.note.trim());
        }
      } else if (i === 0 && dayShifts.length === 0 && restInfo.marker) {
        timeCells.push(restInfo.marker, restInfo.marker);
      } else {
        timeCells.push('', '');
      }
    }

    if (restInfo.note) {
      dayNotes.push(restInfo.note);
    }

    totalMinutes += dayMin;
    lines.push(
      [
        day.dayNum,
        `${day.shortDay} ${formatDateIT(day.iso)}`,
        ...timeCells,
        dayMin > 0
          ? formatMinutesAsHHMM(dayMin)
          : dayShifts.length === 0 && restInfo.marker
            ? restInfo.marker
            : '',
        Array.from(new Set(dayNotes)).join(' · '),
      ]
        .map(escapeCsvCell)
        .join(';')
    );
  }

  const emptyShiftCols = Array.from({ length: maxDailyShifts * 2 }, () => '');
  lines.push(
    [
      'TOTALE',
      `${totalShifts} turni`,
      ...emptyShiftCols,
      `${formatMinutesAsHHMM(totalMinutes)} (${(totalMinutes / 60).toFixed(2)}h)`,
      empName,
    ]
      .map(escapeCsvCell)
      .join(';')
  );

  return lines;
}

/**
 * Ephemeral CSV download of an employee's punches for a selected date range (nothing persisted).
 */
export function exportEmployeePunchesCSV(
  employee: Employee,
  sessions: WorkSession[],
  startDate: string,
  endDate: string,
  company?: CompanySettings,
  leaves: LeaveRequest[] = []
): void {
  const safeEnd = endDate >= startDate ? endDate : startDate;
  const empName = `${employee.lastName} ${employee.firstName}`.trim();
  const lines = buildEmployeePunchesCsvLines(
    employee,
    sessions,
    startDate,
    safeEnd,
    company,
    leaves
  );
  const csvContent = '\uFEFF' + lines.join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const slug = empName.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  triggerDownload(blob, `timbrature_${slug}_${startDate}_${safeEnd}.csv`);
}

function appendEmployeePunchesPdfContent(
  doc: jsPDF,
  company: CompanySettings,
  employee: Employee,
  sessions: WorkSession[],
  startDate: string,
  endDate: string,
  leaves: LeaveRequest[] = []
): void {
  const safeEnd = endDate >= startDate ? endDate : startDate;
  const days = listDatesInRange(startDate, safeEnd, 366);
  const empSessions = sessions
    .filter((s) => s.employeeId === employee.id && s.date >= startDate && s.date <= safeEnd)
    .sort((a, b) => a.date.localeCompare(b.date) || a.inTimeMs - b.inTimeMs);

  let maxDailyShifts = 2;
  const byDate = new Map<string, WorkSession[]>();
  for (const s of empSessions) {
    const arr = byDate.get(s.date) || [];
    arr.push(s);
    byDate.set(s.date, arr);
    if (arr.length > maxDailyShifts) maxDailyShifts = arr.length;
  }

  const empName = `${employee.lastName} ${employee.firstName}`.trim();

  doc.setFontSize(15);
  doc.setTextColor(45, 37, 31);
  doc.text(company.companyName || 'Azienda', 14, 15);

  doc.setFontSize(10);
  doc.setTextColor(107, 99, 91);
  doc.text(
    `Foglio Timbrature — ${empName} · Matricola: ${employee.badgeCode} · Reparto: ${employee.department}`,
    14,
    21
  );

  doc.setFontSize(9);
  doc.setTextColor(214, 63, 52);
  doc.text(`Periodo: Dal ${formatDateIT(startDate)} al ${formatDateIT(safeEnd)}`, 14, 27);

  const shiftHeaders: string[] = [];
  for (let i = 1; i <= maxDailyShifts; i++) {
    shiftHeaders.push(`Entrata ${i}`, `Uscita ${i}`);
  }

  let totalMinutes = 0;
  let totalShifts = 0;

  const body = days.map((day) => {
    const dayShifts = byDate.get(day.iso) || [];
    const hasWorked = dayShifts.length > 0;
    const restInfo = getDayRestMarker(employee.id, day.iso, day.weekday, company, leaves, hasWorked);
    const timeCells: string[] = [];
    let dayMin = 0;
    const dayNotes: string[] = [];

    for (let i = 0; i < maxDailyShifts; i++) {
      const sh = dayShifts[i];
      if (sh) {
        totalShifts++;
        timeCells.push(formatTimeIT(sh.inTimeMs), formatSessionEndTime(sh));
        if (!sh.isOpen) dayMin += sh.workedMinutes || 0;
        const rawNote = (sh.note || '').toLowerCase();
        if (rawNote.includes('dimenticata') || rawNote.includes('mancata') || rawNote.includes('senza uscita')) {
          dayNotes.push('Dimenticata timbratura');
        } else if (sh.note?.trim()) {
          dayNotes.push(sh.note.trim());
        }
      } else if (i === 0 && dayShifts.length === 0 && restInfo.marker) {
        timeCells.push(restInfo.marker, restInfo.marker);
      } else {
        timeCells.push('', '');
      }
    }

    if (restInfo.note) {
      dayNotes.push(restInfo.note);
    }

    totalMinutes += dayMin;
    return [
      String(day.dayNum),
      `${day.shortDay} ${formatDateIT(day.iso)}`,
      ...timeCells,
      dayMin > 0
        ? formatMinutesAsHHMM(dayMin)
        : dayShifts.length === 0 && restInfo.marker
          ? restInfo.marker
          : '',
      Array.from(new Set(dayNotes)).join(' · '),
    ];
  });

  const emptyShiftCols = Array.from({ length: maxDailyShifts * 2 }, () => '');

  autoTable(doc, {
    startY: 31,
    head: [['Giorno', 'Data', ...shiftHeaders, 'Ore Totali', 'Note']],
    body,
    foot: [
      [
        'TOTALE',
        `${totalShifts} turni`,
        ...emptyShiftCols,
        `${formatMinutesAsHHMM(totalMinutes)} (${(totalMinutes / 60).toFixed(2)}h)`,
        empName,
      ],
    ],
    styles: { fontSize: 8, cellPadding: 1.8 },
    headStyles: { fillColor: [45, 37, 31], textColor: 255 },
    footStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
  });
}

/**
 * Ephemeral PDF download of an employee's punches for a selected date range (nothing persisted).
 */
export function exportEmployeePunchesPDF(
  company: CompanySettings,
  employee: Employee,
  sessions: WorkSession[],
  startDate: string,
  endDate: string,
  leaves: LeaveRequest[] = []
): void {
  const safeEnd = endDate >= startDate ? endDate : startDate;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  appendEmployeePunchesPdfContent(
    doc,
    company,
    employee,
    sessions,
    startDate,
    safeEnd,
    leaves
  );
  const empName = `${employee.lastName} ${employee.firstName}`.trim();
  const slug = empName.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  doc.save(`timbrature_${slug}_${startDate}_${safeEnd}.pdf`);
}

