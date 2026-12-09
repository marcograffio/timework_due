import { useEffect, useMemo, useRef, useState } from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
  deleteField,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  Building2,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  Cookie,
  Copy,
  Crosshair,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  KeyRound,
  LayoutDashboard,
  Lock,
  Mail,
  MapPin,
  Maximize2,
  Menu,
  Palette,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Upload,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  db,
  handleFirestoreError,
  OperationType,
  provisionEmployeeAuthAccount,
  sendPasswordResetWithReturn,
} from '../firebase';
import {
  evaluatePasswordPolicy,
  generateTemporaryPassword,
  PASSWORD_POLICY_ERROR,
} from '../utils/passwordPolicy';
import type {
  AttendanceLog,
  CompanySettings,
  CompanyTenant,
  ContractType,
  DailyPayrollRow,
  Employee,
  EmployeeStatus,
  LeavePermitMode,
  LeavePermitStepHours,
  LeaveRequest,
  LeaveType,
  LeaveVacationMode,
  PunchType,
  QrTheme,
  ReportFormatType,
  SavedReport,
  Terminal,
  UserRole,
  ValidationStatus,
} from '../types';
import { AutoDateInput, AutoTimeInput } from './AutoSegmentInputs';
import type { LegalTab } from './LegalComplianceModal';
import {
  buildDailyTimesheetRows,
  buildWorkSessions,
  computeEmployeeSummary,
  computeLeavePeriodBreakdown,
  contractTypeLabel,
  countCalendarDays,
  formatCompanyClosuresSummary,
  formatAdminDisplayActor,
  formatAdminDisplayNote,
  formatDateIT,
  formatHours,
  formatIsoDate,
  formatMinutesAsHHMM,
  formatTimeIT,
  getCompanyClosureForWeekday,
  getDefaultRestDays,
  isAdminModifiedLog,
  isForgottenCloseNote,
  type CompanyClosuresConfig,
  type LatePenaltyConfig,
  getMonthBounds,
  leaveTypeLabel,
  listDatesInRange,
  resolveCompanyAdminFullName,
} from '../utils/calculations';
import {
  exportPunchesExcel,
  exportReportCSV,
  exportReportExcel,
  exportReportPDF,
  getCleanPayrollRows,
} from '../utils/exports';
import {
  DEFAULT_GEOFENCE_METERS,
  formatGeoStatusLabel,
  requestBrowserPosition,
} from '../utils/geo';
import { processCompanyLogoFile } from '../utils/logoImage';
import { getAnchoredNow, syncServerTime } from '../utils/offlineQueue';
import {
  generateTotpCode,
  generateTotpSeed,
  resolveTerminalTotpSeed,
  TOTP_PERIOD_SECONDS,
} from '../utils/totp';
import { recordAuditLog } from '../utils/audit';
import { AuditLogViewer } from './AuditLogViewer';
import {
  buildFormattedAddress,
  COMPANY_CONTROL_CLASS,
  COMPANY_LABEL_CLASS,
  CompanyAddressAndContactsFields,
  CompanyWeeklyClosuresSelector,
} from './CompanyProfileFormFields';
import { QrCodeDisplay } from './QrCodeDisplay';

const WEEKDAY_LABELS: { day: number; short: string }[] = [
  { day: 1, short: 'Lun' },
  { day: 2, short: 'Mar' },
  { day: 3, short: 'Mer' },
  { day: 4, short: 'Gio' },
  { day: 5, short: 'Ven' },
  { day: 6, short: 'Sab' },
  { day: 0, short: 'Dom' },
];

type AdminTab =
  | 'settings'
  | 'overview'
  | 'employees'
  | 'terminals'
  | 'logs'
  | 'leaves'
  | 'reports'
  | 'modules'
  | 'audit'
  | 'trash';

interface SuperadminBackendProps {
  currentUserEmail: string;
  currentUserDisplayName?: string;
  currentUserUid: string;
  company: CompanySettings;
  companyTenant?: CompanyTenant | null;
  isSuperadminAssistMode?: boolean;
  onExitAssistMode?: () => void;
  employees: Employee[];
  terminals: Terminal[];
  logs: AttendanceLog[];
  leaves: LeaveRequest[];
  savedReports?: SavedReport[];
  onUpsertSavedReportLocal?: (report: SavedReport) => void;
  onRemoveSavedReportLocal?: (reportId: string) => void;
  onOpenLegalModal?: (tab: LegalTab) => void;
}

function generateQrSecret(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = 'QR-';
  for (let i = 0; i < 10; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function getCurrentWeekBounds(): { start: string; end: string } {
  const now = new Date();
  const day = now.getDay();
  const diffToMon = day === 0 ? -6 : 1 - day;
  const mon = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diffToMon);
  const sun = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 6);
  return {
    start: formatIsoDate(mon),
    end: formatIsoDate(sun),
  };
}

function getPreviousMonthBounds(): { start: string; end: string } {
  const now = new Date();
  const prevEnd = new Date(now.getFullYear(), now.getMonth(), 0);
  const prevStart = new Date(prevEnd.getFullYear(), prevEnd.getMonth(), 1);
  return {
    start: formatIsoDate(prevStart),
    end: formatIsoDate(prevEnd),
  };
}

type ReportPeriodKind = 'giornaliero' | 'settimanale' | 'mensile' | 'personalizzato';

function detectReportPeriodKind(start: string, end: string): ReportPeriodKind {
  if (!start || !end) return 'personalizzato';
  if (start === end) return 'giornaliero';
  const sDate = new Date(`${start}T00:00:00`);
  const eDate = new Date(`${end}T00:00:00`);
  if (Number.isNaN(sDate.getTime()) || Number.isNaN(eDate.getTime())) {
    return 'personalizzato';
  }
  const diffDays = Math.round((eDate.getTime() - sDate.getTime()) / (24 * 60 * 60 * 1000));
  if (diffDays === 6) return 'settimanale';
  const monthStart = new Date(sDate.getFullYear(), sDate.getMonth(), 1);
  const monthEnd = new Date(sDate.getFullYear(), sDate.getMonth() + 1, 0);
  if (start === formatIsoDate(monthStart) && end === formatIsoDate(monthEnd)) {
    return 'mensile';
  }
  return 'personalizzato';
}

function formatReportPeriodKindLabel(kind: ReportPeriodKind): string {
  switch (kind) {
    case 'giornaliero':
      return 'Giornaliero';
    case 'settimanale':
      return 'Settimanale';
    case 'mensile':
      return 'Mensile';
    default:
      return 'Personalizzato';
  }
}

function buildAutoReportTitle(start: string, end: string): string {
  const kind = detectReportPeriodKind(start, end);
  const label = formatReportPeriodKindLabel(kind);
  if (!start || !end) return `Report ${label}`;
  return start === end
    ? `Report ${label} (${formatDateIT(start)})`
    : `Report ${label} (${formatDateIT(start)} - ${formatDateIT(end)})`;
}

function openNativeDatePicker(e: React.MouseEvent<HTMLInputElement>): void {
  const input = e.currentTarget as HTMLInputElement & { showPicker?: () => void };
  if (typeof input.showPicker === 'function') {
    try {
      input.showPicker();
    } catch {
      // ignore when browser restricts programmatic showPicker
    }
  }
}

function formatShortWeekdayIT(dateIso: string): string {
  const d = new Date(`${dateIso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return '';
  const names = ['Dom', 'Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab'];
  return names[d.getDay()] || '';
}

const VALID_ADMIN_TABS: readonly AdminTab[] = [
  'settings',
  'overview',
  'employees',
  'terminals',
  'logs',
  'leaves',
  'reports',
  'modules',
  'audit',
  'trash',
];

function readSavedBackendTab(uid: string, companyId: string): AdminTab {
  if (typeof window === 'undefined' || !uid || !companyId) return 'overview';
  try {
    const raw = window.localStorage.getItem(
      `presenzaqr_backend_tab_${uid}_${companyId}`
    ) as AdminTab | null;
    if (raw && (VALID_ADMIN_TABS as readonly string[]).includes(raw)) {
      return raw;
    }
  } catch {
    // ignore storage errors
  }
  return 'overview';
}

export function SuperadminBackend({
  currentUserEmail,
  currentUserDisplayName,
  currentUserUid,
  company,
  companyTenant = null,
  isSuperadminAssistMode = false,
  onExitAssistMode,
  employees,
  terminals,
  logs,
  leaves,
  savedReports = [],
  onUpsertSavedReportLocal,
  onRemoveSavedReportLocal,
  onOpenLegalModal,
}: SuperadminBackendProps) {
  const activeCompanyId = companyTenant?.id || company.companyId || 'main';
  const [activeTab, setActiveTab] = useState<AdminTab>(() =>
    readSavedBackendTab(currentUserUid, activeCompanyId)
  );
  const [tabHistory, setTabHistory] = useState<AdminTab[]>([]);

  const companyAdminName = useMemo(
    () => resolveCompanyAdminFullName(companyTenant, employees, currentUserEmail),
    [companyTenant, employees, currentUserEmail]
  );

  const actorAdminName = useMemo(() => {
    if (isSuperadminAssistMode) {
      const cleanPropName = (currentUserDisplayName || '').trim();
      if (cleanPropName && !cleanPropName.includes('@')) return cleanPropName;
      const matchedEmp = employees.find(
        (e) => e.email.trim().toLowerCase() === currentUserEmail.trim().toLowerCase()
      );
      if (matchedEmp) {
        const empName = `${matchedEmp.firstName} ${matchedEmp.lastName}`.trim();
        if (empName) return empName;
      }
      return 'Superadmin Master';
    }
    return companyAdminName;
  }, [
    isSuperadminAssistMode,
    currentUserDisplayName,
    employees,
    currentUserEmail,
    companyAdminName,
  ]);

  const navigateToTab = (nextTab: AdminTab) => {
    if (nextTab === activeTab) return;
    setTabHistory((prev) => [...prev.slice(-19), activeTab]);
    setActiveTab(nextTab);
  };

  const handleGoBackTab = () => {
    setTabHistory((prev) => {
      if (prev.length === 0) {
        if (activeTab !== 'overview') {
          setActiveTab('overview');
        }
        return prev;
      }
      const previousTab = prev[prev.length - 1];
      setActiveTab(previousTab);
      return prev.slice(0, -1);
    });
  };

  useEffect(() => {
    setTabHistory([]);
    setActiveTab(readSavedBackendTab(currentUserUid, activeCompanyId));
  }, [currentUserUid, activeCompanyId]);

  useEffect(() => {
    if (typeof window === 'undefined' || !currentUserUid || !activeCompanyId) return;
    try {
      window.localStorage.setItem(
        `presenzaqr_backend_tab_${currentUserUid}_${activeCompanyId}`,
        activeTab
      );
    } catch {
      // ignore storage errors
    }
  }, [currentUserUid, activeCompanyId, activeTab]);

  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [banner, setBanner] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);
  const [termToDelete, setTermToDelete] = useState<Terminal | null>(null);
  const [deletingTerm, setDeletingTerm] = useState(false);
  const [togglingTerminalId, setTogglingTerminalId] = useState<string | null>(null);
  const monthBounds = useMemo(() => getMonthBounds(), []);
  const weekBounds = useMemo(() => getCurrentWeekBounds(), []);
  const todayIso = formatIsoDate(new Date());
  const last7DaysStartIso = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() - 6);
    return formatIsoDate(d);
  }, []);
  const lastYearSameDateIso = useMemo(() => {
    const d = new Date();
    d.setFullYear(d.getFullYear() - 1);
    return formatIsoDate(d);
  }, []);

  const [terminalCardFeedback, setTerminalCardFeedback] = useState<{
    id: string;
    kind: 'success' | 'error';
    text: string;
  } | null>(null);
  const [savingReport, setSavingReport] = useState(false);
  const [createReportModalOpen, setCreateReportModalOpen] = useState(false);
  const [modalReportStart, setModalReportStart] = useState(monthBounds.start);
  const [modalReportEnd, setModalReportEnd] = useState(monthBounds.end);
  const [modalReportTitle, setModalReportTitle] = useState('');
  const [modalReportTitleCustom, setModalReportTitleCustom] = useState(false);
  const [modalReportError, setModalReportError] = useState('');
  const [confirmTrashAction, setConfirmTrashAction] = useState<
    | { kind: 'log'; log: AttendanceLog }
    | { kind: 'report'; report: SavedReport }
    | { kind: 'delete_selected' }
    | { kind: 'empty_trash' }
    | null
  >(null);
  const [executingTrashAction, setExecutingTrashAction] = useState(false);
  const [selectedTrashLogIds, setSelectedTrashLogIds] = useState<string[]>([]);
  const [selectedTrashReportIds, setSelectedTrashReportIds] = useState<string[]>([]);

  // Filters
  const [empSearch, setEmpSearch] = useState('');
  const [reportStart, setReportStart] = useState(monthBounds.start);
  const [reportEnd, setReportEnd] = useState(monthBounds.end);
  const [logsFilterStart, setLogsFilterStart] = useState('');
  const [logsFilterEnd, setLogsFilterEnd] = useState('');
  const [logsFilterEmpId, setLogsFilterEmpId] = useState<string>('all');
  const [logsDraftStart, setLogsDraftStart] = useState('');
  const [logsDraftEnd, setLogsDraftEnd] = useState('');
  const [logsDraftEmpId, setLogsDraftEmpId] = useState<string>('all');
  const [logsPage, setLogsPage] = useState(1);
  const [reportEmpId, setReportEmpId] = useState<string>('all');
  const [reportDept, setReportDept] = useState<string>('all');
  const [reportTerminalId, setReportTerminalId] = useState<string>('all');
  const [exportPunchesOnly, setExportPunchesOnly] = useState<boolean>(false);
  const [punchExportEmployeeId, setPunchExportEmployeeId] = useState<string>('all');
  const [historyFilterStart, setHistoryFilterStart] = useState<string>(last7DaysStartIso);
  const [historyFilterEnd, setHistoryFilterEnd] = useState<string>(todayIso);
  const [historyFilterDept, setHistoryFilterDept] = useState<string>('all');
  const [historyDraftStart, setHistoryDraftStart] = useState<string>(last7DaysStartIso);
  const [historyDraftEnd, setHistoryDraftEnd] = useState<string>(todayIso);
  const [historyDraftDept, setHistoryDraftDept] = useState<string>('all');
  const [historyShowAll, setHistoryShowAll] = useState<boolean>(false);
  const [leaveFilterEmpId, setLeaveFilterEmpId] = useState<string>('all');
  const [selectedLeaveIds, setSelectedLeaveIds] = useState<string[]>([]);
  const [confirmLeaveDelete, setConfirmLeaveDelete] = useState<
    | { kind: 'single'; req: LeaveRequest }
    | { kind: 'selected'; ids: string[] }
    | null
  >(null);
  const [deletingLeaves, setDeletingLeaves] = useState(false);

  // Live TOTP display state per terminal
  const [totpByTerminal, setTotpByTerminal] = useState<
    Record<string, { code: string; remainingSeconds: number }>
  >({});
  const [kioskTerminal, setKioskTerminal] = useState<Terminal | null>(null);
  const [resolvingLogKey, setResolvingLogKey] = useState<string | null>(null);

  // Employee modal state
  const [empModalOpen, setEmpModalOpen] = useState(false);
  const [editingEmp, setEditingEmp] = useState<Employee | null>(null);
  const [viewingEmp, setViewingEmp] = useState<Employee | null>(null);
  const [empForm, setEmpForm] = useState({
    email: '',
    firstName: '',
    lastName: '',
    badgeCode: '',
    department: 'Generale',
    role: 'employee' as UserRole,
    status: 'active' as EmployeeStatus,
    street: '',
    streetNumber: '',
    postalCode: '',
    city: '',
    province: '',
    personalEmail: '',
    mobile: '',
    contractType: 'indeterminato' as ContractType,
    ccnlLevel: 'CCNL Pubblici Esercizi / Ristorazione - 4° Livello',
    weeklyHours: String(company.defaultWeeklyHours || 40),
    workDaysPerWeek: '5',
    restDays: [6, 0] as number[],
    variableRestDays: false,
    inpsPosition: '',
    inailPosition: '',
    seniorityIncrements: '0',
    nextIncrementDate: '',
    qualification: 'Operaio / Addetto',
    jobTitle: 'Addetto Sala / Cucina',
    hireDate: todayIso,
    contractEndDate: '',
    annualVacationDays: String(company.defaultAnnualVacationDays || 26),
    annualPermitHours: String(company.defaultAnnualPermitHours || 104),
    initialVacationHours: '0',
    initialPermitHours: '0',
    totpSeed: '',
    mustChangePassword: true,
  });
  const [createAuthWithTempPass, setCreateAuthWithTempPass] = useState(true);
  const [tempPassword, setTempPassword] = useState('');
  const [showTempPassword, setShowTempPassword] = useState(true);
  const [empModalError, setEmpModalError] = useState('');
  const [empModalNotice, setEmpModalNotice] = useState('');
  const [resetPasswordEmp, setResetPasswordEmp] = useState<Employee | null>(null);
  const [resetMustChangePassword, setResetMustChangePassword] = useState(false);
  const [savingResetModal, setSavingResetModal] = useState(false);
  const [sendingResetModalEmail, setSendingResetModalEmail] = useState(false);
  const [resetModalError, setResetModalError] = useState('');
  const [resetModalNotice, setResetModalNotice] = useState('');
  const [resetUnauthorizedDomain, setResetUnauthorizedDomain] = useState(false);
  const [copiedResetHost, setCopiedResetHost] = useState(false);
  const [provisionedCreds, setProvisionedCreds] = useState<{
    employeeName: string;
    email: string;
    tempPassword: string;
    verificationEmailSent: boolean;
    alreadyExisted: boolean;
  } | null>(null);
  const [copiedProvisionedCreds, setCopiedProvisionedCreds] = useState(false);
  const [savingEmp, setSavingEmp] = useState(false);
  const [empToDelete, setEmpToDelete] = useState<Employee | null>(null);
  const [deletingEmp, setDeletingEmp] = useState(false);
  const [suspendingEmpId, setSuspendingEmpId] = useState<string | null>(null);

  // Terminal modal state
  const [termModalOpen, setTermModalOpen] = useState(false);
  const [editingTerm, setEditingTerm] = useState<Terminal | null>(null);
  const [termName, setTermName] = useState('');
  const [termLocation, setTermLocation] = useState('');
  const [termGeoEnabled, setTermGeoEnabled] = useState(true);
  const [termLat, setTermLat] = useState('');
  const [termLng, setTermLng] = useState('');
  const [termRadius, setTermRadius] = useState(String(DEFAULT_GEOFENCE_METERS));
  const [termGeoLoading, setTermGeoLoading] = useState(false);
  const [termGeoError, setTermGeoError] = useState('');
  const [savingTerm, setSavingTerm] = useState(false);

  // Manual attendance log & forgotten exit closure modal state
  const [manualLogOpen, setManualLogOpen] = useState(false);
  const [manualLogMode, setManualLogMode] = useState<'shift' | 'single'>('shift');
  const [manualShiftForm, setManualShiftForm] = useState({
    employeeId: '',
    terminalId: '',
    startDate: todayIso,
    endDate: todayIso,
    inTime1: '09:00',
    outTime1: '13:00',
    hasSecondShift: false,
    inTime2: '15:00',
    outTime2: '19:00',
    note: 'Inserimento manuale amministrazione',
  });
  const [manualLogForm, setManualLogForm] = useState({
    employeeId: '',
    terminalId: '',
    type: 'IN' as PunchType,
    date: todayIso,
    time: '09:00',
    note: 'Inserimento manuale amministrazione',
    forgottenExit: false,
  });
  const [manualLogError, setManualLogError] = useState('');
  const [savingManualLog, setSavingManualLog] = useState(false);

  // Edit Attendance Log modal state (Admin / Superadmin correction)
  const [editLogModalOpen, setEditLogModalOpen] = useState(false);
  const [editingLog, setEditingLog] = useState<AttendanceLog | null>(null);
  const [editLogForm, setEditLogForm] = useState({
    employeeId: '',
    type: 'IN' as PunchType,
    date: todayIso,
    time: '09:00',
    terminalId: '',
    note: '',
    validationStatus: 'approved' as ValidationStatus,
  });
  const [editLogError, setEditLogError] = useState('');
  const [savingEditLog, setSavingEditLog] = useState(false);

  // Direct Admin Leave entry modal
  const [leaveModalOpen, setLeaveModalOpen] = useState(false);
  const [adminLeaveForm, setAdminLeaveForm] = useState({
    employeeId: '',
    type: 'malattia' as LeaveType,
    startDate: todayIso,
    endDate: todayIso,
    hours: '8',
    protocolCode: '',
    notes: '',
    linkedLogIds: [] as string[],
  });
  const [adminPermitTimeFrom, setAdminPermitTimeFrom] = useState('');
  const [adminPermitTimeTo, setAdminPermitTimeTo] = useState('');
  const [savingAdminLeave, setSavingAdminLeave] = useState(false);

  const buildSettingsFormState = () => {
    const hasLegalFlag = Boolean(
      companyTenant?.hasDifferentLegalAddress ||
        companyTenant?.legalStreet ||
        companyTenant?.legalCity ||
        companyTenant?.legalPostalCode
    );
    return {
      ragioneSociale:
        companyTenant?.ragioneSociale ||
        company.ragioneSociale ||
        companyTenant?.companyName ||
        company.companyName ||
        '',
      companyName: companyTenant?.companyName || company.companyName || '',
      vatNumber: companyTenant?.vatNumber ?? company.vatNumber ?? '',
      pecEmail: companyTenant?.pecEmail ?? company.pecEmail ?? '',
      sdiCode: companyTenant?.sdiCode ?? company.sdiCode ?? '',
      street: companyTenant?.street ?? company.street ?? '',
      streetNumber: companyTenant?.streetNumber ?? '',
      postalCode: companyTenant?.postalCode ?? company.postalCode ?? '',
      city: companyTenant?.city ?? company.city ?? '',
      province: companyTenant?.province ?? company.province ?? '',
      phone: companyTenant?.phone ?? '',
      mobile: companyTenant?.mobile ?? '',
      contactEmail: companyTenant?.contactEmail ?? '',
      hasDifferentLegalAddress: hasLegalFlag,
      legalStreet: companyTenant?.legalStreet ?? '',
      legalStreetNumber: companyTenant?.legalStreetNumber ?? '',
      legalCity: companyTenant?.legalCity ?? '',
      legalProvince: companyTenant?.legalProvince ?? '',
      legalPostalCode: companyTenant?.legalPostalCode ?? '',
      legalPhone: companyTenant?.legalPhone ?? '',
      legalMobile: companyTenant?.legalMobile ?? '',
      legalContactEmail: companyTenant?.legalContactEmail ?? '',
      latePenaltyEnabled: Boolean(
        companyTenant?.latePenaltyEnabled ?? company.latePenaltyEnabled
      ),
      latePenaltyMinutes: ((companyTenant?.latePenaltyMinutes ?? company.latePenaltyMinutes) === 30
        ? 30
        : 15) as 15 | 30,
      workStartTime: companyTenant?.workStartTime || company.workStartTime || '09:00',
      dynamicQrReaderEnabled: Boolean(
        companyTenant?.dynamicQrReaderEnabled ?? company.dynamicQrReaderEnabled
      ),
      totpCheckEnabled: Boolean(
        companyTenant?.totpCheckEnabled ?? company.totpCheckEnabled ?? false
      ),
      gpsRandomCodeEnabled: Boolean(
        companyTenant?.gpsRandomCodeEnabled ?? company.gpsRandomCodeEnabled ?? true
      ),
      leaveRequestsEnabled: Boolean(
        companyTenant?.leaveRequestsEnabled ?? company.leaveRequestsEnabled ?? true
      ),
      leavePermitMode: ((companyTenant?.leavePermitMode ?? company.leavePermitMode) ===
      'hourly_or_range'
        ? 'hourly_or_range'
        : 'hours_only') as LeavePermitMode,
      leaveVacationMode: ((companyTenant?.leaveVacationMode ?? company.leaveVacationMode) ===
      'hours_free'
        ? 'hours_free'
        : 'days_to_hours') as LeaveVacationMode,
      leavePermitStepHours: ([0.25, 0.5, 1].includes(
        Number(companyTenant?.leavePermitStepHours ?? company.leavePermitStepHours)
      )
        ? Number(companyTenant?.leavePermitStepHours ?? company.leavePermitStepHours)
        : 0.5) as LeavePermitStepHours,
      leaveAutoExcludeRestDays: Boolean(
        companyTenant?.leaveAutoExcludeRestDays ?? company.leaveAutoExcludeRestDays ?? true
      ),
      closureFullDays: Array.isArray(companyTenant?.closureFullDays ?? company.closureFullDays)
        ? [...(companyTenant?.closureFullDays ?? company.closureFullDays ?? [])]
        : [],
      closureHalfDays: Array.isArray(companyTenant?.closureHalfDays ?? company.closureHalfDays)
        ? [...(companyTenant?.closureHalfDays ?? company.closureHalfDays ?? [])]
        : [],
    };
  };

  const activeLeavePermitMode: LeavePermitMode =
    (companyTenant?.leavePermitMode ?? company.leavePermitMode) === 'hourly_or_range'
      ? 'hourly_or_range'
      : 'hours_only';
  const activeLeaveVacationMode: LeaveVacationMode =
    (companyTenant?.leaveVacationMode ?? company.leaveVacationMode) === 'hours_free'
      ? 'hours_free'
      : 'days_to_hours';
  const activeLeavePermitStep: LeavePermitStepHours = [0.25, 0.5, 1].includes(
    Number(companyTenant?.leavePermitStepHours ?? company.leavePermitStepHours)
  )
    ? (Number(
        companyTenant?.leavePermitStepHours ?? company.leavePermitStepHours
      ) as LeavePermitStepHours)
    : 0.5;
  const activeLeaveAutoExcludeRest = Boolean(
    companyTenant?.leaveAutoExcludeRestDays ?? company.leaveAutoExcludeRestDays ?? true
  );
  const isLeaveRequestsVisibleInBackend =
    (companyTenant?.leaveRequestsVisibleInBackend ?? company.leaveRequestsVisibleInBackend) !== false;
  const isGpsRandomCodeVisibleInBackend =
    (companyTenant?.gpsRandomCodeVisibleInBackend ?? company.gpsRandomCodeVisibleInBackend) !== false;
  const isTotpCheckVisibleInBackend =
    (companyTenant?.totpCheckVisibleInBackend ?? company.totpCheckVisibleInBackend) !== false;
  const isDynamicQrReaderVisibleInBackend =
    (companyTenant?.dynamicQrReaderVisibleInBackend ?? company.dynamicQrReaderVisibleInBackend) !== false;
  const isLatePenaltyVisibleInBackend =
    (companyTenant?.latePenaltyVisibleInBackend ?? company.latePenaltyVisibleInBackend) !== false;
  const anyModuleVisibleInBackend =
    isLeaveRequestsVisibleInBackend ||
    isGpsRandomCodeVisibleInBackend ||
    isTotpCheckVisibleInBackend ||
    isDynamicQrReaderVisibleInBackend ||
    isLatePenaltyVisibleInBackend;

  const computeEmployeeDailyHours = (emp?: Employee | null): number =>
    emp ? emp.weeklyHours / Math.max(1, emp.workDaysPerWeek) : 8;

  const snapHoursToStep = (val: number, step: number): number => {
    if (!Number.isFinite(val) || val <= 0) return 0;
    const rounded = Math.round(val / step) * step;
    return Number(Math.max(step, rounded).toFixed(2));
  };

  const calcPermitHoursFromTimes = (
    fromTime: string,
    toTime: string,
    step: number
  ): number | null => {
    if (
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(fromTime) ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(toTime)
    ) {
      return null;
    }
    const [fh, fm] = fromTime.split(':').map(Number);
    const [th, tm] = toTime.split(':').map(Number);
    const diffMin = th * 60 + tm - (fh * 60 + fm);
    if (diffMin <= 0) return null;
    return snapHoursToStep(diffMin / 60, step);
  };

  // Company settings & QR branding form
  const [settingsForm, setSettingsForm] = useState(buildSettingsFormState);
  const [savingSettings, setSavingSettings] = useState(false);
  const savingSettingsRef = useRef(false);

  const [qrBrandForm, setQrBrandForm] = useState({
    companyName: company.companyName,
    logoDataUrl: company.logoDataUrl || '',
    qrTagline:
      company.qrTagline ||
      'Unico QR per tutti i dipendenti · Entrata e Uscita automatiche',
    qrTheme: (company.qrTheme || 'bauhaus') as QrTheme,
    qrCenterLogo: company.qrCenterLogo ?? true,
  });
  const [savingQrBrand, setSavingQrBrand] = useState(false);
  const [logoUploadError, setLogoUploadError] = useState('');

  useEffect(() => {
    if (!savingSettingsRef.current) {
      setSettingsForm(buildSettingsFormState());
    }
    setQrBrandForm({
      companyName: company.companyName,
      logoDataUrl: company.logoDataUrl || '',
      qrTagline:
        company.qrTagline ||
        'Unico QR per tutti i dipendenti · Entrata e Uscita automatiche',
      qrTheme: (company.qrTheme || 'bauhaus') as QrTheme,
      qrCenterLogo: company.qrCenterLogo ?? true,
    });
  }, [company, companyTenant]);

  useEffect(() => {
    void syncServerTime();
    let cancelled = false;
    const refreshTotps = async () => {
      if (terminals.length === 0) return;
      const now = getAnchoredNow().anchoredNowMs;
      const entries = await Promise.all(
        terminals.map(async (t) => {
          const res = await generateTotpCode(resolveTerminalTotpSeed(t), now);
          return [t.id, { code: res.code, remainingSeconds: res.remainingSeconds }] as const;
        })
      );
      if (!cancelled) {
        setTotpByTerminal(Object.fromEntries(entries));
      }
    };
    void refreshTotps();
    const timer = setInterval(() => {
      void refreshTotps();
    }, 1000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [terminals]);

  const employeesById = useMemo(
    () => new Map(employees.map((e) => [e.id, e])),
    [employees]
  );

  const departments = useMemo(() => {
    const set = new Set<string>();
    employees.forEach((e) => {
      if (e.department) set.add(e.department);
    });
    return Array.from(set).sort();
  }, [employees]);

  const activeLogs = useMemo(
    () => logs.filter((l) => !l.isDeleted),
    [logs]
  );

  const trashedLogs = useMemo(
    () =>
      logs
        .filter((l) => Boolean(l.isDeleted))
        .sort((a, b) => (b.deletedAtMs || b.timestampMs) - (a.deletedAtMs || a.timestampMs)),
    [logs]
  );

  const activeReports = useMemo(
    () => savedReports.filter((r) => !r.isDeleted),
    [savedReports]
  );

  const trashedReports = useMemo(
    () =>
      savedReports
        .filter((r) => Boolean(r.isDeleted))
        .sort((a, b) => (b.deletedAtMs || 0) - (a.deletedAtMs || 0)),
    [savedReports]
  );

  const totalTrashCount = trashedLogs.length + trashedReports.length;

  const validSelectedTrashLogIds = useMemo(
    () => selectedTrashLogIds.filter((id) => trashedLogs.some((l) => l.id === id)),
    [selectedTrashLogIds, trashedLogs]
  );

  const validSelectedTrashReportIds = useMemo(
    () => selectedTrashReportIds.filter((id) => trashedReports.some((r) => r.id === id)),
    [selectedTrashReportIds, trashedReports]
  );

  const selectedTrashCount =
    validSelectedTrashLogIds.length + validSelectedTrashReportIds.length;

  const latePenaltyConfig = useMemo<LatePenaltyConfig | undefined>(
    () =>
      company.latePenaltyEnabled
        ? {
            enabled: true,
            penaltyMinutes: company.latePenaltyMinutes === 30 ? 30 : 15,
            workStartTime: company.workStartTime || '09:00',
          }
        : undefined,
    [
      company.latePenaltyEnabled,
      company.latePenaltyMinutes,
      company.workStartTime,
    ]
  );

  const allSessions = useMemo(
    () => buildWorkSessions(activeLogs, employeesById, Date.now(), latePenaltyConfig),
    [activeLogs, employeesById, latePenaltyConfig]
  );

  const currentlyClockedIn = useMemo(
    () => allSessions.filter((s) => s.isOpen && s.date === todayIso),
    [allSessions, todayIso]
  );

  const pastOpenShifts = useMemo(
    () => allSessions.filter((s) => s.isOpen && s.date < todayIso),
    [allSessions, todayIso]
  );

  const groupSessionsByDateAndEmployee = (
    sessionsList: typeof allSessions
  ) => {
    const map = new Map<
      string,
      {
        key: string;
        date: string;
        employeeId: string;
        employeeName: string;
        department: string;
        shifts: Array<{
          id: string;
          inTimeMs: number;
          outTimeMs: number | null;
          isOpen: boolean;
          inTerminal: string;
          inTerminalId?: string;
          inLogId?: string;
          workedMinutes: number;
          label: string;
        }>;
        totalMinutes: number;
        openShift: (typeof allSessions)[number] | null;
        terminalsLabel: string;
      }
    >();

    const sorted = [...sessionsList].sort(
      (a, b) =>
        b.date.localeCompare(a.date) ||
        a.employeeName.localeCompare(b.employeeName, 'it') ||
        a.inTimeMs - b.inTimeMs
    );

    for (const s of sorted) {
      const key = `${s.date}::${s.employeeId}`;
      let entry = map.get(key);
      if (!entry) {
        entry = {
          key,
          date: s.date,
          employeeId: s.employeeId,
          employeeName: s.employeeName,
          department: s.department,
          shifts: [],
          totalMinutes: 0,
          openShift: null,
          terminalsLabel: '',
        };
        map.set(key, entry);
      }
      const inLabel = formatTimeIT(s.inTimeMs);
      const outLabel = s.isOpen
        ? 'In corso'
        : s.outTimeMs
          ? `${formatTimeIT(s.outTimeMs)}${
              formatIsoDate(new Date(s.outTimeMs)) !== s.date ? ' (+1g)' : ''
            }`
          : '-';
      entry.shifts.push({
        id: s.id,
        inTimeMs: s.inTimeMs,
        outTimeMs: s.outTimeMs ?? null,
        isOpen: s.isOpen,
        inTerminal: s.inTerminal,
        inTerminalId: s.inTerminalId,
        inLogId: s.inLogId,
        workedMinutes: s.workedMinutes,
        label: `${inLabel} – ${outLabel}`,
      });
      entry.totalMinutes += s.workedMinutes;
      if (s.isOpen && !entry.openShift) {
        entry.openShift = s;
      }
    }

    const result = Array.from(map.values());
    for (const item of result) {
      item.terminalsLabel = Array.from(
        new Set(item.shifts.map((sh) => sh.inTerminal).filter(Boolean))
      ).join(', ');
    }
    return result;
  };

  const todayWorkRecords = useMemo(() => {
    const todaySessions = allSessions.filter((s) => s.date === todayIso);
    return groupSessionsByDateAndEmployee(todaySessions).sort((a, b) =>
      a.employeeName.localeCompare(b.employeeName, 'it')
    );
  }, [allSessions, todayIso]);

  const historyRecordsData = useMemo(() => {
    const start = historyFilterStart || historyFilterEnd || todayIso;
    const rawEnd = historyFilterEnd || historyFilterStart || todayIso;
    const end = rawEnd >= start ? rawEnd : start;
    const filtered = allSessions.filter(
      (s) =>
        s.date >= start &&
        s.date <= end &&
        (historyFilterDept === 'all' || s.department === historyFilterDept)
    );
    const records = groupSessionsByDateAndEmployee(filtered);
    const peopleCountByDate = new Map<string, number>();
    const uniqueEmployees = new Set<string>();
    let totalMinutes = 0;
    let totalShifts = 0;
    for (const rec of records) {
      peopleCountByDate.set(rec.date, (peopleCountByDate.get(rec.date) || 0) + 1);
      uniqueEmployees.add(rec.employeeId);
      totalMinutes += rec.totalMinutes;
      totalShifts += rec.shifts.length;
    }
    return {
      start,
      end,
      records,
      peopleCountByDate,
      uniqueEmployeesCount: uniqueEmployees.size,
      uniqueDatesCount: peopleCountByDate.size,
      totalMinutes,
      totalShifts,
    };
  }, [allSessions, historyFilterStart, historyFilterEnd, historyFilterDept, todayIso]);

  const openSessionByEmployeeId = useMemo(() => {
    const map = new Map<string, (typeof allSessions)[number]>();
    for (const s of allSessions) {
      if (s.isOpen && !map.has(s.employeeId)) {
        map.set(s.employeeId, s);
      }
    }
    return map;
  }, [allSessions]);

  const sortedCompanyEmployees = useMemo(
    () =>
      [...employees].sort((a, b) =>
        `${a.lastName} ${a.firstName}`.localeCompare(
          `${b.lastName} ${b.firstName}`,
          'it'
        )
      ),
    [employees]
  );

  const validPunchExportEmployeeId =
    punchExportEmployeeId === 'all' ||
    sortedCompanyEmployees.some((e) => e.id === punchExportEmployeeId)
      ? punchExportEmployeeId
      : 'all';

  const pendingEmployees = useMemo(
    () => employees.filter((e) => e.status === 'pending'),
    [employees]
  );

  const pendingLeaves = useMemo(
    () => leaves.filter((l) => l.status === 'pending'),
    [leaves]
  );

  const filteredEmployees = useMemo(() => {
    const q = empSearch.trim().toLowerCase();
    if (!q) return employees;
    return employees.filter(
      (e) =>
        `${e.firstName} ${e.lastName}`.toLowerCase().includes(q) ||
        e.email.toLowerCase().includes(q) ||
        e.badgeCode.toLowerCase().includes(q) ||
        e.department.toLowerCase().includes(q)
    );
  }, [employees, empSearch]);

  // Report computations
  const reportEmployees = useMemo(() => {
    return employees.filter((e) => {
      if (reportEmpId !== 'all' && e.id !== reportEmpId) return false;
      if (reportDept !== 'all' && e.department !== reportDept) return false;
      return true;
    });
  }, [employees, reportEmpId, reportDept]);

  const reportEmpIds = useMemo(
    () => new Set(reportEmployees.map((e) => e.id)),
    [reportEmployees]
  );

  const buildReportBundleForRange = (startDate: string, endDate: string) => {
    const safeEnd = endDate >= startDate ? endDate : startDate;
    const summaries = reportEmployees.map((emp) =>
      computeEmployeeSummary(
        emp,
        activeLogs,
        leaves,
        startDate,
        safeEnd,
        latePenaltyConfig,
        company
      )
    );
    const sessions = allSessions.filter(
      (s) =>
        reportEmpIds.has(s.employeeId) &&
        s.date >= startDate &&
        s.date <= safeEnd &&
        (reportTerminalId === 'all' ||
          s.inTerminalId === reportTerminalId ||
          s.outTerminalId === reportTerminalId)
    );
    const scopedLeaves = leaves.filter(
      (l) =>
        reportEmpIds.has(l.employeeId) &&
        l.endDate >= startDate &&
        l.startDate <= safeEnd
    );
    const payrollRows = buildDailyTimesheetRows(
      reportEmployees,
      activeLogs,
      leaves,
      startDate,
      safeEnd,
      reportTerminalId,
      Date.now(),
      latePenaltyConfig,
      company
    );
    const cleanPayrollRows = getCleanPayrollRows(payrollRows);
    const unresolvedAnomalies = payrollRows.filter((r) => !r.isClean);
    return {
      startDate,
      endDate: safeEnd,
      summaries,
      sessions,
      leaves: scopedLeaves,
      payrollRows,
      cleanPayrollRows,
      unresolvedAnomalies,
    };
  };

  const reportBundle = useMemo(
    () => buildReportBundleForRange(reportStart, reportEnd),
    [
      reportEmployees,
      reportEmpIds,
      activeLogs,
      leaves,
      allSessions,
      reportStart,
      reportEnd,
      reportTerminalId,
      latePenaltyConfig,
      company,
    ]
  );

  const reportSummaries = reportBundle.summaries;
  const reportSessions = reportBundle.sessions;
  const reportLeaves = reportBundle.leaves;
  const reportPayrollRows = reportBundle.payrollRows;
  const cleanReportPayrollRows = reportBundle.cleanPayrollRows;
  const unresolvedReportAnomalies = reportBundle.unresolvedAnomalies;

  const modalReportBundle = useMemo(() => {
    if (!createReportModalOpen) return null;
    const safeStart = modalReportStart || todayIso;
    const safeEnd = modalReportEnd && modalReportEnd >= safeStart ? modalReportEnd : safeStart;
    return buildReportBundleForRange(safeStart, safeEnd);
  }, [
    createReportModalOpen,
    modalReportStart,
    modalReportEnd,
    todayIso,
    reportEmployees,
    reportEmpIds,
    activeLogs,
    leaves,
    allSessions,
    reportTerminalId,
    latePenaltyConfig,
    company,
  ]);

  const currentMonthAnomalies = useMemo(() => {
    const endBound = todayIso < monthBounds.end ? todayIso : monthBounds.end;
    const rows = buildDailyTimesheetRows(
      employees,
      activeLogs,
      leaves,
      monthBounds.start,
      endBound,
      'all',
      Date.now(),
      latePenaltyConfig,
      company
    );
    return rows.filter((r) => !r.isClean);
  }, [employees, activeLogs, leaves, monthBounds, todayIso, latePenaltyConfig, company]);

  const sessionByLogId = useMemo(() => {
    const map = new Map<
      string,
      { status: DailyPayrollRow['validationStatus']; reasons: string[] }
    >();
    for (const s of allSessions) {
      if (s.inLogId) {
        map.set(s.inLogId, { status: s.validationStatus, reasons: s.anomalyReasons });
      }
      if (s.outLogId) {
        map.set(s.outLogId, { status: s.validationStatus, reasons: s.anomalyReasons });
      }
    }
    return map;
  }, [allSessions]);

  // Handlers
  const openCreateEmployee = () => {
    setEditingEmp(null);
    setEmpModalError('');
    setEmpModalNotice('');
    setCreateAuthWithTempPass(true);
    setTempPassword(generateTemporaryPassword());
    setShowTempPassword(true);
    setEmpForm({
      email: '',
      firstName: '',
      lastName: '',
      badgeCode: `EMP-${String(employees.length + 1).padStart(3, '0')}`,
      department: 'Ristorazione',
      role: 'employee',
      status: 'active',
      street: '',
      streetNumber: '',
      postalCode: '',
      city: '',
      province: '',
      personalEmail: '',
      mobile: '',
      contractType: 'indeterminato',
      ccnlLevel: 'CCNL Pubblici Esercizi / Ristorazione - 4° Livello',
      weeklyHours: String(company.defaultWeeklyHours || 40),
      workDaysPerWeek: '5',
      restDays: [6, 0],
      variableRestDays: true,
      inpsPosition: '',
      inailPosition: '',
      seniorityIncrements: '0',
      nextIncrementDate: '',
      qualification: 'Operaio / Addetto',
      jobTitle: 'Addetto Sala / Cucina',
      hireDate: todayIso,
      contractEndDate: '',
      annualVacationDays: String(company.defaultAnnualVacationDays || 26),
      annualPermitHours: String(company.defaultAnnualPermitHours || 104),
      initialVacationHours: '0',
      initialPermitHours: '0',
      totpSeed: '',
      mustChangePassword: true,
    });
    setEmpModalOpen(true);
  };

  const openEditEmployee = (emp: Employee) => {
    setEditingEmp(emp);
    setEmpModalError('');
    setEmpModalNotice('');
    setCreateAuthWithTempPass(false);
    setTempPassword('');
    setEmpForm({
      email: emp.email,
      firstName: emp.firstName,
      lastName: emp.lastName,
      badgeCode: emp.badgeCode,
      department: emp.department,
      role: emp.role,
      status: emp.status,
      street: emp.street || '',
      streetNumber: emp.streetNumber || '',
      postalCode: emp.postalCode || '',
      city: emp.city || '',
      province: emp.province || '',
      personalEmail: emp.personalEmail || '',
      mobile: emp.mobile || '',
      contractType: emp.contractType,
      ccnlLevel: emp.ccnlLevel,
      weeklyHours: String(emp.weeklyHours),
      workDaysPerWeek: String(emp.workDaysPerWeek),
      restDays: Array.isArray(emp.restDays) && emp.restDays.length > 0
        ? emp.restDays
        : getDefaultRestDays(emp.workDaysPerWeek),
      variableRestDays: Boolean(emp.variableRestDays),
      inpsPosition: emp.inpsPosition || '',
      inailPosition: emp.inailPosition || '',
      seniorityIncrements: String(emp.seniorityIncrements ?? 0),
      nextIncrementDate: emp.nextIncrementDate || '',
      qualification: emp.qualification || 'Operaio / Addetto',
      jobTitle: emp.jobTitle || 'Addetto Sala / Cucina',
      hireDate: emp.hireDate,
      contractEndDate: emp.contractEndDate || '',
      annualVacationDays: String(emp.annualVacationDays),
      annualPermitHours: String(emp.annualPermitHours),
      initialVacationHours: String(emp.initialVacationHours),
      initialPermitHours: String(emp.initialPermitHours),
      totpSeed: emp.totpSeed || '',
      mustChangePassword: Boolean(emp.mustChangePassword),
    });
    setEmpModalOpen(true);
  };

  const openResetPasswordModal = (emp: Employee) => {
    setResetPasswordEmp(emp);
    setResetMustChangePassword(Boolean(emp.mustChangePassword));
    setResetModalError('');
    setResetModalNotice('');
    setResetUnauthorizedDomain(false);
    setCopiedResetHost(false);
  };

  const handleSaveResetPasswordFlag = async () => {
    if (!resetPasswordEmp) return;
    setSavingResetModal(true);
    setResetModalError('');
    setResetModalNotice('');
    try {
      await updateDoc(doc(db, 'employees', resetPasswordEmp.id), {
        mustChangePassword: resetMustChangePassword,
        updatedAt: serverTimestamp(),
      });
      setResetPasswordEmp((prev) =>
        prev ? { ...prev, mustChangePassword: resetMustChangePassword } : prev
      );
      void recordAuditLog({
        action: 'EMPLOYEE_PASSWORD_POLICY_UPDATED',
        severity: 'INFO',
        resource: `employees/${resetPasswordEmp.id}`,
        details: `Aggiornato obbligo cambio password al prossimo accesso (${resetMustChangePassword ? 'attivo' : 'disattivato'}) per ${resetPasswordEmp.email}`,
        actorRole: isSuperadminAssistMode ? 'SUPERADMIN' : 'ADMIN',
        companyId: activeCompanyId,
      });
      setResetModalNotice(
        resetMustChangePassword
          ? 'Impostazione salvata: al prossimo accesso in app verrà chiesto al dipendente di scegliere una nuova password.'
          : 'Impostazione salvata: nessun cambio password forzato al prossimo accesso.'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setResetModalError(`Impossibile aggiornare l’impostazione: ${msg}`);
    } finally {
      setSavingResetModal(false);
    }
  };

  const handleSendEmployeeResetEmail = async () => {
    if (!resetPasswordEmp) return;
    const cleanEmail = resetPasswordEmp.email.trim().toLowerCase();
    if (!cleanEmail) {
      setResetModalError('Indirizzo email dipendente non valido.');
      return;
    }
    setSendingResetModalEmail(true);
    setResetModalError('');
    setResetModalNotice('');
    setResetUnauthorizedDomain(false);
    try {
      const res = await sendPasswordResetWithReturn(cleanEmail, '/');
      void recordAuditLog({
        action: 'EMPLOYEE_PASSWORD_RESET_SENT',
        severity: 'INFO',
        resource: `employees/${resetPasswordEmp.id}`,
        details: `Inviata email reset password al dipendente (${cleanEmail})`,
        actorRole: isSuperadminAssistMode ? 'SUPERADMIN' : 'ADMIN',
        companyId: activeCompanyId,
        actorDisplayName: actorAdminName,
      });
      if (res.unauthorizedContinueDomain) {
        setResetUnauthorizedDomain(true);
      }
      setResetModalNotice(
        res.usedContinueUrl
          ? `Email di reset password inviata a ${cleanEmail}! Dopo la conferma, il link "Continua" riporterà subito il dipendente su PresenzeQR (controlla anche Spam).`
          : `Email di reset password inviata a ${cleanEmail}. Per riaprire subito PresenzeQR dopo il reset da questo dominio, autorizza l’hostname indicato qui sotto in Firebase Auth.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setResetModalError(`Impossibile inviare l’email di reset: ${msg}`);
    } finally {
      setSendingResetModalEmail(false);
    }
  };

  const handleCopyProvisionedCreds = async () => {
    if (!provisionedCreds) return;
    const appUrl = typeof window !== 'undefined' ? window.location.origin : '';
    const text = `Accesso App PresenzeQR\nDipendente: ${provisionedCreds.employeeName}\nLink App (unico per tutti i browser, Android, iPhone e iPad): ${appUrl}\nEmail: ${provisionedCreds.email}\nPassword provvisoria: ${provisionedCreds.tempPassword}\nAl primo accesso ti verrà chiesto di confermare l'email e impostare la tua password personale.`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedProvisionedCreds(true);
      window.setTimeout(() => setCopiedProvisionedCreds(false), 2500);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleSaveEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    setEmpModalError('');
    setEmpModalNotice('');
    const cleanBadge = empForm.badgeCode
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '-');
    if (!cleanBadge) {
      setEmpModalError('Codice matricola non valido.');
      return;
    }

    const cleanEmail = empForm.email.trim().toLowerCase().slice(0, 150);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setEmpModalError('Inserisci un indirizzo email valido.');
      return;
    }

    if (!editingEmp && createAuthWithTempPass) {
      const policy = evaluatePasswordPolicy(tempPassword);
      if (!policy.isValid) {
        setEmpModalError(`Password provvisoria non valida: ${PASSWORD_POLICY_ERROR}`);
        return;
      }
    }

    setSavingEmp(true);
    setBanner(null);

    let resolvedUid = editingEmp ? editingEmp.uid : '';
    let provisionOutcome:
      | { status: 'created'; uid: string; verificationEmailSent: boolean }
      | { status: 'already_exists' }
      | null = null;

    if (!editingEmp && createAuthWithTempPass) {
      try {
        provisionOutcome = await provisionEmployeeAuthAccount(
          cleanEmail,
          tempPassword,
          `${empForm.firstName.trim()} ${empForm.lastName.trim()}`
        );
        if (provisionOutcome.status === 'created') {
          resolvedUid = provisionOutcome.uid;
        }
      } catch (authErr) {
        const code =
          typeof authErr === 'object' && authErr && 'code' in authErr
            ? String((authErr as { code?: unknown }).code)
            : '';
        let readable =
          authErr instanceof Error
            ? authErr.message
            : 'Errore nella creazione dell’account di accesso.';
        if (code === 'auth/invalid-email') readable = 'Indirizzo email non valido.';
        else if (code === 'auth/weak-password') readable = PASSWORD_POLICY_ERROR;
        else if (code === 'auth/operation-not-allowed') {
          readable =
            'Abilita "Email/Password" in Firebase Console → Authentication → Sign-in method.';
        } else if (code === 'auth/too-many-requests') {
          readable = 'Troppi tentativi ravvicinati: attendi qualche minuto.';
        }
        setEmpModalError(readable);
        setSavingEmp(false);
        return;
      }
    }

    const workDaysVal = Math.min(
      7,
      Math.max(1, Number(empForm.workDaysPerWeek) || 5)
    );
    const cleanTotpSeed = empForm.totpSeed.trim().toUpperCase();
    const baseData = {
      uid: resolvedUid,
      email: cleanEmail,
      firstName: empForm.firstName.trim().slice(0, 60),
      lastName: empForm.lastName.trim().slice(0, 60),
      badgeCode: cleanBadge.slice(0, 32),
      department: empForm.department.trim().slice(0, 60) || 'Generale',
      role: empForm.role,
      status: empForm.status,
      street: empForm.street.trim().slice(0, 120),
      streetNumber: empForm.streetNumber.trim().slice(0, 20),
      postalCode: empForm.postalCode.trim().slice(0, 16),
      city: empForm.city.trim().slice(0, 80),
      province: empForm.province.trim().slice(0, 10),
      personalEmail: empForm.personalEmail.trim().slice(0, 150),
      mobile: empForm.mobile.trim().slice(0, 40),
      contractType: empForm.contractType,
      ccnlLevel: empForm.ccnlLevel.trim().slice(0, 80) || 'Standard',
      weeklyHours: Math.min(60, Math.max(1, Number(empForm.weeklyHours) || 40)),
      workDaysPerWeek: workDaysVal,
      restDays: empForm.variableRestDays
        ? []
        : empForm.restDays.filter((d) => d >= 0 && d <= 6).slice(0, 7),
      variableRestDays: empForm.variableRestDays,
      inpsPosition: empForm.inpsPosition.trim().slice(0, 60),
      inailPosition: empForm.inailPosition.trim().slice(0, 60),
      seniorityIncrements: Math.min(25, Math.max(0, Number(empForm.seniorityIncrements) || 0)),
      nextIncrementDate: empForm.nextIncrementDate || '',
      qualification: empForm.qualification.trim().slice(0, 80) || 'Operaio',
      jobTitle: empForm.jobTitle.trim().slice(0, 80) || 'Addetto',
      hireDate: empForm.hireDate,
      contractEndDate: empForm.contractEndDate || '',
      annualVacationDays: Math.min(
        60,
        Math.max(0, Number(empForm.annualVacationDays) || 0)
      ),
      annualPermitHours: Math.min(
        300,
        Math.max(0, Number(empForm.annualPermitHours) || 0)
      ),
      initialVacationHours: Number(empForm.initialVacationHours) || 0,
      initialPermitHours: Number(empForm.initialPermitHours) || 0,
    };
    const withMustChange =
      !editingEmp && createAuthWithTempPass
        ? { ...baseData, mustChangePassword: Boolean(empForm.mustChangePassword) }
        : baseData;
    const extendedEmpData =
      cleanTotpSeed && /^[A-Z2-7]{8,128}$/.test(cleanTotpSeed)
        ? { ...withMustChange, totpSeed: cleanTotpSeed }
        : withMustChange;

    try {
      if (editingEmp) {
        const targetCompanyId = editingEmp.companyId || activeCompanyId;
        try {
          await updateDoc(doc(db, 'employees', editingEmp.id), {
            ...extendedEmpData,
            companyId: targetCompanyId,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.toLowerCase().includes('permission')) {
            await updateDoc(doc(db, 'employees', editingEmp.id), {
              ...baseData,
              companyId: targetCompanyId,
              updatedAt: serverTimestamp(),
            });
          } else {
            throw err;
          }
        }
        void recordAuditLog({
          action: 'EMPLOYEE_UPDATED',
          severity: 'INFO',
          resource: `employees/${editingEmp.id}`,
          details: `Aggiornato contratto/profilo dipendente ${baseData.firstName} ${baseData.lastName} (ruolo: ${baseData.role}, stato: ${baseData.status})`,
          actorRole: isSuperadminAssistMode ? 'SUPERADMIN' : 'ADMIN',
          companyId: activeCompanyId,
          actorDisplayName: actorAdminName,
        });
        setBanner({
          kind: 'success',
          text: `Scheda e contratto di ${baseData.firstName} ${baseData.lastName} aggiornati.`,
        });
      } else {
        try {
          await addDoc(collection(db, 'employees'), {
            ...extendedEmpData,
            companyId: activeCompanyId,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.toLowerCase().includes('permission')) {
            await addDoc(collection(db, 'employees'), {
              ...baseData,
              companyId: activeCompanyId,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } else {
            throw err;
          }
        }

        if (provisionOutcome) {
          setCopiedProvisionedCreds(false);
          setProvisionedCreds({
            employeeName: `${baseData.firstName} ${baseData.lastName}`,
            email: baseData.email,
            tempPassword:
              provisionOutcome.status === 'already_exists'
                ? '(account già esistente: usa la password attuale o il link di reset)'
                : tempPassword,
            verificationEmailSent:
              provisionOutcome.status === 'created'
                ? provisionOutcome.verificationEmailSent
                : false,
            alreadyExisted: provisionOutcome.status === 'already_exists',
          });
        }
        void recordAuditLog({
          action: 'EMPLOYEE_CREATED',
          severity: 'INFO',
          resource: `employees/new`,
          details: `Registrato nuovo dipendente ${baseData.firstName} ${baseData.lastName} (badge: ${baseData.badgeCode}, ruolo: ${baseData.role})`,
          actorRole: isSuperadminAssistMode ? 'SUPERADMIN' : 'ADMIN',
          companyId: activeCompanyId,
          actorDisplayName: actorAdminName,
        });
        setBanner({
          kind: 'success',
          text: `Dipendente ${baseData.firstName} ${baseData.lastName} registrato in azienda.`,
        });
      }
      setEmpModalOpen(false);
    } catch (error) {
      handleFirestoreError(
        error,
        editingEmp ? OperationType.UPDATE : OperationType.CREATE,
        'employees'
      );
    } finally {
      setSavingEmp(false);
    }
  };

  const handleQuickApproveEmployee = async (emp: Employee) => {
    try {
      await updateDoc(doc(db, 'employees', emp.id), {
        status: 'active',
        updatedAt: serverTimestamp(),
      });
      setBanner({
        kind: 'success',
        text: `${emp.firstName} ${emp.lastName} attivato e abilitato alla timbratura QR.`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `employees/${emp.id}`);
    }
  };

  const handleToggleSuspendEmployee = async (
    emp: Employee,
    newStatus: 'suspended' | 'active'
  ) => {
    setSuspendingEmpId(emp.id);
    try {
      await updateDoc(doc(db, 'employees', emp.id), {
        status: newStatus,
        updatedAt: serverTimestamp(),
      });
      void recordAuditLog({
        action: 'EMPLOYEE_STATUS_CHANGED',
        severity: newStatus === 'suspended' ? 'WARNING' : 'INFO',
        resource: `employees/${emp.id}`,
        details: `Dipendente ${emp.firstName} ${emp.lastName} impostato su stato: ${newStatus}`,
        actorRole: isSuperadminAssistMode ? 'SUPERADMIN' : 'ADMIN',
        companyId: activeCompanyId,
        actorDisplayName: actorAdminName,
      });
      setBanner({
        kind: 'success',
        text:
          newStatus === 'suspended'
            ? `Dipendente ${emp.firstName} ${emp.lastName} sospeso. L'accesso alle timbrature QR e al portale è ora bloccato.`
            : `Dipendente ${emp.firstName} ${emp.lastName} riattivato con successo.`,
      });
      if (empToDelete?.id === emp.id) {
        setEmpToDelete(null);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `employees/${emp.id}`);
    } finally {
      setSuspendingEmpId(null);
    }
  };

  const handleConfirmDeleteEmployee = async () => {
    if (!empToDelete) return;
    setDeletingEmp(true);
    try {
      await deleteDoc(doc(db, 'employees', empToDelete.id));
      void recordAuditLog({
        action: 'EMPLOYEE_DELETED',
        severity: 'WARNING',
        resource: `employees/${empToDelete.id}`,
        details: `Eliminato definitivamente profilo dipendente ${empToDelete.firstName} ${empToDelete.lastName} (${empToDelete.email})`,
        actorRole: isSuperadminAssistMode ? 'SUPERADMIN' : 'ADMIN',
        companyId: activeCompanyId,
        actorDisplayName: actorAdminName,
      });
      setBanner({
        kind: 'success',
        text: `Dipendente ${empToDelete.firstName} ${empToDelete.lastName} eliminato definitivamente dal sistema.`,
      });
      setEmpToDelete(null);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `employees/${empToDelete.id}`);
    } finally {
      setDeletingEmp(false);
    }
  };

  const handleDeleteEmployee = async (emp: Employee) => {
    setEmpToDelete(emp);
  };

  const openCreateTerminal = () => {
    setEditingTerm(null);
    setTermName('');
    setTermLocation('');
    setTermGeoEnabled(true);
    setTermLat('');
    setTermLng('');
    setTermRadius(String(DEFAULT_GEOFENCE_METERS));
    setTermGeoError('');
    setTermModalOpen(true);
  };

  const openEditTerminal = (term: Terminal) => {
    setEditingTerm(term);
    setTermName(term.name);
    setTermLocation(term.location);
    setTermGeoEnabled(Boolean(term.geoEnabled));
    setTermLat(
      typeof term.latitude === 'number' && term.latitude !== 0
        ? String(term.latitude)
        : ''
    );
    setTermLng(
      typeof term.longitude === 'number' && term.longitude !== 0
        ? String(term.longitude)
        : ''
    );
    setTermRadius(String(term.radiusMeters ?? DEFAULT_GEOFENCE_METERS));
    setTermGeoError('');
    setTermModalOpen(true);
  };

  const handleDetectTerminalGps = async () => {
    setTermGeoLoading(true);
    setTermGeoError('');
    try {
      const pos = await requestBrowserPosition();
      setTermLat(String(pos.latitude));
      setTermLng(String(pos.longitude));
    } catch (err) {
      setTermGeoError(
        err instanceof Error
          ? err.message
          : 'Impossibile rilevare la posizione GPS.'
      );
    } finally {
      setTermGeoLoading(false);
    }
  };

  const handleSaveTerminal = async (e: React.FormEvent) => {
    e.preventDefault();
    setTermGeoError('');
    const parsedLat = Number(termLat);
    const parsedLng = Number(termLng);
    const parsedRadius = Math.min(
      10000,
      Math.max(10, Number(termRadius) || DEFAULT_GEOFENCE_METERS)
    );

    if (termGeoEnabled) {
      if (
        !termLat.trim() ||
        !termLng.trim() ||
        Number.isNaN(parsedLat) ||
        Number.isNaN(parsedLng) ||
        parsedLat < -90 ||
        parsedLat > 90 ||
        parsedLng < -180 ||
        parsedLng > 180
      ) {
        setTermGeoError(
          'Inserisci coordinate GPS valide o usa “Rileva posizione attuale” per attivare il controllo geofence.'
        );
        return;
      }
    }

    setSavingTerm(true);
    const geoFields = {
      geoEnabled: termGeoEnabled,
      latitude: termGeoEnabled ? parsedLat : Number.isFinite(parsedLat) ? parsedLat : 0,
      longitude: termGeoEnabled ? parsedLng : Number.isFinite(parsedLng) ? parsedLng : 0,
      radiusMeters: parsedRadius,
    };

    const buildSanitizedTerminalDoc = (
      source: Terminal,
      nextActive: boolean,
      overrides?: Partial<Terminal>
    ) => {
      const rawName = (overrides?.name ?? source.name ?? 'Terminale QR').trim().slice(0, 80);
      const rawLocation = (overrides?.location ?? source.location ?? 'Sede Aziendale')
        .trim()
        .slice(0, 120);
      const rawSecret = (overrides?.qrSecret ?? source.qrSecret ?? '').trim();
      const validSecret = /^[a-zA-Z0-9_\-]{8,64}$/.test(rawSecret)
        ? rawSecret
        : generateQrSecret();
      const rawSeed = (overrides?.totpSeed ?? source.totpSeed ?? '').trim().toUpperCase();
      const validSeed = /^[A-Z2-7]{8,128}$/.test(rawSeed) ? rawSeed : generateTotpSeed();
      const rawLat = Number(overrides?.latitude ?? source.latitude ?? 0);
      const rawLng = Number(overrides?.longitude ?? source.longitude ?? 0);
      const rawRadius = Number(
        overrides?.radiusMeters ?? source.radiusMeters ?? DEFAULT_GEOFENCE_METERS
      );
      const resolvedCompanyId =
        overrides?.companyId ||
        source.companyId ||
        (activeCompanyId && activeCompanyId !== 'main' ? activeCompanyId : '');

      return {
        name: rawName || 'Terminale QR',
        location: rawLocation || 'Sede Aziendale',
        qrSecret: validSecret,
        totpSeed: validSeed,
        active: nextActive,
        geoEnabled: Boolean(overrides?.geoEnabled ?? source.geoEnabled),
        latitude: Number.isFinite(rawLat) ? Math.max(-90, Math.min(90, rawLat)) : 0,
        longitude: Number.isFinite(rawLng) ? Math.max(-180, Math.min(180, rawLng)) : 0,
        radiusMeters: Number.isFinite(rawRadius)
          ? Math.max(10, Math.min(10000, rawRadius))
          : DEFAULT_GEOFENCE_METERS,
        ...(resolvedCompanyId && /^[a-zA-Z0-9_\-]{1,128}$/.test(resolvedCompanyId)
          ? { companyId: resolvedCompanyId }
          : {}),
      };
    };

    try {
      if (editingTerm) {
        const updateBase = {
          name: termName.trim().slice(0, 80),
          location: termLocation.trim().slice(0, 120),
          ...geoFields,
          ...(!editingTerm.companyId && activeCompanyId && activeCompanyId !== 'main'
            ? { companyId: activeCompanyId }
            : {}),
          updatedAt: serverTimestamp(),
        };
        const updateExt = editingTerm.totpSeed
          ? updateBase
          : { ...updateBase, totpSeed: generateTotpSeed() };
        try {
          await updateDoc(doc(db, 'terminals', editingTerm.id), updateExt);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.toLowerCase().includes('permission')) {
            try {
              await updateDoc(doc(db, 'terminals', editingTerm.id), updateBase);
            } catch {
              const sanitized = buildSanitizedTerminalDoc(editingTerm, editingTerm.active, {
                name: termName.trim().slice(0, 80),
                location: termLocation.trim().slice(0, 120),
                ...geoFields,
              });
              await addDoc(collection(db, 'terminals'), {
                ...sanitized,
                createdBy: currentUserUid,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
              await deleteDoc(doc(db, 'terminals', editingTerm.id)).catch(() => {});
            }
          } else {
            throw err;
          }
        }
        setBanner({
          kind: 'success',
          text: `Terminale "${termName.trim()}" e impostazioni GPS aggiornati.`,
        });
      } else {
        const baseCreate = {
          name: termName.trim().slice(0, 80),
          location: termLocation.trim().slice(0, 120),
          qrSecret: generateQrSecret(),
          active: true,
          createdBy: currentUserUid,
          companyId: activeCompanyId,
          ...geoFields,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        try {
          await addDoc(collection(db, 'terminals'), {
            ...baseCreate,
            totpSeed: generateTotpSeed(),
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.toLowerCase().includes('permission')) {
            await addDoc(collection(db, 'terminals'), baseCreate);
          } else {
            throw err;
          }
        }
        setBanner({ kind: 'success', text: 'Nuovo terminale QR creato con codice TOTP a 6 cifre.' });
      }
      setTermModalOpen(false);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      setBanner({
        kind: 'error',
        text: `Impossibile salvare il terminale: ${msg}`,
      });
    } finally {
      setSavingTerm(false);
    }
  };

  const handleToggleTerminal = async (term: Terminal) => {
    const nextActive = !term.active;
    setTogglingTerminalId(term.id);
    setTerminalCardFeedback(null);
    const resolvedCompanyId =
      term.companyId ||
      (activeCompanyId && activeCompanyId !== 'main' ? activeCompanyId : '');
    const validCompanyId =
      resolvedCompanyId && /^[a-zA-Z0-9_\-]{1,128}$/.test(resolvedCompanyId)
        ? resolvedCompanyId
        : '';

    const isPermErr = (e: unknown) => {
      const m = (e instanceof Error ? e.message : String(e)).toLowerCase();
      return m.includes('permission') || m.includes('insufficient');
    };

    try {
      // 1. Minimal direct update (most compatible with existing Firestore rules)
      try {
        await updateDoc(doc(db, 'terminals', term.id), {
          active: nextActive,
          updatedAt: serverTimestamp(),
        });
        if (!term.companyId && validCompanyId) {
          void updateDoc(doc(db, 'terminals', term.id), {
            companyId: validCompanyId,
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        }
      } catch (err) {
        if (!isPermErr(err)) {
          throw err;
        }

        // If company admin doc was not provisioned yet, try provisioning it now
        if (validCompanyId && currentUserUid && currentUserEmail) {
          await setDoc(doc(db, 'admins', currentUserUid), {
            uid: currentUserUid,
            email: currentUserEmail.trim().toLowerCase(),
            role: 'admin',
            companyId: validCompanyId,
            createdAt: serverTimestamp(),
          }).catch(() => {});
        }

        const rawSecret = (term.qrSecret || '').trim();
        const validSecret = /^[a-zA-Z0-9_\-]{8,64}$/.test(rawSecret)
          ? rawSecret
          : generateQrSecret();
        const rawSeed = (term.totpSeed || '').trim().toUpperCase();
        const validSeed = /^[A-Z2-7]{8,128}$/.test(rawSeed) ? rawSeed : generateTotpSeed();
        const rawLat = Number(term.latitude ?? 0);
        const rawLng = Number(term.longitude ?? 0);
        const rawRadius = Number(term.radiusMeters ?? DEFAULT_GEOFENCE_METERS);
        const coreFields = {
          name: (term.name || 'Terminale QR').trim().slice(0, 80) || 'Terminale QR',
          location: (term.location || 'Sede Aziendale').trim().slice(0, 120) || 'Sede Aziendale',
          qrSecret: validSecret,
          active: nextActive,
        };
        const geoFields = {
          geoEnabled: Boolean(term.geoEnabled),
          latitude: Number.isFinite(rawLat) ? Math.max(-90, Math.min(90, rawLat)) : 0,
          longitude: Number.isFinite(rawLng) ? Math.max(-180, Math.min(180, rawLng)) : 0,
          radiusMeters: Number.isFinite(rawRadius)
            ? Math.max(10, Math.min(10000, rawRadius))
            : DEFAULT_GEOFENCE_METERS,
        };

        const candidatePayloads: Record<string, unknown>[] = [
          {
            ...coreFields,
            ...geoFields,
            totpSeed: validSeed,
            ...(validCompanyId ? { companyId: validCompanyId } : {}),
          },
          {
            ...coreFields,
            ...geoFields,
            ...(validCompanyId ? { companyId: validCompanyId } : {}),
          },
          {
            ...coreFields,
            ...geoFields,
          },
          coreFields,
        ];

        let fixed = false;

        // 2. Retry simple updateDoc in case admin doc was just created
        try {
          await updateDoc(doc(db, 'terminals', term.id), {
            active: nextActive,
            updatedAt: serverTimestamp(),
          });
          fixed = true;
        } catch {
          // continue to setDoc / replace
        }

        // 3. In-place setDoc keeping existing createdBy & createdAt (handles malformed/extra legacy fields)
        if (!fixed && term.createdBy && term.createdAt) {
          for (const payload of candidatePayloads) {
            try {
              await setDoc(doc(db, 'terminals', term.id), {
                ...payload,
                createdBy: term.createdBy,
                createdAt: term.createdAt,
                updatedAt: serverTimestamp(),
              });
              fixed = true;
              break;
            } catch {
              // try narrower payload
            }
          }
        }

        // 4. Safe replacement: create clean doc FIRST (keeping same qrSecret!), then delete broken legacy doc
        if (!fixed) {
          let lastReplaceErr: unknown = err;
          for (const payload of candidatePayloads) {
            try {
              await addDoc(collection(db, 'terminals'), {
                ...payload,
                createdBy: currentUserUid,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
              await deleteDoc(doc(db, 'terminals', term.id)).catch(() => {});
              fixed = true;
              break;
            } catch (createErr) {
              lastReplaceErr = createErr;
            }
          }
          if (!fixed) {
            throw lastReplaceErr;
          }
        }
      }

      const okMsg = nextActive
        ? `Terminale "${term.name}" attivato e pronto per la scansione QR.`
        : `Terminale "${term.name}" disattivato.`;
      setBanner({ kind: 'success', text: okMsg });
      setTerminalCardFeedback({ id: term.id, kind: 'success', text: okMsg });
    } catch (error) {
      const rawMsg = error instanceof Error ? error.message : String(error);
      const errMsg = rawMsg.toLowerCase().includes('permission')
        ? `Permessi Firestore insufficienti per ${nextActive ? 'attivare' : 'disattivare'} "${term.name}". Verifica che le regole del database consentano la modifica agli amministratori (${rawMsg}).`
        : `Impossibile ${nextActive ? 'attivare' : 'disattivare'} il terminale "${term.name}": ${rawMsg}`;
      setBanner({ kind: 'error', text: errMsg });
      setTerminalCardFeedback({ id: term.id, kind: 'error', text: errMsg });
    } finally {
      setTogglingTerminalId(null);
    }
  };

  const handleConfirmDeleteTerminal = async () => {
    if (!termToDelete) return;
    setDeletingTerm(true);
    try {
      await deleteDoc(doc(db, 'terminals', termToDelete.id));
      setBanner({ kind: 'success', text: `Terminale "${termToDelete.name}" eliminato.` });
      setTermToDelete(null);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `terminals/${termToDelete.id}`);
    } finally {
      setDeletingTerm(false);
    }
  };

  const handleApproveLogs = async (logIds: string[], rowKey = 'logs') => {
    const cleanIds = Array.from(new Set(logIds.filter(Boolean)));
    if (cleanIds.length === 0) return;
    setResolvingLogKey(rowKey);
    try {
      for (const id of cleanIds) {
        try {
          await updateDoc(doc(db, 'attendanceLogs', id), {
            validationStatus: 'approved',
            approvedBy: actorAdminName,
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.toLowerCase().includes('permission')) {
            const target = logs.find((l) => l.id === id);
            const updatedNote = [
              target?.note || '',
              `[Approvato da ${actorAdminName}]`,
            ]
              .filter(Boolean)
              .join(' ')
              .slice(0, 200);
            await updateDoc(doc(db, 'attendanceLogs', id), {
              note: updatedNote,
            });
          } else {
            throw err;
          }
        }
      }
      setBanner({
        kind: 'success',
        text: `Timbratura validata e approvata dal responsabile (${actorAdminName}).`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `attendanceLogs/${cleanIds[0]}`);
    } finally {
      setResolvingLogKey(null);
    }
  };

  const openCloseForgottenPunch = (opts?: {
    employeeId?: string;
    date?: string;
    terminalId?: string;
    time?: string;
    note?: string;
  }) => {
    const firstOpen =
      pastOpenShifts[0] || currentlyClockedIn[0] || null;
    const targetEmpId =
      opts?.employeeId ||
      firstOpen?.employeeId ||
      sortedCompanyEmployees[0]?.id ||
      '';
    const matchingOpen = openSessionByEmployeeId.get(targetEmpId);
    const emp = employees.find((x) => x.id === targetEmpId);
    const stdH = emp ? emp.weeklyHours / Math.max(1, emp.workDaysPerWeek) : 8;
    const targetOutHour = Math.min(22, Math.max(12, Math.round(9 + stdH)));
    setManualLogError('');
    setManualLogMode('single');
    setManualLogForm({
      employeeId: targetEmpId,
      terminalId:
        opts?.terminalId ||
        matchingOpen?.inTerminalId ||
        terminals[0]?.id ||
        '',
      type: 'OUT',
      date: opts?.date || matchingOpen?.date || todayIso,
      time: opts?.time || `${String(targetOutHour).padStart(2, '0')}:00`,
      note: opts?.note ?? 'Avvisato il responsabile',
      forgottenExit: true,
    });
    setManualLogOpen(true);
  };

  const openCompleteExitForRow = (row: DailyPayrollRow) => {
    const emp = employees.find((x) => x.id === row.employeeId);
    const stdH = emp ? emp.weeklyHours / Math.max(1, emp.workDaysPerWeek) : 8;
    const targetOutHour = Math.min(22, Math.max(12, Math.round(9 + stdH)));
    openCloseForgottenPunch({
      employeeId: row.employeeId,
      terminalId:
        row.terminalId !== 'none'
          ? row.terminalId
          : terminals[0]?.id || '',
      date: row.date,
      time: `${String(targetOutHour).padStart(2, '0')}:00`,
      note: 'Uscita integrata da responsabile',
    });
  };

  const openLinkLeaveForRow = (row: DailyPayrollRow) => {
    const emp = employees.find((x) => x.id === row.employeeId);
    const dailyH = computeEmployeeDailyHours(emp);
    const remainingH = snapHoursToStep(
      Math.max(activeLeavePermitStep, dailyH - row.ordinaryHours),
      activeLeavePermitStep
    );
    setAdminPermitTimeFrom('');
    setAdminPermitTimeTo('');
    setAdminLeaveForm({
      employeeId: row.employeeId,
      type: row.logIds.length > 0 ? 'permesso' : 'ferie',
      startDate: row.date,
      endDate: row.date,
      hours: String(row.logIds.length > 0 ? remainingH : Number(dailyH.toFixed(2))),
      protocolCode: '',
      notes:
        row.logIds.length > 0
          ? `Giustificativo collegato a giornata con timbrature (${formatDateIT(row.date)})`
          : `Giustificativo copertura giorno ${formatDateIT(row.date)}`,
      linkedLogIds: row.logIds,
    });
    setLeaveModalOpen(true);
  };

  const shiftDayIso = (isoDate: string, deltaDays: number): string => {
    const base = new Date(`${isoDate}T00:00:00`);
    base.setDate(base.getDate() + deltaDays);
    return formatIsoDate(base);
  };

  const handleSaveManualLog = async (e: React.FormEvent) => {
    e.preventDefault();
    setManualLogError('');

    const createManualLogDoc = async (payload: Record<string, unknown>) => {
      try {
        await addDoc(collection(db, 'attendanceLogs'), {
          ...payload,
          validationStatus: 'approved',
          approvedBy: actorAdminName,
          totpVerified: true,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.toLowerCase().includes('permission')) {
          await addDoc(collection(db, 'attendanceLogs'), payload);
        } else {
          throw err;
        }
      }
    };

    if (manualLogMode === 'shift') {
      const emp = employees.find((x) => x.id === manualShiftForm.employeeId);
      const term = terminals.find((x) => x.id === manualShiftForm.terminalId);
      if (!emp || !term) {
        setManualLogError('Seleziona un dipendente e un terminale validi.');
        return;
      }

      const startIso = manualShiftForm.startDate;
      const endIso = manualShiftForm.endDate || startIso;
      if (!startIso || !endIso || endIso < startIso) {
        setManualLogError('Verifica l’intervallo di date (la data finale non può precedere quella iniziale).');
        return;
      }
      const days = listDatesInRange(startIso, endIso, 31);
      if (days.length === 0) {
        setManualLogError('Puoi inserire al massimo 31 giorni alla volta.');
        return;
      }

      if (!manualShiftForm.inTime1 || !manualShiftForm.outTime1) {
        setManualLogError('Inserisci l’orario di entrata e uscita del 1° turno.');
        return;
      }
      if (
        manualShiftForm.hasSecondShift &&
        (!manualShiftForm.inTime2 || !manualShiftForm.outTime2)
      ) {
        setManualLogError('Inserisci entrata e uscita anche per il 2° turno oppure disattiva il doppio turno.');
        return;
      }

      const pendingLogs: Array<Record<string, unknown>> = [];
      const cleanNote = (manualShiftForm.note.trim() || 'Inserimento manuale amministrazione').slice(0, 200);

      for (const d of days) {
        const in1Ms = new Date(`${d.iso}T${manualShiftForm.inTime1}:00`).getTime();
        const crossesMidnight1 = manualShiftForm.outTime1 <= manualShiftForm.inTime1;
        const out1DateIso = crossesMidnight1 ? shiftDayIso(d.iso, 1) : d.iso;
        const out1Ms = new Date(`${out1DateIso}T${manualShiftForm.outTime1}:00`).getTime();
        if (Number.isNaN(in1Ms) || Number.isNaN(out1Ms) || out1Ms <= in1Ms) {
          setManualLogError('Orari del 1° turno non validi.');
          return;
        }
        if ((out1Ms - in1Ms) / 3600000 > 20) {
          setManualLogError('La durata del 1° turno supera 20 ore: controlla gli orari.');
          return;
        }

        const baseCommon = {
          employeeId: emp.id,
          uid: emp.uid || currentUserUid,
          employeeName: `${emp.firstName} ${emp.lastName}`.trim(),
          badgeCode: emp.badgeCode,
          department: emp.department,
          terminalId: term.id,
          terminalName: term.name,
          companyId: activeCompanyId,
          source: 'admin_manual',
          note: cleanNote,
          geoStatus: 'admin_override',
          createdAt: serverTimestamp(),
        };

        pendingLogs.push(
          { ...baseCommon, type: 'IN', date: d.iso, timestampMs: in1Ms },
          { ...baseCommon, type: 'OUT', date: out1DateIso, timestampMs: out1Ms }
        );

        if (manualShiftForm.hasSecondShift) {
          const in2Ms = new Date(`${d.iso}T${manualShiftForm.inTime2}:00`).getTime();
          if (Number.isNaN(in2Ms) || in2Ms <= out1Ms) {
            setManualLogError(
              'Il 2° turno deve iniziare nella stessa giornata dopo la chiusura del 1° turno.'
            );
            return;
          }
          const crossesMidnight2 = manualShiftForm.outTime2 <= manualShiftForm.inTime2;
          const out2DateIso = crossesMidnight2 ? shiftDayIso(d.iso, 1) : d.iso;
          const out2Ms = new Date(`${out2DateIso}T${manualShiftForm.outTime2}:00`).getTime();
          if (Number.isNaN(out2Ms) || out2Ms <= in2Ms || (out2Ms - in2Ms) / 3600000 > 20) {
            setManualLogError('Orari del 2° turno non validi.');
            return;
          }

          pendingLogs.push(
            { ...baseCommon, type: 'IN', date: d.iso, timestampMs: in2Ms },
            { ...baseCommon, type: 'OUT', date: out2DateIso, timestampMs: out2Ms }
          );
        }
      }

      setSavingManualLog(true);
      try {
        await Promise.all(pendingLogs.map((payload) => createManualLogDoc(payload)));
        setManualLogOpen(false);
        const dayText =
          days.length === 1
            ? `il ${formatDateIT(startIso)}`
            : `dal ${formatDateIT(startIso)} al ${formatDateIT(endIso)} (${days.length} giorni)`;
        setBanner({
          kind: 'success',
          text: `Registrat${manualShiftForm.hasSecondShift ? 'o doppio turno' : 'o turno'} ${dayText} (${pendingLogs.length} timbrature) per ${emp.firstName} ${emp.lastName}.`,
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, 'attendanceLogs');
      } finally {
        setSavingManualLog(false);
      }
      return;
    }

    const emp = employees.find((x) => x.id === manualLogForm.employeeId);
    const term = terminals.find((x) => x.id === manualLogForm.terminalId);
    if (!emp || !term) {
      setManualLogError('Seleziona un dipendente e un terminale validi.');
      return;
    }

    const timestampMs = new Date(
      `${manualLogForm.date}T${manualLogForm.time}:00`
    ).getTime();
    if (Number.isNaN(timestampMs)) {
      setManualLogError('Inserisci una data e un orario validi.');
      return;
    }

    if (manualLogForm.type === 'OUT') {
      const openForEmp =
        allSessions.find(
          (s) =>
            s.isOpen &&
            s.employeeId === emp.id &&
            s.date === manualLogForm.date
        ) || openSessionByEmployeeId.get(emp.id);
      if (openForEmp && timestampMs <= openForEmp.inTimeMs) {
        setManualLogError(
          `L’ora di uscita (${formatDateIT(manualLogForm.date)} ${manualLogForm.time}) deve essere successiva all’entrata del ${formatDateIT(
            openForEmp.date
          )} alle ${formatTimeIT(openForEmp.inTimeMs)}.`
        );
        return;
      }
    }

    const rawNote = manualLogForm.note.trim();
    const isForgottenClose =
      manualLogForm.type === 'OUT' && manualLogForm.forgottenExit;
    const combinedNote = isForgottenClose
      ? rawNote && !isForgottenCloseNote(rawNote)
        ? `Chiusura dimenticata · ${rawNote}`
        : rawNote || 'Chiusura dimenticata'
      : rawNote;

    setSavingManualLog(true);
    const basePayload = {
      employeeId: emp.id,
      uid: emp.uid || currentUserUid,
      employeeName: `${emp.firstName} ${emp.lastName}`.trim(),
      badgeCode: emp.badgeCode,
      department: emp.department,
      type: manualLogForm.type,
      date: manualLogForm.date,
      timestampMs,
      terminalId: term.id,
      terminalName: term.name,
      companyId: activeCompanyId,
      source: 'admin_manual',
      note: combinedNote.slice(0, 200),
      geoStatus: 'admin_override',
      createdAt: serverTimestamp(),
    };
    try {
      await createManualLogDoc(basePayload);
      setManualLogOpen(false);
      setBanner({
        kind: 'success',
        text: isForgottenClose
          ? `Uscita chiusa (Chiusura dimenticata) alle ${manualLogForm.time} del ${formatDateIT(
              manualLogForm.date
            )} per ${emp.firstName} ${emp.lastName}.`
          : `Timbratura manuale (${manualLogForm.type}) approvata per ${emp.firstName} ${emp.lastName}.`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'attendanceLogs');
    } finally {
      setSavingManualLog(false);
    }
  };

  const openEditLogModal = (log: AttendanceLog) => {
    setEditingLog(log);
    setEditLogError('');
    const timeStr = formatTimeIT(log.timestampMs);
    setEditLogForm({
      employeeId: log.employeeId,
      type: log.type,
      date: log.date,
      time: timeStr.length === 5 ? timeStr : '09:00',
      terminalId: log.terminalId,
      note: formatAdminDisplayNote(log.note, companyAdminName, employees),
      validationStatus: (log.validationStatus as ValidationStatus) || 'approved',
    });
    setEditLogModalOpen(true);
  };

  const handleSaveEditLog = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingLog) return;
    setEditLogError('');

    const parts = editLogForm.time.trim().split(':');
    const hh = Number(parts[0]);
    const mm = Number(parts[1]);
    if (
      !editLogForm.date ||
      parts.length < 2 ||
      Number.isNaN(hh) ||
      Number.isNaN(mm) ||
      hh < 0 ||
      hh > 23 ||
      mm < 0 ||
      mm > 59
    ) {
      setEditLogError('Inserisci una data valida e un orario corretto (formato HH:mm, es. 19:00).');
      return;
    }

    const normalizedTime = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
    const timestampMs = new Date(`${editLogForm.date}T${normalizedTime}:00`).getTime();
    if (Number.isNaN(timestampMs)) {
      setEditLogError('Data o orario non validi.');
      return;
    }

    const selectedTerm =
      terminals.find((t) => t.id === editLogForm.terminalId) ||
      terminals[0] || { id: editingLog.terminalId, name: editingLog.terminalName };

    const previousTimeStr = formatTimeIT(editingLog.timestampMs);
    const trimmedInputNote = editLogForm.note.trim();
    const originalNote = formatAdminDisplayNote(editingLog.note, companyAdminName, employees).trim();
    const autoChangeTag = `Corretto da ${actorAdminName} (${previousTimeStr} → ${normalizedTime})`;
    const updatedNote =
      !trimmedInputNote
        ? autoChangeTag
        : trimmedInputNote === originalNote &&
            (previousTimeStr !== normalizedTime ||
              editingLog.date !== editLogForm.date ||
              editingLog.type !== editLogForm.type)
          ? `${trimmedInputNote} · ${autoChangeTag}`
          : trimmedInputNote;

    setSavingEditLog(true);

    const updatePayload = {
      date: editLogForm.date,
      timestampMs,
      type: editLogForm.type,
      terminalId: selectedTerm.id,
      terminalName: selectedTerm.name,
      note: updatedNote.slice(0, 200),
      validationStatus: editLogForm.validationStatus,
      anomalyReason:
        editLogForm.validationStatus === 'anomalous'
          ? (editingLog.anomalyReason || 'Segnalata anomala da amministratore').slice(0, 300)
          : deleteField(),
      approvedBy: actorAdminName,
      updatedAt: serverTimestamp(),
    };

    try {
      try {
        await updateDoc(doc(db, 'attendanceLogs', editingLog.id), updatePayload);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.toLowerCase().includes('permission')) {
          const { updatedAt: _, ...withoutUpdated } = updatePayload;
          await updateDoc(doc(db, 'attendanceLogs', editingLog.id), withoutUpdated);
        } else {
          throw err;
        }
      }

      void recordAuditLog({
        action: 'ATTENDANCE_LOG_EDITED',
        severity: 'WARNING',
        resource: `attendanceLogs/${editingLog.id}`,
        details: `Correzione timbratura ${editingLog.employeeName} (${editingLog.type} -> ${editLogForm.type}): da ${formatDateIT(editingLog.date)} ${previousTimeStr} a ${formatDateIT(editLogForm.date)} ${editLogForm.time}. Motivo: ${updatedNote}`,
        actorRole: isSuperadminAssistMode ? 'SUPERADMIN' : 'ADMIN',
        companyId: activeCompanyId,
        actorDisplayName: actorAdminName,
      });

      setBanner({
        kind: 'success',
        text: `Timbratura di ${editingLog.employeeName} corretta con successo: nuovo orario ${editLogForm.time} del ${formatDateIT(editLogForm.date)}.`,
      });
      setEditLogModalOpen(false);
      setEditingLog(null);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `attendanceLogs/${editingLog.id}`);
    } finally {
      setSavingEditLog(false);
    }
  };

  const handleMoveLogToTrash = async (log: AttendanceLog) => {
    try {
      await updateDoc(doc(db, 'attendanceLogs', log.id), {
        isDeleted: true,
        deletedAtMs: Date.now(),
        deletedBy: actorAdminName,
      });
      setBanner({
        kind: 'success',
        text: `Timbratura di ${log.employeeName} spostata nel Cestino (sempre ripristinabile).`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `attendanceLogs/${log.id}`);
    }
  };

  const handleRestoreLog = async (logId: string) => {
    try {
      await updateDoc(doc(db, 'attendanceLogs', logId), {
        isDeleted: false,
        deletedAtMs: 0,
        deletedBy: '',
      });
      setBanner({
        kind: 'success',
        text: 'Timbratura ripristinata nello storico attivo.',
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `attendanceLogs/${logId}`);
    }
  };

  const handleSaveReportSnapshot = async (
    format: ReportFormatType,
    customTitle?: string,
    silent = false,
    overrideRange?: { start: string; end: string }
  ): Promise<boolean> => {
    const targetStart = overrideRange?.start || reportStart;
    const targetEnd = overrideRange?.end || reportEnd;
    if (!targetStart || !targetEnd || targetEnd < targetStart) {
      setBanner({
        kind: 'error',
        text: 'Seleziona un intervallo di date valido prima di creare il report.',
      });
      return false;
    }

    const targetBundle =
      targetStart === reportStart && targetEnd === reportEnd
        ? reportBundle
        : buildReportBundleForRange(targetStart, targetEnd);

    setSavingReport(true);
    const totalWorkedHours = Number(
      targetBundle.summaries.reduce((acc, s) => acc + s.workedHours, 0).toFixed(2)
    );
    const totalOvertimeHours = Number(
      targetBundle.summaries.reduce((acc, s) => acc + s.overtimeHours, 0).toFixed(2)
    );
    const kindLabel = formatReportPeriodKindLabel(
      detectReportPeriodKind(targetStart, targetEnd)
    );
    const title =
      customTitle?.trim() ||
      `Report ${kindLabel} ${format.toUpperCase()} (${targetStart === targetEnd ? formatDateIT(targetStart) : `${formatDateIT(targetStart)} - ${formatDateIT(targetEnd)}`})`;

    const summarySnapshot = {
      companyName: companyTenant?.companyName || company.companyName,
      periodKind: kindLabel,
      periodStart: targetStart,
      periodEnd: targetEnd,
      generatedAt: new Date().toISOString(),
      totals: {
        employees: targetBundle.summaries.length,
        sessions: targetBundle.sessions.length,
        cleanPayrollRows: targetBundle.cleanPayrollRows.length,
        totalWorkedHours,
        totalOvertimeHours,
      },
      employees: targetBundle.summaries.map((s) => ({
        employeeId: s.employee.id,
        name: `${s.employee.firstName} ${s.employee.lastName}`.trim(),
        badgeCode: s.employee.badgeCode,
        department: s.employee.department,
        workedHours: Number(s.workedHours.toFixed(2)),
        overtimeHours: Number(s.overtimeHours.toFixed(2)),
        vacationBalanceHours: Number(s.vacationBalanceHours.toFixed(2)),
        permitBalanceHours: Number(s.permitBalanceHours.toFixed(2)),
        sickHours: Number(s.sickHours.toFixed(2)),
        injuryHours: Number(s.injuryHours.toFixed(2)),
      })),
    };

    const summaryJson = JSON.stringify(summarySnapshot).slice(0, 15000);
    const reportRecordPayload = {
      companyId: activeCompanyId,
      title: title.slice(0, 120),
      startDate: targetStart,
      endDate: targetEnd,
      format,
      createdBy: actorAdminName,
      employeeCount: targetBundle.summaries.length,
      sessionCount: targetBundle.sessions.length,
      cleanPayrollCount: targetBundle.cleanPayrollRows.length,
      totalWorkedHours,
      totalOvertimeHours,
      summaryJson,
      isDeleted: false,
      deletedAtMs: 0,
      deletedBy: '',
    };

    try {
      try {
        const docRef = await addDoc(collection(db, 'savedReports'), {
          ...reportRecordPayload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        onUpsertSavedReportLocal?.({
          id: docRef.id,
          ...reportRecordPayload,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.toLowerCase().includes('permission')) {
          onUpsertSavedReportLocal?.({
            id: `local_${Date.now()}`,
            ...reportRecordPayload,
          });
        } else {
          throw err;
        }
      }
      if (!silent) {
        setBanner({
          kind: 'success',
          text: `Report "${title}" salvato in archivio database.`,
        });
      }
      return true;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'savedReports');
      return false;
    } finally {
      setSavingReport(false);
    }
  };

  const openCreateReportModal = () => {
    const start = reportStart || monthBounds.start;
    const end = reportEnd && reportEnd >= start ? reportEnd : start;
    setModalReportStart(start);
    setModalReportEnd(end);
    setModalReportTitle(buildAutoReportTitle(start, end));
    setModalReportTitleCustom(false);
    setModalReportError('');
    setCreateReportModalOpen(true);
  };

  const applyModalReportRange = (start: string, end: string) => {
    setModalReportStart(start);
    setModalReportEnd(end);
    setModalReportError('');
    if (!modalReportTitleCustom) {
      setModalReportTitle(buildAutoReportTitle(start, end));
    }
  };

  const handleConfirmCreateReport = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!modalReportStart || !modalReportEnd) {
      setModalReportError('Seleziona sia la data di inizio che la data di fine.');
      return;
    }
    if (modalReportEnd < modalReportStart) {
      setModalReportError('La data di fine deve essere uguale o successiva alla data di inizio.');
      return;
    }
    setModalReportError('');
    const title =
      modalReportTitle.trim() || buildAutoReportTitle(modalReportStart, modalReportEnd);
    const saved = await handleSaveReportSnapshot('snapshot', title, false, {
      start: modalReportStart,
      end: modalReportEnd,
    });
    if (saved) {
      setReportStart(modalReportStart);
      setReportEnd(modalReportEnd);
      setCreateReportModalOpen(false);
    }
  };

  const handleExportPunchesExcelForRange = (startDate: string, endDate: string) => {
    const safeEnd = endDate >= startDate ? endDate : startDate;
    const targetEmployees =
      validPunchExportEmployeeId === 'all'
        ? sortedCompanyEmployees
        : sortedCompanyEmployees.filter((e) => e.id === validPunchExportEmployeeId);
    const targetEmpIds = new Set(targetEmployees.map((e) => e.id));
    const scopedSessions = allSessions.filter(
      (s) =>
        targetEmpIds.has(s.employeeId) &&
        s.date >= startDate &&
        s.date <= safeEnd &&
        (reportTerminalId === 'all' ||
          s.inTerminalId === reportTerminalId ||
          s.outTerminalId === reportTerminalId)
    );
    exportPunchesExcel(
      targetEmployees,
      scopedSessions,
      startDate,
      safeEnd,
      validPunchExportEmployeeId,
      company,
      leaves
    );
  };

  const handleDownloadArchivedReport = (
    rep: SavedReport,
    format: 'xlsx' | 'pdf' | 'csv'
  ) => {
    if (format === 'xlsx' && exportPunchesOnly) {
      handleExportPunchesExcelForRange(rep.startDate, rep.endDate);
      return;
    }
    const bundle = buildReportBundleForRange(rep.startDate, rep.endDate);
    if (format === 'xlsx') {
      exportReportExcel(
        bundle.summaries,
        bundle.sessions,
        bundle.leaves,
        bundle.payrollRows,
        rep.startDate,
        rep.endDate
      );
    } else if (format === 'pdf') {
      exportReportPDF(
        company,
        bundle.summaries,
        bundle.sessions,
        bundle.leaves,
        rep.startDate,
        rep.endDate
      );
    } else {
      exportReportCSV(
        bundle.summaries,
        bundle.sessions,
        bundle.payrollRows,
        rep.startDate,
        rep.endDate,
        bundle.leaves
      );
    }
  };

  const handleMoveReportToTrash = async (report: SavedReport) => {
    const updated: SavedReport = {
      ...report,
      isDeleted: true,
      deletedAtMs: Date.now(),
      deletedBy: actorAdminName,
    };
    try {
      if (!report.id.startsWith('local_')) {
        try {
          await updateDoc(doc(db, 'savedReports', report.id), {
            isDeleted: true,
            deletedAtMs: updated.deletedAtMs,
            deletedBy: actorAdminName,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (!msg.toLowerCase().includes('permission')) throw err;
        }
      }
      onUpsertSavedReportLocal?.(updated);
      setBanner({
        kind: 'success',
        text: `Report "${report.title}" spostato nel Cestino.`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `savedReports/${report.id}`);
    }
  };

  const handleRestoreReport = async (report: SavedReport) => {
    const updated: SavedReport = {
      ...report,
      isDeleted: false,
      deletedAtMs: 0,
      deletedBy: '',
    };
    try {
      if (!report.id.startsWith('local_')) {
        try {
          await updateDoc(doc(db, 'savedReports', report.id), {
            isDeleted: false,
            deletedAtMs: 0,
            deletedBy: '',
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (!msg.toLowerCase().includes('permission')) throw err;
        }
      }
      onUpsertSavedReportLocal?.(updated);
      setBanner({
        kind: 'success',
        text: `Report "${report.title}" ripristinato nell'archivio.`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `savedReports/${report.id}`);
    }
  };

  const handleExecuteTrashPermanentAction = async () => {
    if (!confirmTrashAction) return;
    setExecutingTrashAction(true);
    try {
      if (confirmTrashAction.kind === 'log') {
        await deleteDoc(doc(db, 'attendanceLogs', confirmTrashAction.log.id));
        setSelectedTrashLogIds((prev) =>
          prev.filter((id) => id !== confirmTrashAction.log.id)
        );
        setBanner({
          kind: 'success',
          text: 'Timbratura eliminata definitivamente dal database.',
        });
      } else if (confirmTrashAction.kind === 'report') {
        const rep = confirmTrashAction.report;
        if (!rep.id.startsWith('local_')) {
          try {
            await deleteDoc(doc(db, 'savedReports', rep.id));
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            if (!msg.toLowerCase().includes('permission')) throw err;
          }
        }
        onRemoveSavedReportLocal?.(rep.id);
        setSelectedTrashReportIds((prev) => prev.filter((id) => id !== rep.id));
        setBanner({
          kind: 'success',
          text: `Report "${rep.title}" eliminato definitivamente.`,
        });
      } else if (confirmTrashAction.kind === 'delete_selected') {
        const logsToDelete = trashedLogs.filter((l) =>
          validSelectedTrashLogIds.includes(l.id)
        );
        const reportsToDelete = trashedReports.filter((r) =>
          validSelectedTrashReportIds.includes(r.id)
        );
        for (const l of logsToDelete) {
          await deleteDoc(doc(db, 'attendanceLogs', l.id));
        }
        for (const rep of reportsToDelete) {
          if (!rep.id.startsWith('local_')) {
            try {
              await deleteDoc(doc(db, 'savedReports', rep.id));
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              if (!msg.toLowerCase().includes('permission')) throw err;
            }
          }
          onRemoveSavedReportLocal?.(rep.id);
        }
        setSelectedTrashLogIds([]);
        setSelectedTrashReportIds([]);
        const totalRemoved = logsToDelete.length + reportsToDelete.length;
        setBanner({
          kind: 'success',
          text: `Eliminati definitivamente ${totalRemoved} elementi selezionati dal cestino.`,
        });
      } else if (confirmTrashAction.kind === 'empty_trash') {
        for (const l of trashedLogs) {
          await deleteDoc(doc(db, 'attendanceLogs', l.id));
        }
        for (const rep of trashedReports) {
          if (!rep.id.startsWith('local_')) {
            try {
              await deleteDoc(doc(db, 'savedReports', rep.id));
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              if (!msg.toLowerCase().includes('permission')) throw err;
            }
          }
          onRemoveSavedReportLocal?.(rep.id);
        }
        setSelectedTrashLogIds([]);
        setSelectedTrashReportIds([]);
        setBanner({
          kind: 'success',
          text: 'Cestino svuotato definitivamente.',
        });
      }
      setConfirmTrashAction(null);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, 'trash');
    } finally {
      setExecutingTrashAction(false);
    }
  };

  const handleLeaveDecision = async (
    req: LeaveRequest,
    decision: 'approved' | 'rejected'
  ) => {
    try {
      await updateDoc(doc(db, 'leaveRequests', req.id), {
        status: decision,
        reviewedBy: actorAdminName,
        updatedAt: serverTimestamp(),
      });
      setBanner({
        kind: 'success',
        text:
          decision === 'approved'
            ? `Richiesta di ${req.employeeName} approvata.`
            : `Richiesta di ${req.employeeName} rifiutata.`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `leaveRequests/${req.id}`);
    }
  };

  const handleConfirmDeleteLeaves = async () => {
    if (!confirmLeaveDelete) return;
    const idsToDelete =
      confirmLeaveDelete.kind === 'single'
        ? [confirmLeaveDelete.req.id]
        : confirmLeaveDelete.ids;
    if (idsToDelete.length === 0) {
      setConfirmLeaveDelete(null);
      return;
    }
    setDeletingLeaves(true);
    try {
      const CHUNK_SIZE = 400;
      for (let i = 0; i < idsToDelete.length; i += CHUNK_SIZE) {
        const batch = writeBatch(db);
        const chunk = idsToDelete.slice(i, i + CHUNK_SIZE);
        for (const id of chunk) {
          batch.delete(doc(db, 'leaveRequests', id));
        }
        await batch.commit();
      }
      setSelectedLeaveIds((prev) => prev.filter((id) => !idsToDelete.includes(id)));
      setConfirmLeaveDelete(null);
      setBanner({
        kind: 'success',
        text:
          idsToDelete.length === 1
            ? 'Richiesta / assenza eliminata.'
            : `Eliminate ${idsToDelete.length} richieste / assenze selezionate.`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, 'leaveRequests');
    } finally {
      setDeletingLeaves(false);
    }
  };

  const handleCreateAdminLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    const emp = employees.find((x) => x.id === adminLeaveForm.employeeId);
    if (!emp) return;
    const isRiposo = adminLeaveForm.type === 'riposo';
    const isHourlyPermit =
      adminLeaveForm.type === 'permesso' && activeLeavePermitMode === 'hours_only';
    const effectiveEndDate = isHourlyPermit
      ? adminLeaveForm.startDate
      : adminLeaveForm.endDate;
    if (!isHourlyPermit && effectiveEndDate < adminLeaveForm.startDate) {
      setBanner({
        kind: 'error',
        text: 'La data di fine non può precedere la data di inizio.',
      });
      return;
    }
    const hrs = isRiposo ? 0 : Number(adminLeaveForm.hours);
    if (!isRiposo && (!Number.isFinite(hrs) || hrs <= 0 || (isHourlyPermit && hrs > 24))) {
      setBanner({
        kind: 'error',
        text: isHourlyPermit
          ? 'Inserisci un numero di ore permesso valido (tra 0,25 e 24 ore).'
          : 'Inserisci un numero di ore valido maggiore di 0.',
      });
      return;
    }

    setSavingAdminLeave(true);
    const timeRangeNote =
      isHourlyPermit &&
      /^([01]\d|2[0-3]):[0-5]\d$/.test(adminPermitTimeFrom) &&
      /^([01]\d|2[0-3]):[0-5]\d$/.test(adminPermitTimeTo)
        ? `Fascia ${adminPermitTimeFrom}-${adminPermitTimeTo}`
        : '';
    const combinedNotes = [adminLeaveForm.notes.trim(), timeRangeNote]
      .filter(Boolean)
      .join(' · ')
      .slice(0, 300);

    const baseLeave = {
      employeeId: emp.id,
      uid: emp.uid || currentUserUid,
      employeeName: `${emp.firstName} ${emp.lastName}`.trim(),
      department: emp.department,
      type: adminLeaveForm.type,
      startDate: adminLeaveForm.startDate,
      endDate: effectiveEndDate,
      hours: isRiposo ? 0 : Number(hrs.toFixed(2)),
      status: 'approved',
      protocolCode: adminLeaveForm.protocolCode.trim().slice(0, 80),
      notes: combinedNotes,
      reviewedBy: actorAdminName,
      companyId: activeCompanyId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    const extLeave =
      adminLeaveForm.linkedLogIds.length > 0
        ? { ...baseLeave, linkedLogIds: adminLeaveForm.linkedLogIds.slice(0, 20) }
        : baseLeave;

    try {
      try {
        await addDoc(collection(db, 'leaveRequests'), extLeave);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.toLowerCase().includes('permission') && 'linkedLogIds' in extLeave) {
          await addDoc(collection(db, 'leaveRequests'), baseLeave);
        } else {
          throw err;
        }
      }
      setLeaveModalOpen(false);
      setAdminPermitTimeFrom('');
      setAdminPermitTimeTo('');
      setAdminLeaveForm((prev) => ({
        ...prev,
        protocolCode: '',
        notes: '',
        linkedLogIds: [],
      }));
      setBanner({
        kind: 'success',
        text: isRiposo
          ? `Riposo registrato e approvato per ${emp.firstName} ${emp.lastName}.`
          : `${leaveTypeLabel(adminLeaveForm.type)} registrata e approvata per ${emp.firstName} ${emp.lastName} (${Number(hrs.toFixed(2))} h).`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'leaveRequests');
    } finally {
      setSavingAdminLeave(false);
    }
  };

  const persistSettingsForm = async (
    nextForm: typeof settingsForm,
    customSuccessText?: string
  ) => {
    savingSettingsRef.current = true;
    setSavingSettings(true);

    const formattedOperationalAddress = buildFormattedAddress(
      nextForm.street,
      nextForm.streetNumber,
      nextForm.postalCode,
      nextForm.city,
      nextForm.province
    );

    const combinedStreet = [nextForm.street.trim(), nextForm.streetNumber.trim()]
      .filter(Boolean)
      .join(' ')
      .slice(0, 120);

    const validWorkStart = /^([01]\d|2[0-3]):[0-5]\d$/.test(
      nextForm.workStartTime
    )
      ? nextForm.workStartTime
      : '09:00';

    const coreIdentityPayload = {
      ragioneSociale: nextForm.ragioneSociale.trim().slice(0, 120) || 'Azienda S.r.l.',
      companyName: nextForm.companyName.trim().slice(0, 120) || 'Azienda',
      vatNumber: nextForm.vatNumber.trim().slice(0, 40),
      address: formattedOperationalAddress || companyTenant?.address || company.address || '',
      postalCode: nextForm.postalCode.trim().slice(0, 16),
      city: nextForm.city.trim().slice(0, 80),
      province: nextForm.province.trim().toUpperCase().slice(0, 10),
      latePenaltyEnabled: Boolean(nextForm.latePenaltyEnabled),
      latePenaltyMinutes: (nextForm.latePenaltyMinutes === 30 ? 30 : 15) as 15 | 30,
      workStartTime: validWorkStart,
      updatedAt: serverTimestamp(),
    };

    const companySettingsCorePayload = {
      ...coreIdentityPayload,
      street: combinedStreet,
      defaultWeeklyHours: company.defaultWeeklyHours || 40,
      defaultAnnualVacationDays: company.defaultAnnualVacationDays || 26,
      defaultAnnualPermitHours: company.defaultAnnualPermitHours || 104,
      dynamicQrReaderEnabled: Boolean(nextForm.dynamicQrReaderEnabled),
      totpCheckEnabled: Boolean(nextForm.totpCheckEnabled),
    };

    const companySettingsModulesPayload = {
      ...companySettingsCorePayload,
      gpsRandomCodeEnabled: Boolean(nextForm.gpsRandomCodeEnabled),
      leaveRequestsEnabled: Boolean(nextForm.leaveRequestsEnabled),
    };

    const companySettingsPayload = {
      ...companySettingsModulesPayload,
      pecEmail: nextForm.pecEmail.trim().toLowerCase().slice(0, 150),
      sdiCode: nextForm.sdiCode.trim().toUpperCase().slice(0, 20),
      leavePermitMode: nextForm.leavePermitMode,
      leaveVacationMode: nextForm.leaveVacationMode,
      leavePermitStepHours: nextForm.leavePermitStepHours,
      leaveAutoExcludeRestDays: Boolean(nextForm.leaveAutoExcludeRestDays),
      closureFullDays: nextForm.closureFullDays,
      closureHalfDays: nextForm.closureHalfDays,
    };

    const companyTenantModulesPayload = {
      ...coreIdentityPayload,
      street: combinedStreet,
      dynamicQrReaderEnabled: Boolean(nextForm.dynamicQrReaderEnabled),
      totpCheckEnabled: Boolean(nextForm.totpCheckEnabled),
      gpsRandomCodeEnabled: Boolean(nextForm.gpsRandomCodeEnabled),
      leaveRequestsEnabled: Boolean(nextForm.leaveRequestsEnabled),
    };

    const companyTenantFullPayload = {
      ...coreIdentityPayload,
      pecEmail: nextForm.pecEmail.trim().toLowerCase().slice(0, 150),
      sdiCode: nextForm.sdiCode.trim().toUpperCase().slice(0, 20),
      street: nextForm.street.trim().slice(0, 120),
      streetNumber: nextForm.streetNumber.trim().slice(0, 20),
      phone: nextForm.phone.trim().slice(0, 40),
      mobile: nextForm.mobile.trim().slice(0, 40),
      contactEmail: nextForm.contactEmail.trim().toLowerCase().slice(0, 150),
      hasDifferentLegalAddress: nextForm.hasDifferentLegalAddress,
      legalStreet: nextForm.hasDifferentLegalAddress
        ? nextForm.legalStreet.trim().slice(0, 120)
        : '',
      legalStreetNumber: nextForm.hasDifferentLegalAddress
        ? nextForm.legalStreetNumber.trim().slice(0, 20)
        : '',
      legalPostalCode: nextForm.hasDifferentLegalAddress
        ? nextForm.legalPostalCode.trim().slice(0, 16)
        : '',
      legalCity: nextForm.hasDifferentLegalAddress
        ? nextForm.legalCity.trim().slice(0, 80)
        : '',
      legalProvince: nextForm.hasDifferentLegalAddress
        ? nextForm.legalProvince.trim().toUpperCase().slice(0, 10)
        : '',
      legalPhone: nextForm.hasDifferentLegalAddress
        ? nextForm.legalPhone.trim().slice(0, 40)
        : '',
      legalMobile: nextForm.hasDifferentLegalAddress
        ? nextForm.legalMobile.trim().slice(0, 40)
        : '',
      legalContactEmail: nextForm.hasDifferentLegalAddress
        ? nextForm.legalContactEmail.trim().toLowerCase().slice(0, 150)
        : '',
      dynamicQrReaderEnabled: Boolean(nextForm.dynamicQrReaderEnabled),
      totpCheckEnabled: Boolean(nextForm.totpCheckEnabled),
      gpsRandomCodeEnabled: Boolean(nextForm.gpsRandomCodeEnabled),
      leaveRequestsEnabled: Boolean(nextForm.leaveRequestsEnabled),
      leavePermitMode: nextForm.leavePermitMode,
      leaveVacationMode: nextForm.leaveVacationMode,
      leavePermitStepHours: nextForm.leavePermitStepHours,
      leaveAutoExcludeRestDays: Boolean(nextForm.leaveAutoExcludeRestDays),
      closureFullDays: nextForm.closureFullDays,
      closureHalfDays: nextForm.closureHalfDays,
    };

    try {
      let usedExtendedFallback = false;
      let modulesBlockedByRules = false;
      const isPermissionDenied = (err: unknown) =>
        typeof err === 'object' &&
        err !== null &&
        'code' in err &&
        String((err as { code?: unknown }).code) === 'permission-denied';

      const writeCompanySettingsWithFallback = async (
        docId: string,
        extraFields: Record<string, unknown> = {}
      ) => {
        try {
          await setDoc(
            doc(db, 'companySettings', docId),
            { ...companySettingsPayload, ...extraFields },
            { merge: true }
          );
        } catch (settingsErr) {
          if (!isPermissionDenied(settingsErr)) throw settingsErr;
          try {
            await setDoc(
              doc(db, 'companySettings', docId),
              { ...companySettingsModulesPayload, ...extraFields },
              { merge: true }
            );
            usedExtendedFallback = true;
          } catch (modErr) {
            if (!isPermissionDenied(modErr)) throw modErr;
            await setDoc(
              doc(db, 'companySettings', docId),
              { ...companySettingsCorePayload, ...extraFields },
              { merge: true }
            );
            usedExtendedFallback = true;
            modulesBlockedByRules = true;
          }
        }
      };

      if (companyTenant?.id) {
        try {
          await updateDoc(doc(db, 'companies', companyTenant.id), companyTenantFullPayload);
        } catch (tenantErr) {
          if (!isPermissionDenied(tenantErr)) throw tenantErr;
          try {
            await updateDoc(doc(db, 'companies', companyTenant.id), companyTenantModulesPayload);
            usedExtendedFallback = true;
          } catch (modErr) {
            if (!isPermissionDenied(modErr)) throw modErr;
            await updateDoc(doc(db, 'companies', companyTenant.id), {
              ...coreIdentityPayload,
              street: combinedStreet,
            });
            usedExtendedFallback = true;
            modulesBlockedByRules = true;
          }
        }
        await writeCompanySettingsWithFallback(companyTenant.id, {
          companyId: companyTenant.id,
        });
      }
      await writeCompanySettingsWithFallback('main');

      if (modulesBlockedByRules) {
        setBanner({
          kind: 'error',
          text: 'Le regole Firestore pubblicate in Console bloccano il salvataggio dei moduli (es. Richieste Ferie e Permessi). Aggiorna le regole Firestore in Console e riprova.',
        });
      } else {
        setBanner({
          kind: 'success',
          text: usedExtendedFallback
            ? `${customSuccessText || 'Moduli e dati principali salvati.'} Per salvare anche i parametri estesi (modalità ferie/permessi o giorni di chiusura), aggiorna le regole Firestore in Console.`
            : customSuccessText || 'Dati aziendali e impostazioni salvati correttamente.',
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `companySettings/${activeCompanyId}`);
    } finally {
      savingSettingsRef.current = false;
      setSavingSettings(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    await persistSettingsForm(settingsForm);
  };

  const handleLogoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setLogoUploadError('');
    try {
      const dataUrl = await processCompanyLogoFile(file);
      setQrBrandForm((prev) => ({ ...prev, logoDataUrl: dataUrl }));
    } catch (err) {
      setLogoUploadError(
        err instanceof Error ? err.message : 'Impossibile caricare il logo.'
      );
    }
  };

  const handleSaveQrBrand = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingQrBrand(true);
    setLogoUploadError('');
    const qrPayload = {
      companyName:
        qrBrandForm.companyName.trim().slice(0, 120) ||
        company.companyName ||
        'Azienda',
      logoDataUrl: qrBrandForm.logoDataUrl || '',
      qrTagline: qrBrandForm.qrTagline.trim().slice(0, 120),
      qrTheme: qrBrandForm.qrTheme,
      qrCenterLogo: qrBrandForm.qrCenterLogo,
      updatedAt: serverTimestamp(),
    };

    try {
      if (companyTenant?.id) {
        await updateDoc(doc(db, 'companies', companyTenant.id), qrPayload);
        await setDoc(
          doc(db, 'companySettings', companyTenant.id),
          {
            ...qrPayload,
            companyId: companyTenant.id,
          },
          { merge: true }
        );
      }
      await setDoc(
        doc(db, 'companySettings', 'main'),
        qrPayload,
        { merge: true }
      );
      setBanner({
        kind: 'success',
        text: 'Personalizzazione QR aziendale (logo, nome e tema) salvata.',
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `companySettings/${activeCompanyId}`);
    } finally {
      setSavingQrBrand(false);
    }
  };

  const navItems: {
    id: AdminTab;
    label: string;
    icon: typeof LayoutDashboard;
    badge?: number;
  }[] = [
    { id: 'settings', label: 'Dati Azienda', icon: Building2 },
    { id: 'overview', label: 'Panoramica', icon: LayoutDashboard },
    { id: 'employees', label: 'Dipendenti e Contratti', icon: Users },
    { id: 'terminals', label: 'Terminali QR', icon: QrCode },
    { id: 'logs', label: 'Registro Timbrature', icon: Clock },
    { id: 'leaves', label: 'Ferie, ROL, Malattia, Infortuni', icon: CalendarClock },
    { id: 'reports', label: 'Report e Esportazioni', icon: FileSpreadsheet },
    { id: 'modules', label: 'Attivazione Moduli e Form', icon: SlidersHorizontal },
    { id: 'audit', label: 'Auto-Audit & Sicurezza', icon: ShieldCheck },
    {
      id: 'trash',
      label: 'Cestino',
      icon: Trash2,
      badge: totalTrashCount > 0 ? totalTrashCount : undefined,
    },
  ];

  const activeTabLabel =
    navItems.find((n) => n.id === activeTab)?.label ?? 'Panoramica';

  return (
    <div className="min-h-[calc(100vh-57px)] flex flex-col bg-[#F7F7F5] dark:bg-[#141210] transition-colors">
      {/* Superadmin Assist Mode Banner - Sticky, high-visibility red alert */}
      {isSuperadminAssistMode && (
        <div className="sticky top-below-header z-40 bg-gradient-to-r from-red-950 via-red-900 to-red-950 text-white px-4 sm:px-6 px-safe py-2.5 sm:py-3 grid grid-cols-1 sm:grid-cols-3 items-center gap-2 sm:gap-3 border-b-2 border-red-500 shadow-xl shrink-0">
          <div className="flex items-center justify-center sm:justify-start gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-red-600 flex items-center justify-center shrink-0 shadow-md ring-2 ring-red-400/50">
              <AlertTriangle className="w-4 h-4 text-white animate-pulse" />
            </div>
            <span className="font-extrabold text-red-200 text-xs sm:text-sm tracking-wide uppercase">
              MODALITÀ ASSISTENZA
            </span>
          </div>
          <div className="text-center min-w-0">
            <strong className="text-yellow-300 font-bold text-base sm:text-lg tracking-tight truncate block">
              {companyTenant?.companyName || company.companyName}
            </strong>
          </div>
          <div className="flex justify-center sm:justify-end">
            {onExitAssistMode && (
              <button
                type="button"
                onClick={onExitAssistMode}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-bold text-white bg-red-600 hover:bg-red-500 active:bg-red-700 border border-red-400/80 rounded-lg transition-all shadow-md active:scale-95 shrink-0"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Torna alla Console Master</span>
              </button>
            )}
          </div>
        </div>
      )}

      <div className="flex-1 flex">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:flex w-64 shrink-0 flex-col bg-white dark:bg-[#1D1A17] border-r border-slate-200 dark:border-[#332D27] p-4 pl-safe justify-between">
          <nav className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateToTab(item.id)}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors text-left whitespace-nowrap ${
                    active
                      ? 'bg-[#2D251F] dark:bg-[#D63F34] text-white'
                      : 'text-slate-600 dark:text-[#B8B0A6] hover:text-slate-900 dark:hover:text-[#F5F3EE] hover:bg-slate-100 dark:hover:bg-[#26221E]'
                  }`}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.badge !== undefined && (
                    <span
                      className={`text-[11px] font-mono font-bold px-2 py-0.5 rounded-full ${
                        active
                          ? 'bg-white/20 text-white'
                          : 'bg-[#D63F34]/15 text-[#D63F34] dark:bg-[#D63F34]/25 dark:text-red-300'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="pt-4 border-t border-slate-200 dark:border-[#332D27] text-xs text-slate-500 dark:text-[#B8B0A6] space-y-2.5 px-2">
            <div className="space-y-0.5">
              <div className="font-semibold text-slate-800 dark:text-[#F5F3EE] truncate">
                {companyTenant?.companyName || company.companyName}
              </div>
              <div className="truncate">
                {isSuperadminAssistMode ? 'Superadmin Assistenza' : 'Admin Aziendale'}: {actorAdminName}
              </div>
            </div>
            {onOpenLegalModal && (
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] pt-1 border-t border-slate-100 dark:border-[#332D27]">
                <button
                  type="button"
                  onClick={() => onOpenLegalModal('privacy')}
                  className="inline-flex items-center gap-1 hover:text-[#D63F34] transition-colors"
                >
                  <Shield className="w-3 h-3" />
                  Privacy GDPR
                </button>
                <button
                  type="button"
                  onClick={() => onOpenLegalModal('gps')}
                  className="inline-flex items-center gap-1 hover:text-[#D63F34] transition-colors"
                >
                  <Lock className="w-3 h-3" />
                  GPS Art. 4
                </button>
                <button
                  type="button"
                  onClick={() => onOpenLegalModal('cookies')}
                  className="inline-flex items-center gap-1 hover:text-[#D63F34] transition-colors"
                >
                  <Cookie className="w-3 h-3" />
                  Cookie
                </button>
              </div>
            )}
          </div>
        </aside>

        {/* Mobile Nav Drawer */}
        {mobileNavOpen && (
          <div className="fixed inset-0 z-40 lg:hidden flex">
            <div
              className="fixed inset-0 bg-slate-900/50"
              onClick={() => setMobileNavOpen(false)}
            />
            <aside className="relative w-72 max-w-[80vw] bg-white dark:bg-[#1D1A17] h-full border-r border-slate-200 dark:border-[#332D27] p-4 pl-safe flex flex-col justify-between gap-2 z-50">
              <div className="space-y-2">
                <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-[#332D27]">
                  <span className="text-sm font-semibold text-slate-900 dark:text-[#F5F3EE]">
                    Menu Amministrazione
                  </span>
                  <button
                    type="button"
                    onClick={() => setMobileNavOpen(false)}
                    className="p-1.5 text-slate-500 dark:text-[#B8B0A6] hover:text-slate-900 dark:hover:text-[#F5F3EE]"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
                {navItems.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        navigateToTab(item.id);
                        setMobileNavOpen(false);
                      }}
                      className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 text-sm font-medium rounded-lg text-left ${
                        active
                          ? 'bg-[#2D251F] dark:bg-[#D63F34] text-white'
                          : 'text-slate-700 dark:text-[#B8B0A6] hover:bg-slate-100 dark:hover:bg-[#26221E]'
                      }`}
                    >
                      <span className="flex items-center gap-3">
                        <Icon className="w-4 h-4 shrink-0" />
                        <span>{item.label}</span>
                      </span>
                      {item.badge !== undefined && (
                        <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded-full bg-[#D63F34]/15 text-[#D63F34] dark:bg-white/20 dark:text-white">
                          {item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              {onOpenLegalModal && (
                <div className="pt-3 border-t border-slate-200 dark:border-[#332D27] flex flex-wrap gap-2 text-xs text-slate-500 dark:text-[#B8B0A6]">
                  <button
                    type="button"
                    onClick={() => {
                      setMobileNavOpen(false);
                      onOpenLegalModal('privacy');
                    }}
                    className="hover:underline"
                  >
                    Privacy GDPR
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileNavOpen(false);
                      onOpenLegalModal('gps');
                    }}
                    className="hover:underline"
                  >
                    GPS Art. 4
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileNavOpen(false);
                      onOpenLegalModal('cookies');
                    }}
                    className="hover:underline"
                  >
                    Cookie
                  </button>
                </div>
              )}
            </aside>
          </div>
        )}

        {/* Main Content */}
        <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8 px-safe-page space-y-6">
          {/* Contextual Header */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-2.5 sm:gap-3 flex-wrap">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                className="lg:hidden p-2 border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#1D1A17] rounded-lg text-slate-700 dark:text-[#F5F3EE]"
                aria-label="Apri menu"
              >
                <Menu className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={handleGoBackTab}
                disabled={tabHistory.length === 0 && activeTab === 'overview'}
                title={
                  tabHistory.length > 0
                    ? `Torna a ${navItems.find((n) => n.id === tabHistory[tabHistory.length - 1])?.label ?? 'pagina precedente'}`
                    : activeTab !== 'overview'
                      ? 'Torna a Panoramica'
                      : 'Nessuna pagina precedente'
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-[#F5F3EE] bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-lg hover:bg-slate-100 dark:hover:bg-[#26221E] disabled:opacity-40 disabled:pointer-events-none transition-colors shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Torna indietro</span>
              </button>
              <h1 className="text-xl font-bold text-slate-900 dark:text-[#F5F3EE] tracking-tight">
                {activeTabLabel}
              </h1>
            </div>

          <div className="flex items-center gap-2 shrink-0">
            {activeTab === 'employees' && (
              <button
                type="button"
                onClick={openCreateEmployee}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                Nuovo Dipendente
              </button>
            )}
            {activeTab === 'terminals' && (
              <button
                type="button"
                onClick={openCreateTerminal}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                Nuovo Terminale QR
              </button>
            )}
            {activeTab === 'logs' && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => openCloseForgottenPunch()}
                  disabled={employees.length === 0 || terminals.length === 0}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-amber-950 bg-amber-400 hover:bg-amber-300 rounded-lg disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                >
                  <Clock className="w-4 h-4" />
                  Chiudi Timbratura (Dimenticata)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const defaultEmpId = sortedCompanyEmployees[0]?.id || '';
                    const defaultTermId = terminals[0]?.id || '';
                    setManualLogError('');
                    setManualLogMode('shift');
                    setManualShiftForm({
                      employeeId: defaultEmpId,
                      terminalId: defaultTermId,
                      startDate: todayIso,
                      endDate: todayIso,
                      inTime1: '09:00',
                      outTime1: '13:00',
                      hasSecondShift: false,
                      inTime2: '15:00',
                      outTime2: '19:00',
                      note: 'Inserimento manuale amministrazione',
                    });
                    setManualLogForm({
                      employeeId: defaultEmpId,
                      terminalId: defaultTermId,
                      type: 'IN',
                      date: todayIso,
                      time: '09:00',
                      note: 'Inserimento manuale amministrazione',
                      forgottenExit: false,
                    });
                    setManualLogOpen(true);
                  }}
                  disabled={employees.length === 0 || terminals.length === 0}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus className="w-4 h-4" />
                  Timbratura Manuale
                </button>
              </div>
            )}
            {activeTab === 'leaves' && (
              <button
                type="button"
                onClick={() => {
                  const targetEmpId = adminLeaveForm.employeeId || employees[0]?.id || '';
                  const targetEmp = employees.find((x) => x.id === targetEmpId);
                  const dailyH = computeEmployeeDailyHours(targetEmp);
                  const companyClosures: CompanyClosuresConfig = {
                    closureFullDays: settingsForm.closureFullDays,
                    closureHalfDays: settingsForm.closureHalfDays,
                  };
                  const breakdown = computeLeavePeriodBreakdown(
                    todayIso,
                    todayIso,
                    dailyH,
                    companyClosures,
                    activeLeaveAutoExcludeRest
                  );
                  setAdminPermitTimeFrom('');
                  setAdminPermitTimeTo('');
                  setAdminLeaveForm((prev) => ({
                    ...prev,
                    employeeId: targetEmpId,
                    startDate: todayIso,
                    endDate: todayIso,
                    hours:
                      prev.type === 'riposo'
                        ? '0'
                        : prev.type === 'permesso' && activeLeavePermitMode === 'hours_only'
                          ? String(snapHoursToStep(Math.min(4, dailyH), activeLeavePermitStep))
                          : String(breakdown.computedHours),
                  }));
                  setLeaveModalOpen(true);
                }}
                disabled={employees.length === 0}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                Registra Assenza / Malattia
              </button>
            )}
            {activeTab === 'trash' && totalTrashCount > 0 && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {selectedTrashCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setConfirmTrashAction({ kind: 'delete_selected' })}
                    className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#D63F34] rounded-lg hover:bg-[#BC3329] transition-colors whitespace-nowrap shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                    Elimina i selezionati ({selectedTrashCount})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setConfirmTrashAction({ kind: 'empty_trash' })}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-red-700 rounded-lg hover:bg-red-800 transition-colors whitespace-nowrap shrink-0"
                >
                  <Trash2 className="w-4 h-4" />
                  Svuota Cestino ({totalTrashCount})
                </button>
              </div>
            )}
          </div>
        </div>

        {banner && (
          <div
            className={`px-4 py-3 rounded-xl border text-sm flex items-center justify-between gap-3 ${
              banner.kind === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/50 text-emerald-900 dark:text-emerald-200'
                : 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800/50 text-red-900 dark:text-red-200'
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

        {provisionedCreds && (
          <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-700/60 rounded-xl p-4 space-y-2.5 text-sm text-amber-950 dark:text-amber-100">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex items-start gap-2.5">
                <KeyRound className="w-5 h-5 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold">
                    Credenziali Provvisorie pronte per {provisionedCreds.employeeName}
                  </div>
                  <p className="text-xs text-amber-900 dark:text-amber-200 mt-0.5">
                    {provisionedCreds.alreadyExisted
                      ? 'Questa email era già presente in Firebase Auth: il profilo è stato collegato. Se non ricorda la password, invia il reset email dal tasto Resetta Password nella riga del dipendente.'
                      : 'Copia e consegna ora questa password provvisoria (non viene salvata in chiaro nel database). Al primo accesso il dipendente imposterà la propria password personale.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setProvisionedCreds(null)}
                className="text-xs font-medium underline text-amber-900 dark:text-amber-200 shrink-0"
              >
                Chiudi
              </button>
            </div>
            <div className="bg-white dark:bg-[#1D1A17] border border-amber-200 dark:border-amber-800 rounded-lg px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="space-y-1 font-mono">
                <div>
                  <span className="text-slate-500 dark:text-[#B8B0A6]">Email: </span>
                  <strong className="select-all text-slate-900 dark:text-[#F5F3EE]">
                    {provisionedCreds.email}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-[#B8B0A6]">Password provvisoria: </span>
                  <strong className="select-all text-slate-900 dark:text-[#F5F3EE]">
                    {provisionedCreds.tempPassword}
                  </strong>
                </div>
                {provisionedCreds.verificationEmailSent && (
                  <div className="text-[11px] font-sans text-emerald-700 dark:text-emerald-400">
                    Email di conferma inviata a {provisionedCreds.email}.
                  </div>
                )}
              </div>
              {!provisionedCreds.alreadyExisted && (
                <button
                  type="button"
                  onClick={() => void handleCopyProvisionedCreds()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#2D251F] dark:bg-[#D63F34] text-white rounded-lg hover:opacity-90 shrink-0"
                >
                  {copiedProvisionedCreds ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  {copiedProvisionedCreds ? 'Credenziali copiate' : 'Copia credenziali'}
                </button>
              )}
            </div>
          </div>
        )}

        {/* OVERVIEW TAB */}
        {activeTab === 'overview' && (
          <div className="space-y-6">
            <div className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-[#332D27]">
              <div className="p-5 space-y-1">
                <div className="text-xs font-medium text-slate-500 dark:text-[#B8B0A6]">
                  Dipendenti Registrati
                </div>
                <div className="text-2xl font-semibold text-slate-900 dark:text-[#F5F3EE] font-mono tabular-nums">
                  {employees.filter((e) => e.status === 'active').length}
                </div>
                <div className="text-xs text-slate-500 dark:text-[#B8B0A6] tabular-nums">
                  In attesa attivazione: {pendingEmployees.length}
                </div>
              </div>
              <div className="p-5 space-y-1">
                <div className="text-xs font-medium text-slate-500 dark:text-[#B8B0A6]">
                  In Servizio Oggi
                </div>
                <div className="text-2xl font-semibold text-emerald-700 dark:text-emerald-400 font-mono tabular-nums">
                  {currentlyClockedIn.length}
                </div>
                <div className="text-xs text-slate-500 dark:text-[#B8B0A6]">
                  Turni aperti con timbratura QR
                </div>
              </div>
              <div className="p-5 space-y-1">
                <div className="text-xs font-medium text-slate-500 dark:text-[#B8B0A6]">
                  Richieste da Approvare
                </div>
                <div className="text-2xl font-semibold text-amber-700 dark:text-amber-400 font-mono tabular-nums">
                  {pendingLeaves.length}
                </div>
                <div className="text-xs text-slate-500 dark:text-[#B8B0A6]">
                  Ferie, permessi, malattia o infortuni
                </div>
              </div>
              <div className="p-5 space-y-1">
                <div className="text-xs font-medium text-slate-500 dark:text-[#B8B0A6]">
                  Terminali QR Attivi
                </div>
                <div className="text-2xl font-semibold text-slate-900 dark:text-[#F5F3EE] font-mono tabular-nums">
                  {terminals.filter((t) => t.active).length}
                </div>
                <div className="text-xs text-slate-500 dark:text-[#B8B0A6]">
                  Su {terminals.length} configurati
                </div>
              </div>
            </div>

            {pastOpenShifts.length > 0 && (
              <section className="bg-amber-50/70 dark:bg-amber-950/20 border border-amber-300 dark:border-amber-800/60 rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-amber-200 dark:border-amber-800/50 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" />
                    <h2 className="text-sm font-semibold text-amber-950 dark:text-amber-200">
                      Turni Aperti Senza Uscita ({pastOpenShifts.length})
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => openCloseForgottenPunch()}
                    disabled={terminals.length === 0}
                    className="px-3 py-1.5 text-xs font-semibold text-amber-950 bg-amber-300 hover:bg-amber-200 rounded-lg whitespace-nowrap"
                  >
                    Chiudi Timbratura
                  </button>
                </div>
                <ul className="divide-y divide-amber-200/70 dark:divide-amber-800/40">
                  {pastOpenShifts.map((s) => (
                    <li
                      key={s.id}
                      className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                    >
                      <div>
                        <span className="font-semibold text-slate-900 dark:text-[#F5F3EE]">
                          {s.employeeName}
                        </span>{' '}
                        <span className="text-slate-600 dark:text-[#B8B0A6]">
                          ({s.badgeCode}) · Entrata il{' '}
                          <span className="font-mono font-semibold">
                            {formatDateIT(s.date)}
                          </span>{' '}
                          alle{' '}
                          <span className="font-mono font-semibold">
                            {formatTimeIT(s.inTimeMs)}
                          </span>{' '}
                          su {s.inTerminal}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            const inLog = activeLogs.find((l) => l.id === s.inLogId);
                            if (inLog) {
                              openEditLogModal(inLog);
                            }
                          }}
                          className="px-2.5 py-1.5 font-semibold text-blue-700 dark:text-blue-300 bg-white dark:bg-[#26221E] border border-blue-200 dark:border-blue-800/60 hover:bg-blue-50 rounded-lg whitespace-nowrap inline-flex items-center gap-1"
                        >
                          <Pencil className="w-3 h-3" />
                          Modifica orario
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            openCloseForgottenPunch({
                              employeeId: s.employeeId,
                              date: s.date,
                              terminalId: s.inTerminalId,
                            })
                          }
                          className="px-3 py-1.5 font-semibold text-white bg-[#D63F34] hover:bg-[#BC3329] rounded-lg whitespace-nowrap"
                        >
                          Chiudi uscita dimenticata
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
              {/* Present Today (Full Day Record) */}
              <section className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-[#F5F3EE]">
                      Presenti in Sede Oggi ({formatDateIT(todayIso)})
                    </h2>
                    <span className="text-xs font-mono text-slate-500 dark:text-[#B8B0A6] tabular-nums">
                      ({todayWorkRecords.length}{' '}
                      {todayWorkRecords.length === 1 ? 'persona' : 'persone'})
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => openCloseForgottenPunch()}
                      disabled={employees.length === 0 || terminals.length === 0}
                      className="text-xs font-semibold text-amber-700 dark:text-[#F8D477] hover:underline disabled:opacity-50"
                    >
                      Chiudi timbratura
                    </button>
                    <button
                      type="button"
                      onClick={() => navigateToTab('logs')}
                      className="text-xs font-medium text-blue-700 dark:text-[#E6A100] hover:underline"
                    >
                      Vedi registro completo
                    </button>
                  </div>
                </div>
                {todayWorkRecords.length === 0 ? (
                  <p className="p-6 text-xs text-slate-500 dark:text-[#B8B0A6] text-center">
                    Nessun dipendente presente oggi.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-[#332D27] text-xs font-medium text-slate-500 dark:text-[#B8B0A6] bg-slate-50/70 dark:bg-[#26221E]">
                          <th className="py-2.5 px-4">Dipendente</th>
                          <th className="py-2.5 px-4">Reparto</th>
                          <th className="py-2.5 px-4">Turni Oggi</th>
                          <th className="py-2.5 px-4 text-right">Ore</th>
                          <th className="py-2.5 px-4 text-right">Azione</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-[#332D27] text-sm">
                        {todayWorkRecords.map((rec) => {
                          const latestShift = rec.shifts[rec.shifts.length - 1];
                          return (
                            <tr
                              key={rec.key}
                              className="hover:bg-slate-50/70 dark:hover:bg-[#26221E]/60"
                            >
                              <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-[#F5F3EE] whitespace-nowrap">
                                {rec.employeeName}
                              </td>
                              <td className="py-2.5 px-4 text-xs text-slate-600 dark:text-[#B8B0A6]">
                                {rec.department}
                              </td>
                              <td className="py-2.5 px-4 text-xs">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {rec.shifts.map((sh) => (
                                    <span
                                      key={sh.id}
                                      className={`font-mono tabular-nums px-2 py-0.5 rounded-md ${
                                        sh.isOpen
                                          ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 font-semibold'
                                          : 'bg-slate-100 dark:bg-[#26221E] text-slate-700 dark:text-[#F5F3EE]'
                                      }`}
                                    >
                                      {sh.label}
                                    </span>
                                  ))}
                                </div>
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono text-xs font-semibold text-slate-900 dark:text-[#F5F3EE] tabular-nums whitespace-nowrap">
                                {formatMinutesAsHHMM(rec.totalMinutes)}
                              </td>
                              <td className="py-2.5 px-4 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1.5">
                                  {rec.openShift ? (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const inLog = activeLogs.find(
                                            (l) => l.id === rec.openShift!.inLogId
                                          );
                                          if (inLog) openEditLogModal(inLog);
                                        }}
                                        title="Correggi orario di entrata del turno in corso"
                                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/40 hover:bg-blue-100 dark:hover:bg-blue-900/40 border border-blue-200 dark:border-blue-800/50 rounded-md transition-colors"
                                      >
                                        <Pencil className="w-3 h-3" />
                                        Modifica entrata
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          openCloseForgottenPunch({
                                            employeeId: rec.employeeId,
                                            date: rec.date,
                                            terminalId: rec.openShift!.inTerminalId,
                                          })
                                        }
                                        className="px-2.5 py-1 text-[11px] font-semibold text-amber-950 bg-amber-200 hover:bg-amber-300 rounded-md"
                                      >
                                        Chiudi uscita
                                      </button>
                                    </>
                                  ) : (
                                    latestShift && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const targetLog = activeLogs.find(
                                            (l) => l.id === latestShift.inLogId
                                          );
                                          if (targetLog) openEditLogModal(targetLog);
                                        }}
                                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/40 hover:bg-blue-100 dark:hover:bg-blue-900/40 border border-blue-200 dark:border-blue-800/50 rounded-md transition-colors"
                                      >
                                        <Pencil className="w-3 h-3" />
                                        Modifica
                                      </button>
                                    )
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              {/* Pending Approvals */}
              <section className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-[#F5F3EE]">
                    Azioni in Attesa
                  </h2>
                  <button
                    type="button"
                    onClick={() => navigateToTab('leaves')}
                    className="text-xs font-medium text-blue-700 dark:text-[#E6A100] hover:underline"
                  >
                    Gestisci assenze
                  </button>
                </div>

                {pendingEmployees.length === 0 && pendingLeaves.length === 0 ? (
                  <p className="p-6 text-xs text-slate-500 dark:text-[#B8B0A6] text-center">
                    Nessuna registrazione o richiesta in sospeso.
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-100 dark:divide-[#332D27]">
                    {pendingEmployees.map((emp) => (
                      <li
                        key={emp.id}
                        className="px-5 py-3 flex items-center justify-between gap-3 text-xs"
                      >
                        <div>
                          <div className="font-semibold text-slate-900 dark:text-[#F5F3EE]">
                            Nuova registrazione: {emp.firstName} {emp.lastName}
                          </div>
                          <div className="text-slate-500 dark:text-[#B8B0A6]">
                            {emp.email} · Reparto {emp.department}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleQuickApproveEmployee(emp)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 font-medium text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 whitespace-nowrap shrink-0"
                        >
                          <UserCheck className="w-3.5 h-3.5" />
                          Attiva
                        </button>
                      </li>
                    ))}
                    {pendingLeaves.map((req) => (
                      <li
                        key={req.id}
                        className="px-5 py-3 flex items-center justify-between gap-3 text-xs"
                      >
                        <div>
                          <div className="font-semibold text-slate-900 dark:text-[#F5F3EE]">
                            {leaveTypeLabel(req.type)} · {req.employeeName} (
                            <span className="font-mono tabular-nums">
                              {req.hours} h
                            </span>
                            )
                          </div>
                          <div className="text-slate-500 dark:text-[#B8B0A6] font-mono tabular-nums">
                            {formatDateIT(req.startDate)} →{' '}
                            {formatDateIT(req.endDate)}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              void handleLeaveDecision(req, 'approved')
                            }
                            className="px-2.5 py-1.5 font-medium text-white bg-emerald-700 rounded-lg hover:bg-emerald-800"
                          >
                            Approva
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void handleLeaveDecision(req, 'rejected')
                            }
                            className="px-2.5 py-1.5 font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800/50 rounded-lg hover:bg-red-100"
                          >
                            Rifiuta
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>

            {/* Storico Lavoro Dipendenti */}
            <section className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-[#F5F3EE]">
                    Storico Lavoro Dipendenti
                  </h2>
                  <span className="text-xs font-mono text-slate-600 dark:text-[#B8B0A6] tabular-nums">
                    {historyRecordsData.uniqueEmployeesCount} dipendenti ·{' '}
                    {historyRecordsData.totalShifts} turni ·{' '}
                    {formatMinutesAsHHMM(historyRecordsData.totalMinutes)} (
                    {(historyRecordsData.totalMinutes / 60).toFixed(2)} h)
                  </span>
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const rawS = historyDraftStart || historyDraftEnd || todayIso;
                    const rawE = historyDraftEnd || historyDraftStart || todayIso;
                    const s = rawS <= rawE ? rawS : rawE;
                    const end = rawE >= rawS ? rawE : rawS;
                    setHistoryDraftStart(s);
                    setHistoryDraftEnd(end);
                    setHistoryFilterStart(s);
                    setHistoryFilterEnd(end);
                    setHistoryFilterDept(historyDraftDept);
                    setHistoryShowAll(false);
                  }}
                  className="flex flex-wrap items-end gap-3 bg-slate-50/70 dark:bg-[#26221E]/70 border border-slate-200 dark:border-[#332D27] rounded-xl p-4"
                >
                  <div className="w-full sm:w-[175px] shrink-0">
                    <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1.5">
                      Dal
                    </label>
                    <input
                      type="date"
                      value={historyDraftStart}
                      onClick={openNativeDatePicker}
                      onChange={(e) => setHistoryDraftStart(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#1D1A17] text-slate-900 dark:text-[#F5F3EE] rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                    />
                  </div>
                  <div className="w-full sm:w-[175px] shrink-0">
                    <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1.5">
                      Al
                    </label>
                    <input
                      type="date"
                      value={historyDraftEnd}
                      onClick={openNativeDatePicker}
                      onChange={(e) => setHistoryDraftEnd(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#1D1A17] text-slate-900 dark:text-[#F5F3EE] rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                    />
                  </div>
                  <div className="w-full sm:w-[200px] shrink-0">
                    <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1.5">
                      Reparto
                    </label>
                    <select
                      value={historyDraftDept}
                      onChange={(e) => {
                        const val = e.target.value;
                        setHistoryDraftDept(val);
                        setHistoryFilterDept(val);
                        setHistoryShowAll(false);
                      }}
                      className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] rounded-lg bg-white dark:bg-[#1D1A17] text-slate-900 dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                    >
                      <option value="all">Tutti i reparti</option>
                      {departments.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="relative z-10 flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="submit"
                      className="min-h-[38px] px-5 py-2 text-xs font-semibold text-white bg-[#2D251F] dark:bg-[#D63F34] rounded-lg hover:opacity-90 active:scale-95 transition-all cursor-pointer whitespace-nowrap"
                    >
                      OK
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setHistoryDraftStart(lastYearSameDateIso);
                        setHistoryDraftEnd(lastYearSameDateIso);
                        setHistoryFilterStart(lastYearSameDateIso);
                        setHistoryFilterEnd(lastYearSameDateIso);
                        setHistoryShowAll(false);
                      }}
                      className="min-h-[38px] px-3 py-2 text-xs font-semibold text-slate-700 dark:text-[#F5F3EE] bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-lg hover:bg-slate-100 dark:hover:bg-[#332D27] cursor-pointer whitespace-nowrap"
                    >
                      Anno scorso
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setHistoryDraftStart(last7DaysStartIso);
                        setHistoryDraftEnd(todayIso);
                        setHistoryFilterStart(last7DaysStartIso);
                        setHistoryFilterEnd(todayIso);
                        setHistoryShowAll(false);
                      }}
                      className="min-h-[38px] px-3 py-2 text-xs font-semibold text-slate-700 dark:text-[#F5F3EE] bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-lg hover:bg-slate-100 dark:hover:bg-[#332D27] cursor-pointer whitespace-nowrap"
                    >
                      Ultimi 7 gg
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const prev = getPreviousMonthBounds();
                        setHistoryDraftStart(prev.start);
                        setHistoryDraftEnd(prev.end);
                        setHistoryFilterStart(prev.start);
                        setHistoryFilterEnd(prev.end);
                        setHistoryShowAll(false);
                      }}
                      className="min-h-[38px] px-3 py-2 text-xs font-semibold text-slate-700 dark:text-[#F5F3EE] bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-lg hover:bg-slate-100 dark:hover:bg-[#332D27] cursor-pointer whitespace-nowrap"
                    >
                      Mese scorso
                    </button>
                  </div>
                </form>
              </div>

              {historyRecordsData.records.length === 0 ? (
                <p className="p-6 text-xs text-slate-500 dark:text-[#B8B0A6] text-center">
                  Nessun turno lavorato registrato per il periodo selezionato (
                  {historyRecordsData.start === historyRecordsData.end
                    ? formatDateIT(historyRecordsData.start)
                    : `${formatDateIT(historyRecordsData.start)} – ${formatDateIT(historyRecordsData.end)}`}
                  ).
                </p>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-[#332D27] text-xs font-medium text-slate-500 dark:text-[#B8B0A6] bg-slate-50/70 dark:bg-[#26221E]">
                          <th className="py-2.5 px-4">Data</th>
                          <th className="py-2.5 px-4">Dipendente</th>
                          <th className="py-2.5 px-4">Reparto</th>
                          <th className="py-2.5 px-4">Turni Svolti</th>
                          <th className="py-2.5 px-4">Terminale</th>
                          <th className="py-2.5 px-4 text-right">Ore Lavorate</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-[#332D27] text-xs">
                        {(historyShowAll
                          ? historyRecordsData.records
                          : historyRecordsData.records.slice(0, 30)
                        ).map((rec) => {
                          const dayCount =
                            historyRecordsData.peopleCountByDate.get(rec.date) || 0;
                          return (
                            <tr
                              key={rec.key}
                              className="hover:bg-slate-50/70 dark:hover:bg-[#26221E]/60"
                            >
                              <td className="py-2.5 px-4 whitespace-nowrap">
                                <span className="font-mono text-slate-800 dark:text-[#F5F3EE] tabular-nums">
                                  {formatDateIT(rec.date)}
                                </span>{' '}
                                <span className="text-slate-500 dark:text-[#B8B0A6]">
                                  ({formatShortWeekdayIT(rec.date)})
                                </span>
                                <span className="ml-2 inline-block text-[11px] font-medium px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#26221E] text-slate-600 dark:text-[#B8B0A6]">
                                  {dayCount}{' '}
                                  {dayCount === 1 ? 'presente' : 'presenti'}
                                </span>
                              </td>
                              <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-[#F5F3EE] whitespace-nowrap">
                                {rec.employeeName}
                              </td>
                              <td className="py-2.5 px-4 text-slate-600 dark:text-[#B8B0A6]">
                                {rec.department}
                              </td>
                              <td className="py-2.5 px-4">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {rec.shifts.map((sh) => (
                                    <span
                                      key={sh.id}
                                      className={`font-mono tabular-nums px-2 py-0.5 rounded-md ${
                                        sh.isOpen
                                          ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 font-semibold'
                                          : 'bg-slate-100 dark:bg-[#26221E] text-slate-700 dark:text-[#F5F3EE]'
                                      }`}
                                    >
                                      {sh.label}
                                    </span>
                                  ))}
                                </div>
                              </td>
                              <td className="py-2.5 px-4 text-slate-600 dark:text-[#B8B0A6]">
                                {rec.terminalsLabel || '-'}
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono font-semibold text-slate-900 dark:text-[#F5F3EE] tabular-nums whitespace-nowrap">
                                {formatMinutesAsHHMM(rec.totalMinutes)} (
                                {(rec.totalMinutes / 60).toFixed(2)} h)
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  {!historyShowAll && historyRecordsData.records.length > 30 && (
                    <div className="px-5 py-3 border-t border-slate-200 dark:border-[#332D27] text-center">
                      <button
                        type="button"
                        onClick={() => setHistoryShowAll(true)}
                        className="text-xs font-semibold text-blue-700 dark:text-[#E6A100] hover:underline"
                      >
                        Mostra tutte le {historyRecordsData.records.length} righe
                      </button>
                    </div>
                  )}
                </>
              )}
            </section>
          </div>
        )}

        {/* EMPLOYEES & CONTRACTS TAB */}
        {activeTab === 'employees' && (
          <div className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] flex flex-wrap items-center justify-between gap-3">
              <div className="relative w-full sm:w-80">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={empSearch}
                  onChange={(e) => setEmpSearch(e.target.value)}
                  placeholder="Cerca nome, email, matricola o reparto..."
                  className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                />
              </div>
              <span className="text-xs text-slate-500 dark:text-[#B8B0A6] tabular-nums">
                {filteredEmployees.length} dipendenti visualizzati
              </span>
            </div>

            {filteredEmployees.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <p className="text-sm font-medium text-slate-700 dark:text-[#F5F3EE]">
                  Nessun dipendente trovato
                </p>
                <p className="text-xs text-slate-500 dark:text-[#B8B0A6]">
                  Aggiungi un nuovo dipendente con i parametri contrattuali per abilitarlo al sistema QR.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-[#332D27] text-xs font-medium text-slate-500 dark:text-[#B8B0A6] bg-slate-50/70 dark:bg-[#26221E]">
                      <th className="py-2.5 px-4">Dipendente</th>
                      <th className="py-2.5 px-4">Matricola</th>
                      <th className="py-2.5 px-4">Reparto</th>
                      <th className="py-2.5 px-4">Contratto</th>
                      <th className="py-2.5 px-4 text-right">Ore/Sett.</th>
                      <th className="py-2.5 px-4 text-right">Ferie/Anno</th>
                      <th className="py-2.5 px-4 text-right">ROL/Anno</th>
                      <th className="py-2.5 px-4">Stato</th>
                      <th className="py-2.5 px-4 text-right">Azioni</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-[#332D27] text-sm">
                    {filteredEmployees.map((emp) => (
                      <tr key={emp.id} className="hover:bg-slate-50/70 dark:hover:bg-[#26221E]/60">
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-900 dark:text-[#F5F3EE]">
                            {emp.firstName} {emp.lastName}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-[#B8B0A6]">{emp.email}</div>
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-slate-700 dark:text-[#B8B0A6]">
                          {emp.badgeCode}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-700 dark:text-[#B8B0A6]">
                          {emp.department}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-700 dark:text-[#B8B0A6]">
                          <div>{contractTypeLabel(emp.contractType)}</div>
                          <div className="text-slate-500 dark:text-[#8E867D]">{emp.ccnlLevel}</div>
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs text-slate-900 dark:text-[#F5F3EE] tabular-nums">
                          {emp.weeklyHours} h ({emp.workDaysPerWeek} gg)
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs text-slate-900 dark:text-[#F5F3EE] tabular-nums">
                          {emp.annualVacationDays} gg
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs text-slate-900 dark:text-[#F5F3EE] tabular-nums">
                          {emp.annualPermitHours} h
                        </td>
                        <td className="py-3 px-4 text-xs font-medium">
                          <div className="flex flex-col items-start gap-1">
                            {emp.status === 'active' ? (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/50">
                                <CheckCircle2 className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                                Attivo
                              </span>
                            ) : emp.status === 'pending' ? (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/50">
                                <Clock className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                                In attesa
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-300 border border-red-200 dark:border-red-800/50">
                                <PauseCircle className="w-3 h-3 text-red-600 dark:text-red-400" />
                                Sospeso
                              </span>
                            )}
                            {emp.mustChangePassword && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/50">
                                <KeyRound className="w-2.5 h-2.5" />
                                Cambio password al 1° accesso
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {emp.status === 'pending' && (
                              <button
                                type="button"
                                onClick={() => void handleQuickApproveEmployee(emp)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 border border-emerald-200 dark:border-emerald-800/50 rounded-lg transition-colors"
                              >
                                <UserCheck className="w-3.5 h-3.5" />
                                Attiva
                              </button>
                            )}

                            {emp.status === 'active' && (
                              <button
                                type="button"
                                disabled={suspendingEmpId === emp.id}
                                onClick={() => void handleToggleSuspendEmployee(emp, 'suspended')}
                                title="Sospendi dipendente prima di un'eventuale cancellazione"
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 border border-amber-200 dark:border-amber-800/50 rounded-lg transition-colors disabled:opacity-50"
                              >
                                <PauseCircle className="w-3.5 h-3.5" />
                                {suspendingEmpId === emp.id ? 'Sospensione...' : 'Sospendi'}
                              </button>
                            )}

                            {emp.status === 'suspended' && (
                              <button
                                type="button"
                                disabled={suspendingEmpId === emp.id}
                                onClick={() => void handleToggleSuspendEmployee(emp, 'active')}
                                title="Riattiva dipendente"
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 border border-emerald-200 dark:border-emerald-800/50 rounded-lg transition-colors disabled:opacity-50"
                              >
                                <PlayCircle className="w-3.5 h-3.5" />
                                {suspendingEmpId === emp.id ? 'Attivazione...' : 'Riattiva'}
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => setViewingEmp(emp)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-slate-700 dark:text-[#F5F3EE] bg-slate-100 dark:bg-[#26221E] hover:bg-slate-200 dark:hover:bg-[#332D27] border border-slate-300 dark:border-[#332D27] rounded-lg transition-colors"
                              title="Consulta dati anagrafici e contrattuali"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              Consulta
                            </button>

                            <button
                              type="button"
                              onClick={() => openEditEmployee(emp)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/40 hover:bg-blue-100 border border-blue-200 dark:border-blue-800/50 rounded-lg transition-colors"
                            >
                              Contratto
                            </button>

                            <button
                              type="button"
                              onClick={() => openResetPasswordModal(emp)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-950/60 border border-amber-200 dark:border-amber-800/50 rounded-lg transition-colors"
                              title="Gestisci cambio password e invia email di reset"
                            >
                              <KeyRound className="w-3.5 h-3.5" />
                              Resetta Password
                            </button>

                            <button
                              type="button"
                              onClick={() => setEmpToDelete(emp)}
                              className="p-1.5 text-slate-400 hover:text-red-700 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 rounded-lg transition-colors"
                              title="Opzioni eliminazione / sospensione definitiva"
                              aria-label={`Elimina ${emp.firstName} ${emp.lastName}`}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* TERMINALS QR TAB */}
        {activeTab === 'terminals' && (
          <div className="space-y-6">
            {/* Customizer Studio for Unified Company HD QR */}
            <form
              onSubmit={handleSaveQrBrand}
              className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl p-5 space-y-4"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 dark:border-[#332D27] pb-4">
                <div>
                  <h2 className="text-base font-semibold text-slate-900 dark:text-[#F5F3EE]">
                    QR Code Unico HD — Personalizzazione Azienda & Logo
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-[#B8B0A6] mt-0.5">
                    Ogni terminale genera <strong>un unico QR Code ad alta definizione</strong> valido per tutti i dipendenti: inquadrandolo si registrano sia l’Entrata sia l’Uscita.
                  </p>
                </div>
                <button
                  type="submit"
                  disabled={savingQrBrand}
                  className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-[#D63F34] rounded-lg hover:bg-slate-800 dark:hover:bg-[#b53228] disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {savingQrBrand ? 'Salvataggio...' : 'Salva Personalizzazione'}
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
                <div className="md:col-span-4 space-y-3">
                  <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6]">
                    Logo Aziendale (PNG, JPG o WebP)
                  </label>
                  <div className="flex items-center gap-3">
                    <div className="w-16 h-16 rounded-xl border border-slate-200 dark:border-[#332D27] bg-slate-50 dark:bg-[#26221E] flex items-center justify-center overflow-hidden shrink-0">
                      {qrBrandForm.logoDataUrl ? (
                        <img
                          src={qrBrandForm.logoDataUrl}
                          alt="Anteprima logo azienda"
                          className="w-full h-full object-contain p-1.5"
                        />
                      ) : (
                        <ImageIcon className="w-6 h-6 text-slate-400" />
                      )}
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-[#F5F3EE] bg-white dark:bg-[#26221E] border border-slate-200 dark:border-[#332D27] rounded-lg hover:bg-slate-50 dark:hover:bg-[#332D27] cursor-pointer">
                        <Upload className="w-3.5 h-3.5" />
                        {qrBrandForm.logoDataUrl ? 'Cambia logo' : 'Carica logo'}
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={(e) => void handleLogoFileChange(e)}
                          className="hidden"
                        />
                      </label>
                      {qrBrandForm.logoDataUrl && (
                        <button
                          type="button"
                          onClick={() =>
                            setQrBrandForm((prev) => ({ ...prev, logoDataUrl: '' }))
                          }
                          className="text-left text-[11px] font-medium text-red-700 dark:text-red-400 hover:underline"
                        >
                          Rimuovi logo
                        </button>
                      )}
                    </div>
                  </div>
                  <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-[#B8B0A6] cursor-pointer pt-1">
                    <input
                      type="checkbox"
                      checked={qrBrandForm.qrCenterLogo}
                      onChange={(e) =>
                        setQrBrandForm((prev) => ({
                          ...prev,
                          qrCenterLogo: e.target.checked,
                        }))
                      }
                      className="rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                    />
                    Inserisci logo anche al centro del QR Code
                  </label>
                  {logoUploadError && (
                    <p className="text-xs text-red-700 dark:text-red-400">{logoUploadError}</p>
                  )}
                </div>

                <div className="md:col-span-5 space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                      Nome Azienda sul Cartello
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={120}
                      value={qrBrandForm.companyName}
                      onChange={(e) =>
                        setQrBrandForm((prev) => ({
                          ...prev,
                          companyName: e.target.value,
                        }))
                      }
                      placeholder="Es. Studio Rossi S.r.l."
                      className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                      Messaggio / Istruzione sul Cartello
                    </label>
                    <input
                      type="text"
                      maxLength={120}
                      value={qrBrandForm.qrTagline}
                      onChange={(e) =>
                        setQrBrandForm((prev) => ({
                          ...prev,
                          qrTagline: e.target.value,
                        }))
                      }
                      placeholder="Es. Inquadra all'ingresso e all'uscita"
                      className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                    />
                  </div>
                </div>

                <div className="md:col-span-3 space-y-2">
                  <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-[#B8B0A6]">
                    <Palette className="w-3.5 h-3.5" />
                    Stile Cartello HD
                  </label>
                  <div className="grid grid-cols-1 gap-1.5">
                    {(
                      [
                        { id: 'bauhaus', label: 'Bauhaus (Ocra & Rosso)' },
                        { id: 'classic', label: 'Classico (Blu & Ardesia)' },
                        { id: 'emerald', label: 'Smeraldo (Verde & Oro)' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() =>
                          setQrBrandForm((prev) => ({ ...prev, qrTheme: opt.id }))
                        }
                        className={`px-3 py-2 text-left text-xs font-medium rounded-lg border transition-colors ${
                          qrBrandForm.qrTheme === opt.id
                            ? 'bg-slate-900 dark:bg-[#D63F34] text-white border-slate-900 dark:border-[#D63F34]'
                            : 'bg-white dark:bg-[#26221E] text-slate-700 dark:text-[#B8B0A6] border-slate-200 dark:border-[#332D27] hover:bg-slate-50 dark:hover:bg-[#332D27]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </form>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
              {terminals.length === 0 ? (
                <div className="col-span-full bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl p-8 text-center space-y-2">
                  <p className="text-sm font-medium text-slate-700 dark:text-[#F5F3EE]">
                    Nessun terminale QR configurato
                  </p>
                  <p className="text-xs text-slate-500 dark:text-[#B8B0A6]">
                    Crea un terminale QR per generare il codice da stampare ed esporre all’ingresso aziendale.
                  </p>
                </div>
              ) : (
                terminals.map((term) => (
                  <div
                    key={term.id}
                    className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl p-5 flex flex-col justify-between gap-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h3 className="text-base font-semibold text-slate-900 dark:text-[#F5F3EE]">
                          {term.name}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-[#B8B0A6] mt-0.5">
                          {term.location} ·{' '}
                          <span
                            className={
                              term.active
                                ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                                : 'text-red-700 dark:text-red-400 font-medium'
                            }
                          >
                            {term.active ? 'Attivo' : 'Disattivato'}
                          </span>
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setTermToDelete(term)}
                        className="p-1.5 text-slate-400 hover:text-red-700 dark:hover:text-red-400 rounded-lg"
                        aria-label={`Elimina ${term.name}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    <QrCodeDisplay
                      terminal={term}
                      companyName={qrBrandForm.companyName}
                      logoDataUrl={qrBrandForm.logoDataUrl}
                      tagline={qrBrandForm.qrTagline}
                      theme={qrBrandForm.qrTheme}
                      centerLogo={qrBrandForm.qrCenterLogo}
                      size={180}
                    />

                    {/* Live 6-digit TOTP Code Box */}
                    {(() => {
                      const liveTotp = totpByTerminal[term.id];
                      const pct = liveTotp
                        ? Math.round((liveTotp.remainingSeconds / TOTP_PERIOD_SECONDS) * 100)
                        : 100;
                      return (
                        <div className="rounded-xl bg-slate-900 dark:bg-[#26221E] text-white p-3.5 space-y-2 border border-slate-800 dark:border-[#332D27]">
                          <div className="flex items-center justify-between text-[11px] text-slate-300">
                            <span className="inline-flex items-center gap-1 font-semibold">
                              <KeyRound className="w-3.5 h-3.5 text-amber-400" />
                              Codice Verifica 6 Cifre ({TOTP_PERIOD_SECONDS}s)
                            </span>
                            <span className="font-mono tabular-nums text-amber-300 font-semibold">
                              {liveTotp ? `${liveTotp.remainingSeconds}s` : `${TOTP_PERIOD_SECONDS}s`}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span
                              draggable={false}
                              onCopy={(e) => e.preventDefault()}
                              onCut={(e) => e.preventDefault()}
                              onContextMenu={(e) => e.preventDefault()}
                              onDragStart={(e) => e.preventDefault()}
                              className="font-mono text-2xl font-bold tracking-[0.28em] tabular-nums text-white select-none cursor-default"
                            >
                              {liveTotp ? liveTotp.code : '------'}
                            </span>
                            <button
                              type="button"
                              onClick={() => setKioskTerminal(term)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-slate-900 bg-amber-400 hover:bg-amber-300 rounded-lg whitespace-nowrap shrink-0"
                            >
                              <Maximize2 className="w-3 h-3" />
                              Display Sede
                            </button>
                          </div>
                          <div className="w-full h-1.5 bg-slate-700 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-amber-400 transition-all duration-500"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          {!settingsForm.totpCheckEnabled && (
                            <div className="text-[11px] text-amber-300/90 font-medium pt-0.5">
                              {settingsForm.gpsRandomCodeEnabled
                                ? 'Display Sede disattivato · Attivo codice random automatico su app via GPS + QR'
                                : 'Controllo numerico Display Sede disattivato nelle Impostazioni Azienda'}
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    <div className="text-xs text-slate-600 dark:text-[#B8B0A6] flex items-center justify-between gap-2 bg-slate-50 dark:bg-[#26221E] border border-slate-200 dark:border-[#332D27] rounded-lg px-3 py-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <MapPin
                          className={`w-3.5 h-3.5 shrink-0 ${
                            term.geoEnabled ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-400'
                          }`}
                        />
                        <span className="truncate">
                          {term.geoEnabled
                            ? `Geofence · raggio ${term.radiusMeters ?? DEFAULT_GEOFENCE_METERS} m`
                            : 'Anti-fake GPS attivo (senza raggio)'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => openEditTerminal(term)}
                        className="font-medium text-blue-700 dark:text-[#E6A100] hover:underline whitespace-nowrap shrink-0"
                      >
                        Configura GPS
                      </button>
                    </div>

                    {terminalCardFeedback?.id === term.id && (
                      <div
                        className={`text-xs rounded-lg px-3 py-2 border ${
                          terminalCardFeedback.kind === 'error'
                            ? 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800/50 text-red-800 dark:text-red-200'
                            : 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/50 text-emerald-800 dark:text-emerald-200'
                        }`}
                      >
                        {terminalCardFeedback.text}
                      </div>
                    )}

                    <div className="pt-3 border-t border-slate-200 dark:border-[#332D27] flex items-center justify-between gap-2 text-xs">
                      <span className="font-mono text-slate-600 dark:text-[#B8B0A6]">
                        ID QR: {term.qrSecret}
                      </span>
                      <button
                        type="button"
                        disabled={togglingTerminalId === term.id}
                        onClick={() => void handleToggleTerminal(term)}
                        className={`px-3 py-1.5 rounded-lg font-semibold whitespace-nowrap shrink-0 transition-colors disabled:opacity-50 ${
                          term.active
                            ? 'text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 hover:bg-red-100 border border-red-200 dark:border-red-800/50'
                            : 'text-white bg-emerald-700 hover:bg-emerald-800 shadow-xs'
                        }`}
                      >
                        {togglingTerminalId === term.id
                          ? 'Salvataggio...'
                          : term.active
                            ? 'Disattiva'
                            : 'Attiva Terminale'}
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* ATTENDANCE LOGS TAB */}
        {activeTab === 'logs' && (
          <div className="space-y-6">
            {/* Automatic Anomalies Detection & Resolution Panel */}
            <section className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <AlertTriangle
                    className={`w-4 h-4 ${
                      currentMonthAnomalies.length > 0
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-emerald-700 dark:text-emerald-400'
                    }`}
                  />
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-[#F5F3EE]">
                    Anomalie Automatiche Rilevate (Mese Corrente)
                  </h2>
                </div>
                <span className="text-xs font-semibold text-slate-600 dark:text-[#B8B0A6] tabular-nums">
                  {currentMonthAnomalies.length === 0
                    ? 'Nessuna anomalia aperta'
                    : `${currentMonthAnomalies.length} giornate da verificare`}
                </span>
              </div>
              {currentMonthAnomalies.length === 0 ? (
                <p className="p-5 text-xs text-emerald-800 dark:text-emerald-300 bg-emerald-50/50 dark:bg-emerald-950/20">
                  Tutte le timbrature, le uscite e le assenze contrattuali del mese risultano coerenti e validate.
                </p>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-[#332D27]">
                  {currentMonthAnomalies.map((row) => (
                    <li
                      key={row.id}
                      className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="font-semibold text-slate-900 dark:text-[#F5F3EE]">
                          {formatDateIT(row.date)} · {row.employeeName}
                        </div>
                        <div className="text-red-700 dark:text-red-400">{row.notesAndAnomalies}</div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {row.logIds.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              const targetLog = activeLogs.find((l) => l.id === row.logIds[0]);
                              if (targetLog) openEditLogModal(targetLog);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/50 hover:bg-blue-100 rounded-lg"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            Modifica orario
                          </button>
                        )}
                        {row.logIds.length > 0 && (
                          <button
                            type="button"
                            disabled={resolvingLogKey === row.id}
                            onClick={() => void handleApproveLogs(row.logIds, row.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg disabled:opacity-50"
                          >
                            <ShieldCheck className="w-3.5 h-3.5" />
                            Approva da Responsabile
                          </button>
                        )}
                        {row.anomalyKinds.includes('missing_out') && (
                          <button
                            type="button"
                            onClick={() => openCompleteExitForRow(row)}
                            className="px-2.5 py-1.5 font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/50 hover:bg-blue-100 rounded-lg"
                          >
                            Completa Uscita
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openLinkLeaveForRow(row)}
                          className="px-2.5 py-1.5 font-semibold text-slate-700 dark:text-[#F5F3EE] bg-slate-100 dark:bg-[#26221E] hover:bg-slate-200 dark:hover:bg-[#332D27] rounded-lg"
                        >
                          Collega Giustificativo
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {(() => {
              const filteredLogsList = activeLogs
                .filter(
                  (log) =>
                    (!logsFilterStart || log.date >= logsFilterStart) &&
                    (!logsFilterEnd || log.date <= logsFilterEnd) &&
                    (logsFilterEmpId === 'all' || log.employeeId === logsFilterEmpId)
                )
                .sort((a, b) => b.timestampMs - a.timestampMs);

              const logsPageSize = 20;
              const totalLogPages = Math.ceil(filteredLogsList.length / logsPageSize) || 1;
              const safeLogsPage = Math.min(logsPage, totalLogPages);
              const paginatedLogsList = filteredLogsList.slice(
                (safeLogsPage - 1) * logsPageSize,
                safeLogsPage * logsPageSize
              );
              const hasAdminModifiedLogs = paginatedLogsList.some(isAdminModifiedLog);

              const applyLogsFilter = () => {
                let nextStart = logsDraftStart;
                let nextEnd = logsDraftEnd;
                if (nextStart && nextEnd && nextStart > nextEnd) {
                  [nextStart, nextEnd] = [nextEnd, nextStart];
                  setLogsDraftStart(nextStart);
                  setLogsDraftEnd(nextEnd);
                }
                setLogsFilterStart(nextStart);
                setLogsFilterEnd(nextEnd);
                setLogsFilterEmpId(logsDraftEmpId);
                setLogsPage(1);
              };

              const hasPendingLogsFilterChanges =
                logsDraftStart !== logsFilterStart ||
                logsDraftEnd !== logsFilterEnd ||
                logsDraftEmpId !== logsFilterEmpId;

              return (
            <div className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-[#F5F3EE]">
                    Storico Timbrature Entrata / Uscita
                  </h2>
                  <div className="flex items-center gap-3">
                    <span className="text-xs text-slate-500 dark:text-[#B8B0A6] tabular-nums">
                      {filteredLogsList.length} / {activeLogs.length} eventi attivi
                    </span>
                    {trashedLogs.length > 0 && (
                      <button
                        type="button"
                        onClick={() => navigateToTab('trash')}
                        className="text-xs font-semibold text-[#D63F34] hover:underline"
                      >
                        Cestino ({trashedLogs.length}) →
                      </button>
                    )}
                  </div>
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    applyLogsFilter();
                  }}
                  className="flex flex-wrap items-end gap-3 bg-slate-50/70 dark:bg-[#26221E]/70 border border-slate-200 dark:border-[#332D27] rounded-xl p-4"
                >
                  <div className="w-full sm:w-[220px] shrink-0">
                    <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1.5">
                      Dipendente
                    </label>
                    <select
                      value={logsDraftEmpId}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        setLogsDraftEmpId(nextId);
                        setLogsFilterEmpId(nextId);
                        setLogsPage(1);
                      }}
                      className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] rounded-lg bg-white dark:bg-[#1D1A17] text-slate-900 dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                    >
                      <option value="all">Tutti i dipendenti</option>
                      {sortedCompanyEmployees.map((emp) => (
                        <option key={emp.id} value={emp.id}>
                          {emp.lastName} {emp.firstName}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="w-full sm:w-[175px] shrink-0">
                    <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1.5">
                      Periodo Dal
                    </label>
                    <input
                      type="date"
                      value={logsDraftStart}
                      onClick={openNativeDatePicker}
                      onChange={(e) => setLogsDraftStart(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#1D1A17] text-slate-900 dark:text-[#F5F3EE] rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                    />
                  </div>
                  <div className="w-full sm:w-[175px] shrink-0">
                    <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1.5">
                      Periodo Al
                    </label>
                    <input
                      type="date"
                      value={logsDraftEnd}
                      onClick={openNativeDatePicker}
                      onChange={(e) => setLogsDraftEnd(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#1D1A17] text-slate-900 dark:text-[#F5F3EE] rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                    />
                  </div>
                  <div className="relative z-10 flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={applyLogsFilter}
                      className={`min-h-[38px] px-5 py-2 text-xs font-semibold text-white rounded-lg active:scale-95 transition-all cursor-pointer whitespace-nowrap ${
                        hasPendingLogsFilterChanges
                          ? 'bg-emerald-600 hover:bg-emerald-700 ring-2 ring-emerald-500/30'
                          : 'bg-[#2D251F] dark:bg-[#D63F34] hover:opacity-90'
                      }`}
                    >
                      OK
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const cur = getMonthBounds();
                        setLogsDraftStart(cur.start);
                        setLogsDraftEnd(cur.end);
                        setLogsFilterStart(cur.start);
                        setLogsFilterEnd(cur.end);
                        setLogsPage(1);
                      }}
                      className="min-h-[38px] px-3 py-2 text-xs font-semibold text-slate-700 dark:text-[#F5F3EE] bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-lg hover:bg-slate-100 dark:hover:bg-[#332D27] cursor-pointer whitespace-nowrap"
                    >
                      Mese corrente
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const prev = getPreviousMonthBounds();
                        setLogsDraftStart(prev.start);
                        setLogsDraftEnd(prev.end);
                        setLogsFilterStart(prev.start);
                        setLogsFilterEnd(prev.end);
                        setLogsPage(1);
                      }}
                      className="min-h-[38px] px-3 py-2 text-xs font-semibold text-slate-700 dark:text-[#F5F3EE] bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-lg hover:bg-slate-100 dark:hover:bg-[#332D27] cursor-pointer whitespace-nowrap"
                    >
                      Mese scorso
                    </button>
                    {(logsFilterStart ||
                      logsFilterEnd ||
                      logsFilterEmpId !== 'all' ||
                      logsDraftStart ||
                      logsDraftEnd ||
                      logsDraftEmpId !== 'all') && (
                      <button
                        type="button"
                        onClick={() => {
                          setLogsDraftStart('');
                          setLogsDraftEnd('');
                          setLogsDraftEmpId('all');
                          setLogsFilterStart('');
                          setLogsFilterEnd('');
                          setLogsFilterEmpId('all');
                          setLogsPage(1);
                        }}
                        className="min-h-[38px] px-3 py-2 text-xs font-semibold text-[#D63F34] bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800/50 rounded-lg hover:bg-red-100 cursor-pointer whitespace-nowrap"
                      >
                        Reset
                      </button>
                    )}
                  </div>
                </form>
              </div>

              {filteredLogsList.length === 0 ? (
                <p className="p-8 text-center text-xs text-slate-500 dark:text-[#B8B0A6]">
                  {activeLogs.length === 0
                    ? 'Nessuna timbratura attiva presente nel registro.'
                    : 'Nessuna timbratura trovata nel periodo selezionato.'}
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-[#332D27] text-xs font-medium text-slate-500 dark:text-[#B8B0A6] bg-slate-50/70 dark:bg-[#26221E]">
                        <th className="py-2.5 px-4">Data</th>
                        <th className="py-2.5 px-4">Ora</th>
                        <th className="py-2.5 px-4">Dipendente</th>
                        <th className="py-2.5 px-4">Tipo</th>
                        <th className="py-2.5 px-4">Terminale</th>
                        <th className="py-2.5 px-4">Origine / Sync</th>
                        <th className="py-2.5 px-4">Posizione GPS</th>
                        <th className="py-2.5 px-4">Stato</th>
                        {hasAdminModifiedLogs && (
                          <th className="py-2.5 px-4">Modifica Admin</th>
                        )}
                        <th className="py-2.5 px-4 text-right">Azioni</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-[#332D27] text-sm">
                      {paginatedLogsList.map((log) => {
                          const sessMeta = sessionByLogId.get(log.id);
                          const status =
                            log.validationStatus || sessMeta?.status || 'valid';
                          const reasons =
                            log.anomalyReason ||
                            sessMeta?.reasons.join(' · ') ||
                            '';
                          const forgotten = isForgottenCloseNote(log.note);
                          const isManual = log.source === 'admin_manual';
                          const adminModified = isAdminModifiedLog(log);
                          return (
                            <tr
                              key={log.id}
                              className={
                                forgotten
                                  ? 'bg-amber-50/50 dark:bg-amber-950/15 hover:bg-amber-50 dark:hover:bg-amber-950/25'
                                  : 'hover:bg-slate-50/70 dark:hover:bg-[#26221E]/60'
                              }
                            >
                              <td className="py-2.5 px-4 font-mono text-xs text-slate-700 dark:text-[#B8B0A6] tabular-nums whitespace-nowrap">
                                {formatDateIT(log.date)}
                              </td>
                              <td className="py-2.5 px-4 font-mono text-xs text-slate-900 dark:text-[#F5F3EE] tabular-nums">
                                {formatTimeIT(log.timestampMs)}
                              </td>
                              <td className="py-2.5 px-4 text-xs whitespace-nowrap">
                                <span className="font-medium text-slate-900 dark:text-[#F5F3EE]">
                                  {log.employeeName}
                                </span>
                              </td>
                              <td className="py-2.5 px-4 text-xs font-semibold">
                                <span
                                  className={
                                    log.type === 'IN'
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : 'text-slate-800 dark:text-[#F5F3EE]'
                                  }
                                >
                                  {log.type === 'IN' ? 'ENTRATA' : 'USCITA'}
                                </span>
                              </td>
                              <td className="py-2.5 px-4 text-xs text-slate-700 dark:text-[#B8B0A6]">
                                {log.terminalName}
                              </td>
                              <td className="py-2.5 px-4 text-xs text-slate-500 dark:text-[#B8B0A6] whitespace-nowrap">
                                <div>
                                  {log.source === 'admin_manual'
                                    ? 'Manuale Admin'
                                    : log.source === 'qr_camera'
                                      ? 'Camera QR'
                                      : log.source === 'qr_file'
                                        ? 'Immagine QR'
                                        : 'Codice Terminale'}
                                </div>
                                {log.offlineSynced && (
                                  <div className="text-[11px] text-amber-700 dark:text-amber-400 font-medium">
                                    Sync offline
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 px-4 text-xs whitespace-nowrap">
                                <span
                                  className={
                                    log.geoStatus === 'verified' ||
                                    (log.geoStatus === 'not_required' &&
                                      typeof log.distanceMeters === 'number' &&
                                      log.distanceMeters > 0)
                                      ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                                      : log.geoStatus === 'unavailable'
                                        ? 'text-amber-700 dark:text-amber-400'
                                        : 'text-slate-500 dark:text-[#B8B0A6]'
                                  }
                                >
                                  {formatGeoStatusLabel(
                                    log.geoStatus,
                                    log.distanceMeters
                                  )}
                                </span>
                              </td>
                              <td className="py-2.5 px-4 text-xs">
                                <div className="flex flex-col gap-0.5">
                                  <span
                                    className={`inline-block font-semibold px-2 py-0.5 rounded-md text-[11px] w-fit whitespace-nowrap ${
                                      isManual
                                        ? status === 'approved'
                                          ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                                          : 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
                                        : forgotten
                                          ? 'bg-amber-100 dark:bg-amber-950/50 text-amber-900 dark:text-amber-300'
                                          : 'bg-slate-100 dark:bg-[#26221E] text-slate-700 dark:text-[#B8B0A6]'
                                    }`}
                                  >
                                    {isManual
                                      ? status === 'approved'
                                        ? 'Approvato'
                                        : 'Timbratura modificata'
                                      : forgotten
                                        ? 'Chiusura dimenticata'
                                        : 'OK'}
                                  </span>
                                  {(log.note || reasons) && (
                                    <span className="text-[11px] text-slate-500 dark:text-[#B8B0A6] truncate max-w-[220px]">
                                      {formatAdminDisplayNote(log.note, companyAdminName, employees) || reasons}
                                    </span>
                                  )}
                                </div>
                              </td>
                              {hasAdminModifiedLogs && (
                                <td className="py-2.5 px-4 text-xs">
                                  {adminModified ? (
                                    <div className="flex flex-col gap-0.5">
                                      <span className="inline-block font-semibold px-2 py-0.5 rounded-md text-[11px] w-fit whitespace-nowrap bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-300 border border-amber-300/80 dark:border-amber-700/60">
                                        Modificato da Admin
                                      </span>
                                      {log.approvedBy && (
                                        <span className="text-[11px] text-slate-500 dark:text-[#B8B0A6] truncate max-w-[180px]">
                                          {formatAdminDisplayActor(log.approvedBy, companyAdminName, employees)}
                                        </span>
                                      )}
                                    </div>
                                  ) : (
                                    <span className="text-slate-400 dark:text-[#6B635B]">-</span>
                                  )}
                                </td>
                              )}
                              <td className="py-2.5 px-4 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => openEditLogModal(log)}
                                    title="Modifica o correggi data e orario timbratura"
                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/40 hover:bg-blue-100 dark:hover:bg-blue-900/40 border border-blue-200 dark:border-blue-800/50 rounded-md transition-colors"
                                  >
                                    <Pencil className="w-3 h-3" />
                                    Modifica
                                  </button>
                                  {isManual && status !== 'approved' && (
                                    <button
                                      type="button"
                                      disabled={resolvingLogKey === log.id}
                                      onClick={() =>
                                        void handleApproveLogs([log.id], log.id)
                                      }
                                      title="Approva timbratura manuale"
                                      className="px-2 py-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 border border-emerald-200 dark:border-emerald-800/50 rounded-md"
                                    >
                                      Approva
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => void handleMoveLogToTrash(log)}
                                    className="p-1 text-slate-400 hover:text-red-700 dark:hover:text-red-400"
                                    title="Sposta nel Cestino (ripristinabile)"
                                    aria-label="Sposta timbratura nel cestino"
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
              )}
              {totalLogPages > 1 && (
                <div className="px-5 py-3 border-t border-slate-200 dark:border-[#332D27] flex items-center justify-between gap-3 text-xs text-slate-600 dark:text-[#B8B0A6]">
                  <span className="tabular-nums">
                    Pagina {safeLogsPage} di {totalLogPages}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={safeLogsPage <= 1}
                      onClick={() => setLogsPage((p) => Math.max(1, p - 1))}
                      className="px-3 py-1.5 font-medium rounded-lg border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-700 dark:text-[#F5F3EE] hover:bg-slate-100 dark:hover:bg-[#332D27] disabled:opacity-40"
                    >
                      Precedente
                    </button>
                    <button
                      type="button"
                      disabled={safeLogsPage >= totalLogPages}
                      onClick={() => setLogsPage((p) => Math.min(totalLogPages, p + 1))}
                      className="px-3 py-1.5 font-medium rounded-lg border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-700 dark:text-[#F5F3EE] hover:bg-slate-100 dark:hover:bg-[#332D27] disabled:opacity-40"
                    >
                      Successiva
                    </button>
                  </div>
                </div>
              )}
            </div>
              );
            })()}
          </div>
        )}

        {/* LEAVES / SICKNESS / INJURY TAB */}
        {activeTab === 'leaves' && (() => {
          const empNameMap = new Map<string, string>();
          for (const e of employees) {
            empNameMap.set(e.id, `${e.lastName} ${e.firstName}`.trim());
          }
          for (const l of leaves) {
            if (!empNameMap.has(l.employeeId)) {
              empNameMap.set(l.employeeId, l.employeeName);
            }
          }
          const leaveEmpOptions = Array.from(empNameMap.entries())
            .map(([id, label]) => ({ id, label }))
            .sort((a, b) => a.label.localeCompare(b.label, 'it'));

          const filteredSortedLeaves = leaves
            .filter((req) =>
              leaveFilterEmpId === 'all' ? true : req.employeeId === leaveFilterEmpId
            )
            .sort((a, b) => b.startDate.localeCompare(a.startDate));

          const visibleLeaveIdSet = new Set(filteredSortedLeaves.map((r) => r.id));
          const validSelectedLeaveIds = selectedLeaveIds.filter((id) =>
            visibleLeaveIdSet.has(id)
          );
          const allVisibleLeavesSelected =
            filteredSortedLeaves.length > 0 &&
            validSelectedLeaveIds.length === filteredSortedLeaves.length;

          return (
            <div className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-[#F5F3EE]">
                    Gestione Ferie, Permessi, Malattia & Infortuni
                  </h2>
                  <button
                    type="button"
                    onClick={() => navigateToTab('settings')}
                    title="Configura nelle Impostazioni Azienda"
                    className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border transition-colors ${
                      settingsForm.leaveRequestsEnabled
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100'
                        : 'bg-slate-100 dark:bg-[#26221E] text-slate-600 dark:text-[#B8B0A6] border-slate-200 dark:border-[#332D27] hover:bg-slate-200'
                    }`}
                  >
                    {settingsForm.leaveRequestsEnabled
                      ? 'Richieste da App: Attivate'
                      : 'Richieste da App: Disattivate'}
                  </button>
                </div>
                <span className="text-xs text-slate-500 dark:text-[#B8B0A6] tabular-nums">
                  {leaveFilterEmpId === 'all'
                    ? `${leaves.length} pratiche totali`
                    : `${filteredSortedLeaves.length} di ${leaves.length} pratiche`}
                </span>
              </div>

              {/* Filter & Bulk Action Bar */}
              <div className="px-5 py-3 border-b border-slate-200 dark:border-[#332D27] bg-slate-50/60 dark:bg-[#26221E]/50 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <label
                    htmlFor="leaves-filter-employee"
                    className="text-xs font-medium text-slate-600 dark:text-[#B8B0A6]"
                  >
                    Dipendente:
                  </label>
                  <select
                    id="leaves-filter-employee"
                    value={leaveFilterEmpId}
                    onChange={(e) => {
                      setLeaveFilterEmpId(e.target.value);
                      setSelectedLeaveIds([]);
                    }}
                    className="min-h-[36px] px-3 py-1.5 text-xs font-medium border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#1D1A17] text-slate-900 dark:text-[#F5F3EE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#D63F34]/30 focus:border-[#D63F34]"
                  >
                    <option value="all">Tutti i dipendenti</option>
                    {leaveEmpOptions.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  {leaveFilterEmpId !== 'all' && (
                    <button
                      type="button"
                      onClick={() => {
                        setLeaveFilterEmpId('all');
                        setSelectedLeaveIds([]);
                      }}
                      className="min-h-[36px] px-3 py-1.5 text-xs font-semibold text-[#D63F34] bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800/50 rounded-lg hover:bg-red-100"
                    >
                      Reset
                    </button>
                  )}
                </div>

                {validSelectedLeaveIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmLeaveDelete({
                        kind: 'selected',
                        ids: validSelectedLeaveIds,
                      })
                    }
                    className="inline-flex items-center gap-1.5 min-h-[36px] px-3.5 py-1.5 text-xs font-semibold text-white bg-[#D63F34] hover:bg-[#BC3329] rounded-lg transition-colors whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Cancella i selezionati ({validSelectedLeaveIds.length})
                  </button>
                )}
              </div>

              {filteredSortedLeaves.length === 0 ? (
                <p className="p-8 text-center text-xs text-slate-500 dark:text-[#B8B0A6]">
                  {leaves.length === 0
                    ? 'Nessuna richiesta o assenza registrata.'
                    : 'Nessuna richiesta o assenza trovata per il dipendente selezionato.'}
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-[#332D27] text-xs font-medium text-slate-500 dark:text-[#B8B0A6] bg-slate-50/70 dark:bg-[#26221E]">
                        <th className="py-2.5 px-4 w-10">
                          <input
                            type="checkbox"
                            checked={allVisibleLeavesSelected}
                            aria-label="Seleziona tutti"
                            title="Seleziona tutti"
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedLeaveIds(filteredSortedLeaves.map((r) => r.id));
                              } else {
                                setSelectedLeaveIds([]);
                              }
                            }}
                            className="w-4 h-4 rounded border-slate-300 dark:border-[#4A4239] text-[#D63F34] focus:ring-[#D63F34] cursor-pointer"
                          />
                        </th>
                        <th className="py-2.5 px-4">Dipendente</th>
                        <th className="py-2.5 px-4">Tipologia</th>
                        <th className="py-2.5 px-4">Periodo</th>
                        <th className="py-2.5 px-4 text-right">Ore</th>
                        <th className="py-2.5 px-4">Protocollo INPS/INAIL</th>
                        <th className="py-2.5 px-4">Stato</th>
                        <th className="py-2.5 px-4 text-right">Azioni</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-[#332D27] text-sm">
                      {filteredSortedLeaves.map((req) => {
                        const isSelected = validSelectedLeaveIds.includes(req.id);
                        return (
                          <tr
                            key={req.id}
                            className={
                              isSelected
                                ? 'bg-red-50/40 dark:bg-red-950/15 hover:bg-red-50/60 dark:hover:bg-red-950/25'
                                : 'hover:bg-slate-50/70 dark:hover:bg-[#26221E]/60'
                            }
                          >
                            <td className="py-3 px-4 w-10">
                              <input
                                type="checkbox"
                                checked={isSelected}
                                aria-label={`Seleziona pratica di ${req.employeeName}`}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setSelectedLeaveIds((prev) =>
                                      prev.includes(req.id) ? prev : [...prev, req.id]
                                    );
                                  } else {
                                    setSelectedLeaveIds((prev) =>
                                      prev.filter((id) => id !== req.id)
                                    );
                                  }
                                }}
                                className="w-4 h-4 rounded border-slate-300 dark:border-[#4A4239] text-[#D63F34] focus:ring-[#D63F34] cursor-pointer"
                              />
                            </td>
                            <td className="py-3 px-4">
                              <div className="font-medium text-slate-900 dark:text-[#F5F3EE] text-xs">
                                {req.employeeName}
                              </div>
                              <div className="text-xs text-slate-500 dark:text-[#B8B0A6]">
                                {req.department}
                              </div>
                            </td>
                            <td className="py-3 px-4 text-xs font-medium text-slate-800 dark:text-[#F5F3EE]">
                              <span>{leaveTypeLabel(req.type)}</span>
                              {req.type === 'riposo' && (
                                <span className="inline-flex items-center px-1.5 py-0.5 text-[10px] font-bold font-mono rounded bg-emerald-600 text-white ml-1.5">
                                  R
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-4 font-mono text-xs text-slate-700 dark:text-[#B8B0A6] tabular-nums whitespace-nowrap">
                              {formatDateIT(req.startDate)} →{' '}
                              {formatDateIT(req.endDate)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono text-xs text-slate-900 dark:text-[#F5F3EE] tabular-nums">
                              {req.type === 'riposo' ? 'Non retribuito (R)' : `${req.hours} h`}
                            </td>
                            <td className="py-3 px-4 font-mono text-xs text-slate-600 dark:text-[#B8B0A6]">
                              <div>{req.protocolCode || '-'}</div>
                              {req.linkedLogIds && req.linkedLogIds.length > 0 && (
                                <div className="text-[11px] font-sans text-blue-700 dark:text-[#E6A100]">
                                  Collegata a {req.linkedLogIds.length} timbrature
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-4 text-xs font-medium">
                              {req.status === 'approved' ? (
                                <span className="text-emerald-700 dark:text-emerald-400">Approvato</span>
                              ) : req.status === 'rejected' ? (
                                <span className="text-red-700 dark:text-red-400">Rifiutato</span>
                              ) : (
                                <span className="text-amber-700 dark:text-amber-400">In attesa</span>
                              )}
                            </td>
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center justify-end gap-2">
                                {req.status === 'pending' ? (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleLeaveDecision(req, 'approved')
                                      }
                                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-emerald-700 rounded-md hover:bg-emerald-800"
                                    >
                                      <Check className="w-3.5 h-3.5" />
                                      Approva
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleLeaveDecision(req, 'rejected')
                                      }
                                      className="px-2.5 py-1 text-xs font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800/50 rounded-md hover:bg-red-100"
                                    >
                                      Rifiuta
                                    </button>
                                  </>
                                ) : (
                                  <span className="text-xs text-slate-400">
                                    Gestita
                                  </span>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    setConfirmLeaveDelete({ kind: 'single', req })
                                  }
                                  title="Elimina riga"
                                  aria-label={`Elimina pratica di ${req.employeeName}`}
                                  className="p-1.5 text-slate-400 hover:text-red-700 dark:text-[#B8B0A6] dark:hover:text-red-400 rounded-md hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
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
              )}
            </div>
          );
        })()}

        {/* REPORTS & EXPORTS TAB */}
        {activeTab === 'reports' && (
          <div className="space-y-6">
            {/* Filter & Export Bar */}
            <section className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-[#F5F3EE]">
                    Selezione Periodo
                  </h2>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setReportStart(todayIso);
                      setReportEnd(todayIso);
                    }}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                      reportStart === todayIso && reportEnd === todayIso
                        ? 'bg-[#2D251F] dark:bg-[#D63F34] text-white border-transparent'
                        : 'text-slate-700 dark:text-[#F5F3EE] bg-slate-100 dark:bg-[#26221E] border-slate-200 dark:border-[#332D27] hover:bg-slate-200 dark:hover:bg-[#332D27]'
                    }`}
                  >
                    Giornaliero (Oggi)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setReportStart(weekBounds.start);
                      setReportEnd(weekBounds.end);
                    }}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                      reportStart === weekBounds.start && reportEnd === weekBounds.end
                        ? 'bg-[#2D251F] dark:bg-[#D63F34] text-white border-transparent'
                        : 'text-slate-700 dark:text-[#F5F3EE] bg-slate-100 dark:bg-[#26221E] border-slate-200 dark:border-[#332D27] hover:bg-slate-200 dark:hover:bg-[#332D27]'
                    }`}
                  >
                    Settimanale
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const cur = getMonthBounds();
                      setReportStart(cur.start);
                      setReportEnd(cur.end);
                    }}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                      reportStart === monthBounds.start && reportEnd === monthBounds.end
                        ? 'bg-[#2D251F] dark:bg-[#D63F34] text-white border-transparent'
                        : 'text-slate-700 dark:text-[#F5F3EE] bg-slate-100 dark:bg-[#26221E] border-slate-200 dark:border-[#332D27] hover:bg-slate-200 dark:hover:bg-[#332D27]'
                    }`}
                  >
                    Mensile (Corrente)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const prev = getPreviousMonthBounds();
                      setReportStart(prev.start);
                      setReportEnd(prev.end);
                    }}
                    className="px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-[#F5F3EE] bg-slate-100 dark:bg-[#26221E] border border-slate-200 dark:border-[#332D27] rounded-lg hover:bg-slate-200 dark:hover:bg-[#332D27]"
                  >
                    Mese scorso
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1.5">
                    Periodo Dal (Data Inizio)
                  </label>
                  <input
                    type="date"
                    value={reportStart}
                    onClick={openNativeDatePicker}
                    onChange={(e) => setReportStart(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1.5">
                    Periodo Al (Data Fine)
                  </label>
                  <input
                    type="date"
                    value={reportEnd}
                    onClick={openNativeDatePicker}
                    onChange={(e) => setReportEnd(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                    Dipendente
                  </label>
                  <select
                    value={reportEmpId}
                    onChange={(e) => setReportEmpId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] rounded-lg bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                  >
                    <option value="all">Tutti i dipendenti</option>
                    {sortedCompanyEmployees.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.lastName} {e.firstName} ({e.badgeCode})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                    Sede / Terminale
                  </label>
                  <select
                    value={reportTerminalId}
                    onChange={(e) => setReportTerminalId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] rounded-lg bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                  >
                    <option value="all">Tutte le sedi</option>
                    {terminals.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                    Reparto
                  </label>
                  <select
                    value={reportDept}
                    onChange={(e) => setReportDept(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] rounded-lg bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                  >
                    <option value="all">Tutti i reparti</option>
                    {departments.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Payroll Cleanliness Check Banner */}
              <div
                className={`rounded-xl border p-3.5 text-xs flex flex-wrap items-center justify-between gap-3 ${
                  unresolvedReportAnomalies.length > 0
                    ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800/50 text-amber-900 dark:text-amber-200'
                    : 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/50 text-emerald-900 dark:text-emerald-200'
                }`}
              >
                <div className="space-y-0.5">
                  <div className="font-semibold flex items-center gap-1.5">
                    {unresolvedReportAnomalies.length > 0 ? (
                      <>
                        <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" />
                        <span>
                          {unresolvedReportAnomalies.length} anomalie non risolte escluse automaticamente dal tracciato buste paga
                        </span>
                      </>
                    ) : (
                      <>
                        <ShieldCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                        <span>
                          Tracciato buste paga pulito: nessuna anomalia aperta ({cleanReportPayrollRows.length} righe pronte per il consulente del lavoro)
                        </span>
                      </>
                    )}
                  </div>
                  <p className="text-[11px] opacity-90">
                    Ogni report creato viene salvato nell&rsquo;archivio qui sotto per esportarlo in CSV, Excel o PDF (e resta sempre ripristinabile dal Cestino).
                  </p>
                </div>
                {unresolvedReportAnomalies.length > 0 && (
                  <button
                    type="button"
                    onClick={() => navigateToTab('logs')}
                    className="px-3 py-1.5 font-semibold text-amber-950 bg-amber-200 hover:bg-amber-300 rounded-lg shrink-0"
                  >
                    Risolvi anomalie →
                  </button>
                )}
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-[#332D27] flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-slate-600 dark:text-[#B8B0A6]">
                  Anteprima periodo{' '}
                  <strong className="text-slate-900 dark:text-[#F5F3EE]">
                    {formatReportPeriodKindLabel(detectReportPeriodKind(reportStart, reportEnd))}
                  </strong>
                  :{' '}
                  <strong className="text-slate-900 dark:text-[#F5F3EE]">
                    {reportSummaries.length}
                  </strong>{' '}
                  dipendenti ·{' '}
                  <strong className="text-slate-900 dark:text-[#F5F3EE]">
                    {cleanReportPayrollRows.length}
                  </strong>{' '}
                  giornate pulite buste paga ·{' '}
                  <strong className="text-slate-900 dark:text-[#F5F3EE]">
                    {reportSessions.length}
                  </strong>{' '}
                  sessioni
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={savingReport}
                    onClick={openCreateReportModal}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#2D251F] dark:bg-[#D63F34] rounded-lg hover:opacity-90 disabled:opacity-50 transition-opacity whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-4 h-4" />
                    Crea Report
                  </button>
                </div>
              </div>
            </section>

            {/* Saved Reports Archive */}
            <section className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Archive className="w-4 h-4 text-[#D63F34]" />
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-[#F5F3EE]">
                      Report Creati (Archivio &amp; Esportazione)
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-[#B8B0A6] mt-0.5">
                      L&rsquo;export standard crea un file pulito Buste Paga ordinato per dipendente (senza timbrature). Attiva il flag sotto per esportare invece il file dedicato Timbrature 1–31.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-xs font-mono text-slate-500 dark:text-[#B8B0A6] tabular-nums">
                    {activeReports.length} creati
                  </span>
                  {trashedReports.length > 0 && (
                    <button
                      type="button"
                      onClick={() => navigateToTab('trash')}
                      className="text-xs font-semibold text-[#D63F34] hover:underline"
                    >
                      Cestino ({trashedReports.length}) →
                    </button>
                  )}
                </div>
              </div>

              {/* Dedicated Punches Export Flag + Dynamic Employee Dropdown */}
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-[#332D27] bg-slate-50/70 dark:bg-[#26221E]/70 flex flex-wrap items-center justify-between gap-3">
                <label className="inline-flex items-center gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={exportPunchesOnly}
                    onChange={(e) => setExportPunchesOnly(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 dark:border-[#4A423A] text-emerald-700 focus:ring-emerald-600/30"
                  />
                  <div>
                    <span className="text-xs font-semibold text-slate-900 dark:text-[#F5F3EE]">
                      Esporta le timbrature (file Excel dedicato giorni 1–31 con doppie entrate/uscite)
                    </span>
                    <p className="text-[11px] text-slate-500 dark:text-[#B8B0A6]">
                      Quando attivo, l&rsquo;esportazione Excel genera solo il foglio presenze timbrate diviso per dipendente.
                    </p>
                  </div>
                </label>

                {exportPunchesOnly && (
                  <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
                    <select
                      aria-label="Seleziona dipendente per esportazione timbrature"
                      value={validPunchExportEmployeeId}
                      onChange={(e) => setPunchExportEmployeeId(e.target.value)}
                      className="px-3 py-2 text-xs font-medium border border-slate-200 dark:border-[#332D27] rounded-lg bg-white dark:bg-[#1D1A17] text-slate-900 dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700 min-w-[220px]"
                    >
                      <option value="all">
                        Tutti i dipendenti ({sortedCompanyEmployees.length})
                      </option>
                      {sortedCompanyEmployees.map((emp) => (
                        <option key={emp.id} value={emp.id}>
                          {emp.lastName} {emp.firstName} ({emp.badgeCode})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => handleExportPunchesExcelForRange(reportStart, reportEnd)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      Scarica Excel Timbrature ({formatDateIT(reportStart)} – {formatDateIT(reportEnd)})
                    </button>
                  </div>
                )}
              </div>

              {activeReports.length === 0 ? (
                <p className="p-6 text-center text-xs text-slate-500 dark:text-[#B8B0A6]">
                  Nessun report ancora creato. Seleziona le date desiderate qui sopra e clicca &ldquo;Crea Report&rdquo;.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-[#332D27] text-xs font-medium text-slate-500 dark:text-[#B8B0A6] bg-slate-50/70 dark:bg-[#26221E]">
                        <th className="py-2.5 px-4">Titolo Report</th>
                        <th className="py-2.5 px-4">Periodo</th>
                        <th className="py-2.5 px-4 text-right">Dipendenti / Ore</th>
                        <th className="py-2.5 px-4">Creato da</th>
                        <th className="py-2.5 px-4 text-right">Esporta Report</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-[#332D27] text-xs">
                      {activeReports.map((rep) => {
                        const periodKind = detectReportPeriodKind(rep.startDate, rep.endDate);
                        return (
                        <tr key={rep.id} className="hover:bg-slate-50/70 dark:hover:bg-[#26221E]/60">
                          <td className="py-2.5 px-4 font-semibold text-slate-900 dark:text-[#F5F3EE]">
                            <div>{rep.title}</div>
                            <div className="text-[11px] font-normal text-slate-500 dark:text-[#B8B0A6]">
                              {formatReportPeriodKindLabel(periodKind)}
                            </div>
                          </td>
                          <td className="py-2.5 px-4 font-mono text-slate-700 dark:text-[#B8B0A6] whitespace-nowrap">
                            {rep.startDate === rep.endDate
                              ? formatDateIT(rep.startDate)
                              : `${formatDateIT(rep.startDate)} → ${formatDateIT(rep.endDate)}`}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-[#F5F3EE]">
                            {rep.employeeCount} dip. · {rep.totalWorkedHours.toFixed(1)}h
                          </td>
                          <td className="py-2.5 px-4 text-slate-600 dark:text-[#B8B0A6]">
                            {formatAdminDisplayActor(rep.createdBy, companyAdminName, employees) || companyAdminName}
                          </td>
                          <td className="py-2.5 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleDownloadArchivedReport(rep, 'csv')}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 dark:text-[#F5F3EE] bg-white dark:bg-[#26221E] border border-slate-200 dark:border-[#332D27] hover:bg-slate-100 dark:hover:bg-[#332D27] rounded-md"
                                title="Esporta report Buste Paga in CSV per questo periodo"
                              >
                                <Download className="w-3 h-3" />
                                Esporta CSV
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDownloadArchivedReport(rep, 'xlsx')}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md"
                                title={
                                  exportPunchesOnly
                                    ? 'Esporta file Excel dedicato alle sole Timbrature (1-31) per questo periodo'
                                    : 'Esporta report Buste Paga pulito in Excel (.xlsx) per questo periodo'
                                }
                              >
                                <FileSpreadsheet className="w-3 h-3" />
                                {exportPunchesOnly ? 'Esporta Timbrature Excel' : 'Esporta Excel'}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDownloadArchivedReport(rep, 'pdf')}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-white bg-slate-800 dark:bg-[#D63F34] hover:opacity-90 rounded-md"
                                title="Esporta report in PDF per questo periodo"
                              >
                                <FileText className="w-3 h-3" />
                                Esporta PDF
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleMoveReportToTrash(rep)}
                                className="p-1.5 text-slate-400 hover:text-red-700 dark:hover:text-red-400 rounded-md"
                                title="Sposta nel Cestino (ripristinabile)"
                                aria-label={`Sposta ${rep.title} nel cestino`}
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
              )}
            </section>

            {/* Clean Payroll Daily Preview Table */}
            <section className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-[#F5F3EE]">
                  Tracciato Giornaliero Buste Paga (Colonne Consulente del Lavoro)
                </h2>
                <span className="text-xs font-mono text-slate-600 dark:text-[#B8B0A6] tabular-nums">
                  {cleanReportPayrollRows.length} pulite / {reportPayrollRows.length} totali
                </span>
              </div>
              {reportPayrollRows.length === 0 ? (
                <p className="p-6 text-center text-xs text-slate-500 dark:text-[#B8B0A6]">
                  Nessuna giornata rilevata per i filtri selezionati.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-[#332D27] text-xs font-medium text-slate-500 dark:text-[#B8B0A6] bg-slate-50/70 dark:bg-[#26221E]">
                        <th className="py-2.5 px-4">Dipendente</th>
                        <th className="py-2.5 px-4">Data</th>
                        <th className="py-2.5 px-4 text-right">Ore Ordinarie</th>
                        <th className="py-2.5 px-4 text-right">Straordinario</th>
                        <th className="py-2.5 px-4 text-right">Ferie</th>
                        <th className="py-2.5 px-4 text-right">Permessi</th>
                        <th className="py-2.5 px-4 text-right">Malattia</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-[#332D27] text-xs">
                      {reportPayrollRows.map((row) => (
                        <tr
                          key={row.id}
                          className={
                            row.isClean
                              ? 'hover:bg-slate-50/70 dark:hover:bg-[#26221E]/60'
                              : 'bg-red-50/40 dark:bg-red-950/20'
                          }
                        >
                          <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-[#F5F3EE] whitespace-nowrap">
                            {row.employeeName}
                          </td>
                          <td className="py-2.5 px-4 font-mono text-slate-700 dark:text-[#B8B0A6] tabular-nums whitespace-nowrap">
                            {formatDateIT(row.date)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-[#F5F3EE]">
                            {row.ordinaryHours.toFixed(2)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono text-amber-700 dark:text-amber-400 tabular-nums">
                            {row.overtimeHours.toFixed(2)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-[#F5F3EE]">
                            {row.vacationHours.toFixed(2)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-[#F5F3EE]">
                            {row.permitHours.toFixed(2)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-[#F5F3EE]">
                            {row.sickHours.toFixed(2)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Summary Table */}
            <section className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl overflow-hidden space-y-3">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-[#F5F3EE]">
                    Riepilogo Ore Lavorate, Ferie, Permessi e Straordinari
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-[#B8B0A6] mt-0.5">
                    Dopo il raggiungimento delle ore giornaliere da contratto vengono segnate le ore extra / straordinari. Le ferie sono indicate sia in ore (come da busta paga) sia in giorni decimali liberi.
                  </p>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-[#332D27] text-xs font-medium text-slate-500 dark:text-[#B8B0A6] bg-slate-50/70 dark:bg-[#26221E]">
                      <th className="py-2.5 px-4">Nome e Cognome</th>
                      <th className="py-2.5 px-4">Contratto & Giornaliero</th>
                      <th className="py-2.5 px-4 text-right">Ore Lav.</th>
                      <th className="py-2.5 px-4 text-right" title="Ore lavorate oltre l'orario contrattuale giornaliero">
                        Ore Extra / Str.
                      </th>
                      <th className="py-2.5 px-4 text-right">Ferie Res. (h / gg)</th>
                      <th className="py-2.5 px-4 text-right">Perm. Res. (h)</th>
                      <th className="py-2.5 px-4 text-right">Malattia</th>
                      <th className="py-2.5 px-4 text-right">Infortunio</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-[#332D27] text-xs">
                    {reportSummaries.map((s) => (
                      <tr key={s.employee.id} className="hover:bg-slate-50/70 dark:hover:bg-[#26221E]/60">
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-slate-900 dark:text-[#F5F3EE]">
                            {s.employee.firstName} {s.employee.lastName}
                          </div>
                          <div className="text-slate-500 dark:text-[#B8B0A6]">
                            {s.employee.badgeCode} · {s.employee.department}
                          </div>
                        </td>
                        <td className="py-2.5 px-4 text-slate-700 dark:text-[#B8B0A6] tabular-nums">
                          <div>{s.employee.weeklyHours}h/sett · {s.employee.workDaysPerWeek}gg</div>
                          <div className="text-xs text-slate-500 dark:text-[#8E867D] font-mono">
                            Media: {formatHours(s.dailyStandardHours)} h/giorno
                          </div>
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono font-semibold text-slate-900 dark:text-[#F5F3EE] tabular-nums">
                          {formatHours(s.workedHours)} h
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-amber-700 dark:text-amber-400 tabular-nums font-semibold" title="Ore extra / straordinari oltre l'orario contrattuale">
                          {formatHours(s.overtimeHours)} h
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-slate-900 dark:text-[#F5F3EE] tabular-nums">
                          <div className="font-semibold">{formatHours(s.vacationBalanceHours)} h</div>
                          <div className="text-xs text-slate-500 dark:text-[#B8B0A6]">({formatHours(s.vacationBalanceDays)} gg)</div>
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-slate-900 dark:text-[#F5F3EE] tabular-nums font-semibold">
                          {formatHours(s.permitBalanceHours)} h
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-slate-700 dark:text-[#B8B0A6] tabular-nums">
                          {formatHours(s.sickHours)} h
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-red-700 dark:text-red-400 tabular-nums">
                          {formatHours(s.injuryHours)} h
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Detailed Sessions Preview */}
            <section className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27]">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-[#F5F3EE]">
                  Dettaglio Giornaliero Entrate e Uscite
                </h2>
              </div>
              {reportSessions.length === 0 ? (
                <p className="p-6 text-center text-xs text-slate-500 dark:text-[#B8B0A6]">
                  Nessuna timbratura nel periodo selezionato.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-[#332D27] text-xs font-medium text-slate-500 dark:text-[#B8B0A6] bg-slate-50/70 dark:bg-[#26221E]">
                        <th className="py-2.5 px-4">Data</th>
                        <th className="py-2.5 px-4">Dipendente</th>
                        <th className="py-2.5 px-4">Entrata</th>
                        <th className="py-2.5 px-4">Uscita</th>
                        <th className="py-2.5 px-4">Terminale</th>
                        <th className="py-2.5 px-4 text-right">Ore Fatte</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-[#332D27] text-xs">
                      {reportSessions.map((sess) => (
                        <tr key={sess.id} className="hover:bg-slate-50/70 dark:hover:bg-[#26221E]/60">
                          <td className="py-2.5 px-4 font-mono text-slate-700 dark:text-[#B8B0A6] tabular-nums">
                            {formatDateIT(sess.date)}
                          </td>
                          <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-[#F5F3EE]">
                            {sess.employeeName}
                          </td>
                          <td className="py-2.5 px-4 font-mono text-slate-900 dark:text-[#F5F3EE] tabular-nums">
                            {formatTimeIT(sess.inTimeMs)}
                          </td>
                          <td className="py-2.5 px-4 font-mono text-slate-900 dark:text-[#F5F3EE] tabular-nums">
                            {sess.outTimeMs
                              ? formatTimeIT(sess.outTimeMs)
                              : 'In corso'}
                          </td>
                          <td className="py-2.5 px-4 text-slate-600 dark:text-[#B8B0A6]">
                            {sess.inTerminal}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono font-semibold text-slate-900 dark:text-[#F5F3EE] tabular-nums">
                            {formatMinutesAsHHMM(sess.workedMinutes)}
                            {company.latePenaltyEnabled &&
                              (sess.latePenaltyMinutes ?? 0) > 0 && (
                                <div className="text-[11px] font-normal text-amber-700 dark:text-amber-400">
                                  -{sess.latePenaltyMinutes}m ritardo
                                </div>
                              )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        )}

        {/* MODULES & OPTIONAL FORMS ACTIVATION TAB */}
        {activeTab === 'modules' && (
          <form
            onSubmit={handleSaveSettings}
            className="bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl p-6 max-w-3xl space-y-6"
          >
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 dark:border-[#332D27] pb-4">
              <div>
                <h2 className="text-base font-semibold text-[#2D251F] dark:text-[#F5F3EE] flex items-center gap-2">
                  <SlidersHorizontal className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                  Attivazione Form e Moduli Opzionali
                </h2>
                <p className="text-xs text-[#6B635B] dark:text-[#B8B0A6] mt-0.5">
                  Attiva o disattiva i form di richiesta, i codici di sicurezza GPS e le regole di orario per l’azienda {companyTenant?.companyName || company.companyName}.
                </p>
              </div>
              {anyModuleVisibleInBackend && (
                <button
                  type="submit"
                  disabled={savingSettings}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-slate-900 dark:bg-[#D63F34] rounded-lg hover:bg-slate-800 dark:hover:bg-[#b53228] disabled:opacity-50 transition-colors shrink-0"
                >
                  <Save className="w-4 h-4" />
                  {savingSettings ? 'Salvataggio...' : 'Salva Impostazioni Moduli'}
                </button>
              )}
            </div>

            {!anyModuleVisibleInBackend ? (
              <div className="rounded-xl border border-slate-200 dark:border-[#332D27] bg-slate-50 dark:bg-[#26221E] p-6 text-center space-y-1.5">
                <p className="text-sm font-semibold text-slate-800 dark:text-[#F5F3EE]">
                  Nessun modulo opzionale reso operativo nel Backend
                </p>
                <p className="text-xs text-slate-600 dark:text-[#B8B0A6]">
                  Al momento nessun modulo è abilitato alla visualizzazione nel Backend aziendale. La visibilità dei moduli è gestita dalla Console Superadmin.
                </p>
              </div>
            ) : (
            <div className="space-y-4">
              {/* Module 1: Leave & Absence Requests Form */}
              {isLeaveRequestsVisibleInBackend && (
              <div className="rounded-xl border border-slate-200 dark:border-[#332D27] p-4 bg-slate-50/50 dark:bg-[#26221E]/60 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="block text-sm font-bold text-slate-900 dark:text-[#F5F3EE]">
                      1. Richieste Ferie, ROL e Assenze da App Dipendenti
                    </span>
                    <p className="text-xs text-slate-600 dark:text-[#B8B0A6] mt-0.5">
                      Abilita la sezione “Richieste” e il form “Richiedi assenza” sull’app mobile/web per i dipendenti. Se disattivato, i dipendenti non vedono il pulsante e non possono inviare richieste in autonomia: le assenze si gestiscono esclusivamente dal backend aziendale.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer shrink-0 select-none">
                    <input
                      type="checkbox"
                      checked={settingsForm.leaveRequestsEnabled}
                      onChange={(e) => {
                        const enabled = e.target.checked;
                        const nextForm = {
                          ...settingsForm,
                          leaveRequestsEnabled: enabled,
                        };
                        setSettingsForm(nextForm);
                        void persistSettingsForm(
                          nextForm,
                          enabled
                            ? 'Modulo Richieste Ferie e Permessi attivato e visibile subito nell’App Dipendenti.'
                            : 'Modulo Richieste Ferie e Permessi disattivato nell’App Dipendenti.'
                        );
                      }}
                      className="w-5 h-5 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                    />
                    <span className={`text-xs font-bold px-2.5 py-1 rounded-full ${
                      settingsForm.leaveRequestsEnabled
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                        : 'bg-slate-200 text-slate-700 dark:bg-[#332D27] dark:text-[#B8B0A6]'
                    }`}>
                      {settingsForm.leaveRequestsEnabled ? 'ATTIVATO' : 'DISATTIVATO'}
                    </span>
                  </label>
                </div>

                {/* Per-company rules for Ferie and Permessi / ROL */}
                <div className="pt-3 border-t border-slate-200/80 dark:border-[#332D27] space-y-3">
                  <div>
                    <span className="block text-xs font-bold text-slate-900 dark:text-[#F5F3EE]">
                      Regole Aziendali per Ferie e Permessi / ROL (personalizzate per {companyTenant?.companyName || company.companyName})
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
                        value={settingsForm.leavePermitMode}
                        onChange={(e) => {
                          const nextForm = {
                            ...settingsForm,
                            leavePermitMode: e.target.value as LeavePermitMode,
                          };
                          setSettingsForm(nextForm);
                          void persistSettingsForm(nextForm, 'Regola Permessi / ROL salvata.');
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
                        value={String(settingsForm.leavePermitStepHours)}
                        onChange={(e) => {
                          const nextForm = {
                            ...settingsForm,
                            leavePermitStepHours: Number(
                              e.target.value
                            ) as LeavePermitStepHours,
                          };
                          setSettingsForm(nextForm);
                          void persistSettingsForm(nextForm, 'Scatto minimo ore Permessi / ROL salvato.');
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
                        value={settingsForm.leaveVacationMode}
                        onChange={(e) => {
                          const nextForm = {
                            ...settingsForm,
                            leaveVacationMode: e.target.value as LeaveVacationMode,
                          };
                          setSettingsForm(nextForm);
                          void persistSettingsForm(nextForm, 'Regola gestione Ferie salvata.');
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
                      checked={settingsForm.leaveAutoExcludeRestDays}
                      onChange={(e) => {
                        const nextForm = {
                          ...settingsForm,
                          leaveAutoExcludeRestDays: e.target.checked,
                        };
                        setSettingsForm(nextForm);
                        void persistSettingsForm(nextForm, 'Regola esclusione riposi salvata.');
                      }}
                      className="mt-0.5 w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600 shrink-0"
                    />
                    <span>
                      Escludi automaticamente i giorni di chiusura aziendale del locale nel conteggio in ore di Ferie / Malattia / Congedo.
                    </span>
                  </label>
                </div>
              </div>
              )}

              {/* Module 2: GPS Random 6-digit Code */}
              {isGpsRandomCodeVisibleInBackend && (
              <div className="rounded-xl border border-slate-200 dark:border-[#332D27] p-4 bg-slate-50/50 dark:bg-[#26221E]/60 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="block text-sm font-bold text-slate-900 dark:text-[#F5F3EE]">
                      2. Codice Casuale GPS a 6 Cifre (senza monitor/schermo)
                    </span>
                    <p className="text-xs text-slate-600 dark:text-[#B8B0A6] mt-0.5">
                      Consente la timbratura sicura anche quando non è presente un tablet o schermo fisico acceso in azienda. Il dipendente, se presente all’interno del raggio GPS della sede aziendale, riceve un codice random a 6 cifre temporaneo direttamente nell’app per convalidare la presenza fisica in loco.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer shrink-0 select-none">
                    <input
                      type="checkbox"
                      checked={settingsForm.gpsRandomCodeEnabled}
                      onChange={(e) => {
                        const enabled = e.target.checked;
                        const nextForm = {
                          ...settingsForm,
                          gpsRandomCodeEnabled: enabled,
                        };
                        setSettingsForm(nextForm);
                        void persistSettingsForm(
                          nextForm,
                          enabled
                            ? 'Codice Casuale GPS attivato e salvato.'
                            : 'Codice Casuale GPS disattivato e salvato.'
                        );
                      }}
                      className="w-5 h-5 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                    />
                    <span className={`text-xs font-bold px-2.5 py-1 rounded-full ${
                      settingsForm.gpsRandomCodeEnabled
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                        : 'bg-slate-200 text-slate-700 dark:bg-[#332D27] dark:text-[#B8B0A6]'
                    }`}>
                      {settingsForm.gpsRandomCodeEnabled ? 'ATTIVATO' : 'DISATTIVATO'}
                    </span>
                  </label>
                </div>
              </div>
              )}

              {/* Module 3: Display Sede Tablet TOTP */}
              {isTotpCheckVisibleInBackend && (
              <div className="rounded-xl border border-slate-200 dark:border-[#332D27] p-4 bg-slate-50/50 dark:bg-[#26221E]/60 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="block text-sm font-bold text-slate-900 dark:text-[#F5F3EE]">
                      3. Controllo Display Sede (Tablet / Monitor a 6 Cifre Rotative)
                    </span>
                    <p className="text-xs text-slate-600 dark:text-[#B8B0A6] mt-0.5">
                      Attivalo solo se utilizzi tablet o monitor sempre accesi all’ingresso della sede (modalità Kiosk). Il dipendente deve leggere e digitare il codice a 6 cifre mostrato sullo schermo aziendale. Se disattivato, non serve alcun monitor o tablet acceso in azienda.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer shrink-0 select-none">
                    <input
                      type="checkbox"
                      checked={settingsForm.totpCheckEnabled}
                      onChange={(e) => {
                        const enabled = e.target.checked;
                        const nextForm = {
                          ...settingsForm,
                          totpCheckEnabled: enabled,
                        };
                        setSettingsForm(nextForm);
                        void persistSettingsForm(
                          nextForm,
                          enabled
                            ? 'Controllo Display Sede attivato e salvato.'
                            : 'Controllo Display Sede disattivato e salvato.'
                        );
                      }}
                      className="w-5 h-5 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                    />
                    <span className={`text-xs font-bold px-2.5 py-1 rounded-full ${
                      settingsForm.totpCheckEnabled
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                        : 'bg-slate-200 text-slate-700 dark:bg-[#332D27] dark:text-[#B8B0A6]'
                    }`}>
                      {settingsForm.totpCheckEnabled ? 'ATTIVATO' : 'DISATTIVATO'}
                    </span>
                  </label>
                </div>
              </div>
              )}

              {/* Module 4: Dynamic QR anti-clone */}
              {isDynamicQrReaderVisibleInBackend && (
              <div className="rounded-xl border border-slate-200 dark:border-[#332D27] p-4 bg-slate-50/50 dark:bg-[#26221E]/60 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="block text-sm font-bold text-slate-900 dark:text-[#F5F3EE]">
                      4. Lettore Sede &amp; QR Dinamico Dipendente (Anti-Clonazione)
                    </span>
                    <p className="text-xs text-slate-600 dark:text-[#B8B0A6] mt-0.5">
                      Genera QR rotativi ad aggiornamento rapido nell’app dipendenti per evitare clonazioni cartacee o screenshot scambiati tra colleghi, permettendo la scansione dai lettori fisici della sede.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer shrink-0 select-none">
                    <input
                      type="checkbox"
                      checked={settingsForm.dynamicQrReaderEnabled}
                      onChange={(e) => {
                        const enabled = e.target.checked;
                        const nextForm = {
                          ...settingsForm,
                          dynamicQrReaderEnabled: enabled,
                        };
                        setSettingsForm(nextForm);
                        void persistSettingsForm(
                          nextForm,
                          enabled
                            ? 'QR Dinamico Dipendente attivato e salvato.'
                            : 'QR Dinamico Dipendente disattivato e salvato.'
                        );
                      }}
                      className="w-5 h-5 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                    />
                    <span className={`text-xs font-bold px-2.5 py-1 rounded-full ${
                      settingsForm.dynamicQrReaderEnabled
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                        : 'bg-slate-200 text-slate-700 dark:bg-[#332D27] dark:text-[#B8B0A6]'
                    }`}>
                      {settingsForm.dynamicQrReaderEnabled ? 'ATTIVATO' : 'DISATTIVATO'}
                    </span>
                  </label>
                </div>
              </div>
              )}

              {/* Module 5: Late Penalty & Work Start */}
              {isLatePenaltyVisibleInBackend && (
              <div className="rounded-xl border border-slate-200 dark:border-[#332D27] p-4 bg-slate-50/50 dark:bg-[#26221E]/60 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="block text-sm font-bold text-slate-900 dark:text-[#F5F3EE]">
                      5. Regola Tolleranza &amp; Penalità Ritardo in Entrata
                    </span>
                    <p className="text-xs text-slate-600 dark:text-[#B8B0A6] mt-0.5">
                      Se attivato, l’orario di ingresso calcola automaticamente la decurtazione di 15 o 30 minuti in caso di timbratura oltre l’orario prestabilito. Se disattivato, non viene applicata alcuna trattenuta oraria.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer shrink-0 select-none">
                    <input
                      type="checkbox"
                      checked={settingsForm.latePenaltyEnabled}
                      onChange={(e) => {
                        const enabled = e.target.checked;
                        const nextForm = {
                          ...settingsForm,
                          latePenaltyEnabled: enabled,
                        };
                        setSettingsForm(nextForm);
                        void persistSettingsForm(
                          nextForm,
                          enabled
                            ? 'Penalità ritardo attivata e salvata.'
                            : 'Penalità ritardo disattivata e salvata.'
                        );
                      }}
                      className="w-5 h-5 rounded border-slate-300 text-red-600 focus:ring-red-600"
                    />
                    <span className={`text-xs font-bold px-2.5 py-1 rounded-full ${
                      settingsForm.latePenaltyEnabled
                        ? 'bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300'
                        : 'bg-slate-200 text-slate-700 dark:bg-[#332D27] dark:text-[#B8B0A6]'
                    }`}>
                      {settingsForm.latePenaltyEnabled ? 'ATTIVATO' : 'DISATTIVATO'}
                    </span>
                  </label>
                </div>

                {settingsForm.latePenaltyEnabled && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/40 rounded-xl p-4 mt-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-800 dark:text-[#F5F3EE] mb-1">
                        Orario ingresso previsto
                      </label>
                      <AutoTimeInput
                        required
                        ariaLabel="Orario ingresso previsto"
                        value={settingsForm.workStartTime}
                        onChange={(val) =>
                          setSettingsForm({
                            ...settingsForm,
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
                              setSettingsForm({
                                ...settingsForm,
                                latePenaltyMinutes: mins,
                              })
                            }
                            className={`min-h-[40px] px-3 py-2 text-xs font-semibold rounded-lg border transition-colors ${
                              settingsForm.latePenaltyMinutes === mins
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
              )}
            </div>
            )}

            {anyModuleVisibleInBackend && (
              <div className="pt-2 flex items-center justify-end">
                <button
                  type="submit"
                  disabled={savingSettings}
                  className="inline-flex items-center gap-1.5 px-5 py-2.5 text-sm font-bold text-white bg-slate-900 dark:bg-[#D63F34] rounded-lg hover:bg-slate-800 dark:hover:bg-[#b53228] disabled:opacity-50 transition-colors"
                >
                  <Save className="w-4 h-4" />
                  {savingSettings ? 'Salvataggio...' : 'Salva Impostazioni Moduli'}
                </button>
              </div>
            )}
          </form>
        )}

        {/* TRASH / CESTINO TAB */}
        {activeTab === 'trash' && (
          <div className="space-y-6">
            <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 rounded-xl p-4 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-3">
              <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-semibold">
                  Cestino di Protezione Dati Aziendali
                </div>
                <p>
                  Timbrature e report eliminati dalle schermate operative restano salvati qui nel database. Puoi{' '}
                  <strong>ripristinarli</strong> in qualsiasi momento oppure selezionare le voci da eliminare definitivamente.
                </p>
              </div>
            </div>

            {selectedTrashCount > 0 && (
              <div className="bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800/50 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                <span className="text-xs font-semibold text-red-900 dark:text-red-200">
                  {selectedTrashCount} {selectedTrashCount === 1 ? 'elemento selezionato' : 'elementi selezionati'} nel cestino
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedTrashLogIds([]);
                      setSelectedTrashReportIds([]);
                    }}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-[#F5F3EE] bg-white dark:bg-[#26221E] border border-slate-200 dark:border-[#332D27] rounded-lg hover:bg-slate-50 dark:hover:bg-[#332D27]"
                  >
                    Deseleziona tutto
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmTrashAction({ kind: 'delete_selected' })}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#D63F34] hover:bg-[#BC3329] rounded-lg transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Elimina i selezionati ({selectedTrashCount})
                  </button>
                </div>
              </div>
            )}

            {/* Trashed Attendance Logs */}
            <section className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] flex items-center justify-between gap-3">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-[#F5F3EE]">
                  Timbrature nel Cestino
                </h2>
                <span className="text-xs font-mono text-slate-500 dark:text-[#B8B0A6] tabular-nums">
                  {validSelectedTrashLogIds.length > 0
                    ? `${validSelectedTrashLogIds.length} sel. · `
                    : ''}
                  {trashedLogs.length} elementi
                </span>
              </div>
              {trashedLogs.length === 0 ? (
                <p className="p-6 text-center text-xs text-slate-500 dark:text-[#B8B0A6]">
                  Nessuna timbratura nel cestino.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-[#332D27] text-xs font-medium text-slate-500 dark:text-[#B8B0A6] bg-slate-50/70 dark:bg-[#26221E]">
                        <th className="py-2.5 pl-4 pr-2 w-10">
                          <input
                            type="checkbox"
                            aria-label="Seleziona tutte le timbrature nel cestino"
                            checked={
                              trashedLogs.length > 0 &&
                              validSelectedTrashLogIds.length === trashedLogs.length
                            }
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedTrashLogIds(trashedLogs.map((l) => l.id));
                              } else {
                                setSelectedTrashLogIds([]);
                              }
                            }}
                            className="w-4 h-4 rounded border-slate-300 dark:border-[#4A4139] text-[#D63F34] focus:ring-[#D63F34] cursor-pointer"
                          />
                        </th>
                        <th className="py-2.5 px-4">Data / Ora</th>
                        <th className="py-2.5 px-4">Dipendente</th>
                        <th className="py-2.5 px-4">Tipo</th>
                        <th className="py-2.5 px-4">Terminale</th>
                        <th className="py-2.5 px-4">Spostata nel Cestino</th>
                        <th className="py-2.5 px-4 text-right">Azioni</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-[#332D27] text-xs">
                      {trashedLogs.map((log) => {
                        const isChecked = validSelectedTrashLogIds.includes(log.id);
                        return (
                          <tr
                            key={log.id}
                            className={
                              isChecked
                                ? 'bg-red-50/50 dark:bg-red-950/20 hover:bg-red-50/80 dark:hover:bg-red-950/30'
                                : 'hover:bg-slate-50/70 dark:hover:bg-[#26221E]/60'
                            }
                          >
                            <td className="py-2.5 pl-4 pr-2 w-10">
                              <input
                                type="checkbox"
                                aria-label={`Seleziona timbratura ${log.employeeName} del ${formatDateIT(log.date)}`}
                                checked={isChecked}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setSelectedTrashLogIds((prev) =>
                                      prev.includes(log.id) ? prev : [...prev, log.id]
                                    );
                                  } else {
                                    setSelectedTrashLogIds((prev) =>
                                      prev.filter((id) => id !== log.id)
                                    );
                                  }
                                }}
                                className="w-4 h-4 rounded border-slate-300 dark:border-[#4A4139] text-[#D63F34] focus:ring-[#D63F34] cursor-pointer"
                              />
                            </td>
                            <td className="py-2.5 px-4 font-mono text-slate-800 dark:text-[#F5F3EE] whitespace-nowrap">
                              {formatDateIT(log.date)} · {formatTimeIT(log.timestampMs)}
                            </td>
                            <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-[#F5F3EE]">
                              {log.employeeName} ({log.badgeCode})
                            </td>
                            <td className="py-2.5 px-4 font-semibold text-slate-700 dark:text-[#B8B0A6]">
                              {log.type === 'IN' ? 'ENTRATA' : 'USCITA'}
                            </td>
                            <td className="py-2.5 px-4 text-slate-600 dark:text-[#B8B0A6]">
                              {log.terminalName}
                            </td>
                            <td className="py-2.5 px-4 text-slate-500 dark:text-[#B8B0A6]">
                              {formatAdminDisplayActor(log.deletedBy, companyAdminName, employees) || companyAdminName}
                              {log.deletedAtMs ? ` · ${formatTimeIT(log.deletedAtMs)}` : ''}
                            </td>
                            <td className="py-2.5 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => void handleRestoreLog(log.id)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 border border-emerald-200 dark:border-emerald-800/50 rounded-md"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                  Ripristina
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmTrashAction({ kind: 'log', log })}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 font-semibold text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 hover:bg-red-100 border border-red-200 dark:border-red-800/50 rounded-md"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  Elimina definitivamente
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Trashed Saved Reports */}
            <section className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] flex items-center justify-between gap-3">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-[#F5F3EE]">
                  Report nel Cestino
                </h2>
                <span className="text-xs font-mono text-slate-500 dark:text-[#B8B0A6] tabular-nums">
                  {validSelectedTrashReportIds.length > 0
                    ? `${validSelectedTrashReportIds.length} sel. · `
                    : ''}
                  {trashedReports.length} elementi
                </span>
              </div>
              {trashedReports.length === 0 ? (
                <p className="p-6 text-center text-xs text-slate-500 dark:text-[#B8B0A6]">
                  Nessun report nel cestino.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-[#332D27] text-xs font-medium text-slate-500 dark:text-[#B8B0A6] bg-slate-50/70 dark:bg-[#26221E]">
                        <th className="py-2.5 pl-4 pr-2 w-10">
                          <input
                            type="checkbox"
                            aria-label="Seleziona tutti i report nel cestino"
                            checked={
                              trashedReports.length > 0 &&
                              validSelectedTrashReportIds.length === trashedReports.length
                            }
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedTrashReportIds(trashedReports.map((r) => r.id));
                              } else {
                                setSelectedTrashReportIds([]);
                              }
                            }}
                            className="w-4 h-4 rounded border-slate-300 dark:border-[#4A4139] text-[#D63F34] focus:ring-[#D63F34] cursor-pointer"
                          />
                        </th>
                        <th className="py-2.5 px-4">Titolo Report</th>
                        <th className="py-2.5 px-4">Periodo</th>
                        <th className="py-2.5 px-4">Formato</th>
                        <th className="py-2.5 px-4">Eliminato da</th>
                        <th className="py-2.5 px-4 text-right">Azioni</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-[#332D27] text-xs">
                      {trashedReports.map((rep) => {
                        const isChecked = validSelectedTrashReportIds.includes(rep.id);
                        return (
                          <tr
                            key={rep.id}
                            className={
                              isChecked
                                ? 'bg-red-50/50 dark:bg-red-950/20 hover:bg-red-50/80 dark:hover:bg-red-950/30'
                                : 'hover:bg-slate-50/70 dark:hover:bg-[#26221E]/60'
                            }
                          >
                            <td className="py-2.5 pl-4 pr-2 w-10">
                              <input
                                type="checkbox"
                                aria-label={`Seleziona report ${rep.title}`}
                                checked={isChecked}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setSelectedTrashReportIds((prev) =>
                                      prev.includes(rep.id) ? prev : [...prev, rep.id]
                                    );
                                  } else {
                                    setSelectedTrashReportIds((prev) =>
                                      prev.filter((id) => id !== rep.id)
                                    );
                                  }
                                }}
                                className="w-4 h-4 rounded border-slate-300 dark:border-[#4A4139] text-[#D63F34] focus:ring-[#D63F34] cursor-pointer"
                              />
                            </td>
                            <td className="py-2.5 px-4 font-semibold text-slate-900 dark:text-[#F5F3EE]">
                              {rep.title}
                            </td>
                            <td className="py-2.5 px-4 font-mono text-slate-700 dark:text-[#B8B0A6]">
                              {formatDateIT(rep.startDate)} → {formatDateIT(rep.endDate)}
                            </td>
                            <td className="py-2.5 px-4 font-mono uppercase text-slate-700 dark:text-[#E6A100]">
                              {rep.format}
                            </td>
                            <td className="py-2.5 px-4 text-slate-500 dark:text-[#B8B0A6]">
                              {formatAdminDisplayActor(rep.deletedBy, companyAdminName, employees) || companyAdminName}
                            </td>
                            <td className="py-2.5 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => void handleRestoreReport(rep)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 border border-emerald-200 dark:border-emerald-800/50 rounded-md"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                  Ripristina
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmTrashAction({ kind: 'report', report: rep })}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 font-semibold text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 hover:bg-red-100 border border-red-200 dark:border-red-800/50 rounded-md"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  Elimina definitivamente
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        )}

        {/* COMPANY SETTINGS TAB */}
        {activeTab === 'settings' && (
          <form
            onSubmit={handleSaveSettings}
            className="bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl p-6 max-w-2xl space-y-5"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-[#2D251F] dark:text-[#F5F3EE]">
                  Dati Aziendali e Anagrafica Fiscale
                </h2>
                <p className="text-xs text-[#6B635B] dark:text-[#B8B0A6] mt-0.5">
                  Ragione sociale, denominazione brand, Partita IVA, sede operativa e recapiti aziendali.
                </p>
              </div>
              {companyTenant && (
                <div className="text-right text-[11px] text-[#6B635B] dark:text-[#B8B0A6] bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-lg px-3 py-1.5">
                  <div>Admin Aziendale: <strong className="text-[#2D251F] dark:text-[#F5F3EE]">{companyAdminName}</strong></div>
                  <div>Scadenza: <span className="font-mono">{formatDateIT(companyTenant.endDate)}</span></div>
                </div>
              )}
            </div>

            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
                <div>
                  <label className={COMPANY_LABEL_CLASS}>
                    Ragione Sociale (Denominazione Legale)
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={settingsForm.ragioneSociale}
                    onChange={(e) =>
                      setSettingsForm({
                        ...settingsForm,
                        ragioneSociale: e.target.value,
                      })
                    }
                    placeholder="Es. Alfa Industrie S.r.l."
                    className={COMPANY_CONTROL_CLASS}
                  />
                  <p className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6] mt-1">
                    Nome fiscale completo dell’azienda.
                  </p>
                </div>
                <div>
                  <label className={COMPANY_LABEL_CLASS}>
                    Nome Azienda / Brand (per QR Code)
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={settingsForm.companyName}
                    onChange={(e) =>
                      setSettingsForm({
                        ...settingsForm,
                        companyName: e.target.value,
                      })
                    }
                    placeholder="Es. Alfa Industrie"
                    className={COMPANY_CONTROL_CLASS}
                  />
                  <p className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6] mt-1">
                    Nome mostrato sui QR Code e sul badge.
                  </p>
                </div>
              </div>

              <div>
                <label className={COMPANY_LABEL_CLASS}>
                  Partita IVA / Codice Fiscale
                </label>
                <input
                  type="text"
                  maxLength={40}
                  value={settingsForm.vatNumber}
                  onChange={(e) =>
                    setSettingsForm({
                      ...settingsForm,
                      vatNumber: e.target.value,
                    })
                  }
                  placeholder="IT12345678901"
                  className={`${COMPANY_CONTROL_CLASS} font-mono`}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
                <div>
                  <label className={COMPANY_LABEL_CLASS}>Email PEC</label>
                  <input
                    type="email"
                    maxLength={150}
                    value={settingsForm.pecEmail}
                    onChange={(e) =>
                      setSettingsForm({
                        ...settingsForm,
                        pecEmail: e.target.value,
                      })
                    }
                    placeholder="es. azienda@pec.it"
                    className={COMPANY_CONTROL_CLASS}
                  />
                </div>
                <div>
                  <label className={COMPANY_LABEL_CLASS}>Codice SDI</label>
                  <input
                    type="text"
                    maxLength={20}
                    value={settingsForm.sdiCode}
                    onChange={(e) =>
                      setSettingsForm({
                        ...settingsForm,
                        sdiCode: e.target.value.toUpperCase(),
                      })
                    }
                    placeholder="Es. M5UXCR1"
                    className={`${COMPANY_CONTROL_CLASS} uppercase font-mono`}
                  />
                </div>
              </div>

              <CompanyAddressAndContactsFields
                value={settingsForm}
                onChange={setSettingsForm}
              />

              <CompanyWeeklyClosuresSelector
                value={settingsForm}
                onChange={setSettingsForm}
              />

              {anyModuleVisibleInBackend && (
                <div className="pt-4 border-t border-slate-100 dark:border-[#332D27]">
                  <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 p-4 rounded-xl bg-blue-50/70 dark:bg-blue-950/20 border border-blue-200 dark:border-blue-800/40">
                    <div className="space-y-0.5">
                      <span className="text-xs font-bold text-blue-900 dark:text-blue-300 flex items-center gap-1.5">
                        <SlidersHorizontal className="w-3.5 h-3.5" />
                        Attivazione Form &amp; Moduli Opzionali
                      </span>
                      <p className="text-xs text-blue-800/80 dark:text-blue-300/80">
                        Vuoi attivare o disattivare i moduli operativi configurati per la tua azienda?
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigateToTab('modules')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap shrink-0 transition-colors"
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                      Configura Moduli →
                    </button>
                  </div>
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={savingSettings}
              className="px-5 py-2.5 text-sm font-semibold text-white bg-slate-900 dark:bg-[#D63F34] rounded-lg hover:bg-slate-800 dark:hover:bg-[#b53228] disabled:opacity-50 transition-colors"
            >
              {savingSettings ? 'Salvataggio...' : 'Salva Dati Azienda'}
            </button>
          </form>
        )}

        {activeTab === 'audit' && (
          <AuditLogViewer
            companyId={activeCompanyId}
            companyAdminName={companyAdminName}
            currentUserDisplayName={actorAdminName}
            employees={employees}
            title={`Auto-Audit & Sicurezza — ${companyTenant?.companyName || company.companyName}`}
            subtitle="Registro immutabile delle azioni critiche aziendali, modifiche ai contratti e blocchi sicurezza."
          />
        )}
      </main>
      </div>

      {/* EMPLOYEE & CONTRACT MODAL */}
      {empModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl max-w-2xl w-full max-h-[90vh] overflow-hidden flex flex-col">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-[#F5F3EE]">
                {editingEmp
                  ? `Contratto e Anagrafica — ${editingEmp.firstName} ${editingEmp.lastName}`
                  : 'Nuovo Dipendente e Contratto'}
              </h3>
              <button
                type="button"
                onClick={() => setEmpModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              onSubmit={handleSaveEmployee}
              className="p-5 space-y-4 overflow-y-auto"
            >
              {empModalError && (
                <div className="text-xs text-red-900 dark:text-red-200 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-xl p-3 font-medium">
                  {empModalError}
                </div>
              )}
              {empModalNotice && (
                <div className="text-xs text-emerald-900 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl p-3 font-medium">
                  {empModalNotice}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                    Nome
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={60}
                    value={empForm.firstName}
                    onChange={(e) =>
                      setEmpForm({ ...empForm, firstName: e.target.value })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] dark:bg-[#26221E] dark:text-[#F5F3EE] rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                    Cognome
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={60}
                    value={empForm.lastName}
                    onChange={(e) =>
                      setEmpForm({ ...empForm, lastName: e.target.value })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] dark:bg-[#26221E] dark:text-[#F5F3EE] rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                    Email Dipendente (accesso App / Google)
                  </label>
                  <input
                    type="email"
                    required
                    maxLength={150}
                    value={empForm.email}
                    onChange={(e) =>
                      setEmpForm({ ...empForm, email: e.target.value })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] dark:bg-[#26221E] dark:text-[#F5F3EE] rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                    Matricola
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={32}
                    value={empForm.badgeCode}
                    onChange={(e) =>
                      setEmpForm({ ...empForm, badgeCode: e.target.value })
                    }
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] dark:bg-[#26221E] dark:text-[#F5F3EE] rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                    Reparto
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={60}
                    value={empForm.department}
                    onChange={(e) =>
                      setEmpForm({ ...empForm, department: e.target.value })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] dark:bg-[#26221E] dark:text-[#F5F3EE] rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                    Stato Accesso
                  </label>
                  <select
                    value={empForm.status}
                    onChange={(e) =>
                      setEmpForm({
                        ...empForm,
                        status: e.target.value as EmployeeStatus,
                      })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-lg"
                  >
                    <option value="active">Attivo</option>
                    <option value="pending">In attesa</option>
                    <option value="suspended">Sospeso</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                    Ruolo
                  </label>
                  <select
                    value={empForm.role}
                    onChange={(e) =>
                      setEmpForm({
                        ...empForm,
                        role: e.target.value as UserRole,
                      })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-lg"
                  >
                    <option value="employee">Dipendente</option>
                    <option value="superadmin">Superadmin</option>
                  </select>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-[#332D27] space-y-3">
                <h4 className="text-xs font-semibold text-slate-900 dark:text-[#F5F3EE]">
                  Indirizzo e Recapiti Personali
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                      Via / Indirizzo
                    </label>
                    <input
                      type="text"
                      maxLength={120}
                      value={empForm.street}
                      onChange={(e) => setEmpForm({ ...empForm, street: e.target.value })}
                      placeholder="Es. Via Roma"
                      className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] dark:bg-[#26221E] dark:text-[#F5F3EE] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                      N° Civico
                    </label>
                    <input
                      type="text"
                      maxLength={20}
                      value={empForm.streetNumber}
                      onChange={(e) => setEmpForm({ ...empForm, streetNumber: e.target.value })}
                      placeholder="Es. 12"
                      className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] dark:bg-[#26221E] dark:text-[#F5F3EE] rounded-lg"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                      CAP
                    </label>
                    <input
                      type="text"
                      maxLength={16}
                      value={empForm.postalCode}
                      onChange={(e) => setEmpForm({ ...empForm, postalCode: e.target.value })}
                      placeholder="Es. 00100"
                      className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] dark:bg-[#26221E] dark:text-[#F5F3EE] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                      Città
                    </label>
                    <input
                      type="text"
                      maxLength={80}
                      value={empForm.city}
                      onChange={(e) => setEmpForm({ ...empForm, city: e.target.value })}
                      placeholder="Es. Roma"
                      className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] dark:bg-[#26221E] dark:text-[#F5F3EE] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                      Provincia
                    </label>
                    <input
                      type="text"
                      maxLength={10}
                      value={empForm.province}
                      onChange={(e) => setEmpForm({ ...empForm, province: e.target.value })}
                      placeholder="Es. RM"
                      className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] dark:bg-[#26221E] dark:text-[#F5F3EE] rounded-lg"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                      Email Personale
                    </label>
                    <input
                      type="email"
                      maxLength={150}
                      value={empForm.personalEmail}
                      onChange={(e) => setEmpForm({ ...empForm, personalEmail: e.target.value })}
                      placeholder="Es. mario.rossi@gmail.com"
                      className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] dark:bg-[#26221E] dark:text-[#F5F3EE] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                      Cellulare / Telefono
                    </label>
                    <input
                      type="text"
                      maxLength={40}
                      value={empForm.mobile}
                      onChange={(e) => setEmpForm({ ...empForm, mobile: e.target.value })}
                      placeholder="Es. +39 333 1234567"
                      className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] dark:bg-[#26221E] dark:text-[#F5F3EE] rounded-lg"
                    />
                  </div>
                </div>
              </div>

              {/* Temporary Password Provisioning (only when creating a new employee) */}
              {!editingEmp && (
                <div className="bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/50 rounded-xl p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-[#F5F3EE]">
                      <KeyRound className="w-4 h-4 text-amber-700 dark:text-amber-400" />
                      <span>Credenziali di Accesso App (Password Fittizia)</span>
                    </div>
                  </div>

                  <div className="space-y-3">
                    <label className="flex items-start gap-2 text-xs text-slate-700 dark:text-[#F5F3EE] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={createAuthWithTempPass}
                        onChange={(e) => setCreateAuthWithTempPass(e.target.checked)}
                        className="mt-0.5 w-4 h-4 rounded border-slate-300 text-blue-700"
                      />
                      <span>
                        Crea subito l’account di accesso con password provvisoria (il dipendente potrà entrare subito senza doversi registrare da solo)
                      </span>
                    </label>

                    {createAuthWithTempPass && (
                      <div className="space-y-2.5 pl-6">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="text-xs font-medium text-slate-700 dark:text-[#B8B0A6]">
                            Password Provvisoria (min. 8 caratteri, 1 maiuscola, 1 numero, 1 speciale)
                          </label>
                          <button
                            type="button"
                            onClick={() => setTempPassword(generateTemporaryPassword())}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-amber-900 dark:text-amber-200 bg-white dark:bg-[#26221E] border border-amber-300 dark:border-amber-700 rounded-md hover:bg-amber-100/70"
                          >
                            <RefreshCw className="w-3 h-3" />
                            Genera Nuova
                          </button>
                        </div>
                        <div className="relative">
                          <input
                            type={showTempPassword ? 'text' : 'password'}
                            required={createAuthWithTempPass}
                            value={tempPassword}
                            onChange={(e) => setTempPassword(e.target.value)}
                            placeholder="Es. Temp!4829"
                            className="w-full pl-3 pr-10 py-2 text-sm font-mono bg-white dark:bg-[#26221E] border border-amber-300 dark:border-amber-700 text-slate-900 dark:text-[#F5F3EE] rounded-lg"
                          />
                          <button
                            type="button"
                            onClick={() => setShowTempPassword((p) => !p)}
                            aria-label={showTempPassword ? 'Nascondi password' : 'Mostra password'}
                            className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-500 hover:text-slate-800 dark:text-[#B8B0A6]"
                          >
                            {showTempPassword ? (
                              <EyeOff className="w-4 h-4" />
                            ) : (
                              <Eye className="w-4 h-4" />
                            )}
                          </button>
                        </div>
                        <label className="flex items-start gap-2 text-xs text-slate-700 dark:text-[#B8B0A6] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={empForm.mustChangePassword}
                            onChange={(e) =>
                              setEmpForm({ ...empForm, mustChangePassword: e.target.checked })
                            }
                            className="mt-0.5 w-4 h-4 rounded border-slate-300 text-blue-700"
                          />
                          <span>
                            Chiedi al dipendente di cambiare la password provvisoria dopo il primo accesso nell’app
                          </span>
                        </label>
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div className="pt-3 border-t border-slate-200 dark:border-[#332D27] space-y-4">
                <h4 className="text-xs font-semibold text-slate-900 dark:text-[#F5F3EE]">
                  Parametri Contratto e Maturazione Ferie / Permessi
                </h4>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                      Tipologia Contratto
                    </label>
                    <select
                      value={empForm.contractType}
                      onChange={(e) =>
                        setEmpForm({
                          ...empForm,
                          contractType: e.target.value as ContractType,
                        })
                      }
                      className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-lg"
                    >
                      <option value="indeterminato">Tempo Indeterminato</option>
                      <option value="determinato">Tempo Determinato</option>
                      <option value="apprendistato">Apprendistato</option>
                      <option value="part_time">Part-Time</option>
                      <option value="collaborazione">Collaborazione</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                      CCNL e Livello
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={80}
                      value={empForm.ccnlLevel}
                      onChange={(e) =>
                        setEmpForm({ ...empForm, ccnlLevel: e.target.value })
                      }
                      className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] dark:bg-[#26221E] dark:text-[#F5F3EE] rounded-lg"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                      Qualifica
                    </label>
                    <input
                      type="text"
                      maxLength={80}
                      value={empForm.qualification}
                      onChange={(e) =>
                        setEmpForm({ ...empForm, qualification: e.target.value })
                      }
                      placeholder="Es. Operaio / Impiegato / Quadro"
                      className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] dark:bg-[#26221E] dark:text-[#F5F3EE] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                      Mansione
                    </label>
                    <input
                      type="text"
                      maxLength={80}
                      value={empForm.jobTitle}
                      onChange={(e) =>
                        setEmpForm({ ...empForm, jobTitle: e.target.value })
                      }
                      placeholder="Es. Cuoco / Cameriere / Responsabile Sala"
                      className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] dark:bg-[#26221E] dark:text-[#F5F3EE] rounded-lg"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                      Posizione INPS
                    </label>
                    <input
                      type="text"
                      maxLength={60}
                      value={empForm.inpsPosition}
                      onChange={(e) =>
                        setEmpForm({ ...empForm, inpsPosition: e.target.value })
                      }
                      placeholder="Cod. INPS"
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] dark:bg-[#26221E] dark:text-[#F5F3EE] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                      Posizione INAIL
                    </label>
                    <input
                      type="text"
                      maxLength={60}
                      value={empForm.inailPosition}
                      onChange={(e) =>
                        setEmpForm({ ...empForm, inailPosition: e.target.value })
                      }
                      placeholder="Cod. INAIL / PAT"
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] dark:bg-[#26221E] dark:text-[#F5F3EE] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                      N° Scatti Anzianità
                    </label>
                    <input
                      type="number"
                      min="0"
                      max="25"
                      value={empForm.seniorityIncrements}
                      onChange={(e) =>
                        setEmpForm({
                          ...empForm,
                          seniorityIncrements: e.target.value,
                        })
                      }
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] dark:bg-[#26221E] dark:text-[#F5F3EE] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                      Data Prossimo Scatto
                    </label>
                    <AutoDateInput
                      ariaLabel="Data Prossimo Scatto"
                      value={empForm.nextIncrementDate}
                      onChange={(val) =>
                        setEmpForm({
                          ...empForm,
                          nextIncrementDate: val,
                        })
                      }
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-lg"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                      Ore Sett.
                    </label>
                    <input
                      type="number"
                      min="1"
                      max="60"
                      step="0.5"
                      required
                      value={empForm.weeklyHours}
                      onChange={(e) =>
                        setEmpForm({ ...empForm, weeklyHours: e.target.value })
                      }
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] dark:bg-[#26221E] dark:text-[#F5F3EE] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                      Giorni / Sett.
                    </label>
                    <input
                      type="number"
                      min="1"
                      max="7"
                      required
                      value={empForm.workDaysPerWeek}
                      onChange={(e) =>
                        setEmpForm({
                          ...empForm,
                          workDaysPerWeek: e.target.value,
                        })
                      }
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] dark:bg-[#26221E] dark:text-[#F5F3EE] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                      Data Assunzione
                    </label>
                    <AutoDateInput
                      required
                      ariaLabel="Data Assunzione"
                      value={empForm.hireDate}
                      onChange={(val) =>
                        setEmpForm({ ...empForm, hireDate: val })
                      }
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                      Scadenza (opz.)
                    </label>
                    <AutoDateInput
                      ariaLabel="Scadenza contratto"
                      value={empForm.contractEndDate}
                      onChange={(val) =>
                        setEmpForm({
                          ...empForm,
                          contractEndDate: val,
                        })
                      }
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-lg"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                      Ferie Annue (gg)
                    </label>
                    <input
                      type="number"
                      min="0"
                      max="60"
                      step="any"
                      required
                      value={empForm.annualVacationDays}
                      onChange={(e) =>
                        setEmpForm({
                          ...empForm,
                          annualVacationDays: e.target.value,
                        })
                      }
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] dark:bg-[#26221E] dark:text-[#F5F3EE] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                      Permessi Annui (h)
                    </label>
                    <input
                      type="number"
                      min="0"
                      max="300"
                      step="0.5"
                      required
                      value={empForm.annualPermitHours}
                      onChange={(e) =>
                        setEmpForm({
                          ...empForm,
                          annualPermitHours: e.target.value,
                        })
                      }
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] dark:bg-[#26221E] dark:text-[#F5F3EE] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                      Ferie Pregresse (h)
                    </label>
                    <input
                      type="number"
                      min="-200"
                      max="1000"
                      step="0.5"
                      required
                      value={empForm.initialVacationHours}
                      onChange={(e) =>
                        setEmpForm({
                          ...empForm,
                          initialVacationHours: e.target.value,
                        })
                      }
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] dark:bg-[#26221E] dark:text-[#F5F3EE] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                      ROL Pregressi (h)
                    </label>
                    <input
                      type="number"
                      min="-200"
                      max="1000"
                      step="0.5"
                      required
                      value={empForm.initialPermitHours}
                      onChange={(e) =>
                        setEmpForm({
                          ...empForm,
                          initialPermitHours: e.target.value,
                        })
                      }
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] dark:bg-[#26221E] dark:text-[#F5F3EE] rounded-lg"
                    />
                  </div>
                </div>

                <div className="space-y-2.5">
                  <span className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6]">
                    Modalità Riposi Settimanali
                  </span>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setEmpForm((prev) => ({
                          ...prev,
                          variableRestDays: false,
                          restDays:
                            prev.restDays.length > 0
                              ? prev.restDays
                              : getDefaultRestDays(
                                  Number(prev.workDaysPerWeek) || 5
                                ),
                        }))
                      }
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                        !empForm.variableRestDays
                          ? 'bg-slate-900 dark:bg-[#D63F34] text-white border-slate-900 dark:border-[#D63F34]'
                          : 'bg-white dark:bg-[#26221E] text-slate-600 dark:text-[#B8B0A6] border-slate-200 dark:border-[#332D27] hover:bg-slate-50 dark:hover:bg-[#332D27]'
                      }`}
                    >
                      Riposi fissi settimanali
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setEmpForm((prev) => ({
                          ...prev,
                          variableRestDays: true,
                        }))
                      }
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                        empForm.variableRestDays
                          ? 'bg-slate-900 dark:bg-[#D63F34] text-white border-slate-900 dark:border-[#D63F34]'
                          : 'bg-white dark:bg-[#26221E] text-slate-600 dark:text-[#B8B0A6] border-slate-200 dark:border-[#332D27] hover:bg-slate-50 dark:hover:bg-[#332D27]'
                      }`}
                    >
                      Turni variabili (es. ristorazione)
                    </button>
                  </div>

                  {!empForm.variableRestDays ? (
                    <div className="flex flex-wrap gap-1.5">
                      {WEEKDAY_LABELS.map((item) => {
                        const active = empForm.restDays.includes(item.day);
                        return (
                          <button
                            key={item.day}
                            type="button"
                            onClick={() =>
                              setEmpForm((prev) => ({
                                ...prev,
                                restDays: active
                                  ? prev.restDays.filter((d) => d !== item.day)
                                  : [...prev.restDays, item.day],
                              }))
                            }
                            className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                              active
                                ? 'bg-slate-900 dark:bg-[#E6A100] text-white dark:text-[#1D1A17] border-slate-900 dark:border-[#E6A100]'
                                : 'bg-white dark:bg-[#26221E] text-slate-600 dark:text-[#B8B0A6] border-slate-200 dark:border-[#332D27] hover:bg-slate-50 dark:hover:bg-[#332D27]'
                            }`}
                          >
                            {item.short}
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-500 dark:text-[#B8B0A6]">
                      Nessun giorno fisso di chiusura: nelle richieste ferie il dipendente seleziona di volta in volta le date di riposo di quella settimana, e le ore attese del mese restano proporzionali al contratto.
                    </p>
                  )}
                </div>

                {/* Optional Per-Employee TOTP Seed */}
                <div className="pt-3 border-t border-slate-200 dark:border-[#332D27] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-700 dark:text-[#B8B0A6]">
                      Seed TOTP Personale (opzionale — chiave crittografica per codici temporanei badge app / autenticatore personale, se vuoto usa il codice della sede)
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setEmpForm((prev) => ({
                            ...prev,
                            totpSeed: generateTotpSeed(),
                          }))
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/50 rounded-md hover:bg-blue-100"
                      >
                        <RefreshCw className="w-3 h-3" />
                        Genera Seed
                      </button>
                      {empForm.totpSeed && (
                        <button
                          type="button"
                          onClick={() =>
                            setEmpForm((prev) => ({ ...prev, totpSeed: '' }))
                          }
                          className="text-[11px] font-medium text-slate-500 dark:text-[#B8B0A6] hover:underline"
                        >
                          Usa Seed Sede
                        </button>
                      )}
                    </div>
                  </div>
                  <input
                    type="text"
                    maxLength={128}
                    value={empForm.totpSeed}
                    onChange={(e) =>
                      setEmpForm((prev) => ({
                        ...prev,
                        totpSeed: e.target.value.toUpperCase().replace(/[^A-Z2-7]/g, ''),
                      }))
                    }
                    placeholder="Lascia vuoto per usare il codice a 6 cifre della sede"
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-200 dark:border-[#332D27] dark:bg-[#26221E] dark:text-[#F5F3EE] rounded-lg"
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-[#332D27] flex flex-wrap items-center justify-between gap-2">
                <div>
                  {editingEmp && (
                    <div className="flex flex-wrap items-center gap-2">
                      {editingEmp.status === 'active' ? (
                        <button
                          type="button"
                          disabled={suspendingEmpId === editingEmp.id}
                          onClick={() => {
                            void handleToggleSuspendEmployee(editingEmp, 'suspended');
                            setEmpModalOpen(false);
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 border border-amber-200 dark:border-amber-800/50 rounded-lg"
                        >
                          <PauseCircle className="w-3.5 h-3.5" />
                          Sospendi dipendente
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={suspendingEmpId === editingEmp.id}
                          onClick={() => {
                            void handleToggleSuspendEmployee(editingEmp, 'active');
                            setEmpModalOpen(false);
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 border border-emerald-200 dark:border-emerald-800/50 rounded-lg"
                        >
                          <PlayCircle className="w-3.5 h-3.5" />
                          Riattiva dipendente
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          const target = editingEmp;
                          setEmpModalOpen(false);
                          setEmpToDelete(target);
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40 border border-red-200 dark:border-red-800/50 rounded-lg"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Elimina...
                      </button>
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEmpModalOpen(false)}
                    className="px-4 py-2 text-sm font-medium text-slate-700 dark:text-[#F5F3EE] bg-white dark:bg-[#26221E] border border-slate-200 dark:border-[#332D27] rounded-lg hover:bg-slate-50 dark:hover:bg-[#332D27]"
                  >
                    Annulla
                  </button>
                  <button
                    type="submit"
                    disabled={savingEmp}
                    className="px-4 py-2 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50"
                  >
                    {savingEmp ? 'Salvataggio...' : 'Salva Dipendente'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* DEDICATED EMPLOYEE RESET PASSWORD MODAL */}
      {resetPasswordEmp && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/65 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl max-w-lg w-full overflow-hidden flex flex-col">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] flex items-center justify-between">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 flex items-center justify-center shrink-0">
                  <KeyRound className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-base font-semibold text-slate-900 dark:text-[#F5F3EE] truncate">
                    Resetta Password — {resetPasswordEmp.firstName} {resetPasswordEmp.lastName}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-[#B8B0A6] truncate">
                    {resetPasswordEmp.email}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setResetPasswordEmp(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-[#F5F3EE]"
                aria-label="Chiudi finestra reset password"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {resetModalError && (
                <div className="text-xs text-red-900 dark:text-red-200 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-xl p-3 font-medium">
                  {resetModalError}
                </div>
              )}

              {resetModalNotice && (
                <div className="text-xs text-emerald-900 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl p-3 font-medium leading-relaxed">
                  {resetModalNotice}
                </div>
              )}

              {resetUnauthorizedDomain && typeof window !== 'undefined' && (
                <div className="bg-amber-50 dark:bg-amber-950/35 border border-amber-300 dark:border-amber-700/60 rounded-xl p-3.5 space-y-2.5 text-xs text-amber-950 dark:text-amber-100">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <div className="font-bold">
                        Autorizza questo dominio per il ritorno automatico all’app
                      </div>
                      <p className="text-[11px] leading-relaxed text-amber-900 dark:text-amber-200">
                        Copia questo hostname e aggiungilo in Firebase Console → Authentication → Settings → Authorized domains:
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2 bg-white dark:bg-[#26221E] border border-amber-200 dark:border-amber-800 rounded-lg px-2.5 py-1.5">
                    <code className="text-[11px] font-mono truncate select-all text-[#2D251F] dark:text-[#F5F3EE]">
                      {window.location.hostname}
                    </code>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(window.location.hostname);
                        setCopiedResetHost(true);
                        window.setTimeout(() => setCopiedResetHost(false), 2000);
                      }}
                      className="px-2 py-1 text-[11px] font-semibold bg-amber-100 dark:bg-amber-900/60 text-amber-950 dark:text-amber-100 rounded-md inline-flex items-center gap-1 shrink-0"
                    >
                      {copiedResetHost ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      {copiedResetHost ? 'Copiato' : 'Copia'}
                    </button>
                  </div>
                  <a
                    href="https://console.firebase.google.com/project/gen-lang-client-0213779749/authentication/settings"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold bg-[#2D251F] dark:bg-[#E6A100] text-white dark:text-[#1D1A17] rounded-lg hover:opacity-90"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Apri Firebase Auth Settings
                  </a>
                </div>
              )}

              {/* Option 1: Force password change on next login */}
              <div className="bg-slate-50 dark:bg-[#26221E] border border-slate-200 dark:border-[#332D27] rounded-xl p-4 space-y-3">
                <label className="flex items-start gap-2.5 text-xs text-slate-800 dark:text-[#F5F3EE] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={resetMustChangePassword}
                    onChange={(e) => setResetMustChangePassword(e.target.checked)}
                    className="mt-0.5 w-4 h-4 rounded border-slate-300 dark:border-[#332D27] text-blue-700"
                  />
                  <span>
                    <strong className="block font-semibold">
                      Richiedi cambio password al prossimo accesso in app
                    </strong>
                    <span className="text-[11px] text-slate-600 dark:text-[#B8B0A6]">
                      Quando entra nell’app, il dipendente dovrà scegliere subito una nuova password personale.
                    </span>
                  </span>
                </label>
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={savingResetModal}
                    onClick={() => void handleSaveResetPasswordFlag()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {savingResetModal ? 'Salvataggio...' : 'Salva Impostazione'}
                  </button>
                </div>
              </div>

              {/* Option 2: Send reset email */}
              <div className="bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/50 rounded-xl p-4 space-y-3">
                <div className="space-y-1">
                  <h4 className="text-xs font-semibold text-slate-900 dark:text-[#F5F3EE]">
                    Invia Link di Reset Password via Email
                  </h4>
                  <p className="text-[11px] text-slate-600 dark:text-[#B8B0A6] leading-relaxed">
                    Invia un’email a <strong>{resetPasswordEmp.email}</strong> con il link per reimpostare la password e tornare subito a PresenzeQR.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={sendingResetModalEmail}
                  onClick={() => void handleSendEmployeeResetEmail()}
                  className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-[#2D251F] dark:text-[#1D1A17] bg-[#E6A100] rounded-lg hover:bg-[#CF8E00] disabled:opacity-50 transition-colors"
                >
                  <Mail className="w-4 h-4" />
                  {sendingResetModalEmail ? 'Invio email in corso...' : 'Invia Email Reset Password'}
                </button>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-[#332D27] flex justify-end">
              <button
                type="button"
                onClick={() => setResetPasswordEmp(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 dark:text-[#F5F3EE] bg-white dark:bg-[#26221E] border border-slate-200 dark:border-[#332D27] rounded-lg hover:bg-slate-50 dark:hover:bg-[#332D27]"
              >
                Chiudi
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TERMINAL MODAL */}
      {termModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl max-w-2xl w-full max-h-[90vh] overflow-hidden flex flex-col">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] flex items-center justify-between shrink-0">
              <h3 className="text-base font-semibold text-slate-900 dark:text-[#F5F3EE]">
                {editingTerm
                  ? `Configura Terminale — ${editingTerm.name}`
                  : 'Nuovo Terminale QR Aziendale'}
              </h3>
              <button
                type="button"
                onClick={() => setTermModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form
              onSubmit={handleSaveTerminal}
              className="p-5 space-y-4 overflow-y-auto"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Nome Terminale / Varco
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={80}
                    value={termName}
                    onChange={(e) => setTermName(e.target.value)}
                    placeholder="Es. Ingresso Principale"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Posizione / Sede
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={termLocation}
                    onChange={(e) => setTermLocation(e.target.value)}
                    placeholder="Es. Via Roma 10, Milano - Reception"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 space-y-3">
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={termGeoEnabled}
                    onChange={(e) => setTermGeoEnabled(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-blue-700 focus:ring-blue-700"
                  />
                  <span className="text-xs text-slate-700">
                    <strong className="block text-slate-900">
                      Attiva controllo geolocalizzazione GPS (anti-abuso)
                    </strong>
                    I dipendenti potranno timbrare solo se il dispositivo si trova entro il
                    raggio indicato dalla sede.
                  </span>
                </label>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-slate-600">
                    Inserisci le coordinate GPS copiate da Google Maps o rileva la posizione attuale.
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleDetectTerminalGps()}
                    disabled={termGeoLoading}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Crosshair className="w-3.5 h-3.5" />
                    {termGeoLoading
                      ? 'Rilevamento...'
                      : 'Rileva posizione attuale'}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Latitudine
                    </label>
                    <input
                      type="number"
                      step="any"
                      min="-90"
                      max="90"
                      value={termLat}
                      onChange={(e) => setTermLat(e.target.value)}
                      placeholder="45.4642"
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Longitudine
                    </label>
                    <input
                      type="number"
                      step="any"
                      min="-180"
                      max="180"
                      value={termLng}
                      onChange={(e) => setTermLng(e.target.value)}
                      placeholder="9.1900"
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Raggio (m)
                    </label>
                    <input
                      type="number"
                      min="10"
                      max="10000"
                      step="10"
                      required
                      value={termRadius}
                      onChange={(e) => setTermRadius(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                    />
                  </div>
                </div>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  Consiglio pratico: imposta <strong>50–100 m</strong> (al chiuso il GPS del telefono può oscillare di ±15–30 m; 10 m rischia di bloccare chi è già dentro).
                </p>

                {termGeoError && (
                  <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5">
                    {termGeoError}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setTermModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-200 rounded-lg"
                >
                  Annulla
                </button>
                <button
                  type="submit"
                  disabled={savingTerm}
                  className="px-4 py-2 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50"
                >
                  {savingTerm
                    ? 'Salvataggio...'
                    : editingTerm
                      ? 'Salva Modifiche'
                      : 'Genera Terminale QR'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* EDIT / CORRECT ATTENDANCE LOG MODAL */}
      {editLogModalOpen && editingLog && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl max-w-lg w-full overflow-hidden shadow-2xl">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-[#F5F3EE] flex items-center gap-2">
                  <Pencil className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  Modifica / Correggi Timbratura
                </h3>
                <p className="text-xs text-slate-500 dark:text-[#B8B0A6] mt-0.5">
                  Riservato ad Amministratori e Superadmin · Registrato nei log di sicurezza
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditLogModalOpen(false);
                  setEditingLog(null);
                }}
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEditLog} className="p-5 space-y-4 max-h-[85vh] overflow-y-auto">
              {/* Employee Summary Card */}
              <div className="bg-slate-50 dark:bg-[#26221E] border border-slate-200 dark:border-[#332D27] rounded-xl p-3.5 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-slate-500 dark:text-[#B8B0A6]">Dipendente:</span>
                  <span className="text-xs font-semibold text-slate-900 dark:text-[#F5F3EE]">
                    {editingLog.employeeName} ({editingLog.badgeCode})
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-xs text-slate-500 dark:text-[#B8B0A6]">Reparto:</span>
                  <span className="text-xs text-slate-700 dark:text-[#B8B0A6]">{editingLog.department}</span>
                </div>
                <div className="flex items-center justify-between pt-1 border-t border-slate-200 dark:border-[#332D27]">
                  <span className="text-xs text-slate-500 dark:text-[#B8B0A6]">Orario registrato originale:</span>
                  <span className="text-xs font-mono font-bold text-amber-700 dark:text-amber-400">
                    {formatDateIT(editingLog.date)} alle {formatTimeIT(editingLog.timestampMs)} ({editingLog.type === 'IN' ? 'Entrata' : 'Uscita'})
                  </span>
                </div>
              </div>

              {editLogError && (
                <div className="p-3 text-xs rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300">
                  {editLogError}
                </div>
              )}

              {/* Punch Type (IN / OUT) */}
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1.5">
                  Tipo di Timbratura
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setEditLogForm((prev) => ({ ...prev, type: 'IN' }))}
                    className={`min-h-[40px] px-3 py-2 text-xs font-bold rounded-lg border flex items-center justify-center gap-2 transition-all ${
                      editLogForm.type === 'IN'
                        ? 'bg-emerald-700 text-white border-emerald-700 shadow-sm'
                        : 'bg-white dark:bg-[#26221E] text-slate-700 dark:text-[#B8B0A6] border-slate-200 dark:border-[#332D27] hover:bg-slate-50'
                    }`}
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    ENTRATA (IN)
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditLogForm((prev) => ({ ...prev, type: 'OUT' }))}
                    className={`min-h-[40px] px-3 py-2 text-xs font-bold rounded-lg border flex items-center justify-center gap-2 transition-all ${
                      editLogForm.type === 'OUT'
                        ? 'bg-slate-900 dark:bg-[#D63F34] text-white border-slate-900 dark:border-[#D63F34] shadow-sm'
                        : 'bg-white dark:bg-[#26221E] text-slate-700 dark:text-[#B8B0A6] border-slate-200 dark:border-[#332D27] hover:bg-slate-50'
                    }`}
                  >
                    <Clock className="w-4 h-4" />
                    USCITA (OUT)
                  </button>
                </div>
              </div>

              {/* Date & Time */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                    Giorno di riferimento
                  </label>
                  <AutoDateInput
                    required
                    ariaLabel="Giorno di riferimento"
                    value={editLogForm.date}
                    onChange={(val) => setEditLogForm((prev) => ({ ...prev, date: val }))}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                    Orario effettivo (HH:mm)
                  </label>
                  <AutoTimeInput
                    required
                    ariaLabel="Orario effettivo"
                    value={editLogForm.time}
                    onChange={(val) => setEditLogForm((prev) => ({ ...prev, time: val }))}
                    className="w-full px-3 py-2 md:min-h-[64px] md:text-lg text-sm font-mono font-bold border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-lg"
                  />
                  <p className="text-[11px] text-slate-500 dark:text-[#B8B0A6] mt-1">
                    Es: imposta <strong className="text-slate-800 dark:text-[#F5F3EE]">19:00</strong> per correggere un’entrata errata.
                  </p>
                </div>
              </div>

              {/* Terminal */}
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                  Terminale QR associato
                </label>
                <select
                  required
                  value={editLogForm.terminalId}
                  onChange={(e) => setEditLogForm((prev) => ({ ...prev, terminalId: e.target.value }))}
                  className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-lg"
                >
                  {terminals.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.location})
                    </option>
                  ))}
                </select>
              </div>

              {/* Validation Status */}
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                  Stato validazione
                </label>
                <select
                  value={editLogForm.validationStatus}
                  onChange={(e) =>
                    setEditLogForm((prev) => ({
                      ...prev,
                      validationStatus: e.target.value as ValidationStatus,
                    }))
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-lg"
                >
                  <option value="approved">Approvata da Responsabile (consigliato per correzioni)</option>
                  <option value="valid">Regolare (Valid)</option>
                  <option value="anomalous">Segnala come Anomala</option>
                </select>
              </div>

              {/* Note / Motivo correzione */}
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                  Motivo correzione / Note responsabili
                </label>
                <input
                  type="text"
                  maxLength={200}
                  value={editLogForm.note}
                  onChange={(e) => setEditLogForm((prev) => ({ ...prev, note: e.target.value }))}
                  placeholder="Es. Mancata lettura QR: dipendente presente in servizio dalle ore 19:00"
                  className="w-full px-3 py-2 text-xs border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-lg"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-100 dark:border-[#332D27]">
                <button
                  type="button"
                  onClick={() => {
                    setEditLogModalOpen(false);
                    setEditingLog(null);
                  }}
                  className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-[#B8B0A6] hover:bg-slate-100 dark:hover:bg-[#26221E] rounded-lg"
                >
                  Annulla
                </button>
                <button
                  type="submit"
                  disabled={savingEditLog}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors"
                >
                  <Save className="w-4 h-4" />
                  {savingEditLog ? 'Salvataggio...' : 'Salva Correzione Timbratura'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MANUAL LOG, DOUBLE SHIFT & CLOSE FORGOTTEN PUNCH MODAL */}
      {manualLogOpen && (() => {
        const selectedOpenShift = allSessions.find(
          (s) =>
            s.isOpen &&
            s.employeeId === manualLogForm.employeeId &&
            s.date === manualLogForm.date
        );
        const anyOpenForEmp = openSessionByEmployeeId.get(manualLogForm.employeeId);

        const computeShiftPreview = () => {
          const calcDurationMin = (inT: string, outT: string): { min: number; midnight: boolean } | null => {
            if (!inT || !outT) return null;
            const inMs = new Date(`2026-01-01T${inT}:00`).getTime();
            const midnight = outT <= inT;
            const outMs = new Date(`2026-01-${midnight ? '02' : '01'}T${outT}:00`).getTime();
            if (Number.isNaN(inMs) || Number.isNaN(outMs) || outMs <= inMs) return null;
            return { min: Math.round((outMs - inMs) / 60000), midnight };
          };
          const s1 = calcDurationMin(manualShiftForm.inTime1, manualShiftForm.outTime1);
          const s2 = manualShiftForm.hasSecondShift
            ? calcDurationMin(manualShiftForm.inTime2, manualShiftForm.outTime2)
            : null;
          const dayCount =
            manualShiftForm.startDate &&
            (manualShiftForm.endDate || manualShiftForm.startDate) >= manualShiftForm.startDate
              ? countCalendarDays(
                  manualShiftForm.startDate,
                  manualShiftForm.endDate || manualShiftForm.startDate
                )
              : 0;
          const totalMinPerDay = (s1?.min ?? 0) + (s2?.min ?? 0);
          return { s1, s2, dayCount, totalMinPerDay };
        };
        const shiftPreview = computeShiftPreview();

        return (
          <div
            className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
          >
            <div className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-2xl max-w-lg w-full overflow-hidden shadow-2xl">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] flex items-center justify-between">
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-[#F5F3EE]">
                    {manualLogMode === 'single' &&
                    manualLogForm.type === 'OUT' &&
                    manualLogForm.forgottenExit
                      ? 'Chiudi Timbratura · Uscita Dimenticata'
                      : 'Inserimento Timbratura Manuale'}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-[#B8B0A6] mt-0.5">
                    {companyTenant?.companyName || company.companyName}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setManualLogOpen(false)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 dark:text-[#B8B0A6] dark:hover:text-[#F5F3EE] rounded-lg"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleSaveManualLog} className="p-5 space-y-4 max-h-[85vh] overflow-y-auto">
                {/* Mode switcher */}
                <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#26221E] border border-slate-200 dark:border-[#332D27]">
                  <button
                    type="button"
                    onClick={() => {
                      setManualLogError('');
                      setManualLogMode('shift');
                    }}
                    className={`py-2 px-3 rounded-lg text-xs font-semibold transition-colors ${
                      manualLogMode === 'shift'
                        ? 'bg-[#2D251F] dark:bg-[#D63F34] text-white shadow-xs'
                        : 'text-slate-600 dark:text-[#B8B0A6] hover:text-slate-900 dark:hover:text-[#F5F3EE]'
                    }`}
                  >
                    Turno / Doppio Turno
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setManualLogError('');
                      setManualLogMode('single');
                    }}
                    className={`py-2 px-3 rounded-lg text-xs font-semibold transition-colors ${
                      manualLogMode === 'single'
                        ? 'bg-[#2D251F] dark:bg-[#D63F34] text-white shadow-xs'
                        : 'text-slate-600 dark:text-[#B8B0A6] hover:text-slate-900 dark:hover:text-[#F5F3EE]'
                    }`}
                  >
                    Singola (Entrata o Uscita)
                  </button>
                </div>

                {manualLogMode === 'shift' ? (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-[#B8B0A6] mb-1">
                          Dipendente dell’azienda
                        </label>
                        <select
                          required
                          value={manualShiftForm.employeeId}
                          onChange={(e) => {
                            setManualLogError('');
                            setManualShiftForm({
                              ...manualShiftForm,
                              employeeId: e.target.value,
                            });
                          }}
                          className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-lg"
                        >
                          {sortedCompanyEmployees.map((emp) => (
                            <option key={emp.id} value={emp.id}>
                              {emp.lastName} {emp.firstName} ({emp.badgeCode})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-[#B8B0A6] mb-1">
                          Terminale
                        </label>
                        <select
                          required
                          value={manualShiftForm.terminalId}
                          onChange={(e) =>
                            setManualShiftForm({
                              ...manualShiftForm,
                              terminalId: e.target.value,
                            })
                          }
                          className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-lg"
                        >
                          {terminals.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-[#B8B0A6] mb-1">
                          Dal giorno
                        </label>
                        <input
                          type="date"
                          required
                          value={manualShiftForm.startDate}
                          onClick={openNativeDatePicker}
                          onChange={(e) => {
                            const nextStart = e.target.value;
                            setManualLogError('');
                            setManualShiftForm((prev) => ({
                              ...prev,
                              startDate: nextStart,
                              endDate:
                                !prev.endDate || prev.endDate < nextStart || prev.endDate === prev.startDate
                                  ? nextStart
                                  : prev.endDate,
                            }));
                          }}
                          className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-lg"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-[#B8B0A6] mb-1">
                          Al giorno (anche più giorni)
                        </label>
                        <input
                          type="date"
                          required
                          min={manualShiftForm.startDate}
                          value={manualShiftForm.endDate}
                          onClick={openNativeDatePicker}
                          onChange={(e) => {
                            setManualLogError('');
                            setManualShiftForm({
                              ...manualShiftForm,
                              endDate: e.target.value,
                            });
                          }}
                          className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-lg"
                        />
                      </div>
                    </div>

                    {/* Shift 1 */}
                    <div className="p-3.5 rounded-xl border border-slate-200 dark:border-[#332D27] bg-slate-50/70 dark:bg-[#26221E] space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold uppercase tracking-wider text-slate-800 dark:text-[#F5F3EE]">
                          1° Turno
                        </span>
                        {shiftPreview.s1 && (
                          <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 font-mono">
                            {formatMinutesAsHHMM(shiftPreview.s1.min)}
                            {shiftPreview.s1.midnight ? ' (+1g oltre mezzanotte)' : ''}
                          </span>
                        )}
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-[#B8B0A6] mb-1">
                            Entrata
                          </label>
                          <AutoTimeInput
                            required
                            ariaLabel="1° Turno Entrata"
                            value={manualShiftForm.inTime1}
                            onChange={(val) => {
                              setManualLogError('');
                              setManualShiftForm({
                                ...manualShiftForm,
                                inTime1: val,
                              });
                            }}
                            className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#1D1A17] text-slate-900 dark:text-[#F5F3EE] rounded-lg"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-[#B8B0A6] mb-1">
                            Uscita
                          </label>
                          <AutoTimeInput
                            required
                            ariaLabel="1° Turno Uscita"
                            value={manualShiftForm.outTime1}
                            onChange={(val) => {
                              setManualLogError('');
                              setManualShiftForm({
                                ...manualShiftForm,
                                outTime1: val,
                              });
                            }}
                            className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#1D1A17] text-slate-900 dark:text-[#F5F3EE] rounded-lg"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Double Shift Toggle + Shift 2 */}
                    <div className="p-3.5 rounded-xl border border-slate-200 dark:border-[#332D27] bg-slate-50/70 dark:bg-[#26221E] space-y-3">
                      <label className="flex items-center justify-between gap-3 cursor-pointer select-none">
                        <span className="flex items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={manualShiftForm.hasSecondShift}
                            onChange={(e) => {
                              setManualLogError('');
                              setManualShiftForm({
                                ...manualShiftForm,
                                hasSecondShift: e.target.checked,
                              });
                            }}
                            className="w-4 h-4 rounded border-slate-300 dark:border-[#4A4139] text-[#D63F34] focus:ring-[#D63F34]"
                          />
                          <span className="text-xs font-bold uppercase tracking-wider text-slate-800 dark:text-[#F5F3EE]">
                            Doppio Turno (2° Turno stesso giorno)
                          </span>
                        </span>
                        {manualShiftForm.hasSecondShift && shiftPreview.s2 && (
                          <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 font-mono">
                            {formatMinutesAsHHMM(shiftPreview.s2.min)}
                            {shiftPreview.s2.midnight ? ' (+1g oltre mezzanotte)' : ''}
                          </span>
                        )}
                      </label>

                      {manualShiftForm.hasSecondShift && (
                        <div className="grid grid-cols-2 gap-3 pt-1">
                          <div>
                            <label className="block text-[11px] font-medium text-slate-600 dark:text-[#B8B0A6] mb-1">
                              2° Turno · Entrata
                            </label>
                            <AutoTimeInput
                              required
                              ariaLabel="2° Turno Entrata"
                              value={manualShiftForm.inTime2}
                              onChange={(val) => {
                                setManualLogError('');
                                setManualShiftForm({
                                  ...manualShiftForm,
                                  inTime2: val,
                                });
                              }}
                              className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#1D1A17] text-slate-900 dark:text-[#F5F3EE] rounded-lg"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-slate-600 dark:text-[#B8B0A6] mb-1">
                              2° Turno · Uscita
                            </label>
                            <AutoTimeInput
                              required
                              ariaLabel="2° Turno Uscita"
                              value={manualShiftForm.outTime2}
                              onChange={(val) => {
                                setManualLogError('');
                                setManualShiftForm({
                                  ...manualShiftForm,
                                  outTime2: val,
                                });
                              }}
                              className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#1D1A17] text-slate-900 dark:text-[#F5F3EE] rounded-lg"
                            />
                          </div>
                        </div>
                      )}
                    </div>

                    {shiftPreview.dayCount > 0 && shiftPreview.totalMinPerDay > 0 && (
                      <div className="px-3.5 py-2.5 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 text-xs text-emerald-900 dark:text-emerald-200 flex flex-wrap items-center justify-between gap-2">
                        <span>
                          Riepilogo:{' '}
                          <strong className="font-mono">
                            {formatMinutesAsHHMM(shiftPreview.totalMinPerDay)}
                          </strong>
                          /giorno
                          {shiftPreview.dayCount > 1
                            ? ` × ${shiftPreview.dayCount} giorni`
                            : ''}
                        </span>
                        <span className="font-mono font-semibold">
                          {shiftPreview.dayCount * (manualShiftForm.hasSecondShift ? 4 : 2)} timbrature totali
                        </span>
                      </div>
                    )}

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-[#B8B0A6] mb-1">
                        Motivazione / Nota
                      </label>
                      <input
                        type="text"
                        maxLength={175}
                        value={manualShiftForm.note}
                        onChange={(e) =>
                          setManualShiftForm({
                            ...manualShiftForm,
                            note: e.target.value,
                          })
                        }
                        placeholder="Es. Turni pregressi inseriti da amministrazione"
                        className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-lg"
                      />
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                        Dipendente dell’azienda
                      </label>
                      <select
                        required
                        value={manualLogForm.employeeId}
                        onChange={(e) => {
                          const nextEmpId = e.target.value;
                          const openShift = openSessionByEmployeeId.get(nextEmpId);
                          setManualLogError('');
                          setManualLogForm((prev) => ({
                            ...prev,
                            employeeId: nextEmpId,
                            ...(prev.type === 'OUT' && openShift
                              ? {
                                  date: openShift.date,
                                  terminalId: openShift.inTerminalId || prev.terminalId,
                                }
                              : {}),
                          }));
                        }}
                        className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-lg"
                      >
                        {sortedCompanyEmployees.map((emp) => {
                          const empOpen = openSessionByEmployeeId.get(emp.id);
                          return (
                            <option key={emp.id} value={emp.id}>
                              {emp.lastName} {emp.firstName} ({emp.badgeCode})
                              {empOpen
                                ? ` — Turno aperto ${formatDateIT(empOpen.date)} (${formatTimeIT(
                                    empOpen.inTimeMs
                                  )})`
                                : ''}
                            </option>
                          );
                        })}
                      </select>
                    </div>

                    {manualLogForm.type === 'OUT' && (
                      <div
                        className={`rounded-lg border px-3 py-2.5 text-xs ${
                          selectedOpenShift
                            ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60 text-emerald-900 dark:text-emerald-200'
                            : 'bg-slate-50 dark:bg-[#26221E] border-slate-200 dark:border-[#332D27] text-slate-600 dark:text-[#B8B0A6]'
                        }`}
                      >
                        {selectedOpenShift ? (
                          <span>
                            Entrata aperta rilevata il{' '}
                            <strong className="font-mono">
                              {formatDateIT(selectedOpenShift.date)}
                            </strong>{' '}
                            alle{' '}
                            <strong className="font-mono">
                              {formatTimeIT(selectedOpenShift.inTimeMs)}
                            </strong>{' '}
                            ({selectedOpenShift.inTerminal}): verrà chiusa con questa uscita.
                          </span>
                        ) : anyOpenForEmp ? (
                          <span>
                            Nota: il dipendente ha un turno aperto il{' '}
                            <strong className="font-mono">
                              {formatDateIT(anyOpenForEmp.date)}
                            </strong>{' '}
                            alle{' '}
                            <strong className="font-mono">
                              {formatTimeIT(anyOpenForEmp.inTimeMs)}
                            </strong>
                            . Verifica il giorno di riferimento qui sotto.
                          </span>
                        ) : (
                          <span>
                            Nessuna entrata aperta risultante per il{' '}
                            {formatDateIT(manualLogForm.date)}: l’uscita verrà comunque salvata sul giorno scelto.
                          </span>
                        )}
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                          Tipo timbratura
                        </label>
                        <select
                          value={manualLogForm.type}
                          onChange={(e) => {
                            const nextType = e.target.value as PunchType;
                            setManualLogError('');
                            setManualLogForm((prev) => ({
                              ...prev,
                              type: nextType,
                              forgottenExit: nextType === 'OUT' ? true : false,
                            }));
                          }}
                          className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-lg"
                        >
                          <option value="OUT">Uscita / Chiusura (OUT)</option>
                          <option value="IN">Entrata (IN)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                          Terminale
                        </label>
                        <select
                          required
                          value={manualLogForm.terminalId}
                          onChange={(e) =>
                            setManualLogForm({
                              ...manualLogForm,
                              terminalId: e.target.value,
                            })
                          }
                          className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-lg"
                        >
                          {terminals.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                          Giorno di riferimento timbratura
                        </label>
                        <AutoDateInput
                          required
                          ariaLabel="Giorno di riferimento timbratura"
                          value={manualLogForm.date}
                          onChange={(val) => {
                            setManualLogError('');
                            setManualLogForm({ ...manualLogForm, date: val });
                          }}
                          className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-lg"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                          {manualLogForm.type === 'OUT' ? 'Ora di chiusura' : 'Ora'}
                        </label>
                        <AutoTimeInput
                          required
                          ariaLabel={manualLogForm.type === 'OUT' ? 'Ora di chiusura' : 'Ora'}
                          value={manualLogForm.time}
                          onChange={(val) => {
                            setManualLogError('');
                            setManualLogForm({ ...manualLogForm, time: val });
                          }}
                          className="w-full px-3 py-2 md:min-h-[64px] md:text-lg text-sm font-mono border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-lg"
                        />
                      </div>
                    </div>

                    {manualLogForm.type === 'OUT' && (
                      <label className="flex items-start gap-2.5 p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={manualLogForm.forgottenExit}
                          onChange={(e) =>
                            setManualLogForm({
                              ...manualLogForm,
                              forgottenExit: e.target.checked,
                            })
                          }
                          className="mt-0.5 w-4 h-4 rounded border-amber-400 text-amber-600 focus:ring-amber-500"
                        />
                        <span className="text-xs text-amber-950 dark:text-amber-200">
                          <strong className="block">Evidenzia come “Chiusura dimenticata”</strong>
                          <span className="text-[11px] text-amber-800 dark:text-amber-300/90">
                            Segna automaticamente la timbratura e il report giornaliero con il tag evidenziato di uscita dimenticata comunicata al responsabile.
                          </span>
                        </span>
                      </label>
                    )}

                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                        {manualLogForm.type === 'OUT' && manualLogForm.forgottenExit
                          ? 'Dettaglio aggiuntivo (es. Avvisato il responsabile)'
                          : 'Motivazione / Nota'}
                      </label>
                      <input
                        type="text"
                        maxLength={175}
                        value={manualLogForm.note}
                        onChange={(e) =>
                          setManualLogForm({ ...manualLogForm, note: e.target.value })
                        }
                        placeholder="Es. Avvisato il responsabile alle 18:10"
                        className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-lg"
                      />
                    </div>
                  </>
                )}

                {manualLogError && (
                  <div className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800/50 rounded-lg p-3 font-medium">
                    {manualLogError}
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setManualLogOpen(false)}
                    className="px-4 py-2 text-sm font-medium text-slate-700 dark:text-[#F5F3EE] border border-slate-200 dark:border-[#332D27] rounded-lg bg-white dark:bg-[#26221E]"
                  >
                    Annulla
                  </button>
                  <button
                    type="submit"
                    disabled={savingManualLog}
                    className={`px-4 py-2 text-sm font-semibold text-white rounded-lg disabled:opacity-50 ${
                      manualLogMode === 'single' &&
                      manualLogForm.type === 'OUT' &&
                      manualLogForm.forgottenExit
                        ? 'bg-[#D63F34] hover:bg-[#BC3329]'
                        : 'bg-[#2D251F] dark:bg-[#D63F34] hover:opacity-95'
                    }`}
                  >
                    {savingManualLog
                      ? 'Salvataggio...'
                      : manualLogMode === 'shift'
                        ? manualShiftForm.hasSecondShift
                          ? 'Registra Doppio Turno'
                          : 'Registra Turno'
                        : manualLogForm.type === 'OUT' && manualLogForm.forgottenExit
                          ? 'Chiudi Uscita Dimenticata'
                          : 'Registra Timbratura'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* ADMIN DIRECT LEAVE / SICKNESS / INJURY MODAL */}
      {leaveModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-2xl max-w-lg w-full max-h-[90vh] overflow-hidden flex flex-col shadow-2xl">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] flex items-center justify-between shrink-0">
              <h3 className="text-base font-bold text-slate-900 dark:text-[#F5F3EE]">
                Registra Assenza, Malattia o Infortunio
              </h3>
              <button
                type="button"
                onClick={() => setLeaveModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:text-[#B8B0A6] dark:hover:text-[#F5F3EE] rounded-lg"
                aria-label="Chiudi finestra"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreateAdminLeave} className="p-5 space-y-4 overflow-y-auto">
              {(() => {
                const selectedEmp = employees.find((x) => x.id === adminLeaveForm.employeeId);
                const dailyH = computeEmployeeDailyHours(selectedEmp);
                const isRiposo = adminLeaveForm.type === 'riposo';
                const isHourlyPermit =
                  adminLeaveForm.type === 'permesso' && activeLeavePermitMode === 'hours_only';
                const isFerieLocked =
                  adminLeaveForm.type === 'ferie' && activeLeaveVacationMode === 'days_to_hours';
                const companyClosures: CompanyClosuresConfig = {
                  closureFullDays: settingsForm.closureFullDays,
                  closureHalfDays: settingsForm.closureHalfDays,
                };
                const breakdown =
                  isHourlyPermit || isRiposo
                    ? null
                    : computeLeavePeriodBreakdown(
                        adminLeaveForm.startDate,
                        adminLeaveForm.endDate,
                        dailyH,
                        companyClosures,
                        activeLeaveAutoExcludeRest
                      );

                const applyRecalc = (
                  nextEmpId: string,
                  nextType: LeaveType,
                  nextStart: string,
                  nextEnd: string
                ) => {
                  const targetEmp = employees.find((x) => x.id === nextEmpId);
                  const targetDailyH = computeEmployeeDailyHours(targetEmp);
                  if (nextType === 'riposo') {
                    const normalizedEnd = nextEnd < nextStart ? nextStart : nextEnd;
                    setAdminLeaveForm((prev) => ({
                      ...prev,
                      employeeId: nextEmpId,
                      type: nextType,
                      startDate: nextStart,
                      endDate: normalizedEnd,
                      hours: '0',
                    }));
                    return;
                  }
                  if (nextType === 'permesso' && activeLeavePermitMode === 'hours_only') {
                    const defaultPermitH = snapHoursToStep(
                      Math.min(4, targetDailyH),
                      activeLeavePermitStep
                    );
                    setAdminLeaveForm((prev) => ({
                      ...prev,
                      employeeId: nextEmpId,
                      type: nextType,
                      startDate: nextStart,
                      endDate: nextStart,
                      hours: String(defaultPermitH),
                    }));
                    return;
                  }
                  const normalizedEnd = nextEnd < nextStart ? nextStart : nextEnd;
                  const nextBreakdown = computeLeavePeriodBreakdown(
                    nextStart,
                    normalizedEnd,
                    targetDailyH,
                    companyClosures,
                    activeLeaveAutoExcludeRest
                  );
                  setAdminLeaveForm((prev) => ({
                    ...prev,
                    employeeId: nextEmpId,
                    type: nextType,
                    startDate: nextStart,
                    endDate: normalizedEnd,
                    ...(nextBreakdown.calendarDays > 0
                      ? { hours: String(nextBreakdown.computedHours) }
                      : {}),
                  }));
                };

                const permitPresets = Array.from(
                  new Set(
                    [1, 2, 3, 4, 6, Number(dailyH.toFixed(2))]
                      .filter((h) => h <= Math.max(dailyH, 8) + 0.01)
                      .map((h) => snapHoursToStep(h, activeLeavePermitStep))
                      .filter((h) => h > 0 && h <= 24)
                  )
                ).sort((a, b) => a - b);

                return (
                  <>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1.5">
                        Dipendente
                      </label>
                      <select
                        required
                        value={adminLeaveForm.employeeId}
                        onChange={(e) =>
                          applyRecalc(
                            e.target.value,
                            adminLeaveForm.type,
                            adminLeaveForm.startDate,
                            adminLeaveForm.endDate
                          )
                        }
                        className="w-full px-3 py-2.5 text-sm border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#D63F34]/30 focus:border-[#D63F34]"
                      >
                        {employees.map((e) => (
                          <option key={e.id} value={e.id}>
                            {e.firstName} {e.lastName} ({e.badgeCode})
                          </option>
                        ))}
                      </select>
                      {selectedEmp && (
                        <div className="mt-1.5 px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-[#26221E] border border-slate-200 dark:border-[#332D27] text-[11px] text-slate-700 dark:text-[#B8B0A6] flex flex-wrap items-center justify-between gap-2">
                          <span>
                            Contratto: <strong>{selectedEmp.weeklyHours}h/sett</strong> ·{' '}
                            {selectedEmp.workDaysPerWeek} gg/sett
                          </span>
                          <span className="font-mono font-semibold text-slate-900 dark:text-[#F5F3EE]">
                            {Number(dailyH.toFixed(2))} h / giorno
                          </span>
                        </div>
                      )}
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1.5">
                        Tipologia
                      </label>
                      <select
                        value={adminLeaveForm.type}
                        onChange={(e) => {
                          setAdminPermitTimeFrom('');
                          setAdminPermitTimeTo('');
                          applyRecalc(
                            adminLeaveForm.employeeId,
                            e.target.value as LeaveType,
                            adminLeaveForm.startDate,
                            adminLeaveForm.endDate
                          );
                        }}
                        className="w-full px-3 py-2.5 text-sm border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#D63F34]/30 focus:border-[#D63F34]"
                      >
                        <option value="malattia">Malattia (INPS)</option>
                        <option value="infortunio">Infortunio (INAIL)</option>
                        <option value="ferie">Ferie (Giorni → Ore da contratto)</option>
                        <option value="permesso">Permesso / ROL (A ore)</option>
                        <option value="congedo">Congedo</option>
                        <option value="riposo">Riposo (Non retribuito · No ferie/ROL)</option>
                      </select>
                    </div>

                    {isHourlyPermit ? (
                      <div className="space-y-3">
                        <div>
                          <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1.5">
                            Giorno del Permesso / ROL
                          </label>
                          <input
                            type="date"
                            required
                            value={adminLeaveForm.startDate}
                            onClick={openNativeDatePicker}
                            onChange={(e) =>
                              setAdminLeaveForm((prev) => ({
                                ...prev,
                                startDate: e.target.value,
                                endDate: e.target.value,
                              }))
                            }
                            className="w-full px-3 py-2.5 text-sm font-mono border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#D63F34]/30 focus:border-[#D63F34]"
                          />
                        </div>

                        <div className="rounded-xl bg-slate-50 dark:bg-[#26221E] border border-slate-200 dark:border-[#332D27] p-3 space-y-2.5">
                          <span className="block text-xs font-semibold text-slate-800 dark:text-[#F5F3EE]">
                            Calcolo automatico da fascia oraria (opzionale)
                          </span>
                          <div className="grid grid-cols-2 gap-2.5">
                            <div>
                              <label className="block text-[11px] text-slate-600 dark:text-[#B8B0A6] mb-1">
                                Dalle
                              </label>
                              <AutoTimeInput
                                value={adminPermitTimeFrom}
                                onChange={(val) => {
                                  setAdminPermitTimeFrom(val);
                                  const computed = calcPermitHoursFromTimes(
                                    val,
                                    adminPermitTimeTo,
                                    activeLeavePermitStep
                                  );
                                  if (computed !== null) {
                                    setAdminLeaveForm((prev) => ({
                                      ...prev,
                                      hours: String(computed),
                                    }));
                                  }
                                }}
                                className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] rounded-lg bg-white dark:bg-[#1D1A17] text-slate-900 dark:text-[#F5F3EE]"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] text-slate-600 dark:text-[#B8B0A6] mb-1">
                                Alle
                              </label>
                              <AutoTimeInput
                                value={adminPermitTimeTo}
                                onChange={(val) => {
                                  setAdminPermitTimeTo(val);
                                  const computed = calcPermitHoursFromTimes(
                                    adminPermitTimeFrom,
                                    val,
                                    activeLeavePermitStep
                                  );
                                  if (computed !== null) {
                                    setAdminLeaveForm((prev) => ({
                                      ...prev,
                                      hours: String(computed),
                                    }));
                                  }
                                }}
                                className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] rounded-lg bg-white dark:bg-[#1D1A17] text-slate-900 dark:text-[#F5F3EE]"
                              />
                            </div>
                          </div>
                        </div>

                        <div>
                          <div className="flex items-center justify-between gap-2 mb-1.5">
                            <label className="text-xs font-medium text-slate-700 dark:text-[#B8B0A6]">
                              Ore Permesso / ROL richieste
                            </label>
                            <span className="text-[11px] text-slate-500 dark:text-[#B8B0A6]">
                              Giornata contratto: {Number(dailyH.toFixed(2))} h
                            </span>
                          </div>
                          <div className="flex flex-wrap gap-1.5 mb-2">
                            {permitPresets.map((preset) => {
                              const isFullDay =
                                Math.abs(preset - snapHoursToStep(dailyH, activeLeavePermitStep)) < 0.01;
                              const isSelected = Number(adminLeaveForm.hours) === preset;
                              return (
                                <button
                                  key={preset}
                                  type="button"
                                  onClick={() => {
                                    setAdminPermitTimeFrom('');
                                    setAdminPermitTimeTo('');
                                    setAdminLeaveForm((prev) => ({
                                      ...prev,
                                      hours: String(preset),
                                    }));
                                  }}
                                  className={`px-2.5 py-1 text-xs font-semibold rounded-lg border transition-colors ${
                                    isSelected
                                      ? 'bg-[#2D251F] dark:bg-[#D63F34] text-white border-[#2D251F] dark:border-[#D63F34]'
                                      : 'bg-white dark:bg-[#26221E] text-slate-800 dark:text-[#F5F3EE] border-slate-200 dark:border-[#332D27] hover:bg-slate-100 dark:hover:bg-[#332D27]'
                                  }`}
                                >
                                  {preset} h{isFullDay ? ' (Giornata)' : ''}
                                </button>
                              );
                            })}
                          </div>
                          <input
                            type="number"
                            step={activeLeavePermitStep}
                            min={activeLeavePermitStep}
                            max={24}
                            required
                            value={adminLeaveForm.hours}
                            onChange={(e) => {
                              setAdminPermitTimeFrom('');
                              setAdminPermitTimeTo('');
                              setAdminLeaveForm({
                                ...adminLeaveForm,
                                hours: e.target.value,
                              });
                            }}
                            className="w-full px-3 py-2.5 text-sm font-mono border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#D63F34]/30 focus:border-[#D63F34]"
                          />
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1.5">
                              Dal
                            </label>
                            <input
                              type="date"
                              required
                              value={adminLeaveForm.startDate}
                              onClick={openNativeDatePicker}
                              onChange={(e) =>
                                applyRecalc(
                                  adminLeaveForm.employeeId,
                                  adminLeaveForm.type,
                                  e.target.value,
                                  adminLeaveForm.endDate
                                )
                              }
                              className="w-full px-3 py-2.5 text-sm font-mono border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#D63F34]/30 focus:border-[#D63F34]"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1.5">
                              Al
                            </label>
                            <input
                              type="date"
                              required
                              value={adminLeaveForm.endDate}
                              onClick={openNativeDatePicker}
                              onChange={(e) =>
                                applyRecalc(
                                  adminLeaveForm.employeeId,
                                  adminLeaveForm.type,
                                  adminLeaveForm.startDate,
                                  e.target.value
                                )
                              }
                              className="w-full px-3 py-2.5 text-sm font-mono border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#D63F34]/30 focus:border-[#D63F34]"
                            />
                          </div>
                        </div>

                        {isRiposo ? (
                          <div className="rounded-xl bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200 dark:border-emerald-800/40 px-3.5 py-2.5 text-xs text-emerald-900 dark:text-emerald-200 font-semibold">
                            Riposo per contratti a chiamata o collaboratori
                          </div>
                        ) : (
                          <>
                            {breakdown && breakdown.calendarDays > 0 && (
                              <div className="rounded-xl bg-slate-50 dark:bg-[#26221E] border border-slate-200 dark:border-[#332D27] px-3.5 py-3 text-xs text-slate-700 dark:text-[#B8B0A6] space-y-1.5">
                                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-[#B8B0A6]">
                                  <span>
                                    Periodo:{' '}
                                    <strong className="text-slate-900 dark:text-[#F5F3EE] font-mono">
                                      {formatDateIT(adminLeaveForm.startDate)} → {formatDateIT(adminLeaveForm.endDate)}
                                    </strong>{' '}
                                    ({breakdown.calendarDays} gg)
                                  </span>
                                  {breakdown.excludedClosureDaysEquiv > 0 ? (
                                    <span className="font-medium text-amber-800 dark:text-amber-300">
                                      Chiusure locale escluse ({breakdown.closureLabels.join(', ')}):{' '}
                                      {formatHours(breakdown.excludedClosureDaysEquiv)} gg
                                    </span>
                                  ) : (
                                    <span>Nessuna chiusura locale nel periodo</span>
                                  )}
                                </div>
                                <div className="font-semibold tabular-nums text-slate-900 dark:text-[#F5F3EE]">
                                  {breakdown.effectiveWorkDays} gg × {formatHours(dailyH)} h/gg ={' '}
                                  <span className="text-[#D63F34]">{adminLeaveForm.hours} ore</span>
                                </div>
                                {isFerieLocked && (
                                  <p className="text-[11px] text-slate-500 dark:text-[#B8B0A6]">
                                    Conteggio automatico in ore da contratto (esclusi solo i giorni di chiusura del locale).
                                  </p>
                                )}
                              </div>
                            )}

                            <div>
                              <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1.5">
                                Ore Totali Contabilizzate
                              </label>
                              <input
                                type="number"
                                step={activeLeavePermitStep}
                                min={activeLeavePermitStep}
                                max="2000"
                                required
                                readOnly={isFerieLocked}
                                value={adminLeaveForm.hours}
                                onChange={(e) => {
                                  if (isFerieLocked) return;
                                  setAdminLeaveForm({
                                    ...adminLeaveForm,
                                    hours: e.target.value,
                                  });
                                }}
                                className={`w-full px-3 py-2.5 text-sm font-mono border border-slate-200 dark:border-[#332D27] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#D63F34]/30 focus:border-[#D63F34] ${
                                  isFerieLocked
                                    ? 'bg-slate-100 dark:bg-[#161411] text-slate-700 dark:text-[#B8B0A6] cursor-not-allowed'
                                    : 'bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE]'
                                }`}
                              />
                            </div>
                          </>
                        )}
                      </>
                    )}
                  </>
                );
              })()}
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1.5">
                  Codice Protocollo INPS / Pratica INAIL (opzionale)
                </label>
                <input
                  type="text"
                  maxLength={80}
                  value={adminLeaveForm.protocolCode}
                  onChange={(e) =>
                    setAdminLeaveForm({
                      ...adminLeaveForm,
                      protocolCode: e.target.value,
                    })
                  }
                  placeholder="Es. PUC-987654"
                  className="w-full px-3 py-2.5 text-sm font-mono border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] placeholder:text-slate-400 dark:placeholder:text-[#787067] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#D63F34]/30 focus:border-[#D63F34]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1.5">
                  Note
                </label>
                <input
                  type="text"
                  maxLength={300}
                  value={adminLeaveForm.notes}
                  onChange={(e) =>
                    setAdminLeaveForm({
                      ...adminLeaveForm,
                      notes: e.target.value,
                    })
                  }
                  placeholder="Eventuali note aggiuntive"
                  className="w-full px-3 py-2.5 text-sm border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] placeholder:text-slate-400 dark:placeholder:text-[#787067] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#D63F34]/30 focus:border-[#D63F34]"
                />
              </div>
              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-200 dark:border-[#332D27]">
                <button
                  type="button"
                  onClick={() => setLeaveModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 dark:text-[#F5F3EE] bg-slate-100 dark:bg-[#26221E] border border-slate-200 dark:border-[#332D27] hover:bg-slate-200 dark:hover:bg-[#332D27] rounded-xl transition-colors"
                >
                  Annulla
                </button>
                <button
                  type="submit"
                  disabled={savingAdminLeave}
                  className="px-5 py-2 text-xs font-semibold text-white bg-[#2D251F] dark:bg-[#D63F34] rounded-xl hover:opacity-90 disabled:opacity-50 transition-opacity"
                >
                  {savingAdminLeave ? 'Salvataggio...' : 'Salva e Approva'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* CONFIRM DELETE OR SUSPEND EMPLOYEE MODAL */}
      {empToDelete && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-2xl max-w-lg w-full overflow-hidden shadow-2xl">
            <div className="p-6 space-y-4">
              <div className="flex items-start gap-4">
                <div
                  className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 ${
                    empToDelete.status === 'suspended'
                      ? 'bg-red-100 dark:bg-red-950/50 text-red-700 dark:text-red-400'
                      : 'bg-amber-100 dark:bg-amber-950/50 text-amber-700 dark:text-amber-400'
                  }`}
                >
                  {empToDelete.status === 'suspended' ? (
                    <Trash2 className="w-6 h-6" />
                  ) : (
                    <AlertTriangle className="w-6 h-6" />
                  )}
                </div>
                <div className="space-y-1 min-w-0 flex-1">
                  <h3 className="text-base font-bold text-slate-900 dark:text-[#F5F3EE]">
                    {empToDelete.status === 'suspended'
                      ? 'Conferma eliminazione definitiva'
                      : 'Sospensione o eliminazione dipendente'}
                  </h3>
                  <p className="text-sm font-semibold text-slate-800 dark:text-[#F5F3EE]">
                    {empToDelete.firstName} {empToDelete.lastName}{' '}
                    <span className="font-mono text-xs text-slate-500 dark:text-[#B8B0A6] font-normal">
                      ({empToDelete.badgeCode})
                    </span>
                  </p>
                  <p className="text-xs text-slate-500 dark:text-[#B8B0A6] truncate">
                    {empToDelete.email} · Reparto {empToDelete.department}
                  </p>
                </div>
              </div>

              {/* Status Indicator */}
              <div className="bg-slate-50 dark:bg-[#26221E] border border-slate-200 dark:border-[#332D27] rounded-xl p-3 text-xs flex items-center justify-between">
                <span className="text-slate-600 dark:text-[#B8B0A6] font-medium">
                  Stato contrattuale attuale:
                </span>
                {empToDelete.status === 'active' ? (
                  <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 px-2.5 py-0.5 rounded-full border border-emerald-200 dark:border-emerald-800/50">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Attivo (abilitato a timbrare)
                  </span>
                ) : empToDelete.status === 'suspended' ? (
                  <span className="inline-flex items-center gap-1 font-semibold text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 px-2.5 py-0.5 rounded-full border border-red-200 dark:border-red-800/50">
                    <PauseCircle className="w-3.5 h-3.5" />
                    Sospeso (bloccato)
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 font-semibold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 px-2.5 py-0.5 rounded-full border border-amber-200 dark:border-amber-800/50">
                    <Clock className="w-3.5 h-3.5" />
                    In attesa di approvazione
                  </span>
                )}
              </div>

              {/* Informative Guidance */}
              {empToDelete.status === 'active' ? (
                <div className="text-xs text-slate-600 dark:text-[#B8B0A6] leading-relaxed bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/70 dark:border-amber-800/50 rounded-xl p-3.5 space-y-1.5">
                  <div className="font-semibold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                    <PauseCircle className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" />
                    Consiglio: puoi sospenderlo prima di eliminarlo
                  </div>
                  <p>
                    Se <strong>sospendi</strong> il dipendente, il suo accesso e le timbrature QR vengono immediatamente bloccate, ma manterrai salvato lo storico dei turni e dei dati contrattuali.
                  </p>
                  <p className="text-slate-500 dark:text-[#8E867D]">
                    Se invece confermi l&apos;<strong>eliminazione definitiva</strong>, l&apos;anagrafica e il contratto verranno rimossi per sempre.
                  </p>
                </div>
              ) : (
                <div className="text-xs text-slate-600 dark:text-[#B8B0A6] leading-relaxed bg-red-50/70 dark:bg-red-950/30 border border-red-200/70 dark:border-red-800/50 rounded-xl p-3.5 space-y-1">
                  <div className="font-semibold text-red-900 dark:text-red-200">
                    Attenzione: operazione irreversibile
                  </div>
                  <p>
                    L’eliminazione cancellerà definitivamente il record anagrafico e contrattuale di{' '}
                    <strong>
                      {empToDelete.firstName} {empToDelete.lastName}
                    </strong>{' '}
                    dal database.
                  </p>
                </div>
              )}

              {/* Self Delete warning if superadmin employee profile */}
              {empToDelete.email.trim().toLowerCase() === currentUserEmail.trim().toLowerCase() && (
                <div className="text-xs text-blue-900 dark:text-blue-200 bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800/50 rounded-xl p-3 flex items-start gap-2">
                  <ShieldAlert className="w-4 h-4 text-blue-700 dark:text-blue-400 shrink-0 mt-0.5" />
                  <div>
                    <strong>Nota sull&apos;account amministratore:</strong> Questo profilo dipendente corrisponde alla tua email. Il tuo accesso e privilegi Superadmin rimarranno garantiti, ma il profilo badge da dipendente associato verrà eliminato.
                  </div>
                </div>
              )}
            </div>

            {/* Modal Actions */}
            <div className="px-6 py-4 bg-slate-50 dark:bg-[#26221E] border-t border-slate-200 dark:border-[#332D27] flex flex-wrap items-center justify-between gap-2.5">
              <button
                type="button"
                onClick={() => setEmpToDelete(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 dark:text-[#F5F3EE] bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-lg hover:bg-slate-100 dark:hover:bg-[#332D27] transition-colors"
              >
                Annulla
              </button>

              <div className="flex flex-wrap items-center gap-2">
                {empToDelete.status === 'active' && (
                  <button
                    type="button"
                    disabled={deletingEmp || suspendingEmpId === empToDelete.id}
                    onClick={() => void handleToggleSuspendEmployee(empToDelete, 'suspended')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-amber-900 bg-amber-100 hover:bg-amber-200 border border-amber-300 rounded-lg transition-colors disabled:opacity-50"
                  >
                    <PauseCircle className="w-4 h-4" />
                    {suspendingEmpId === empToDelete.id
                      ? 'Sospensione...'
                      : 'Sospendi Dipendente'}
                  </button>
                )}

                {empToDelete.status === 'suspended' && (
                  <button
                    type="button"
                    disabled={deletingEmp || suspendingEmpId === empToDelete.id}
                    onClick={() => void handleToggleSuspendEmployee(empToDelete, 'active')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-emerald-800 bg-emerald-100 hover:bg-emerald-200 border border-emerald-300 rounded-lg transition-colors disabled:opacity-50"
                  >
                    <PlayCircle className="w-4 h-4" />
                    {suspendingEmpId === empToDelete.id
                      ? 'Attivazione...'
                      : 'Riattiva'}
                  </button>
                )}

                <button
                  type="button"
                  disabled={deletingEmp}
                  onClick={() => void handleConfirmDeleteEmployee()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg transition-colors disabled:opacity-50"
                >
                  <Trash2 className="w-4 h-4" />
                  {deletingEmp ? 'Eliminazione...' : 'Elimina Definitivamente'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* CONFIRM DELETE TERMINAL MODAL */}
      {termToDelete && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-2xl max-w-md w-full overflow-hidden shadow-2xl">
            <div className="p-6 space-y-3">
              <div className="flex items-start gap-3">
                <div className="w-11 h-11 rounded-xl bg-red-100 dark:bg-red-950/50 text-red-700 dark:text-red-400 flex items-center justify-center shrink-0">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-[#F5F3EE]">
                    Eliminare il terminale QR?
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-[#B8B0A6] mt-1">
                    Stai per eliminare <strong>{termToDelete.name}</strong> ({termToDelete.location}). I QR esposti su questo terminale non saranno più validi per la timbratura.
                  </p>
                </div>
              </div>
            </div>
            <div className="px-6 py-4 bg-slate-50 dark:bg-[#26221E] border-t border-slate-200 dark:border-[#332D27] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setTermToDelete(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 dark:text-[#F5F3EE] bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-lg"
              >
                Annulla
              </button>
              <button
                type="button"
                disabled={deletingTerm}
                onClick={() => void handleConfirmDeleteTerminal()}
                className="px-4 py-2 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg disabled:opacity-50"
              >
                {deletingTerm ? 'Eliminazione...' : 'Elimina Terminale'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CONFIRM PERMANENT TRASH DELETION MODAL */}
      {confirmTrashAction && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-2xl max-w-md w-full overflow-hidden shadow-2xl">
            <div className="p-6 space-y-3">
              <div className="flex items-start gap-3">
                <div className="w-11 h-11 rounded-xl bg-red-100 dark:bg-red-950/50 text-red-700 dark:text-red-400 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div className="space-y-1.5">
                  <h3 className="text-base font-bold text-slate-900 dark:text-[#F5F3EE]">
                    {confirmTrashAction.kind === 'empty_trash'
                      ? 'Svuotare definitivamente il Cestino?'
                      : confirmTrashAction.kind === 'delete_selected'
                        ? 'Eliminare definitivamente gli elementi selezionati?'
                        : confirmTrashAction.kind === 'log'
                          ? 'Eliminare definitivamente questa timbratura?'
                          : 'Eliminare definitivamente questo report?'}
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-[#B8B0A6] leading-relaxed">
                    {confirmTrashAction.kind === 'empty_trash' ? (
                      <>
                        Verranno eliminati in modo irreversibile{' '}
                        <strong>{trashedLogs.length} timbrature</strong> e{' '}
                        <strong>{trashedReports.length} report</strong> presenti nel cestino. Vuoi procedere comunque?
                      </>
                    ) : confirmTrashAction.kind === 'delete_selected' ? (
                      <>
                        Verranno eliminati in modo irreversibile{' '}
                        <strong>{validSelectedTrashLogIds.length} timbrature</strong> e{' '}
                        <strong>{validSelectedTrashReportIds.length} report</strong> selezionati dal cestino. Vuoi procedere comunque?
                      </>
                    ) : confirmTrashAction.kind === 'log' ? (
                      <>
                        La timbratura di{' '}
                        <strong>{confirmTrashAction.log.employeeName}</strong> del{' '}
                        <strong>{formatDateIT(confirmTrashAction.log.date)}</strong> verrà cancellata per sempre e non potrà più essere ripristinata.
                      </>
                    ) : (
                      <>
                        Il report{' '}
                        <strong>&ldquo;{confirmTrashAction.report.title}&rdquo;</strong> verrà cancellato per sempre dal database e non potrà più essere ripristinato.
                      </>
                    )}
                  </p>
                </div>
              </div>
            </div>
            <div className="px-6 py-4 bg-slate-50 dark:bg-[#26221E] border-t border-slate-200 dark:border-[#332D27] flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={executingTrashAction}
                onClick={() => setConfirmTrashAction(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 dark:text-[#F5F3EE] bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-lg"
              >
                Annulla
              </button>
              <button
                type="button"
                disabled={executingTrashAction}
                onClick={() => void handleExecuteTrashPermanentAction()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {executingTrashAction
                  ? 'Eliminazione...'
                  : confirmTrashAction.kind === 'empty_trash'
                    ? 'Conferma Svuota Cestino'
                    : confirmTrashAction.kind === 'delete_selected'
                      ? `Elimina selezionati (${selectedTrashCount})`
                      : 'Elimina per sempre'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CONFIRM DELETE LEAVES MODAL */}
      {confirmLeaveDelete && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-2xl max-w-md w-full overflow-hidden shadow-2xl">
            <div className="p-6 space-y-3">
              <div className="flex items-start gap-3">
                <div className="w-11 h-11 rounded-xl bg-red-100 dark:bg-red-950/50 text-red-700 dark:text-red-400 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div className="space-y-1.5">
                  <h3 className="text-base font-bold text-slate-900 dark:text-[#F5F3EE]">
                    {confirmLeaveDelete.kind === 'single'
                      ? 'Eliminare questa pratica?'
                      : `Eliminare ${confirmLeaveDelete.ids.length} pratiche selezionate?`}
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-[#B8B0A6] leading-relaxed">
                    {confirmLeaveDelete.kind === 'single' ? (
                      <>
                        La voce <strong>{leaveTypeLabel(confirmLeaveDelete.req.type)}</strong> di{' '}
                        <strong>{confirmLeaveDelete.req.employeeName}</strong> (
                        {formatDateIT(confirmLeaveDelete.req.startDate)} →{' '}
                        {formatDateIT(confirmLeaveDelete.req.endDate)}) verrà eliminata definitivamente.
                      </>
                    ) : (
                      <>
                        Le <strong>{confirmLeaveDelete.ids.length} pratiche</strong> selezionate verranno eliminate definitivamente dallo storico Ferie, Permessi, Malattia & Riposi.
                      </>
                    )}
                  </p>
                </div>
              </div>
            </div>
            <div className="px-6 py-4 bg-slate-50 dark:bg-[#26221E] border-t border-slate-200 dark:border-[#332D27] flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deletingLeaves}
                onClick={() => setConfirmLeaveDelete(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 dark:text-[#F5F3EE] bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-lg"
              >
                Annulla
              </button>
              <button
                type="button"
                disabled={deletingLeaves}
                onClick={() => void handleConfirmDeleteLeaves()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {deletingLeaves
                  ? 'Eliminazione...'
                  : confirmLeaveDelete.kind === 'single'
                    ? 'Elimina'
                    : `Cancella (${confirmLeaveDelete.ids.length})`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* KIOSK DISPLAY SEDE MODAL (Static QR + Live 6-Digit TOTP Code) */}
      {kioskTerminal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-2xl max-w-lg w-full overflow-hidden shadow-2xl">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-[#F5F3EE]">
                  Display Sede — {kioskTerminal.name}
                </h3>
                <p className="text-xs text-slate-500 dark:text-[#B8B0A6]">{kioskTerminal.location}</p>
              </div>
              <button
                type="button"
                onClick={() => setKioskTerminal(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-[#F5F3EE]"
                aria-label="Chiudi display sede"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-5 flex flex-col items-center">
              <QrCodeDisplay
                terminal={kioskTerminal}
                companyName={qrBrandForm.companyName}
                logoDataUrl={qrBrandForm.logoDataUrl}
                tagline={qrBrandForm.qrTagline}
                theme={qrBrandForm.qrTheme}
                centerLogo={qrBrandForm.qrCenterLogo}
                size={210}
              />

              {(() => {
                const liveTotp = totpByTerminal[kioskTerminal.id];
                const pct = liveTotp
                  ? Math.round((liveTotp.remainingSeconds / TOTP_PERIOD_SECONDS) * 100)
                  : 100;
                return (
                  <div className="w-full rounded-2xl bg-slate-900 dark:bg-[#26221E] text-white p-5 text-center space-y-3">
                    <div className="text-xs font-semibold uppercase tracking-wider text-amber-400">
                      Codice di Verifica a 6 Cifre (Valido {TOTP_PERIOD_SECONDS} secondi)
                    </div>
                    <div
                      draggable={false}
                      onCopy={(e) => e.preventDefault()}
                      onCut={(e) => e.preventDefault()}
                      onContextMenu={(e) => e.preventDefault()}
                      onDragStart={(e) => e.preventDefault()}
                      className="font-mono text-4xl sm:text-5xl font-bold tracking-[0.3em] tabular-nums text-white select-none cursor-default"
                    >
                      {liveTotp ? liveTotp.code : '------'}
                    </div>
                    <div className="w-full h-2 bg-slate-700 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-amber-400 transition-all duration-500"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <div className="text-xs text-slate-300 tabular-nums">
                      Aggiornamento automatico tra{' '}
                      <strong className="text-white">
                        {liveTotp ? liveTotp.remainingSeconds : TOTP_PERIOD_SECONDS}s
                      </strong>
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {settingsForm.totpCheckEnabled
                        ? 'Codice anti-copia: va letto e digitato manualmente al momento della timbratura.'
                        : settingsForm.gpsRandomCodeEnabled
                          ? 'Display Sede disattivato: sull’app dipendenti viene generato un codice random automatico dopo verifica GPS + QR.'
                          : 'Controllo numerico a 6 cifre attualmente disattivato nelle Impostazioni Azienda.'}
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* EMPLOYEE INSPECTION / "CONSULTA" MODAL */}
      {viewingEmp && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl max-w-xl w-full max-h-[90vh] overflow-hidden flex flex-col shadow-2xl">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <UserCheck className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                <h3 className="text-base font-semibold text-slate-900 dark:text-[#F5F3EE]">
                  Scheda Anagrafica & Contratto — {viewingEmp.firstName} {viewingEmp.lastName}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setViewingEmp(null)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto space-y-4 text-sm">
              <div className="grid grid-cols-2 gap-4 bg-slate-50 dark:bg-[#26221E] p-4 rounded-xl border border-slate-200 dark:border-[#332D27]">
                <div>
                  <span className="text-xs text-slate-500 dark:text-[#B8B0A6] block">Nome e Cognome</span>
                  <span className="font-bold text-slate-900 dark:text-[#F5F3EE]">{viewingEmp.firstName} {viewingEmp.lastName}</span>
                </div>
                <div>
                  <span className="text-xs text-slate-500 dark:text-[#B8B0A6] block">Matricola / Badge</span>
                  <span className="font-mono font-semibold text-blue-600 dark:text-blue-400">{viewingEmp.badgeCode}</span>
                </div>
                <div>
                  <span className="text-xs text-slate-500 dark:text-[#B8B0A6] block">Email Aziendale / Login</span>
                  <span className="font-mono text-slate-800 dark:text-[#F5F3EE]">{viewingEmp.email}</span>
                </div>
                <div>
                  <span className="text-xs text-slate-500 dark:text-[#B8B0A6] block">Reparto</span>
                  <span className="text-slate-800 dark:text-[#F5F3EE]">{viewingEmp.department}</span>
                </div>
              </div>

              <div className="space-y-2">
                <h4 className="text-xs font-semibold text-slate-900 dark:text-[#F5F3EE] uppercase tracking-wider">
                  Indirizzo e Recapiti Personali
                </h4>
                <div className="grid grid-cols-2 gap-3 p-3 bg-slate-50 dark:bg-[#26221E] rounded-xl border border-slate-200 dark:border-[#332D27]">
                  <div className="col-span-2">
                    <span className="text-xs text-slate-500 dark:text-[#B8B0A6] block">Indirizzo Residenza</span>
                    <span className="text-slate-800 dark:text-[#F5F3EE]">
                      {viewingEmp.street ? `${viewingEmp.street}${viewingEmp.streetNumber ? `, ${viewingEmp.streetNumber}` : ''}` : '—'}
                      {viewingEmp.postalCode || viewingEmp.city || viewingEmp.province ? ` — ${viewingEmp.postalCode || ''} ${viewingEmp.city || ''} (${viewingEmp.province || ''})` : ''}
                    </span>
                  </div>
                  <div>
                    <span className="text-xs text-slate-500 dark:text-[#B8B0A6] block">Email Personale</span>
                    <span className="text-slate-800 dark:text-[#F5F3EE]">{viewingEmp.personalEmail || '—'}</span>
                  </div>
                  <div>
                    <span className="text-xs text-slate-500 dark:text-[#B8B0A6] block">Cellulare / Telefono</span>
                    <span className="text-slate-800 dark:text-[#F5F3EE]">{viewingEmp.mobile || '—'}</span>
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <h4 className="text-xs font-semibold text-slate-900 dark:text-[#F5F3EE] uppercase tracking-wider">
                  Dati Contrattuali
                </h4>
                <div className="grid grid-cols-2 gap-3 p-3 bg-slate-50 dark:bg-[#26221E] rounded-xl border border-slate-200 dark:border-[#332D27]">
                  <div>
                    <span className="text-xs text-slate-500 dark:text-[#B8B0A6] block">Tipologia Contratto</span>
                    <span className="font-medium text-slate-900 dark:text-[#F5F3EE]">{contractTypeLabel(viewingEmp.contractType)}</span>
                  </div>
                  <div>
                    <span className="text-xs text-slate-500 dark:text-[#B8B0A6] block">CCNL e Livello</span>
                    <span className="font-medium text-slate-900 dark:text-[#F5F3EE]">{viewingEmp.ccnlLevel}</span>
                  </div>
                  <div>
                    <span className="text-xs text-slate-500 dark:text-[#B8B0A6] block">Orario e Giorni</span>
                    <span className="font-mono text-slate-800 dark:text-[#F5F3EE]">{viewingEmp.weeklyHours}h / settimana ({viewingEmp.workDaysPerWeek} gg)</span>
                  </div>
                  <div>
                    <span className="text-xs text-slate-500 dark:text-[#B8B0A6] block">Data Assunzione</span>
                    <span className="font-mono text-slate-800 dark:text-[#F5F3EE]">{formatDateIT(viewingEmp.hireDate)}</span>
                  </div>
                </div>
              </div>
            </div>
            <div className="px-5 py-3 border-t border-slate-200 dark:border-[#332D27] flex justify-end">
              <button
                type="button"
                onClick={() => setViewingEmp(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 dark:text-[#F5F3EE] bg-slate-100 dark:bg-[#26221E] hover:bg-slate-200 dark:hover:bg-[#332D27] rounded-lg transition-colors"
              >
                Chiudi
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CREA REPORT MODAL (SELECT DATE RANGE & CREATE ARCHIVE REPORT) */}
      {createReportModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-report-modal-title"
        >
          <div className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-2xl max-w-lg w-full overflow-hidden shadow-2xl">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] flex items-center justify-between gap-3">
              <div>
                <h3
                  id="create-report-modal-title"
                  className="text-base font-bold text-slate-900 dark:text-[#F5F3EE]"
                >
                  Crea Report Presenze
                </h3>
                <p className="text-xs text-slate-500 dark:text-[#B8B0A6] mt-0.5">
                  Seleziona le date desiderate. Dopo la creazione potrai esportarlo in CSV, Excel o PDF.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCreateReportModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg"
                aria-label="Chiudi finestra Crea Report"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={(e) => void handleConfirmCreateReport(e)} className="p-5 space-y-4">
              {/* Quick Period Presets */}
              <div>
                <span className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-2">
                  Scelta rapida periodo
                </span>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => applyModalReportRange(todayIso, todayIso)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                      modalReportStart === todayIso && modalReportEnd === todayIso
                        ? 'bg-[#2D251F] dark:bg-[#D63F34] text-white border-transparent'
                        : 'text-slate-700 dark:text-[#F5F3EE] bg-slate-100 dark:bg-[#26221E] border-slate-200 dark:border-[#332D27] hover:bg-slate-200 dark:hover:bg-[#332D27]'
                    }`}
                  >
                    Giornaliero (Oggi)
                  </button>
                  <button
                    type="button"
                    onClick={() => applyModalReportRange(weekBounds.start, weekBounds.end)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                      modalReportStart === weekBounds.start && modalReportEnd === weekBounds.end
                        ? 'bg-[#2D251F] dark:bg-[#D63F34] text-white border-transparent'
                        : 'text-slate-700 dark:text-[#F5F3EE] bg-slate-100 dark:bg-[#26221E] border-slate-200 dark:border-[#332D27] hover:bg-slate-200 dark:hover:bg-[#332D27]'
                    }`}
                  >
                    Settimanale
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const cur = getMonthBounds();
                      applyModalReportRange(cur.start, cur.end);
                    }}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                      modalReportStart === monthBounds.start && modalReportEnd === monthBounds.end
                        ? 'bg-[#2D251F] dark:bg-[#D63F34] text-white border-transparent'
                        : 'text-slate-700 dark:text-[#F5F3EE] bg-slate-100 dark:bg-[#26221E] border-slate-200 dark:border-[#332D27] hover:bg-slate-200 dark:hover:bg-[#332D27]'
                    }`}
                  >
                    Mensile (Corrente)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const prev = getPreviousMonthBounds();
                      applyModalReportRange(prev.start, prev.end);
                    }}
                    className="px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-[#F5F3EE] bg-slate-100 dark:bg-[#26221E] border border-slate-200 dark:border-[#332D27] rounded-lg hover:bg-slate-200 dark:hover:bg-[#332D27]"
                  >
                    Mese scorso
                  </button>
                </div>
              </div>

              {/* Date Pickers */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label
                    htmlFor="modal-report-start"
                    className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1.5"
                  >
                    Data Inizio (Dal)
                  </label>
                  <input
                    id="modal-report-start"
                    type="date"
                    required
                    value={modalReportStart}
                    onClick={openNativeDatePicker}
                    onChange={(e) => {
                      const nextStart = e.target.value;
                      const nextEnd =
                        modalReportEnd && modalReportEnd >= nextStart
                          ? modalReportEnd
                          : nextStart;
                      applyModalReportRange(nextStart, nextEnd);
                    }}
                    className="w-full px-3 py-2.5 text-sm font-mono border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                  />
                </div>
                <div>
                  <label
                    htmlFor="modal-report-end"
                    className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1.5"
                  >
                    Data Fine (Al)
                  </label>
                  <input
                    id="modal-report-end"
                    type="date"
                    required
                    value={modalReportEnd}
                    min={modalReportStart || undefined}
                    onClick={openNativeDatePicker}
                    onChange={(e) => {
                      const nextEnd = e.target.value;
                      applyModalReportRange(modalReportStart, nextEnd);
                    }}
                    className="w-full px-3 py-2.5 text-sm font-mono border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                  />
                </div>
              </div>

              {/* Optional Custom Title */}
              <div>
                <label
                  htmlFor="modal-report-title"
                  className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1.5"
                >
                  Titolo Report
                </label>
                <input
                  id="modal-report-title"
                  type="text"
                  maxLength={120}
                  value={modalReportTitle}
                  onChange={(e) => {
                    setModalReportTitle(e.target.value);
                    setModalReportTitleCustom(true);
                  }}
                  placeholder="Es. Report Mensile Dicembre"
                  className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                />
              </div>

              {/* Live Preview Box */}
              {modalReportBundle && modalReportStart && modalReportEnd && modalReportEnd >= modalReportStart && (
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#26221E] border border-slate-200 dark:border-[#332D27] space-y-1.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-800 dark:text-[#F5F3EE]">
                      Anteprima {formatReportPeriodKindLabel(detectReportPeriodKind(modalReportStart, modalReportEnd))}
                    </span>
                    <span className="font-mono text-slate-600 dark:text-[#B8B0A6]">
                      {modalReportStart === modalReportEnd
                        ? formatDateIT(modalReportStart)
                        : `${formatDateIT(modalReportStart)} → ${formatDateIT(modalReportEnd)}`}
                    </span>
                  </div>
                  <div className="text-slate-600 dark:text-[#B8B0A6]">
                    <strong className="text-slate-900 dark:text-[#F5F3EE]">
                      {modalReportBundle.summaries.length}
                    </strong>{' '}
                    dipendenti ·{' '}
                    <strong className="text-slate-900 dark:text-[#F5F3EE]">
                      {modalReportBundle.sessions.length}
                    </strong>{' '}
                    sessioni ·{' '}
                    <strong className="text-slate-900 dark:text-[#F5F3EE]">
                      {modalReportBundle.summaries
                        .reduce((acc, s) => acc + s.workedHours, 0)
                        .toFixed(1)}
                      h
                    </strong>{' '}
                    lavorate
                  </div>
                  {modalReportBundle.unresolvedAnomalies.length > 0 && (
                    <div className="text-[11px] text-amber-700 dark:text-amber-300 font-medium">
                      Nota: {modalReportBundle.unresolvedAnomalies.length} anomalie aperte verranno escluse automaticamente dal tracciato buste paga.
                    </div>
                  )}
                </div>
              )}

              {modalReportError && (
                <div className="text-xs font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-xl p-3">
                  {modalReportError}
                </div>
              )}

              <div className="pt-2 border-t border-slate-200 dark:border-[#332D27] flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setCreateReportModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 dark:text-[#F5F3EE] bg-slate-100 dark:bg-[#26221E] hover:bg-slate-200 dark:hover:bg-[#332D27] rounded-xl transition-colors"
                >
                  Annulla
                </button>
                <button
                  type="submit"
                  disabled={savingReport}
                  className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold text-white bg-[#2D251F] dark:bg-[#D63F34] hover:opacity-90 disabled:opacity-50 rounded-xl transition-opacity"
                >
                  <Plus className="w-4 h-4" />
                  {savingReport ? 'Creazione in corso...' : 'Crea Report'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
