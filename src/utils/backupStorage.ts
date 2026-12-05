import type {
  AttendanceLog,
  CompanyBackupSnapshot,
  LeaveRequest,
} from '../types';

const BACKUPS_CACHE_KEY = 'presenzaqr_company_backups_v1';
const DAILY_BACKUP_SENTINEL_KEY = 'presenzaqr_daily_backup_sentinel_v1';

// Keep each JSON payload well within Firestore's 1 MiB document ceiling
export const MAX_BACKUP_JSON_CHARS = 350_000;

export type SerializedBackupAttendance = Omit<AttendanceLog, 'createdAt'>;
export type SerializedBackupLeave = Omit<LeaveRequest, 'createdAt' | 'updatedAt'>;

export function readCachedCompanyBackups(): CompanyBackupSnapshot[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(BACKUPS_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CompanyBackupSnapshot[]) : [];
  } catch {
    return [];
  }
}

export function writeCachedCompanyBackups(backups: CompanyBackupSnapshot[]): void {
  if (typeof window === 'undefined') return;
  try {
    // Keep at most the 30 most recent snapshots in localStorage to avoid quota pressure
    const sorted = [...backups]
      .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0))
      .slice(0, 30);
    window.localStorage.setItem(BACKUPS_CACHE_KEY, JSON.stringify(sorted));
  } catch {
    // ignore storage quota errors
  }
}

export function getDailyBackupSentinelDate(companyId: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(DAILY_BACKUP_SENTINEL_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, string>;
    return typeof map[companyId] === 'string' ? map[companyId] : null;
  } catch {
    return null;
  }
}

export function setDailyBackupSentinelDate(companyId: string, dateIso: string): void {
  if (typeof window === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(DAILY_BACKUP_SENTINEL_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    map[companyId] = dateIso;
    window.localStorage.setItem(DAILY_BACKUP_SENTINEL_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

function compactAttendanceLog(log: AttendanceLog): SerializedBackupAttendance {
  const clean: SerializedBackupAttendance = {
    id: log.id,
    companyId: log.companyId,
    employeeId: log.employeeId,
    uid: log.uid,
    employeeName: log.employeeName,
    badgeCode: log.badgeCode,
    department: log.department,
    type: log.type,
    date: log.date,
    timestampMs: log.timestampMs,
    terminalId: log.terminalId,
    terminalName: log.terminalName,
    source: log.source,
    note: log.note || '',
  };
  if (log.geoStatus) clean.geoStatus = log.geoStatus;
  if (typeof log.latitude === 'number') clean.latitude = log.latitude;
  if (typeof log.longitude === 'number') clean.longitude = log.longitude;
  if (typeof log.distanceMeters === 'number') clean.distanceMeters = log.distanceMeters;
  if (typeof log.totpVerified === 'boolean') clean.totpVerified = log.totpVerified;
  if (typeof log.offlineSynced === 'boolean') clean.offlineSynced = log.offlineSynced;
  if (log.validationStatus) clean.validationStatus = log.validationStatus;
  if (log.anomalyReason) clean.anomalyReason = log.anomalyReason;
  if (log.approvedBy) clean.approvedBy = log.approvedBy;
  if (typeof log.clockOffsetMs === 'number') clean.clockOffsetMs = log.clockOffsetMs;
  if (typeof log.isDeleted === 'boolean') clean.isDeleted = log.isDeleted;
  if (typeof log.deletedAtMs === 'number') clean.deletedAtMs = log.deletedAtMs;
  if (log.deletedBy) clean.deletedBy = log.deletedBy;
  return clean;
}

function compactLeaveRequest(leave: LeaveRequest): SerializedBackupLeave {
  const clean: SerializedBackupLeave = {
    id: leave.id,
    companyId: leave.companyId,
    employeeId: leave.employeeId,
    uid: leave.uid,
    employeeName: leave.employeeName,
    department: leave.department,
    type: leave.type,
    startDate: leave.startDate,
    endDate: leave.endDate,
    hours: leave.hours,
    status: leave.status,
    protocolCode: leave.protocolCode || '',
    notes: leave.notes || '',
    reviewedBy: leave.reviewedBy || '',
  };
  if (Array.isArray(leave.linkedLogIds) && leave.linkedLogIds.length > 0) {
    clean.linkedLogIds = leave.linkedLogIds.slice(0, 20);
  }
  if (typeof leave.hiddenByEmployee === 'boolean') {
    clean.hiddenByEmployee = leave.hiddenByEmployee;
  }
  return clean;
}

export function serializeBackupScope<T>(
  items: T[],
  mapFn: (item: T) => unknown,
  sortNewestFirst: (a: T, b: T) => number
): { json: string; count: number; truncated: boolean } {
  const sorted = [...items].sort(sortNewestFirst);
  const mapped = sorted.map(mapFn);
  let json = JSON.stringify(mapped);
  if (json.length <= MAX_BACKUP_JSON_CHARS) {
    return { json, count: mapped.length, truncated: false };
  }

  // Binary search the largest prefix that fits within MAX_BACKUP_JSON_CHARS
  let low = 0;
  let high = mapped.length;
  let bestCount = 0;
  let bestJson = '[]';
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const candidate = JSON.stringify(mapped.slice(0, mid));
    if (candidate.length <= MAX_BACKUP_JSON_CHARS) {
      bestCount = mid;
      bestJson = candidate;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return { json: bestJson, count: bestCount, truncated: true };
}

export function serializeAttendanceLogsForBackup(logs: AttendanceLog[]) {
  return serializeBackupScope(
    logs,
    compactAttendanceLog,
    (a, b) => (b.timestampMs || 0) - (a.timestampMs || 0)
  );
}

export function serializeLeaveRequestsForBackup(leaves: LeaveRequest[]) {
  return serializeBackupScope(
    leaves,
    compactLeaveRequest,
    (a, b) => b.startDate.localeCompare(a.startDate)
  );
}

export function parseBackupAttendanceLogs(json: string): SerializedBackupAttendance[] {
  try {
    const parsed = JSON.parse(json || '[]');
    return Array.isArray(parsed) ? (parsed as SerializedBackupAttendance[]) : [];
  } catch {
    return [];
  }
}

export function parseBackupLeaveRequests(json: string): SerializedBackupLeave[] {
  try {
    const parsed = JSON.parse(json || '[]');
    return Array.isArray(parsed) ? (parsed as SerializedBackupLeave[]) : [];
  } catch {
    return [];
  }
}
