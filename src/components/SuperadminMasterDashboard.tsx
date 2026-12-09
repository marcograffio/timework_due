import { useEffect, useMemo, useRef, useState } from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  LogIn,
  PauseCircle,
  PlayCircle,
  Plus,
  Save,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type {
  CompanyTenant,
  LeavePermitMode,
  LeavePermitStepHours,
  LeaveVacationMode,
  SubscriptionPlanType,
} from '../types';
import { recordAuditLog } from '../utils/audit';
import {
  formatCompanyClosuresSummary,
  formatDateIT,
  formatIsoDate,
} from '../utils/calculations';
import { AuditLogViewer } from './AuditLogViewer';
import { AutoTimeInput } from './AutoSegmentInputs';
import {
  buildFormattedAddress,
  COMPANY_CONTROL_CLASS as CONTROL_CLASS,
  COMPANY_LABEL_CLASS as LABEL_CLASS,
  CompanyAddressAndContactsFields,
  CompanyWeeklyClosuresSelector,
} from './CompanyProfileFormFields';

interface SuperadminMasterDashboardProps {
  currentUserDisplayName?: string;
  companies: CompanyTenant[];
  onSelectCompany: (company: CompanyTenant) => void;
}

const PLAN_CONFIGS: Record<
  SubscriptionPlanType,
  { label: string; months: number; defaultPrice: number }
> = {
  '3_months': { label: '3 Mesi', months: 3, defaultPrice: 290 },
  '6_months': { label: '6 Mesi', months: 6, defaultPrice: 540 },
  '1_year': { label: '1 Anno', months: 12, defaultPrice: 990 },
  '2_years': { label: '2 Anni', months: 24, defaultPrice: 1800 },
  '5_years': { label: '5 Anni', months: 60, defaultPrice: 4000 },
  custom: { label: 'Personalizzato', months: 1, defaultPrice: 150 },
};

interface CompanyFormState {
  ragioneSociale: string;
  companyName: string;
  vatNumber: string;
  pecEmail: string;
  sdiCode: string;
  referentFirstName: string;
  referentLastName: string;
  adminEmail: string;
  street: string;
  streetNumber: string;
  city: string;
  province: string;
  postalCode: string;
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
  subscriptionPlan: SubscriptionPlanType;
  startDate: string;
  endDate: string;
  priceEur: string;
  status: 'active' | 'expired' | 'suspended';
  closureFullDays: number[];
  closureHalfDays: number[];
}

function addMonthsToDate(dateStr: string, months: number): string {
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  d.setMonth(d.getMonth() + months);
  return formatIsoDate(d);
}

export function SuperadminMasterDashboard({
  currentUserDisplayName,
  companies,
  onSelectCompany,
}: SuperadminMasterDashboardProps) {
  const resolvedCurrentUserName =
    currentUserDisplayName && !currentUserDisplayName.includes('@')
      ? currentUserDisplayName.trim()
      : 'Superadmin Master';
  const [banner, setBanner] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [viewingComp, setViewingComp] = useState<CompanyTenant | null>(null);
  const [confirmEditComp, setConfirmEditComp] = useState<CompanyTenant | null>(null);
  const [editingComp, setEditingComp] = useState<CompanyTenant | null>(null);
  const [deletingComp, setDeletingComp] = useState<CompanyTenant | null>(null);
  const [saving, setSaving] = useState(false);

  const [companySearch, setCompanySearch] = useState('');
  const [selectedFilterCompanyId, setSelectedFilterCompanyId] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [modulesCompId, setModulesCompId] = useState<string | null>(null);
  const [savingModules, setSavingModules] = useState(false);
  const savingModulesRef = useRef(false);
  const COMPANIES_PER_PAGE = 10;

  const todayIso = formatIsoDate(new Date());

  const createEmptyForm = (start = todayIso): CompanyFormState => ({
    ragioneSociale: '',
    companyName: '',
    vatNumber: '',
    pecEmail: '',
    sdiCode: '',
    referentFirstName: '',
    referentLastName: '',
    adminEmail: '',
    street: '',
    streetNumber: '',
    city: '',
    province: '',
    postalCode: '',
    phone: '',
    mobile: '',
    contactEmail: '',
    hasDifferentLegalAddress: false,
    legalStreet: '',
    legalStreetNumber: '',
    legalCity: '',
    legalProvince: '',
    legalPostalCode: '',
    legalPhone: '',
    legalMobile: '',
    legalContactEmail: '',
    subscriptionPlan: '1_year',
    startDate: start,
    endDate: addMonthsToDate(start, 12),
    priceEur: String(PLAN_CONFIGS['1_year'].defaultPrice),
    status: 'active',
    closureFullDays: [],
    closureHalfDays: [],
  });

  const [form, setForm] = useState<CompanyFormState>(() => createEmptyForm(todayIso));

  const handlePlanChange = (plan: SubscriptionPlanType) => {
    const config = PLAN_CONFIGS[plan];
    const newEnd = addMonthsToDate(form.startDate, config.months);
    setForm((prev) => ({
      ...prev,
      subscriptionPlan: plan,
      endDate: newEnd,
      priceEur: String(config.defaultPrice),
    }));
  };

  const handleStartDateChange = (dateVal: string) => {
    const config = PLAN_CONFIGS[form.subscriptionPlan];
    const newEnd = addMonthsToDate(dateVal, config.months);
    setForm((prev) => ({
      ...prev,
      startDate: dateVal,
      endDate: newEnd,
    }));
  };

  const openCreate = () => {
    setEditingComp(null);
    setForm(createEmptyForm(todayIso));
    setModalOpen(true);
  };

  const openEdit = (comp: CompanyTenant) => {
    setEditingComp(comp);
    const hasLegalFlag = Boolean(
      comp.hasDifferentLegalAddress ||
        comp.legalStreet ||
        comp.legalCity ||
        comp.legalPostalCode
    );
    setForm({
      ragioneSociale: comp.ragioneSociale || comp.companyName || '',
      companyName: comp.companyName,
      vatNumber: comp.vatNumber,
      pecEmail: comp.pecEmail || '',
      sdiCode: comp.sdiCode || '',
      referentFirstName: comp.referentFirstName || '',
      referentLastName: comp.referentLastName || '',
      adminEmail: comp.adminEmail || '',
      street: comp.street || comp.address || '',
      streetNumber: comp.streetNumber || '',
      city: comp.city || '',
      province: comp.province || '',
      postalCode: comp.postalCode || '',
      phone: comp.phone || '',
      mobile: comp.mobile || '',
      contactEmail: comp.contactEmail || '',
      hasDifferentLegalAddress: hasLegalFlag,
      legalStreet: comp.legalStreet || '',
      legalStreetNumber: comp.legalStreetNumber || '',
      legalCity: comp.legalCity || '',
      legalProvince: comp.legalProvince || '',
      legalPostalCode: comp.legalPostalCode || '',
      legalPhone: comp.legalPhone || '',
      legalMobile: comp.legalMobile || '',
      legalContactEmail: comp.legalContactEmail || '',
      subscriptionPlan: comp.subscriptionPlan || '1_year',
      startDate: comp.startDate || todayIso,
      endDate: comp.endDate || todayIso,
      priceEur: String(comp.priceEur ?? 990),
      status: comp.status || 'active',
      closureFullDays: Array.isArray(comp.closureFullDays) ? [...comp.closureFullDays] : [],
      closureHalfDays: Array.isArray(comp.closureHalfDays) ? [...comp.closureHalfDays] : [],
    });
    setModalOpen(true);
  };

  const handleToggleStatus = async (comp: CompanyTenant) => {
    const nextStatus = comp.status === 'active' ? 'suspended' : 'active';
    try {
      await updateDoc(doc(db, 'companies', comp.id), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      void recordAuditLog({
        action: 'COMPANY_STATUS_CHANGED',
        severity: nextStatus === 'suspended' ? 'WARNING' : 'INFO',
        resource: `companies/${comp.id}`,
        details: `Stato azienda "${comp.companyName}" modificato da ${comp.status} a ${nextStatus}`,
        actorRole: 'SUPERADMIN',
        actorDisplayName: resolvedCurrentUserName,
        companyId: comp.id,
      });
      setBanner({
        kind: 'success',
        text: `Stato di "${comp.companyName}" aggiornato a ${
          nextStatus === 'active' ? 'Attivo' : 'Sospeso'
        }.`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `companies/${comp.id}`);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setBanner(null);

    const formattedOperationalAddress = buildFormattedAddress(
      form.street,
      form.streetNumber,
      form.postalCode,
      form.city,
      form.province
    );

    const newCompanyCoreModules = editingComp
      ? {}
      : {
          leaveRequestsEnabled: false,
          gpsRandomCodeEnabled: false,
          totpCheckEnabled: false,
          dynamicQrReaderEnabled: false,
          latePenaltyEnabled: false,
        };

    const baseCoreData = {
      ragioneSociale: form.ragioneSociale.trim().slice(0, 120),
      companyName:
        form.companyName.trim().slice(0, 120) || form.ragioneSociale.trim().slice(0, 120),
      vatNumber: form.vatNumber.trim().slice(0, 40),
      address: formattedOperationalAddress,
      street: form.street.trim().slice(0, 120),
      postalCode: form.postalCode.trim().slice(0, 16),
      city: form.city.trim().slice(0, 80),
      province: form.province.trim().toUpperCase().slice(0, 10),
      adminEmail: form.adminEmail.trim().toLowerCase().slice(0, 150),
      subscriptionPlan: form.subscriptionPlan,
      startDate: form.startDate,
      endDate: form.endDate,
      priceEur: Number(form.priceEur) || 0,
      status: form.status,
      ...newCompanyCoreModules,
      updatedAt: serverTimestamp(),
    };

    const fullData = {
      ...baseCoreData,
      pecEmail: form.pecEmail.trim().toLowerCase().slice(0, 150),
      sdiCode: form.sdiCode.trim().toUpperCase().slice(0, 20),
      referentFirstName: form.referentFirstName.trim().slice(0, 80),
      referentLastName: form.referentLastName.trim().slice(0, 80),
      streetNumber: form.streetNumber.trim().slice(0, 20),
      phone: form.phone.trim().slice(0, 40),
      mobile: form.mobile.trim().slice(0, 40),
      contactEmail: form.contactEmail.trim().toLowerCase().slice(0, 150),
      hasDifferentLegalAddress: form.hasDifferentLegalAddress,
      legalStreet: form.hasDifferentLegalAddress ? form.legalStreet.trim().slice(0, 120) : '',
      legalStreetNumber: form.hasDifferentLegalAddress
        ? form.legalStreetNumber.trim().slice(0, 20)
        : '',
      legalPostalCode: form.hasDifferentLegalAddress
        ? form.legalPostalCode.trim().slice(0, 16)
        : '',
      legalCity: form.hasDifferentLegalAddress ? form.legalCity.trim().slice(0, 80) : '',
      legalProvince: form.hasDifferentLegalAddress
        ? form.legalProvince.trim().toUpperCase().slice(0, 10)
        : '',
      legalPhone: form.hasDifferentLegalAddress ? form.legalPhone.trim().slice(0, 40) : '',
      legalMobile: form.hasDifferentLegalAddress ? form.legalMobile.trim().slice(0, 40) : '',
      legalContactEmail: form.hasDifferentLegalAddress
        ? form.legalContactEmail.trim().toLowerCase().slice(0, 150)
        : '',
      closureFullDays: form.closureFullDays,
      closureHalfDays: form.closureHalfDays,
      ...(editingComp ? {} : { employeePrintEnabled: false }),
    };

    const commitPayload = async (payload: Record<string, unknown>) => {
      if (editingComp) {
        await updateDoc(doc(db, 'companies', editingComp.id), payload);
        return editingComp.id;
      }
      const createdRef = await addDoc(collection(db, 'companies'), {
        ...payload,
        createdAt: serverTimestamp(),
      });
      return createdRef.id;
    };

    try {
      let savedId = '';
      let usedCoreFallback = false;
      try {
        savedId = await commitPayload(fullData);
      } catch (primaryError) {
        const code =
          typeof primaryError === 'object' && primaryError && 'code' in primaryError
            ? String((primaryError as { code?: unknown }).code)
            : '';
        if (code === 'permission-denied') {
          const fallbackCore = {
            ...baseCoreData,
            referentFirstName: form.referentFirstName.trim().slice(0, 80),
            referentLastName: form.referentLastName.trim().slice(0, 80),
            street: [form.street.trim(), form.streetNumber.trim()]
              .filter(Boolean)
              .join(' ')
              .slice(0, 120),
          };
          savedId = await commitPayload(fallbackCore);
          usedCoreFallback = true;
        } else {
          throw primaryError;
        }
      }

      const companyAdminName =
        [form.referentFirstName.trim(), form.referentLastName.trim()]
          .filter(Boolean)
          .join(' ') || 'Admin Aziendale';

      if (savedId) {
        const baseSettingsSync = {
          companyId: savedId,
          companyName: fullData.companyName,
          ragioneSociale: fullData.ragioneSociale,
          vatNumber: fullData.vatNumber,
          address: fullData.address,
          defaultWeeklyHours: editingComp?.defaultWeeklyHours ?? 40,
          defaultAnnualVacationDays: editingComp?.defaultAnnualVacationDays ?? 26,
          defaultAnnualPermitHours: editingComp?.defaultAnnualPermitHours ?? 104,
          ...newCompanyCoreModules,
          updatedAt: serverTimestamp(),
        };
        if (usedCoreFallback) {
          void setDoc(doc(db, 'companySettings', savedId), baseSettingsSync, {
            merge: true,
          }).catch(() => {});
        } else {
          void setDoc(
            doc(db, 'companySettings', savedId),
            {
              ...baseSettingsSync,
              pecEmail: fullData.pecEmail,
              sdiCode: fullData.sdiCode,
              closureFullDays: fullData.closureFullDays,
              closureHalfDays: fullData.closureHalfDays,
              ...(editingComp ? {} : { employeePrintEnabled: false }),
            },
            { merge: true }
          ).catch(() =>
            setDoc(doc(db, 'companySettings', savedId), baseSettingsSync, {
              merge: true,
            }).catch(() => {})
          );
        }
      }

      void recordAuditLog({
        action: editingComp ? 'COMPANY_UPDATED' : 'COMPANY_CREATED',
        severity: 'INFO',
        resource: `companies/${savedId}`,
        details: editingComp
          ? `Aggiornati dati/abbonamento azienda "${fullData.companyName}" (Admin Aziendale: ${companyAdminName}, stato: ${fullData.status})`
          : `Registrata nuova azienda "${fullData.companyName}" (Admin Aziendale: ${companyAdminName}, piano: ${fullData.subscriptionPlan})`,
        actorRole: 'SUPERADMIN',
        actorDisplayName: resolvedCurrentUserName,
        companyId: savedId,
      });

      setBanner({
        kind: 'success',
        text: usedCoreFallback
          ? `Azienda "${fullData.companyName}" salvata con indirizzo principale. Per salvare anche Email PEC, Codice SDI, civico, telefoni e sede legale distinta, pubblica le nuove regole Firestore in Console.`
          : editingComp
            ? `Azienda "${fullData.companyName}" aggiornata con successo.`
            : `Nuova azienda "${fullData.companyName}" registrata nel sistema con tutti i moduli disattivati.`,
      });
      setModalOpen(false);
    } catch (error) {
      handleFirestoreError(
        error,
        editingComp ? OperationType.UPDATE : OperationType.CREATE,
        'companies'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (comp: CompanyTenant) => {
    try {
      await deleteDoc(doc(db, 'companies', comp.id));
      const compAdminName =
        [comp.referentFirstName, comp.referentLastName]
          .map((s) => (s || '').trim())
          .filter(Boolean)
          .join(' ') || 'Admin Aziendale';
      void recordAuditLog({
        action: 'COMPANY_DELETED',
        severity: 'WARNING',
        resource: `companies/${comp.id}`,
        details: `Eliminata azienda "${comp.companyName}" (Admin Aziendale: ${compAdminName}) dal sistema SaaS`,
        actorRole: 'SUPERADMIN',
        actorDisplayName: resolvedCurrentUserName,
        companyId: comp.id,
      });
      setBanner({
        kind: 'success',
        text: `Azienda "${comp.companyName}" eliminata dal sistema.`,
      });
      setDeletingComp(null);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `companies/${comp.id}`);
    }
  };

  const activeCompaniesCount = companies.filter((c) => c.status === 'active').length;
  const totalRevenue = companies.reduce((acc, c) => acc + (Number(c.priceEur) || 0), 0);

  const sortedCompanies = useMemo(
    () =>
      [...companies].sort((a, b) =>
        (a.companyName || '').localeCompare(b.companyName || '', 'it', {
          sensitivity: 'base',
        })
      ),
    [companies]
  );

  const filteredCompanies = useMemo(() => {
    const q = companySearch.trim().toLowerCase();
    return sortedCompanies.filter((comp) => {
      if (selectedFilterCompanyId && comp.id !== selectedFilterCompanyId) {
        return false;
      }
      if (!q) return true;
      const haystack = [
        comp.companyName,
        comp.ragioneSociale,
        comp.referentFirstName,
        comp.referentLastName,
        comp.adminEmail,
        comp.vatNumber,
        comp.pecEmail,
        comp.sdiCode,
        comp.city,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [sortedCompanies, selectedFilterCompanyId, companySearch]);

  const totalPages = Math.max(1, Math.ceil(filteredCompanies.length / COMPANIES_PER_PAGE));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedCompanies = useMemo(() => {
    const startIdx = (safePage - 1) * COMPANIES_PER_PAGE;
    return filteredCompanies.slice(startIdx, startIdx + COMPANIES_PER_PAGE);
  }, [filteredCompanies, safePage]);

  const pageNumbers = useMemo(() => {
    if (totalPages <= 7) {
      return Array.from({ length: totalPages }, (_, i) => i + 1);
    }
    const pages: (number | 'ellipsis')[] = [1];
    const start = Math.max(2, safePage - 1);
    const end = Math.min(totalPages - 1, safePage + 1);
    if (start > 2) pages.push('ellipsis');
    for (let p = start; p <= end; p++) pages.push(p);
    if (end < totalPages - 1) pages.push('ellipsis');
    pages.push(totalPages);
    return pages;
  }, [safePage, totalPages]);

  const modulesComp = useMemo(
    () => (modulesCompId ? sortedCompanies.find((c) => c.id === modulesCompId) || null : null),
    [sortedCompanies, modulesCompId]
  );

  interface SuperadminModulesFormState {
    leaveRequestsEnabled: boolean;
    leaveRequestsVisibleInBackend: boolean;
    gpsRandomCodeEnabled: boolean;
    gpsRandomCodeVisibleInBackend: boolean;
    totpCheckEnabled: boolean;
    totpCheckVisibleInBackend: boolean;
    dynamicQrReaderEnabled: boolean;
    dynamicQrReaderVisibleInBackend: boolean;
    latePenaltyEnabled: boolean;
    latePenaltyVisibleInBackend: boolean;
    employeePrintEnabled: boolean;
    latePenaltyMinutes: 15 | 30;
    workStartTime: string;
    leavePermitMode: LeavePermitMode;
    leaveVacationMode: LeaveVacationMode;
    leavePermitStepHours: LeavePermitStepHours;
    leaveAutoExcludeRestDays: boolean;
  }

  const buildModulesFormState = (comp: CompanyTenant | null): SuperadminModulesFormState => ({
    leaveRequestsEnabled: comp?.leaveRequestsEnabled ?? true,
    leaveRequestsVisibleInBackend: comp?.leaveRequestsVisibleInBackend ?? true,
    gpsRandomCodeEnabled: comp?.gpsRandomCodeEnabled ?? true,
    gpsRandomCodeVisibleInBackend: comp?.gpsRandomCodeVisibleInBackend ?? true,
    totpCheckEnabled: comp?.totpCheckEnabled ?? false,
    totpCheckVisibleInBackend: comp?.totpCheckVisibleInBackend ?? true,
    dynamicQrReaderEnabled: comp?.dynamicQrReaderEnabled ?? false,
    dynamicQrReaderVisibleInBackend: comp?.dynamicQrReaderVisibleInBackend ?? true,
    latePenaltyEnabled: comp?.latePenaltyEnabled ?? false,
    latePenaltyVisibleInBackend: comp?.latePenaltyVisibleInBackend ?? true,
    employeePrintEnabled: comp?.employeePrintEnabled ?? false,
    latePenaltyMinutes: comp?.latePenaltyMinutes === 30 ? 30 : 15,
    workStartTime: comp?.workStartTime || '09:00',
    leavePermitMode:
      comp?.leavePermitMode === 'hourly_or_range' ? 'hourly_or_range' : 'hours_only',
    leaveVacationMode:
      comp?.leaveVacationMode === 'hours_free' ? 'hours_free' : 'days_to_hours',
    leavePermitStepHours: ([0.25, 0.5, 1].includes(Number(comp?.leavePermitStepHours))
      ? Number(comp?.leavePermitStepHours)
      : 0.5) as LeavePermitStepHours,
    leaveAutoExcludeRestDays: comp?.leaveAutoExcludeRestDays ?? true,
  });

  const [modulesForm, setModulesForm] = useState<SuperadminModulesFormState>(() =>
    buildModulesFormState(null)
  );

  useEffect(() => {
    if (!savingModulesRef.current && modulesComp) {
      setModulesForm(buildModulesFormState(modulesComp));
    }
  }, [modulesComp]);

  const openCompanyModules = (comp: CompanyTenant) => {
    setBanner(null);
    setModulesForm(buildModulesFormState(comp));
    setModulesCompId(comp.id);
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const persistModulesForm = async (
    targetComp: CompanyTenant,
    nextForm: SuperadminModulesFormState,
    customSuccessText?: string
  ) => {
    if (savingModulesRef.current) return;
    savingModulesRef.current = true;
    setSavingModules(true);
    setBanner(null);

    const validWorkStart = /^([01]\d|2[0-3]):[0-5]\d$/.test(nextForm.workStartTime)
      ? nextForm.workStartTime
      : '09:00';

    const modulesCorePayload = {
      leaveRequestsEnabled: Boolean(nextForm.leaveRequestsEnabled),
      gpsRandomCodeEnabled: Boolean(nextForm.gpsRandomCodeEnabled),
      totpCheckEnabled: Boolean(nextForm.totpCheckEnabled),
      dynamicQrReaderEnabled: Boolean(nextForm.dynamicQrReaderEnabled),
      latePenaltyEnabled: Boolean(nextForm.latePenaltyEnabled),
      latePenaltyMinutes: (nextForm.latePenaltyMinutes === 30 ? 30 : 15) as 15 | 30,
      workStartTime: validWorkStart,
      leavePermitMode: nextForm.leavePermitMode,
      leaveVacationMode: nextForm.leaveVacationMode,
      leavePermitStepHours: nextForm.leavePermitStepHours,
      leaveAutoExcludeRestDays: Boolean(nextForm.leaveAutoExcludeRestDays),
      updatedAt: serverTimestamp(),
    };

    const modulesPayload = {
      ...modulesCorePayload,
      leaveRequestsVisibleInBackend: Boolean(nextForm.leaveRequestsVisibleInBackend),
      gpsRandomCodeVisibleInBackend: Boolean(nextForm.gpsRandomCodeVisibleInBackend),
      totpCheckVisibleInBackend: Boolean(nextForm.totpCheckVisibleInBackend),
      dynamicQrReaderVisibleInBackend: Boolean(nextForm.dynamicQrReaderVisibleInBackend),
      latePenaltyVisibleInBackend: Boolean(nextForm.latePenaltyVisibleInBackend),
      employeePrintEnabled: Boolean(nextForm.employeePrintEnabled),
    };

    const companySettingsCorePayload = {
      companyId: targetComp.id,
      companyName: targetComp.companyName || 'Azienda',
      ragioneSociale: targetComp.ragioneSociale || targetComp.companyName || 'Azienda S.r.l.',
      vatNumber: targetComp.vatNumber ?? '',
      address: targetComp.address ?? '',
      defaultWeeklyHours: targetComp.defaultWeeklyHours ?? 40,
      defaultAnnualVacationDays: targetComp.defaultAnnualVacationDays ?? 26,
      defaultAnnualPermitHours: targetComp.defaultAnnualPermitHours ?? 104,
      closureFullDays: Array.isArray(targetComp.closureFullDays) ? targetComp.closureFullDays : [],
      closureHalfDays: Array.isArray(targetComp.closureHalfDays) ? targetComp.closureHalfDays : [],
      ...modulesCorePayload,
    };

    const companySettingsBasePayload = {
      ...companySettingsCorePayload,
      leaveRequestsVisibleInBackend: modulesPayload.leaveRequestsVisibleInBackend,
      gpsRandomCodeVisibleInBackend: modulesPayload.gpsRandomCodeVisibleInBackend,
      totpCheckVisibleInBackend: modulesPayload.totpCheckVisibleInBackend,
      dynamicQrReaderVisibleInBackend: modulesPayload.dynamicQrReaderVisibleInBackend,
      latePenaltyVisibleInBackend: modulesPayload.latePenaltyVisibleInBackend,
      employeePrintEnabled: modulesPayload.employeePrintEnabled,
    };

    const isPermissionDenied = (err: unknown) =>
      typeof err === 'object' &&
      err !== null &&
      'code' in err &&
      String((err as { code?: unknown }).code) === 'permission-denied';

    try {
      let visibilityBlockedByRules = false;
      try {
        await updateDoc(doc(db, 'companies', targetComp.id), modulesPayload);
        await setDoc(doc(db, 'companySettings', targetComp.id), companySettingsBasePayload, {
          merge: true,
        });
        if (companies[0]?.id === targetComp.id) {
          await setDoc(doc(db, 'companySettings', 'main'), companySettingsBasePayload, {
            merge: true,
          }).catch(() => {});
        }
      } catch (primaryErr) {
        if (!isPermissionDenied(primaryErr)) throw primaryErr;
        visibilityBlockedByRules = true;
        await updateDoc(doc(db, 'companies', targetComp.id), modulesCorePayload);
        await setDoc(doc(db, 'companySettings', targetComp.id), companySettingsCorePayload, {
          merge: true,
        });
        if (companies[0]?.id === targetComp.id) {
          await setDoc(doc(db, 'companySettings', 'main'), companySettingsCorePayload, {
            merge: true,
          }).catch(() => {});
        }
      }

      void recordAuditLog({
        action: 'COMPANY_UPDATED',
        severity: 'INFO',
        resource: `companies/${targetComp.id}`,
        details: `Aggiornati moduli e operatività Backend per "${targetComp.companyName}" (Ferie:${modulesPayload.leaveRequestsEnabled ? 'ON' : 'OFF'}/${modulesPayload.leaveRequestsVisibleInBackend ? 'VIS' : 'HID'}, GPS:${modulesPayload.gpsRandomCodeEnabled ? 'ON' : 'OFF'}/${modulesPayload.gpsRandomCodeVisibleInBackend ? 'VIS' : 'HID'}, Display:${modulesPayload.totpCheckEnabled ? 'ON' : 'OFF'}/${modulesPayload.totpCheckVisibleInBackend ? 'VIS' : 'HID'}, QR:${modulesPayload.dynamicQrReaderEnabled ? 'ON' : 'OFF'}/${modulesPayload.dynamicQrReaderVisibleInBackend ? 'VIS' : 'HID'}, Ritardo:${modulesPayload.latePenaltyEnabled ? 'ON' : 'OFF'}/${modulesPayload.latePenaltyVisibleInBackend ? 'VIS' : 'HID'}, StampaDip:${modulesPayload.employeePrintEnabled ? 'ON' : 'OFF'})`,
        actorRole: 'SUPERADMIN',
        actorDisplayName: resolvedCurrentUserName,
        companyId: targetComp.id,
      });

      if (visibilityBlockedByRules) {
        setBanner({
          kind: 'error',
          text: 'Stato moduli salvato, ma le regole Firestore pubblicate in Console bloccano ancora i nuovi flag riservati al Superadmin (visibilità Backend / Stampa Dipendenti). Pubblica le regole Firestore aggiornate in Console e riprova.',
        });
      } else {
        setBanner({
          kind: 'success',
          text:
            customSuccessText ||
            `Impostazioni moduli e operatività Backend salvate per "${targetComp.companyName}".`,
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `companies/${targetComp.id}`);
    } finally {
      savingModulesRef.current = false;
      setSavingModules(false);
    }
  };

  const handleSaveModules = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modulesComp) return;
    await persistModulesForm(modulesComp, modulesForm);
  };

  if (modulesComp) {
    return (
      <div className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8 px-safe-page space-y-6 bg-[#F7F7F5] dark:bg-[#141210]">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => {
                setBanner(null);
                setModulesCompId(null);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE] bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl hover:bg-[#ECECE9] dark:hover:bg-[#26221E] transition-colors shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Torna indietro</span>
            </button>
            <div>
              <div className="text-xs text-[#6B635B] dark:text-[#B8B0A6] flex items-center gap-1.5 font-medium">
                <ShieldCheck className="w-4 h-4 text-[#D63F34]" />
                <span>Console Superadmin Globale · Gestione Moduli</span>
              </div>
              <h1 className="text-xl font-bold text-[#2D251F] dark:text-[#F5F3EE] tracking-tight">
                Attivazione Moduli e Form — {modulesComp.companyName}
              </h1>
            </div>
          </div>

          <div className="w-full sm:w-72">
            <select
              value={modulesComp.id}
              onChange={(e) => {
                const next = sortedCompanies.find((c) => c.id === e.target.value);
                if (next) openCompanyModules(next);
              }}
              aria-label="Seleziona azienda per i moduli"
              className="w-full h-[42px] px-3 text-sm font-medium bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-[#D63F34]/20 focus:border-[#D63F34]"
            >
              {sortedCompanies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.companyName}
                </option>
              ))}
            </select>
          </div>
        </div>

        {banner && (
          <div
            className={`px-4 py-3 rounded-xl border text-sm flex items-center justify-between gap-3 ${
              banner.kind === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-900 dark:text-red-200'
            }`}
          >
            <span>{banner.text}</span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="text-xs underline shrink-0"
            >
              Chiudi
            </button>
          </div>
        )}

        <form
          onSubmit={handleSaveModules}
          className="bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl p-6 max-w-4xl space-y-6"
        >
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 dark:border-[#332D27] pb-4">
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-[#2D251F] dark:text-[#F5F3EE] flex items-center gap-2">
                <SlidersHorizontal className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                Attivazione Form e Moduli Opzionali
              </h2>
              <p className="text-xs text-[#6B635B] dark:text-[#B8B0A6]">
                Per l’azienda <strong>{modulesComp.companyName}</strong> puoi sia attivare/disattivare ciascun modulo, sia scegliere con il flag <strong>Operativo nel Backend</strong> se il modulo deve comparire nella pagina Moduli del Backend aziendale ed essere attivabile anche dall’azienda.
              </p>
            </div>
            <button
              type="submit"
              disabled={savingModules}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-slate-900 dark:bg-[#D63F34] rounded-lg hover:bg-slate-800 dark:hover:bg-[#b53228] disabled:opacity-50 transition-colors shrink-0"
            >
              <Save className="w-4 h-4" />
              {savingModules ? 'Salvataggio...' : 'Salva Impostazioni Moduli'}
            </button>
          </div>

          <div className="space-y-4">
            {/* Module 1: Leave & Absence Requests Form */}
            <div className="rounded-xl border border-slate-200 dark:border-[#332D27] p-4 bg-slate-50/50 dark:bg-[#26221E]/60 space-y-4">
              <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                <div>
                  <span className="block text-sm font-bold text-slate-900 dark:text-[#F5F3EE]">
                    1. Richieste Ferie, ROL e Assenze da App Dipendenti
                  </span>
                  <p className="text-xs text-slate-600 dark:text-[#B8B0A6] mt-0.5">
                    Abilita la sezione “Richieste” e il form “Richiedi assenza” sull’app mobile/web per i dipendenti. Se disattivato, i dipendenti non vedono il pulsante e non possono inviare richieste in autonomia: le assenze si gestiscono esclusivamente dal backend aziendale.
                  </p>
                </div>
                <div className="flex flex-col sm:flex-row lg:flex-col items-start sm:items-center lg:items-end gap-2 shrink-0">
                  <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={modulesForm.leaveRequestsEnabled}
                      onChange={(e) => {
                        const enabled = e.target.checked;
                        const nextForm = {
                          ...modulesForm,
                          leaveRequestsEnabled: enabled,
                        };
                        setModulesForm(nextForm);
                        void persistModulesForm(
                          modulesComp,
                          nextForm,
                          enabled
                            ? 'Modulo Richieste Ferie e Permessi attivato.'
                            : 'Modulo Richieste Ferie e Permessi disattivato.'
                        );
                      }}
                      className="w-5 h-5 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                    />
                    <span
                      className={`text-xs font-bold px-2.5 py-1 rounded-full ${
                        modulesForm.leaveRequestsEnabled
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : 'bg-slate-200 text-slate-700 dark:bg-[#332D27] dark:text-[#B8B0A6]'
                      }`}
                    >
                      {modulesForm.leaveRequestsEnabled ? 'ATTIVATO' : 'DISATTIVATO'}
                    </span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={modulesForm.leaveRequestsVisibleInBackend}
                      onChange={(e) => {
                        const visible = e.target.checked;
                        const nextForm = {
                          ...modulesForm,
                          leaveRequestsVisibleInBackend: visible,
                        };
                        setModulesForm(nextForm);
                        void persistModulesForm(
                          modulesComp,
                          nextForm,
                          visible
                            ? 'Modulo 1 reso operativo e visibile nel Backend aziendale.'
                            : 'Modulo 1 rimosso dalla pagina Moduli del Backend aziendale.'
                        );
                      }}
                      className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                    />
                    <span
                      className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${
                        modulesForm.leaveRequestsVisibleInBackend
                          ? 'bg-blue-50 text-blue-800 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800'
                          : 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800'
                      }`}
                    >
                      {modulesForm.leaveRequestsVisibleInBackend
                        ? 'Operativo in Backend'
                        : 'Nascosto in Backend'}
                    </span>
                  </label>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200/80 dark:border-[#332D27] space-y-3">
                <div>
                  <span className="block text-xs font-bold text-slate-900 dark:text-[#F5F3EE]">
                    Regole Aziendali per Ferie e Permessi / ROL (personalizzate per {modulesComp.companyName})
                  </span>
                  <p className="text-[11px] text-slate-600 dark:text-[#B8B0A6] mt-0.5">
                    Configura come questa azienda gestisce i permessi orari (es. 4h su contratto da 6h/giorno o 6h su contratto da 8h/giorno) e la conversione automatica delle ferie da giorni a ore.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                      Modalità Permessi / ROL
                    </label>
                    <select
                      value={modulesForm.leavePermitMode}
                      onChange={(e) => {
                        const nextForm = {
                          ...modulesForm,
                          leavePermitMode: e.target.value as LeavePermitMode,
                        };
                        setModulesForm(nextForm);
                        void persistModulesForm(
                          modulesComp,
                          nextForm,
                          'Regola Permessi / ROL salvata.'
                        );
                      }}
                      className="w-full px-3 py-2 text-xs font-medium border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#1D1A17] text-slate-900 dark:text-[#F5F3EE] rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600"
                    >
                      <option value="hours_only">
                        Solo a ore su singolo giorno (Consigliato)
                      </option>
                      <option value="hourly_or_range">
                        A ore oppure intervallo Dal / Al
                      </option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                      Scatto minimo ore Permessi / ROL
                    </label>
                    <select
                      value={String(modulesForm.leavePermitStepHours)}
                      onChange={(e) => {
                        const nextForm = {
                          ...modulesForm,
                          leavePermitStepHours: Number(
                            e.target.value
                          ) as LeavePermitStepHours,
                        };
                        setModulesForm(nextForm);
                        void persistModulesForm(
                          modulesComp,
                          nextForm,
                          'Scatto minimo ore Permessi / ROL salvato.'
                        );
                      }}
                      className="w-full px-3 py-2 text-xs font-medium border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#1D1A17] text-slate-900 dark:text-[#F5F3EE] rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600"
                    >
                      <option value="0.25">15 minuti (0,25 ore)</option>
                      <option value="0.5">30 minuti (0,5 ore)</option>
                      <option value="1">1 ora intera (1 ora)</option>
                    </select>
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                      Gestione Ferie (Da date Dal / Al a conteggio ore)
                    </label>
                    <select
                      value={modulesForm.leaveVacationMode}
                      onChange={(e) => {
                        const nextForm = {
                          ...modulesForm,
                          leaveVacationMode: e.target.value as LeaveVacationMode,
                        };
                        setModulesForm(nextForm);
                        void persistModulesForm(
                          modulesComp,
                          nextForm,
                          'Regola gestione Ferie salvata.'
                        );
                      }}
                      className="w-full px-3 py-2 text-xs font-medium border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#1D1A17] text-slate-900 dark:text-[#F5F3EE] rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600"
                    >
                      <option value="days_to_hours">
                        Date Dal / Al con calcolo automatico ore da contratto (bloccato su giorni lavorativi)
                      </option>
                      <option value="hours_free">
                        Date Dal / Al con calcolo da contratto modificabile manualmente (es. mezze giornate)
                      </option>
                    </select>
                  </div>
                </div>

                <label className="flex items-start gap-2.5 text-xs text-slate-700 dark:text-[#B8B0A6] cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={modulesForm.leaveAutoExcludeRestDays}
                    onChange={(e) => {
                      const nextForm = {
                        ...modulesForm,
                        leaveAutoExcludeRestDays: e.target.checked,
                      };
                      setModulesForm(nextForm);
                      void persistModulesForm(
                        modulesComp,
                        nextForm,
                        'Regola esclusione riposi salvata.'
                      );
                    }}
                    className="mt-0.5 w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600 shrink-0"
                  />
                  <span>
                    Escludi automaticamente i giorni di chiusura aziendale del locale nel conteggio in ore di Ferie / Malattia / Congedo.
                  </span>
                </label>
              </div>
            </div>

            {/* Module 2: GPS Random 6-digit Code */}
            <div className="rounded-xl border border-slate-200 dark:border-[#332D27] p-4 bg-slate-50/50 dark:bg-[#26221E]/60 space-y-3">
              <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                <div>
                  <span className="block text-sm font-bold text-slate-900 dark:text-[#F5F3EE]">
                    2. Codice Casuale GPS a 6 Cifre (senza monitor/schermo)
                  </span>
                  <p className="text-xs text-slate-600 dark:text-[#B8B0A6] mt-0.5">
                    Consente la timbratura sicura anche quando non è presente un tablet o schermo fisico acceso in azienda. Il dipendente, se presente all’interno del raggio GPS della sede aziendale, riceve un codice random a 6 cifre temporaneo direttamente nell’app per convalidare la presenza fisica in loco.
                  </p>
                </div>
                <div className="flex flex-col sm:flex-row lg:flex-col items-start sm:items-center lg:items-end gap-2 shrink-0">
                  <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={modulesForm.gpsRandomCodeEnabled}
                      onChange={(e) => {
                        const enabled = e.target.checked;
                        const nextForm = {
                          ...modulesForm,
                          gpsRandomCodeEnabled: enabled,
                        };
                        setModulesForm(nextForm);
                        void persistModulesForm(
                          modulesComp,
                          nextForm,
                          enabled
                            ? 'Codice Casuale GPS attivato e salvato.'
                            : 'Codice Casuale GPS disattivato e salvato.'
                        );
                      }}
                      className="w-5 h-5 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                    />
                    <span
                      className={`text-xs font-bold px-2.5 py-1 rounded-full ${
                        modulesForm.gpsRandomCodeEnabled
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : 'bg-slate-200 text-slate-700 dark:bg-[#332D27] dark:text-[#B8B0A6]'
                      }`}
                    >
                      {modulesForm.gpsRandomCodeEnabled ? 'ATTIVATO' : 'DISATTIVATO'}
                    </span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={modulesForm.gpsRandomCodeVisibleInBackend}
                      onChange={(e) => {
                        const visible = e.target.checked;
                        const nextForm = {
                          ...modulesForm,
                          gpsRandomCodeVisibleInBackend: visible,
                        };
                        setModulesForm(nextForm);
                        void persistModulesForm(
                          modulesComp,
                          nextForm,
                          visible
                            ? 'Modulo 2 reso operativo e visibile nel Backend aziendale.'
                            : 'Modulo 2 rimosso dalla pagina Moduli del Backend aziendale.'
                        );
                      }}
                      className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                    />
                    <span
                      className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${
                        modulesForm.gpsRandomCodeVisibleInBackend
                          ? 'bg-blue-50 text-blue-800 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800'
                          : 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800'
                      }`}
                    >
                      {modulesForm.gpsRandomCodeVisibleInBackend
                        ? 'Operativo in Backend'
                        : 'Nascosto in Backend'}
                    </span>
                  </label>
                </div>
              </div>
            </div>

            {/* Module 3: Display Sede Tablet TOTP */}
            <div className="rounded-xl border border-slate-200 dark:border-[#332D27] p-4 bg-slate-50/50 dark:bg-[#26221E]/60 space-y-3">
              <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                <div>
                  <span className="block text-sm font-bold text-slate-900 dark:text-[#F5F3EE]">
                    3. Controllo Display Sede (Tablet / Monitor a 6 Cifre Rotative)
                  </span>
                  <p className="text-xs text-slate-600 dark:text-[#B8B0A6] mt-0.5">
                    Attivalo solo se utilizzi tablet o monitor sempre accesi all’ingresso della sede (modalità Kiosk). Il dipendente deve leggere e digitare il codice a 6 cifre mostrato sullo schermo aziendale. Se disattivato, non serve alcun monitor o tablet acceso in azienda.
                  </p>
                </div>
                <div className="flex flex-col sm:flex-row lg:flex-col items-start sm:items-center lg:items-end gap-2 shrink-0">
                  <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={modulesForm.totpCheckEnabled}
                      onChange={(e) => {
                        const enabled = e.target.checked;
                        const nextForm = {
                          ...modulesForm,
                          totpCheckEnabled: enabled,
                        };
                        setModulesForm(nextForm);
                        void persistModulesForm(
                          modulesComp,
                          nextForm,
                          enabled
                            ? 'Controllo Display Sede attivato e salvato.'
                            : 'Controllo Display Sede disattivato e salvato.'
                        );
                      }}
                      className="w-5 h-5 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                    />
                    <span
                      className={`text-xs font-bold px-2.5 py-1 rounded-full ${
                        modulesForm.totpCheckEnabled
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : 'bg-slate-200 text-slate-700 dark:bg-[#332D27] dark:text-[#B8B0A6]'
                      }`}
                    >
                      {modulesForm.totpCheckEnabled ? 'ATTIVATO' : 'DISATTIVATO'}
                    </span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={modulesForm.totpCheckVisibleInBackend}
                      onChange={(e) => {
                        const visible = e.target.checked;
                        const nextForm = {
                          ...modulesForm,
                          totpCheckVisibleInBackend: visible,
                        };
                        setModulesForm(nextForm);
                        void persistModulesForm(
                          modulesComp,
                          nextForm,
                          visible
                            ? 'Modulo 3 reso operativo e visibile nel Backend aziendale.'
                            : 'Modulo 3 rimosso dalla pagina Moduli del Backend aziendale.'
                        );
                      }}
                      className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                    />
                    <span
                      className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${
                        modulesForm.totpCheckVisibleInBackend
                          ? 'bg-blue-50 text-blue-800 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800'
                          : 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800'
                      }`}
                    >
                      {modulesForm.totpCheckVisibleInBackend
                        ? 'Operativo in Backend'
                        : 'Nascosto in Backend'}
                    </span>
                  </label>
                </div>
              </div>
            </div>

            {/* Module 4: Dynamic QR anti-clone */}
            <div className="rounded-xl border border-slate-200 dark:border-[#332D27] p-4 bg-slate-50/50 dark:bg-[#26221E]/60 space-y-3">
              <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                <div>
                  <span className="block text-sm font-bold text-slate-900 dark:text-[#F5F3EE]">
                    4. Lettore Sede &amp; QR Dinamico Dipendente (Anti-Clonazione)
                  </span>
                  <p className="text-xs text-slate-600 dark:text-[#B8B0A6] mt-0.5">
                    Genera QR rotativi ad aggiornamento rapido nell’app dipendenti per evitare clonazioni cartacee o screenshot scambiati tra colleghi, permettendo la scansione dai lettori fisici della sede.
                  </p>
                </div>
                <div className="flex flex-col sm:flex-row lg:flex-col items-start sm:items-center lg:items-end gap-2 shrink-0">
                  <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={modulesForm.dynamicQrReaderEnabled}
                      onChange={(e) => {
                        const enabled = e.target.checked;
                        const nextForm = {
                          ...modulesForm,
                          dynamicQrReaderEnabled: enabled,
                        };
                        setModulesForm(nextForm);
                        void persistModulesForm(
                          modulesComp,
                          nextForm,
                          enabled
                            ? 'QR Dinamico Dipendente attivato e salvato.'
                            : 'QR Dinamico Dipendente disattivato e salvato.'
                        );
                      }}
                      className="w-5 h-5 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                    />
                    <span
                      className={`text-xs font-bold px-2.5 py-1 rounded-full ${
                        modulesForm.dynamicQrReaderEnabled
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : 'bg-slate-200 text-slate-700 dark:bg-[#332D27] dark:text-[#B8B0A6]'
                      }`}
                    >
                      {modulesForm.dynamicQrReaderEnabled ? 'ATTIVATO' : 'DISATTIVATO'}
                    </span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={modulesForm.dynamicQrReaderVisibleInBackend}
                      onChange={(e) => {
                        const visible = e.target.checked;
                        const nextForm = {
                          ...modulesForm,
                          dynamicQrReaderVisibleInBackend: visible,
                        };
                        setModulesForm(nextForm);
                        void persistModulesForm(
                          modulesComp,
                          nextForm,
                          visible
                            ? 'Modulo 4 reso operativo e visibile nel Backend aziendale.'
                            : 'Modulo 4 rimosso dalla pagina Moduli del Backend aziendale.'
                        );
                      }}
                      className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                    />
                    <span
                      className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${
                        modulesForm.dynamicQrReaderVisibleInBackend
                          ? 'bg-blue-50 text-blue-800 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800'
                          : 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800'
                      }`}
                    >
                      {modulesForm.dynamicQrReaderVisibleInBackend
                        ? 'Operativo in Backend'
                        : 'Nascosto in Backend'}
                    </span>
                  </label>
                </div>
              </div>
            </div>

            {/* Module 5: Late Penalty & Work Start */}
            <div className="rounded-xl border border-slate-200 dark:border-[#332D27] p-4 bg-slate-50/50 dark:bg-[#26221E]/60 space-y-3">
              <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                <div>
                  <span className="block text-sm font-bold text-slate-900 dark:text-[#F5F3EE]">
                    5. Regola Tolleranza &amp; Penalità Ritardo in Entrata
                  </span>
                  <p className="text-xs text-slate-600 dark:text-[#B8B0A6] mt-0.5">
                    Se attivato, l’orario di ingresso calcola automaticamente la decurtazione di 15 o 30 minuti in caso di timbratura oltre l’orario prestabilito. Se disattivato, non viene applicata alcuna trattenuta oraria.
                  </p>
                </div>
                <div className="flex flex-col sm:flex-row lg:flex-col items-start sm:items-center lg:items-end gap-2 shrink-0">
                  <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={modulesForm.latePenaltyEnabled}
                      onChange={(e) => {
                        const enabled = e.target.checked;
                        const nextForm = {
                          ...modulesForm,
                          latePenaltyEnabled: enabled,
                        };
                        setModulesForm(nextForm);
                        void persistModulesForm(
                          modulesComp,
                          nextForm,
                          enabled
                            ? 'Penalità ritardo attivata e salvata.'
                            : 'Penalità ritardo disattivata e salvata.'
                        );
                      }}
                      className="w-5 h-5 rounded border-slate-300 text-red-600 focus:ring-red-600"
                    />
                    <span
                      className={`text-xs font-bold px-2.5 py-1 rounded-full ${
                        modulesForm.latePenaltyEnabled
                          ? 'bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300'
                          : 'bg-slate-200 text-slate-700 dark:bg-[#332D27] dark:text-[#B8B0A6]'
                      }`}
                    >
                      {modulesForm.latePenaltyEnabled ? 'ATTIVATO' : 'DISATTIVATO'}
                    </span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={modulesForm.latePenaltyVisibleInBackend}
                      onChange={(e) => {
                        const visible = e.target.checked;
                        const nextForm = {
                          ...modulesForm,
                          latePenaltyVisibleInBackend: visible,
                        };
                        setModulesForm(nextForm);
                        void persistModulesForm(
                          modulesComp,
                          nextForm,
                          visible
                            ? 'Modulo 5 reso operativo e visibile nel Backend aziendale.'
                            : 'Modulo 5 rimosso dalla pagina Moduli del Backend aziendale.'
                        );
                      }}
                      className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                    />
                    <span
                      className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${
                        modulesForm.latePenaltyVisibleInBackend
                          ? 'bg-blue-50 text-blue-800 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800'
                          : 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800'
                      }`}
                    >
                      {modulesForm.latePenaltyVisibleInBackend
                        ? 'Operativo in Backend'
                        : 'Nascosto in Backend'}
                    </span>
                  </label>
                </div>
              </div>

              {modulesForm.latePenaltyEnabled && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/40 rounded-xl p-4 mt-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-800 dark:text-[#F5F3EE] mb-1">
                      Orario ingresso previsto
                    </label>
                    <AutoTimeInput
                      required
                      ariaLabel="Orario ingresso previsto"
                      value={modulesForm.workStartTime}
                      onChange={(val) =>
                        setModulesForm({
                          ...modulesForm,
                          workStartTime: val,
                        })
                      }
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-lg"
                    />
                    <p className="text-[11px] text-slate-500 dark:text-[#B8B0A6] mt-1">
                      Chi timbra l’entrata dopo quest’orario subisce la detrazione.
                    </p>
                  </div>

                  <div>
                    <span className="block text-xs font-medium text-slate-800 dark:text-[#F5F3EE] mb-1">
                      Minuti scalati per ritardo
                    </span>
                    <div className="grid grid-cols-2 gap-2">
                      {([15, 30] as const).map((mins) => (
                        <button
                          key={mins}
                          type="button"
                          onClick={() =>
                            setModulesForm({
                              ...modulesForm,
                              latePenaltyMinutes: mins,
                            })
                          }
                          className={`min-h-[40px] px-3 py-2 text-xs font-semibold rounded-lg border transition-colors ${
                            modulesForm.latePenaltyMinutes === mins
                              ? 'bg-slate-900 dark:bg-[#D63F34] text-white border-slate-900 dark:border-[#D63F34]'
                              : 'bg-white dark:bg-[#26221E] text-slate-700 dark:text-[#B8B0A6] border-slate-200 dark:border-[#332D27]'
                          }`}
                        >
                          -{mins} minuti
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Module 6: Employee Print / Download (Superadmin Only) */}
            <div className="rounded-xl border border-slate-200 dark:border-[#332D27] p-4 bg-slate-50/50 dark:bg-[#26221E]/60 space-y-3">
              <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-slate-900 dark:text-[#F5F3EE]">
                      6. Stampa e Scarico Timbrature / Ore da App Dipendenti
                    </span>
                    <span className="text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full bg-[#D63F34]/10 text-[#D63F34] border border-[#D63F34]/25">
                      Solo Superadmin
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-[#B8B0A6]">
                    Se attivato, i dipendenti vedono il pulsante <strong>Scarica</strong> (Excel, PDF e CSV) nella propria app; se disattivato, il pulsante resta nascosto. Questa opzione è gestibile esclusivamente dal Superadmin e non è visibile né modificabile nel Backend aziendale.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={modulesForm.employeePrintEnabled}
                      onChange={(e) => {
                        const enabled = e.target.checked;
                        const nextForm = {
                          ...modulesForm,
                          employeePrintEnabled: enabled,
                        };
                        setModulesForm(nextForm);
                        void persistModulesForm(
                          modulesComp,
                          nextForm,
                          enabled
                            ? 'Stampa e scarico report nell’App Dipendenti attivati.'
                            : 'Stampa e scarico report nell’App Dipendenti disattivati.'
                        );
                      }}
                      className="w-5 h-5 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                    />
                    <span
                      className={`text-xs font-bold px-2.5 py-1 rounded-full ${
                        modulesForm.employeePrintEnabled
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : 'bg-slate-200 text-slate-700 dark:bg-[#332D27] dark:text-[#B8B0A6]'
                      }`}
                    >
                      {modulesForm.employeePrintEnabled ? 'ATTIVATO' : 'DISATTIVATO'}
                    </span>
                  </label>
                </div>
              </div>
            </div>
          </div>

          <div className="pt-2 flex items-center justify-end">
            <button
              type="submit"
              disabled={savingModules}
              className="inline-flex items-center gap-1.5 px-5 py-2.5 text-sm font-bold text-white bg-slate-900 dark:bg-[#D63F34] rounded-lg hover:bg-slate-800 dark:hover:bg-[#b53228] disabled:opacity-50 transition-colors"
            >
              <Save className="w-4 h-4" />
              {savingModules ? 'Salvataggio...' : 'Salva Impostazioni Moduli'}
            </button>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8 px-safe-page space-y-6 bg-[#F7F7F5] dark:bg-[#141210]">
      {/* Superadmin Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="text-xs text-[#6B635B] dark:text-[#B8B0A6] flex items-center gap-1.5 font-medium">
            <ShieldCheck className="w-4 h-4 text-[#D63F34]" />
            <span>Console Superadmin Globale</span>
          </div>
          <h1 className="text-xl font-bold text-[#2D251F] dark:text-[#F5F3EE] tracking-tight">
            Gestione Aziende e Abbonamenti SaaS
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {sortedCompanies.length > 0 && (
            <button
              type="button"
              onClick={() => {
                const target =
                  sortedCompanies.find((c) => c.id === selectedFilterCompanyId) ||
                  sortedCompanies[0];
                if (target) openCompanyModules(target);
              }}
              className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-[#2D251F] dark:text-[#F5F3EE] bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl hover:bg-[#ECECE9] dark:hover:bg-[#26221E] transition-colors whitespace-nowrap shrink-0"
            >
              <SlidersHorizontal className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              Moduli e Form Aziende
            </button>
          )}
          <button
            type="button"
            onClick={openCreate}
            className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#D63F34] rounded-xl hover:bg-[#BC3329] transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            Registra Nuova Azienda
          </button>
        </div>
      </div>

      {banner && (
        <div
          className={`px-4 py-3 rounded-xl border text-sm flex items-center justify-between gap-3 ${
            banner.kind === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
              : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-900 dark:text-red-200'
          }`}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="text-xs underline shrink-0"
          >
            Chiudi
          </button>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl p-5 space-y-1">
          <div className="text-xs font-medium text-[#6B635B] dark:text-[#B8B0A6]">Aziende Registrate</div>
          <div className="text-2xl font-semibold text-[#2D251F] dark:text-[#F5F3EE] font-mono tabular-nums">
            {companies.length}
          </div>
          <div className="text-xs text-emerald-700 dark:text-emerald-400">
            Attive: {activeCompaniesCount}
          </div>
        </div>
        <div className="bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl p-5 space-y-1">
          <div className="text-xs font-medium text-[#6B635B] dark:text-[#B8B0A6]">Fatturato Contratti</div>
          <div className="text-2xl font-semibold text-[#D63F34] font-mono tabular-nums">
            € {totalRevenue.toLocaleString('it-IT')}
          </div>
          <div className="text-xs text-[#6B635B] dark:text-[#B8B0A6]">Valore totale abbonamenti</div>
        </div>
        <div className="bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl p-5 space-y-1">
          <div className="text-xs font-medium text-[#6B635B] dark:text-[#B8B0A6]">Superadmin</div>
          <div className="text-sm font-semibold text-[#2D251F] dark:text-[#F5F3EE] truncate">
            {resolvedCurrentUserName}
          </div>
          <div className="text-xs text-[#6B635B] dark:text-[#B8B0A6]">Controllo globale attivo</div>
        </div>
      </div>

      {/* Companies List (Alphabetical, Search, Dropdown, Pagination) */}
      <div className="bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl overflow-hidden">
        <div className="px-4 sm:px-5 py-4 border-b border-[#EFEFED] dark:border-[#332D27] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#2D251F] dark:text-[#F5F3EE]">
              Elenco Aziende Clienti ({filteredCompanies.length}
              {filteredCompanies.length !== companies.length ? ` di ${companies.length}` : ''})
            </h2>
            <span className="text-[11px] font-medium text-[#6B635B] dark:text-[#B8B0A6]">
              Ordine alfabetico A–Z
            </span>
          </div>

          {companies.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <div className="sm:col-span-7 relative">
                <Search className="w-4 h-4 text-[#6B635B] dark:text-[#B8B0A6] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={companySearch}
                  onChange={(e) => {
                    setCompanySearch(e.target.value);
                    setCurrentPage(1);
                  }}
                  placeholder="Cerca azienda digitando il nome..."
                  aria-label="Cerca azienda"
                  className="w-full h-[42px] pl-9 pr-9 text-sm bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE] placeholder:text-[#6B635B]/70 dark:placeholder:text-[#B8B0A6]/60 focus:outline-none focus:ring-2 focus:ring-[#D63F34]/20 focus:border-[#D63F34]"
                />
                {companySearch && (
                  <button
                    type="button"
                    onClick={() => {
                      setCompanySearch('');
                      setCurrentPage(1);
                    }}
                    aria-label="Pulisci ricerca"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#6B635B] dark:text-[#B8B0A6] hover:text-[#2D251F] dark:hover:text-[#F5F3EE]"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              <div className="sm:col-span-5">
                <select
                  value={selectedFilterCompanyId}
                  onChange={(e) => {
                    setSelectedFilterCompanyId(e.target.value);
                    setCurrentPage(1);
                  }}
                  aria-label="Seleziona azienda dalla tendina"
                  className="w-full h-[42px] px-3 text-sm bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-[#D63F34]/20 focus:border-[#D63F34]"
                >
                  <option value="">Tutte le aziende ({sortedCompanies.length})</option>
                  {sortedCompanies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.companyName}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}
        </div>

        {companies.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <p className="text-sm font-medium text-[#2D251F] dark:text-[#F5F3EE]">
              Nessuna azienda registrata nel sistema
            </p>
            <p className="text-xs text-[#6B635B] dark:text-[#B8B0A6]">
              Clicca su &quot;Registra Nuova Azienda&quot; per configurare il primo cliente con piano e scadenze.
            </p>
          </div>
        ) : filteredCompanies.length === 0 ? (
          <div className="p-8 text-center space-y-3">
            <p className="text-sm font-medium text-[#2D251F] dark:text-[#F5F3EE]">
              Nessuna azienda trovata con i filtri attuali
            </p>
            <button
              type="button"
              onClick={() => {
                setCompanySearch('');
                setSelectedFilterCompanyId('');
                setCurrentPage(1);
              }}
              className="px-3.5 py-2 text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE] bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-lg hover:bg-[#ECECE9] dark:hover:bg-[#332D27]"
            >
              Mostra tutte le aziende
            </button>
          </div>
        ) : (
          <>
            {/* Desktop Table (all columns with Referente name instead of email) */}
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#EFEFED] dark:border-[#332D27] text-xs font-medium text-[#6B635B] dark:text-[#B8B0A6]">
                    <th className="py-3 px-5">Azienda</th>
                    <th className="py-3 px-4">Admin Azienda</th>
                    <th className="py-3 px-4">Piano / Durata</th>
                    <th className="py-3 px-4">Attivazione → Scadenza</th>
                    <th className="py-3 px-4">Prezzo</th>
                    <th className="py-3 px-4">Stato</th>
                    <th className="py-3 px-5 text-right">Azioni</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFEFED] dark:divide-[#332D27] text-sm">
                  {paginatedCompanies.map((comp) => {
                    const isExpired = comp.endDate && comp.endDate < todayIso;
                    const referentFullName = [
                      comp.referentFirstName,
                      comp.referentLastName,
                    ]
                      .filter(Boolean)
                      .join(' ')
                      .trim();
                    const planLabel =
                      PLAN_CONFIGS[comp.subscriptionPlan]?.label ||
                      comp.subscriptionPlan;

                    return (
                      <tr
                        key={comp.id}
                        className="hover:bg-[#F7F7F5]/70 dark:hover:bg-[#26221E]/50 transition-colors"
                      >
                        <td className="py-3.5 px-5 align-middle">
                          <div className="font-semibold text-[#2D251F] dark:text-[#F5F3EE]">
                            {comp.companyName}
                          </div>
                          {comp.ragioneSociale && (
                            <div className="text-xs text-[#6B635B] dark:text-[#B8B0A6]">
                              {comp.ragioneSociale}
                            </div>
                          )}
                          <div className="text-[11px] font-mono text-[#6B635B] dark:text-[#B8B0A6]">
                            P.IVA: {comp.vatNumber || '-'}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 align-middle font-medium text-[#2D251F] dark:text-[#F5F3EE]">
                          {referentFullName || '—'}
                        </td>
                        <td className="py-3.5 px-4 align-middle text-[#2D251F] dark:text-[#F5F3EE] whitespace-nowrap">
                          {planLabel}
                        </td>
                        <td className="py-3.5 px-4 align-middle font-mono text-xs text-[#6B635B] dark:text-[#B8B0A6] tabular-nums whitespace-nowrap">
                          {formatDateIT(comp.startDate)} → {formatDateIT(comp.endDate)}
                        </td>
                        <td className="py-3.5 px-4 align-middle font-mono font-medium text-[#2D251F] dark:text-[#F5F3EE] tabular-nums whitespace-nowrap">
                          € {Number(comp.priceEur || 0).toLocaleString('it-IT')}
                        </td>
                        <td className="py-3.5 px-4 align-middle whitespace-nowrap">
                          {comp.status === 'active' && !isExpired ? (
                            <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 px-2.5 py-1 rounded-md">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Attiva
                            </span>
                          ) : comp.status === 'suspended' ? (
                            <span className="text-xs font-medium text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 px-2.5 py-1 rounded-md">
                              Sospesa
                            </span>
                          ) : (
                            <span className="text-xs font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 px-2.5 py-1 rounded-md">
                              Scaduta
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-5 align-middle text-right">
                          <div className="inline-flex items-center justify-end gap-1.5 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => onSelectCompany(comp)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#2D251F] dark:bg-[#D63F34] rounded-lg hover:opacity-90 transition-opacity shadow-xs"
                              title="Entra nel backend di questa azienda in modalità assistenza Superadmin"
                            >
                              <LogIn className="w-3.5 h-3.5" />
                              <span>Entra nel Backend</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openCompanyModules(comp)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-blue-800 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 rounded-lg hover:bg-blue-100 dark:hover:bg-blue-950/60"
                              title="Configura moduli e visibilità Backend per questa azienda"
                            >
                              <SlidersHorizontal className="w-3.5 h-3.5" />
                              <span>Moduli</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleToggleStatus(comp)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                                comp.status === 'active'
                                  ? 'text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 hover:bg-amber-100'
                                  : 'text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100'
                              }`}
                              title={
                                comp.status === 'active'
                                  ? 'Sospendi temporaneamente i servizi'
                                  : 'Riattiva i servizi per l’azienda'
                              }
                            >
                              {comp.status === 'active' ? (
                                <>
                                  <PauseCircle className="w-3.5 h-3.5" />
                                  <span>Sospendi</span>
                                </>
                              ) : (
                                <>
                                  <PlayCircle className="w-3.5 h-3.5" />
                                  <span>Riattiva</span>
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => setViewingComp(comp)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE] bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-lg hover:bg-[#ECECE9] dark:hover:bg-[#332D27]"
                              title="Consulta tutti i dati dell’azienda in sola lettura"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Consulta</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmEditComp(comp)}
                              className="px-2.5 py-1.5 text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE] bg-white dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-lg hover:bg-[#F7F7F5] dark:hover:bg-[#332D27]"
                            >
                              Modifica
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeletingComp(comp)}
                              className="p-1.5 text-[#6B635B] dark:text-[#B8B0A6] hover:text-[#D63F34] inline-flex items-center justify-center rounded-lg hover:bg-red-50 dark:hover:bg-red-950/30"
                              aria-label={`Elimina ${comp.companyName}`}
                              title={`Elimina ${comp.companyName}`}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile & Landscape Phone Cards (full details + actions below name) */}
            <div className="lg:hidden divide-y divide-[#EFEFED] dark:divide-[#332D27]">
              {paginatedCompanies.map((comp) => {
                const isExpired = comp.endDate && comp.endDate < todayIso;
                const referentFullName = [
                  comp.referentFirstName,
                  comp.referentLastName,
                ]
                  .filter(Boolean)
                  .join(' ')
                  .trim();
                const planLabel =
                  PLAN_CONFIGS[comp.subscriptionPlan]?.label ||
                  comp.subscriptionPlan;

                return (
                  <div
                    key={comp.id}
                    className="px-4 sm:px-5 py-4 hover:bg-[#F7F7F5]/70 dark:hover:bg-[#26221E]/50 transition-colors space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-base font-bold text-[#2D251F] dark:text-[#F5F3EE] tracking-tight">
                          {comp.companyName}
                        </h3>
                        {comp.ragioneSociale && (
                          <div className="text-xs text-[#6B635B] dark:text-[#B8B0A6]">
                            {comp.ragioneSociale}
                          </div>
                        )}
                        <div className="text-[11px] font-mono text-[#6B635B] dark:text-[#B8B0A6]">
                          P.IVA: {comp.vatNumber || '-'}
                        </div>
                      </div>
                      {comp.status === 'active' && !isExpired ? (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 px-2.5 py-1 rounded-md shrink-0">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Attiva
                        </span>
                      ) : comp.status === 'suspended' ? (
                        <span className="text-xs font-medium text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 px-2.5 py-1 rounded-md shrink-0">
                          Sospesa
                        </span>
                      ) : (
                        <span className="text-xs font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 px-2.5 py-1 rounded-md shrink-0">
                          Scaduta
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs bg-[#F7F7F5]/80 dark:bg-[#26221E]/70 border border-[#EFEFED] dark:border-[#332D27] rounded-xl px-3 py-2">
                      <div>
                        <span className="block text-[10px] text-[#6B635B] dark:text-[#B8B0A6]">
                          Admin Azienda
                        </span>
                        <span className="font-medium text-[#2D251F] dark:text-[#F5F3EE]">
                          {referentFullName || '—'}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[10px] text-[#6B635B] dark:text-[#B8B0A6]">
                          Piano / Durata
                        </span>
                        <span className="font-medium text-[#2D251F] dark:text-[#F5F3EE]">
                          {planLabel}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[10px] text-[#6B635B] dark:text-[#B8B0A6]">
                          Attivazione → Scadenza
                        </span>
                        <span className="font-mono text-[11px] text-[#2D251F] dark:text-[#F5F3EE] tabular-nums">
                          {formatDateIT(comp.startDate)} → {formatDateIT(comp.endDate)}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[10px] text-[#6B635B] dark:text-[#B8B0A6]">
                          Prezzo
                        </span>
                        <span className="font-mono font-semibold text-[#2D251F] dark:text-[#F5F3EE] tabular-nums">
                          € {Number(comp.priceEur || 0).toLocaleString('it-IT')}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onSelectCompany(comp)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#2D251F] dark:bg-[#D63F34] rounded-lg hover:opacity-90 transition-opacity shadow-xs"
                        title="Entra nel backend di questa azienda in modalità assistenza Superadmin"
                      >
                        <LogIn className="w-3.5 h-3.5" />
                        <span>Entra nel Backend</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openCompanyModules(comp)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-blue-800 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 rounded-lg hover:bg-blue-100 dark:hover:bg-blue-950/60"
                        title="Configura moduli e visibilità Backend per questa azienda"
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5" />
                        <span>Moduli</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggleStatus(comp)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                          comp.status === 'active'
                            ? 'text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 hover:bg-amber-100'
                            : 'text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100'
                        }`}
                        title={
                          comp.status === 'active'
                            ? 'Sospendi temporaneamente i servizi'
                            : 'Riattiva i servizi per l’azienda'
                        }
                      >
                        {comp.status === 'active' ? (
                          <>
                            <PauseCircle className="w-3.5 h-3.5" />
                            <span>Sospendi</span>
                          </>
                        ) : (
                          <>
                            <PlayCircle className="w-3.5 h-3.5" />
                            <span>Riattiva</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => setViewingComp(comp)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE] bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-lg hover:bg-[#ECECE9] dark:hover:bg-[#332D27]"
                        title="Consulta tutti i dati dell’azienda in sola lettura"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Consulta</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmEditComp(comp)}
                        className="px-2.5 py-1.5 text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE] bg-white dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-lg hover:bg-[#F7F7F5] dark:hover:bg-[#332D27]"
                      >
                        Modifica
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeletingComp(comp)}
                        className="p-1.5 text-[#6B635B] dark:text-[#B8B0A6] hover:text-[#D63F34] inline-flex items-center justify-center rounded-lg hover:bg-red-50 dark:hover:bg-red-950/30"
                        aria-label={`Elimina ${comp.companyName}`}
                        title={`Elimina ${comp.companyName}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {totalPages > 1 && (
              <div className="px-4 sm:px-5 py-3.5 border-t border-[#EFEFED] dark:border-[#332D27] bg-[#F7F7F5]/60 dark:bg-[#26221E]/40 flex flex-wrap items-center justify-between gap-3">
                <span className="text-xs text-[#6B635B] dark:text-[#B8B0A6] tabular-nums">
                  Mostrando {(safePage - 1) * COMPANIES_PER_PAGE + 1}–
                  {Math.min(safePage * COMPANIES_PER_PAGE, filteredCompanies.length)} di{' '}
                  {filteredCompanies.length} aziende · Pagina {safePage} di {totalPages}
                </span>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE] bg-white dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-lg hover:bg-[#F7F7F5] dark:hover:bg-[#332D27] disabled:opacity-40 disabled:pointer-events-none"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Prec.</span>
                  </button>
                  {pageNumbers.map((item, idx) =>
                    item === 'ellipsis' ? (
                      <span
                        key={`ell-${idx}`}
                        className="px-1.5 text-xs text-[#6B635B] dark:text-[#B8B0A6]"
                      >
                        …
                      </span>
                    ) : (
                      <button
                        key={item}
                        type="button"
                        onClick={() => setCurrentPage(item)}
                        className={`min-h-[34px] min-w-[34px] px-2.5 py-1 text-xs font-semibold rounded-lg tabular-nums transition-colors ${
                          item === safePage
                            ? 'bg-[#D63F34] text-white'
                            : 'bg-white dark:bg-[#26221E] text-[#2D251F] dark:text-[#F5F3EE] border border-[#E4E2DD] dark:border-[#332D27] hover:bg-[#F7F7F5] dark:hover:bg-[#332D27]'
                        }`}
                      >
                        {item}
                      </button>
                    )
                  )}
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE] bg-white dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-lg hover:bg-[#F7F7F5] dark:hover:bg-[#332D27] disabled:opacity-40 disabled:pointer-events-none"
                  >
                    <span>Succ.</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Global Auto-Audit & Security Panel */}
      <AuditLogViewer
        title="Auto-Audit Globale & Sicurezza (Superadmin)"
        subtitle="Registro immutabile delle operazioni critiche su aziende, ruoli, consensi GDPR e blocchi di sicurezza."
        currentUserDisplayName={resolvedCurrentUserName}
        companies={companies}
      />

      {/* CREATE / EDIT COMPANY MODAL */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#2D251F]/60 dark:bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 px-safe-page"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl max-w-2xl w-full max-h-[92vh] overflow-hidden flex flex-col shadow-xl">
            <div className="px-5 py-4 border-b border-[#EFEFED] dark:border-[#332D27] flex items-center justify-between shrink-0">
              <h3 className="text-base font-semibold text-[#2D251F] dark:text-[#F5F3EE]">
                {editingComp
                  ? `Modifica Azienda — ${editingComp.companyName}`
                  : 'Registrazione Nuova Azienda & Abbonamento'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 text-[#6B635B] dark:text-[#B8B0A6] hover:text-[#2D251F] dark:hover:text-[#F5F3EE]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-5 space-y-5 overflow-y-auto">
              {/* Identità Fiscale & Amministratore */}
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
                  <div>
                    <label className={LABEL_CLASS}>
                      Ragione Sociale (Denominazione Legale)
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={120}
                      value={form.ragioneSociale}
                      onChange={(e) =>
                        setForm({ ...form, ragioneSociale: e.target.value })
                      }
                      placeholder="Es. Alfa Industrie S.r.l."
                      className={CONTROL_CLASS}
                    />
                    <p className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6] mt-1">
                      Nome fiscale completo dell’azienda.
                    </p>
                  </div>
                  <div>
                    <label className={LABEL_CLASS}>
                      Nome Azienda / Brand (per QR Code)
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={120}
                      value={form.companyName}
                      onChange={(e) =>
                        setForm({ ...form, companyName: e.target.value })
                      }
                      placeholder="Es. Alfa Industrie"
                      className={CONTROL_CLASS}
                    />
                    <p className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6] mt-1">
                      Nome mostrato sui QR Code.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
                  <div>
                    <label className={LABEL_CLASS}>Nome Admin Aziendale *</label>
                    <input
                      type="text"
                      required
                      maxLength={80}
                      value={form.referentFirstName}
                      onChange={(e) =>
                        setForm({ ...form, referentFirstName: e.target.value })
                      }
                      placeholder="Es. Mario"
                      className={CONTROL_CLASS}
                    />
                  </div>
                  <div>
                    <label className={LABEL_CLASS}>Cognome Admin Aziendale *</label>
                    <input
                      type="text"
                      required
                      maxLength={80}
                      value={form.referentLastName}
                      onChange={(e) =>
                        setForm({ ...form, referentLastName: e.target.value })
                      }
                      placeholder="Es. Rossi"
                      className={CONTROL_CLASS}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
                  <div>
                    <label className={LABEL_CLASS}>Partita IVA / Codice Fiscale</label>
                    <input
                      type="text"
                      maxLength={40}
                      value={form.vatNumber}
                      onChange={(e) =>
                        setForm({ ...form, vatNumber: e.target.value })
                      }
                      placeholder="IT12345678901"
                      className={`${CONTROL_CLASS} font-mono`}
                    />
                  </div>
                  <div>
                    <label className={LABEL_CLASS}>Credenziale Login Admin (Email Accesso)</label>
                    <input
                      type="email"
                      required
                      maxLength={150}
                      value={form.adminEmail}
                      onChange={(e) =>
                        setForm({ ...form, adminEmail: e.target.value })
                      }
                      placeholder="admin@alfaindustrie.it"
                      className={CONTROL_CLASS}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
                  <div>
                    <label className={LABEL_CLASS}>Email PEC</label>
                    <input
                      type="email"
                      maxLength={150}
                      value={form.pecEmail}
                      onChange={(e) =>
                        setForm({ ...form, pecEmail: e.target.value })
                      }
                      placeholder="es. azienda@pec.it"
                      className={CONTROL_CLASS}
                    />
                  </div>
                  <div>
                    <label className={LABEL_CLASS}>Codice SDI</label>
                    <input
                      type="text"
                      maxLength={20}
                      value={form.sdiCode}
                      onChange={(e) =>
                        setForm({ ...form, sdiCode: e.target.value.toUpperCase() })
                      }
                      placeholder="Es. M5UXCR1"
                      className={`${CONTROL_CLASS} uppercase font-mono`}
                    />
                  </div>
                </div>
              </div>

              <CompanyAddressAndContactsFields value={form} onChange={setForm} />

              <CompanyWeeklyClosuresSelector value={form} onChange={setForm} />

              {/* Piano Abbonamento e Date di Validità */}
              <div className="pt-4 border-t border-[#EFEFED] dark:border-[#332D27] space-y-3.5">
                <h4 className="text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE]">
                  Piano Abbonamento e Date di Validità
                </h4>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
                  <div>
                    <label className={LABEL_CLASS}>Durata / Piano</label>
                    <select
                      value={form.subscriptionPlan}
                      onChange={(e) =>
                        handlePlanChange(
                          e.target.value as SubscriptionPlanType
                        )
                      }
                      className={CONTROL_CLASS}
                    >
                      <option value="3_months">3 Mesi</option>
                      <option value="6_months">6 Mesi</option>
                      <option value="1_year">1 Anno (Consigliato)</option>
                      <option value="2_years">2 Anni</option>
                      <option value="5_years">5 Anni</option>
                      <option value="custom">Personalizzato</option>
                    </select>
                  </div>
                  <div>
                    <label className={LABEL_CLASS}>Prezzo Abbonamento (€)</label>
                    <input
                      type="number"
                      min="0"
                      step="10"
                      required
                      value={form.priceEur}
                      onChange={(e) =>
                        setForm({ ...form, priceEur: e.target.value })
                      }
                      className={`${CONTROL_CLASS} font-mono`}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                  <div>
                    <label className={LABEL_CLASS}>Data di Attivazione</label>
                    <input
                      type="date"
                      required
                      value={form.startDate}
                      onClick={(e) => {
                        const el = e.currentTarget as HTMLInputElement & { showPicker?: () => void };
                        try {
                          el.showPicker?.();
                        } catch {
                          // ignore
                        }
                      }}
                      onChange={(e) => handleStartDateChange(e.target.value)}
                      className={`${CONTROL_CLASS} font-mono`}
                    />
                  </div>
                  <div>
                    <label className={LABEL_CLASS}>Data di Scadenza</label>
                    <input
                      type="date"
                      required
                      value={form.endDate}
                      onClick={(e) => {
                        const el = e.currentTarget as HTMLInputElement & { showPicker?: () => void };
                        try {
                          el.showPicker?.();
                        } catch {
                          // ignore
                        }
                      }}
                      onChange={(e) =>
                        setForm({ ...form, endDate: e.target.value })
                      }
                      className={`${CONTROL_CLASS} font-mono`}
                    />
                  </div>
                </div>
                <div>
                  <label className={LABEL_CLASS}>Stato Account</label>
                  <select
                    value={form.status}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        status: e.target.value as 'active' | 'expired' | 'suspended',
                      })
                    }
                    className={CONTROL_CLASS}
                  >
                    <option value="active">Attivo</option>
                    <option value="suspended">Sospeso</option>
                    <option value="expired">Scaduto</option>
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-[#EFEFED] dark:border-[#332D27]">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="h-[42px] px-4 text-sm font-medium text-[#2D251F] dark:text-[#F5F3EE] border border-[#E4E2DD] dark:border-[#332D27] rounded-lg hover:bg-[#F7F7F5] dark:hover:bg-[#26221E]"
                >
                  Annulla
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="h-[42px] px-5 text-sm font-semibold text-white bg-[#D63F34] rounded-lg hover:bg-[#BC3329] disabled:opacity-50"
                >
                  {saving
                    ? 'Salvataggio...'
                    : editingComp
                      ? 'Salva Modifiche'
                      : 'Registra Azienda'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* VIEW COMPANY READ-ONLY MODAL (CONSULTA) */}
      {viewingComp && (
        <div
          className="fixed inset-0 z-50 bg-[#2D251F]/60 dark:bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 px-safe-page"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl max-w-2xl w-full max-h-[92vh] overflow-hidden flex flex-col shadow-xl">
            <div className="px-5 py-4 border-b border-[#EFEFED] dark:border-[#332D27] flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] flex items-center justify-center text-[#2D251F] dark:text-[#F5F3EE]">
                  <Eye className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-semibold text-[#2D251F] dark:text-[#F5F3EE]">
                    Consultazione Azienda — {viewingComp.companyName}
                  </h3>
                  <p className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">
                    Scheda di sola lettura: nessuna modifica può essere effettuata da questa finestra.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setViewingComp(null)}
                className="p-1.5 text-[#6B635B] dark:text-[#B8B0A6] hover:text-[#2D251F] dark:hover:text-[#F5F3EE]"
                aria-label="Chiudi consultazione"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-5 overflow-y-auto text-sm">
              {/* Identità & Admin */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3 rounded-xl bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27]">
                  <div className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">Ragione Sociale</div>
                  <div className="font-semibold text-[#2D251F] dark:text-[#F5F3EE] mt-0.5">
                    {viewingComp.ragioneSociale || viewingComp.companyName || '—'}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27]">
                  <div className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">Nome Azienda / Brand (QR)</div>
                  <div className="font-semibold text-[#2D251F] dark:text-[#F5F3EE] mt-0.5">
                    {viewingComp.companyName || '—'}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27]">
                  <div className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">Nome Admin Aziendale</div>
                  <div className="font-semibold text-[#2D251F] dark:text-[#F5F3EE] mt-0.5">
                    {viewingComp.referentFirstName || '—'}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27]">
                  <div className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">Cognome Admin Aziendale</div>
                  <div className="font-semibold text-[#2D251F] dark:text-[#F5F3EE] mt-0.5">
                    {viewingComp.referentLastName || '—'}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27]">
                  <div className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">Partita IVA / Codice Fiscale</div>
                  <div className="font-mono font-medium text-[#2D251F] dark:text-[#F5F3EE] mt-0.5">
                    {viewingComp.vatNumber || '—'}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27]">
                  <div className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">Credenziale Accesso (Email Login)</div>
                  <div className="font-medium text-[#2D251F] dark:text-[#F5F3EE] mt-0.5 break-all">
                    {viewingComp.adminEmail || '—'}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27]">
                  <div className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">Email PEC</div>
                  <div className="font-medium text-[#2D251F] dark:text-[#F5F3EE] mt-0.5 break-all">
                    {viewingComp.pecEmail || '—'}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27]">
                  <div className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">Codice SDI</div>
                  <div className="font-mono font-medium text-[#2D251F] dark:text-[#F5F3EE] mt-0.5">
                    {viewingComp.sdiCode || '—'}
                  </div>
                </div>
              </div>

              {/* Sede Operativa */}
              <div className="pt-4 border-t border-[#EFEFED] dark:border-[#332D27] space-y-3">
                <h4 className="text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE]">
                  {viewingComp.hasDifferentLegalAddress
                    ? 'Sede Operativa e Contatti'
                    : 'Sede Operativa / Legale e Contatti'}
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                  <div className="sm:col-span-9 p-3 rounded-xl bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27]">
                    <div className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">Indirizzo</div>
                    <div className="font-medium text-[#2D251F] dark:text-[#F5F3EE] mt-0.5">
                      {viewingComp.street || viewingComp.address || '—'}
                    </div>
                  </div>
                  <div className="sm:col-span-3 p-3 rounded-xl bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27]">
                    <div className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">Numero Civico</div>
                    <div className="font-medium text-[#2D251F] dark:text-[#F5F3EE] mt-0.5">
                      {viewingComp.streetNumber || '—'}
                    </div>
                  </div>
                  <div className="sm:col-span-6 p-3 rounded-xl bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27]">
                    <div className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">Città</div>
                    <div className="font-medium text-[#2D251F] dark:text-[#F5F3EE] mt-0.5">
                      {viewingComp.city || '—'}
                    </div>
                  </div>
                  <div className="sm:col-span-3 p-3 rounded-xl bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27]">
                    <div className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">Provincia</div>
                    <div className="font-mono font-medium text-[#2D251F] dark:text-[#F5F3EE] mt-0.5">
                      {viewingComp.province || '—'}
                    </div>
                  </div>
                  <div className="sm:col-span-3 p-3 rounded-xl bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27]">
                    <div className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">CAP</div>
                    <div className="font-mono font-medium text-[#2D251F] dark:text-[#F5F3EE] mt-0.5">
                      {viewingComp.postalCode || '—'}
                    </div>
                  </div>
                  <div className="sm:col-span-4 p-3 rounded-xl bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27]">
                    <div className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">Numero Telefono</div>
                    <div className="font-medium text-[#2D251F] dark:text-[#F5F3EE] mt-0.5">
                      {viewingComp.phone || '—'}
                    </div>
                  </div>
                  <div className="sm:col-span-4 p-3 rounded-xl bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27]">
                    <div className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">Numero Cellulare</div>
                    <div className="font-medium text-[#2D251F] dark:text-[#F5F3EE] mt-0.5">
                      {viewingComp.mobile || '—'}
                    </div>
                  </div>
                  <div className="sm:col-span-4 p-3 rounded-xl bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27]">
                    <div className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">Email Contatto Generico</div>
                    <div className="font-medium text-[#2D251F] dark:text-[#F5F3EE] mt-0.5 break-all">
                      {viewingComp.contactEmail || '—'}
                    </div>
                  </div>
                </div>
              </div>

              {/* Sede Legale (solo se diversa o info coincidente) */}
              <div className="pt-4 border-t border-[#EFEFED] dark:border-[#332D27] space-y-3">
                <h4 className="text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE]">
                  Sede Legale e Recapiti Legali
                </h4>
                {viewingComp.hasDifferentLegalAddress ||
                viewingComp.legalStreet ||
                viewingComp.legalCity ||
                viewingComp.legalPostalCode ? (
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                    <div className="sm:col-span-9 p-3 rounded-xl bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27]">
                      <div className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">Indirizzo Sede Legale</div>
                      <div className="font-medium text-[#2D251F] dark:text-[#F5F3EE] mt-0.5">
                        {viewingComp.legalStreet || '—'}
                      </div>
                    </div>
                    <div className="sm:col-span-3 p-3 rounded-xl bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27]">
                      <div className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">Numero Civico</div>
                      <div className="font-medium text-[#2D251F] dark:text-[#F5F3EE] mt-0.5">
                        {viewingComp.legalStreetNumber || '—'}
                      </div>
                    </div>
                    <div className="sm:col-span-6 p-3 rounded-xl bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27]">
                      <div className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">Città Sede Legale</div>
                      <div className="font-medium text-[#2D251F] dark:text-[#F5F3EE] mt-0.5">
                        {viewingComp.legalCity || '—'}
                      </div>
                    </div>
                    <div className="sm:col-span-3 p-3 rounded-xl bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27]">
                      <div className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">Provincia</div>
                      <div className="font-mono font-medium text-[#2D251F] dark:text-[#F5F3EE] mt-0.5">
                        {viewingComp.legalProvince || '—'}
                      </div>
                    </div>
                    <div className="sm:col-span-3 p-3 rounded-xl bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27]">
                      <div className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">CAP</div>
                      <div className="font-mono font-medium text-[#2D251F] dark:text-[#F5F3EE] mt-0.5">
                        {viewingComp.legalPostalCode || '—'}
                      </div>
                    </div>
                    <div className="sm:col-span-4 p-3 rounded-xl bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27]">
                      <div className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">Numero Telefono</div>
                      <div className="font-medium text-[#2D251F] dark:text-[#F5F3EE] mt-0.5">
                        {viewingComp.legalPhone || '—'}
                      </div>
                    </div>
                    <div className="sm:col-span-4 p-3 rounded-xl bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27]">
                      <div className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">Numero Cellulare</div>
                      <div className="font-medium text-[#2D251F] dark:text-[#F5F3EE] mt-0.5">
                        {viewingComp.legalMobile || '—'}
                      </div>
                    </div>
                    <div className="sm:col-span-4 p-3 rounded-xl bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27]">
                      <div className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">Email Contatto Generico</div>
                      <div className="font-medium text-[#2D251F] dark:text-[#F5F3EE] mt-0.5 break-all">
                        {viewingComp.legalContactEmail || '—'}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="p-3 rounded-xl bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] text-xs text-[#6B635B] dark:text-[#B8B0A6]">
                    Coincide con la Sede Operativa indicata sopra.
                  </div>
                )}
              </div>

              {/* Giorni di Chiusura (Riposo R) */}
              <div className="pt-4 border-t border-[#EFEFED] dark:border-[#332D27] space-y-2">
                <h4 className="text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE]">
                  Giorni di Chiusura Aziendale (Riposo Automatico &ldquo;R&rdquo;)
                </h4>
                <div className="p-3 rounded-xl bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] text-xs text-[#2D251F] dark:text-[#F5F3EE]">
                  {formatCompanyClosuresSummary(viewingComp) ||
                    'Nessun giorno di chiusura configurato (aperto Lun–Dom).'}
                </div>
              </div>

              {/* Piano & Validità */}
              <div className="pt-4 border-t border-[#EFEFED] dark:border-[#332D27] space-y-3">
                <h4 className="text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE]">
                  Piano Abbonamento e Validità
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div className="p-3 rounded-xl bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27]">
                    <div className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">Piano</div>
                    <div className="font-semibold text-[#2D251F] dark:text-[#F5F3EE] mt-0.5">
                      {PLAN_CONFIGS[viewingComp.subscriptionPlan]?.label || viewingComp.subscriptionPlan}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27]">
                    <div className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">Prezzo</div>
                    <div className="font-mono font-semibold text-[#2D251F] dark:text-[#F5F3EE] mt-0.5">
                      € {(Number(viewingComp.priceEur) || 0).toLocaleString('it-IT')}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27]">
                    <div className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">Attivazione → Scadenza</div>
                    <div className="font-mono text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE] mt-1">
                      {formatDateIT(viewingComp.startDate)} → {formatDateIT(viewingComp.endDate)}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27]">
                    <div className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">Stato</div>
                    <div className="font-semibold text-[#2D251F] dark:text-[#F5F3EE] mt-0.5">
                      {viewingComp.status === 'active'
                        ? 'Attivo'
                        : viewingComp.status === 'suspended'
                          ? 'Sospeso'
                          : 'Scaduto'}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-[#EFEFED] dark:border-[#332D27] flex items-center justify-end shrink-0">
              <button
                type="button"
                onClick={() => setViewingComp(null)}
                className="h-[42px] px-5 text-sm font-semibold text-white bg-[#2D251F] dark:bg-[#D63F34] rounded-lg hover:opacity-90"
              >
                Chiudi
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CONFIRM EDIT MODAL */}
      {confirmEditComp && (
        <div
          className="fixed inset-0 z-50 bg-[#2D251F]/60 dark:bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-400 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-[#2D251F] dark:text-[#F5F3EE]">
                  Sei sicuro di voler modificare questa azienda?
                </h3>
                <p className="text-xs text-[#6B635B] dark:text-[#B8B0A6] leading-relaxed">
                  Stai per aprire in modifica{' '}
                  <strong className="text-[#2D251F] dark:text-[#F5F3EE]">
                    {confirmEditComp.companyName}
                  </strong>{' '}
                  (P.IVA {confirmEditComp.vatNumber || '—'}). Se vuoi solo leggere i dati senza rischiare modifiche, usa il tasto <strong>Consulta</strong>.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmEditComp(null)}
                className="h-[40px] px-4 text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE] bg-[#F7F7F5] dark:bg-[#26221E] hover:bg-[#ECECE9] dark:hover:bg-[#332D27] rounded-lg transition-colors"
              >
                Annulla
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = confirmEditComp;
                  setConfirmEditComp(null);
                  openEdit(target);
                }}
                className="h-[40px] px-4 text-xs font-semibold text-white bg-[#D63F34] hover:bg-[#BC3329] rounded-lg transition-colors shadow-xs"
              >
                Sì, Modifica Dati
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CONFIRM DELETE MODAL */}
      {deletingComp && (
        <div
          className="fixed inset-0 z-50 bg-[#2D251F]/60 dark:bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-50 dark:bg-red-950/50 text-[#D63F34] flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-[#2D251F] dark:text-[#F5F3EE]">
                  Eliminare definitivamente l’azienda?
                </h3>
                <p className="text-xs text-[#6B635B] dark:text-[#B8B0A6] leading-relaxed">
                  Stai per eliminare <strong className="text-[#2D251F] dark:text-[#F5F3EE]">{deletingComp.companyName}</strong> ({deletingComp.ragioneSociale || 'P.IVA ' + deletingComp.vatNumber}).
                </p>
              </div>
            </div>

            <div className="p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-xl text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
              <strong>Consiglio:</strong> Se l’azienda ha semplicemente terminato il contratto, puoi usare <strong>&quot;Sospendi&quot;</strong> anziché cancellarla, mantenendo intatto lo storico contrattuale.
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeletingComp(null)}
                className="px-4 py-2 text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE] bg-[#F7F7F5] dark:bg-[#26221E] hover:bg-[#ECECE9] dark:hover:bg-[#332D27] rounded-lg transition-colors"
              >
                Annulla
              </button>
              <button
                type="button"
                onClick={() => void handleDelete(deletingComp)}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#D63F34] hover:bg-[#BC3329] rounded-lg transition-colors shadow-xs"
              >
                Elimina Definitivamente
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
