import { useMemo, useState } from 'react';
import {
  deleteDoc,
  doc,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Clock,
  DatabaseBackup,
  Download,
  History,
  RotateCcw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type {
  AttendanceLog,
  CompanyBackupKind,
  CompanyBackupSnapshot,
  Employee,
  LeaveRequest,
  Terminal,
} from '../types';
import { formatDateIT } from '../utils/calculations';
import { recordAuditLog } from '../utils/audit';
import {
  parseBackupAttendanceLogs,
  parseBackupLeaveRequests,
} from '../utils/backupStorage';

interface CompanyBackupsPanelProps {
  companyId: string;
  companyName: string;
  currentUserEmail: string;
  currentUserUid: string;
  isSuperadminAssistMode?: boolean;
  todayIso: string;
  logs: AttendanceLog[];
  leaves: LeaveRequest[];
  employees: Employee[];
  terminals: Terminal[];
  backups: CompanyBackupSnapshot[];
  creatingBackup: boolean;
  onCreateBackup: (
    kind: CompanyBackupKind,
    note?: string,
    silent?: boolean
  ) => Promise<CompanyBackupSnapshot | null>;
  onRemoveBackupLocal: (backupId: string) => void;
  onBanner: (banner: { kind: 'success' | 'error'; text: string }) => void;
}

const KIND_LABELS: Record<CompanyBackupKind, string> = {
  auto_daily: 'Auto Giornaliero',
  manual: 'Manuale',
  pre_restore: 'Pre-Ripristino',
};

const KIND_STYLES: Record<CompanyBackupKind, string> = {
  auto_daily:
    'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60',
  manual:
    'bg-blue-50 text-blue-800 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800/60',
  pre_restore:
    'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/60',
};

function formatDateTimeIT(ms: number): string {
  if (!ms || Number.isNaN(ms)) return '-';
  return new Date(ms).toLocaleString('it-IT', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function CompanyBackupsPanel({
  companyId,
  companyName,
  currentUserEmail,
  currentUserUid,
  isSuperadminAssistMode = false,
  todayIso,
  logs,
  leaves,
  employees,
  terminals,
  backups,
  creatingBackup,
  onCreateBackup,
  onRemoveBackupLocal,
  onBanner,
}: CompanyBackupsPanelProps) {
  const [manualNote, setManualNote] = useState('');
  const [restoreTarget, setRestoreTarget] = useState<CompanyBackupSnapshot | null>(null);
  const [restoreAttendance, setRestoreAttendance] = useState(true);
  const [restoreLeaves, setRestoreLeaves] = useState(true);
  const [restoring, setRestoring] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const sortedBackups = useMemo(
    () => [...backups].sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0)),
    [backups]
  );

  const todayAutoBackup = useMemo(
    () => sortedBackups.find((b) => b.backupDate === todayIso && b.kind === 'auto_daily'),
    [sortedBackups, todayIso]
  );

  const latestBackup = sortedBackups[0] ?? null;

  const restoreTargetLogsCount = useMemo(() => {
    if (!restoreTarget) return 0;
    return parseBackupAttendanceLogs(restoreTarget.attendanceLogsJson).length;
  }, [restoreTarget]);

  const restoreTargetLeavesCount = useMemo(() => {
    if (!restoreTarget) return 0;
    return parseBackupLeaveRequests(restoreTarget.leaveRequestsJson).length;
  }, [restoreTarget]);

  const handleManualBackupClick = async (e: React.FormEvent) => {
    e.preventDefault();
    const created = await onCreateBackup('manual', manualNote.trim() || 'Backup manuale');
    if (created) {
      setManualNote('');
    }
  };

  const handleDownloadBackupJson = (backup: CompanyBackupSnapshot) => {
    const payload = {
      companyId: backup.companyId,
      companyName,
      backupDate: backup.backupDate,
      kind: backup.kind,
      note: backup.note,
      createdAtIso: new Date(backup.createdAtMs).toISOString(),
      createdBy: backup.createdBy,
      attendanceLogs: parseBackupAttendanceLogs(backup.attendanceLogsJson),
      leaveRequests: parseBackupLeaveRequests(backup.leaveRequestsJson),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `backup_${companyId}_${backup.backupDate}_${backup.kind}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleDeleteBackup = async (backup: CompanyBackupSnapshot) => {
    setDeletingId(backup.id);
    try {
      if (!backup.id.startsWith('local_')) {
        try {
          await deleteDoc(doc(db, 'companyBackups', backup.id));
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (!msg.toLowerCase().includes('permission')) throw err;
        }
      }
      onRemoveBackupLocal(backup.id);
      onBanner({
        kind: 'success',
        text: `Punto di backup del ${formatDateIT(backup.backupDate)} rimosso.`,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `companyBackups/${backup.id}`);
    } finally {
      setDeletingId(null);
    }
  };

  const openRestoreModal = (backup: CompanyBackupSnapshot) => {
    setRestoreTarget(backup);
    setRestoreAttendance(true);
    setRestoreLeaves(true);
  };

  const handleConfirmRestore = async () => {
    if (!restoreTarget || (!restoreAttendance && !restoreLeaves)) return;
    setRestoring(true);

    try {
      // Step 1: Safety snapshot before overwriting live records
      await onCreateBackup(
        'pre_restore',
        `Sicurezza pre-ripristino (target ${formatDateIT(restoreTarget.backupDate)})`,
        true
      );

      const employeeIds = new Set(employees.map((e) => e.id));
      const terminalIds = new Set(terminals.map((t) => t.id));
      const liveLogsById = new Map(logs.map((l) => [l.id, l]));
      const liveLeavesById = new Map(leaves.map((l) => [l.id, l]));

      interface BatchOp {
        apply: (batch: ReturnType<typeof writeBatch>) => void;
      }
      const ops: BatchOp[] = [];
      let restoredLogsCount = 0;
      let restoredLeavesCount = 0;
      let skippedOrphanLogs = 0;
      let skippedOrphanLeaves = 0;

      if (restoreAttendance) {
        const snapshotLogs = parseBackupAttendanceLogs(restoreTarget.attendanceLogsJson);
        const snapshotLogIds = new Set(snapshotLogs.map((l) => l.id));

        for (const liveLog of logs) {
          if (!snapshotLogIds.has(liveLog.id)) {
            ops.push({
              apply: (batch) => batch.delete(doc(db, 'attendanceLogs', liveLog.id)),
            });
          }
        }

        for (const bLog of snapshotLogs) {
          const basePayload: Record<string, unknown> = {
            employeeId: bLog.employeeId,
            uid: bLog.uid,
            employeeName: (bLog.employeeName || 'Dipendente').slice(0, 120),
            badgeCode: (bLog.badgeCode || 'BADGE').slice(0, 32),
            department: (bLog.department || 'Generale').slice(0, 60),
            type: bLog.type,
            date: bLog.date,
            timestampMs: bLog.timestampMs,
            terminalId: bLog.terminalId,
            terminalName: (bLog.terminalName || 'Terminale').slice(0, 80),
            source: bLog.source,
            note: (bLog.note || '').slice(0, 200),
          };
          if (bLog.companyId) basePayload.companyId = bLog.companyId;
          else if (companyId && companyId !== 'main') basePayload.companyId = companyId;
          if (bLog.geoStatus) basePayload.geoStatus = bLog.geoStatus;
          if (typeof bLog.latitude === 'number') basePayload.latitude = bLog.latitude;
          if (typeof bLog.longitude === 'number') basePayload.longitude = bLog.longitude;
          if (typeof bLog.distanceMeters === 'number') {
            basePayload.distanceMeters = bLog.distanceMeters;
          }
          if (typeof bLog.totpVerified === 'boolean') basePayload.totpVerified = bLog.totpVerified;
          if (typeof bLog.offlineSynced === 'boolean') {
            basePayload.offlineSynced = bLog.offlineSynced;
          }
          if (bLog.validationStatus) basePayload.validationStatus = bLog.validationStatus;
          if (bLog.anomalyReason) basePayload.anomalyReason = bLog.anomalyReason.slice(0, 300);
          if (bLog.approvedBy) basePayload.approvedBy = bLog.approvedBy.slice(0, 150);
          if (typeof bLog.clockOffsetMs === 'number') basePayload.clockOffsetMs = bLog.clockOffsetMs;

          if (liveLogsById.has(bLog.id)) {
            ops.push({
              apply: (batch) =>
                batch.update(doc(db, 'attendanceLogs', bLog.id), {
                  ...basePayload,
                  isDeleted: Boolean(bLog.isDeleted),
                  deletedAtMs: bLog.deletedAtMs ?? 0,
                  deletedBy: (bLog.deletedBy || '').slice(0, 150),
                  updatedAt: serverTimestamp(),
                }),
            });
            restoredLogsCount += 1;
          } else if (
            !bLog.isDeleted &&
            employeeIds.has(bLog.employeeId) &&
            terminalIds.has(bLog.terminalId)
          ) {
            ops.push({
              apply: (batch) =>
                batch.set(doc(db, 'attendanceLogs', bLog.id), {
                  ...basePayload,
                  isDeleted: false,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                }),
            });
            restoredLogsCount += 1;
          } else if (!bLog.isDeleted) {
            skippedOrphanLogs += 1;
          }
        }
      }

      if (restoreLeaves) {
        const snapshotLeaves = parseBackupLeaveRequests(restoreTarget.leaveRequestsJson);
        const snapshotLeaveIds = new Set(snapshotLeaves.map((l) => l.id));

        for (const liveLeave of leaves) {
          if (!snapshotLeaveIds.has(liveLeave.id)) {
            ops.push({
              apply: (batch) => batch.delete(doc(db, 'leaveRequests', liveLeave.id)),
            });
          }
        }

        for (const bLeave of snapshotLeaves) {
          const validHours =
            typeof bLeave.hours === 'number' && bLeave.hours > 0 && bLeave.hours <= 2000
              ? bLeave.hours
              : 8;
          const commonFields: Record<string, unknown> = {
            employeeName: (bLeave.employeeName || 'Dipendente').slice(0, 120),
            department: (bLeave.department || 'Generale').slice(0, 60),
            type: bLeave.type,
            startDate: bLeave.startDate,
            endDate: bLeave.endDate,
            hours: validHours,
            status: bLeave.status,
            protocolCode: (bLeave.protocolCode || '').slice(0, 80),
            notes: (bLeave.notes || '').slice(0, 300),
            reviewedBy: (bLeave.reviewedBy || '').slice(0, 150),
            hiddenByEmployee: Boolean(bLeave.hiddenByEmployee),
          };
          if (bLeave.companyId) commonFields.companyId = bLeave.companyId;
          else if (companyId && companyId !== 'main') commonFields.companyId = companyId;
          if (Array.isArray(bLeave.linkedLogIds) && bLeave.linkedLogIds.length > 0) {
            commonFields.linkedLogIds = bLeave.linkedLogIds.slice(0, 20);
          }

          const existingLeave = liveLeavesById.get(bLeave.id);
          if (existingLeave) {
            ops.push({
              apply: (batch) =>
                batch.update(doc(db, 'leaveRequests', bLeave.id), {
                  ...commonFields,
                  updatedAt: serverTimestamp(),
                }),
            });
            restoredLeavesCount += 1;
          } else if (employeeIds.has(bLeave.employeeId)) {
            ops.push({
              apply: (batch) =>
                batch.set(doc(db, 'leaveRequests', bLeave.id), {
                  ...commonFields,
                  employeeId: bLeave.employeeId,
                  uid: bLeave.uid || 'manual',
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                }),
            });
            restoredLeavesCount += 1;
          } else {
            skippedOrphanLeaves += 1;
          }
        }
      }

      // Execute in chunks of 400 writes per Firestore WriteBatch
      const CHUNK_SIZE = 400;
      for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
        const batch = writeBatch(db);
        const slice = ops.slice(i, i + CHUNK_SIZE);
        for (const op of slice) {
          op.apply(batch);
        }
        await batch.commit();
      }

      const scopes: string[] = [];
      if (restoreAttendance) scopes.push(`${restoredLogsCount} timbrature`);
      if (restoreLeaves) scopes.push(`${restoredLeavesCount} giustificativi`);

      await recordAuditLog({
        actorRole: isSuperadminAssistMode ? 'SUPERADMIN' : 'ADMIN',
        action: 'BACKUP_RESTORED',
        severity: 'WARNING',
        resource: `companyBackups/${restoreTarget.id}`,
        details: `Ripristino selettivo per ${companyName} al ${formatDateIT(restoreTarget.backupDate)} (${scopes.join(', ')})`,
        companyId,
      });

      const skippedTotal = skippedOrphanLogs + skippedOrphanLeaves;
      onBanner({
        kind: 'success',
        text:
          `Ripristino completato allo snapshot del ${formatDateIT(restoreTarget.backupDate)} (${scopes.join(' e ')}).` +
          (skippedTotal > 0
            ? ` ${skippedTotal} record collegati a dipendenti/terminali eliminati non sono stati ricreati.`
            : ' Salvato automaticamente anche uno snapshot Pre-Ripristino.'),
      });
      setRestoreTarget(null);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'attendanceLogs/restore');
      onBanner({
        kind: 'error',
        text: 'Errore durante il ripristino selettivo. Verifica la connessione o i permessi.',
      });
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-[#F5F3EE] tracking-tight">
            Backup & Ripristino Selettivo
          </h1>
          <p className="text-xs text-slate-500 dark:text-[#B8B0A6] mt-0.5">
            Protezione dati per <strong>{companyName}</strong>: salvataggio automatico giornaliero di timbrature, turni, ferie e giustificativi, più ripristino selettivo in caso di errori.
          </p>
        </div>
      </div>

      {/* Status + Manual Backup Bar */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-[#B8B0A6]">
              Backup Automatico Odierno
            </span>
            <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          {todayAutoBackup ? (
            <div className="space-y-0.5">
              <div className="text-sm font-bold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                Eseguito oggi ({formatDateIT(todayIso)})
              </div>
              <div className="text-xs font-mono text-slate-500 dark:text-[#B8B0A6] tabular-nums">
                {formatDateTimeIT(todayAutoBackup.createdAtMs)} ·{' '}
                {todayAutoBackup.attendanceCount} timbr. / {todayAutoBackup.leaveCount} giust.
              </div>
            </div>
          ) : (
            <div className="space-y-0.5">
              <div className="text-sm font-semibold text-slate-800 dark:text-[#F5F3EE]">
                {logs.length === 0 && leaves.length === 0
                  ? 'In attesa dei primi dati'
                  : 'Pianificato automaticamente (1 volta/giorno)'}
              </div>
              <div className="text-xs text-slate-500 dark:text-[#B8B0A6]">
                {latestBackup
                  ? `Ultimo punto disponibile: ${formatDateTimeIT(latestBackup.createdAtMs)}`
                  : 'Puoi creare subito un backup manuale qui a fianco.'}
              </div>
            </div>
          )}
        </div>

        <form
          onSubmit={handleManualBackupClick}
          className="lg:col-span-2 bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl p-4 flex flex-col sm:flex-row sm:items-end gap-3"
        >
          <div className="flex-1">
            <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
              Nota per il nuovo punto di ripristino manuale (opzionale)
            </label>
            <input
              type="text"
              maxLength={160}
              value={manualNote}
              onChange={(e) => setManualNote(e.target.value)}
              placeholder="Es. Prima di modifica massiva turni o chiusura mese..."
              className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-lg"
            />
          </div>
          <button
            type="submit"
            disabled={creatingBackup}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#2D251F] dark:bg-[#D63F34] hover:bg-slate-800 dark:hover:bg-[#b53228] rounded-lg disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 min-h-[38px]"
          >
            <DatabaseBackup className="w-4 h-4" />
            {creatingBackup ? 'Creazione backup...' : 'Crea Backup Ora'}
          </button>
        </form>
      </section>

      {/* Current Live Scope Counters */}
      <section className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-[#F5F3EE]">
            <Clock className="w-3.5 h-3.5 text-[#D63F34]" />
            Stato attuale azienda:{' '}
            <strong className="font-mono tabular-nums">{logs.length}</strong> timbrature
          </span>
          <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-[#F5F3EE]">
            <CalendarClock className="w-3.5 h-3.5 text-[#E6A100]" />
            <strong className="font-mono tabular-nums">{leaves.length}</strong> ferie/permessi/giustificativi
          </span>
        </div>
        <span className="font-mono text-slate-500 dark:text-[#B8B0A6] tabular-nums">
          {sortedBackups.length} backup disponibili
        </span>
      </section>

      {/* Backups History Table */}
      <section className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-[#D63F34]" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-[#F5F3EE]">
                Cronologia Punti di Ripristino
              </h2>
              <p className="text-xs text-slate-500 dark:text-[#B8B0A6] mt-0.5">
                Ogni snapshot congela timbrature/turni e giustificativi dell&apos;azienda alla data indicata.
              </p>
            </div>
          </div>
        </div>

        {sortedBackups.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <p className="text-xs text-slate-500 dark:text-[#B8B0A6]">
              Nessun backup ancora registrato per questa azienda. Clicca &ldquo;Crea Backup Ora&rdquo; per salvare il primo punto di ripristino immediato.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-[#332D27] text-xs font-medium text-slate-500 dark:text-[#B8B0A6] bg-slate-50/70 dark:bg-[#26221E]">
                  <th className="py-2.5 px-4">Data e Ora</th>
                  <th className="py-2.5 px-4">Origine</th>
                  <th className="py-2.5 px-4">Nota</th>
                  <th className="py-2.5 px-4 text-right">Dati Salvati</th>
                  <th className="py-2.5 px-4">Operatore</th>
                  <th className="py-2.5 px-4 text-right">Azioni</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#332D27] text-xs">
                {sortedBackups.map((bk) => (
                  <tr key={bk.id} className="hover:bg-slate-50/70 dark:hover:bg-[#26221E]/60">
                    <td className="py-2.5 px-4 font-mono tabular-nums text-slate-900 dark:text-[#F5F3EE] whitespace-nowrap">
                      {formatDateTimeIT(bk.createdAtMs)}
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <span
                        className={`inline-block px-2 py-0.5 rounded-md border text-[11px] font-semibold ${
                          KIND_STYLES[bk.kind]
                        }`}
                      >
                        {KIND_LABELS[bk.kind]}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-slate-700 dark:text-[#F5F3EE] max-w-[260px] truncate">
                      {bk.note || '-'}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-[#F5F3EE] whitespace-nowrap">
                      {bk.attendanceCount} timbr. · {bk.leaveCount} giust.
                    </td>
                    <td className="py-2.5 px-4 text-slate-500 dark:text-[#B8B0A6] max-w-[180px] truncate">
                      {bk.createdBy}
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openRestoreModal(bk)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-[#D63F34] hover:bg-[#b53228] rounded-md transition-colors"
                          title="Ripristina selettivamente timbrature o giustificativi da questo backup"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Ripristina...
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadBackupJson(bk)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-[#F5F3EE] bg-slate-100 dark:bg-[#26221E] hover:bg-slate-200 dark:hover:bg-[#332D27] rounded-md transition-colors"
                          title="Scarica copia archivio offline (.json)"
                        >
                          <Download className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          disabled={deletingId === bk.id}
                          onClick={() => void handleDeleteBackup(bk)}
                          className="p-1.5 text-slate-400 hover:text-red-700 dark:hover:text-red-400 rounded-md disabled:opacity-40"
                          title="Elimina questo punto di backup"
                          aria-label={`Elimina backup del ${formatDateIT(bk.backupDate)}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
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

      {/* SELECTIVE RESTORE MODAL */}
      {restoreTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-2xl max-w-lg w-full overflow-hidden shadow-2xl">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-[#332D27] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-red-100 dark:bg-red-950/50 text-[#D63F34] flex items-center justify-center shrink-0">
                  <RotateCcw className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-[#F5F3EE]">
                    Ripristino Selettivo Azienda
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-[#B8B0A6]">
                    {companyName} · Snapshot del {formatDateTimeIT(restoreTarget.createdAtMs)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={restoring}
                onClick={() => setRestoreTarget(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-[#F5F3EE]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div className="text-xs text-slate-600 dark:text-[#B8B0A6]">
                Seleziona quali archivi desideri riportare esattamente allo stato salvato in questo backup:
              </div>

              <div className="space-y-2.5">
                <label className="flex items-start gap-3 p-3.5 rounded-xl border border-slate-200 dark:border-[#332D27] bg-slate-50/70 dark:bg-[#26221E] cursor-pointer hover:border-[#D63F34]/50 transition-colors">
                  <input
                    type="checkbox"
                    checked={restoreAttendance}
                    onChange={(e) => setRestoreAttendance(e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-[#D63F34] rounded"
                  />
                  <div className="space-y-0.5 flex-1">
                    <div className="text-sm font-semibold text-slate-900 dark:text-[#F5F3EE]">
                      Timbrature e turni
                    </div>
                    <div className="text-xs font-mono text-slate-500 dark:text-[#B8B0A6] tabular-nums">
                      Nel backup: {restoreTargetLogsCount} record · Attuali dal vivo: {logs.length} record
                    </div>
                  </div>
                </label>

                <label className="flex items-start gap-3 p-3.5 rounded-xl border border-slate-200 dark:border-[#332D27] bg-slate-50/70 dark:bg-[#26221E] cursor-pointer hover:border-[#D63F34]/50 transition-colors">
                  <input
                    type="checkbox"
                    checked={restoreLeaves}
                    onChange={(e) => setRestoreLeaves(e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-[#D63F34] rounded"
                  />
                  <div className="space-y-0.5 flex-1">
                    <div className="text-sm font-semibold text-slate-900 dark:text-[#F5F3EE]">
                      Ferie, permessi e giustificativi
                    </div>
                    <div className="text-xs font-mono text-slate-500 dark:text-[#B8B0A6] tabular-nums">
                      Nel backup: {restoreTargetLeavesCount} record · Attuali dal vivo: {leaves.length} record
                    </div>
                  </div>
                </label>
              </div>

              <div className="bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 rounded-xl p-3.5 flex items-start gap-2.5 text-xs text-amber-950 dark:text-amber-200">
                <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-1 leading-relaxed">
                  <div className="font-semibold">Rete di sicurezza automatica attiva</div>
                  <p>
                    I dati negli ambiti spuntati verranno riallineati allo snapshot (annullando eventuali modifiche o inserimenti errati successivi). Subito prima di procedere salveremo automaticamente un backup <strong>Pre-Ripristino</strong> dello stato attuale.
                  </p>
                </div>
              </div>
            </div>

            <div className="px-6 py-4 bg-slate-50 dark:bg-[#26221E] border-t border-slate-200 dark:border-[#332D27] flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={restoring}
                onClick={() => setRestoreTarget(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 dark:text-[#F5F3EE] bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-lg"
              >
                Annulla
              </button>
              <button
                type="button"
                disabled={restoring || (!restoreAttendance && !restoreLeaves)}
                onClick={() => void handleConfirmRestore()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#D63F34] hover:bg-[#b53228] rounded-lg disabled:opacity-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {restoring ? 'Ripristino in corso...' : 'Esegui Ripristino Selettivo'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
