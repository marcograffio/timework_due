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

function getEmployeeWeeklyMonthlyBreakdown(employeeId: string, sessions: WorkSession[], startDate: string, endDate: string) {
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

export function exportReportCSV(
  summaries: EmployeePeriodSummary[],
  sessions: WorkSession[],
  payrollRows: DailyPayrollRow[],
  startDate: string,
  endDate: string
): void {
  const cleanPayroll = getCleanPayrollRows(payrollRows);
  const lines: string[] = [];

  lines.push('TRACCIATO BUSTE PAGA PULITO (SOLO RECORD VALIDATI E GIUSTIFICATIVI INCLUSI)');
  lines.push(`Periodo;${formatDateIT(startDate)} - ${formatDateIT(endDate)}`);
  lines.push(
    [
      'Dipendente',
      'Data',
      'Ore Ordinarie',
      'Straordinario',
      'Ferie',
      'Permessi',
      'Malattia',
      'Note/Anomalie',
      'Stato Validazione',
    ].join(';')
  );

  for (const row of cleanPayroll) {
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

  lines.push('');
  lines.push('RIEPILOGO ORE E MATURAZIONI CONTRATTUALI');
  lines.push(
    [
      'Nome',
      'Cognome',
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
      'Permessi Maturati Periodo (h)',
      'Permessi Residui (h)',
      'Malattia (h)',
      'Infortunio (h)',
    ].join(';')
  );

  for (const s of summaries) {
    const bk = getEmployeeWeeklyMonthlyBreakdown(s.employee.id, sessions, startDate, endDate);
    lines.push(
      [
        s.employee.firstName,
        s.employee.lastName,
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

  lines.push('');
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
    ].join(';')
  );

  const cleanSessions = sessions.filter(
    (sess) =>
      !sess.isOpen &&
      (sess.validationStatus === 'valid' || sess.validationStatus === 'approved')
  );

  for (const sess of cleanSessions) {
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
        sess.note,
      ]
        .map(escapeCsvCell)
        .join(';')
    );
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
  const cleanPayroll = getCleanPayrollRows(payrollRows);

  const payrollSheetRows = cleanPayroll.map((row) => ({
    Dipendente: row.employeeName,
    Data: formatDateIT(row.date),
    'Ore Ordinarie': Number(row.ordinaryHours.toFixed(2)),
    Straordinario: Number(row.overtimeHours.toFixed(2)),
    Ferie: Number(row.vacationHours.toFixed(2)),
    Permessi: Number(row.permitHours.toFixed(2)),
    Malattia: Number(row.sickHours.toFixed(2)),
    'Note/Anomalie': row.notesAndAnomalies || '-',
    'Stato Validazione': validationStatusLabel(row.validationStatus),
  }));

  const wsPayroll = XLSX.utils.json_to_sheet(
    payrollSheetRows.length > 0
      ? payrollSheetRows
      : [{ Messaggio: 'Nessuna giornata validata nel periodo selezionato' }]
  );
  XLSX.utils.book_append_sheet(wb, wsPayroll, 'Buste Paga');

  const summaryRows = summaries.map((s) => {
    const bk = getEmployeeWeeklyMonthlyBreakdown(s.employee.id, sessions, startDate, endDate);
    return {
      Nome: s.employee.firstName,
      Cognome: s.employee.lastName,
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
      'Permessi Maturati Periodo (h)': Number(s.permitAccruedPeriodHours.toFixed(2)),
      'Permessi Goduti Periodo (h)': Number(s.permitTakenHours.toFixed(2)),
      'Residuo Permessi Totale (h)': Number(s.permitBalanceHours.toFixed(2)),
      'Malattia (h)': Number(s.sickHours.toFixed(2)),
      'Infortunio (h)': Number(s.injuryHours.toFixed(2)),
    };
  });

  const wsSummary = XLSX.utils.json_to_sheet(
    summaryRows.length > 0 ? summaryRows : [{ Messaggio: 'Nessun dipendente nel filtro selezionato' }]
  );
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Riepilogo Contratti');

  const cleanSessions = sessions.filter(
    (sess) =>
      !sess.isOpen &&
      (sess.validationStatus === 'valid' || sess.validationStatus === 'approved')
  );

  const sessionRows = cleanSessions.map((sess) => ({
    Data: formatDateIT(sess.date),
    Dipendente: sess.employeeName,
    Matricola: sess.badgeCode,
    Reparto: sess.department,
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
  }));

  const wsSessions = XLSX.utils.json_to_sheet(
    sessionRows.length > 0 ? sessionRows : [{ Messaggio: 'Nessuna timbratura validata nel periodo' }]
  );
  XLSX.utils.book_append_sheet(wb, wsSessions, 'Dettaglio Timbrature');

  const approvedLeaves = leaves.filter((l) => l.status === 'approved');
  const leaveRows = approvedLeaves.map((l) => ({
    Dipendente: l.employeeName,
    Reparto: l.department,
    Tipologia: leaveTypeLabel(l.type),
    Dal: formatDateIT(l.startDate),
    Al: formatDateIT(l.endDate),
    Ore: l.hours,
    Stato: 'Approvato',
    'Protocollo INPS/INAIL': l.protocolCode,
    Note: l.notes,
  }));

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
    `Report Presenze, Ore Sviluppate e Maturazioni (${formatDateIT(startDate)} - ${formatDateIT(endDate)})`,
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
        'Perm. Mat. (h)',
        'Perm. Res. (h)',
        'Malattia (h)',
        'Infortunio (h)',
      ],
    ],
    body: summaries.map((s) => [
      `${s.employee.firstName} ${s.employee.lastName}`,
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

  const cleanSessions = sessions.filter(
    (sess) =>
      !sess.isOpen &&
      (sess.validationStatus === 'valid' || sess.validationStatus === 'approved')
  );

  const afterFirstY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 80;
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text('Dettaglio Timbrature QR Validate', 14, afterFirstY + 10);

  autoTable(doc, {
    startY: afterFirstY + 13,
    head: [['Data', 'Dipendente', 'Reparto', 'Entrata', 'Uscita', 'Terminale', 'Durata', 'Stato', 'Note']],
    body: cleanSessions.map((sess) => [
      formatDateIT(sess.date),
      sess.employeeName,
      sess.department,
      formatTimeIT(sess.inTimeMs),
      sess.outTimeMs ? formatTimeIT(sess.outTimeMs) : 'In corso',
      sess.inTerminal,
      formatMinutesAsHHMM(sess.workedMinutes),
      validationStatusLabel(sess.validationStatus),
      sess.note || '-',
    ]),
    styles: { fontSize: 8, cellPadding: 2 },
    headStyles: { fillColor: [29, 78, 216], textColor: 255 },
    alternateRowStyles: { fillColor: [248, 250, 252] },
  });

  const approvedLeaves = leaves.filter((l) => l.status === 'approved');
  if (approvedLeaves.length > 0) {
    const afterSecondY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 140;
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    doc.text('Giustificativi Approvati (Ferie, Permessi, Malattia, Infortuni)', 14, afterSecondY + 10);

    autoTable(doc, {
      startY: afterSecondY + 13,
      head: [['Dipendente', 'Tipo', 'Dal', 'Al', 'Ore', 'Stato', 'Protocollo INPS/INAIL', 'Note']],
      body: approvedLeaves.map((l) => [
        l.employeeName,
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

  doc.save(`report_presenze_${startDate}_${endDate}.pdf`);
}
