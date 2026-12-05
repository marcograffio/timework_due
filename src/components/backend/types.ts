import type { AttendanceLog, QrTheme, SavedReport } from '../../types';

export type AdminTab =
  | 'settings'
  | 'overview'
  | 'employees'
  | 'terminals'
  | 'logs'
  | 'leaves'
  | 'reports'
  | 'backups'
  | 'audit'
  | 'trash';

export interface CompanySettingsFormState {
  ragioneSociale: string;
  companyName: string;
  vatNumber: string;
  street: string;
  streetNumber: string;
  postalCode: string;
  city: string;
  province: string;
  phone: string;
  mobile: string;
  contactEmail: string;
  hasDifferentLegalAddress: boolean;
  legalStreet: string;
  legalStreetNumber: string;
  legalCity: string;
  legalProvince: string;
  legalPostalCode: string;
  legalPhone: string;
  legalMobile: string;
  legalContactEmail: string;
  latePenaltyEnabled: boolean;
  latePenaltyMinutes: 15 | 30;
  workStartTime: string;
  dynamicQrReaderEnabled: boolean;
  totpCheckEnabled: boolean;
  gpsRandomCodeEnabled: boolean;
  leaveRequestsEnabled: boolean;
}

export interface QrBrandFormState {
  companyName: string;
  logoDataUrl: string;
  qrTagline: string;
  qrTheme: QrTheme;
  qrCenterLogo: boolean;
}

export type ConfirmTrashAction =
  | { kind: 'log'; log: AttendanceLog }
  | { kind: 'report'; report: SavedReport }
  | { kind: 'delete_selected'; logIds: string[]; reportIds: string[] }
  | { kind: 'empty_trash' };

export function isForgottenCloseNote(text?: string): boolean {
  return Boolean(text && text.toLowerCase().includes('chiusura dimenticata'));
}
