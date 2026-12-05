import type { Employee } from '../types';
import { maskEmail } from './audit';

export interface BoundEmployeeDevice {
  uid: string;
  email: string;
  employeeId: string;
  employeeName: string;
  badgeCode: string;
  companyId?: string;
  boundAtIso: string;
}

const DEVICE_LOCK_STORAGE_KEY = 'presenzaqr_employee_device_lock_v1';

export function getBoundEmployeeDevice(): BoundEmployeeDevice | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(DEVICE_LOCK_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<BoundEmployeeDevice>;
    if (!parsed || typeof parsed !== 'object') return null;
    const uid = typeof parsed.uid === 'string' ? parsed.uid.trim() : '';
    const email = typeof parsed.email === 'string' ? parsed.email.trim().toLowerCase() : '';
    const employeeId =
      typeof parsed.employeeId === 'string' ? parsed.employeeId.trim() : '';
    if (!uid && !email && !employeeId) return null;
    return {
      uid,
      email,
      employeeId,
      employeeName:
        typeof parsed.employeeName === 'string' && parsed.employeeName.trim()
          ? parsed.employeeName.trim()
          : maskEmail(email),
      badgeCode: typeof parsed.badgeCode === 'string' ? parsed.badgeCode.trim() : '',
      companyId:
        typeof parsed.companyId === 'string' && parsed.companyId.trim()
          ? parsed.companyId.trim()
          : undefined,
      boundAtIso:
        typeof parsed.boundAtIso === 'string' && parsed.boundAtIso
          ? parsed.boundAtIso
          : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function doesAuthUserMatchBoundDevice(
  bound: BoundEmployeeDevice,
  authUser: { uid: string; email?: string | null }
): boolean {
  if (bound.uid && authUser.uid) {
    return bound.uid === authUser.uid;
  }
  const normalizedEmail = (authUser.email || '').trim().toLowerCase();
  return Boolean(bound.email && normalizedEmail && bound.email === normalizedEmail);
}

export function doesEmployeeMatchBoundDevice(
  bound: BoundEmployeeDevice,
  employee: Pick<Employee, 'id' | 'uid' | 'email'>,
  authUid?: string
): boolean {
  if (bound.employeeId && employee.id && bound.employeeId !== employee.id) {
    return false;
  }
  const effectiveUid = authUid || employee.uid;
  if (bound.uid && effectiveUid && bound.uid !== effectiveUid) {
    return false;
  }
  const empEmail = (employee.email || '').trim().toLowerCase();
  if (bound.email && empEmail && bound.email !== empEmail) {
    return false;
  }
  return true;
}

export function bindDeviceToEmployee(
  employee: Pick<
    Employee,
    'id' | 'uid' | 'email' | 'firstName' | 'lastName' | 'badgeCode' | 'companyId'
  >,
  authUid: string,
  authEmail?: string | null
): BoundEmployeeDevice | null {
  if (typeof window === 'undefined') return null;

  const existing = getBoundEmployeeDevice();
  if (existing && !doesEmployeeMatchBoundDevice(existing, employee, authUid)) {
    // Never overwrite a device already bound to another employee
    return existing;
  }

  const normalizedEmail = (employee.email || authEmail || '').trim().toLowerCase();
  const fullName = `${employee.firstName || ''} ${employee.lastName || ''}`.trim();
  const record: BoundEmployeeDevice = {
    uid: (authUid || employee.uid || existing?.uid || '').trim(),
    email: normalizedEmail || existing?.email || '',
    employeeId: (employee.id || existing?.employeeId || '').trim(),
    employeeName: fullName || existing?.employeeName || maskEmail(normalizedEmail),
    badgeCode: (employee.badgeCode || existing?.badgeCode || '').trim(),
    companyId: employee.companyId || existing?.companyId,
    boundAtIso: existing?.boundAtIso || new Date().toISOString(),
  };

  try {
    window.localStorage.setItem(DEVICE_LOCK_STORAGE_KEY, JSON.stringify(record));
  } catch {
    // ignore storage quota errors
  }
  return record;
}

export function buildDeviceSwitchBlockedMessage(bound: BoundEmployeeDevice): string {
  const masked = maskEmail(bound.email);
  return `Accesso bloccato per sicurezza: questa app è già associata in modo esclusivo a ${bound.employeeName} (${masked}). Non è consentito accedere con i dati di un altro dipendente. L'evento è stato registrato nel backend.`;
}
