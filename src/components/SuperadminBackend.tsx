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
  Building2,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  Cookie,
  Copy,
  Crosshair,
  DatabaseBackup,
  Eye,
  EyeOff,
  FileSpreadsheet,
  KeyRound,
  LayoutDashboard,
  Link2,
  Lock,
  Menu,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  QrCode,
  RefreshCw,
  ScanQrCode,
  Search,
  Shield,
  ShieldCheck,
  Trash2,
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
  formatIsoDate,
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
  resolveTerminalTotpSeed,
} from '../utils/totp';
import { recordAuditLog } from '../utils/audit';
import { AuditLogViewer } from './AuditLogViewer';
import { CompanyBackupsPanel } from './CompanyBackupsPanel';
import { buildFormattedAddress } from './CompanyProfileFormFields';
import { KioskQrReaderModal } from './KioskQrReaderModal';
import { BackendOverviewTab } from './backend/BackendOverviewTab';
import { BackendTerminalsTab } from './backend/BackendTerminalsTab';
import { BackendReportsTab } from './backend/BackendReportsTab';
import { BackendTrashTab } from './backend/BackendTrashTab';
import { BackendSettingsTab } from './backend/BackendSettingsTab';
import {
  ConfirmDeleteEmployeeModal,
  ConfirmDeleteTerminalModal,
  ConfirmTrashActionModal,
  KioskDisplayModal,
  ResetPasswordModal,
  ViewEmployeeModal,
} from './backend/BackendModals';
import {
  type AdminTab,
  type CompanySettingsFormState,
  type ConfirmTrashAction,
  isForgottenCloseNote,
  type QrBrandFormState,
} from './backend/types';

const WEEKDAY_LABELS: { day: number; short: string }[] = [
  { day: 1, short: 'Lun' },
  { day: 2, short: 'Mar' },
  { day: 3, short: 'Mer' },
  { day: 4, short: 'Gio' },
  { day: 5, short: 'Ven' },
  { day: 6, short: 'Sab' },
  { day: 0, short: 'Dom' },
];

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
    'settings' | 'qrBrand' | null
  >(null);
  const [termToDelete, setTermToDelete] = useState<Terminal | null>(null);
  const [deletingTerm, setDeletingTerm] = useState(false);
  const [savingReport, setSavingReport] = useState(false);
  const [creatingBackup, setCreatingBackup] = useState(false);
  const autoBackupInFlightRef = useRef<Record<string, boolean>>({});
  const [confirmTrashAction, setConfirmTrashAction] = useState<ConfirmTrashAction | null>(null);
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

  // Live TOTP display & Kiosk Scanner state per terminal
  const [totpByTerminal, setTotpByTerminal] = useState<
    Record<string, { code: string; remainingSeconds: number }>
  >({});
  const [kioskTerminal, setKioskTerminal] = useState<Terminal | null>(null);
  const [kioskScannerOpen, setKioskScannerOpen] = useState(false);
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
  const [settingsForm, setSettingsForm] =
    useState<CompanySettingsFormState>(buildSettingsFormState);
  const [savingSettings, setSavingSettings] = useState(false);

  const [qrBrandForm, setQrBrandForm] = useState<QrBrandFormState>({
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
      setInlineSavedSection('settings');
      setBanner({
        kind: 'success',
        text: usedCoreFallback
          ? 'Dati aziendali principali salvati. Per salvare tutti i flag estesi, aggiorna le regole Firestore pubblicate in Console.'
          : 'Impostazioni aziendali e regole operative salvate correttamente.',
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
    { id: 'settings', label: 'Impostazioni & Regole', icon: Building2 },
    { id: 'overview', label: 'Panoramica', icon: LayoutDashboard },
    { id: 'employees', label: 'Dipendenti e Contratti', icon: Users },
    { id: 'terminals', label: 'Terminali QR', icon: QrCode },
    { id: 'logs', label: 'Registro Timbrature', icon: Clock },
    { id: 'leaves', label: 'Ferie, ROL, Malattia, Infortuni', icon: CalendarClock },
    { id: 'reports', label: 'Report e Esportazioni', icon: FileSpreadsheet },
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
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={!terminals.some((t) => t.active) || employees.length === 0}
                  onClick={() => setKioskScannerOpen(true)}
                  title="Avvia il Lettore Sede per scansionare i QR Dinamici mostrati dallo smartphone dei dipendenti"
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#D63F34] rounded-lg hover:bg-[#BC3329] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                >
                  <ScanQrCode className="w-4 h-4" />
                  Avvia Lettore Sede
                </button>
                <button
                  type="button"
                  onClick={openCreateTerminal}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus className="w-4 h-4" />
                  Nuovo Terminale QR
                </button>
              </div>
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
          <BackendOverviewTab
            todayIso={todayIso}
            employees={employees}
            terminals={terminals}
            logs={logs}
            pendingEmployees={pendingEmployees}
            pendingLeaves={pendingLeaves}
            currentlyClockedIn={currentlyClockedIn}
            pastOpenShifts={pastOpenShifts}
            onNavigateTab={setActiveTab}
            onEditLog={openEditLog}
            onCloseForgottenPunch={openCloseForgottenPunch}
            onQuickApproveEmployee={(emp) => void handleQuickApproveEmployee(emp)}
            onLeaveDecision={(req, dec) => void handleLeaveDecision(req, dec)}
          />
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
          <BackendTerminalsTab
            terminals={terminals}
            qrBrandForm={qrBrandForm}
            setQrBrandForm={setQrBrandForm}
            savingQrBrand={savingQrBrand}
            qrBrandSaved={inlineSavedSection === 'qrBrand'}
            logoUploadError={logoUploadError}
            totpByTerminal={totpByTerminal}
            totpCheckEnabled={settingsForm.totpCheckEnabled}
            gpsRandomCodeEnabled={settingsForm.gpsRandomCodeEnabled}
            copiedTermSecretId={copiedTermSecretId}
            onSaveQrBrand={(e) => void handleSaveQrBrand(e)}
            onLogoFileChange={(e) => void handleLogoFileChange(e)}
            onDeleteTerminal={setTermToDelete}
            onToggleTerminalPrintCode={(term, next) =>
              void handleToggleTerminalPrintCode(term, next)
            }
            onOpenKioskTerminal={setKioskTerminal}
            onEditTerminal={openEditTerminal}
            onCopyTerminalCode={(secret, keyId) =>
              void handleCopyTerminalCode(secret, keyId)
            }
            onToggleTerminalActive={(term) => void handleToggleTerminal(term)}
          />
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
              <h2 className="text-sm font-semibold text-slate-900 dark:text-[#F5F3EE]">
                Gestione Ferie, Permessi ROL, Malattia &amp; Infortuni
              </h2>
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
          <BackendReportsTab
            company={company}
            employees={employees}
            terminals={terminals}
            departments={departments}
            reportStart={reportStart}
            setReportStart={setReportStart}
            reportEnd={reportEnd}
            setReportEnd={setReportEnd}
            reportEmpId={reportEmpId}
            setReportEmpId={setReportEmpId}
            reportTerminalId={reportTerminalId}
            setReportTerminalId={setReportTerminalId}
            reportDept={reportDept}
            setReportDept={setReportDept}
            reportSummaries={reportSummaries}
            reportSessions={reportSessions}
            reportLeaves={reportLeaves}
            reportPayrollRows={reportPayrollRows}
            cleanReportPayrollRows={cleanReportPayrollRows}
            unresolvedReportAnomalies={unresolvedReportAnomalies}
            activeReports={activeReports}
            trashedReports={trashedReports}
            savingReport={savingReport}
            resolvingLogKey={resolvingLogKey}
            onNavigateTab={setActiveTab}
            onSaveReportSnapshot={(fmt, customTitle, silent) =>
              void handleSaveReportSnapshot(fmt, customTitle, silent)
            }
            onMoveReportToTrash={(rep) => void handleMoveReportToTrash(rep)}
            onApproveLogs={(ids, rowKey) => void handleApproveLogs(ids, rowKey)}
            onCompleteExitForRow={openCompleteExitForRow}
            onLinkLeaveForRow={openLinkLeaveForRow}
          />
        )}

        {/* TRASH / CESTINO TAB */}
        {activeTab === 'trash' && (
          <BackendTrashTab
            trashedLogs={trashedLogs}
            trashedReports={trashedReports}
            totalTrashCount={totalTrashCount}
            validSelectedTrashLogIds={validSelectedTrashLogIds}
            validSelectedTrashReportIds={validSelectedTrashReportIds}
            totalSelectedTrashCount={totalSelectedTrashCount}
            onClearSelections={() => {
              setSelectedTrashLogIds([]);
              setSelectedTrashReportIds([]);
            }}
            onConfirmTrashAction={setConfirmTrashAction}
            onToggleAllTrashLogs={toggleAllTrashLogs}
            onToggleTrashLogSelection={toggleTrashLogSelection}
            onRestoreLog={(logId) => void handleRestoreLog(logId)}
            onToggleAllTrashReports={toggleAllTrashReports}
            onToggleTrashReportSelection={toggleTrashReportSelection}
            onRestoreReport={(rep) => void handleRestoreReport(rep)}
          />
        )}

        {/* UNIFIED COMPANY SETTINGS & APP RULES TAB */}
        {activeTab === 'settings' && (
          <BackendSettingsTab
            settingsForm={settingsForm}
            setSettingsForm={setSettingsForm}
            companyTenant={companyTenant}
            savingSettings={savingSettings}
            saved={inlineSavedSection === 'settings'}
            onSubmit={(e) => void handleSaveSettings(e)}
          />
        )}

        {activeTab === 'backups' && (
          <CompanyBackupsPanel
            companyId={activeCompanyId}
            companyName={activeDisplayCompanyName}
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
        <ResetPasswordModal
          employee={resetPasswordEmp}
          resetMustChangePassword={resetMustChangePassword}
          setResetMustChangePassword={setResetMustChangePassword}
          savingResetModal={savingResetModal}
          sendingResetModalEmail={sendingResetModalEmail}
          resetModalError={resetModalError}
          resetModalNotice={resetModalNotice}
          resetUnauthorizedDomain={resetUnauthorizedDomain}
          copiedResetHost={copiedResetHost}
          onCopyHost={() => {
            if (typeof window === 'undefined') return;
            void navigator.clipboard.writeText(window.location.hostname);
            setCopiedResetHost(true);
            window.setTimeout(() => setCopiedResetHost(false), 2000);
          }}
          onSaveFlag={() => void handleSaveResetPasswordFlag()}
          onSendResetEmail={() => void handleSendEmployeeResetEmail()}
          onClose={() => setResetPasswordEmp(null)}
        />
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
        <ConfirmDeleteEmployeeModal
          employee={empToDelete}
          currentUserEmail={currentUserEmail}
          deletingEmp={deletingEmp}
          suspendingEmpId={suspendingEmpId}
          onToggleSuspend={(emp, nextStatus) =>
            void handleToggleSuspendEmployee(emp, nextStatus)
          }
          onConfirmDelete={() => void handleConfirmDeleteEmployee()}
          onClose={() => setEmpToDelete(null)}
        />
      )}

      {/* CONFIRM DELETE TERMINAL MODAL */}
      {termToDelete && (
        <ConfirmDeleteTerminalModal
          terminal={termToDelete}
          deletingTerm={deletingTerm}
          onConfirmDelete={() => void handleConfirmDeleteTerminal()}
          onClose={() => setTermToDelete(null)}
        />
      )}

      {/* CONFIRM PERMANENT TRASH DELETION MODAL */}
      {confirmTrashAction && (
        <ConfirmTrashActionModal
          action={confirmTrashAction}
          trashedLogsCount={trashedLogs.length}
          trashedReportsCount={trashedReports.length}
          executing={executingTrashAction}
          onExecute={() => void handleExecuteTrashPermanentAction()}
          onClose={() => setConfirmTrashAction(null)}
        />
      )}

      {/* KIOSK DISPLAY SEDE MODAL (Static QR + Live 6-Digit TOTP Code) */}
      {kioskTerminal && (
        <KioskDisplayModal
          terminal={kioskTerminal}
          qrBrandForm={qrBrandForm}
          liveTotp={totpByTerminal[kioskTerminal.id]}
          totpCheckEnabled={settingsForm.totpCheckEnabled}
          gpsRandomCodeEnabled={settingsForm.gpsRandomCodeEnabled}
          onTogglePrintCode={(term, next) =>
            void handleToggleTerminalPrintCode(term, next)
          }
          onClose={() => setKioskTerminal(null)}
        />
      )}

      {/* KIOSK LETTORE SEDE QR SCANNER MODAL (Scans employee rotating dynamic QR) */}
      <KioskQrReaderModal
        open={kioskScannerOpen}
        companyId={activeCompanyId}
        companyName={activeDisplayCompanyName}
        currentUserEmail={currentUserEmail}
        currentUserUid={currentUserUid}
        terminals={terminals}
        employees={employees}
        openSessionByEmployeeId={openSessionByEmployeeId}
        onClose={() => setKioskScannerOpen(false)}
        onPunchRecorded={(message) =>
          setBanner({ kind: 'success', text: message })
        }
      />

      {/* EMPLOYEE INSPECTION / "CONSULTA" MODAL */}
      {viewingEmp && (
        <ViewEmployeeModal
          employee={viewingEmp}
          onClose={() => setViewingEmp(null)}
        />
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
