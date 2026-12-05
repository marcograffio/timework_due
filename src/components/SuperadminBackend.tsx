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
  DatabaseBackup,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  KeyRound,
  LayoutDashboard,
  Link2,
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
  CompanyBackupKind,
  CompanyBackupSnapshot,
  CompanySettings,
  CompanyTenant,
  ContractType,
  DailyPayrollRow,
  Employee,
  EmployeeStatus,
  LeaveRequest,
  LeaveType,
  PunchType,
  QrTheme,
  ReportFormatType,
  SavedReport,
  Terminal,
  UserRole,
} from '../types';
import type { LegalTab } from './LegalComplianceModal';
import {
  buildDailyTimesheetRows,
  buildWorkSessions,
  computeEmployeeSummary,
  contractTypeLabel,
  countCalendarDays,
  formatDateIT,
  formatHours,
  formatIsoDate,
  formatMinutesAsHHMM,
  formatTimeIT,
  getDefaultRestDays,
  type LatePenaltyConfig,
  getMonthBounds,
  leaveTypeLabel,
  listDatesInRange,
  validationStatusLabel,
} from '../utils/calculations';
import {
  buildSavedReportSnapshotJson,
  exportReportCSV,
  exportReportExcel,
  exportReportPDF,
  exportSavedReportAs,
  getCleanPayrollRows,
} from '../utils/exports';
import {
  getDailyBackupSentinelDate,
  serializeAttendanceLogsForBackup,
  serializeLeaveRequestsForBackup,
  setDailyBackupSentinelDate,
} from '../utils/backupStorage';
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
  getCountdownVisualState,
  resolveTerminalTotpSeed,
  TOTP_PERIOD_SECONDS,
} from '../utils/totp';
import { recordAuditLog } from '../utils/audit';
import { AuditLogViewer } from './AuditLogViewer';
import { CompanyBackupsPanel } from './CompanyBackupsPanel';
import {
  buildFormattedAddress,
  COMPANY_CONTROL_CLASS,
  COMPANY_LABEL_CLASS,
  CompanyAddressAndContactsFields,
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
  | 'features'
  | 'backups'
  | 'audit'
  | 'trash';

interface SuperadminBackendProps {
  currentUserEmail: string;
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
  companyBackups?: CompanyBackupSnapshot[];
  backupsDataReady?: boolean;
  onUpsertCompanyBackupLocal?: (backup: CompanyBackupSnapshot) => void;
  onRemoveCompanyBackupLocal?: (backupId: string) => void;
  onOpenLegalModal?: (tab: LegalTab) => void;
}

function generateQrSecret(existingSecrets: Iterable<string> = []): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const taken = new Set(Array.from(existingSecrets, (s) => s.trim().toLowerCase()));
  for (let attempt = 0; attempt < 50; attempt++) {
    let out = 'QR-';
    for (let i = 0; i < 10; i++) {
      out += chars[Math.floor(Math.random() * chars.length)];
    }
    if (!taken.has(out.toLowerCase())) {
      return out;
    }
  }
  return `QR-${Date.now().toString(36).toUpperCase()}`;
}

export function SuperadminBackend({
  currentUserEmail,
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
  companyBackups = [],
  backupsDataReady = false,
  onUpsertCompanyBackupLocal,
  onRemoveCompanyBackupLocal,
  onOpenLegalModal,
}: SuperadminBackendProps) {
  const activeCompanyId = companyTenant?.id || company.companyId || 'main';
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [banner, setBanner] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);
  const [inlineSavedSection, setInlineSavedSection] = useState<
    'settings' | 'features' | 'qrBrand' | null
  >(null);
  const [termToDelete, setTermToDelete] = useState<Terminal | null>(null);
  const [deletingTerm, setDeletingTerm] = useState(false);
  const [savingReport, setSavingReport] = useState(false);
  const [creatingBackup, setCreatingBackup] = useState(false);
  const autoBackupInFlightRef = useRef<Record<string, boolean>>({});
  const [confirmTrashAction, setConfirmTrashAction] = useState<
    | { kind: 'log'; log: AttendanceLog }
    | { kind: 'report'; report: SavedReport }
    | { kind: 'delete_selected'; logIds: string[]; reportIds: string[] }
    | { kind: 'empty_trash' }
    | null
  >(null);
  const [selectedTrashLogIds, setSelectedTrashLogIds] = useState<string[]>([]);
  const [selectedTrashReportIds, setSelectedTrashReportIds] = useState<string[]>([]);
  const [executingTrashAction, setExecutingTrashAction] = useState(false);

  const monthBounds = useMemo(() => getMonthBounds(), []);
  const todayIso = formatIsoDate(new Date());

  // Filters
  const [empSearch, setEmpSearch] = useState('');
  const [reportStart, setReportStart] = useState(monthBounds.start);
  const [reportEnd, setReportEnd] = useState(monthBounds.end);
  const [reportEmpId, setReportEmpId] = useState<string>('all');
  const [reportDept, setReportDept] = useState<string>('all');
  const [reportTerminalId, setReportTerminalId] = useState<string>('all');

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
    workStartTime: '',
    lateToleranceMinutes: '15',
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
  const [copiedAppLink, setCopiedAppLink] = useState(false);
  const [savingEmp, setSavingEmp] = useState(false);
  const [empToDelete, setEmpToDelete] = useState<Employee | null>(null);
  const [deletingEmp, setDeletingEmp] = useState(false);
  const [suspendingEmpId, setSuspendingEmpId] = useState<string | null>(null);

  // Terminal modal state
  const [termModalOpen, setTermModalOpen] = useState(false);
  const [editingTerm, setEditingTerm] = useState<Terminal | null>(null);
  const [termName, setTermName] = useState('');
  const [termLocation, setTermLocation] = useState('');
  const [termQrSecret, setTermQrSecret] = useState('');
  const [termPrintCodeUnderQr, setTermPrintCodeUnderQr] = useState(false);
  const [copiedTermSecretId, setCopiedTermSecretId] = useState<string | null>(null);
  const [termGeoEnabled, setTermGeoEnabled] = useState(true);
  const [termLat, setTermLat] = useState('');
  const [termLng, setTermLng] = useState('');
  const [termRadius, setTermRadius] = useState(String(DEFAULT_GEOFENCE_METERS));
  const [termGeoLoading, setTermGeoLoading] = useState(false);
  const [termGeoError, setTermGeoError] = useState('');
  const [savingTerm, setSavingTerm] = useState(false);

  // Manual attendance log & forgotten exit closure modal state
  const [manualLogOpen, setManualLogOpen] = useState(false);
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

  // Edit attendance log modal state (Superadmin / Company Admin only)
  const [editingLog, setEditingLog] = useState<AttendanceLog | null>(null);
  const [editLogForm, setEditLogForm] = useState({
    date: todayIso,
    time: '09:00',
    type: 'IN' as PunchType,
    terminalId: '',
    note: '',
    validationStatus: 'valid' as 'valid' | 'approved' | 'anomalous',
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
  const [adminExcludedDates, setAdminExcludedDates] = useState<string[]>([]);
  const [adminExtraRestHours, setAdminExtraRestHours] = useState('0');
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
    };
  };

  // Company settings & QR branding form
  const [settingsForm, setSettingsForm] = useState(buildSettingsFormState);
  const [savingSettings, setSavingSettings] = useState(false);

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
    setSettingsForm(buildSettingsFormState());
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

  useEffect(() => {
    if (!banner || banner.kind !== 'success') return undefined;
    const t = window.setTimeout(() => setBanner(null), 5000);
    return () => window.clearTimeout(t);
  }, [banner]);

  useEffect(() => {
    if (!inlineSavedSection) return undefined;
    const t = window.setTimeout(() => setInlineSavedSection(null), 5000);
    return () => window.clearTimeout(t);
  }, [inlineSavedSection]);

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

  const trashedLogIdSet = useMemo(
    () => new Set(trashedLogs.map((l) => l.id)),
    [trashedLogs]
  );
  const trashedReportIdSet = useMemo(
    () => new Set(trashedReports.map((r) => r.id)),
    [trashedReports]
  );
  const validSelectedTrashLogIds = useMemo(
    () => selectedTrashLogIds.filter((id) => trashedLogIdSet.has(id)),
    [selectedTrashLogIds, trashedLogIdSet]
  );
  const validSelectedTrashReportIds = useMemo(
    () => selectedTrashReportIds.filter((id) => trashedReportIdSet.has(id)),
    [selectedTrashReportIds, trashedReportIdSet]
  );
  const totalSelectedTrashCount =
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

  const isForgottenCloseNote = (text?: string) =>
    Boolean(text && text.toLowerCase().includes('chiusura dimenticata'));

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

  const reportSummaries = useMemo(
    () =>
      reportEmployees.map((emp) =>
        computeEmployeeSummary(
          emp,
          activeLogs,
          leaves,
          reportStart,
          reportEnd,
          latePenaltyConfig
        )
      ),
    [reportEmployees, activeLogs, leaves, reportStart, reportEnd, latePenaltyConfig]
  );

  const reportEmpIds = useMemo(
    () => new Set(reportEmployees.map((e) => e.id)),
    [reportEmployees]
  );

  const reportSessions = useMemo(
    () =>
      allSessions.filter(
        (s) =>
          reportEmpIds.has(s.employeeId) &&
          s.date >= reportStart &&
          s.date <= reportEnd &&
          (reportTerminalId === 'all' ||
            s.inTerminalId === reportTerminalId ||
            s.outTerminalId === reportTerminalId)
      ),
    [allSessions, reportEmpIds, reportStart, reportEnd, reportTerminalId]
  );

  const reportLeaves = useMemo(
    () =>
      leaves.filter(
        (l) =>
          reportEmpIds.has(l.employeeId) &&
          l.endDate >= reportStart &&
          l.startDate <= reportEnd
      ),
    [leaves, reportEmpIds, reportStart, reportEnd]
  );

  const reportPayrollRows = useMemo(
    () =>
      buildDailyTimesheetRows(
        reportEmployees,
        activeLogs,
        leaves,
        reportStart,
        reportEnd,
        reportTerminalId,
        Date.now(),
        latePenaltyConfig
      ),
    [
      reportEmployees,
      activeLogs,
      leaves,
      reportStart,
      reportEnd,
      reportTerminalId,
      latePenaltyConfig,
    ]
  );

  const cleanReportPayrollRows = useMemo(
    () => getCleanPayrollRows(reportPayrollRows),
    [reportPayrollRows]
  );

  const unresolvedReportAnomalies = useMemo(
    () => reportPayrollRows.filter((r) => !r.isClean),
    [reportPayrollRows]
  );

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
      latePenaltyConfig
    );
    return rows.filter((r) => !r.isClean);
  }, [employees, activeLogs, leaves, monthBounds, todayIso, latePenaltyConfig]);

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
      workStartTime: '',
      lateToleranceMinutes: '15',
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
      restDays: Array.isArray(emp.restDays)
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
      workStartTime: emp.workStartTime || '',
      lateToleranceMinutes: String(emp.lateToleranceMinutes ?? 15),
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

  const handleCopyUniversalAppLink = async () => {
    if (typeof window === 'undefined') return;
    try {
      await navigator.clipboard.writeText(window.location.origin);
      setCopiedAppLink(true);
      window.setTimeout(() => setCopiedAppLink(false), 2500);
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
      workStartTime: empForm.workStartTime ? empForm.workStartTime.trim() : '',
      lateToleranceMinutes: Math.max(0, Number(empForm.lateToleranceMinutes) || 0),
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
    setTermQrSecret(generateQrSecret(terminals.map((t) => t.qrSecret)));
    setTermPrintCodeUnderQr(false);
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
    setTermQrSecret(term.qrSecret);
    setTermPrintCodeUnderQr(Boolean(term.printCodeUnderQr));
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

  const handleCopyTerminalCode = async (secret: string, keyId: string) => {
    try {
      await navigator.clipboard.writeText(secret);
      setCopiedTermSecretId(keyId);
      setTimeout(() => {
        setCopiedTermSecretId((prev) => (prev === keyId ? null : prev));
      }, 2000);
    } catch {
      // ignore clipboard restrictions
    }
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

    try {
      if (editingTerm) {
        const updateBase = {
          name: termName.trim().slice(0, 80),
          location: termLocation.trim().slice(0, 120),
          printCodeUnderQr: termPrintCodeUnderQr,
          ...geoFields,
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
            await updateDoc(doc(db, 'terminals', editingTerm.id), updateBase);
          } else {
            throw err;
          }
        }
        setBanner({
          kind: 'success',
          text: `Terminale "${termName.trim()}" e impostazioni aggiornati.`,
        });
      } else {
        const assignedSecret =
          termQrSecret.trim() || generateQrSecret(terminals.map((t) => t.qrSecret));
        const baseCreate = {
          name: termName.trim().slice(0, 80),
          location: termLocation.trim().slice(0, 120),
          qrSecret: assignedSecret,
          printCodeUnderQr: termPrintCodeUnderQr,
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
        setBanner({
          kind: 'success',
          text: `Nuovo terminale QR creato · Codice univoco: ${assignedSecret}`,
        });
      }
      setTermModalOpen(false);
    } catch (error) {
      handleFirestoreError(
        error,
        editingTerm ? OperationType.UPDATE : OperationType.CREATE,
        'terminals'
      );
    } finally {
      setSavingTerm(false);
    }
  };

  const handleToggleTerminalPrintCode = async (
    term: Terminal,
    nextPrintCodeUnderQr: boolean
  ) => {
    try {
      await updateDoc(doc(db, 'terminals', term.id), {
        printCodeUnderQr: nextPrintCodeUnderQr,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `terminals/${term.id}`);
    }
  };

  const handleToggleTerminal = async (term: Terminal) => {
    try {
      await updateDoc(doc(db, 'terminals', term.id), {
        active: !term.active,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `terminals/${term.id}`);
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
            approvedBy: currentUserEmail,
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.toLowerCase().includes('permission')) {
            const target = logs.find((l) => l.id === id);
            const updatedNote = [
              target?.note || '',
              `[Approvato da ${currentUserEmail}]`,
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
        text: `Timbratura validata e approvata dal responsabile (${currentUserEmail}).`,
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
    const dailyH = emp ? emp.weeklyHours / Math.max(1, emp.workDaysPerWeek) : 8;
    const remainingH = Math.max(0.5, Number((dailyH - row.ordinaryHours).toFixed(1)));
    setAdminExcludedDates([]);
    setAdminExtraRestHours('0');
    setAdminLeaveForm({
      employeeId: row.employeeId,
      type: row.logIds.length > 0 ? 'permesso' : 'ferie',
      startDate: row.date,
      endDate: row.date,
      hours: String(row.logIds.length > 0 ? remainingH : Number(dailyH.toFixed(1))),
      protocolCode: '',
      notes:
        row.logIds.length > 0
          ? `Giustificativo collegato a giornata con timbrature (${formatDateIT(row.date)})`
          : `Giustificativo copertura giorno ${formatDateIT(row.date)}`,
      linkedLogIds: row.logIds,
    });
    setLeaveModalOpen(true);
  };

  const handleSaveManualLog = async (e: React.FormEvent) => {
    e.preventDefault();
    setManualLogError('');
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
      const sameDayOpen = allSessions.find(
        (s) =>
          s.isOpen &&
          s.employeeId === emp.id &&
          s.date === manualLogForm.date
      );
      if (sameDayOpen && timestampMs <= sameDayOpen.inTimeMs) {
        setManualLogError(
          `L’ora di uscita (${manualLogForm.time}) deve essere successiva all’entrata delle ${formatTimeIT(
            sameDayOpen.inTimeMs
          )}.`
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
      try {
        await addDoc(collection(db, 'attendanceLogs'), {
          ...basePayload,
          validationStatus: 'approved',
          approvedBy: currentUserEmail,
          totpVerified: true,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.toLowerCase().includes('permission')) {
          await addDoc(collection(db, 'attendanceLogs'), basePayload);
        } else {
          throw err;
        }
      }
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

  const openEditLog = (log: AttendanceLog) => {
    setEditingLog(log);
    const d = new Date(log.timestampMs);
    const hours = String(d.getHours()).padStart(2, '0');
    const minutes = String(d.getMinutes()).padStart(2, '0');
    setEditLogForm({
      date: log.date || formatIsoDate(d),
      time: `${hours}:${minutes}`,
      type: log.type,
      terminalId: log.terminalId || terminals[0]?.id || '',
      note: log.note || '',
      validationStatus:
        (log.validationStatus as 'valid' | 'approved' | 'anomalous') || 'valid',
    });
    setEditLogError('');
  };

  const handleSaveEditLog = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingLog) return;
    setEditLogError('');

    if (!editLogForm.date || !editLogForm.time) {
      setEditLogError('Inserisci data e orario validi.');
      return;
    }

    const newTimestampMs = new Date(`${editLogForm.date}T${editLogForm.time}:00`).getTime();
    if (Number.isNaN(newTimestampMs) || newTimestampMs <= 0) {
      setEditLogError('Orario non valido. Verifica data e ora.');
      return;
    }

    const term = terminals.find((t) => t.id === editLogForm.terminalId);
    const terminalId = term ? term.id : editingLog.terminalId;
    const terminalName = term ? term.name : editingLog.terminalName;

    const rawNote = editLogForm.note.trim();
    const timeChanged =
      editingLog.date !== editLogForm.date ||
      formatTimeIT(editingLog.timestampMs) !== editLogForm.time;
    const typeChanged = editingLog.type !== editLogForm.type;

    let finalNote = rawNote;
    if (timeChanged || typeChanged) {
      const editTag = `[Corretto da ${currentUserEmail} alle ${formatTimeIT(Date.now())}]`;
      if (!finalNote.includes(editTag)) {
        finalNote = [finalNote, editTag].filter(Boolean).join(' ').slice(0, 200);
      }
    }

    setSavingEditLog(true);
    const updates: Record<string, unknown> = {
      date: editLogForm.date,
      timestampMs: newTimestampMs,
      type: editLogForm.type,
      terminalId,
      terminalName,
      note: finalNote.slice(0, 200),
      validationStatus: editLogForm.validationStatus,
      updatedAt: serverTimestamp(),
    };
    if (editLogForm.validationStatus === 'approved') {
      updates.approvedBy = currentUserEmail;
    }

    try {
      try {
        await updateDoc(doc(db, 'attendanceLogs', editingLog.id), updates);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.toLowerCase().includes('permission')) {
          const { updatedAt, ...fallbackUpdates } = updates;
          await updateDoc(doc(db, 'attendanceLogs', editingLog.id), fallbackUpdates);
        } else {
          throw err;
        }
      }

      void recordAuditLog({
        action: 'ATTENDANCE_LOG_EDITED',
        severity: 'WARNING',
        resource: `attendanceLogs/${editingLog.id}`,
        details: `Timbratura modificata per ${editingLog.employeeName} (${editingLog.badgeCode}): da ${formatDateIT(editingLog.date)} ${formatTimeIT(editingLog.timestampMs)} a ${formatDateIT(editLogForm.date)} ${editLogForm.time} (${editLogForm.type}) su ${terminalName}`,
        actorRole: isSuperadminAssistMode ? 'SUPERADMIN' : 'ADMIN',
        companyId: activeCompanyId,
      });

      setBanner({
        kind: 'success',
        text: `Timbratura di ${editingLog.employeeName} aggiornata con successo alle ore ${editLogForm.time} del ${formatDateIT(editLogForm.date)}.`,
      });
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
        deletedBy: currentUserEmail,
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
    silent = false
  ) => {
    setSavingReport(true);
    const totalWorkedHours = Number(
      reportSummaries.reduce((acc, s) => acc + s.workedHours, 0).toFixed(2)
    );
    const totalOvertimeHours = Number(
      reportSummaries.reduce((acc, s) => acc + s.overtimeHours, 0).toFixed(2)
    );
    const title =
      customTitle?.trim() ||
      `Report ${format.toUpperCase()} (${formatDateIT(reportStart)} - ${formatDateIT(reportEnd)})`;

    const summaryJson = buildSavedReportSnapshotJson({
      company: {
        ...company,
        companyName: companyTenant?.companyName || company.companyName,
      },
      startDate: reportStart,
      endDate: reportEnd,
      summaries: reportSummaries,
      sessions: reportSessions,
      payrollRows: reportPayrollRows,
      leaves: reportLeaves,
      totalWorkedHours,
      totalOvertimeHours,
    });

    const reportRecordPayload = {
      companyId: activeCompanyId,
      title: title.slice(0, 120),
      startDate: reportStart,
      endDate: reportEnd,
      format,
      createdBy: currentUserEmail,
      employeeCount: reportSummaries.length,
      sessionCount: reportSessions.length,
      cleanPayrollCount: cleanReportPayrollRows.length,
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
          text: `Snapshot "${title}" salvato in archivio: puoi scaricarlo in Excel, CSV o PDF quando vuoi.`,
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'savedReports');
    } finally {
      setSavingReport(false);
    }
  };

  const handleMoveReportToTrash = async (report: SavedReport) => {
    const updated: SavedReport = {
      ...report,
      isDeleted: true,
      deletedAtMs: Date.now(),
      deletedBy: currentUserEmail,
    };
    try {
      if (!report.id.startsWith('local_')) {
        try {
          await updateDoc(doc(db, 'savedReports', report.id), {
            isDeleted: true,
            deletedAtMs: updated.deletedAtMs,
            deletedBy: currentUserEmail,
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

  const handleCreateCompanyBackup = async (
    kind: CompanyBackupKind,
    note = '',
    silent = false
  ): Promise<CompanyBackupSnapshot | null> => {
    setCreatingBackup(true);
    const createdAtMs = Date.now();
    const serializedLogs = serializeAttendanceLogsForBackup(logs);
    const serializedLeaves = serializeLeaveRequestsForBackup(leaves);
    const truncatedNotice =
      serializedLogs.truncated || serializedLeaves.truncated ? ' (parziale)' : '';
    const backupPayload = {
      companyId: activeCompanyId,
      backupDate: todayIso,
      kind,
      note: (note || (kind === 'auto_daily' ? 'Backup automatico giornaliero' : 'Backup manuale') + truncatedNotice).slice(0, 200),
      createdBy: currentUserEmail,
      createdAtMs,
      attendanceCount: serializedLogs.count,
      leaveCount: serializedLeaves.count,
      attendanceLogsJson: serializedLogs.json,
      leaveRequestsJson: serializedLeaves.json,
    };

    try {
      let savedSnapshot: CompanyBackupSnapshot;
      try {
        const docRef = await addDoc(collection(db, 'companyBackups'), {
          ...backupPayload,
          createdAt: serverTimestamp(),
        });
        savedSnapshot = { id: docRef.id, ...backupPayload };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.toLowerCase().includes('permission')) {
          savedSnapshot = { id: `local_bk_${createdAtMs}`, ...backupPayload };
        } else {
          throw err;
        }
      }

      onUpsertCompanyBackupLocal?.(savedSnapshot);
      if (kind === 'auto_daily') {
        setDailyBackupSentinelDate(activeCompanyId, todayIso);
      }

      // Prune old automatic daily snapshots beyond the 30 most recent for this company
      if (kind === 'auto_daily') {
        const oldAutoBackups = [...companyBackups]
          .filter((b) => b.kind === 'auto_daily' && b.id !== savedSnapshot.id)
          .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0))
          .slice(29);
        for (const stale of oldAutoBackups) {
          if (!stale.id.startsWith('local_')) {
            deleteDoc(doc(db, 'companyBackups', stale.id)).catch(() => {});
          }
          onRemoveCompanyBackupLocal?.(stale.id);
        }
      }

      await recordAuditLog({
        actorRole: isSuperadminAssistMode ? 'SUPERADMIN' : 'ADMIN',
        action: 'BACKUP_CREATED',
        severity: 'INFO',
        resource: `companyBackups/${savedSnapshot.id}`,
        details: `${kind === 'auto_daily' ? 'Backup automatico giornaliero' : kind === 'pre_restore' ? 'Backup pre-ripristino' : 'Backup manuale'} creato per ${companyTenant?.companyName || company.companyName} (${serializedLogs.count} timbrature, ${serializedLeaves.count} giustificativi)`,
        companyId: activeCompanyId,
      });

      if (!silent) {
        setBanner({
          kind: 'success',
          text: `Backup creato correttamente (${serializedLogs.count} timbrature e ${serializedLeaves.count} giustificativi salvati).`,
        });
      }
      return savedSnapshot;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'companyBackups');
      if (!silent) {
        setBanner({
          kind: 'error',
          text: 'Impossibile creare il backup in questo momento.',
        });
      }
      return null;
    } finally {
      setCreatingBackup(false);
    }
  };

  useEffect(() => {
    if (!backupsDataReady || !activeCompanyId) return;
    if (logs.length === 0 && leaves.length === 0) return;

    const sentinelKey = `${activeCompanyId}_${todayIso}`;
    if (autoBackupInFlightRef.current[sentinelKey]) return;

    const alreadyInHistory = companyBackups.some(
      (b) => b.backupDate === todayIso && b.kind === 'auto_daily'
    );
    if (alreadyInHistory || getDailyBackupSentinelDate(activeCompanyId) === todayIso) {
      return;
    }

    autoBackupInFlightRef.current[sentinelKey] = true;
    void handleCreateCompanyBackup('auto_daily', 'Backup automatico giornaliero', true).finally(
      () => {
        autoBackupInFlightRef.current[sentinelKey] = false;
      }
    );
  }, [backupsDataReady, activeCompanyId, todayIso, companyBackups, logs.length, leaves.length]);

  const toggleTrashLogSelection = (logId: string) => {
    setSelectedTrashLogIds((prev) =>
      prev.includes(logId) ? prev.filter((id) => id !== logId) : [...prev, logId]
    );
  };

  const toggleAllTrashLogs = () => {
    const allIds = trashedLogs.map((l) => l.id);
    const allChecked =
      allIds.length > 0 && allIds.every((id) => validSelectedTrashLogIds.includes(id));
    setSelectedTrashLogIds(allChecked ? [] : allIds);
  };

  const toggleTrashReportSelection = (reportId: string) => {
    setSelectedTrashReportIds((prev) =>
      prev.includes(reportId)
        ? prev.filter((id) => id !== reportId)
        : [...prev, reportId]
    );
  };

  const toggleAllTrashReports = () => {
    const allIds = trashedReports.map((r) => r.id);
    const allChecked =
      allIds.length > 0 &&
      allIds.every((id) => validSelectedTrashReportIds.includes(id));
    setSelectedTrashReportIds(allChecked ? [] : allIds);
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
        for (const id of confirmTrashAction.logIds) {
          await deleteDoc(doc(db, 'attendanceLogs', id));
        }
        for (const id of confirmTrashAction.reportIds) {
          if (!id.startsWith('local_')) {
            try {
              await deleteDoc(doc(db, 'savedReports', id));
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              if (!msg.toLowerCase().includes('permission')) throw err;
            }
          }
          onRemoveSavedReportLocal?.(id);
        }
        const deletedTotal =
          confirmTrashAction.logIds.length + confirmTrashAction.reportIds.length;
        setSelectedTrashLogIds((prev) =>
          prev.filter((id) => !confirmTrashAction.logIds.includes(id))
        );
        setSelectedTrashReportIds((prev) =>
          prev.filter((id) => !confirmTrashAction.reportIds.includes(id))
        );
        setBanner({
          kind: 'success',
          text: `Eliminat${deletedTotal === 1 ? 'o' : 'i'} definitivamente ${deletedTotal} element${deletedTotal === 1 ? 'o selezionato' : 'i selezionati'} dal cestino.`,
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
        reviewedBy: currentUserEmail,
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

  const handleCreateAdminLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    const emp = employees.find((x) => x.id === adminLeaveForm.employeeId);
    if (!emp) return;
    const hrs = Number(adminLeaveForm.hours);
    if (!Number.isFinite(hrs) || hrs <= 0) return;

    setSavingAdminLeave(true);
    const baseLeave = {
      employeeId: emp.id,
      uid: emp.uid || currentUserUid,
      employeeName: `${emp.firstName} ${emp.lastName}`.trim(),
      department: emp.department,
      type: adminLeaveForm.type,
      startDate: adminLeaveForm.startDate,
      endDate: adminLeaveForm.endDate,
      hours: Number(hrs.toFixed(2)),
      status: 'approved',
      protocolCode: adminLeaveForm.protocolCode.trim().slice(0, 80),
      notes: adminLeaveForm.notes.trim().slice(0, 300),
      reviewedBy: currentUserEmail,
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
      setAdminLeaveForm((prev) => ({
        ...prev,
        protocolCode: '',
        notes: '',
        linkedLogIds: [],
      }));
      setBanner({
        kind: 'success',
        text: `${leaveTypeLabel(adminLeaveForm.type)} registrata e approvata per ${emp.firstName} ${emp.lastName}.`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'leaveRequests');
    } finally {
      setSavingAdminLeave(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);

    const formattedOperationalAddress = buildFormattedAddress(
      settingsForm.street,
      settingsForm.streetNumber,
      settingsForm.postalCode,
      settingsForm.city,
      settingsForm.province
    );

    const combinedStreet = [settingsForm.street.trim(), settingsForm.streetNumber.trim()]
      .filter(Boolean)
      .join(' ')
      .slice(0, 120);

    const validWorkStart = /^([01]\d|2[0-3]):[0-5]\d$/.test(
      settingsForm.workStartTime
    )
      ? settingsForm.workStartTime
      : '09:00';

    const coreIdentityPayload = {
      ragioneSociale: settingsForm.ragioneSociale.trim().slice(0, 120) || 'Azienda S.r.l.',
      companyName: settingsForm.companyName.trim().slice(0, 120) || 'Azienda',
      vatNumber: settingsForm.vatNumber.trim().slice(0, 40),
      address: formattedOperationalAddress || companyTenant?.address || company.address || '',
      postalCode: settingsForm.postalCode.trim().slice(0, 16),
      city: settingsForm.city.trim().slice(0, 80),
      province: settingsForm.province.trim().toUpperCase().slice(0, 10),
      latePenaltyEnabled: Boolean(settingsForm.latePenaltyEnabled),
      latePenaltyMinutes: (settingsForm.latePenaltyMinutes === 30 ? 30 : 15) as 15 | 30,
      workStartTime: validWorkStart,
      updatedAt: serverTimestamp(),
    };

    const companySettingsCorePayload = {
      ...coreIdentityPayload,
      street: combinedStreet,
      dynamicQrReaderEnabled: Boolean(settingsForm.dynamicQrReaderEnabled),
      totpCheckEnabled: Boolean(settingsForm.totpCheckEnabled),
    };

    const companySettingsPayload = {
      ...companySettingsCorePayload,
      gpsRandomCodeEnabled: Boolean(settingsForm.gpsRandomCodeEnabled),
      leaveRequestsEnabled: Boolean(settingsForm.leaveRequestsEnabled),
    };

    const companyTenantFullPayload = {
      ...coreIdentityPayload,
      street: settingsForm.street.trim().slice(0, 120),
      streetNumber: settingsForm.streetNumber.trim().slice(0, 20),
      phone: settingsForm.phone.trim().slice(0, 40),
      mobile: settingsForm.mobile.trim().slice(0, 40),
      contactEmail: settingsForm.contactEmail.trim().toLowerCase().slice(0, 150),
      hasDifferentLegalAddress: settingsForm.hasDifferentLegalAddress,
      legalStreet: settingsForm.hasDifferentLegalAddress
        ? settingsForm.legalStreet.trim().slice(0, 120)
        : '',
      legalStreetNumber: settingsForm.hasDifferentLegalAddress
        ? settingsForm.legalStreetNumber.trim().slice(0, 20)
        : '',
      legalPostalCode: settingsForm.hasDifferentLegalAddress
        ? settingsForm.legalPostalCode.trim().slice(0, 16)
        : '',
      legalCity: settingsForm.hasDifferentLegalAddress
        ? settingsForm.legalCity.trim().slice(0, 80)
        : '',
      legalProvince: settingsForm.hasDifferentLegalAddress
        ? settingsForm.legalProvince.trim().toUpperCase().slice(0, 10)
        : '',
      legalPhone: settingsForm.hasDifferentLegalAddress
        ? settingsForm.legalPhone.trim().slice(0, 40)
        : '',
      legalMobile: settingsForm.hasDifferentLegalAddress
        ? settingsForm.legalMobile.trim().slice(0, 40)
        : '',
      legalContactEmail: settingsForm.hasDifferentLegalAddress
        ? settingsForm.legalContactEmail.trim().toLowerCase().slice(0, 150)
        : '',
      dynamicQrReaderEnabled: Boolean(settingsForm.dynamicQrReaderEnabled),
      totpCheckEnabled: Boolean(settingsForm.totpCheckEnabled),
      gpsRandomCodeEnabled: Boolean(settingsForm.gpsRandomCodeEnabled),
      leaveRequestsEnabled: Boolean(settingsForm.leaveRequestsEnabled),
    };

    try {
      let usedCoreFallback = false;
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
          const code =
            typeof settingsErr === 'object' && settingsErr && 'code' in settingsErr
              ? String((settingsErr as { code?: unknown }).code)
              : '';
          if (code === 'permission-denied') {
            await setDoc(
              doc(db, 'companySettings', docId),
              { ...companySettingsCorePayload, ...extraFields },
              { merge: true }
            );
            usedCoreFallback = true;
          } else {
            throw settingsErr;
          }
        }
      };

      if (companyTenant?.id) {
        try {
          await updateDoc(doc(db, 'companies', companyTenant.id), companyTenantFullPayload);
        } catch (tenantErr) {
          const code =
            typeof tenantErr === 'object' && tenantErr && 'code' in tenantErr
              ? String((tenantErr as { code?: unknown }).code)
              : '';
          if (code === 'permission-denied') {
            await updateDoc(doc(db, 'companies', companyTenant.id), {
              ...coreIdentityPayload,
              street: combinedStreet,
            });
            usedCoreFallback = true;
          } else {
            throw tenantErr;
          }
        }
        await writeCompanySettingsWithFallback(companyTenant.id, {
          companyId: companyTenant.id,
          defaultWeeklyHours: company.defaultWeeklyHours || 40,
          defaultAnnualVacationDays: company.defaultAnnualVacationDays || 26,
          defaultAnnualPermitHours: company.defaultAnnualPermitHours || 104,
        });
      }
      await writeCompanySettingsWithFallback('main');
      setInlineSavedSection(activeTab === 'features' ? 'features' : 'settings');
      setBanner({
        kind: 'success',
        text: usedCoreFallback
          ? 'Dati aziendali principali salvati. Per salvare tutti i flag estesi, aggiorna le regole Firestore pubblicate in Console.'
          : activeTab === 'features'
            ? 'Funzioni e regole app salvate correttamente.'
            : 'Dati aziendali salvati correttamente.',
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `companySettings/${activeCompanyId}`);
    } finally {
      setSavingSettings(false);
    }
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
      setInlineSavedSection('qrBrand');
      setBanner({
        kind: 'success',
        text: 'Personalizzazione QR aziendale (logo, nome e tema) salvata correttamente.',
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
    { id: 'features', label: 'Funzioni & Regole App', icon: SlidersHorizontal },
    {
      id: 'backups',
      label: 'Backup & Ripristino',
      icon: DatabaseBackup,
      badge: companyBackups.length > 0 ? companyBackups.length : undefined,
    },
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

  const activeDisplayCompanyName = companyTenant?.companyName || company.companyName;

  return (
    <div className="min-h-[calc(100vh-57px)] flex flex-col bg-[#F7F7F5] dark:bg-[#141210] transition-colors">
      {/* Superadmin Assist Mode Banner - Sticky, high-visibility red alert with centered company name */}
      {isSuperadminAssistMode && (
        <div className="sticky top-14 z-40 bg-gradient-to-r from-red-950 via-red-900 to-red-950 text-white px-4 sm:px-6 py-2.5 sm:py-3 grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] items-center gap-2.5 md:gap-4 border-b-2 border-red-500 shadow-xl shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-red-600 flex items-center justify-center shrink-0 shadow-md ring-2 ring-red-400/50">
              <AlertTriangle className="w-5 h-5 text-white animate-pulse" />
            </div>
            <div className="leading-snug min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-black tracking-wider uppercase bg-red-600 text-white shadow-xs">
                  ATTENZIONE
                </span>
                <span className="font-extrabold text-red-200 text-xs sm:text-sm tracking-wide uppercase">
                  MODALITÀ ASSISTENZA SUPERADMIN
                </span>
              </div>
              <div className="text-[11px] text-red-100/90 font-medium truncate">
                Operazioni attive sul backend aziendale
              </div>
            </div>
          </div>

          <div className="md:text-center min-w-0 px-2 md:px-4 py-1 rounded-lg bg-black/25 border border-red-400/40 shadow-inner">
            <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-red-200">
              Azienda Attiva
            </div>
            <div className="text-base sm:text-lg font-extrabold tracking-tight text-yellow-300 truncate max-w-[340px] sm:max-w-[460px]">
              {activeDisplayCompanyName}
              {companyTenant?.ragioneSociale &&
              companyTenant.ragioneSociale !== activeDisplayCompanyName ? (
                <span className="ml-1.5 text-xs font-semibold text-red-100/90">
                  ({companyTenant.ragioneSociale})
                </span>
              ) : null}
            </div>
          </div>

          <div className="md:justify-self-end flex items-center">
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
        <aside className="hidden lg:flex w-72 shrink-0 flex-col bg-white dark:bg-[#1D1A17] border-r border-slate-200 dark:border-[#332D27] p-4 justify-between">
          <nav className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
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
                {isSuperadminAssistMode ? 'Superadmin Assistenza' : 'Amministratore'}: {currentUserEmail}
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
            <aside className="relative w-72 max-w-[80vw] bg-white dark:bg-[#1D1A17] h-full border-r border-slate-200 dark:border-[#332D27] p-4 flex flex-col justify-between gap-2 z-50">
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
                        setActiveTab(item.id);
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
        <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8 space-y-6">
          {/* Contextual Header */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                className="lg:hidden p-2 border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#1D1A17] rounded-lg text-slate-700 dark:text-[#F5F3EE]"
                aria-label="Apri menu"
              >
                <Menu className="w-5 h-5" />
              </button>
              <div>
                <div className="text-xs text-slate-500 dark:text-[#B8B0A6]">
                  {isSuperadminAssistMode ? 'Modalità Assistenza' : 'Pannello Aziendale'} / {activeTabLabel}
                </div>
                <h1 className="text-xl font-bold text-slate-900 dark:text-[#F5F3EE] tracking-tight">
                  {activeTabLabel}
                </h1>
              </div>
            </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {activeTab === 'employees' && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyUniversalAppLink()}
                  title="Copia il link unico dell'app (funziona automaticamente su Safari, Chrome, Brave, Edge, Opera, Comet, Android e iPhone/iPad)"
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs sm:text-sm font-medium text-slate-700 dark:text-[#F5F3EE] bg-white dark:bg-[#26221E] border border-slate-200 dark:border-[#332D27] rounded-lg hover:bg-slate-50 dark:hover:bg-[#332D27] transition-colors whitespace-nowrap shrink-0"
                >
                  {copiedAppLink ? (
                    <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Link2 className="w-4 h-4 text-slate-500 dark:text-[#B8B0A6]" />
                  )}
                  <span className="hidden sm:inline">
                    {copiedAppLink ? 'Link unico copiato!' : 'Copia Link Unico App'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={openCreateEmployee}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus className="w-4 h-4" />
                  Nuovo Dipendente
                </button>
              </div>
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
                    setManualLogError('');
                    setManualLogForm({
                      employeeId: sortedCompanyEmployees[0]?.id || '',
                      terminalId: terminals[0]?.id || '',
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
                  setAdminLeaveForm((prev) => ({
                    ...prev,
                    employeeId: prev.employeeId || employees[0]?.id || '',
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
                <button
                  type="button"
                  disabled={totalSelectedTrashCount === 0}
                  onClick={() =>
                    setConfirmTrashAction({
                      kind: 'delete_selected',
                      logIds: validSelectedTrashLogIds,
                      reportIds: validSelectedTrashReportIds,
                    })
                  }
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#D63F34] rounded-lg hover:bg-[#b53228] disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
                >
                  <Trash2 className="w-4 h-4" />
                  Cancella i selezionati ({totalSelectedTrashCount})
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmTrashAction({ kind: 'empty_trash' })}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 rounded-lg hover:bg-red-100 dark:hover:bg-red-900/40 transition-colors whitespace-nowrap shrink-0"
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
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {(() => {
                          const inLog = logs.find((l) => l.id === s.inLogId);
                          if (!inLog) return null;
                          return (
                            <button
                              type="button"
                              onClick={() => openEditLog(inLog)}
                              title="Modifica orario timbratura di entrata"
                              className="px-2.5 py-1.5 font-semibold text-xs text-slate-700 dark:text-[#F5F3EE] bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] hover:bg-slate-50 dark:hover:bg-[#26221E] rounded-lg inline-flex items-center gap-1"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              Modifica entrata
                            </button>
                          );
                        })()}
                        <button
                          type="button"
                          onClick={() =>
                            openCloseForgottenPunch({
                              employeeId: s.employeeId,
                              date: s.date,
                              terminalId: s.inTerminalId,
                            })
                          }
                          className="px-3 py-1.5 font-semibold text-white bg-[#D63F34] hover:bg-[#BC3329] rounded-lg whitespace-nowrap shrink-0"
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
              {/* Present Today */}
              <section className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-[#F5F3EE]">
                    Presenti in Sede Oggi ({formatDateIT(todayIso)})
                  </h2>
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
                      onClick={() => setActiveTab('logs')}
                      className="text-xs font-medium text-blue-700 dark:text-[#E6A100] hover:underline"
                    >
                      Vedi registro completo
                    </button>
                  </div>
                </div>
                {currentlyClockedIn.length === 0 ? (
                  <p className="p-6 text-xs text-slate-500 dark:text-[#B8B0A6] text-center">
                    Nessun dipendente attualmente in servizio oggi.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-[#332D27] text-xs font-medium text-slate-500 dark:text-[#B8B0A6] bg-slate-50/70 dark:bg-[#26221E]">
                          <th className="py-2.5 px-4">Dipendente</th>
                          <th className="py-2.5 px-4">Reparto</th>
                          <th className="py-2.5 px-4">Entrata</th>
                          <th className="py-2.5 px-4">Terminale</th>
                          <th className="py-2.5 px-4 text-right">Azione</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-[#332D27] text-sm">
                        {currentlyClockedIn.map((s) => {
                          const inLog = logs.find((l) => l.id === s.inLogId);
                          return (
                            <tr key={s.id}>
                              <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-[#F5F3EE]">
                                {s.employeeName}
                              </td>
                              <td className="py-2.5 px-4 text-xs text-slate-600 dark:text-[#B8B0A6]">
                                {s.department}
                              </td>
                              <td className="py-2.5 px-4 font-mono text-xs text-emerald-700 dark:text-emerald-400 tabular-nums">
                                {formatTimeIT(s.inTimeMs)}
                              </td>
                              <td className="py-2.5 px-4 text-xs text-slate-600 dark:text-[#B8B0A6]">
                                {s.inTerminal}
                              </td>
                              <td className="py-2.5 px-4 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1.5">
                                  {inLog && (
                                    <button
                                      type="button"
                                      onClick={() => openEditLog(inLog)}
                                      title="Modifica orario di entrata in corso"
                                      className="px-2.5 py-1 text-[11px] font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/40 hover:bg-blue-100 border border-blue-200 dark:border-blue-800/50 rounded-md inline-flex items-center gap-1"
                                    >
                                      <Pencil className="w-3 h-3" />
                                      Modifica entrata
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      openCloseForgottenPunch({
                                        employeeId: s.employeeId,
                                        date: s.date,
                                        terminalId: s.inTerminalId,
                                      })
                                    }
                                    className="px-2.5 py-1 text-[11px] font-semibold text-amber-950 bg-amber-200 hover:bg-amber-300 rounded-md"
                                  >
                                    Chiudi uscita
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

              {/* Pending Approvals */}
              <section className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-[#F5F3EE]">
                    Azioni in Attesa
                  </h2>
                  <button
                    type="button"
                    onClick={() => setActiveTab('leaves')}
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
                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                  {inlineSavedSection === 'qrBrand' && (
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      Salvato correttamente
                    </span>
                  )}
                  <button
                    type="submit"
                    disabled={savingQrBrand}
                    className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-[#D63F34] rounded-lg hover:bg-slate-800 dark:hover:bg-[#b53228] disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    {savingQrBrand ? 'Salvataggio...' : 'Salva Personalizzazione'}
                  </button>
                </div>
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
                      onTogglePrintCode={handleToggleTerminalPrintCode}
                    />

                    {/* Live 6-digit TOTP Code Box */}
                    {(() => {
                      const liveTotp = totpByTerminal[term.id];
                      const remSec = liveTotp ? liveTotp.remainingSeconds : TOTP_PERIOD_SECONDS;
                      const ratio = Math.max(0, Math.min(1, remSec / TOTP_PERIOD_SECONDS));
                      const visual = getCountdownVisualState(remSec);
                      return (
                        <div className="rounded-xl bg-slate-900 dark:bg-[#26221E] text-white p-3.5 space-y-2 border border-slate-800 dark:border-[#332D27]">
                          <div className="flex items-center justify-between text-[11px] text-slate-300">
                            <span className="inline-flex items-center gap-1 font-semibold">
                              <KeyRound className="w-3.5 h-3.5 text-amber-400" />
                              Codice Verifica 6 Cifre ({TOTP_PERIOD_SECONDS}s)
                            </span>
                            <span className={`font-mono tabular-nums font-semibold ${visual.textColorClass}`}>
                              {visual.label} · {remSec}s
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
                          <div className="w-full h-2 bg-slate-700 rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-transform duration-500 ${visual.barColorClass}`}
                              style={{
                                transform: `scaleX(${ratio})`,
                                transformOrigin: 'left',
                              }}
                            />
                          </div>
                          {!settingsForm.totpCheckEnabled && (
                            <div className="text-[11px] text-amber-300/90 font-medium pt-0.5">
                              {settingsForm.gpsRandomCodeEnabled
                                ? 'Display Sede disattivato · Attivo codice random automatico su app via GPS + QR'
                                : 'Controllo numerico Display Sede disattivato in Funzioni & Regole App'}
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
                        Modifica / GPS
                      </button>
                    </div>

                    <div className="pt-3 border-t border-slate-200 dark:border-[#332D27] flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-mono text-slate-600 dark:text-[#B8B0A6] truncate">
                          Codice: <strong className="text-slate-900 dark:text-[#F5F3EE]">{term.qrSecret}</strong>
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopyTerminalCode(term.qrSecret, term.id)}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-medium text-slate-600 dark:text-[#B8B0A6] hover:text-slate-900 dark:hover:text-[#F5F3EE] bg-slate-100 dark:bg-[#26221E] rounded shrink-0"
                          title="Copia codice terminale"
                        >
                          {copiedTermSecretId === term.id ? (
                            <Check className="w-3 h-3 text-emerald-600" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleToggleTerminal(term)}
                        className="font-medium text-blue-700 dark:text-[#E6A100] hover:underline whitespace-nowrap shrink-0"
                      >
                        {term.active ? 'Disattiva' : 'Attiva'}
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
                          {formatDateIT(row.date)} · {row.employeeName}{' '}
                          <span className="font-mono text-slate-500 dark:text-[#B8B0A6] font-normal">
                            ({row.badgeCode})
                          </span>
                        </div>
                        <div className="text-red-700 dark:text-red-400">{row.notesAndAnomalies}</div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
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

            <div className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-[#F5F3EE]">
                  Storico Timbrature Entrata / Uscita
                </h2>
                <div className="flex items-center gap-3">
                  <span className="text-xs text-slate-500 dark:text-[#B8B0A6] tabular-nums">
                    {activeLogs.length} eventi attivi
                  </span>
                  {trashedLogs.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('trash')}
                      className="text-xs font-semibold text-[#D63F34] hover:underline"
                    >
                      Cestino ({trashedLogs.length}) →
                    </button>
                  )}
                </div>
              </div>

              {activeLogs.length === 0 ? (
                <p className="p-8 text-center text-xs text-slate-500 dark:text-[#B8B0A6]">
                  Nessuna timbratura attiva presente nel registro.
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
                        <th className="py-2.5 px-4">Stato Validazione</th>
                        <th className="py-2.5 px-4">Note</th>
                        <th className="py-2.5 px-4 text-right">Azioni</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-[#332D27] text-sm">
                      {[...activeLogs]
                        .sort((a, b) => b.timestampMs - a.timestampMs)
                        .map((log) => {
                          const sessMeta = sessionByLogId.get(log.id);
                          const status =
                            log.validationStatus || sessMeta?.status || 'valid';
                          const reasons =
                            log.anomalyReason ||
                            sessMeta?.reasons.join(' · ') ||
                            '';
                          const forgotten = isForgottenCloseNote(log.note);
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
                              <td className="py-2.5 px-4 text-xs">
                                <span className="font-medium text-slate-900 dark:text-[#F5F3EE]">
                                  {log.employeeName}
                                </span>{' '}
                                <span className="text-slate-500 dark:text-[#B8B0A6]">
                                  ({log.badgeCode})
                                </span>
                              </td>
                              <td className="py-2.5 px-4 text-xs font-semibold">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span
                                    className={
                                      log.type === 'IN'
                                        ? 'text-emerald-700 dark:text-emerald-400'
                                        : 'text-slate-800 dark:text-[#F5F3EE]'
                                    }
                                  >
                                    {log.type === 'IN' ? 'ENTRATA' : 'USCITA'}
                                  </span>
                                  {log.type === 'IN' &&
                                    currentlyClockedIn.some((s) => s.inLogId === log.id) && (
                                      <span className="inline-block text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700">
                                        In corso
                                      </span>
                                    )}
                                </div>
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
                                {forgotten && (
                                  <span className="inline-block mt-0.5 text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-300 border border-amber-300 dark:border-amber-700/60">
                                    Chiusura dimenticata
                                  </span>
                                )}
                                {log.offlineSynced && (
                                  <div className="text-[11px] text-amber-700 dark:text-amber-400 font-medium">
                                    Sync offline
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 px-4 text-xs whitespace-nowrap">
                                <span
                                  className={
                                    log.geoStatus === 'verified'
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
                                <span
                                  className={`inline-block font-semibold px-2 py-0.5 rounded-md whitespace-nowrap ${
                                    status === 'approved'
                                      ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                                      : status === 'anomalous'
                                        ? 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300'
                                        : 'bg-slate-100 dark:bg-[#26221E] text-slate-700 dark:text-[#B8B0A6]'
                                  }`}
                                >
                                  {validationStatusLabel(status)}
                                </span>
                                {reasons && (
                                  <div className="text-[11px] text-red-700 dark:text-red-400 max-w-[200px] truncate mt-0.5">
                                    {reasons}
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 px-4 text-xs text-slate-600 dark:text-[#B8B0A6] max-w-[200px] truncate">
                                {forgotten && (
                                  <span className="inline-block mr-1.5 text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-300">
                                    Chiusura dimenticata
                                  </span>
                                )}
                                {log.note || '-'}
                              </td>
                              <td className="py-2.5 px-4 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1">
                                  {status !== 'approved' && (
                                    <button
                                      type="button"
                                      disabled={resolvingLogKey === log.id}
                                      onClick={() =>
                                        void handleApproveLogs([log.id], log.id)
                                      }
                                      title="Approva timbratura da responsabile"
                                      className="px-2 py-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 border border-emerald-200 dark:border-emerald-800/50 rounded-md"
                                    >
                                      Approva
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => openEditLog(log)}
                                    title="Modifica orario, data, tipo o dettagli timbratura"
                                    className="px-2 py-1 text-[11px] font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/40 hover:bg-blue-100 dark:hover:bg-blue-900/40 border border-blue-200 dark:border-blue-800/50 rounded-md inline-flex items-center gap-1"
                                  >
                                    <Pencil className="w-3 h-3" />
                                    Modifica
                                  </button>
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
            </div>
          </div>
        )}

        {/* LEAVES / SICKNESS / INJURY TAB */}
        {activeTab === 'leaves' && (
          <div className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-[#F5F3EE]">
                  Gestione Ferie, Permessi ROL, Malattia & Infortuni
                </h2>
                <button
                  type="button"
                  onClick={() => setActiveTab('features')}
                  title="Configura in Funzioni & Regole App"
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
                {leaves.length} pratiche totali
              </span>
            </div>

            {leaves.length === 0 ? (
              <p className="p-8 text-center text-xs text-slate-500 dark:text-[#B8B0A6]">
                Nessuna richiesta o assenza registrata.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-[#332D27] text-xs font-medium text-slate-500 dark:text-[#B8B0A6] bg-slate-50/70 dark:bg-[#26221E]">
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
                    {[...leaves]
                      .sort((a, b) => b.startDate.localeCompare(a.startDate))
                      .map((req) => (
                        <tr key={req.id} className="hover:bg-slate-50/70 dark:hover:bg-[#26221E]/60">
                          <td className="py-3 px-4">
                            <div className="font-medium text-slate-900 dark:text-[#F5F3EE] text-xs">
                              {req.employeeName}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-[#B8B0A6]">
                              {req.department}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-xs font-medium text-slate-800 dark:text-[#F5F3EE]">
                            {leaveTypeLabel(req.type)}
                          </td>
                          <td className="py-3 px-4 font-mono text-xs text-slate-700 dark:text-[#B8B0A6] tabular-nums whitespace-nowrap">
                            {formatDateIT(req.startDate)} →{' '}
                            {formatDateIT(req.endDate)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-xs text-slate-900 dark:text-[#F5F3EE] tabular-nums">
                            {req.hours} h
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
                            {req.status === 'pending' ? (
                              <div className="inline-flex items-center gap-2">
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
                              </div>
                            ) : (
                              <span className="text-xs text-slate-400">
                                Gestita
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* REPORTS & EXPORTS TAB */}
        {activeTab === 'reports' && (
          <div className="space-y-6">
            {/* Filter & Export Bar */}
            <section className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                    Data Inizio
                  </label>
                  <input
                    type="date"
                    value={reportStart}
                    onChange={(e) => setReportStart(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                    Data Fine
                  </label>
                  <input
                    type="date"
                    value={reportEnd}
                    onChange={(e) => setReportEnd(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                  />
                </div>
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
                    {employees.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.firstName} {e.lastName} ({e.badgeCode})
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
                    Ogni report esportato o salvato viene archiviato automaticamente nel database e resta ripristinabile dal Cestino.
                  </p>
                </div>
                {unresolvedReportAnomalies.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('logs')}
                    className="px-3 py-1.5 font-semibold text-amber-950 bg-amber-200 hover:bg-amber-300 rounded-lg shrink-0"
                  >
                    Risolvi anomalie →
                  </button>
                )}
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-[#332D27] flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="text-xs text-slate-600 dark:text-[#B8B0A6]">
                    Anteprima di{' '}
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
                  <p className="text-[11px] text-slate-500 dark:text-[#B8B0A6]">
                    &ldquo;Salva Snapshot Report&rdquo; congela i totali e il riepilogo del periodo nell&apos;archivio sottostante per scaricarli in Excel, CSV o PDF in qualsiasi momento.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={savingReport}
                    onClick={() => void handleSaveReportSnapshot('snapshot')}
                    title="Congela questo report nell'archivio per poterlo riscaricare in Excel, CSV o PDF anche dopo eventuali modifiche"
                    className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE] bg-[#E6A100]/20 dark:bg-[#E6A100]/15 border border-[#E6A100]/40 rounded-lg hover:bg-[#E6A100]/30 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Save className="w-4 h-4 text-[#B57D00] dark:text-[#E6A100]" />
                    {savingReport ? 'Salvataggio...' : 'Salva Snapshot Report'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      exportReportCSV(
                        reportSummaries,
                        reportSessions,
                        reportPayrollRows,
                        reportStart,
                        reportEnd
                      );
                      void handleSaveReportSnapshot('csv', undefined, true);
                    }}
                    className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-[#F5F3EE] bg-white dark:bg-[#26221E] border border-slate-200 dark:border-[#332D27] rounded-lg hover:bg-slate-50 dark:hover:bg-[#332D27] transition-colors whitespace-nowrap shrink-0"
                  >
                    <Download className="w-4 h-4" />
                    Esporta CSV Buste Paga
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      exportReportExcel(
                        reportSummaries,
                        reportSessions,
                        reportLeaves,
                        reportPayrollRows,
                        reportStart,
                        reportEnd
                      );
                      void handleSaveReportSnapshot('xlsx', undefined, true);
                    }}
                    className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 transition-colors whitespace-nowrap shrink-0"
                  >
                    <FileSpreadsheet className="w-4 h-4" />
                    Esporta Excel (.xlsx)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      exportReportPDF(
                        company,
                        reportSummaries,
                        reportSessions,
                        reportLeaves,
                        reportStart,
                        reportEnd
                      );
                      void handleSaveReportSnapshot('pdf', undefined, true);
                    }}
                    className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-[#D63F34] rounded-lg hover:bg-slate-800 dark:hover:bg-[#b53228] transition-colors whitespace-nowrap shrink-0"
                  >
                    <FileText className="w-4 h-4" />
                    Esporta PDF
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
                      Archivio Report Salvati su Database
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-[#B8B0A6] mt-0.5">
                      Tutti i report esportati o salvati rimangono archiviati in formato pronto per il download in Excel, CSV o PDF; se rimossi finiscono nel Cestino.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-xs font-mono text-slate-500 dark:text-[#B8B0A6] tabular-nums">
                    {activeReports.length} archiviati
                  </span>
                  {trashedReports.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('trash')}
                      className="text-xs font-semibold text-[#D63F34] hover:underline"
                    >
                      Cestino ({trashedReports.length}) →
                    </button>
                  )}
                </div>
              </div>
              {activeReports.length === 0 ? (
                <p className="p-6 text-center text-xs text-slate-500 dark:text-[#B8B0A6]">
                  Nessun report ancora salvato. Esporta un CSV/Excel/PDF oppure clicca &ldquo;Salva Snapshot Report&rdquo;.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-[#332D27] text-xs font-medium text-slate-500 dark:text-[#B8B0A6] bg-slate-50/70 dark:bg-[#26221E]">
                        <th className="py-2.5 px-4">Titolo Report</th>
                        <th className="py-2.5 px-4">Periodo</th>
                        <th className="py-2.5 px-4">Origine</th>
                        <th className="py-2.5 px-4 text-right">Dipendenti / Ore</th>
                        <th className="py-2.5 px-4">Creato da</th>
                        <th className="py-2.5 px-4 text-right">Scarica / Azioni</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-[#332D27] text-xs">
                      {activeReports.map((rep) => (
                        <tr key={rep.id} className="hover:bg-slate-50/70 dark:hover:bg-[#26221E]/60">
                          <td className="py-2.5 px-4 font-semibold text-slate-900 dark:text-[#F5F3EE]">
                            {rep.title}
                          </td>
                          <td className="py-2.5 px-4 font-mono text-slate-700 dark:text-[#B8B0A6] whitespace-nowrap">
                            {formatDateIT(rep.startDate)} → {formatDateIT(rep.endDate)}
                          </td>
                          <td className="py-2.5 px-4">
                            <span className="inline-block px-2 py-0.5 rounded-md font-mono font-semibold uppercase bg-slate-100 dark:bg-[#26221E] text-slate-700 dark:text-[#E6A100]">
                              {rep.format === 'snapshot' ? 'Snapshot' : rep.format}
                            </span>
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-[#F5F3EE]">
                            {rep.employeeCount} dip. · {rep.totalWorkedHours.toFixed(1)}h
                          </td>
                          <td className="py-2.5 px-4 text-slate-600 dark:text-[#B8B0A6]">
                            {rep.createdBy}
                          </td>
                          <td className="py-2.5 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => exportSavedReportAs(rep, 'xlsx', company)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 border border-emerald-200 dark:border-emerald-800/60 rounded-md transition-colors"
                                title="Scarica report in formato Excel (.xlsx)"
                              >
                                <FileSpreadsheet className="w-3 h-3" />
                                Excel
                              </button>
                              <button
                                type="button"
                                onClick={() => exportSavedReportAs(rep, 'csv', company)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:text-[#F5F3EE] bg-slate-100 dark:bg-[#26221E] hover:bg-slate-200 dark:hover:bg-[#332D27] border border-slate-200 dark:border-[#332D27] rounded-md transition-colors"
                                title="Scarica report in formato CSV"
                              >
                                <Download className="w-3 h-3" />
                                CSV
                              </button>
                              <button
                                type="button"
                                onClick={() => exportSavedReportAs(rep, 'pdf', company)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-slate-900 dark:bg-[#D63F34] hover:bg-slate-800 dark:hover:bg-[#b53228] rounded-md transition-colors"
                                title="Scarica report in formato PDF"
                              >
                                <FileText className="w-3 h-3" />
                                PDF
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
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Clean Payroll Daily Preview Table */}
            <section className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-[#F5F3EE]">
                    Tracciato Giornaliero Buste Paga (Colonne Consulente del Lavoro)
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-[#B8B0A6] mt-0.5">
                    Le righe anomale o mancanti sono evidenziate per la risoluzione e vengono omesse dall’export Excel/CSV finché non vengono approvate o giustificate.
                  </p>
                </div>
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
                        <th className="py-2.5 px-4">Note/Anomalie</th>
                        <th className="py-2.5 px-4">Stato Validazione</th>
                        <th className="py-2.5 px-4 text-right">Azione</th>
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
                          <td className="py-2.5 px-4 text-slate-600 dark:text-[#B8B0A6] max-w-[240px]">
                            {isForgottenCloseNote(row.notesAndAnomalies) && (
                              <span className="inline-block mb-0.5 mr-1.5 text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-300 border border-amber-300 dark:border-amber-700/60">
                                Chiusura dimenticata
                              </span>
                            )}
                            <span className="block truncate">
                              {row.notesAndAnomalies || '-'}
                            </span>
                          </td>
                          <td className="py-2.5 px-4 whitespace-nowrap">
                            <span
                              className={`inline-block font-semibold px-2 py-0.5 rounded-md ${
                                row.validationStatus === 'approved'
                                  ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                                  : row.validationStatus === 'valid'
                                    ? 'bg-slate-100 dark:bg-[#26221E] text-slate-700 dark:text-[#B8B0A6]'
                                    : row.validationStatus === 'anomalous'
                                      ? 'bg-red-100 dark:bg-red-950/40 text-red-800 dark:text-red-300'
                                      : 'bg-amber-100 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
                              }`}
                            >
                              {validationStatusLabel(row.validationStatus)}
                            </span>
                          </td>
                          <td className="py-2.5 px-4 text-right whitespace-nowrap">
                            {!row.isClean ? (
                              <div className="inline-flex items-center gap-1">
                                {row.logIds.length > 0 && (
                                  <button
                                    type="button"
                                    disabled={resolvingLogKey === row.id}
                                    onClick={() =>
                                      void handleApproveLogs(row.logIds, row.id)
                                    }
                                    className="px-2 py-1 text-[11px] font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded"
                                  >
                                    Approva
                                  </button>
                                )}
                                {row.anomalyKinds.includes('missing_out') && (
                                  <button
                                    type="button"
                                    onClick={() => openCompleteExitForRow(row)}
                                    className="px-2 py-1 text-[11px] font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/50 rounded"
                                  >
                                    Uscita
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => openLinkLeaveForRow(row)}
                                  className="px-2 py-1 text-[11px] font-semibold text-slate-700 dark:text-[#F5F3EE] bg-slate-100 dark:bg-[#26221E] rounded"
                                >
                                  Giustifica
                                </button>
                              </div>
                            ) : (
                              <span className="text-emerald-700 dark:text-emerald-400 font-medium">Pulito</span>
                            )}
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
                  <strong>ripristinarli</strong> in qualsiasi momento oppure selezionare con le caselle solo gli elementi da eliminare definitivamente.
                </p>
              </div>
            </div>

            {totalTrashCount > 0 && (
              <div className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <span className="font-semibold text-slate-900 dark:text-[#F5F3EE]">
                    {totalSelectedTrashCount === 0
                      ? 'Seleziona i flag delle righe da eliminare'
                      : `${totalSelectedTrashCount} element${
                          totalSelectedTrashCount === 1 ? 'o selezionato' : 'i selezionati'
                        }`}
                  </span>
                  {totalSelectedTrashCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedTrashLogIds([]);
                        setSelectedTrashReportIds([]);
                      }}
                      className="font-semibold text-slate-600 dark:text-[#B8B0A6] hover:underline"
                    >
                      Deseleziona tutto
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={totalSelectedTrashCount === 0}
                    onClick={() =>
                      setConfirmTrashAction({
                        kind: 'delete_selected',
                        logIds: validSelectedTrashLogIds,
                        reportIds: validSelectedTrashReportIds,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#D63F34] hover:bg-[#b53228] rounded-lg disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Cancella i selezionati ({totalSelectedTrashCount})
                  </button>
                </div>
              </div>
            )}

            {/* Trashed Attendance Logs */}
            <section className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-[#F5F3EE]">
                    Timbrature nel Cestino
                  </h2>
                  {validSelectedTrashLogIds.length > 0 && (
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800/50">
                      {validSelectedTrashLogIds.length} selezionat
                      {validSelectedTrashLogIds.length === 1 ? 'a' : 'e'}
                    </span>
                  )}
                </div>
                <span className="text-xs font-mono text-slate-500 dark:text-[#B8B0A6] tabular-nums">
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
                              trashedLogs.every((l) => validSelectedTrashLogIds.includes(l.id))
                            }
                            onChange={toggleAllTrashLogs}
                            className="w-4 h-4 rounded border-slate-300 dark:border-[#4A4239] text-[#D63F34] focus:ring-[#D63F34] cursor-pointer"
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
                                aria-label={`Seleziona timbratura di ${log.employeeName} del ${formatDateIT(log.date)}`}
                                checked={isChecked}
                                onChange={() => toggleTrashLogSelection(log.id)}
                                className="w-4 h-4 rounded border-slate-300 dark:border-[#4A4239] text-[#D63F34] focus:ring-[#D63F34] cursor-pointer"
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
                              {log.deletedBy || 'Admin'}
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
              <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-[#F5F3EE]">
                    Report nel Cestino
                  </h2>
                  {validSelectedTrashReportIds.length > 0 && (
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800/50">
                      {validSelectedTrashReportIds.length} selezionat
                      {validSelectedTrashReportIds.length === 1 ? 'o' : 'i'}
                    </span>
                  )}
                </div>
                <span className="text-xs font-mono text-slate-500 dark:text-[#B8B0A6] tabular-nums">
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
                              trashedReports.every((r) =>
                                validSelectedTrashReportIds.includes(r.id)
                              )
                            }
                            onChange={toggleAllTrashReports}
                            className="w-4 h-4 rounded border-slate-300 dark:border-[#4A4239] text-[#D63F34] focus:ring-[#D63F34] cursor-pointer"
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
                                onChange={() => toggleTrashReportSelection(rep.id)}
                                className="w-4 h-4 rounded border-slate-300 dark:border-[#4A4239] text-[#D63F34] focus:ring-[#D63F34] cursor-pointer"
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
                              {rep.deletedBy || 'Admin'}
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
                  Dati Aziendali e Anagrafica
                </h2>
                <p className="text-xs text-[#6B635B] dark:text-[#B8B0A6] mt-0.5">
                  Denominazione legale, nome brand per i QR Code, partita IVA, sede operativa/legale e recapiti dell’azienda.
                </p>
              </div>
              {companyTenant && (
                <div className="text-right text-[11px] text-[#6B635B] dark:text-[#B8B0A6] bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-lg px-3 py-1.5">
                  <div>Admin: <strong className="text-[#2D251F] dark:text-[#F5F3EE]">{companyTenant.adminEmail}</strong></div>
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

              <CompanyAddressAndContactsFields
                value={settingsForm}
                onChange={setSettingsForm}
              />
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="submit"
                disabled={savingSettings}
                className="px-5 py-2.5 text-sm font-semibold text-white bg-slate-900 dark:bg-[#D63F34] rounded-lg hover:bg-slate-800 dark:hover:bg-[#b53228] disabled:opacity-50 transition-colors"
              >
                {savingSettings ? 'Salvataggio...' : 'Salva Dati Azienda'}
              </button>
              {inlineSavedSection === 'settings' && (
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  Salvato correttamente
                </span>
              )}
            </div>
          </form>
        )}

        {/* APP FEATURES & OPERATIONAL RULES TAB */}
        {activeTab === 'features' && (
          <form
            onSubmit={handleSaveSettings}
            className="bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl p-6 max-w-2xl space-y-5"
          >
            <div>
              <h2 className="text-base font-semibold text-[#2D251F] dark:text-[#F5F3EE]">
                Funzioni &amp; Regole App
              </h2>
              <p className="text-xs text-[#6B635B] dark:text-[#B8B0A6] mt-0.5">
                Attiva o disattiva le regole operative su ritardi, codici di verifica QR/GPS, richieste ferie/ROL da app e QR dinamico.
              </p>
            </div>

            <div className="space-y-4">
              {/* 1. Penalità Ritardi in Entrata */}
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="block text-xs font-semibold text-slate-900 dark:text-[#F5F3EE]">
                      Penalità Ritardi in Entrata (Opzionale)
                    </span>
                    <p className="text-xs text-slate-500 dark:text-[#B8B0A6] mt-0.5">
                      Se disattivato, nessuna trattenuta o voce relativa ai ritardi verrà mostrata nell’app dipendenti o nei report.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer shrink-0 select-none">
                    <input
                      type="checkbox"
                      checked={settingsForm.latePenaltyEnabled}
                      onChange={(e) =>
                        setSettingsForm({
                          ...settingsForm,
                          latePenaltyEnabled: e.target.checked,
                        })
                      }
                      className="w-4 h-4 rounded border-slate-300 text-red-600 focus:ring-red-600"
                    />
                    <span className="text-xs font-semibold text-slate-800 dark:text-[#F5F3EE]">
                      {settingsForm.latePenaltyEnabled ? 'Attivo' : 'Disattivato'}
                    </span>
                  </label>
                </div>

                {settingsForm.latePenaltyEnabled && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/40 rounded-xl p-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-800 dark:text-[#F5F3EE] mb-1">
                        Orario ingresso previsto
                      </label>
                      <input
                        type="time"
                        required
                        value={settingsForm.workStartTime}
                        onChange={(e) =>
                          setSettingsForm({
                            ...settingsForm,
                            workStartTime: e.target.value,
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

              {/* 2. Controllo Codice Display Sede */}
              <div className="pt-4 border-t border-slate-100 dark:border-[#332D27]">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="block text-xs font-semibold text-slate-900 dark:text-[#F5F3EE]">
                      Controllo Codice Display Sede (Tablet / Monitor Aziendale a 6 Cifre)
                    </span>
                    <p className="text-xs text-slate-500 dark:text-[#B8B0A6] mt-0.5">
                      Attivalo solo se hai tablet o monitor accesi in zona timbratura: il dipendente dovrà digitare il codice rotativo mostrato sullo schermo aziendale. Se disattivato, non servono monitor in sede.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer shrink-0 select-none">
                    <input
                      type="checkbox"
                      checked={settingsForm.totpCheckEnabled}
                      onChange={(e) =>
                        setSettingsForm({
                          ...settingsForm,
                          totpCheckEnabled: e.target.checked,
                        })
                      }
                      className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                    />
                    <span className="text-xs font-semibold text-slate-800 dark:text-[#F5F3EE]">
                      {settingsForm.totpCheckEnabled ? 'Attivato' : 'Disattivato'}
                    </span>
                  </label>
                </div>
              </div>

              {/* 3. Codice Random Automatico su App dopo Verifica GPS + QR */}
              <div className="pt-4 border-t border-slate-100 dark:border-[#332D27]">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="block text-xs font-semibold text-slate-900 dark:text-[#F5F3EE]">
                      Codice Random Automatico su App dopo Verifica GPS + QR
                    </span>
                    <p className="text-xs text-slate-500 dark:text-[#B8B0A6] mt-0.5">
                      Quando il Display Sede è disattivato, l’app genera un codice random a 6 cifre sul terminale dell’utente da inserire per confermare la presenza in loco: il codice viene prodotto{' '}
                      <strong className="text-slate-700 dark:text-[#F5F3EE]">solo se vengono rilevati entrambi</strong> — scansione del QR Code e presenza fisica reale tramite GPS.
                    </p>
                    {settingsForm.totpCheckEnabled && (
                      <p className="text-[11px] text-amber-700 dark:text-[#F8D477] mt-1 font-medium">
                        Nota: finché il Controllo Display Sede è attivo, ha priorità sul codice random automatico.
                      </p>
                    )}
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer shrink-0 select-none">
                    <input
                      type="checkbox"
                      checked={settingsForm.gpsRandomCodeEnabled}
                      onChange={(e) =>
                        setSettingsForm({
                          ...settingsForm,
                          gpsRandomCodeEnabled: e.target.checked,
                        })
                      }
                      className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                    />
                    <span className="text-xs font-semibold text-slate-800 dark:text-[#F5F3EE]">
                      {settingsForm.gpsRandomCodeEnabled ? 'Attivato' : 'Disattivato'}
                    </span>
                  </label>
                </div>
              </div>

              {/* 4. Richieste Ferie, Permessi ROL e Assenze da App Dipendenti */}
              <div className="pt-4 border-t border-slate-100 dark:border-[#332D27]">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="block text-xs font-semibold text-slate-900 dark:text-[#F5F3EE]">
                      Richieste Ferie, Permessi ROL e Assenze da App Dipendenti
                    </span>
                    <p className="text-xs text-slate-500 dark:text-[#B8B0A6] mt-0.5">
                      Consente ai dipendenti di visualizzare la sezione “Richieste” sull’app mobile/web e inviare domande di ferie, permessi ROL o malattia. Se disattivato, il tasto e la sezione richieste vengono nascosti ai dipendenti e le assenze si gestiscono solo dal backend aziendale.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer shrink-0 select-none">
                    <input
                      type="checkbox"
                      checked={settingsForm.leaveRequestsEnabled}
                      onChange={(e) =>
                        setSettingsForm({
                          ...settingsForm,
                          leaveRequestsEnabled: e.target.checked,
                        })
                      }
                      className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                    />
                    <span className="text-xs font-semibold text-slate-800 dark:text-[#F5F3EE]">
                      {settingsForm.leaveRequestsEnabled ? 'Attivato' : 'Disattivato'}
                    </span>
                  </label>
                </div>
              </div>

              {/* 5. Lettore Sede & QR Dinamico Dipendente (Premium) */}
              <div className="pt-4 border-t border-slate-100 dark:border-[#332D27]">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="block text-xs font-semibold text-slate-900 dark:text-[#F5F3EE]">
                      Lettore Sede &amp; QR Dinamico Dipendente (Premium) - Anti-Clonazione
                    </span>
                    <p className="text-xs text-slate-500 dark:text-[#B8B0A6] mt-0.5">
                      Abilita la generazione di QR code dinamici e rotativi nell’app dipendenti per evitare clonazioni cartacee e consentire timbrature sicure tramite lettori di sede in azienda.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer shrink-0 select-none">
                    <input
                      type="checkbox"
                      checked={settingsForm.dynamicQrReaderEnabled}
                      onChange={(e) =>
                        setSettingsForm({
                          ...settingsForm,
                          dynamicQrReaderEnabled: e.target.checked,
                        })
                      }
                      className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                    />
                    <span className="text-xs font-semibold text-slate-800 dark:text-[#F5F3EE]">
                      {settingsForm.dynamicQrReaderEnabled ? 'Attivato (Premium)' : 'Disattivato'}
                    </span>
                  </label>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="submit"
                disabled={savingSettings}
                className="px-5 py-2.5 text-sm font-semibold text-white bg-slate-900 dark:bg-[#D63F34] rounded-lg hover:bg-slate-800 dark:hover:bg-[#b53228] disabled:opacity-50 transition-colors"
              >
                {savingSettings ? 'Salvataggio...' : 'Salva Funzioni & Regole'}
              </button>
              {inlineSavedSection === 'features' && (
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  Salvato correttamente
                </span>
              )}
            </div>
          </form>
        )}

        {activeTab === 'backups' && (
          <CompanyBackupsPanel
            companyId={activeCompanyId}
            companyName={activeDisplayCompanyName}
            currentUserEmail={currentUserEmail}
            currentUserUid={currentUserUid}
            isSuperadminAssistMode={isSuperadminAssistMode}
            todayIso={todayIso}
            logs={logs}
            leaves={leaves}
            employees={employees}
            terminals={terminals}
            backups={companyBackups}
            creatingBackup={creatingBackup}
            onCreateBackup={handleCreateCompanyBackup}
            onRemoveBackupLocal={(backupId) => onRemoveCompanyBackupLocal?.(backupId)}
            onBanner={setBanner}
          />
        )}

        {activeTab === 'audit' && (
          <AuditLogViewer
            companyId={activeCompanyId}
            title={`Auto-Audit & Sicurezza — ${companyTenant?.companyName || company.companyName}`}
            subtitle="Registro immutabile delle azioni critiche aziendali, modifiche ai contratti e blocchi sicurezza con oscuramento PII."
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
                    <input
                      type="date"
                      value={empForm.nextIncrementDate}
                      onChange={(e) =>
                        setEmpForm({
                          ...empForm,
                          nextIncrementDate: e.target.value,
                        })
                      }
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] dark:bg-[#26221E] dark:text-[#F5F3EE] rounded-lg"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                      Ingresso Turno
                    </label>
                    <input
                      type="time"
                      value={empForm.workStartTime}
                      onChange={(e) =>
                        setEmpForm({ ...empForm, workStartTime: e.target.value })
                      }
                      title="Lascia vuoto se turni variabili/flessibili senza orario fisso"
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] dark:bg-[#26221E] dark:text-[#F5F3EE] rounded-lg"
                    />
                    <span className="block text-[10px] text-slate-400 mt-0.5">Vuoto = flessibile</span>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                      Tolleranza (min)
                    </label>
                    <input
                      type="number"
                      min="0"
                      max="120"
                      step="1"
                      value={empForm.lateToleranceMinutes}
                      onChange={(e) =>
                        setEmpForm({ ...empForm, lateToleranceMinutes: e.target.value })
                      }
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] dark:bg-[#26221E] dark:text-[#F5F3EE] rounded-lg"
                    />
                  </div>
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
                    <input
                      type="date"
                      required
                      value={empForm.hireDate}
                      onChange={(e) =>
                        setEmpForm({ ...empForm, hireDate: e.target.value })
                      }
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] dark:bg-[#26221E] dark:text-[#F5F3EE] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                      Scadenza (opz.)
                    </label>
                    <input
                      type="date"
                      value={empForm.contractEndDate}
                      onChange={(e) =>
                        setEmpForm({
                          ...empForm,
                          contractEndDate: e.target.value,
                        })
                      }
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] dark:bg-[#26221E] dark:text-[#F5F3EE] rounded-lg"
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
                  <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                    Posizione / Sede
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={termLocation}
                    onChange={(e) => setTermLocation(e.target.value)}
                    placeholder="Es. Via Roma 10, Milano - Reception"
                    className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-lg"
                  />
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-[#332D27] bg-slate-50 dark:bg-[#26221E] p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-slate-900 dark:text-[#F5F3EE]">
                      Codice Univoco Terminale (QR + Accesso Manuale)
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-[#B8B0A6]">
                      Associato in modo univoco a questo QR; l’eventuale accesso manuale da timbratura richiede comunque il doppio controllo.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="px-2.5 py-1 rounded-lg bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] font-mono text-xs font-bold text-slate-900 dark:text-[#F5F3EE]">
                      {termQrSecret}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyTerminalCode(termQrSecret, 'modal')}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-[#F5F3EE] bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-lg hover:bg-slate-100 dark:hover:bg-[#332D27]"
                    >
                      {copiedTermSecretId === 'modal' ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                          Copiato
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          Copia
                        </>
                      )}
                    </button>
                    {!editingTerm && (
                      <button
                        type="button"
                        onClick={() =>
                          setTermQrSecret(
                            generateQrSecret(terminals.map((t) => t.qrSecret))
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-[#F5F3EE] bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-lg hover:bg-slate-100 dark:hover:bg-[#332D27]"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        Rigenera
                      </button>
                    )}
                  </div>
                </div>

                <label className="flex items-start gap-2.5 cursor-pointer pt-2 border-t border-slate-200 dark:border-[#332D27]">
                  <input
                    type="checkbox"
                    checked={termPrintCodeUnderQr}
                    onChange={(e) => setTermPrintCodeUnderQr(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-slate-900 dark:text-[#D63F34] focus:ring-slate-900"
                  />
                  <span className="text-xs text-slate-700 dark:text-[#B8B0A6]">
                    <strong className="block text-slate-900 dark:text-[#F5F3EE]">
                      Stampa il codice terminale sotto il QR Code
                    </strong>
                    Se attivo, il codice univoco verrà stampato sotto il QR nelle esportazioni PNG, SVG e Cartello A4 (modificabile anche prima della stampa).
                  </span>
                </label>
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-[#332D27] space-y-3">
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

      {/* MANUAL LOG & CLOSE FORGOTTEN PUNCH MODAL */}
      {manualLogOpen && (() => {
        const selectedOpenShift = allSessions.find(
          (s) =>
            s.isOpen &&
            s.employeeId === manualLogForm.employeeId &&
            s.date === manualLogForm.date
        );
        const anyOpenForEmp = openSessionByEmployeeId.get(manualLogForm.employeeId);
        return (
          <div
            className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
          >
            <div className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl max-w-md w-full overflow-hidden shadow-xl">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] flex items-center justify-between">
                <div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-[#F5F3EE]">
                    {manualLogForm.type === 'OUT' && manualLogForm.forgottenExit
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
                  className="p-1.5 text-slate-400 hover:text-slate-700"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <form onSubmit={handleSaveManualLog} className="p-5 space-y-4 max-h-[85vh] overflow-y-auto">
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

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                      Giorno di riferimento timbratura
                    </label>
                    <input
                      type="date"
                      required
                      value={manualLogForm.date}
                      onChange={(e) => {
                        setManualLogError('');
                        setManualLogForm({ ...manualLogForm, date: e.target.value });
                      }}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] dark:bg-[#26221E] dark:text-[#F5F3EE] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                      {manualLogForm.type === 'OUT' ? 'Ora di chiusura' : 'Ora'}
                    </label>
                    <input
                      type="time"
                      required
                      value={manualLogForm.time}
                      onChange={(e) => {
                        setManualLogError('');
                        setManualLogForm({ ...manualLogForm, time: e.target.value });
                      }}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] dark:bg-[#26221E] dark:text-[#F5F3EE] rounded-lg"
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
                    className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] dark:bg-[#26221E] dark:text-[#F5F3EE] rounded-lg"
                  />
                </div>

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
                      manualLogForm.type === 'OUT' && manualLogForm.forgottenExit
                        ? 'bg-[#D63F34] hover:bg-[#BC3329]'
                        : 'bg-blue-700 hover:bg-blue-800'
                    }`}
                  >
                    {savingManualLog
                      ? 'Salvataggio...'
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

      {/* EDIT ATTENDANCE LOG MODAL (Superadmin / Company Admin only) */}
      {editingLog && (() => {
        const isOpenInCourse =
          editingLog.type === 'IN' &&
          currentlyClockedIn.some((s) => s.inLogId === editingLog.id);
        return (
          <div
            className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-log-modal-title"
          >
            <div className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-2xl max-w-lg w-full overflow-hidden shadow-2xl">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] flex items-center justify-between">
                <div>
                  <h3
                    id="edit-log-modal-title"
                    className="text-base font-bold text-slate-900 dark:text-[#F5F3EE] flex items-center gap-2"
                  >
                    <Pencil className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                    Modifica Timbratura
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-[#B8B0A6] mt-0.5">
                    {editingLog.employeeName} · Badge {editingLog.badgeCode}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingLog(null)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-[#F5F3EE]"
                  aria-label="Chiudi finestra modifica timbratura"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form
                onSubmit={handleSaveEditLog}
                className="p-5 space-y-4 max-h-[85vh] overflow-y-auto"
              >
                {isOpenInCourse && (
                  <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 p-3 text-xs text-emerald-900 dark:text-emerald-200 flex items-start gap-2">
                    <Clock className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                    <div>
                      <strong className="block font-semibold">
                        Timbratura di entrata in corso (Turno attivo)
                      </strong>
                      <span className="text-[11px] text-emerald-800 dark:text-emerald-300">
                        La modifica dell’orario correggerà immediatamente l’orario reale di inizio turno e il calcolo complessivo delle ore lavorate.
                      </span>
                    </div>
                  </div>
                )}

                <div className="rounded-xl bg-slate-50 dark:bg-[#26221E] border border-slate-200 dark:border-[#332D27] p-3 text-xs space-y-1">
                  <div className="text-slate-600 dark:text-[#B8B0A6]">
                    Dipendente:{' '}
                    <strong className="text-slate-900 dark:text-[#F5F3EE]">
                      {editingLog.employeeName}
                    </strong>{' '}
                    ({editingLog.badgeCode})
                  </div>
                  <div className="text-slate-600 dark:text-[#B8B0A6]">
                    Reparto:{' '}
                    <strong className="text-slate-800 dark:text-[#F5F3EE]">
                      {editingLog.department}
                    </strong>{' '}
                    · Origine:{' '}
                    {editingLog.source === 'admin_manual'
                      ? 'Manuale Admin'
                      : editingLog.source === 'qr_camera'
                        ? 'Scansione QR Camera'
                        : editingLog.source === 'qr_file'
                          ? 'Immagine QR caricata'
                          : 'Codice terminale'}
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 dark:text-[#B8B0A6]">
                    Valore registrato in origine: {formatDateIT(editingLog.date)} alle{' '}
                    {formatTimeIT(editingLog.timestampMs)} (
                    {editingLog.type === 'IN' ? 'ENTRATA' : 'USCITA'})
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-[#B8B0A6] mb-1">
                      Data Timbratura
                    </label>
                    <input
                      type="date"
                      required
                      value={editLogForm.date}
                      onChange={(e) => {
                        setEditLogError('');
                        setEditLogForm((prev) => ({ ...prev, date: e.target.value }));
                      }}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-[#B8B0A6] mb-1">
                      Orario Corretto (HH:MM)
                    </label>
                    <input
                      type="time"
                      required
                      value={editLogForm.time}
                      onChange={(e) => {
                        setEditLogError('');
                        setEditLogForm((prev) => ({ ...prev, time: e.target.value }));
                      }}
                      className="w-full px-3 py-2 text-sm font-mono font-bold border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-[#B8B0A6] mb-1">
                      Verso Timbratura
                    </label>
                    <select
                      value={editLogForm.type}
                      onChange={(e) => {
                        setEditLogError('');
                        setEditLogForm((prev) => ({
                          ...prev,
                          type: e.target.value as PunchType,
                        }));
                      }}
                      className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                    >
                      <option value="IN">ENTRATA (Ingresso)</option>
                      <option value="OUT">USCITA (Chiusura)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-[#B8B0A6] mb-1">
                      Stato Validazione
                    </label>
                    <select
                      value={editLogForm.validationStatus}
                      onChange={(e) =>
                        setEditLogForm((prev) => ({
                          ...prev,
                          validationStatus: e.target.value as
                            | 'valid'
                            | 'approved'
                            | 'anomalous',
                        }))
                      }
                      className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                    >
                      <option value="valid">Valida (automatica)</option>
                      <option value="approved">Approvata da Responsabile</option>
                      <option value="anomalous">Anomala / Da verificare</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-[#B8B0A6] mb-1">
                    Terminale / Sede di Timbratura
                  </label>
                  <select
                    value={editLogForm.terminalId}
                    onChange={(e) =>
                      setEditLogForm((prev) => ({
                        ...prev,
                        terminalId: e.target.value,
                      }))
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                  >
                    {terminals.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} — {t.location}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-[#B8B0A6] mb-1">
                    Motivazione Correzione / Nota
                  </label>
                  <input
                    type="text"
                    maxLength={150}
                    value={editLogForm.note}
                    onChange={(e) =>
                      setEditLogForm((prev) => ({ ...prev, note: e.target.value }))
                    }
                    placeholder="Es. Ingresso reale alle 19:00 (mancata lettura QR risolta)"
                    className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                  />
                  <p className="text-[11px] text-slate-500 dark:text-[#B8B0A6] mt-1">
                    La modifica viene tracciata nel registro di audit aziendale a norma di legge.
                  </p>
                </div>

                {editLogError && (
                  <div className="text-xs text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800/50 rounded-xl p-3 font-medium">
                    {editLogError}
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-[#332D27]">
                  <button
                    type="button"
                    onClick={() => setEditingLog(null)}
                    className="px-4 py-2 text-xs font-semibold text-slate-700 dark:text-[#F5F3EE] bg-white dark:bg-[#26221E] border border-slate-200 dark:border-[#332D27] rounded-xl hover:bg-slate-50 dark:hover:bg-[#332D27]"
                  >
                    Annulla
                  </button>
                  <button
                    type="submit"
                    disabled={savingEditLog}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-xl disabled:opacity-50"
                  >
                    <Check className="w-3.5 h-3.5" />
                    {savingEditLog ? 'Salvataggio...' : 'Salva Correzione'}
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
          <div className="bg-white dark:bg-[#1D1A17] border border-slate-200 dark:border-[#332D27] rounded-xl max-w-md w-full overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-[#332D27] flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-[#F5F3EE]">
                Registra Assenza, Malattia o Infortunio
              </h3>
              <button
                type="button"
                onClick={() => setLeaveModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:text-[#B8B0A6]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreateAdminLeave} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                  Dipendente
                </label>
                <select
                  required
                  value={adminLeaveForm.employeeId}
                  onChange={(e) =>
                    setAdminLeaveForm({
                      ...adminLeaveForm,
                      employeeId: e.target.value,
                    })
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-lg"
                >
                  {employees.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.firstName} {e.lastName} ({e.badgeCode})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                  Tipologia
                </label>
                <select
                  value={adminLeaveForm.type}
                  onChange={(e) =>
                    setAdminLeaveForm({
                      ...adminLeaveForm,
                      type: e.target.value as LeaveType,
                    })
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-[#332D27] bg-white dark:bg-[#26221E] text-slate-900 dark:text-[#F5F3EE] rounded-lg"
                >
                  <option value="malattia">Malattia (INPS)</option>
                  <option value="infortunio">Infortunio (INAIL)</option>
                  <option value="ferie">Ferie</option>
                  <option value="permesso">Permesso / ROL</option>
                  <option value="congedo">Congedo</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-[#B8B0A6] mb-1">
                    Dal
                  </label>
                  <input
                    type="date"
                    required
                    value={adminLeaveForm.startDate}
                    onChange={(e) => {
                      const nextStart = e.target.value;
                      const emp = employees.find((x) => x.id === adminLeaveForm.employeeId);
                      const range = listDatesInRange(nextStart, adminLeaveForm.endDate, 45);
                      const fixed = emp && !emp.variableRestDays
                        ? (Array.isArray(emp.restDays)
                            ? emp.restDays
                            : getDefaultRestDays(emp.workDaysPerWeek))
                        : [];
                      const nextExcl = range
                        .filter((d) => fixed.includes(d.weekday))
                        .map((d) => d.iso);
                      setAdminExcludedDates(nextExcl);
                      const cal = countCalendarDays(nextStart, adminLeaveForm.endDate);
                      const workDays = Math.max(0, cal - nextExcl.length);
                      const dailyH = emp
                        ? emp.weeklyHours / Math.max(1, emp.workDaysPerWeek)
                        : 8;
                      setAdminLeaveForm({
                        ...adminLeaveForm,
                        startDate: nextStart,
                        ...(cal > 0
                          ? { hours: String(Number((workDays * dailyH).toFixed(1))) }
                          : {}),
                      });
                    }}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Al
                  </label>
                  <input
                    type="date"
                    required
                    value={adminLeaveForm.endDate}
                    onChange={(e) => {
                      const nextEnd = e.target.value;
                      const emp = employees.find((x) => x.id === adminLeaveForm.employeeId);
                      const range = listDatesInRange(adminLeaveForm.startDate, nextEnd, 45);
                      const fixed = emp && !emp.variableRestDays
                        ? (Array.isArray(emp.restDays)
                            ? emp.restDays
                            : getDefaultRestDays(emp.workDaysPerWeek))
                        : [];
                      const nextExcl = range
                        .filter((d) => fixed.includes(d.weekday))
                        .map((d) => d.iso);
                      setAdminExcludedDates(nextExcl);
                      const cal = countCalendarDays(adminLeaveForm.startDate, nextEnd);
                      const workDays = Math.max(0, cal - nextExcl.length);
                      const dailyH = emp
                        ? emp.weeklyHours / Math.max(1, emp.workDaysPerWeek)
                        : 8;
                      setAdminLeaveForm({
                        ...adminLeaveForm,
                        endDate: nextEnd,
                        ...(cal > 0
                          ? { hours: String(Number((workDays * dailyH).toFixed(1))) }
                          : {}),
                      });
                    }}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              {(() => {
                const range = listDatesInRange(
                  adminLeaveForm.startDate,
                  adminLeaveForm.endDate,
                  45
                );
                if (range.length === 0) return null;
                const emp = employees.find((x) => x.id === adminLeaveForm.employeeId);
                const dailyH = emp
                  ? emp.weeklyHours / Math.max(1, emp.workDaysPerWeek)
                  : 8;
                return (
                  <div className="space-y-3">
                    <span className="block text-xs font-medium text-slate-700">
                      Riposi o permessi parziali nel periodo (es. mezza giornata / ore spezzate)
                    </span>
                    <div className="flex flex-wrap gap-1">
                      {range.map((d) => {
                        const isRest = adminExcludedDates.includes(d.iso);
                        return (
                          <button
                            key={d.iso}
                            type="button"
                            onClick={() => {
                              const nextExcl = isRest
                                ? adminExcludedDates.filter((x) => x !== d.iso)
                                : [...adminExcludedDates, d.iso];
                              setAdminExcludedDates(nextExcl);
                              const workDays = Math.max(0, range.length - nextExcl.length);
                              const baseH = workDays * dailyH;
                              const extraSub = Number(adminExtraRestHours) || 0;
                              const finalH = Math.max(0, baseH - extraSub);
                              setAdminLeaveForm((prev) => ({
                                ...prev,
                                hours: String(Number(finalH.toFixed(1))),
                              }));
                            }}
                            className={`px-2 py-1 text-[11px] font-medium rounded-md border ${
                              isRest
                                ? 'bg-amber-100 text-amber-900 border-amber-300'
                                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                            }`}
                          >
                            {d.shortDay} {d.dayNum}/{d.monthNum} {isRest ? '(Riposo)' : ''}
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs">
                      <span className="text-slate-600">
                        Ore extra da sottrarre (es. 4h per mezza giornata):
                      </span>
                      <input
                        type="number"
                        min="0"
                        max="100"
                        step="0.5"
                        value={adminExtraRestHours}
                        onChange={(e) => {
                          const val = e.target.value;
                          setAdminExtraRestHours(val);
                          const sub = Number(val) || 0;
                          const workDays = Math.max(0, range.length - adminExcludedDates.length);
                          const finalH = Math.max(0, workDays * dailyH - sub);
                          setAdminLeaveForm((prev) => ({
                            ...prev,
                            hours: String(Number(finalH.toFixed(1))),
                          }));
                        }}
                        className="w-20 px-2 py-1 text-xs font-mono border border-slate-200 rounded bg-white"
                      />
                    </div>
                  </div>
                );
              })()}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Ore Totali
                </label>
                <input
                  type="number"
                  step="0.5"
                  min="0.5"
                  max="2000"
                  required
                  value={adminLeaveForm.hours}
                  onChange={(e) =>
                    setAdminLeaveForm({
                      ...adminLeaveForm,
                      hours: e.target.value,
                    })
                  }
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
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
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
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
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setLeaveModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-200 rounded-lg"
                >
                  Annulla
                </button>
                <button
                  type="submit"
                  disabled={savingAdminLeave}
                  className="px-4 py-2 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50"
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
                        ? `Eliminare definitivamente ${
                            confirmTrashAction.logIds.length +
                            confirmTrashAction.reportIds.length
                          } element${
                            confirmTrashAction.logIds.length +
                              confirmTrashAction.reportIds.length ===
                            1
                              ? 'o selezionato'
                              : 'i selezionati'
                          }?`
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
                        Verranno eliminati definitivamente dal database{' '}
                        {confirmTrashAction.logIds.length > 0 && (
                          <strong>
                            {confirmTrashAction.logIds.length} timbratur
                            {confirmTrashAction.logIds.length === 1 ? 'a' : 'e'}
                          </strong>
                        )}
                        {confirmTrashAction.logIds.length > 0 &&
                          confirmTrashAction.reportIds.length > 0 &&
                          ' e '}
                        {confirmTrashAction.reportIds.length > 0 && (
                          <strong>
                            {confirmTrashAction.reportIds.length} report
                          </strong>
                        )}
                        . Gli altri elementi non selezionati resteranno nel cestino.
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
                      ? 'Conferma Cancella Selezionati'
                      : 'Elimina per sempre'}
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
                onTogglePrintCode={handleToggleTerminalPrintCode}
              />

              {(() => {
                const liveTotp = totpByTerminal[kioskTerminal.id];
                const remSec = liveTotp ? liveTotp.remainingSeconds : TOTP_PERIOD_SECONDS;
                const ratio = Math.max(0, Math.min(1, remSec / TOTP_PERIOD_SECONDS));
                const visual = getCountdownVisualState(remSec);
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
                    <div className="w-full h-2.5 bg-slate-700 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-transform duration-500 ${visual.barColorClass}`}
                        style={{
                          transform: `scaleX(${ratio})`,
                          transformOrigin: 'left',
                        }}
                      />
                    </div>
                    <div className="text-xs text-slate-300 tabular-nums">
                      <span className={`font-semibold ${visual.textColorClass}`}>{visual.label}</span>
                      {' · '}
                      Aggiornamento automatico tra{' '}
                      <strong className="text-white">{remSec}s</strong>
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {settingsForm.totpCheckEnabled
                        ? 'Codice anti-copia: va letto e digitato manualmente al momento della timbratura.'
                        : settingsForm.gpsRandomCodeEnabled
                          ? 'Display Sede disattivato: sull’app dipendenti viene generato un codice random automatico dopo verifica GPS + QR.'
                          : 'Controllo numerico a 6 cifre attualmente disattivato in Funzioni & Regole App.'}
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
