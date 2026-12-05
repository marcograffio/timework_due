import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import type {
  CompanySettings,
  DailyPayrollRow,
  EmployeePeriodSummary,
  LeaveRequest,
  WorkSession,
} from '../types';
import {
  contractTypeLabel,
  formatDateIT,
  formatMinutesAsHHMM,
  formatTimeIT,
  leaveTypeLabel,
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
  leaves: LeaveRequest[] = []
): void {
  const groups = buildEmployeeGroups(summaries, sessions, payrollRows, leaves);
  const lines: string[] = [];

  lines.push('REPORT PRESENZE E BUSTE PAGA — UNICO FILE DIVISO PER DIPENDENTE');
  lines.push(`Periodo;Dal ${formatDateIT(startDate)} al ${formatDateIT(endDate)}`);
  lines.push('');

  lines.push('RIEPILOGO GENERALE DIPENDENTI');
  lines.push(
    [
      'Cognome',
      'Nome',
      'Matricola',
      'Reparto',
      'Contratto',
      'Ore Sett.',
      'Totale Mese / Periodo (h)',
      'Sett. 1 (Lun-Dom)',
      'Sett. 2 (Lun-Dom)',
      'Sett. 3 (Lun-Dom)',
      'Sett. 4 (Lun-Dom)',
      'Sett. 5 (Lun-Dom)',
      'Ore Sviluppate',
      'Ore Ordinarie',
      'Straordinari',
      'Ferie Maturate Periodo (h)',
      'Ferie Residue (h)',
      'Permessi / ROL Maturati Periodo (h)',
      'Permessi / ROL Residui (h)',
      'Malattia (h)',
      'Infortunio (h)',
    ]
      .map(escapeCsvCell)
      .join(';')
  );

  for (const { summary: s } of groups) {
    const bk = getEmployeeWeeklyMonthlyBreakdown(s.employee.id, sessions, startDate, endDate);
    lines.push(
      [
        s.employee.lastName,
        s.employee.firstName,
        s.employee.badgeCode,
        s.employee.department,
        contractTypeLabel(s.employee.contractType),
        s.employee.weeklyHours,
        bk.totalMonthlyHours.toFixed(2),
        bk.w1.toFixed(2),
        bk.w2.toFixed(2),
        bk.w3.toFixed(2),
        bk.w4.toFixed(2),
        bk.w5.toFixed(2),
        s.workedHours.toFixed(2),
        s.ordinaryHours.toFixed(2),
        s.overtimeHours.toFixed(2),
        s.vacationAccruedPeriodHours.toFixed(2),
        s.vacationBalanceHours.toFixed(2),
        s.permitAccruedPeriodHours.toFixed(2),
        s.permitBalanceHours.toFixed(2),
        s.sickHours.toFixed(2),
        s.injuryHours.toFixed(2),
      ]
        .map(escapeCsvCell)
        .join(';')
    );
  }

  for (const { summary: s, payroll, sessions: empSessions, leaves: empLeaves } of groups) {
    lines.push('');
    lines.push('');
    lines.push(
      [
        `DIPENDENTE: ${s.employee.lastName} ${s.employee.firstName}`,
        `Matricola: ${s.employee.badgeCode}`,
        `Reparto: ${s.employee.department}`,
        `Contratto: ${contractTypeLabel(s.employee.contractType)} (${s.employee.weeklyHours}h/sett)`,
        `Periodo: ${formatDateIT(startDate)} - ${formatDateIT(endDate)}`,
      ]
        .map(escapeCsvCell)
        .join(';')
    );
    lines.push(
      [
        'Riepilogo Dipendente',
        `Ore Lavorate: ${s.workedHours.toFixed(2)}h`,
        `Ordinarie: ${s.ordinaryHours.toFixed(2)}h`,
        `Straordinario: ${s.overtimeHours.toFixed(2)}h`,
        `Ferie Godute: ${s.vacationTakenHours.toFixed(2)}h`,
        `Permessi/ROL Goduti: ${s.permitTakenHours.toFixed(2)}h`,
        `Malattia: ${s.sickHours.toFixed(2)}h`,
        `Infortunio: ${s.injuryHours.toFixed(2)}h`,
      ]
        .map(escapeCsvCell)
        .join(';')
    );

    lines.push('TRACCIATO GIORNALIERO BUSTE PAGA (RECORD VALIDATI)');
    lines.push(
      [
        'Dipendente',
        'Data',
        'Ore Ordinarie',
        'Straordinario',
        'Ferie',
        'Permessi / ROL',
        'Malattia',
        'Note/Anomalie',
        'Stato Validazione',
      ]
        .map(escapeCsvCell)
        .join(';')
    );

    if (payroll.length === 0) {
      lines.push(escapeCsvCell('Nessuna giornata validata nel periodo selezionato'));
    } else {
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
            row.employeeName,
            formatDateIT(row.date),
            row.ordinaryHours.toFixed(2),
            row.overtimeHours.toFixed(2),
            row.vacationHours.toFixed(2),
            row.permitHours.toFixed(2),
            row.sickHours.toFixed(2),
            row.notesAndAnomalies || '-',
            validationStatusLabel(row.validationStatus),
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
          '',
          '',
        ]
          .map(escapeCsvCell)
          .join(';')
      );
    }

    lines.push('DETTAGLIO TIMBRATURE QR VALIDATE');
    lines.push(
      [
        'Data',
        'Dipendente',
        'Matricola',
        'Reparto',
        'Entrata',
        'Uscita',
        'Terminale Entrata',
        'Terminale Uscita',
        'Durata (h)',
        'Straordinario (h)',
        'Verifica GPS',
        'Stato Validazione',
        'Note',
      ]
        .map(escapeCsvCell)
        .join(';')
    );

    if (empSessions.length === 0) {
      lines.push(escapeCsvCell('Nessuna timbratura QR validata nel periodo'));
    } else {
      let sumWorkedMin = 0;
      let sumOtMin = 0;
      for (const sess of empSessions) {
        sumWorkedMin += sess.workedMinutes;
        sumOtMin += sess.overtimeMinutes;
        lines.push(
          [
            formatDateIT(sess.date),
            sess.employeeName,
            sess.badgeCode,
            sess.department,
            formatTimeIT(sess.inTimeMs),
            sess.outTimeMs ? formatTimeIT(sess.outTimeMs) : 'In corso',
            sess.inTerminal,
            sess.outTerminal,
            (sess.workedMinutes / 60).toFixed(2),
            (sess.overtimeMinutes / 60).toFixed(2),
            sess.geoLabel || 'Non richiesta',
            validationStatusLabel(sess.validationStatus),
            sess.note || '-',
          ]
            .map(escapeCsvCell)
            .join(';')
        );
      }
      lines.push(
        [
          'TOTALE TIMBRATURE',
          `${s.employee.lastName} ${s.employee.firstName}`,
          s.employee.badgeCode,
          `${empSessions.length} turni`,
          '',
          '',
          '',
          '',
          (sumWorkedMin / 60).toFixed(2),
          (sumOtMin / 60).toFixed(2),
          '',
          '',
          formatMinutesAsHHMM(sumWorkedMin),
        ]
          .map(escapeCsvCell)
          .join(';')
      );
    }

    if (empLeaves.length > 0) {
      lines.push('GIUSTIFICATIVI APPROVATI');
      lines.push(
        ['Dipendente', 'Tipologia', 'Dal', 'Al', 'Ore', 'Protocollo INPS/INAIL', 'Note']
          .map(escapeCsvCell)
          .join(';')
      );
      for (const l of empLeaves) {
        lines.push(
          [
            l.employeeName,
            leaveTypeLabel(l.type),
            formatDateIT(l.startDate),
            formatDateIT(l.endDate),
            l.hours.toFixed(2),
            l.protocolCode || '-',
            l.notes || '-',
          ]
            .map(escapeCsvCell)
            .join(';')
        );
      }
    }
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
  endDate: string
): void {
  const wb = XLSX.utils.book_new();
  const groups = buildEmployeeGroups(summaries, sessions, payrollRows, leaves);

  // Sheet 1: Unico foglio chiaramente diviso per dipendente
  const perEmployeeAoa: (string | number)[][] = [
    ['REPORT PRESENZE E BUSTE PAGA — DIVISO PER DIPENDENTE'],
    [`Periodo: Dal ${formatDateIT(startDate)} al ${formatDateIT(endDate)}`],
    [],
  ];

  if (groups.length === 0) {
    perEmployeeAoa.push(['Nessun dipendente nel filtro selezionato']);
  } else {
    for (const { summary: s, payroll, sessions: empSessions, leaves: empLeaves } of groups) {
      const bk = getEmployeeWeeklyMonthlyBreakdown(s.employee.id, sessions, startDate, endDate);
      perEmployeeAoa.push([
        `DIPENDENTE: ${s.employee.lastName} ${s.employee.firstName}`,
        `Matricola: ${s.employee.badgeCode}`,
        `Reparto: ${s.employee.department}`,
        `Contratto: ${contractTypeLabel(s.employee.contractType)}`,
        `Ore Sett.: ${s.employee.weeklyHours}h`,
        `Totale Periodo: ${bk.totalMonthlyHours.toFixed(2)}h`,
      ]);
      perEmployeeAoa.push([
        'Riepilogo',
        `Ore Lavorate: ${s.workedHours.toFixed(2)}h`,
        `Ordinarie: ${s.ordinaryHours.toFixed(2)}h`,
        `Straordinari: ${s.overtimeHours.toFixed(2)}h`,
        `Ferie God./Res.: ${s.vacationTakenHours.toFixed(2)}h / ${s.vacationBalanceHours.toFixed(2)}h`,
        `Permessi/ROL God./Res.: ${s.permitTakenHours.toFixed(2)}h / ${s.permitBalanceHours.toFixed(2)}h`,
        `Malattia: ${s.sickHours.toFixed(2)}h`,
        `Infortunio: ${s.injuryHours.toFixed(2)}h`,
      ]);
      perEmployeeAoa.push([
        'Data',
        'Dipendente',
        'Ore Ordinarie (h)',
        'Straordinario (h)',
        'Ferie (h)',
        'Permessi / ROL (h)',
        'Malattia (h)',
        'Note / Anomalie',
        'Stato Validazione',
      ]);

      if (payroll.length === 0) {
        perEmployeeAoa.push(['-', `${s.employee.lastName} ${s.employee.firstName}`, 0, 0, 0, 0, 0, 'Nessuna giornata validata', '-']);
      } else {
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
          perEmployeeAoa.push([
            formatDateIT(row.date),
            row.employeeName,
            Number(row.ordinaryHours.toFixed(2)),
            Number(row.overtimeHours.toFixed(2)),
            Number(row.vacationHours.toFixed(2)),
            Number(row.permitHours.toFixed(2)),
            Number(row.sickHours.toFixed(2)),
            row.notesAndAnomalies || '-',
            validationStatusLabel(row.validationStatus),
          ]);
        }
        perEmployeeAoa.push([
          'SUBTOTALE BUSTE PAGA',
          `${s.employee.lastName} ${s.employee.firstName}`,
          Number(sumOrd.toFixed(2)),
          Number(sumOt.toFixed(2)),
          Number(sumVac.toFixed(2)),
          Number(sumPerm.toFixed(2)),
          Number(sumSick.toFixed(2)),
          `${payroll.length} giornate`,
          '',
        ]);
      }

      perEmployeeAoa.push([
        'Timbratura Data',
        'Entrata',
        'Uscita',
        'Terminale Entrata',
        'Terminale Uscita',
        'Ore Lavorate (h)',
        'Durata (HH:MM)',
        'Straordinario (h)',
        'Note',
      ]);
      if (empSessions.length === 0) {
        perEmployeeAoa.push(['Nessuna timbratura validata nel periodo']);
      } else {
        let sumMin = 0;
        let sumOtMin = 0;
        for (const sess of empSessions) {
          sumMin += sess.workedMinutes;
          sumOtMin += sess.overtimeMinutes;
          perEmployeeAoa.push([
            formatDateIT(sess.date),
            formatTimeIT(sess.inTimeMs),
            sess.outTimeMs ? formatTimeIT(sess.outTimeMs) : 'In corso',
            sess.inTerminal,
            sess.outTerminal,
            Number((sess.workedMinutes / 60).toFixed(2)),
            formatMinutesAsHHMM(sess.workedMinutes),
            Number((sess.overtimeMinutes / 60).toFixed(2)),
            sess.note || '-',
          ]);
        }
        perEmployeeAoa.push([
          'SUBTOTALE TIMBRATURE',
          `${empSessions.length} turni`,
          '',
          '',
          '',
          Number((sumMin / 60).toFixed(2)),
          formatMinutesAsHHMM(sumMin),
          Number((sumOtMin / 60).toFixed(2)),
          '',
        ]);
      }

      if (empLeaves.length > 0) {
        perEmployeeAoa.push(['Giustificativo', 'Dal', 'Al', 'Ore', 'Protocollo INPS/INAIL', 'Note']);
        for (const l of empLeaves) {
          perEmployeeAoa.push([
            leaveTypeLabel(l.type),
            formatDateIT(l.startDate),
            formatDateIT(l.endDate),
            l.hours,
            l.protocolCode || '-',
            l.notes || '-',
          ]);
        }
      }

      perEmployeeAoa.push([]);
      perEmployeeAoa.push([]);
    }
  }

  const wsPerEmployee = XLSX.utils.aoa_to_sheet(perEmployeeAoa);
  XLSX.utils.book_append_sheet(wb, wsPerEmployee, 'Diviso per Dipendente');

  // Sheet 2: Riepilogo Contratti
  const summaryRows = groups.map(({ summary: s }) => {
    const bk = getEmployeeWeeklyMonthlyBreakdown(s.employee.id, sessions, startDate, endDate);
    return {
      Cognome: s.employee.lastName,
      Nome: s.employee.firstName,
      Matricola: s.employee.badgeCode,
      Reparto: s.employee.department,
      Contratto: contractTypeLabel(s.employee.contractType),
      CCNL: s.employee.ccnlLevel,
      'Ore Settimanali': s.employee.weeklyHours,
      'Totale Mese / Periodo (h)': Number(bk.totalMonthlyHours.toFixed(2)),
      'Settimana 1 (Lun-Dom)': Number(bk.w1.toFixed(2)),
      'Settimana 2 (Lun-Dom)': Number(bk.w2.toFixed(2)),
      'Settimana 3 (Lun-Dom)': Number(bk.w3.toFixed(2)),
      'Settimana 4 (Lun-Dom)': Number(bk.w4.toFixed(2)),
      'Settimana 5 (Lun-Dom)': Number(bk.w5.toFixed(2)),
      'Ore Previste Periodo': Number(s.expectedPeriodHours.toFixed(2)),
      'Ore Sviluppate': Number(s.workedHours.toFixed(2)),
      'Ore Ordinarie': Number(s.ordinaryHours.toFixed(2)),
      'Ore Straordinario': Number(s.overtimeHours.toFixed(2)),
      'Ferie Maturate Periodo (h)': Number(s.vacationAccruedPeriodHours.toFixed(2)),
      'Ferie Godute Periodo (h)': Number(s.vacationTakenHours.toFixed(2)),
      'Residuo Ferie Totale (h)': Number(s.vacationBalanceHours.toFixed(2)),
      'Residuo Ferie (gg)': Number(s.vacationBalanceDays.toFixed(2)),
      'Permessi / ROL Maturati Periodo (h)': Number(s.permitAccruedPeriodHours.toFixed(2)),
      'Permessi / ROL Goduti Periodo (h)': Number(s.permitTakenHours.toFixed(2)),
      'Residuo Permessi / ROL Totale (h)': Number(s.permitBalanceHours.toFixed(2)),
      'Malattia (h)': Number(s.sickHours.toFixed(2)),
      'Infortunio (h)': Number(s.injuryHours.toFixed(2)),
    };
  });

  const wsSummary = XLSX.utils.json_to_sheet(
    summaryRows.length > 0 ? summaryRows : [{ Messaggio: 'Nessun dipendente nel filtro selezionato' }]
  );
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Riepilogo Contratti');

  // Sheet 3: Buste Paga (raggruppate e con subtotale per dipendente)
  const payrollGroupedRows: Record<string, string | number>[] = [];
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
      payrollGroupedRows.push({
        Dipendente: row.employeeName,
        Data: formatDateIT(row.date),
        'Ore Ordinarie': Number(row.ordinaryHours.toFixed(2)),
        Straordinario: Number(row.overtimeHours.toFixed(2)),
        Ferie: Number(row.vacationHours.toFixed(2)),
        'Permessi / ROL': Number(row.permitHours.toFixed(2)),
        Malattia: Number(row.sickHours.toFixed(2)),
        'Note/Anomalie': row.notesAndAnomalies || '-',
        'Stato Validazione': validationStatusLabel(row.validationStatus),
      });
    }
    payrollGroupedRows.push({
      Dipendente: `TOTALE ${s.employee.lastName} ${s.employee.firstName}`,
      Data: `${payroll.length} gg`,
      'Ore Ordinarie': Number(sumOrd.toFixed(2)),
      Straordinario: Number(sumOt.toFixed(2)),
      Ferie: Number(sumVac.toFixed(2)),
      'Permessi / ROL': Number(sumPerm.toFixed(2)),
      Malattia: Number(sumSick.toFixed(2)),
      'Note/Anomalie': '',
      'Stato Validazione': '',
    });
  }

  const wsPayroll = XLSX.utils.json_to_sheet(
    payrollGroupedRows.length > 0
      ? payrollGroupedRows
      : [{ Messaggio: 'Nessuna giornata validata nel periodo selezionato' }]
  );
  XLSX.utils.book_append_sheet(wb, wsPayroll, 'Buste Paga');

  // Sheet 4: Dettaglio Timbrature (raggruppate per dipendente)
  const sessionGroupedRows: Record<string, string | number>[] = [];
  for (const { summary: s, sessions: empSessions } of groups) {
    if (empSessions.length === 0) continue;
    let sumMin = 0;
    let sumOtMin = 0;
    for (const sess of empSessions) {
      sumMin += sess.workedMinutes;
      sumOtMin += sess.overtimeMinutes;
      sessionGroupedRows.push({
        Dipendente: sess.employeeName,
        Matricola: sess.badgeCode,
        Reparto: sess.department,
        Data: formatDateIT(sess.date),
        'Ora Entrata': formatTimeIT(sess.inTimeMs),
        'Ora Uscita': sess.outTimeMs ? formatTimeIT(sess.outTimeMs) : 'In corso',
        'Terminale Entrata': sess.inTerminal,
        'Terminale Uscita': sess.outTerminal,
        'Ore Lavorate': Number((sess.workedMinutes / 60).toFixed(2)),
        'Durata Formattata': formatMinutesAsHHMM(sess.workedMinutes),
        'Ore Straordinario': Number((sess.overtimeMinutes / 60).toFixed(2)),
        'Verifica GPS': sess.geoLabel || 'Non richiesta',
        'Stato Validazione': validationStatusLabel(sess.validationStatus),
        Note: sess.note,
      });
    }
    sessionGroupedRows.push({
      Dipendente: `TOTALE ${s.employee.lastName} ${s.employee.firstName}`,
      Matricola: s.employee.badgeCode,
      Reparto: s.employee.department,
      Data: `${empSessions.length} turni`,
      'Ora Entrata': '',
      'Ora Uscita': '',
      'Terminale Entrata': '',
      'Terminale Uscita': '',
      'Ore Lavorate': Number((sumMin / 60).toFixed(2)),
      'Durata Formattata': formatMinutesAsHHMM(sumMin),
      'Ore Straordinario': Number((sumOtMin / 60).toFixed(2)),
      'Verifica GPS': '',
      'Stato Validazione': '',
      Note: '',
    });
  }

  const wsSessions = XLSX.utils.json_to_sheet(
    sessionGroupedRows.length > 0
      ? sessionGroupedRows
      : [{ Messaggio: 'Nessuna timbratura validata nel periodo' }]
  );
  XLSX.utils.book_append_sheet(wb, wsSessions, 'Dettaglio Timbrature');

  // Sheet 5: Giustificativi Approvati (ordinati per dipendente)
  const leaveRows: Record<string, string | number>[] = [];
  for (const { leaves: empLeaves } of groups) {
    for (const l of empLeaves) {
      leaveRows.push({
        Dipendente: l.employeeName,
        Reparto: l.department,
        Tipologia: leaveTypeLabel(l.type),
        Dal: formatDateIT(l.startDate),
        Al: formatDateIT(l.endDate),
        Ore: l.hours,
        Stato: 'Approvato',
        'Protocollo INPS/INAIL': l.protocolCode,
        Note: l.notes,
      });
    }
  }

  const wsLeaves = XLSX.utils.json_to_sheet(
    leaveRows.length > 0 ? leaveRows : [{ Messaggio: 'Nessuna assenza approvata nel periodo' }]
  );
  XLSX.utils.book_append_sheet(wb, wsLeaves, 'Giustificativi Approvati');

  const buffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  triggerDownload(blob, `report_buste_paga_${startDate}_${endDate}.xlsx`);
}

export function exportReportPDF(
  company: CompanySettings,
  summaries: EmployeePeriodSummary[],
  sessions: WorkSession[],
  leaves: LeaveRequest[],
  startDate: string,
  endDate: string
): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const groups = buildEmployeeGroups(summaries, sessions, [], leaves);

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

  doc.setFontSize(11);
  doc.setTextColor(29, 78, 216);
  doc.text(
    `Report Presenze, Ore Sviluppate e Maturazioni — Unico File Diviso per Dipendente (${formatDateIT(startDate)} - ${formatDateIT(endDate)})`,
    14,
    28
  );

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

  for (const { summary: s, sessions: empSessions, leaves: empLeaves } of groups) {
    const prevY =
      (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 180;
    let cursorY = prevY + 12;
    if (cursorY > 150) {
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

    // Compact KPI row for this employee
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

    const afterKpiY =
      (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ??
      cursorY + 16;

    const totalMin = empSessions.reduce((acc, x) => acc + x.workedMinutes, 0);
    const totalOtMin = empSessions.reduce((acc, x) => acc + x.overtimeMinutes, 0);

    autoTable(doc, {
      startY: afterKpiY + 3,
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

    if (empLeaves.length > 0) {
      const afterSessY =
        (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ??
        afterKpiY + 25;
      autoTable(doc, {
        startY: afterSessY + 3,
        head: [['Giustificativo', 'Dal', 'Al', 'Ore', 'Stato', 'Protocollo INPS/INAIL', 'Note']],
        body: empLeaves.map((l) => [
          leaveTypeLabel(l.type),
          formatDateIT(l.startDate),
          formatDateIT(l.endDate),
          l.hours.toFixed(1),
          'Approvato',
          l.protocolCode || '-',
          l.notes || '-',
        ]),
        styles: { fontSize: 8, cellPadding: 2 },
        headStyles: { fillColor: [51, 65, 85], textColor: 255 },
      });
    }
  }

  doc.save(`report_presenze_${startDate}_${endDate}.pdf`);
}
