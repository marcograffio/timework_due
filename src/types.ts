import type { Timestamp } from 'firebase/firestore';

export type UserRole = 'employee' | 'admin' | 'superadmin';
export type EmployeeStatus = 'active' | 'pending' | 'suspended';
export type ContractType =
  | 'indeterminato'
  | 'determinato'
  | 'apprendistato'
  | 'part_time'
  | 'collaborazione';

export type PunchType = 'IN' | 'OUT';
export type PunchSource = 'qr_camera' | 'qr_file' | 'qr_code_manual' | 'admin_manual';
export type GeoStatus = 'verified' | 'not_required' | 'unavailable' | 'admin_override';
export type LeaveType = 'ferie' | 'permesso' | 'malattia' | 'infortunio' | 'congedo';
export type LeaveStatus = 'pending' | 'approved' | 'rejected';
export type ValidationStatus = 'valid' | 'approved' | 'anomalous' | 'missing';

export type SubscriptionPlanType =
  | '3_months'
  | '6_months'
  | '1_year'
  | '2_years'
  | '5_years'
  | 'custom';

export interface CompanyTenant {
  id: string;
  companyName: string;
  ragioneSociale?: string;
  vatNumber: string;
  address: string;
  street?: string;
  streetNumber?: string;
  postalCode?: string;
  city?: string;
  province?: string;
  phone?: string;
  mobile?: string;
  contactEmail?: string;
  hasDifferentLegalAddress?: boolean;
  legalStreet?: string;
  legalStreetNumber?: string;
  legalPostalCode?: string;
  legalCity?: string;
  legalProvince?: string;
  legalPhone?: string;
  legalMobile?: string;
  legalContactEmail?: string;
  adminEmail: string;
  subscriptionPlan: SubscriptionPlanType;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  priceEur: number;
  status: 'active' | 'expired' | 'suspended';
  logoDataUrl?: string;
  qrTagline?: string;
  qrTheme?: QrTheme;
  qrCenterLogo?: boolean;
  defaultWeeklyHours?: number;
  defaultAnnualVacationDays?: number;
  defaultAnnualPermitHours?: number;
  latePenaltyEnabled?: boolean;
  latePenaltyMinutes?: 15 | 30;
  workStartTime?: string;
  dynamicQrReaderEnabled?: boolean;
  totpCheckEnabled?: boolean;
  gpsRandomCodeEnabled?: boolean;
  leaveRequestsEnabled?: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type QrTheme = 'bauhaus' | 'classic' | 'emerald';

export interface CompanySettings {
  companyId?: string;
  ragioneSociale?: string;
  companyName: string;
  vatNumber: string;
  address: string;
  street?: string;
  postalCode?: string;
  city?: string;
  province?: string;
  defaultWeeklyHours: number;
  defaultAnnualVacationDays: number;
  defaultAnnualPermitHours: number;
  logoDataUrl?: string;
  qrTagline?: string;
  qrTheme?: QrTheme;
  qrCenterLogo?: boolean;
  latePenaltyEnabled?: boolean;
  latePenaltyMinutes?: 15 | 30;
  workStartTime?: string;
  dynamicQrReaderEnabled?: boolean;
  totpCheckEnabled?: boolean;
  gpsRandomCodeEnabled?: boolean;
  leaveRequestsEnabled?: boolean;
  updatedAt?: Timestamp;
}

export interface Employee {
  id: string;
  companyId?: string;
  uid: string;
  email: string;
  firstName: string;
  lastName: string;
  badgeCode: string;
  department: string;
  role: UserRole;
  status: EmployeeStatus;
  contractType: ContractType;
  ccnlLevel: string;
  weeklyHours: number;
  workDaysPerWeek: number;
  restDays?: number[]; // 0 = Dom ... 6 = Sab
  variableRestDays?: boolean; // Turni variabili (es. ristorazione): riposi scelti volta per volta
  inpsPosition?: string;
  inailPosition?: string;
  seniorityIncrements?: number;
  nextIncrementDate?: string;
  qualification?: string;
  jobTitle?: string;
  hireDate: string;
  contractEndDate: string;
  annualVacationDays: number;
  annualPermitHours: number;
  initialVacationHours: number;
  initialPermitHours: number;
  street?: string;
  streetNumber?: string;
  postalCode?: string;
  city?: string;
  province?: string;
  personalEmail?: string;
  mobile?: string;
  totpSeed?: string;
  twoFactorEnabled?: boolean;
  mustChangePassword?: boolean;
  privacyConsentAt?: string;
  privacyPolicyVersion?: string;
  gpsConsentAccepted?: boolean;
  workStartTime?: string; // HH:MM for variable or custom start
  lateToleranceMinutes?: number; // Tolerance minutes before late penalty kicks in
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Terminal {
  id: string;
  companyId?: string;
  name: string;
  location: string;
  qrSecret: string;
  printCodeUnderQr?: boolean;
  totpSeed?: string;
  active: boolean;
  createdBy: string;
  geoEnabled?: boolean;
  latitude?: number;
  longitude?: number;
  radiusMeters?: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface AttendanceLog {
  id: string;
  companyId?: string;
  employeeId: string;
  uid: string;
  employeeName: string;
  badgeCode: string;
  department: string;
  type: PunchType;
  date: string;
  timestampMs: number;
  terminalId: string;
  terminalName: string;
  source: PunchSource;
  note: string;
  geoStatus?: GeoStatus;
  latitude?: number;
  longitude?: number;
  distanceMeters?: number;
  totpVerified?: boolean;
  offlineSynced?: boolean;
  validationStatus?: ValidationStatus;
  anomalyReason?: string;
  approvedBy?: string;
  clockOffsetMs?: number;
  isDeleted?: boolean;
  deletedAtMs?: number;
  deletedBy?: string;
  createdAt?: Timestamp;
}

export interface LeaveRequest {
  id: string;
  companyId?: string;
  employeeId: string;
  uid: string;
  employeeName: string;
  department: string;
  type: LeaveType;
  startDate: string;
  endDate: string;
  hours: number;
  status: LeaveStatus;
  protocolCode: string;
  notes: string;
  reviewedBy: string;
  linkedLogIds?: string[];
  hiddenByEmployee?: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type ReportFormatType = 'csv' | 'xlsx' | 'pdf' | 'snapshot';

export interface SavedReport {
  id: string;
  companyId: string;
  title: string;
  startDate: string;
  endDate: string;
  format: ReportFormatType;
  createdBy: string;
  employeeCount: number;
  sessionCount: number;
  cleanPayrollCount: number;
  totalWorkedHours: number;
  totalOvertimeHours: number;
  summaryJson: string;
  isDeleted: boolean;
  deletedAtMs?: number;
  deletedBy?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type CompanyBackupKind = 'auto_daily' | 'manual' | 'pre_restore';

export interface CompanyBackupSnapshot {
  id: string;
  companyId: string;
  backupDate: string; // YYYY-MM-DD
  kind: CompanyBackupKind;
  note: string;
  createdBy: string;
  createdAtMs: number;
  attendanceCount: number;
  leaveCount: number;
  attendanceLogsJson: string;
  leaveRequestsJson: string;
  createdAt?: Timestamp;
}

export type CookieConsentMode = 'all' | 'essential' | 'custom';

export interface CookieConsentPreferences {
  readonly necessaryCookies: true;
  readonly analyticsCookies: boolean;
  readonly marketingCookies: boolean;
  readonly mode: CookieConsentMode;
  readonly acceptedAtIso: string;
  readonly policyVersion: string;
}

export interface UserSecurityProfile {
  uid: string;
  email: string;
  twoFactorEnabled: boolean;
  twoFactorVerifiedAt?: string;
  privacyConsentAt?: string;
  privacyPolicyVersion?: string;
  gpsConsentAccepted?: boolean;
  cookieConsentMode?: CookieConsentMode;
  analyticsCookies?: boolean;
  marketingCookies?: boolean;
  cookieConsentAt?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type AuditSeverity = 'INFO' | 'WARNING' | 'BLOCKED';
export type AuditActorRole = 'SUPERADMIN' | 'ADMIN' | 'USER' | 'SYSTEM';

export interface AuditLogEntry {
  readonly id: string;
  readonly actorId: string;
  readonly actorEmailMasked: string;
  readonly actorRole: AuditActorRole;
  readonly action: string;
  readonly severity: AuditSeverity;
  readonly resource: string;
  readonly details: string;
  readonly companyId?: string;
  readonly createdAtMs: number;
  readonly createdAt?: Timestamp;
}

export interface WorkSession {
  id: string;
  employeeId: string;
  employeeName: string;
  badgeCode: string;
  department: string;
  date: string;
  inTimeMs: number;
  outTimeMs: number | null;
  inTerminal: string;
  inTerminalId?: string;
  outTerminal: string;
  outTerminalId?: string;
  workedMinutes: number;
  ordinaryMinutes: number;
  overtimeMinutes: number;
  lateMinutes?: number;
  latePenaltyMinutes?: number;
  isOpen: boolean;
  note: string;
  geoLabel?: string;
  validationStatus: ValidationStatus;
  anomalyReasons: string[];
  approvedBy?: string;
  inLogId?: string;
  outLogId?: string;
  isOfflinePending?: boolean;
}

export interface OfflinePunchRecord {
  id: string;
  companyId?: string;
  employeeId: string;
  uid: string;
  employeeName: string;
  badgeCode: string;
  department: string;
  type: PunchType;
  date: string;
  timestampMs: number;
  rawDeviceTimestampMs: number;
  anchoredServerOffsetMs: number;
  lastKnownServerTimeMs: number;
  terminalId: string;
  terminalName: string;
  source: PunchSource;
  note: string;
  totpCode: string;
  totpSeed: string;
  totpVerifiedLocally: boolean;
  totpRequired?: boolean;
  totpStep: number;
  geoStatus: GeoStatus;
  latitude?: number;
  longitude?: number;
  distanceMeters?: number;
  isMockGps: boolean;
  clockTamperedLocally: boolean;
  anomalyReasons: string[];
  syncStatus: 'pending_sync' | 'sync_error';
  syncErrorMessage?: string;
  createdAtIso: string;
}

export interface DailyPayrollRow {
  id: string;
  employeeId: string;
  employeeName: string;
  badgeCode: string;
  department: string;
  terminalId: string;
  terminalName: string;
  date: string;
  ordinaryHours: number;
  overtimeHours: number;
  vacationHours: number;
  permitHours: number;
  sickHours: number;
  injuryHours: number;
  congedoHours: number;
  latePenaltyMinutes?: number;
  notesAndAnomalies: string;
  validationStatus: ValidationStatus;
  isClean: boolean;
  anomalyKinds: ('missing_out' | 'orphan_out' | 'overtime_excess' | 'missing_day' | 'clock_or_sync')[];
  logIds: string[];
  leaveIds: string[];
}

export interface EmployeePeriodSummary {
  employee: Employee;
  workedHours: number;
  ordinaryHours: number;
  overtimeHours: number;
  expectedPeriodHours: number;
  vacationAccruedPeriodHours: number;
  permitAccruedPeriodHours: number;
  vacationAccruedTotalHours: number;
  permitAccruedTotalHours: number;
  vacationTakenHours: number;
  permitTakenHours: number;
  vacationBalanceHours: number;
  vacationBalanceDays: number;
  permitBalanceHours: number;
  sickHours: number;
  injuryHours: number;
  congedoHours: number;
  sessionsCount: number;
  dailyStandardHours: number;
}
