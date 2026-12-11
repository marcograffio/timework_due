import { supabase } from '../supabaseClient';
import type {
  AttendanceLog,
  Employee,
  LeaveRequest,
  SavedReport,
  Terminal,
} from '../types';
import { logAuditEvent } from '../utils/auditLogger';

interface SupabaseEmployeeRow {
  readonly id: string;
  readonly company_id: string | null;
  readonly uid: string | null;
  readonly email: string;
  readonly first_name: string;
  readonly last_name: string;
  readonly badge_code: string;
  readonly department: string;
  readonly role: string;
  readonly status: string;
  readonly contract_type: string;
  readonly ccnl_level: string;
  readonly weekly_hours: number | string;
  readonly work_days_per_week: number | string;
  readonly hire_date: string;
  readonly annual_vacation_days: number | string;
  readonly annual_permit_hours: number | string;
  readonly initial_vacation_hours: number | string;
  readonly initial_permit_hours: number | string;
  readonly extra_data?: Record<string, unknown> | null;
  readonly created_at?: string;
  readonly updated_at?: string;
}

interface SupabaseTerminalRow {
  readonly id: string;
  readonly company_id: string | null;
  readonly name: string;
  readonly location: string;
  readonly qr_secret: string;
  readonly active: boolean;
  readonly created_by: string | null;
  readonly extra_data?: Record<string, unknown> | null;
  readonly created_at?: string;
  readonly updated_at?: string;
}

interface SupabaseAttendanceRow {
  readonly id: string;
  readonly company_id: string | null;
  readonly employee_id: string;
  readonly uid: string;
  readonly employee_name: string;
  readonly badge_code: string;
  readonly department: string;
  readonly type: string;
  readonly date: string;
  readonly timestamp_ms: number | string;
  readonly terminal_id: string | null;
  readonly terminal_name: string;
  readonly source: string;
  readonly note: string | null;
  readonly is_deleted: boolean | null;
  readonly extra_data?: Record<string, unknown> | null;
  readonly created_at?: string;
}

interface SupabaseLeaveRow {
  readonly id: string;
  readonly company_id: string | null;
  readonly employee_id: string;
  readonly uid: string;
  readonly employee_name: string;
  readonly department: string;
  readonly type: string;
  readonly start_date: string;
  readonly end_date: string;
  readonly hours: number | string;
  readonly status: string;
  readonly protocol_code: string | null;
  readonly notes: string | null;
  readonly reviewed_by: string | null;
  readonly extra_data?: Record<string, unknown> | null;
  readonly created_at?: string;
  readonly updated_at?: string;
}

interface SupabaseSavedReportRow {
  readonly id: string;
  readonly company_id: string;
  readonly title: string;
  readonly start_date: string;
  readonly end_date: string;
  readonly format: string;
  readonly created_by: string;
  readonly employee_count: number;
  readonly session_count: number;
  readonly clean_payroll_count: number;
  readonly total_worked_hours: number | string;
  readonly total_overtime_hours: number | string;
  readonly summary_json: string;
  readonly is_deleted: boolean;
  readonly deleted_at_ms?: number | null;
  readonly deleted_by?: string | null;
  readonly created_at?: string;
  readonly updated_at?: string;
}

function isMissingColumnError(err: { code?: string; message?: string } | null, col: string): boolean {
  if (!err) return false;
  const code = (err.code || '').toUpperCase();
  const msg = (err.message || '').toLowerCase();
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    (msg.includes(col.toLowerCase()) && (msg.includes('column') || msg.includes('schema cache')))
  );
}

function mapEmployeeRow(row: SupabaseEmployeeRow): Employee {
  const ext = (row.extra_data && typeof row.extra_data === 'object' ? row.extra_data : {}) as Partial<Employee>;
  return {
    id: String(row.id),
    companyId: row.company_id ? String(row.company_id) : undefined,
    uid: row.uid ? String(row.uid) : '',
    email: String(row.email || ''),
    firstName: String(row.first_name || ''),
    lastName: String(row.last_name || ''),
    badgeCode: String(row.badge_code || ''),
    department: String(row.department || ''),
    role: (row.role || 'employee') as Employee['role'],
    status: (row.status || 'active') as Employee['status'],
    contractType: (row.contract_type || 'indeterminato') as Employee['contractType'],
    ccnlLevel: String(row.ccnl_level || ''),
    weeklyHours: Number(row.weekly_hours || 40),
    workDaysPerWeek: Number(row.work_days_per_week || 5),
    hireDate: String(row.hire_date || ''),
    contractEndDate: typeof ext.contractEndDate === 'string' ? ext.contractEndDate : '',
    annualVacationDays: Number(row.annual_vacation_days || 26),
    annualPermitHours: Number(row.annual_permit_hours || 104),
    initialVacationHours: Number(row.initial_vacation_hours || 0),
    initialPermitHours: Number(row.initial_permit_hours || 0),
    restDays: Array.isArray(ext.restDays) ? ext.restDays : undefined,
    variableRestDays: typeof ext.variableRestDays === 'boolean' ? ext.variableRestDays : undefined,
    inpsPosition: typeof ext.inpsPosition === 'string' ? ext.inpsPosition : undefined,
    inailPosition: typeof ext.inailPosition === 'string' ? ext.inailPosition : undefined,
    seniorityIncrements: typeof ext.seniorityIncrements === 'number' ? ext.seniorityIncrements : undefined,
    nextIncrementDate: typeof ext.nextIncrementDate === 'string' ? ext.nextIncrementDate : undefined,
    qualification: typeof ext.qualification === 'string' ? ext.qualification : undefined,
    jobTitle: typeof ext.jobTitle === 'string' ? ext.jobTitle : undefined,
    street: typeof ext.street === 'string' ? ext.street : undefined,
    streetNumber: typeof ext.streetNumber === 'string' ? ext.streetNumber : undefined,
    postalCode: typeof ext.postalCode === 'string' ? ext.postalCode : undefined,
    city: typeof ext.city === 'string' ? ext.city : undefined,
    province: typeof ext.province === 'string' ? ext.province : undefined,
    personalEmail: typeof ext.personalEmail === 'string' ? ext.personalEmail : undefined,
    mobile: typeof ext.mobile === 'string' ? ext.mobile : undefined,
    totpSeed: typeof ext.totpSeed === 'string' ? ext.totpSeed : undefined,
    twoFactorEnabled: typeof ext.twoFactorEnabled === 'boolean' ? ext.twoFactorEnabled : undefined,
    mustChangePassword: typeof ext.mustChangePassword === 'boolean' ? ext.mustChangePassword : undefined,
    privacyConsentAt: typeof ext.privacyConsentAt === 'string' ? ext.privacyConsentAt : undefined,
    privacyPolicyVersion: typeof ext.privacyPolicyVersion === 'string' ? ext.privacyPolicyVersion : undefined,
    gpsConsentAccepted: typeof ext.gpsConsentAccepted === 'boolean' ? ext.gpsConsentAccepted : undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapTerminalRow(row: SupabaseTerminalRow): Terminal {
  const ext = (row.extra_data && typeof row.extra_data === 'object' ? row.extra_data : {}) as Partial<Terminal>;
  return {
    id: String(row.id),
    companyId: row.company_id ? String(row.company_id) : undefined,
    name: String(row.name || ''),
    location: String(row.location || ''),
    qrSecret: String(row.qr_secret || ''),
    active: Boolean(row.active),
    createdBy: row.created_by ? String(row.created_by) : '',
    totpSeed: typeof ext.totpSeed === 'string' ? ext.totpSeed : undefined,
    geoEnabled: typeof ext.geoEnabled === 'boolean' ? ext.geoEnabled : undefined,
    latitude: typeof ext.latitude === 'number' ? ext.latitude : undefined,
    longitude: typeof ext.longitude === 'number' ? ext.longitude : undefined,
    radiusMeters: typeof ext.radiusMeters === 'number' ? ext.radiusMeters : undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapAttendanceRow(row: SupabaseAttendanceRow): AttendanceLog {
  const ext = (row.extra_data && typeof row.extra_data === 'object' ? row.extra_data : {}) as Partial<AttendanceLog>;
  return {
    id: String(row.id),
    companyId: row.company_id ? String(row.company_id) : undefined,
    employeeId: String(row.employee_id),
    uid: String(row.uid),
    employeeName: String(row.employee_name),
    badgeCode: String(row.badge_code),
    department: String(row.department),
    type: row.type as AttendanceLog['type'],
    date: String(row.date),
    timestampMs: Number(row.timestamp_ms),
    terminalId: row.terminal_id ? String(row.terminal_id) : '',
    terminalName: String(row.terminal_name),
    source: row.source as AttendanceLog['source'],
    note: String(row.note || ''),
    isDeleted: Boolean(row.is_deleted),
    geoStatus: ext.geoStatus,
    latitude: typeof ext.latitude === 'number' ? ext.latitude : undefined,
    longitude: typeof ext.longitude === 'number' ? ext.longitude : undefined,
    distanceMeters: typeof ext.distanceMeters === 'number' ? ext.distanceMeters : undefined,
    totpVerified: typeof ext.totpVerified === 'boolean' ? ext.totpVerified : undefined,
    offlineSynced: typeof ext.offlineSynced === 'boolean' ? ext.offlineSynced : undefined,
    validationStatus: ext.validationStatus,
    anomalyReason: typeof ext.anomalyReason === 'string' ? ext.anomalyReason : undefined,
    approvedBy: typeof ext.approvedBy === 'string' ? ext.approvedBy : undefined,
    clockOffsetMs: typeof ext.clockOffsetMs === 'number' ? ext.clockOffsetMs : undefined,
    deletedAtMs: typeof ext.deletedAtMs === 'number' ? ext.deletedAtMs : undefined,
    deletedBy: typeof ext.deletedBy === 'string' ? ext.deletedBy : undefined,
    createdAt: row.created_at,
  };
}

function mapLeaveRow(row: SupabaseLeaveRow): LeaveRequest {
  const ext = (row.extra_data && typeof row.extra_data === 'object' ? row.extra_data : {}) as Partial<LeaveRequest>;
  return {
    id: String(row.id),
    companyId: row.company_id ? String(row.company_id) : undefined,
    employeeId: String(row.employee_id),
    uid: String(row.uid),
    employeeName: String(row.employee_name),
    department: String(row.department),
    type: row.type as LeaveRequest['type'],
    startDate: String(row.start_date),
    endDate: String(row.end_date),
    hours: Number(row.hours),
    status: row.status as LeaveRequest['status'],
    protocolCode: String(row.protocol_code || ''),
    notes: String(row.notes || ''),
    reviewedBy: String(row.reviewed_by || ''),
    linkedLogIds: Array.isArray(ext.linkedLogIds) ? ext.linkedLogIds : undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function fetchCompanyEmployees(companyId: string): Promise<Employee[]> {
  const { data, error } = await supabase
    .from('employees')
    .select('*')
    .eq('company_id', companyId);

  if (error || !data) return [];
  return (data as SupabaseEmployeeRow[]).map(mapEmployeeRow);
}

export async function fetchEmployeesList(uidFilter?: string): Promise<Employee[]> {
  let req = supabase.from('employees').select('*');
  if (uidFilter) {
    req = req.eq('uid', uidFilter);
  }
  const { data, error } = await req;
  if (error || !data) return [];
  return (data as SupabaseEmployeeRow[]).map(mapEmployeeRow);
}

export async function findEmployeesByUidOrEmail(
  uid: string,
  emailLower?: string
): Promise<Employee[]> {
  const { data: byUid } = await supabase.from('employees').select('*').eq('uid', uid);
  const merged = new Map<string, Employee>();
  for (const row of (byUid ?? []) as SupabaseEmployeeRow[]) {
    const emp = mapEmployeeRow(row);
    merged.set(emp.id, emp);
  }
  if (emailLower) {
    const { data: byEmail } = await supabase
      .from('employees')
      .select('*')
      .eq('email', emailLower);
    for (const row of (byEmail ?? []) as SupabaseEmployeeRow[]) {
      const emp = mapEmployeeRow(row);
      if (!merged.has(emp.id)) {
        merged.set(emp.id, emp);
      }
    }
  }
  return Array.from(merged.values());
}

export async function createEmployeeRecord(
  emp: Omit<Employee, 'id' | 'createdAt' | 'updatedAt'>
): Promise<Employee> {
  const extraData: Record<string, unknown> = {
    contractEndDate: emp.contractEndDate || '',
    restDays: emp.restDays,
    variableRestDays: emp.variableRestDays,
    inpsPosition: emp.inpsPosition,
    inailPosition: emp.inailPosition,
    seniorityIncrements: emp.seniorityIncrements,
    nextIncrementDate: emp.nextIncrementDate,
    qualification: emp.qualification,
    jobTitle: emp.jobTitle,
    street: emp.street,
    streetNumber: emp.streetNumber,
    postalCode: emp.postalCode,
    city: emp.city,
    province: emp.province,
    personalEmail: emp.personalEmail,
    mobile: emp.mobile,
    totpSeed: emp.totpSeed,
    twoFactorEnabled: emp.twoFactorEnabled,
    mustChangePassword: emp.mustChangePassword,
    privacyConsentAt: emp.privacyConsentAt,
    privacyPolicyVersion: emp.privacyPolicyVersion,
    gpsConsentAccepted: emp.gpsConsentAccepted,
  };

  const basePayload = {
    company_id: emp.companyId && emp.companyId !== 'main' ? emp.companyId : null,
    uid: emp.uid || null,
    email: emp.email.toLowerCase(),
    first_name: emp.firstName,
    last_name: emp.lastName,
    badge_code: emp.badgeCode,
    department: emp.department,
    role: emp.role,
    status: emp.status,
    contract_type: emp.contractType,
    ccnl_level: emp.ccnlLevel,
    weekly_hours: emp.weeklyHours,
    work_days_per_week: emp.workDaysPerWeek,
    hire_date: emp.hireDate,
    annual_vacation_days: emp.annualVacationDays,
    annual_permit_hours: emp.annualPermitHours,
    initial_vacation_hours: emp.initialVacationHours,
    initial_permit_hours: emp.initialPermitHours,
  };

  const { data, error } = await supabase
    .from('employees')
    .insert({ ...basePayload, extra_data: extraData })
    .select('*')
    .single();

  if (error && isMissingColumnError(error, 'extra_data')) {
    const { data: fallbackData, error: fallbackErr } = await supabase
      .from('employees')
      .insert(basePayload)
      .select('*')
      .single();
    if (fallbackErr || !fallbackData) {
      throw new Error(fallbackErr?.message || 'Errore creazione dipendente su Supabase.');
    }
    notifyDataChanged();
    return { ...mapEmployeeRow(fallbackData as SupabaseEmployeeRow), ...emp, id: String(fallbackData.id) };
  }

  if (error || !data) {
    throw new Error(error?.message || 'Errore creazione dipendente su Supabase.');
  }

  notifyDataChanged();
  return mapEmployeeRow(data as SupabaseEmployeeRow);
}

function notifyDataChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('presenzaqr-data-changed'));
  }
}

export async function updateEmployeeFields(
  employeeId: string,
  updates: Partial<Omit<Employee, 'id' | 'createdAt' | 'updatedAt'>>
): Promise<void> {
  const corePatch: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };
  if (updates.companyId !== undefined) {
    corePatch.company_id =
      updates.companyId && updates.companyId !== 'main' ? updates.companyId : null;
  }
  if (updates.uid !== undefined) corePatch.uid = updates.uid || null;
  if (updates.email !== undefined) corePatch.email = updates.email.toLowerCase();
  if (updates.firstName !== undefined) corePatch.first_name = updates.firstName;
  if (updates.lastName !== undefined) corePatch.last_name = updates.lastName;
  if (updates.badgeCode !== undefined) corePatch.badge_code = updates.badgeCode;
  if (updates.department !== undefined) corePatch.department = updates.department;
  if (updates.role !== undefined) corePatch.role = updates.role;
  if (updates.status !== undefined) corePatch.status = updates.status;
  if (updates.contractType !== undefined) corePatch.contract_type = updates.contractType;
  if (updates.ccnlLevel !== undefined) corePatch.ccnl_level = updates.ccnlLevel;
  if (updates.weeklyHours !== undefined) corePatch.weekly_hours = updates.weeklyHours;
  if (updates.workDaysPerWeek !== undefined) corePatch.work_days_per_week = updates.workDaysPerWeek;
  if (updates.hireDate !== undefined) corePatch.hire_date = updates.hireDate;
  if (updates.annualVacationDays !== undefined) {
    corePatch.annual_vacation_days = updates.annualVacationDays;
  }
  if (updates.annualPermitHours !== undefined) {
    corePatch.annual_permit_hours = updates.annualPermitHours;
  }
  if (updates.initialVacationHours !== undefined) {
    corePatch.initial_vacation_hours = updates.initialVacationHours;
  }
  if (updates.initialPermitHours !== undefined) {
    corePatch.initial_permit_hours = updates.initialPermitHours;
  }

  const extraKeys: Array<keyof Omit<Employee, 'id' | 'createdAt' | 'updatedAt'>> = [
    'contractEndDate',
    'restDays',
    'variableRestDays',
    'inpsPosition',
    'inailPosition',
    'seniorityIncrements',
    'nextIncrementDate',
    'qualification',
    'jobTitle',
    'street',
    'streetNumber',
    'postalCode',
    'city',
    'province',
    'personalEmail',
    'mobile',
    'totpSeed',
    'twoFactorEnabled',
    'mustChangePassword',
    'privacyConsentAt',
    'privacyPolicyVersion',
    'gpsConsentAccepted',
  ];

  const hasExtraUpdates = extraKeys.some((k) => updates[k] !== undefined);

  if (hasExtraUpdates) {
    const { data: existing } = await supabase
      .from('employees')
      .select('extra_data')
      .eq('id', employeeId)
      .maybeSingle();

    const currentExtra =
      existing && typeof existing.extra_data === 'object' && existing.extra_data !== null
        ? (existing.extra_data as Record<string, unknown>)
        : {};
    const nextExtra: Record<string, unknown> = { ...currentExtra };
    for (const k of extraKeys) {
      if (updates[k] !== undefined) {
        nextExtra[k] = updates[k];
      }
    }

    const { error } = await supabase
      .from('employees')
      .update({ ...corePatch, extra_data: nextExtra })
      .eq('id', employeeId);
    if (error && isMissingColumnError(error, 'extra_data')) {
      const { error: coreErr } = await supabase
        .from('employees')
        .update(corePatch)
        .eq('id', employeeId);
      if (coreErr) throw new Error(coreErr.message);
      notifyDataChanged();
      return;
    }
    if (error) throw new Error(error.message);
    notifyDataChanged();
    return;
  }

  const { error } = await supabase.from('employees').update(corePatch).eq('id', employeeId);
  if (error) throw new Error(error.message);
  notifyDataChanged();
}

export async function deleteEmployeeRecord(employeeId: string): Promise<void> {
  const { error } = await supabase.from('employees').delete().eq('id', employeeId);
  if (error) {
    throw new Error(error.message || 'Errore eliminazione dipendente su Supabase.');
  }
  notifyDataChanged();
}

export async function fetchCompanyTerminals(companyId: string): Promise<Terminal[]> {
  const { data, error } = await supabase
    .from('terminals')
    .select('*')
    .eq('company_id', companyId);

  if (error || !data) return [];
  return (data as SupabaseTerminalRow[]).map(mapTerminalRow);
}

export async function fetchTerminalsList(activeOnly: boolean): Promise<Terminal[]> {
  let req = supabase.from('terminals').select('*');
  if (activeOnly) {
    req = req.eq('active', true);
  }
  const { data, error } = await req;
  if (error || !data) return [];
  return (data as SupabaseTerminalRow[]).map(mapTerminalRow);
}

export async function createTerminalRecord(
  term: Omit<Terminal, 'id' | 'createdAt' | 'updatedAt'>
): Promise<Terminal> {
  const extraData: Record<string, unknown> = {
    totpSeed: term.totpSeed,
    geoEnabled: term.geoEnabled,
    latitude: term.latitude,
    longitude: term.longitude,
    radiusMeters: term.radiusMeters,
  };
  const basePayload = {
    company_id: term.companyId && term.companyId !== 'main' ? term.companyId : null,
    name: term.name,
    location: term.location,
    qr_secret: term.qrSecret,
    active: term.active,
    created_by: term.createdBy || null,
  };

  const { data, error } = await supabase
    .from('terminals')
    .insert({ ...basePayload, extra_data: extraData })
    .select('*')
    .single();

  if (error && isMissingColumnError(error, 'extra_data')) {
    const { data: fallbackData, error: fallbackErr } = await supabase
      .from('terminals')
      .insert(basePayload)
      .select('*')
      .single();
    if (fallbackErr || !fallbackData) {
      throw new Error(fallbackErr?.message || 'Errore creazione terminale su Supabase.');
    }
    notifyDataChanged();
    return { ...mapTerminalRow(fallbackData as SupabaseTerminalRow), ...term, id: String(fallbackData.id) };
  }

  if (error || !data) {
    throw new Error(error?.message || 'Errore creazione terminale su Supabase.');
  }

  notifyDataChanged();
  return mapTerminalRow(data as SupabaseTerminalRow);
}

export async function updateTerminalFields(
  terminalId: string,
  updates: Partial<Omit<Terminal, 'id' | 'createdAt' | 'updatedAt'>>
): Promise<void> {
  const corePatch: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };
  if (updates.companyId !== undefined) {
    corePatch.company_id =
      updates.companyId && updates.companyId !== 'main' ? updates.companyId : null;
  }
  if (updates.name !== undefined) corePatch.name = updates.name;
  if (updates.location !== undefined) corePatch.location = updates.location;
  if (updates.qrSecret !== undefined) corePatch.qr_secret = updates.qrSecret;
  if (updates.active !== undefined) corePatch.active = updates.active;

  const extraKeys: Array<keyof Omit<Terminal, 'id' | 'createdAt' | 'updatedAt'>> = [
    'totpSeed',
    'geoEnabled',
    'latitude',
    'longitude',
    'radiusMeters',
  ];
  const hasExtraUpdates = extraKeys.some((k) => updates[k] !== undefined);

  if (hasExtraUpdates) {
    const { data: existing } = await supabase
      .from('terminals')
      .select('extra_data')
      .eq('id', terminalId)
      .maybeSingle();

    const currentExtra =
      existing && typeof existing.extra_data === 'object' && existing.extra_data !== null
        ? (existing.extra_data as Record<string, unknown>)
        : {};
    const nextExtra: Record<string, unknown> = { ...currentExtra };
    for (const k of extraKeys) {
      if (updates[k] !== undefined) {
        nextExtra[k] = updates[k];
      }
    }

    const { error } = await supabase
      .from('terminals')
      .update({ ...corePatch, extra_data: nextExtra })
      .eq('id', terminalId);
    if (error && isMissingColumnError(error, 'extra_data')) {
      const { error: coreErr } = await supabase
        .from('terminals')
        .update(corePatch)
        .eq('id', terminalId);
      if (coreErr) throw new Error(coreErr.message);
      notifyDataChanged();
      return;
    }
    if (error) throw new Error(error.message);
    notifyDataChanged();
    return;
  }

  const { error } = await supabase.from('terminals').update(corePatch).eq('id', terminalId);
  if (error) throw new Error(error.message);
  notifyDataChanged();
}

export async function deleteTerminalRecord(terminalId: string): Promise<void> {
  const { error } = await supabase.from('terminals').delete().eq('id', terminalId);
  if (error) {
    throw new Error(error.message || 'Errore eliminazione terminale su Supabase.');
  }
  notifyDataChanged();
}

export async function fetchCompanyAttendanceLogs(companyId: string): Promise<AttendanceLog[]> {
  const { data, error } = await supabase
    .from('attendance_logs')
    .select('*')
    .eq('company_id', companyId)
    .order('timestamp_ms', { ascending: false });

  if (error || !data) return [];
  return (data as SupabaseAttendanceRow[]).map(mapAttendanceRow);
}

function sanitizeFilterValue(val: string | undefined): string {
  if (!val) return '';
  const trimmed = val.trim();
  return /^[a-zA-Z0-9_-]{1,128}$/.test(trimmed) ? trimmed : '';
}

export async function linkAuthenticatedEmployeeHistory(): Promise<{
  readonly linkedEmployees: number;
  readonly linkedLogs: number;
  readonly linkedLeaves: number;
} | null> {
  try {
    const { data: sessionData } = await supabase.auth.getSession();
    const accessToken = sessionData.session?.access_token;
    if (!accessToken) return null;

    const resp = await fetch('/api/employee/link-history', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });
    if (!resp.ok) return null;
    const payload = (await resp.json().catch(() => null)) as {
      linkedEmployees?: unknown;
      linkedLogs?: unknown;
      linkedLeaves?: unknown;
    } | null;
    if (!payload) return null;
    return {
      linkedEmployees: Number(payload.linkedEmployees || 0),
      linkedLogs: Number(payload.linkedLogs || 0),
      linkedLeaves: Number(payload.linkedLeaves || 0),
    };
  } catch {
    return null;
  }
}

export async function fetchAttendanceLogsList(
  uidFilter?: string,
  employeeIdFilter?: string
): Promise<AttendanceLog[]> {
  let req = supabase
    .from('attendance_logs')
    .select('*')
    .order('timestamp_ms', { ascending: false });
  const cleanUid = sanitizeFilterValue(uidFilter);
  const cleanEmpId = sanitizeFilterValue(employeeIdFilter);
  if (cleanUid && cleanEmpId) {
    req = req.or(`uid.eq.${cleanUid},employee_id.eq.${cleanEmpId}`);
  } else if (cleanUid) {
    req = req.eq('uid', cleanUid);
  } else if (cleanEmpId) {
    req = req.eq('employee_id', cleanEmpId);
  }
  const { data, error } = await req;
  if (error || !data) return [];
  return (data as SupabaseAttendanceRow[]).map(mapAttendanceRow);
}

export async function updateAttendanceLogFields(
  logId: string,
  updates: Partial<Omit<AttendanceLog, 'id' | 'createdAt'>> & {
    readonly clearAnomalyReason?: boolean;
  }
): Promise<void> {
  const corePatch: Record<string, unknown> = {};
  if (updates.type !== undefined) corePatch.type = updates.type;
  if (updates.date !== undefined) corePatch.date = updates.date;
  if (updates.timestampMs !== undefined) corePatch.timestamp_ms = updates.timestampMs;
  if (updates.terminalId !== undefined) corePatch.terminal_id = updates.terminalId || null;
  if (updates.terminalName !== undefined) corePatch.terminal_name = updates.terminalName;
  if (updates.note !== undefined) corePatch.note = updates.note;
  if (updates.isDeleted !== undefined) corePatch.is_deleted = updates.isDeleted;

  const extraKeys: Array<keyof Omit<AttendanceLog, 'id' | 'createdAt'>> = [
    'geoStatus',
    'latitude',
    'longitude',
    'distanceMeters',
    'totpVerified',
    'offlineSynced',
    'validationStatus',
    'anomalyReason',
    'approvedBy',
    'clockOffsetMs',
    'deletedAtMs',
    'deletedBy',
  ];
  const hasExtraUpdates =
    updates.clearAnomalyReason === true || extraKeys.some((k) => updates[k] !== undefined);

  if (hasExtraUpdates) {
    const { data: existing } = await supabase
      .from('attendance_logs')
      .select('extra_data')
      .eq('id', logId)
      .maybeSingle();

    const currentExtra =
      existing && typeof existing.extra_data === 'object' && existing.extra_data !== null
        ? (existing.extra_data as Record<string, unknown>)
        : {};
    const nextExtra: Record<string, unknown> = { ...currentExtra };
    for (const k of extraKeys) {
      if (updates[k] !== undefined) {
        nextExtra[k] = updates[k];
      }
    }
    if (updates.clearAnomalyReason) {
      delete nextExtra.anomalyReason;
    }

    const { error } = await supabase
      .from('attendance_logs')
      .update({ ...corePatch, extra_data: nextExtra })
      .eq('id', logId);
    if (error && isMissingColumnError(error, 'extra_data')) {
      if (Object.keys(corePatch).length > 0) {
        const { error: coreErr } = await supabase
          .from('attendance_logs')
          .update(corePatch)
          .eq('id', logId);
        if (coreErr) throw new Error(coreErr.message);
      }
      notifyDataChanged();
      return;
    }
    if (error) throw new Error(error.message);
    notifyDataChanged();
    return;
  }

  if (Object.keys(corePatch).length > 0) {
    const { error } = await supabase.from('attendance_logs').update(corePatch).eq('id', logId);
    if (error) throw new Error(error.message);
    notifyDataChanged();
  }
}

export async function deleteAttendanceLogRecord(logId: string): Promise<void> {
  const { error } = await supabase.from('attendance_logs').delete().eq('id', logId);
  if (error) {
    throw new Error(error.message || 'Errore eliminazione timbratura su Supabase.');
  }
  notifyDataChanged();
}

export async function fetchCompanyLeaveRequests(companyId: string): Promise<LeaveRequest[]> {
  const { data, error } = await supabase
    .from('leave_requests')
    .select('*')
    .eq('company_id', companyId)
    .order('created_at', { ascending: false });

  if (error || !data) return [];
  return (data as SupabaseLeaveRow[]).map(mapLeaveRow);
}

export async function fetchLeaveRequestsList(
  uidFilter?: string,
  employeeIdFilter?: string
): Promise<LeaveRequest[]> {
  let req = supabase
    .from('leave_requests')
    .select('*')
    .order('created_at', { ascending: false });
  const cleanUid = sanitizeFilterValue(uidFilter);
  const cleanEmpId = sanitizeFilterValue(employeeIdFilter);
  if (cleanUid && cleanEmpId) {
    req = req.or(`uid.eq.${cleanUid},employee_id.eq.${cleanEmpId}`);
  } else if (cleanUid) {
    req = req.eq('uid', cleanUid);
  } else if (cleanEmpId) {
    req = req.eq('employee_id', cleanEmpId);
  }
  const { data, error } = await req;
  if (error || !data) return [];
  return (data as SupabaseLeaveRow[]).map(mapLeaveRow);
}

export async function updateLeaveRequestFields(
  leaveId: string,
  updates: Partial<Pick<LeaveRequest, 'status' | 'reviewedBy'>>
): Promise<void> {
  const patch: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };
  if (updates.status !== undefined) patch.status = updates.status;
  if (updates.reviewedBy !== undefined) patch.reviewed_by = updates.reviewedBy;

  const { error } = await supabase.from('leave_requests').update(patch).eq('id', leaveId);
  if (error) {
    throw new Error(error.message || 'Errore aggiornamento richiesta su Supabase.');
  }
  notifyDataChanged();
}

export async function deleteLeaveRequestsBatch(leaveIds: string[]): Promise<void> {
  const cleanIds = Array.from(new Set(leaveIds.filter(Boolean)));
  if (cleanIds.length === 0) return;

  const CHUNK_SIZE = 200;
  for (let i = 0; i < cleanIds.length; i += CHUNK_SIZE) {
    const chunk = cleanIds.slice(i, i + CHUNK_SIZE);
    const { error } = await supabase.from('leave_requests').delete().in('id', chunk);
    if (error) {
      throw new Error(error.message || 'Errore eliminazione richieste su Supabase.');
    }
  }
  notifyDataChanged();
}

export async function fetchSavedReportsList(): Promise<SavedReport[] | null> {
  try {
    const { data, error } = await supabase
      .from('saved_reports')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) return null;
    return ((data ?? []) as SupabaseSavedReportRow[]).map((row) => ({
      id: String(row.id),
      companyId: String(row.company_id),
      title: String(row.title),
      startDate: String(row.start_date),
      endDate: String(row.end_date),
      format: row.format as SavedReport['format'],
      createdBy: String(row.created_by),
      employeeCount: Number(row.employee_count || 0),
      sessionCount: Number(row.session_count || 0),
      cleanPayrollCount: Number(row.clean_payroll_count || 0),
      totalWorkedHours: Number(row.total_worked_hours || 0),
      totalOvertimeHours: Number(row.total_overtime_hours || 0),
      summaryJson: String(row.summary_json || '{}'),
      isDeleted: Boolean(row.is_deleted),
      deletedAtMs: row.deleted_at_ms ?? undefined,
      deletedBy: row.deleted_by ?? undefined,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  } catch {
    return null;
  }
}

export async function createSavedReportRecord(
  report: Omit<SavedReport, 'id' | 'createdAt' | 'updatedAt'>
): Promise<string | null> {
  if (!report.companyId || report.companyId === 'main') {
    return null;
  }
  const { data, error } = await supabase
    .from('saved_reports')
    .insert({
      company_id: report.companyId,
      title: report.title,
      start_date: report.startDate,
      end_date: report.endDate,
      format: report.format,
      created_by: report.createdBy,
      employee_count: report.employeeCount,
      session_count: report.sessionCount,
      clean_payroll_count: report.cleanPayrollCount,
      total_worked_hours: report.totalWorkedHours,
      total_overtime_hours: report.totalOvertimeHours,
      summary_json: report.summaryJson,
      is_deleted: Boolean(report.isDeleted),
      deleted_at_ms: report.deletedAtMs ?? 0,
      deleted_by: report.deletedBy ?? '',
    })
    .select('id')
    .single();

  if (error || !data) {
    return null;
  }

  notifyDataChanged();
  return String(data.id);
}

export async function updateSavedReportFields(
  reportId: string,
  updates: Partial<Pick<SavedReport, 'isDeleted' | 'deletedAtMs' | 'deletedBy'>>
): Promise<void> {
  const patch: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };
  if (updates.isDeleted !== undefined) patch.is_deleted = updates.isDeleted;
  if (updates.deletedAtMs !== undefined) patch.deleted_at_ms = updates.deletedAtMs;
  if (updates.deletedBy !== undefined) patch.deleted_by = updates.deletedBy;

  const { error } = await supabase.from('saved_reports').update(patch).eq('id', reportId);
  if (!error) {
    notifyDataChanged();
  }
}

export async function deleteSavedReportRecord(reportId: string): Promise<void> {
  const { error } = await supabase.from('saved_reports').delete().eq('id', reportId);
  if (!error) {
    notifyDataChanged();
  }
}

export async function recordAttendancePunchOrThrow(
  punch: Omit<AttendanceLog, 'id' | 'createdAt'>
): Promise<string> {
  const extraData: Record<string, unknown> = {
    geoStatus: punch.geoStatus,
    latitude: punch.latitude,
    longitude: punch.longitude,
    distanceMeters: punch.distanceMeters,
    totpVerified: punch.totpVerified,
    offlineSynced: punch.offlineSynced,
    validationStatus: punch.validationStatus,
    anomalyReason: punch.anomalyReason,
    approvedBy: punch.approvedBy,
    clockOffsetMs: punch.clockOffsetMs,
  };

  const basePayload = {
    company_id: punch.companyId && punch.companyId !== 'main' ? punch.companyId : null,
    employee_id: punch.employeeId,
    uid: punch.uid,
    employee_name: punch.employeeName,
    badge_code: punch.badgeCode,
    department: punch.department,
    type: punch.type,
    date: punch.date,
    timestamp_ms: punch.timestampMs,
    terminal_id: punch.terminalId || null,
    terminal_name: punch.terminalName,
    source: punch.source,
    note: punch.note || '',
    is_deleted: false,
  };

  let res = await supabase
    .from('attendance_logs')
    .insert({ ...basePayload, extra_data: extraData })
    .select('id')
    .single();

  if (res.error && isMissingColumnError(res.error, 'extra_data')) {
    res = await supabase.from('attendance_logs').insert(basePayload).select('id').single();
  }

  if (res.error || !res.data) {
    throw new Error(res.error?.message || 'Errore registrazione timbratura su Supabase.');
  }

  const logId = String(res.data.id);
  notifyDataChanged();
  void logAuditEvent(
    'ATTENDANCE_PUNCH',
    'INFO',
    `attendanceLogs/${logId}`,
    `Timbratura ${punch.type} registrata per ${punch.employeeName}`,
    'USER',
    punch.companyId
  );
  return logId;
}

export async function recordAttendancePunch(
  punch: Omit<AttendanceLog, 'id' | 'createdAt'>
): Promise<string | null> {
  try {
    return await recordAttendancePunchOrThrow(punch);
  } catch (err) {
    console.warn('Errore registrazione timbratura su Supabase:', err);
    return null;
  }
}

export async function createLeaveRequestOrThrow(
  leave: Omit<LeaveRequest, 'id' | 'createdAt'>
): Promise<string> {
  const basePayload = {
    company_id: leave.companyId && leave.companyId !== 'main' ? leave.companyId : null,
    employee_id: leave.employeeId,
    uid: leave.uid,
    employee_name: leave.employeeName,
    department: leave.department,
    type: leave.type,
    start_date: leave.startDate,
    end_date: leave.endDate,
    hours: leave.hours,
    status: leave.status,
    protocol_code: leave.protocolCode,
    notes: leave.notes,
    reviewed_by: leave.reviewedBy || '',
  };

  const extraData: Record<string, unknown> =
    leave.linkedLogIds && leave.linkedLogIds.length > 0
      ? { linkedLogIds: leave.linkedLogIds }
      : {};

  let res = await supabase
    .from('leave_requests')
    .insert({ ...basePayload, extra_data: extraData })
    .select('id')
    .single();

  if (res.error && isMissingColumnError(res.error, 'extra_data')) {
    res = await supabase.from('leave_requests').insert(basePayload).select('id').single();
  }

  if (res.error || !res.data) {
    throw new Error(
      res.error?.message || 'Errore creazione richiesta permesso/ferie su Supabase.'
    );
  }

  const leaveId = String(res.data.id);
  notifyDataChanged();
  void logAuditEvent(
    'LEAVE_REQUEST',
    'INFO',
    `leaveRequests/${leaveId}`,
    `Richiesta ${leave.type} creata per ${leave.employeeName}`,
    'USER',
    leave.companyId
  );
  return leaveId;
}

export async function createLeaveRequestRecord(
  leave: Omit<LeaveRequest, 'id' | 'createdAt'>
): Promise<string | null> {
  try {
    return await createLeaveRequestOrThrow(leave);
  } catch (err) {
    console.warn('Errore creazione richiesta permesso/ferie su Supabase:', err);
    return null;
  }
}


