import { supabase } from '../supabaseClient';
import type { CompanyTenant as SharedCompanyTenant } from '../../../shared/types';
import type {
  CompanyTenant,
  LeavePermitMode,
  LeavePermitStepHours,
  LeaveVacationMode,
  QrTheme,
  SubscriptionPlanType,
} from '../types';
import { logAuditEvent } from '../utils/auditLogger';

export interface CompanyExtendedSettings {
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
  referentFirstName?: string;
  referentLastName?: string;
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
  leaveRequestsVisibleInBackend?: boolean;
  gpsRandomCodeVisibleInBackend?: boolean;
  totpCheckVisibleInBackend?: boolean;
  dynamicQrReaderVisibleInBackend?: boolean;
  latePenaltyVisibleInBackend?: boolean;
  employeePrintEnabled?: boolean;
  leavePermitMode?: LeavePermitMode;
  leaveVacationMode?: LeaveVacationMode;
  leavePermitStepHours?: LeavePermitStepHours;
  leaveAutoExcludeRestDays?: boolean;
  closureFullDays?: number[];
  closureHalfDays?: number[];
}

interface SupabaseCompanyRow {
  readonly id: string;
  readonly company_name: string;
  readonly ragione_sociale: string | null;
  readonly vat_number: string;
  readonly pec_email: string | null;
  readonly sdi_code: string | null;
  readonly address: string;
  readonly admin_email: string;
  readonly subscription_plan: string;
  readonly start_date: string;
  readonly end_date: string;
  readonly price_eur: number | string;
  readonly status: string;
  readonly settings?: CompanyExtendedSettings | null;
  readonly created_at?: string;
  readonly updated_at?: string;
}

function isMissingSettingsColumnError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  const code = (err.code || '').toUpperCase();
  const msg = (err.message || '').toLowerCase();
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    (msg.includes('settings') && (msg.includes('column') || msg.includes('schema cache')))
  );
}

function mapRowToFullCompanyTenant(row: SupabaseCompanyRow): CompanyTenant {
  const ext: CompanyExtendedSettings =
    row.settings && typeof row.settings === 'object' ? row.settings : {};

  return {
    id: String(row.id),
    companyName: String(row.company_name || ''),
    ragioneSociale: row.ragione_sociale ? String(row.ragione_sociale) : undefined,
    vatNumber: String(row.vat_number || ''),
    pecEmail: row.pec_email ? String(row.pec_email) : undefined,
    sdiCode: row.sdi_code ? String(row.sdi_code) : undefined,
    address: String(row.address || ''),
    adminEmail: String(row.admin_email || ''),
    subscriptionPlan: (row.subscription_plan || '1_year') as SubscriptionPlanType,
    startDate: String(row.start_date || ''),
    endDate: String(row.end_date || ''),
    priceEur: Number(row.price_eur || 0),
    status: (row.status || 'active') as CompanyTenant['status'],
    street: ext.street,
    streetNumber: ext.streetNumber,
    postalCode: ext.postalCode,
    city: ext.city,
    province: ext.province,
    phone: ext.phone,
    mobile: ext.mobile,
    contactEmail: ext.contactEmail,
    hasDifferentLegalAddress: ext.hasDifferentLegalAddress,
    legalStreet: ext.legalStreet,
    legalStreetNumber: ext.legalStreetNumber,
    legalPostalCode: ext.legalPostalCode,
    legalCity: ext.legalCity,
    legalProvince: ext.legalProvince,
    legalPhone: ext.legalPhone,
    legalMobile: ext.legalMobile,
    legalContactEmail: ext.legalContactEmail,
    referentFirstName: ext.referentFirstName,
    referentLastName: ext.referentLastName,
    logoDataUrl: ext.logoDataUrl,
    qrTagline: ext.qrTagline,
    qrTheme: ext.qrTheme,
    qrCenterLogo: ext.qrCenterLogo,
    defaultWeeklyHours: ext.defaultWeeklyHours,
    defaultAnnualVacationDays: ext.defaultAnnualVacationDays,
    defaultAnnualPermitHours: ext.defaultAnnualPermitHours,
    latePenaltyEnabled: ext.latePenaltyEnabled,
    latePenaltyMinutes: ext.latePenaltyMinutes,
    workStartTime: ext.workStartTime,
    dynamicQrReaderEnabled: ext.dynamicQrReaderEnabled,
    totpCheckEnabled: ext.totpCheckEnabled,
    gpsRandomCodeEnabled: ext.gpsRandomCodeEnabled,
    leaveRequestsEnabled: ext.leaveRequestsEnabled,
    leaveRequestsVisibleInBackend: ext.leaveRequestsVisibleInBackend,
    gpsRandomCodeVisibleInBackend: ext.gpsRandomCodeVisibleInBackend,
    totpCheckVisibleInBackend: ext.totpCheckVisibleInBackend,
    dynamicQrReaderVisibleInBackend: ext.dynamicQrReaderVisibleInBackend,
    latePenaltyVisibleInBackend: ext.latePenaltyVisibleInBackend,
    employeePrintEnabled: ext.employeePrintEnabled,
    leavePermitMode: ext.leavePermitMode,
    leaveVacationMode: ext.leaveVacationMode,
    leavePermitStepHours: ext.leavePermitStepHours,
    leaveAutoExcludeRestDays: ext.leaveAutoExcludeRestDays,
    closureFullDays: ext.closureFullDays,
    closureHalfDays: ext.closureHalfDays,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function fetchAllCompanies(): Promise<SharedCompanyTenant[]> {
  const { data, error } = await supabase
    .from('companies')
    .select('*')
    .order('company_name', { ascending: true });

  if (error || !data) return [];

  return (data as SupabaseCompanyRow[]).map((row) => ({
    id: String(row.id),
    companyName: String(row.company_name),
    ragioneSociale: row.ragione_sociale ? String(row.ragione_sociale) : undefined,
    vatNumber: String(row.vat_number),
    pecEmail: row.pec_email ? String(row.pec_email) : undefined,
    sdiCode: row.sdi_code ? String(row.sdi_code) : undefined,
    address: String(row.address),
    adminEmail: String(row.admin_email),
    subscriptionPlan: row.subscription_plan as SharedCompanyTenant['subscriptionPlan'],
    startDate: String(row.start_date),
    endDate: String(row.end_date),
    priceEur: Number(row.price_eur || 0),
    status: row.status as SharedCompanyTenant['status'],
    createdAt: String(row.created_at || ''),
    updatedAt: String(row.updated_at || ''),
  }));
}

export async function fetchAllCompaniesFull(): Promise<CompanyTenant[]> {
  const { data, error } = await supabase
    .from('companies')
    .select('*')
    .order('company_name', { ascending: true });

  if (error) {
    throw new Error(error.message || 'Errore lettura aziende da Supabase.');
  }

  return ((data ?? []) as SupabaseCompanyRow[]).map(mapRowToFullCompanyTenant);
}

export interface CompanyTenantSaveInput {
  readonly companyName: string;
  readonly ragioneSociale: string;
  readonly vatNumber: string;
  readonly pecEmail: string;
  readonly sdiCode: string;
  readonly address: string;
  readonly adminEmail: string;
  readonly subscriptionPlan: SubscriptionPlanType;
  readonly startDate: string;
  readonly endDate: string;
  readonly priceEur: number;
  readonly status: 'active' | 'expired' | 'suspended';
  readonly extendedSettings: CompanyExtendedSettings;
}

export async function saveCompanyTenant(
  editingCompany: CompanyTenant | null,
  input: CompanyTenantSaveInput
): Promise<{ id: string; usedCoreFallback: boolean }> {
  const nowIso = new Date().toISOString();
  const mergedSettings: CompanyExtendedSettings = {
    ...(editingCompany
      ? {
          logoDataUrl: editingCompany.logoDataUrl,
          qrTagline: editingCompany.qrTagline,
          qrTheme: editingCompany.qrTheme,
          qrCenterLogo: editingCompany.qrCenterLogo,
          defaultWeeklyHours: editingCompany.defaultWeeklyHours,
          defaultAnnualVacationDays: editingCompany.defaultAnnualVacationDays,
          defaultAnnualPermitHours: editingCompany.defaultAnnualPermitHours,
          latePenaltyEnabled: editingCompany.latePenaltyEnabled,
          latePenaltyMinutes: editingCompany.latePenaltyMinutes,
          workStartTime: editingCompany.workStartTime,
          dynamicQrReaderEnabled: editingCompany.dynamicQrReaderEnabled,
          totpCheckEnabled: editingCompany.totpCheckEnabled,
          gpsRandomCodeEnabled: editingCompany.gpsRandomCodeEnabled,
          leaveRequestsEnabled: editingCompany.leaveRequestsEnabled,
          leaveRequestsVisibleInBackend: editingCompany.leaveRequestsVisibleInBackend,
          gpsRandomCodeVisibleInBackend: editingCompany.gpsRandomCodeVisibleInBackend,
          totpCheckVisibleInBackend: editingCompany.totpCheckVisibleInBackend,
          dynamicQrReaderVisibleInBackend: editingCompany.dynamicQrReaderVisibleInBackend,
          latePenaltyVisibleInBackend: editingCompany.latePenaltyVisibleInBackend,
          employeePrintEnabled: editingCompany.employeePrintEnabled,
          leavePermitMode: editingCompany.leavePermitMode,
          leaveVacationMode: editingCompany.leaveVacationMode,
          leavePermitStepHours: editingCompany.leavePermitStepHours,
          leaveAutoExcludeRestDays: editingCompany.leaveAutoExcludeRestDays,
        }
      : {
          defaultWeeklyHours: 40,
          defaultAnnualVacationDays: 26,
          defaultAnnualPermitHours: 104,
          leaveRequestsEnabled: false,
          leaveRequestsVisibleInBackend: false,
          gpsRandomCodeEnabled: false,
          gpsRandomCodeVisibleInBackend: false,
          totpCheckEnabled: false,
          totpCheckVisibleInBackend: false,
          dynamicQrReaderEnabled: false,
          dynamicQrReaderVisibleInBackend: false,
          latePenaltyEnabled: false,
          latePenaltyVisibleInBackend: false,
          employeePrintEnabled: false,
        }),
    ...input.extendedSettings,
  };

  const corePayload = {
    company_name: input.companyName,
    ragione_sociale: input.ragioneSociale || null,
    vat_number: input.vatNumber,
    pec_email: input.pecEmail || null,
    sdi_code: input.sdiCode || null,
    address: input.address,
    admin_email: input.adminEmail,
    subscription_plan: input.subscriptionPlan,
    start_date: input.startDate,
    end_date: input.endDate,
    price_eur: input.priceEur,
    status: input.status,
    updated_at: nowIso,
  };

  if (editingCompany) {
    const { error } = await supabase
      .from('companies')
      .update({ ...corePayload, settings: mergedSettings })
      .eq('id', editingCompany.id);

    if (error && isMissingSettingsColumnError(error)) {
      const { error: coreErr } = await supabase
        .from('companies')
        .update(corePayload)
        .eq('id', editingCompany.id);
      if (coreErr) throw new Error(coreErr.message);
      notifyCompaniesChanged();
      return { id: editingCompany.id, usedCoreFallback: true };
    }
    if (error) throw new Error(error.message);
    notifyCompaniesChanged();
    return { id: editingCompany.id, usedCoreFallback: false };
  }

  const { data, error } = await supabase
    .from('companies')
    .insert({ ...corePayload, settings: mergedSettings })
    .select('id')
    .single();

  if (error && isMissingSettingsColumnError(error)) {
    const { data: coreData, error: coreErr } = await supabase
      .from('companies')
      .insert(corePayload)
      .select('id')
      .single();
    if (coreErr || !coreData) {
      throw new Error(coreErr?.message || 'Errore creazione azienda su Supabase.');
    }
    notifyCompaniesChanged();
    return { id: String(coreData.id), usedCoreFallback: true };
  }

  if (error || !data) {
    throw new Error(error?.message || 'Errore creazione azienda su Supabase.');
  }

  notifyCompaniesChanged();
  return { id: String(data.id), usedCoreFallback: false };
}

function notifyCompaniesChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('presenzaqr-companies-changed'));
  }
}

export async function updateCompanyModulesSettings(
  targetComp: CompanyTenant,
  modulesSettings: CompanyExtendedSettings
): Promise<{ usedCoreFallback: boolean }> {
  const mergedSettings: CompanyExtendedSettings = {
    street: targetComp.street,
    streetNumber: targetComp.streetNumber,
    postalCode: targetComp.postalCode,
    city: targetComp.city,
    province: targetComp.province,
    phone: targetComp.phone,
    mobile: targetComp.mobile,
    contactEmail: targetComp.contactEmail,
    hasDifferentLegalAddress: targetComp.hasDifferentLegalAddress,
    legalStreet: targetComp.legalStreet,
    legalStreetNumber: targetComp.legalStreetNumber,
    legalPostalCode: targetComp.legalPostalCode,
    legalCity: targetComp.legalCity,
    legalProvince: targetComp.legalProvince,
    legalPhone: targetComp.legalPhone,
    legalMobile: targetComp.legalMobile,
    legalContactEmail: targetComp.legalContactEmail,
    referentFirstName: targetComp.referentFirstName,
    referentLastName: targetComp.referentLastName,
    logoDataUrl: targetComp.logoDataUrl,
    qrTagline: targetComp.qrTagline,
    qrTheme: targetComp.qrTheme,
    qrCenterLogo: targetComp.qrCenterLogo,
    defaultWeeklyHours: targetComp.defaultWeeklyHours ?? 40,
    defaultAnnualVacationDays: targetComp.defaultAnnualVacationDays ?? 26,
    defaultAnnualPermitHours: targetComp.defaultAnnualPermitHours ?? 104,
    closureFullDays: Array.isArray(targetComp.closureFullDays) ? targetComp.closureFullDays : [],
    closureHalfDays: Array.isArray(targetComp.closureHalfDays) ? targetComp.closureHalfDays : [],
    ...modulesSettings,
  };

  const { error } = await supabase
    .from('companies')
    .update({
      settings: mergedSettings,
      updated_at: new Date().toISOString(),
    })
    .eq('id', targetComp.id);

  if (error && isMissingSettingsColumnError(error)) {
    return { usedCoreFallback: true };
  }

  if (error) {
    throw new Error(error.message);
  }

  notifyCompaniesChanged();
  return { usedCoreFallback: false };
}

export async function updateCompanyIdentityAndSettings(
  targetComp: CompanyTenant,
  coreUpdate: {
    readonly companyName?: string;
    readonly ragioneSociale?: string;
    readonly vatNumber?: string;
    readonly pecEmail?: string;
    readonly sdiCode?: string;
    readonly address?: string;
  },
  settingsUpdate: CompanyExtendedSettings
): Promise<{ usedCoreFallback: boolean }> {
  const mergedSettings: CompanyExtendedSettings = {
    street: targetComp.street,
    streetNumber: targetComp.streetNumber,
    postalCode: targetComp.postalCode,
    city: targetComp.city,
    province: targetComp.province,
    phone: targetComp.phone,
    mobile: targetComp.mobile,
    contactEmail: targetComp.contactEmail,
    hasDifferentLegalAddress: targetComp.hasDifferentLegalAddress,
    legalStreet: targetComp.legalStreet,
    legalStreetNumber: targetComp.legalStreetNumber,
    legalPostalCode: targetComp.legalPostalCode,
    legalCity: targetComp.legalCity,
    legalProvince: targetComp.legalProvince,
    legalPhone: targetComp.legalPhone,
    legalMobile: targetComp.legalMobile,
    legalContactEmail: targetComp.legalContactEmail,
    referentFirstName: targetComp.referentFirstName,
    referentLastName: targetComp.referentLastName,
    logoDataUrl: targetComp.logoDataUrl,
    qrTagline: targetComp.qrTagline,
    qrTheme: targetComp.qrTheme,
    qrCenterLogo: targetComp.qrCenterLogo,
    defaultWeeklyHours: targetComp.defaultWeeklyHours ?? 40,
    defaultAnnualVacationDays: targetComp.defaultAnnualVacationDays ?? 26,
    defaultAnnualPermitHours: targetComp.defaultAnnualPermitHours ?? 104,
    latePenaltyEnabled: targetComp.latePenaltyEnabled,
    latePenaltyMinutes: targetComp.latePenaltyMinutes,
    workStartTime: targetComp.workStartTime,
    dynamicQrReaderEnabled: targetComp.dynamicQrReaderEnabled,
    totpCheckEnabled: targetComp.totpCheckEnabled,
    gpsRandomCodeEnabled: targetComp.gpsRandomCodeEnabled,
    leaveRequestsEnabled: targetComp.leaveRequestsEnabled,
    leaveRequestsVisibleInBackend: targetComp.leaveRequestsVisibleInBackend,
    gpsRandomCodeVisibleInBackend: targetComp.gpsRandomCodeVisibleInBackend,
    totpCheckVisibleInBackend: targetComp.totpCheckVisibleInBackend,
    dynamicQrReaderVisibleInBackend: targetComp.dynamicQrReaderVisibleInBackend,
    latePenaltyVisibleInBackend: targetComp.latePenaltyVisibleInBackend,
    employeePrintEnabled: targetComp.employeePrintEnabled,
    leavePermitMode: targetComp.leavePermitMode,
    leaveVacationMode: targetComp.leaveVacationMode,
    leavePermitStepHours: targetComp.leavePermitStepHours,
    leaveAutoExcludeRestDays: targetComp.leaveAutoExcludeRestDays,
    closureFullDays: Array.isArray(targetComp.closureFullDays) ? targetComp.closureFullDays : [],
    closureHalfDays: Array.isArray(targetComp.closureHalfDays) ? targetComp.closureHalfDays : [],
    ...settingsUpdate,
  };

  const corePatch: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };
  if (coreUpdate.companyName !== undefined) corePatch.company_name = coreUpdate.companyName;
  if (coreUpdate.ragioneSociale !== undefined) corePatch.ragione_sociale = coreUpdate.ragioneSociale;
  if (coreUpdate.vatNumber !== undefined) corePatch.vat_number = coreUpdate.vatNumber;
  if (coreUpdate.pecEmail !== undefined) corePatch.pec_email = coreUpdate.pecEmail || null;
  if (coreUpdate.sdiCode !== undefined) corePatch.sdi_code = coreUpdate.sdiCode || null;
  if (coreUpdate.address !== undefined) corePatch.address = coreUpdate.address;

  const { error } = await supabase
    .from('companies')
    .update({ ...corePatch, settings: mergedSettings })
    .eq('id', targetComp.id);

  if (error && isMissingSettingsColumnError(error)) {
    const { error: coreErr } = await supabase
      .from('companies')
      .update(corePatch)
      .eq('id', targetComp.id);
    if (coreErr) throw new Error(coreErr.message);
    notifyCompaniesChanged();
    return { usedCoreFallback: true };
  }

  if (error) {
    throw new Error(error.message);
  }

  notifyCompaniesChanged();
  return { usedCoreFallback: false };
}

export async function deleteCompanyTenant(companyId: string): Promise<void> {
  const { error } = await supabase.from('companies').delete().eq('id', companyId);
  if (error) {
    throw new Error(error.message || 'Errore eliminazione azienda su Supabase.');
  }
  notifyCompaniesChanged();
}

export async function createCompany(
  company: Omit<SharedCompanyTenant, 'id' | 'createdAt' | 'updatedAt'>
): Promise<string | null> {
  const { data, error } = await supabase
    .from('companies')
    .insert({
      company_name: company.companyName,
      ragione_sociale: company.ragioneSociale || null,
      vat_number: company.vatNumber,
      pec_email: company.pecEmail || null,
      sdi_code: company.sdiCode || null,
      address: company.address,
      admin_email: company.adminEmail,
      subscription_plan: company.subscriptionPlan,
      start_date: company.startDate,
      end_date: company.endDate,
      price_eur: company.priceEur,
      status: company.status,
      settings: {
        defaultWeeklyHours: 40,
        defaultAnnualVacationDays: 26,
        defaultAnnualPermitHours: 104,
        leaveRequestsEnabled: false,
        leaveRequestsVisibleInBackend: false,
        gpsRandomCodeEnabled: false,
        gpsRandomCodeVisibleInBackend: false,
        totpCheckEnabled: false,
        totpCheckVisibleInBackend: false,
        dynamicQrReaderEnabled: false,
        dynamicQrReaderVisibleInBackend: false,
        latePenaltyEnabled: false,
        latePenaltyVisibleInBackend: false,
        employeePrintEnabled: false,
      },
    })
    .select('id')
    .single();

  if (error || !data) {
    console.warn('Errore creazione azienda su Supabase:', error);
    return null;
  }

  const newId = String(data.id);
  void logAuditEvent(
    'COMPANY_CREATED',
    'INFO',
    `companies/${newId}`,
    `Registrata nuova azienda "${company.companyName}"`,
    'SUPERADMIN',
    newId
  );
  return newId;
}

export async function updateCompanyStatus(
  companyId: string,
  status: 'active' | 'expired' | 'suspended',
  companyName: string
): Promise<boolean> {
  const { error } = await supabase
    .from('companies')
    .update({ status, updated_at: new Date().toISOString() })
    .eq('id', companyId);

  if (!error) {
    void logAuditEvent(
      'COMPANY_STATUS_CHANGED',
      status === 'suspended' ? 'WARNING' : 'INFO',
      `companies/${companyId}`,
      `Stato azienda "${companyName}" aggiornato a ${status}`,
      'SUPERADMIN',
      companyId
    );
  }

  return !error;
}
