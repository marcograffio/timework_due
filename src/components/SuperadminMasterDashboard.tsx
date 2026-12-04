import { useEffect, useState } from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import {
  AlertTriangle,
  Building2,
  Calendar,
  CheckCircle2,
  Euro,
  Eye,
  LogIn,
  PauseCircle,
  PlayCircle,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type { CompanyTenant, SubscriptionPlanType } from '../types';
import { recordAuditLog } from '../utils/audit';
import { formatDateIT, formatIsoDate } from '../utils/calculations';
import { formatRemainingCountdown } from '../utils/devSecurityBypass';
import { AuditLogViewer } from './AuditLogViewer';
import {
  buildFormattedAddress,
  COMPANY_CONTROL_CLASS as CONTROL_CLASS,
  COMPANY_LABEL_CLASS as LABEL_CLASS,
  CompanyAddressAndContactsFields,
} from './CompanyProfileFormFields';

interface SuperadminMasterDashboardProps {
  currentUserEmail: string;
  companies: CompanyTenant[];
  onSelectCompany: (company: CompanyTenant) => void;
  onOpenEmployeeApp?: () => void;
  devSecurityDisabled?: boolean;
  devSecurityRemainingMs?: number;
  onToggleDevSecurity?: (disabled: boolean) => void;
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
}

function addMonthsToDate(dateStr: string, months: number): string {
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  d.setMonth(d.getMonth() + months);
  return formatIsoDate(d);
}

export function SuperadminMasterDashboard({
  currentUserEmail,
  companies,
  onSelectCompany,
  onOpenEmployeeApp,
  devSecurityDisabled = false,
  devSecurityRemainingMs = 0,
  onToggleDevSecurity,
}: SuperadminMasterDashboardProps) {
  const [banner, setBanner] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    if (!banner || banner.kind !== 'success') return undefined;
    const t = window.setTimeout(() => setBanner(null), 5000);
    return () => window.clearTimeout(t);
  }, [banner]);
  const [modalOpen, setModalOpen] = useState(false);
  const [viewingComp, setViewingComp] = useState<CompanyTenant | null>(null);
  const [confirmEditComp, setConfirmEditComp] = useState<CompanyTenant | null>(null);
  const [editingComp, setEditingComp] = useState<CompanyTenant | null>(null);
  const [deletingComp, setDeletingComp] = useState<CompanyTenant | null>(null);
  const [saving, setSaving] = useState(false);

  const todayIso = formatIsoDate(new Date());

  const createEmptyForm = (start = todayIso): CompanyFormState => ({
    ragioneSociale: '',
    companyName: '',
    vatNumber: '',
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
      updatedAt: serverTimestamp(),
    };

    const fullData = {
      ...baseCoreData,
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

      void recordAuditLog({
        action: editingComp ? 'COMPANY_UPDATED' : 'COMPANY_CREATED',
        severity: 'INFO',
        resource: `companies/${savedId}`,
        details: editingComp
          ? `Aggiornati dati/abbonamento azienda "${fullData.companyName}" (admin: ${fullData.adminEmail}, stato: ${fullData.status})`
          : `Registrata nuova azienda "${fullData.companyName}" (admin: ${fullData.adminEmail}, piano: ${fullData.subscriptionPlan})`,
        actorRole: 'SUPERADMIN',
        companyId: savedId,
      });

      setBanner({
        kind: 'success',
        text: usedCoreFallback
          ? `Azienda "${fullData.companyName}" salvata con indirizzo principale. Per salvare separatamente anche civico, telefoni, email generica e sede legale distinta, pubblica le nuove regole Firestore in Console.`
          : editingComp
            ? `Azienda "${fullData.companyName}" aggiornata con successo.`
            : `Nuova azienda "${fullData.companyName}" registrata nel sistema.`,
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
      void recordAuditLog({
        action: 'COMPANY_DELETED',
        severity: 'WARNING',
        resource: `companies/${comp.id}`,
        details: `Eliminata azienda "${comp.companyName}" (${comp.adminEmail}) dal sistema SaaS`,
        actorRole: 'SUPERADMIN',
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

  return (
    <div className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8 space-y-6 bg-[#F7F7F5] dark:bg-[#141210]">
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

        <div className="flex flex-wrap items-center gap-2.5">
          {onOpenEmployeeApp && (
            <button
              type="button"
              onClick={onOpenEmployeeApp}
              className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-[#2D251F] dark:text-[#F5F3EE] bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl hover:bg-[#ECECE9] dark:hover:bg-[#26221E] transition-colors whitespace-nowrap shrink-0"
            >
              <Smartphone className="w-4 h-4 text-[#D63F34]" />
              Apri App Utenti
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

      {onToggleDevSecurity && (
        <div
          className={`rounded-2xl border p-4 sm:p-5 transition-colors ${
            devSecurityDisabled
              ? 'bg-red-50/90 dark:bg-red-950/35 border-[#D63F34]/60'
              : 'bg-white dark:bg-[#1D1A17] border-[#E4E2DD] dark:border-[#332D27]'
          }`}
        >
          <label className="flex items-start justify-between gap-4 cursor-pointer">
            <div className="flex items-start gap-3 min-w-0">
              <div
                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                  devSecurityDisabled
                    ? 'bg-[#D63F34] text-white'
                    : 'bg-[#F7F7F5] dark:bg-[#26221E] text-[#6B635B] dark:text-[#B8B0A6]'
                }`}
              >
                {devSecurityDisabled ? (
                  <ShieldAlert className="w-4 h-4" />
                ) : (
                  <ShieldCheck className="w-4 h-4" />
                )}
              </div>
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-[#2D251F] dark:text-[#F5F3EE]">
                    Disattiva sistema di sicurezza (Modalità Sviluppo)
                  </span>
                  {devSecurityDisabled && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold uppercase tracking-wide bg-[#D63F34] text-white">
                      Sicurezza Disattivata · {formatRemainingCountdown(devSecurityRemainingMs)}
                    </span>
                  )}
                </div>
                <p className="text-xs text-[#6B635B] dark:text-[#B8B0A6] leading-relaxed">
                  Quando attivo, bypassa il blocco biometrico ai ricaricamenti e apre direttamente
                  la Console Superadmin dopo ogni aggiornamento del codice. Si riattiva in
                  automatico dopo <strong>15 minuti</strong> di inattività. Da disattivare prima
                  della pubblicazione pubblica.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0 pt-1">
              <input
                type="checkbox"
                checked={devSecurityDisabled}
                onChange={(e) => onToggleDevSecurity(e.target.checked)}
                className="w-5 h-5 accent-[#D63F34] rounded cursor-pointer"
              />
              <span
                className={`text-xs font-semibold hidden sm:inline ${
                  devSecurityDisabled
                    ? 'text-[#D63F34] dark:text-[#FFB4AC]'
                    : 'text-[#6B635B] dark:text-[#B8B0A6]'
                }`}
              >
                {devSecurityDisabled ? 'Disattivata' : 'Attiva'}
              </span>
            </div>
          </label>
        </div>
      )}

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
            {currentUserEmail}
          </div>
          <div className="text-xs text-[#6B635B] dark:text-[#B8B0A6]">Controllo globale attivo</div>
        </div>
      </div>

      {/* Companies Table */}
      <div className="bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#EFEFED] dark:border-[#332D27] flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[#2D251F] dark:text-[#F5F3EE]">
            Elenco Aziende Clienti ({companies.length})
          </h2>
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
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E4E2DD] dark:border-[#332D27] text-xs font-medium text-[#6B635B] dark:text-[#B8B0A6] bg-[#F7F7F5] dark:bg-[#26221E]">
                  <th className="py-2.5 px-4">Azienda</th>
                  <th className="py-2.5 px-4">Admin Azienda</th>
                  <th className="py-2.5 px-4">Piano / Durata</th>
                  <th className="py-2.5 px-4">Attivazione → Scadenza</th>
                  <th className="py-2.5 px-4 text-right">Prezzo</th>
                  <th className="py-2.5 px-4">Stato</th>
                  <th className="py-2.5 px-4 text-right">Azioni</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFEFED] dark:divide-[#332D27] text-sm">
                {companies.map((comp) => {
                  const planLabel = PLAN_CONFIGS[comp.subscriptionPlan]?.label || comp.subscriptionPlan;
                  const isExpired = comp.endDate && comp.endDate < todayIso;
                  return (
                    <tr key={comp.id} className="hover:bg-[#F7F7F5] dark:hover:bg-[#26221E]/60">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-[#2D251F] dark:text-[#F5F3EE]">
                          {comp.companyName}
                        </div>
                        {comp.ragioneSociale && comp.ragioneSociale !== comp.companyName && (
                          <div className="text-xs text-[#6B635B] dark:text-[#B8B0A6] truncate max-w-xs">
                            {comp.ragioneSociale}
                          </div>
                        )}
                        <div className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6] font-mono">
                          P.IVA: {comp.vatNumber || '-'}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs text-[#2D251F] dark:text-[#E7E2DA]">
                        {comp.adminEmail || 'Non assegnato'}
                      </td>
                      <td className="py-3 px-4 text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE]">
                        {planLabel}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-[#6B635B] dark:text-[#B8B0A6] tabular-nums whitespace-nowrap">
                        {formatDateIT(comp.startDate)} → {formatDateIT(comp.endDate)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE] tabular-nums">
                        € {(Number(comp.priceEur) || 0).toLocaleString('it-IT')}
                      </td>
                      <td className="py-3 px-4 text-xs font-medium">
                        {comp.status === 'active' && !isExpired ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 px-2.5 py-1 rounded-md">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Attiva
                          </span>
                        ) : comp.status === 'suspended' ? (
                          <span className="text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 px-2.5 py-1 rounded-md font-medium">
                            Sospesa
                          </span>
                        ) : (
                          <span className="text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 px-2.5 py-1 rounded-md font-medium">
                            Scaduta
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap space-x-1.5">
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
                          onClick={() => void handleToggleStatus(comp)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                            comp.status === 'active'
                              ? 'text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 hover:bg-amber-100'
                              : 'text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100'
                          }`}
                          title={comp.status === 'active' ? 'Sospendi temporaneamente i servizi' : 'Riattiva i servizi per l’azienda'}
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
                          className="p-1.5 text-[#6B635B] dark:text-[#B8B0A6] hover:text-[#D63F34] inline-block align-middle rounded-lg hover:bg-red-50 dark:hover:bg-red-950/30"
                          aria-label={`Elimina ${comp.companyName}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Global Auto-Audit & Security Panel */}
      <AuditLogViewer
        title="Auto-Audit Globale & Sicurezza (Superadmin)"
        subtitle="Registro immutabile delle operazioni critiche su aziende, ruoli, consensi GDPR e blocchi di sicurezza (con PII mascherata)."
      />

      {/* CREATE / EDIT COMPANY MODAL */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#2D251F]/60 dark:bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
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
                    <label className={LABEL_CLASS}>Email Amministratore Azienda</label>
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
              </div>

              <CompanyAddressAndContactsFields value={form} onChange={setForm} />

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

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                  <div>
                    <label className={LABEL_CLASS}>Data di Attivazione</label>
                    <input
                      type="date"
                      required
                      value={form.startDate}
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
                      onChange={(e) =>
                        setForm({ ...form, endDate: e.target.value })
                      }
                      className={`${CONTROL_CLASS} font-mono`}
                    />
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
          className="fixed inset-0 z-50 bg-[#2D251F]/60 dark:bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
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
                  <div className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">Partita IVA / Codice Fiscale</div>
                  <div className="font-mono font-medium text-[#2D251F] dark:text-[#F5F3EE] mt-0.5">
                    {viewingComp.vatNumber || '—'}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27]">
                  <div className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">Email Amministratore Azienda</div>
                  <div className="font-medium text-[#2D251F] dark:text-[#F5F3EE] mt-0.5 break-all">
                    {viewingComp.adminEmail || '—'}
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
      {banner && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-5 right-5 z-50 max-w-md px-4 py-3 rounded-xl border shadow-xl text-sm flex items-center gap-3 ${
            banner.kind === 'success'
              ? 'bg-emerald-950/95 text-emerald-100 border-emerald-700'
              : 'bg-red-950/95 text-red-100 border-red-700'
          }`}
        >
          {banner.kind === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
          )}
          <span className="font-medium">{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="p-1 opacity-75 hover:opacity-100 shrink-0"
            aria-label="Chiudi notifica"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}
