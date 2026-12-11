export type UserRole = 'SUPERADMIN' | 'ADMIN' | 'USER' | 'employee' | 'admin' | 'superadmin';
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
export type LeaveType = 'ferie' | 'permesso' | 'malattia' | 'infortunio' | 'congedo' | 'riposo';
export type LeaveStatus = 'pending' | 'approved' | 'rejected';
export type ValidationStatus = 'valid' | 'approved' | 'anomalous' | 'missing';

export interface UserProfile {
  readonly id: string;
  readonly email: string;
  readonly displayName: string;
  readonly role: UserRole;
  readonly companyId: string | null;
  readonly isSuspended: boolean;
  readonly createdAt: string;
}

export interface GdprConsentRecord {
  readonly userId: string | null;
  readonly necessaryCookies: true;
  readonly analyticsCookies: boolean;
  readonly marketingCookies: boolean;
  readonly updatedAt: string;
  readonly policyVersion: string;
}

export type AuditSeverity = 'INFO' | 'WARNING' | 'BLOCKED';
export type AuditActorRole = 'SUPERADMIN' | 'ADMIN' | 'USER' | 'SYSTEM';

export interface AuditLogEntry {
  readonly id: string;
  readonly timestamp: string;
  readonly actorId: string | null;
  readonly actorEmailMasked?: string;
  readonly actorRole: AuditActorRole;
  readonly action: string;
  readonly severity: AuditSeverity;
  readonly resource: string;
  readonly details: string;
  readonly companyId?: string | null;
  readonly createdAtMs?: number;
}

export interface CompanyTenant {
  readonly id: string;
  readonly companyName: string;
  readonly ragioneSociale?: string;
  readonly vatNumber: string;
  readonly pecEmail?: string;
  readonly sdiCode?: string;
  readonly address: string;
  readonly adminEmail: string;
  readonly subscriptionPlan: '3_months' | '6_months' | '1_year' | '2_years' | '5_years' | 'custom';
  readonly startDate: string;
  readonly endDate: string;
  readonly priceEur: number;
  readonly status: 'active' | 'expired' | 'suspended';
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface Employee {
  readonly id: string;
  readonly companyId?: string;
  readonly uid: string;
  readonly email: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly badgeCode: string;
  readonly department: string;
  readonly role: UserRole;
  readonly status: EmployeeStatus;
  readonly contractType: ContractType;
  readonly ccnlLevel: string;
  readonly weeklyHours: number;
  readonly workDaysPerWeek: number;
  readonly hireDate: string;
  readonly contractEndDate?: string;
  readonly annualVacationDays: number;
  readonly annualPermitHours: number;
  readonly initialVacationHours: number;
  readonly initialPermitHours: number;
  readonly createdAt?: string;
  readonly updatedAt?: string;
}

export interface Terminal {
  readonly id: string;
  readonly companyId?: string;
  readonly name: string;
  readonly location: string;
  readonly qrSecret: string;
  readonly active: boolean;
  readonly createdBy: string;
  readonly createdAt?: string;
  readonly updatedAt?: string;
}

export interface AttendanceLog {
  readonly id: string;
  readonly companyId?: string;
  readonly employeeId: string;
  readonly uid: string;
  readonly employeeName: string;
  readonly badgeCode: string;
  readonly department: string;
  readonly type: PunchType;
  readonly date: string;
  readonly timestampMs: number;
  readonly terminalId: string;
  readonly terminalName: string;
  readonly source: PunchSource;
  readonly note: string;
  readonly geoStatus?: GeoStatus;
  readonly isDeleted?: boolean;
  readonly createdAt?: string;
  readonly updatedAt?: string;
}

export interface LeaveRequest {
  readonly id: string;
  readonly companyId?: string;
  readonly employeeId: string;
  readonly uid: string;
  readonly employeeName: string;
  readonly department: string;
  readonly type: LeaveType;
  readonly startDate: string;
  readonly endDate: string;
  readonly hours: number;
  readonly status: LeaveStatus;
  readonly protocolCode: string;
  readonly notes: string;
  readonly reviewedBy: string;
  readonly createdAt?: string;
  readonly updatedAt?: string;
}
