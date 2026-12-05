import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import type {
  CompanySettings,
  DailyPayrollRow,
  Employee,
  EmployeePeriodSummary,
  LeaveRequest,
  SavedReport,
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

function getItalianDayName(isoDate: string): string {
  if (!isoDate || isoDate.length !== 10) return '';
  const d = new Date(isoDate + 'T12:00:00');
  const days = ['Domenica', 'Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato'];
  return days[d.getDay()] || '';
}

export function exportReportCSV(
  summaries: EmployeePeriodSummary[],
  sessions: WorkSession[],
  payrollRows: DailyPayrollRow[],
  startDate: string,
  endDate: string
): void {
  const cleanPayroll = getCleanPayrollRows(payrollRows);
  const cleanSessions = sessions.filter(
    (sess) =>
      !sess.isOpen &&
      (sess.validationStatus === 'valid' || sess.validationStatus === 'approved')
  );
  const lines: string[] = [];

  lines.push('REPORT ORE E PRESENZE - SUDDIVISO PER SINGOLO DIPENDENTE');
  lines.push(`Periodo;${formatDateIT(startDate)} - ${formatDateIT(endDate)}`);
  lines.push(`Numero Dipendenti;${summaries.length}`);
  lines.push('');

  // 1. SEZIONE DETTAGLIATA PER SINGOLO DIPENDENTE
  lines.push('========================================================================');
  lines.push('SEZIONE 1: ORE E TIMBRATURE DETTAGLIATE PER SINGOLO DIPENDENTE');
  lines.push('========================================================================');
  lines.push('');

  for (const s of summaries) {
    const empPayroll = cleanPayroll.filter((r) => r.employeeId === s.employee.id);
    const empSessions = cleanSessions.filter((sess) => sess.employeeId === s.employee.id);

    lines.push(
      `>>> DIPENDENTE;${s.employee.lastName} ${s.employee.firstName};Matricola;${s.employee.badgeCode};Reparto;${s.employee.department};Contratto;${contractTypeLabel(s.employee.contractType)} (${s.employee.weeklyHours}h/sett)`
    );
    lines.push(
      `Riepilogo Dipendente;Ore Previste: ${s.expectedPeriodHours.toFixed(2)}h;Ore Lavorate: ${s.workedHours.toFixed(2)}h;Ordinarie: ${s.ordinaryHours.toFixed(2)}h;Straordinario: ${s.overtimeHours.toFixed(2)}h;Ferie Residue: ${s.vacationBalanceHours.toFixed(2)}h;Permessi Residui: ${s.permitBalanceHours.toFixed(2)}h;Malattia: ${s.sickHours.toFixed(2)}h`
    );
    lines.push(
      [
        'Data',
        'Giorno',
        'Ore Ordinarie',
        'Straordinario',
        'Ferie (h)',
        'Permessi (h)',
        'Malattia (h)',
        'Timbrature (IN - OUT)',
        'Terminale Sede',
        'Stato Validazione',
        'Note / Giustificativi',
      ].join(';')
    );

    if (empPayroll.length === 0) {
      lines.push(';Nessuna attività registrata nel periodo;');
    } else {
      for (const row of empPayroll) {
        const daySessions = empSessions.filter((ds) => ds.date === row.date);
        const inOutTimes = daySessions
          .map(
            (ds) =>
              `${formatTimeIT(ds.inTimeMs)} - ${
                ds.outTimeMs ? formatTimeIT(ds.outTimeMs) : 'In corso'
              }`
          )
          .join(' | ');
        const terminals = Array.from(
          new Set(daySessions.map((ds) => ds.inTerminal).filter(Boolean))
        ).join(', ');
        lines.push(
          [
            formatDateIT(row.date),
            getItalianDayName(row.date),
            row.ordinaryHours.toFixed(2),
            row.overtimeHours.toFixed(2),
            row.vacationHours.toFixed(2),
            row.permitHours.toFixed(2),
            row.sickHours.toFixed(2),
            inOutTimes || '-',
            terminals || '-',
            validationStatusLabel(row.validationStatus),
            row.notesAndAnomalies || '-',
          ]
            .map(escapeCsvCell)
            .join(';')
        );
      }
    }

    lines.push(
      [
        `TOTALE ${s.employee.lastName.toUpperCase()}`,
        '',
        s.ordinaryHours.toFixed(2),
        s.overtimeHours.toFixed(2),
        s.vacationTakenHours.toFixed(2),
        s.permitTakenHours.toFixed(2),
        s.sickHours.toFixed(2),
        `${empSessions.length} timbrature`,
        '',
        'Confermato',
        `Totale Lavorate: ${s.workedHours.toFixed(2)}h`,
      ]
        .map(escapeCsvCell)
        .join(';')
    );
    lines.push('');
  }

  // 2. SEZIONE RIEPILOGO GENERALE AZIENDALE
  lines.push('========================================================================');
  lines.push('SEZIONE 2: RIEPILOGO GENERALE CONTRATTI E SALDI AZIENDALI');
  lines.push('========================================================================');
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

  // 3. SEZIONE TRACCIATO BUSTE PAGA CONSOLIDATO
  lines.push('');
  lines.push('========================================================================');
  lines.push('SEZIONE 3: TRACCIATO BUSTE PAGA CONSOLIDATO (PER CONSULENTE DEL LAVORO)');
  lines.push('========================================================================');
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
  const cleanSessions = sessions.filter(
    (sess) =>
      !sess.isOpen &&
      (sess.validationStatus === 'valid' || sess.validationStatus === 'approved')
  );
  const approvedLeaves = leaves.filter((l) => l.status === 'approved');

  const autoFitColumns = (ws: XLSX.WorkSheet, data: Record<string, unknown>[]) => {
    if (!data || data.length === 0) return;
    const keys = Object.keys(data[0]);
    const cols = keys.map((key) => {
      let maxLen = key.length;
      for (const row of data) {
        const val = row[key];
        const str = val !== undefined && val !== null ? String(val) : '';
        if (str.length > maxLen) {
          maxLen = str.length;
        }
      }
      return { wch: Math.max(maxLen + 4, 16) };
    });
    ws['!cols'] = cols;
  };

  // 1. SCHEDA 1: RIEPILOGO GENERALE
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

  const summaryData =
    summaryRows.length > 0
      ? summaryRows
      : [{ Messaggio: 'Nessun dipendente nel filtro selezionato' }];
  const wsSummary = XLSX.utils.json_to_sheet(summaryData);
  autoFitColumns(wsSummary, summaryData as Record<string, unknown>[]);
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Riepilogo Generale');

  // 2. SCHEDE INDIVIDUALI PER CIASCUN DIPENDENTE (UN TAB DEDICATO PER OGNI DIPENDENTE)
  const usedSheetNames = new Set<string>([
    'Riepilogo Generale',
    'Buste Paga (Tutti)',
    'Dettaglio Timbrature',
    'Giustificativi Approvati',
  ]);

  for (const s of summaries) {
    const empPayroll = cleanPayroll.filter((r) => r.employeeId === s.employee.id);
    const empSessions = cleanSessions.filter((sess) => sess.employeeId === s.employee.id);

    let baseName = `${s.employee.lastName} ${s.employee.firstName}`
      .replace(/[\\/?*[\]]/g, '')
      .trim()
      .slice(0, 26);
    if (!baseName) baseName = `Dip_${s.employee.badgeCode}`.slice(0, 26);
    let sheetName = baseName;
    let counter = 2;
    while (usedSheetNames.has(sheetName)) {
      const suffix = `_${counter}`;
      sheetName = baseName.slice(0, 31 - suffix.length) + suffix;
      counter++;
    }
    usedSheetNames.add(sheetName);

    const empRows = empPayroll.map((r) => {
      const daySessions = empSessions.filter((ds) => ds.date === r.date);
      const inOutTimes = daySessions
        .map(
          (ds) =>
            `${formatTimeIT(ds.inTimeMs)} - ${
              ds.outTimeMs ? formatTimeIT(ds.outTimeMs) : 'In corso'
            }`
        )
        .join(' | ');
      const terminals = Array.from(
        new Set(daySessions.map((ds) => ds.inTerminal).filter(Boolean))
      ).join(', ');
      return {
        Data: formatDateIT(r.date),
        Giorno: getItalianDayName(r.date),
        'Ore Ordinarie': Number(r.ordinaryHours.toFixed(2)),
        'Ore Straordinario': Number(r.overtimeHours.toFixed(2)),
        'Ferie (h)': Number(r.vacationHours.toFixed(2)),
        'Permessi (h)': Number(r.permitHours.toFixed(2)),
        'Malattia (h)': Number(r.sickHours.toFixed(2)),
        'Timbrature (IN - OUT)': inOutTimes || '-',
        'Terminale Sede': terminals || '-',
        'Stato Validazione': validationStatusLabel(r.validationStatus),
        'Note / Giustificativo': r.notesAndAnomalies || '-',
      };
    });

    if (empRows.length > 0) {
      empRows.push({
        Data: 'TOTALE DIPENDENTE',
        Giorno: `${empPayroll.length} giornate`,
        'Ore Ordinarie': Number(s.ordinaryHours.toFixed(2)),
        'Ore Straordinario': Number(s.overtimeHours.toFixed(2)),
        'Ferie (h)': Number(s.vacationTakenHours.toFixed(2)),
        'Permessi (h)': Number(s.permitTakenHours.toFixed(2)),
        'Malattia (h)': Number(s.sickHours.toFixed(2)),
        'Timbrature (IN - OUT)': `${empSessions.length} timbrature`,
        'Terminale Sede': `Contratto: ${s.employee.weeklyHours}h/sett`,
        'Stato Validazione': 'Confermato',
        'Note / Giustificativo': `Ore complessive: ${s.workedHours.toFixed(
          2
        )}h (Ferie Res: ${s.vacationBalanceHours.toFixed(1)}h)`,
      });
    } else {
      empRows.push({
        Data: 'Nessuna attività registrata',
        Giorno: '-',
        'Ore Ordinarie': 0,
        'Ore Straordinario': 0,
        'Ferie (h)': 0,
        'Permessi (h)': 0,
        'Malattia (h)': 0,
        'Timbrature (IN - OUT)': '-',
        'Terminale Sede': '-',
        'Stato Validazione': '-',
        'Note / Giustificativo': 'Nessuna timbratura nel periodo',
      });
    }

    const wsEmp = XLSX.utils.json_to_sheet(empRows);
    autoFitColumns(wsEmp, empRows as Record<string, unknown>[]);
    XLSX.utils.book_append_sheet(wb, wsEmp, sheetName);
  }

  // 3. SCHEDA BUSTE PAGA CONSOLIDATA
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

  const payrollData =
    payrollSheetRows.length > 0
      ? payrollSheetRows
      : [{ Messaggio: 'Nessuna giornata validata nel periodo selezionato' }];
  const wsPayroll = XLSX.utils.json_to_sheet(payrollData);
  autoFitColumns(wsPayroll, payrollData as Record<string, unknown>[]);
  XLSX.utils.book_append_sheet(wb, wsPayroll, 'Buste Paga (Tutti)');

  // 4. SCHEDA DETTAGLIO TIMBRATURE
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

  const sessionData =
    sessionRows.length > 0
      ? sessionRows
      : [{ Messaggio: 'Nessuna timbratura validata nel periodo' }];
  const wsSessions = XLSX.utils.json_to_sheet(sessionData);
  autoFitColumns(wsSessions, sessionData as Record<string, unknown>[]);
  XLSX.utils.book_append_sheet(wb, wsSessions, 'Dettaglio Timbrature');

  // 5. SCHEDA GIUSTIFICATIVI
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

  const leaveData =
    leaveRows.length > 0
      ? leaveRows
      : [{ Messaggio: 'Nessuna assenza approvata nel periodo' }];
  const wsLeaves = XLSX.utils.json_to_sheet(leaveData);
  autoFitColumns(wsLeaves, leaveData as Record<string, unknown>[]);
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
  const cleanSessions = sessions.filter(
    (sess) =>
      !sess.isOpen &&
      (sess.validationStatus === 'valid' || sess.validationStatus === 'approved')
  );
  const approvedLeaves = leaves.filter((l) => l.status === 'approved');

  // ==========================================
  // PAGINA 1: RIEPILOGO GENERALE AZIENDALE
  // ==========================================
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

  doc.setFontSize(12);
  doc.setTextColor(29, 78, 216);
  doc.text(
    `Report Mensile Presenze e Maturazioni (${formatDateIT(startDate)} - ${formatDateIT(endDate)})`,
    14,
    28
  );

  doc.setFontSize(9);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Riepilogo Generale Aziendale (${summaries.length} dipendenti) · Pagine successive suddivise per singolo dipendente`,
    14,
    33
  );

  autoTable(doc, {
    startY: 36,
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

  if (approvedLeaves.length > 0) {
    const afterLeavesY =
      (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 120;
    if (afterLeavesY < 160) {
      doc.setFontSize(10);
      doc.setTextColor(15, 23, 42);
      doc.text(
        'Giustificativi Aziendali Approvati nel Periodo',
        14,
        afterLeavesY + 8
      );

      autoTable(doc, {
        startY: afterLeavesY + 11,
        head: [['Dipendente', 'Tipo', 'Dal', 'Al', 'Ore', 'Stato', 'Protocollo', 'Note']],
        body: approvedLeaves.slice(0, 8).map((l) => [
          l.employeeName,
          leaveTypeLabel(l.type),
          formatDateIT(l.startDate),
          formatDateIT(l.endDate),
          l.hours.toFixed(1),
          'Approvato',
          l.protocolCode || '-',
          l.notes || '-',
        ]),
        styles: { fontSize: 7.5, cellPadding: 1.8 },
        headStyles: { fillColor: [51, 65, 85], textColor: 255 },
      });
    }
  }

  // ==============================================================
  // PAGINE SUCCESSIVE: UNA SCHEDA INDIVIDUALE PER CIASCUN DIPENDENTE
  // ==============================================================
  for (const s of summaries) {
    doc.addPage('a4', 'landscape');
    const empSessions = cleanSessions.filter((sess) => sess.employeeId === s.employee.id);

    // Intestazione dipendente
    doc.setFontSize(9);
    doc.setTextColor(100, 116, 139);
    doc.text(`PresenzeQR · ${company.companyName || 'Azienda'}`, 14, 12);
    doc.text(`Periodo: ${formatDateIT(startDate)} - ${formatDateIT(endDate)}`, 235, 12);

    doc.setFontSize(14);
    doc.setTextColor(15, 23, 42);
    doc.text(
      `SCHEDA INDIVIDUALE: ${s.employee.lastName.toUpperCase()} ${s.employee.firstName}`,
      14,
      19
    );

    doc.setFontSize(9);
    doc.setTextColor(71, 85, 105);
    doc.text(
      `Matricola: ${s.employee.badgeCode}   |   Reparto: ${s.employee.department}   |   Contratto: ${contractTypeLabel(s.employee.contractType)} (${s.employee.weeklyHours}h/sett. - ${s.employee.workDaysPerWeek} gg/sett.)   |   CCNL: ${s.employee.ccnlLevel || 'N.D.'}`,
      14,
      25
    );

    // Box KPI Sintetici del dipendente
    doc.setFillColor(241, 245, 249);
    doc.roundedRect(14, 28, 269, 11, 2, 2, 'F');
    doc.setFontSize(8.5);
    doc.setTextColor(30, 41, 59);
    doc.text(
      `Ore Previste: ${s.expectedPeriodHours.toFixed(2)}h   ·   Ore Lavorate: ${s.workedHours.toFixed(2)}h   ·   Ordinarie: ${s.ordinaryHours.toFixed(2)}h   ·   Straordinario: ${s.overtimeHours.toFixed(2)}h   ·   Ferie Residue: ${s.vacationBalanceHours.toFixed(1)}h (${s.vacationBalanceDays.toFixed(1)} gg)   ·   ROL Residui: ${s.permitBalanceHours.toFixed(1)}h   ·   Malattia: ${s.sickHours.toFixed(1)}h`,
      17,
      35.5
    );

    const empTableRows = empSessions.map((sess) => [
      formatDateIT(sess.date),
      getItalianDayName(sess.date),
      formatTimeIT(sess.inTimeMs),
      sess.outTimeMs ? formatTimeIT(sess.outTimeMs) : 'In corso',
      sess.inTerminal,
      sess.outTerminal || '-',
      (sess.workedMinutes / 60).toFixed(2),
      (sess.overtimeMinutes / 60).toFixed(2),
      validationStatusLabel(sess.validationStatus),
      sess.note || '-',
    ]);

    // Rigo totale
    empTableRows.push([
      'TOTALE',
      `${empSessions.length} timbrature`,
      '',
      '',
      '',
      '',
      s.workedHours.toFixed(2),
      s.overtimeHours.toFixed(2),
      'Confermato',
      `Totale Periodo: ${s.workedHours.toFixed(2)}h`,
    ]);

    autoTable(doc, {
      startY: 42,
      head: [
        [
          'Data',
          'Giorno',
          'Entrata',
          'Uscita',
          'Terminale IN',
          'Terminale OUT',
          'Ore Lav.',
          'Straord.',
          'Stato',
          'Note / Giustificativo',
        ],
      ],
      body: empTableRows,
      styles: { fontSize: 7.5, cellPadding: 1.8 },
      headStyles: { fillColor: [29, 78, 216], textColor: 255 },
      alternateRowStyles: { fillColor: [248, 250, 252] },
    });

    const finalTableY =
      (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 150;
    const signY = Math.min(finalTableY + 14, 192);

    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text('Firma del Dipendente per presa visione:', 20, signY);
    doc.line(20, signY + 6, 95, signY + 6);

    doc.text('Firma Datore di Lavoro / Responsabile HR:', 180, signY);
    doc.line(180, signY + 6, 265, signY + 6);
  }

  doc.save(`report_presenze_${startDate}_${endDate}.pdf`);
}

interface SnapshotEmployeeRow {
  employeeId?: string;
  firstName?: string;
  lastName?: string;
  name?: string;
  badgeCode?: string;
  department?: string;
  contractType?: Employee['contractType'];
  ccnlLevel?: string;
  weeklyHours?: number;
  expectedPeriodHours?: number;
  workedHours?: number;
  ordinaryHours?: number;
  overtimeHours?: number;
  vacationAccruedPeriodHours?: number;
  vacationTakenHours?: number;
  vacationBalanceHours?: number;
  vacationBalanceDays?: number;
  permitAccruedPeriodHours?: number;
  permitTakenHours?: number;
  permitBalanceHours?: number;
  sickHours?: number;
  injuryHours?: number;
  congedoHours?: number;
}

interface SnapshotPayrollRow {
  id?: string;
  employeeId?: string;
  employeeName?: string;
  badgeCode?: string;
  department?: string;
  date?: string;
  ordinaryHours?: number;
  overtimeHours?: number;
  vacationHours?: number;
  permitHours?: number;
  sickHours?: number;
  injuryHours?: number;
  congedoHours?: number;
  notesAndAnomalies?: string;
  validationStatus?: DailyPayrollRow['validationStatus'];
}

interface SnapshotSessionRow {
  id?: string;
  employeeId?: string;
  employeeName?: string;
  badgeCode?: string;
  department?: string;
  date?: string;
  inTimeMs?: number;
  outTimeMs?: number | null;
  inTerminal?: string;
  outTerminal?: string;
  workedMinutes?: number;
  ordinaryMinutes?: number;
  overtimeMinutes?: number;
  geoLabel?: string;
  validationStatus?: WorkSession['validationStatus'];
  note?: string;
}

interface SnapshotLeaveRow {
  id?: string;
  employeeId?: string;
  employeeName?: string;
  department?: string;
  type?: LeaveRequest['type'];
  startDate?: string;
  endDate?: string;
  hours?: number;
  status?: LeaveRequest['status'];
  protocolCode?: string;
  notes?: string;
}

interface ReportSnapshotPayload {
  companyName?: string;
  vatNumber?: string;
  address?: string;
  periodStart?: string;
  periodEnd?: string;
  generatedAt?: string;
  totals?: {
    employees?: number;
    sessions?: number;
    cleanPayrollRows?: number;
    totalWorkedHours?: number;
    totalOvertimeHours?: number;
  };
  employees?: SnapshotEmployeeRow[];
  payrollRows?: SnapshotPayrollRow[];
  sessions?: SnapshotSessionRow[];
  leaves?: SnapshotLeaveRow[];
}

const MAX_SAVED_REPORT_JSON_CHARS = 58_000;

export function buildSavedReportSnapshotJson(params: {
  company: CompanySettings;
  startDate: string;
  endDate: string;
  summaries: EmployeePeriodSummary[];
  sessions: WorkSession[];
  payrollRows: DailyPayrollRow[];
  leaves: LeaveRequest[];
  totalWorkedHours: number;
  totalOvertimeHours: number;
}): string {
  const {
    company,
    startDate,
    endDate,
    summaries,
    sessions,
    payrollRows,
    leaves,
    totalWorkedHours,
    totalOvertimeHours,
  } = params;

  const cleanPayroll = getCleanPayrollRows(payrollRows);
  const cleanSessions = sessions.filter(
    (sess) =>
      !sess.isOpen &&
      (sess.validationStatus === 'valid' || sess.validationStatus === 'approved')
  );
  const approvedLeaves = leaves.filter((l) => l.status === 'approved');

  const employeeRows: SnapshotEmployeeRow[] = summaries.map((s) => ({
    employeeId: s.employee.id,
    firstName: s.employee.firstName,
    lastName: s.employee.lastName,
    name: `${s.employee.firstName} ${s.employee.lastName}`.trim(),
    badgeCode: s.employee.badgeCode,
    department: s.employee.department,
    contractType: s.employee.contractType,
    ccnlLevel: s.employee.ccnlLevel,
    weeklyHours: s.employee.weeklyHours,
    expectedPeriodHours: Number(s.expectedPeriodHours.toFixed(2)),
    workedHours: Number(s.workedHours.toFixed(2)),
    ordinaryHours: Number(s.ordinaryHours.toFixed(2)),
    overtimeHours: Number(s.overtimeHours.toFixed(2)),
    vacationAccruedPeriodHours: Number(s.vacationAccruedPeriodHours.toFixed(2)),
    vacationTakenHours: Number(s.vacationTakenHours.toFixed(2)),
    vacationBalanceHours: Number(s.vacationBalanceHours.toFixed(2)),
    vacationBalanceDays: Number(s.vacationBalanceDays.toFixed(2)),
    permitAccruedPeriodHours: Number(s.permitAccruedPeriodHours.toFixed(2)),
    permitTakenHours: Number(s.permitTakenHours.toFixed(2)),
    permitBalanceHours: Number(s.permitBalanceHours.toFixed(2)),
    sickHours: Number(s.sickHours.toFixed(2)),
    injuryHours: Number(s.injuryHours.toFixed(2)),
    congedoHours: Number(s.congedoHours.toFixed(2)),
  }));

  const serializedPayroll: SnapshotPayrollRow[] = cleanPayroll.map((r) => ({
    id: r.id,
    employeeId: r.employeeId,
    employeeName: r.employeeName,
    badgeCode: r.badgeCode,
    department: r.department,
    date: r.date,
    ordinaryHours: Number(r.ordinaryHours.toFixed(2)),
    overtimeHours: Number(r.overtimeHours.toFixed(2)),
    vacationHours: Number(r.vacationHours.toFixed(2)),
    permitHours: Number(r.permitHours.toFixed(2)),
    sickHours: Number(r.sickHours.toFixed(2)),
    injuryHours: Number(r.injuryHours.toFixed(2)),
    congedoHours: Number(r.congedoHours.toFixed(2)),
    notesAndAnomalies: r.notesAndAnomalies || '',
    validationStatus: r.validationStatus,
  }));

  const serializedSessions: SnapshotSessionRow[] = cleanSessions.map((sess) => ({
    id: sess.id,
    employeeId: sess.employeeId,
    employeeName: sess.employeeName,
    badgeCode: sess.badgeCode,
    department: sess.department,
    date: sess.date,
    inTimeMs: sess.inTimeMs,
    outTimeMs: sess.outTimeMs,
    inTerminal: sess.inTerminal,
    outTerminal: sess.outTerminal,
    workedMinutes: sess.workedMinutes,
    ordinaryMinutes: sess.ordinaryMinutes,
    overtimeMinutes: sess.overtimeMinutes,
    geoLabel: sess.geoLabel || '',
    validationStatus: sess.validationStatus,
    note: sess.note || '',
  }));

  const serializedLeaves: SnapshotLeaveRow[] = approvedLeaves.map((l) => ({
    id: l.id,
    employeeId: l.employeeId,
    employeeName: l.employeeName,
    department: l.department,
    type: l.type,
    startDate: l.startDate,
    endDate: l.endDate,
    hours: l.hours,
    status: l.status,
    protocolCode: l.protocolCode || '',
    notes: l.notes || '',
  }));

  const buildPayload = (
    pRows: SnapshotPayrollRow[],
    sRows: SnapshotSessionRow[],
    lRows: SnapshotLeaveRow[],
    eRows: SnapshotEmployeeRow[]
  ): ReportSnapshotPayload => ({
    companyName: company.companyName,
    vatNumber: company.vatNumber,
    address: company.address,
    periodStart: startDate,
    periodEnd: endDate,
    generatedAt: new Date().toISOString(),
    totals: {
      employees: summaries.length,
      sessions: sessions.length,
      cleanPayrollRows: cleanPayroll.length,
      totalWorkedHours,
      totalOvertimeHours,
    },
    employees: eRows,
    payrollRows: pRows,
    sessions: sRows,
    leaves: lRows,
  });

  // 1. Full rich snapshot
  let json = JSON.stringify(
    buildPayload(serializedPayroll, serializedSessions, serializedLeaves, employeeRows)
  );
  if (json.length <= MAX_SAVED_REPORT_JSON_CHARS) return json;

  // 2. Trim sessions if needed while preserving payroll rows & employee summary
  json = JSON.stringify(
    buildPayload(
      serializedPayroll,
      serializedSessions.slice(0, 60),
      serializedLeaves,
      employeeRows
    )
  );
  if (json.length <= MAX_SAVED_REPORT_JSON_CHARS) return json;

  // 3. Trim payroll & sessions while keeping all employees & approved leaves
  json = JSON.stringify(
    buildPayload(
      serializedPayroll.slice(0, 80),
      [],
      serializedLeaves.slice(0, 40),
      employeeRows
    )
  );
  if (json.length <= MAX_SAVED_REPORT_JSON_CHARS) return json;

  // 4. Compact employee-level snapshot only
  json = JSON.stringify(buildPayload([], [], [], employeeRows));
  if (json.length <= MAX_SAVED_REPORT_JSON_CHARS) return json;

  return json.slice(0, MAX_SAVED_REPORT_JSON_CHARS);
}

export function exportSavedReportAs(
  report: SavedReport,
  format: 'xlsx' | 'csv' | 'pdf',
  fallbackCompany: CompanySettings
): void {
  let parsed: ReportSnapshotPayload = {};
  try {
    parsed = JSON.parse(report.summaryJson || '{}') as ReportSnapshotPayload;
  } catch {
    parsed = {};
  }

  const startDate = parsed.periodStart || report.startDate;
  const endDate = parsed.periodEnd || report.endDate;

  const snapshotCompany: CompanySettings = {
    ...fallbackCompany,
    companyName: parsed.companyName || fallbackCompany.companyName || 'Azienda',
    vatNumber: parsed.vatNumber ?? fallbackCompany.vatNumber ?? '',
    address: parsed.address ?? fallbackCompany.address ?? '',
  };

  const summaries: EmployeePeriodSummary[] = (parsed.employees || []).map((raw, index) => {
    const fullName = (raw.name || '').trim();
    const nameParts = fullName ? fullName.split(/\s+/) : [];
    const firstName = raw.firstName || nameParts[0] || `Dipendente`;
    const lastName =
      raw.lastName ||
      (nameParts.length > 1 ? nameParts.slice(1).join(' ') : String(index + 1));
    const workedHours = Number(raw.workedHours ?? 0);
    const overtimeHours = Number(raw.overtimeHours ?? 0);
    const ordinaryHours =
      raw.ordinaryHours !== undefined
        ? Number(raw.ordinaryHours)
        : Math.max(0, Number((workedHours - overtimeHours).toFixed(2)));
    const weeklyHours = Number(raw.weeklyHours ?? fallbackCompany.defaultWeeklyHours ?? 40);

    const emp: Employee = {
      id: raw.employeeId || `snap_emp_${index}`,
      uid: '',
      email: '',
      firstName,
      lastName,
      badgeCode: raw.badgeCode || '-',
      department: raw.department || 'Generale',
      role: 'employee',
      status: 'active',
      contractType: raw.contractType || 'indeterminato',
      ccnlLevel: raw.ccnlLevel || '-',
      weeklyHours,
      workDaysPerWeek: 5,
      hireDate: startDate,
      contractEndDate: '',
      annualVacationDays: fallbackCompany.defaultAnnualVacationDays ?? 26,
      annualPermitHours: fallbackCompany.defaultAnnualPermitHours ?? 32,
      initialVacationHours: 0,
      initialPermitHours: 0,
    };

    const vacationBalanceHours = Number(raw.vacationBalanceHours ?? 0);
    return {
      employee: emp,
      workedHours,
      ordinaryHours,
      overtimeHours,
      expectedPeriodHours: Number(raw.expectedPeriodHours ?? workedHours),
      vacationAccruedPeriodHours: Number(raw.vacationAccruedPeriodHours ?? 0),
      permitAccruedPeriodHours: Number(raw.permitAccruedPeriodHours ?? 0),
      vacationAccruedTotalHours: Number(raw.vacationAccruedPeriodHours ?? 0),
      permitAccruedTotalHours: Number(raw.permitAccruedPeriodHours ?? 0),
      vacationTakenHours: Number(raw.vacationTakenHours ?? 0),
      permitTakenHours: Number(raw.permitTakenHours ?? 0),
      vacationBalanceHours,
      vacationBalanceDays:
        raw.vacationBalanceDays !== undefined
          ? Number(raw.vacationBalanceDays)
          : Number((vacationBalanceHours / Math.max(1, weeklyHours / 5)).toFixed(2)),
      permitBalanceHours: Number(raw.permitBalanceHours ?? 0),
      sickHours: Number(raw.sickHours ?? 0),
      injuryHours: Number(raw.injuryHours ?? 0),
      congedoHours: Number(raw.congedoHours ?? 0),
      sessionsCount: 0,
      dailyStandardHours: Number((weeklyHours / 5).toFixed(2)),
    };
  });

  // Fallback synthetic summary row if an older snapshot has only totals without employee rows
  if (summaries.length === 0 && report.employeeCount > 0) {
    summaries.push({
      employee: {
        id: 'snap_total',
        uid: '',
        email: '',
        firstName: 'Riepilogo',
        lastName: 'Complessivo',
        badgeCode: '-',
        department: 'Azienda',
        role: 'employee',
        status: 'active',
        contractType: 'indeterminato',
        ccnlLevel: '-',
        weeklyHours: fallbackCompany.defaultWeeklyHours ?? 40,
        workDaysPerWeek: 5,
        hireDate: startDate,
        contractEndDate: '',
        annualVacationDays: fallbackCompany.defaultAnnualVacationDays ?? 26,
        annualPermitHours: fallbackCompany.defaultAnnualPermitHours ?? 32,
        initialVacationHours: 0,
        initialPermitHours: 0,
      },
      workedHours: Number(report.totalWorkedHours || 0),
      ordinaryHours: Math.max(
        0,
        Number((report.totalWorkedHours - report.totalOvertimeHours).toFixed(2))
      ),
      overtimeHours: Number(report.totalOvertimeHours || 0),
      expectedPeriodHours: Number(report.totalWorkedHours || 0),
      vacationAccruedPeriodHours: 0,
      permitAccruedPeriodHours: 0,
      vacationAccruedTotalHours: 0,
      permitAccruedTotalHours: 0,
      vacationTakenHours: 0,
      permitTakenHours: 0,
      vacationBalanceHours: 0,
      vacationBalanceDays: 0,
      permitBalanceHours: 0,
      sickHours: 0,
      injuryHours: 0,
      congedoHours: 0,
      sessionsCount: report.sessionCount || 0,
      dailyStandardHours: 8,
    });
  }

  const sessions: WorkSession[] = (parsed.sessions || []).map((sess, index) => ({
    id: sess.id || `snap_sess_${index}`,
    employeeId: sess.employeeId || '',
    employeeName: sess.employeeName || '-',
    badgeCode: sess.badgeCode || '-',
    department: sess.department || 'Generale',
    date: sess.date || startDate,
    inTimeMs: Number(sess.inTimeMs ?? 0),
    outTimeMs: sess.outTimeMs ?? null,
    inTerminal: sess.inTerminal || '-',
    outTerminal: sess.outTerminal || '-',
    workedMinutes: Number(sess.workedMinutes ?? 0),
    ordinaryMinutes: Number(sess.ordinaryMinutes ?? 0),
    overtimeMinutes: Number(sess.overtimeMinutes ?? 0),
    isOpen: false,
    note: sess.note || '',
    geoLabel: sess.geoLabel || 'Non richiesta',
    validationStatus: sess.validationStatus || 'valid',
    anomalyReasons: [],
  }));

  const leaves: LeaveRequest[] = (parsed.leaves || []).map((l, index) => ({
    id: l.id || `snap_leave_${index}`,
    employeeId: l.employeeId || '',
    uid: '',
    employeeName: l.employeeName || '-',
    department: l.department || 'Generale',
    type: l.type || 'ferie',
    startDate: l.startDate || startDate,
    endDate: l.endDate || endDate,
    hours: Number(l.hours ?? 0),
    status: l.status || 'approved',
    protocolCode: l.protocolCode || '',
    notes: l.notes || '',
    reviewedBy: '',
  }));

  const payrollRows: DailyPayrollRow[] =
    parsed.payrollRows && parsed.payrollRows.length > 0
      ? parsed.payrollRows.map((r, index) => ({
          id: r.id || `snap_payroll_${index}`,
          employeeId: r.employeeId || '',
          employeeName: r.employeeName || '-',
          badgeCode: r.badgeCode || '-',
          department: r.department || 'Generale',
          terminalId: '',
          terminalName: '-',
          date: r.date || startDate,
          ordinaryHours: Number(r.ordinaryHours ?? 0),
          overtimeHours: Number(r.overtimeHours ?? 0),
          vacationHours: Number(r.vacationHours ?? 0),
          permitHours: Number(r.permitHours ?? 0),
          sickHours: Number(r.sickHours ?? 0),
          injuryHours: Number(r.injuryHours ?? 0),
          congedoHours: Number(r.congedoHours ?? 0),
          notesAndAnomalies: r.notesAndAnomalies || '',
          validationStatus: r.validationStatus || 'valid',
          isClean: true,
          anomalyKinds: [],
          logIds: [],
          leaveIds: [],
        }))
      : summaries.map((s, index) => ({
          id: `snap_payroll_agg_${index}`,
          employeeId: s.employee.id,
          employeeName: `${s.employee.firstName} ${s.employee.lastName}`.trim(),
          badgeCode: s.employee.badgeCode,
          department: s.employee.department,
          terminalId: '',
          terminalName: '-',
          date: endDate,
          ordinaryHours: s.ordinaryHours,
          overtimeHours: s.overtimeHours,
          vacationHours: s.vacationTakenHours,
          permitHours: s.permitTakenHours,
          sickHours: s.sickHours,
          injuryHours: s.injuryHours,
          congedoHours: s.congedoHours,
          notesAndAnomalies: `Riepilogo snapshot (${formatDateIT(startDate)} - ${formatDateIT(endDate)})`,
          validationStatus: 'approved',
          isClean: true,
          anomalyKinds: [],
          logIds: [],
          leaveIds: [],
        }));

  if (format === 'csv') {
    exportReportCSV(summaries, sessions, payrollRows, startDate, endDate);
  } else if (format === 'xlsx') {
    exportReportExcel(summaries, sessions, leaves, payrollRows, startDate, endDate);
  } else {
    exportReportPDF(snapshotCompany, summaries, sessions, leaves, startDate, endDate);
  }
}
