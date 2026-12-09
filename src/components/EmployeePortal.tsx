import { useEffect, useMemo, useState } from 'react';
import {
  EmailAuthProvider,
  reauthenticateWithCredential,
  updatePassword,
} from 'firebase/auth';
import { addDoc, collection, doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import {
  Briefcase,
  CalendarDays,
  CalendarPlus,
  Check,
  CheckCircle2,
  ChevronRight,
  Circle,
  Clock,
  CloudOff,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  Fingerprint,
  Home,
  KeyRound,
  Lock,
  LogIn,
  LogOut,
  Mail,
  MapPin,
  QrCode,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  WifiOff,
  X,
  XCircle,
} from 'lucide-react';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
  sendPasswordResetWithReturn,
} from '../firebase';
import type {
  AttendanceLog,
  CompanySettings,
  Employee,
  LeavePermitMode,
  LeavePermitStepHours,
  LeaveRequest,
  LeaveType,
  LeaveVacationMode,
  OfflinePunchRecord,
  PunchType,
  Terminal,
  ValidationStatus,
} from '../types';
import {
  clearBiometricEnrollment,
  enrollBiometricLock,
  getBiometricEnrollment,
  getBiometricEnvironment,
  isBiometricIframeBlocked,
} from '../utils/biometrics';
import {
  buildDailyTimesheetRows,
  buildWorkSessions,
  computeAutoRolByDateForEmployee,
  computeEmployeeSummary,
  computeLeavePeriodBreakdown,
  computePendingOvertimeHours,
  contractTypeLabel,
  formatAdminDisplayActor,
  formatAdminDisplayNote,
  formatCompanyClosuresSummary,
  formatDateIT,
  formatHours,
  formatIsoDate,
  formatMinutesAsHHMM,
  formatTimeIT,
  getCompanyClosureForWeekday,
  getMonthBounds,
  isAdminModifiedLog,
  isForgottenCloseNote,
  leaveTypeLabel,
  listDatesInRange,
  validationStatusLabel,
  type LatePenaltyConfig,
} from '../utils/calculations';
import {
  exportEmployeePunchesCSV,
  exportEmployeePunchesPDF,
  exportPunchesExcel,
  exportReportCSV,
  exportReportExcel,
  exportReportPDF,
} from '../utils/exports';
import { formatGeoStatusLabel } from '../utils/geo';
import {
  enqueueOfflinePunch,
  getOfflineQueue,
  removeOfflinePunch,
  syncOfflineQueue,
  syncServerTime,
  validatePunchesWithBackend,
} from '../utils/offlineQueue';
import { evaluatePasswordPolicy, PASSWORD_POLICY_ERROR } from '../utils/passwordPolicy';
import { cacheEmployeeTotpSeed, cacheSyncedTerminals } from '../utils/totp';
import { AutoTimeInput } from './AutoSegmentInputs';
import { BrandMark } from './BauhausArt';
import type { LegalTab } from './LegalComplianceModal';
import { QrScannerModal, type VerifiedPunchPayload } from './QrScannerModal';

export type EmployeeMenuModal =
  | 'badge'
  | 'biometric'
  | 'password'
  | 'privacy'
  | 'contract'
  | null;

interface EmployeePortalProps {
  employee: Employee;
  company: CompanySettings;
  companyAdminName?: string;
  terminals: Terminal[];
  allTerminals?: Terminal[];
  logs: AttendanceLog[];
  leaves: LeaveRequest[];
  activeMenuModal?: EmployeeMenuModal;
  onCloseMenuModal?: () => void;
  onLockApp?: () => void;
  onBiometricChange?: (enrolled: boolean) => void;
  onOpenLegalModal?: (tab: LegalTab) => void;
  onEmployeeUpdated?: (updated: Employee) => void;
}

type AppTab = 'home' | 'history' | 'requests';

function getPreviousMonthBounds(): { start: string; end: string } {
  const now = new Date();
  const prevEnd = new Date(now.getFullYear(), now.getMonth(), 0);
  const prevStart = new Date(prevEnd.getFullYear(), prevEnd.getMonth(), 1);
  return { start: formatIsoDate(prevStart), end: formatIsoDate(prevEnd) };
}

function openNativeDatePicker(e: React.MouseEvent<HTMLInputElement>): void {
  const input = e.currentTarget as HTMLInputElement & { showPicker?: () => void };
  if (typeof input.showPicker === 'function') {
    try {
      input.showPicker();
    } catch {
      // ignore on browsers restricting programmatic showPicker
    }
  }
}

const LEAVE_OPTIONS: { value: LeaveType; label: string }[] = [
  { value: 'ferie', label: 'Ferie' },
  { value: 'permesso', label: 'Permesso / ROL' },
  { value: 'malattia', label: 'Malattia' },
  { value: 'infortunio', label: 'Infortunio' },
  { value: 'congedo', label: 'Congedo' },
  { value: 'riposo', label: 'Riposo' },
];

const WEEKDAY_SHORT = ['Dom', 'Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab'];

function ProgressRing({
  percent,
  strokeColor,
}: {
  percent: number;
  strokeColor: string;
}) {
  const clamped = Math.max(0, Math.min(100, percent));
  const radius = 16;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (clamped / 100) * circumference;

  return (
    <svg
      className="w-8 h-8 sm:w-10 sm:h-10 -rotate-90 shrink-0"
      viewBox="0 0 40 40"
      aria-hidden="true"
    >
      <circle
        cx="20"
        cy="20"
        r={radius}
        fill="none"
        stroke="#ECECE9"
        strokeWidth="3.5"
      />
      <circle
        cx="20"
        cy="20"
        r={radius}
        fill="none"
        stroke={strokeColor}
        strokeWidth="3.5"
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={offset}
      />
    </svg>
  );
}

function getItalianGreeting(hour: number): string {
  if (hour < 12) return 'Buongiorno';
  if (hour < 18) return 'Buon pomeriggio';
  return 'Buonasera';
}

function formatLongDateIT(date: Date): string {
  return date.toLocaleDateString('it-IT', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
}

function LiveClock() {
  const [clock, setClock] = useState(() =>
    new Date().toLocaleTimeString('it-IT', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
  );

  useEffect(() => {
    const id = window.setInterval(() => {
      setClock(
        new Date().toLocaleTimeString('it-IT', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        })
      );
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  return (
    <span className="font-mono text-lg sm:text-xl font-semibold text-[#D63F34] tabular-nums">
      {clock}
    </span>
  );
}

export function EmployeePortal({
  employee,
  company,
  companyAdminName,
  terminals,
  allTerminals = terminals,
  logs,
  leaves,
  activeMenuModal = null,
  onCloseMenuModal,
  onLockApp,
  onBiometricChange,
  onOpenLegalModal,
  onEmployeeUpdated,
}: EmployeePortalProps) {
  const [activeTab, setActiveTab] = useState<AppTab>('home');
  const [logsDraftStart, setLogsDraftStart] = useState('');
  const [logsDraftEnd, setLogsDraftEnd] = useState('');
  const [logsFilterStart, setLogsFilterStart] = useState('');
  const [logsFilterEnd, setLogsFilterEnd] = useState('');
  const [logsPage, setLogsPage] = useState(1);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [downloadModalOpen, setDownloadModalOpen] = useState(false);
  const [dlStart, setDlStart] = useState(() => getMonthBounds().start);
  const [dlEnd, setDlEnd] = useState(() => getMonthBounds().end);
  const [dlIncludePunches, setDlIncludePunches] = useState(true);
  const [dlIncludeTotals, setDlIncludeTotals] = useState(true);
  const [feedback, setFeedback] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (terminals.length > 0) {
      cacheSyncedTerminals(terminals);
    }
  }, [terminals]);

  const todayIso = formatIsoDate(new Date());
  const [selectedDayIso, setSelectedDayIso] = useState(todayIso);

  // Biometric enrollment state
  const [bioSupported, setBioSupported] = useState<boolean | null>(null);
  const [bioBlockedInIframe, setBioBlockedInIframe] = useState(() =>
    isBiometricIframeBlocked()
  );
  const [bioEnrolledForMe, setBioEnrolledForMe] = useState(() => {
    const existing = getBiometricEnrollment();
    return Boolean(existing && existing.uid === employee.uid);
  });
  const [bioBusy, setBioBusy] = useState(false);
  const [bioMessage, setBioMessage] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);

  // Voluntary password change state
  const [newPasswordInput, setNewPasswordInput] = useState('');
  const [showNewPasswordInput, setShowNewPasswordInput] = useState(false);
  const [confirmPasswordInput, setConfirmPasswordInput] = useState('');
  const [showConfirmPasswordInput, setShowConfirmPasswordInput] = useState(false);
  const [currentPasswordInput, setCurrentPasswordInput] = useState('');
  const [needsReauthForPassword, setNeedsReauthForPassword] = useState(false);
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordMsg, setPasswordMsg] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);
  const newPasswordRules = useMemo(
    () => evaluatePasswordPolicy(newPasswordInput),
    [newPasswordInput]
  );

  const leavePermitMode: LeavePermitMode =
    company?.leavePermitMode === 'hourly_or_range' ? 'hourly_or_range' : 'hours_only';
  const leaveVacationMode: LeaveVacationMode =
    company?.leaveVacationMode === 'hours_free' ? 'hours_free' : 'days_to_hours';
  const leavePermitStep: LeavePermitStepHours = [0.25, 0.5, 1].includes(
    Number(company?.leavePermitStepHours)
  )
    ? (Number(company?.leavePermitStepHours) as LeavePermitStepHours)
    : 0.5;
  const leaveAutoExcludeRest = company?.leaveAutoExcludeRestDays !== false;

  // Leave request form state
  const [leaveType, setLeaveType] = useState<LeaveType>('ferie');
  const [startDate, setStartDate] = useState(todayIso);
  const [endDate, setEndDate] = useState(todayIso);
  const [permitTimeFrom, setPermitTimeFrom] = useState('');
  const [permitTimeTo, setPermitTimeTo] = useState('');
  const [hours, setHours] = useState(() => {
    const dailyH = employee.weeklyHours / Math.max(1, employee.workDaysPerWeek);
    return String(
      computeLeavePeriodBreakdown(
        todayIso,
        todayIso,
        dailyH,
        company,
        leaveAutoExcludeRest
      ).computedHours
    );
  });
  const [protocolCode, setProtocolCode] = useState('');
  const [notes, setNotes] = useState('');
  const [submittingLeave, setSubmittingLeave] = useState(false);
  const [leaveFormError, setLeaveFormError] = useState<string | null>(null);

  const leaveRequestsEnabled = company?.leaveRequestsEnabled !== false;
  const employeePrintEnabled = company?.employeePrintEnabled === true;

  useEffect(() => {
    if (!leaveRequestsEnabled && activeTab === 'requests') {
      setActiveTab('home');
    }
  }, [leaveRequestsEnabled, activeTab]);

  useEffect(() => {
    if (!employeePrintEnabled && downloadModalOpen) {
      setDownloadModalOpen(false);
    }
  }, [employeePrintEnabled, downloadModalOpen]);

  // Offline queue & connectivity state
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [pendingQueue, setPendingQueue] = useState<OfflinePunchRecord[]>(() =>
    getOfflineQueue().filter((q) => q.employeeId === employee.id)
  );
  const [syncingQueue, setSyncingQueue] = useState(false);

  const monthBounds = useMemo(() => getMonthBounds(), []);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (terminals.length > 0) {
      cacheSyncedTerminals(terminals);
    }
  }, [terminals]);

  useEffect(() => {
    cacheEmployeeTotpSeed(employee.id, employee.totpSeed);
  }, [employee.id, employee.totpSeed]);

  useEffect(() => {
    const refreshQueue = () => {
      setPendingQueue(getOfflineQueue().filter((q) => q.employeeId === employee.id));
    };
    const handleOnline = async () => {
      setIsOnline(true);
      await syncServerTime();
      const res = await syncOfflineQueue({
        uid: employee.uid,
        employeeId: employee.id,
      });
      refreshQueue();
      if (res.syncedCount > 0) {
        setFeedback({
          kind: 'success',
          text: `${res.syncedCount} timbratur${
            res.syncedCount === 1 ? 'a offline sincronizzata' : 'e offline sincronizzate'
          } automaticamente con il timestamp originale.`,
        });
      }
    };
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('presenzaqr-queue-changed', refreshQueue);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    const hasPendingForEmployee = getOfflineQueue().some(
      (q) => q.employeeId === employee.id
    );
    if (
      hasPendingForEmployee &&
      (typeof navigator === 'undefined' || navigator.onLine)
    ) {
      void handleOnline();
    }

    return () => {
      window.removeEventListener('presenzaqr-queue-changed', refreshQueue);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [employee.id, employee.uid]);

  useEffect(() => {
    let active = true;
    void getBiometricEnvironment().then((env) => {
      if (active) {
        setBioSupported(env.supported);
        setBioBlockedInIframe(env.blockedByIframe);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const nowDate = useMemo(() => new Date(nowMs), [nowMs]);

  const offlineLogIds = useMemo(
    () => new Set(pendingQueue.map((q) => `offline_${q.id}`)),
    [pendingQueue]
  );

  const myLogs = useMemo(() => {
    const remote = logs.filter((l) => l.employeeId === employee.id && !l.isDeleted);
    const localPending: AttendanceLog[] = pendingQueue.map((q) => ({
      id: `offline_${q.id}`,
      companyId: q.companyId,
      employeeId: q.employeeId,
      uid: q.uid,
      employeeName: q.employeeName,
      badgeCode: q.badgeCode,
      department: q.department,
      type: q.type,
      date: q.date,
      timestampMs: q.timestampMs,
      terminalId: q.terminalId,
      terminalName: q.terminalName,
      source: q.source,
      note: q.note || 'In attesa di sincronizzazione',
      geoStatus: q.geoStatus,
      latitude: q.latitude,
      longitude: q.longitude,
      distanceMeters: q.distanceMeters,
      totpVerified: q.totpVerifiedLocally,
      offlineSynced: false,
      validationStatus: q.clockTamperedLocally ? 'anomalous' : 'valid',
      anomalyReason: q.anomalyReasons.join(' · '),
    }));
    return [...remote, ...localPending].sort((a, b) => a.timestampMs - b.timestampMs);
  }, [logs, pendingQueue, employee.id]);

  const lastLog = myLogs.length > 0 ? myLogs[myLogs.length - 1] : null;
  const isClockedIn = lastLog?.type === 'IN';
  const nextPunchType: PunchType = isClockedIn ? 'OUT' : 'IN';

  const empMap = useMemo(
    () => new Map<string, Employee>([[employee.id, employee]]),
    [employee]
  );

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

  const sessions = useMemo(() => {
    const raw = buildWorkSessions(myLogs, empMap, nowMs, latePenaltyConfig);
    return raw.map((sess) => ({
      ...sess,
      isOfflinePending:
        (sess.inLogId ? offlineLogIds.has(sess.inLogId) : false) ||
        (sess.outLogId ? offlineLogIds.has(sess.outLogId) : false),
    }));
  }, [myLogs, empMap, nowMs, offlineLogIds, latePenaltyConfig]);

  const summary = useMemo(
    () =>
      computeEmployeeSummary(
        employee,
        myLogs,
        leaves,
        monthBounds.start,
        monthBounds.end,
        latePenaltyConfig,
        company
      ),
    [employee, myLogs, leaves, monthBounds, latePenaltyConfig, company]
  );

  const pendingOvertimeHours = useMemo(
    () =>
      computePendingOvertimeHours(
        employee,
        sessions,
        monthBounds.start,
        monthBounds.end
      ),
    [employee, sessions, monthBounds]
  );

  const myLeaves = useMemo(
    () =>
      leaves
        .filter((l) => l.employeeId === employee.id)
        .sort((a, b) => b.startDate.localeCompare(a.startDate)),
    [leaves, employee.id]
  );

  const autoRolByDate = useMemo(
    () =>
      computeAutoRolByDateForEmployee(
        employee,
        sessions,
        myLeaves.filter((l) => l.status === 'approved'),
        todayIso,
        company
      ),
    [employee, sessions, myLeaves, todayIso, company]
  );

  const firstSessionIdByDate = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of sessions) {
      if (!map.has(s.date)) {
        map.set(s.date, s.id);
      }
    }
    return map;
  }, [sessions]);

  const weekDays = useMemo(() => {
    const base = new Date();
    base.setHours(0, 0, 0, 0);
    const dayOfWeek = base.getDay();
    const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const monday = new Date(base);
    monday.setDate(base.getDate() + mondayOffset);

    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(monday);
      d.setDate(monday.getDate() + i);
      const iso = formatIsoDate(d);
      const daySessions = sessions.filter((s) => s.date === iso);
      const dayMinutes = daySessions.reduce((acc, s) => acc + s.workedMinutes, 0);
      const dayLeaves = myLeaves.filter(
        (lv) => lv.status === 'approved' && lv.startDate <= iso && lv.endDate >= iso
      );
      const companyClosure = getCompanyClosureForWeekday(company, d.getDay());
      const hasApprovedRiposo = dayLeaves.some((lv) => lv.type === 'riposo');
      const restMarker: 'R' | 'R ½' | null =
        hasApprovedRiposo || companyClosure === 'full'
          ? 'R'
          : companyClosure === 'half'
            ? 'R ½'
            : null;
      return {
        iso,
        shortDay: WEEKDAY_SHORT[d.getDay()],
        dayNum: d.getDate(),
        isToday: iso === todayIso,
        sessionsCount: daySessions.length,
        dayMinutes,
        hasLeave: dayLeaves.length > 0,
        restMarker,
      };
    });
  }, [sessions, myLeaves, todayIso, company]);

  const selectedDaySessions = useMemo(
    () => sessions.filter((s) => s.date === selectedDayIso),
    [sessions, selectedDayIso]
  );

  const selectedDayLeaves = useMemo(
    () =>
      myLeaves.filter(
        (lv) => lv.status === 'approved' && lv.startDate <= selectedDayIso && lv.endDate >= selectedDayIso
      ),
    [myLeaves, selectedDayIso]
  );

  const selectedDayCompanyClosure = useMemo(() => {
    const parsed = new Date(`${selectedDayIso}T00:00:00`);
    if (Number.isNaN(parsed.getTime())) return null;
    return getCompanyClosureForWeekday(company, parsed.getDay());
  }, [company, selectedDayIso]);

  const selectedDayAutoRolHours = autoRolByDate.get(selectedDayIso) ?? 0;

  const sessionByLogId = useMemo(() => {
    const map = new Map<
      string,
      { status: ValidationStatus; reasons: string[] }
    >();
    for (const s of sessions) {
      if (s.inLogId) {
        map.set(s.inLogId, { status: s.validationStatus, reasons: s.anomalyReasons });
      }
      if (s.outLogId) {
        map.set(s.outLogId, { status: s.validationStatus, reasons: s.anomalyReasons });
      }
    }
    return map;
  }, [sessions]);

  const dailyStandardHours = useMemo(
    () => employee.weeklyHours / Math.max(1, employee.workDaysPerWeek),
    [employee.weeklyHours, employee.workDaysPerWeek]
  );

  const selectedDayClosedMinutes = useMemo(
    () =>
      selectedDaySessions
        .filter((s) => !s.isOpen)
        .reduce((acc, s) => acc + s.workedMinutes, 0),
    [selectedDaySessions]
  );

  const selectedDayOvertimeMinutes = useMemo(() => {
    const stdMin = Math.round(dailyStandardHours * 60);
    if (stdMin <= 0) return 0;
    return Math.max(0, selectedDayClosedMinutes - stdMin);
  }, [selectedDayClosedMinutes, dailyStandardHours]);

  const isRiposoType = leaveType === 'riposo';
  const isHourlyPermitMode =
    leaveType === 'permesso' && leavePermitMode === 'hours_only';
  const isVacationLocked =
    leaveType === 'ferie' && leaveVacationMode === 'days_to_hours';

  const effectiveEndDateForCalc = isHourlyPermitMode ? startDate : endDate;

  const leaveBreakdown = useMemo(
    () =>
      computeLeavePeriodBreakdown(
        startDate,
        effectiveEndDateForCalc,
        dailyStandardHours,
        company,
        leaveAutoExcludeRest
      ),
    [
      startDate,
      effectiveEndDateForCalc,
      dailyStandardHours,
      company,
      leaveAutoExcludeRest,
    ]
  );

  const snapPermitHours = (val: number): number => {
    if (!Number.isFinite(val) || val <= 0) return 0;
    const rounded = Math.round(val / leavePermitStep) * leavePermitStep;
    return Number(Math.max(leavePermitStep, rounded).toFixed(2));
  };

  const calcPermitHoursFromRange = (
    fromStr: string,
    toStr: string
  ): number | null => {
    if (
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(fromStr) ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(toStr)
    ) {
      return null;
    }
    const [fh, fm] = fromStr.split(':').map(Number);
    const [th, tm] = toStr.split(':').map(Number);
    const diffMin = th * 60 + tm - (fh * 60 + fm);
    if (diffMin <= 0) return null;
    return snapPermitHours(diffMin / 60);
  };

  const handleLeaveTypeChange = (nextType: LeaveType) => {
    setLeaveType(nextType);
    setLeaveFormError(null);
    setPermitTimeFrom('');
    setPermitTimeTo('');

    if (nextType === 'riposo') {
      const normalizedEnd = endDate < startDate ? startDate : endDate;
      setEndDate(normalizedEnd);
      setHours('0');
      return;
    }

    if (nextType === 'permesso' && leavePermitMode === 'hours_only') {
      setEndDate(startDate);
      setHours(String(snapPermitHours(Math.min(4, dailyStandardHours))));
      return;
    }

    const normalizedEnd = endDate < startDate ? startDate : endDate;
    setEndDate(normalizedEnd);
    const nextBreakdown = computeLeavePeriodBreakdown(
      startDate,
      normalizedEnd,
      dailyStandardHours,
      company,
      leaveAutoExcludeRest
    );
    setHours(String(nextBreakdown.computedHours));
  };

  const handleDateChange = (nextStart: string, nextEnd: string) => {
    setLeaveFormError(null);
    if (isHourlyPermitMode) {
      setStartDate(nextStart);
      setEndDate(nextStart);
      return;
    }
    const normalizedEnd = nextEnd < nextStart ? nextStart : nextEnd;
    setStartDate(nextStart);
    setEndDate(normalizedEnd);
    if (isRiposoType) {
      setHours('0');
      return;
    }
    const nextBreakdown = computeLeavePeriodBreakdown(
      nextStart,
      normalizedEnd,
      dailyStandardHours,
      company,
      leaveAutoExcludeRest
    );
    setHours(String(nextBreakdown.computedHours));
  };

  const handleManualSyncQueue = async () => {
    setSyncingQueue(true);
    try {
      await syncServerTime();
      const res = await syncOfflineQueue({
        uid: employee.uid,
        employeeId: employee.id,
      });
      setPendingQueue(getOfflineQueue().filter((q) => q.employeeId === employee.id));
      if (res.syncedCount > 0) {
        setFeedback({
          kind: 'success',
          text: `${res.syncedCount} timbratur${
            res.syncedCount === 1 ? 'a sincronizzata' : 'e sincronizzate'
          } con successo.`,
        });
      } else if (res.failedMessage) {
        setFeedback({
          kind: 'error',
          text: `Sincronizzazione non completata: ${res.failedMessage}`,
        });
      } else if (!navigator.onLine) {
        setFeedback({
          kind: 'error',
          text: 'Dispositivo ancora offline: la sincronizzazione partirà automaticamente al ripristino della rete.',
        });
      } else {
        setFeedback({
          kind: 'error',
          text: 'Nessuna timbratura sincronizzabile trovata nella coda locale.',
        });
      }
    } finally {
      setSyncingQueue(false);
    }
  };

  const handleScanSuccess = async (punch: VerifiedPunchPayload) => {
    const punchMs = punch.anchoredClock.anchoredNowMs;
    if (lastLog && Math.abs(punchMs - lastLog.timestampMs) < 30000) {
      throw new Error(
        'Hai già effettuato una timbratura negli ultimi 30 secondi. Attendi un istante prima di riprovare.'
      );
    }

    const clockAnomalyReasons = punch.anchoredClock.clockTampered
      ? [
          punch.anchoredClock.clockAnomalyReason ||
            'Anomalia orologio del dispositivo rispetto all’ora server.',
        ]
      : [];

    const offlineRecord: OfflinePunchRecord = {
      id: `punch_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      ...(employee.companyId ? { companyId: employee.companyId } : {}),
      employeeId: employee.id,
      uid: employee.uid,
      employeeName: `${employee.firstName} ${employee.lastName}`.trim(),
      badgeCode: employee.badgeCode,
      department: employee.department,
      type: nextPunchType,
      date: formatIsoDate(new Date(punchMs)),
      timestampMs: punchMs,
      rawDeviceTimestampMs: punch.anchoredClock.rawDeviceNowMs,
      anchoredServerOffsetMs: punch.anchoredClock.offsetMs,
      lastKnownServerTimeMs: punch.anchoredClock.lastServerTimeMs,
      terminalId: punch.terminal.id,
      terminalName: punch.terminal.name,
      source: punch.source,
      note: punch.note.slice(0, 200),
      totpCode: punch.totpCode,
      totpSeed: punch.totpSeed,
      totpVerifiedLocally: punch.totpRequired,
      totpRequired: punch.totpRequired,
      totpStep: punch.totpStep,
      geoStatus: punch.geo.geoStatus,
      latitude: punch.geo.latitude,
      longitude: punch.geo.longitude,
      distanceMeters: punch.geo.distanceMeters,
      isMockGps: punch.isMockGps,
      clockTamperedLocally: punch.anchoredClock.clockTampered,
      anomalyReasons: clockAnomalyReasons,
      syncStatus: 'pending_sync',
      createdAtIso: new Date(punchMs).toISOString(),
    };

    const queueOfflineFallback = (reasonText: string) => {
      enqueueOfflinePunch(offlineRecord);
      setPendingQueue(getOfflineQueue().filter((q) => q.employeeId === employee.id));
      setScannerOpen(false);
      setFeedback({
        kind: 'success',
        text: `${
          nextPunchType === 'IN' ? 'Entrata' : 'Uscita'
        } salvata offline (${formatTimeIT(punchMs)}) — in attesa di sincronizzazione (${reasonText}).`,
      });
    };

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      queueOfflineFallback('rete assente');
      return;
    }

    const backendCheck = await validatePunchesWithBackend([
      {
        id: offlineRecord.id,
        employeeId: offlineRecord.employeeId,
        terminalId: offlineRecord.terminalId,
        timestampMs: offlineRecord.timestampMs,
        rawDeviceTimestampMs: offlineRecord.rawDeviceTimestampMs,
        anchoredServerOffsetMs: offlineRecord.anchoredServerOffsetMs,
        lastKnownServerTimeMs: offlineRecord.lastKnownServerTimeMs,
        totpCode: offlineRecord.totpCode,
        totpSeed: offlineRecord.totpSeed,
        totpVerifiedLocally: offlineRecord.totpVerifiedLocally,
        totpRequired: punch.totpRequired,
        isMockGps: offlineRecord.isMockGps,
        clockTamperedLocally: offlineRecord.clockTamperedLocally,
      },
    ]);

    const serverResult = backendCheck.reachable ? backendCheck.results[0] : undefined;
    if (serverResult?.blocked) {
      throw new Error(
        serverResult.anomalyReasons.join(' · ') ||
          'Timbratura bloccata dalla verifica server.'
      );
    }

    if (!backendCheck.reachable && punch.isMockGps) {
      throw new Error('Rilevato GPS simulato / mock location. Timbratura bloccata.');
    }

    const localExtraAnomalies: string[] = [];
    if (!backendCheck.reachable && punchMs > Date.now() + 120_000) {
      localExtraAnomalies.push('Timestamp locale nel futuro rispetto all’ora attuale.');
    }

    const mergedAnomalies = Array.from(
      new Set([
        ...clockAnomalyReasons,
        ...(serverResult?.anomalyReasons || []),
        ...localExtraAnomalies,
      ])
    );
    const finalStatus: ValidationStatus =
      mergedAnomalies.length > 0 || serverResult?.validationStatus === 'anomalous'
        ? 'anomalous'
        : 'valid';

    const basePayload = {
      employeeId: employee.id,
      uid: employee.uid,
      employeeName: `${employee.firstName} ${employee.lastName}`.trim(),
      badgeCode: employee.badgeCode,
      department: employee.department,
      type: nextPunchType,
      date: formatIsoDate(new Date(punchMs)),
      timestampMs: punchMs,
      terminalId: punch.terminal.id,
      terminalName: punch.terminal.name,
      ...(employee.companyId ? { companyId: employee.companyId } : {}),
      source: punch.source,
      note: punch.note.slice(0, 200),
      geoStatus: punch.geo.geoStatus,
      ...(typeof punch.geo.latitude === 'number'
        ? { latitude: punch.geo.latitude }
        : {}),
      ...(typeof punch.geo.longitude === 'number'
        ? { longitude: punch.geo.longitude }
        : {}),
      ...(typeof punch.geo.distanceMeters === 'number'
        ? { distanceMeters: punch.geo.distanceMeters }
        : {}),
      createdAt: serverTimestamp(),
    };

    const safeOffsetMs = Math.max(
      -86_400_000,
      Math.min(86_400_000, Math.round(punch.anchoredClock.offsetMs || 0))
    );

    const extendedPayload = {
      ...basePayload,
      totpVerified: Boolean(
        backendCheck.reachable ? (serverResult?.totpVerified ?? false) : punch.totpRequired
      ),
      offlineSynced: false,
      validationStatus: finalStatus,
      ...(mergedAnomalies.length > 0
        ? { anomalyReason: mergedAnomalies.join(' · ').slice(0, 300) }
        : {}),
      clockOffsetMs: safeOffsetMs,
    };

    const isNetworkErrMsg = (msg: string) => {
      const lower = msg.toLowerCase();
      return (
        lower.includes('offline') ||
        lower.includes('network') ||
        lower.includes('unavailable') ||
        lower.includes('timeout')
      );
    };

    try {
      try {
        await addDoc(collection(db, 'attendanceLogs'), extendedPayload);
      } catch (primaryErr) {
        const msg =
          primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
        if (
          msg.toLowerCase().includes('permission') ||
          msg.toLowerCase().includes('insufficient')
        ) {
          const fallbackNote = [
            punch.note.trim(),
            mergedAnomalies.length > 0
              ? `[Anomalia: ${mergedAnomalies[0]}]`
              : punch.totpRequired
                ? '[TOTP 6 cifre OK]'
                : '[QR + GPS OK]',
          ]
            .filter(Boolean)
            .join(' ')
            .slice(0, 200);
          try {
            await addDoc(collection(db, 'attendanceLogs'), {
              ...basePayload,
              note: fallbackNote,
            });
          } catch (fallbackErr) {
            const fbMsg =
              fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr);
            if (isNetworkErrMsg(fbMsg)) {
              queueOfflineFallback('connessione instabile');
              return;
            }
            throw fallbackErr;
          }
        } else if (isNetworkErrMsg(msg)) {
          queueOfflineFallback('connessione instabile');
          return;
        } else {
          throw primaryErr;
        }
      }

      setScannerOpen(false);
      const totpSuffix = punch.totpRequired ? ' · Codice 6 cifre verificato.' : ' · Timbratura QR confermata.';
      setFeedback({
        kind: finalStatus === 'anomalous' ? 'error' : 'success',
        text:
          finalStatus === 'anomalous'
            ? `${
                nextPunchType === 'IN' ? 'Entrata' : 'Uscita'
              } registrata alle ${formatTimeIT(punchMs)} con segnalazione anomalia: ${mergedAnomalies.join(
                ' · '
              )}`
            : nextPunchType === 'IN'
              ? `Entrata registrata alle ${formatTimeIT(punchMs)} presso ${
                  punch.terminal.name
                }${
                  typeof punch.geo.distanceMeters === 'number'
                    ? ` (${punch.geo.distanceMeters} m)`
                    : ''
                }${totpSuffix}`
              : `Uscita registrata alle ${formatTimeIT(punchMs)} presso ${
                  punch.terminal.name
                }${
                  typeof punch.geo.distanceMeters === 'number'
                    ? ` (${punch.geo.distanceMeters} m)`
                    : ''
                }${totpSuffix}`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'attendanceLogs');
    }
  };

  const handleLeaveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!leaveRequestsEnabled || submittingLeave) return;
    setLeaveFormError(null);
    const submitEndDate = isHourlyPermitMode ? startDate : endDate;
    const numHours = isRiposoType ? 0 : Number(hours);
    if (!isRiposoType && (!Number.isFinite(numHours) || numHours <= 0 || numHours > 2000)) {
      const msg = 'Inserisci un numero di ore valido maggiore di 0.';
      setLeaveFormError(msg);
      setFeedback({
        kind: 'error',
        text: msg,
      });
      return;
    }
    if (isHourlyPermitMode && numHours > 24) {
      const msg =
        'Per i permessi / ROL orari puoi inserire al massimo 24 ore nella giornata selezionata.';
      setLeaveFormError(msg);
      setFeedback({
        kind: 'error',
        text: msg,
      });
      return;
    }
    if (
      leaveType === 'permesso' &&
      Math.abs(Math.round(numHours / leavePermitStep) * leavePermitStep - numHours) >
        0.01
    ) {
      const msg = `Le ore di permesso devono seguire lo scatto minimo aziendale di ${leavePermitStep} h.`;
      setLeaveFormError(msg);
      setFeedback({
        kind: 'error',
        text: msg,
      });
      return;
    }
    if (!isHourlyPermitMode && submitEndDate < startDate) {
      const msg = 'La data di fine non può precedere la data di inizio.';
      setLeaveFormError(msg);
      setFeedback({
        kind: 'error',
        text: msg,
      });
      return;
    }

    setSubmittingLeave(true);
    setFeedback(null);
    try {
      const timeRangeSuffix =
        isHourlyPermitMode &&
        /^([01]\d|2[0-3]):[0-5]\d$/.test(permitTimeFrom) &&
        /^([01]\d|2[0-3]):[0-5]\d$/.test(permitTimeTo)
          ? `Fascia ${permitTimeFrom}-${permitTimeTo}`
          : '';
      const combinedNotes = [notes.trim(), timeRangeSuffix]
        .filter(Boolean)
        .join(' · ')
        .slice(0, 300);

      const baseLeavePayload = {
        employeeId: employee.id,
        uid: employee.uid,
        employeeName: `${employee.firstName} ${employee.lastName}`.trim(),
        department: employee.department,
        type: leaveType,
        startDate,
        endDate: submitEndDate,
        hours: Number(numHours.toFixed(2)),
        status: 'pending' as const,
        protocolCode: protocolCode.trim().slice(0, 80),
        notes: combinedNotes,
        reviewedBy: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      const validCompanyId =
        employee.companyId && /^[a-zA-Z0-9_\-]+$/.test(employee.companyId)
          ? employee.companyId
          : undefined;

      try {
        await addDoc(collection(db, 'leaveRequests'), {
          ...baseLeavePayload,
          ...(validCompanyId ? { companyId: validCompanyId } : {}),
        });
      } catch (primaryErr) {
        const msg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
        if (
          validCompanyId &&
          (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('insufficient'))
        ) {
          await addDoc(collection(db, 'leaveRequests'), baseLeavePayload);
        } else {
          throw primaryErr;
        }
      }

      const submittedLabel = leaveTypeLabel(leaveType);
      const periodLabel =
        startDate === submitEndDate
          ? formatDateIT(startDate)
          : `${formatDateIT(startDate)} → ${formatDateIT(submitEndDate)}`;

      setProtocolCode('');
      setNotes('');
      setPermitTimeFrom('');
      setPermitTimeTo('');
      setLeaveFormError(null);
      setFeedback({
        kind: 'success',
        text: `Richiesta inviata, in attesa di conferma da parte dell’azienda (${submittedLabel} · ${periodLabel} · ${Number(
          numHours.toFixed(2)
        )} h).`,
      });
      setActiveTab('home');
      if (typeof window !== 'undefined') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'leaveRequests');
    } finally {
      setSubmittingLeave(false);
    }
  };

  const handleEnableBiometrics = async () => {
    setBioBusy(true);
    setBioMessage(null);
    try {
      await enrollBiometricLock({
        uid: employee.uid,
        email: employee.email,
        displayName: `${employee.firstName} ${employee.lastName}`.trim(),
      });
      setBioEnrolledForMe(true);
      onBiometricChange?.(true);
      setBioMessage({
        kind: 'success',
        text: 'Face ID / Impronta attivati su questo dispositivo. Alla prossima apertura potrai sbloccare l’app con la biometria.',
      });
    } catch (err) {
      setBioMessage({
        kind: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Impossibile attivare Face ID / Impronta.',
      });
    } finally {
      setBioBusy(false);
    }
  };

  const handleDisableBiometrics = () => {
    clearBiometricEnrollment();
    setBioEnrolledForMe(false);
    onBiometricChange?.(false);
    setBioMessage({
      kind: 'success',
      text: 'Sblocco biometrico rimosso da questo dispositivo.',
    });
  };

  const activeShiftMinutes =
    isClockedIn && lastLog
      ? Math.max(0, Math.round((nowMs - lastLog.timestampMs) / 60000))
      : 0;

  const workedProgressPct =
    summary.expectedPeriodHours > 0
      ? (summary.workedHours / summary.expectedPeriodHours) * 100
      : 0;
  const annualVacationHours =
    employee.annualVacationDays * summary.dailyStandardHours;
  const vacationProgressPct =
    annualVacationHours > 0
      ? (summary.vacationBalanceHours / annualVacationHours) * 100
      : 0;
  const permitProgressPct =
    employee.annualPermitHours > 0
      ? (summary.permitBalanceHours / employee.annualPermitHours) * 100
      : 0;

  const initials =
    `${employee.firstName.charAt(0)}${employee.lastName.charAt(0)}`.toUpperCase();

  return (
    <div className="flex-1 min-w-0 max-w-full overflow-x-clip pb-24 md:pb-10">
      <div className="max-w-6xl mx-auto px-3 sm:px-6 px-safe pt-4 sm:pt-6 space-y-4 sm:space-y-6 min-w-0">
        {/* Desktop App Navigation Toolbar */}
        <div className="hidden md:flex items-center justify-between gap-4">
          <div className="inline-flex items-center gap-1 p-1 bg-[#ECECE9] dark:bg-[#26221E] rounded-xl">
            <button
              type="button"
              onClick={() => setActiveTab('home')}
              className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'home'
                  ? 'bg-white dark:bg-[#1D1A17] text-[#2D251F] dark:text-[#F5F3EE] shadow-xs'
                  : 'text-[#6B635B] dark:text-[#B8B0A6] hover:text-[#2D251F] dark:hover:text-[#F5F3EE]'
              }`}
            >
              <Home className="w-3.5 h-3.5" />
              Oggi
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('history')}
              className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'history'
                  ? 'bg-white dark:bg-[#1D1A17] text-[#2D251F] dark:text-[#F5F3EE] shadow-xs'
                  : 'text-[#6B635B] dark:text-[#B8B0A6] hover:text-[#2D251F] dark:hover:text-[#F5F3EE]'
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              Timbrature
            </button>
            {leaveRequestsEnabled && (
              <button
                type="button"
                onClick={() => setActiveTab('requests')}
                className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === 'requests'
                    ? 'bg-white dark:bg-[#1D1A17] text-[#2D251F] dark:text-[#F5F3EE] shadow-xs'
                    : 'text-[#6B635B] dark:text-[#B8B0A6] hover:text-[#2D251F] dark:hover:text-[#F5F3EE]'
                }`}
              >
                <CalendarPlus className="w-3.5 h-3.5" />
                Ferie &amp; Permessi
              </button>
            )}
          </div>

          <div className="text-xs text-[#6B635B] dark:text-[#B8B0A6] flex items-center gap-2">
            <span>{company.companyName}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              Matricola {employee.badgeCode}
            </span>
            <button
              type="button"
              onClick={() => {
                if (typeof window !== 'undefined') {
                  window.location.reload();
                }
              }}
              title="Aggiorna dati e connessione (senza uscire dall'account)"
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-[#ECECE9] dark:bg-[#26221E] hover:bg-[#2D251F] hover:text-white dark:hover:bg-[#3A322B] text-[#2D251F] dark:text-[#F5F3EE] rounded-lg transition-colors ml-1"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Aggiorna</span>
            </button>
          </div>
        </div>

        {/* Offline / Pending Sync Banner */}
        {(pendingQueue.length > 0 || !isOnline) && (
          <div className="px-4 py-3 rounded-2xl border bg-[#E6A100]/15 border-[#E6A100]/50 text-[#5C4100] dark:text-[#F8D477] text-xs sm:text-sm flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0 flex-1">
              {isOnline ? (
                <CloudOff className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <WifiOff className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <div className="space-y-1 min-w-0">
                <span>
                  {pendingQueue.length > 0 ? (
                    <>
                      <strong>
                        {pendingQueue.length} timbratur
                        {pendingQueue.length === 1 ? 'a' : 'e'} in attesa di sincronizzazione
                      </strong>{' '}
                      con il timestamp originale (
                      {pendingQueue
                        .map((p) => `${p.type === 'IN' ? 'Entrata' : 'Uscita'} ${formatTimeIT(p.timestampMs)}`)
                        .join(', ')}
                      ).
                    </>
                  ) : (
                    'Modalità offline attiva: le nuove timbrature verranno salvate localmente e sincronizzate al ripristino della rete.'
                  )}
                </span>
                {pendingQueue.some((p) => p.syncErrorMessage) && (
                  <div className="text-[11px] font-medium text-[#9E261E] dark:text-[#FFB4AC]">
                    Motivo mancato invio:{' '}
                    {pendingQueue
                      .map((p) => p.syncErrorMessage)
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                )}
              </div>
            </div>
            {pendingQueue.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {isOnline && (
                  <button
                    type="button"
                    disabled={syncingQueue}
                    onClick={() => void handleManualSyncQueue()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#2D251F] dark:bg-[#D63F34] rounded-xl hover:opacity-90 disabled:opacity-50 shrink-0"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${syncingQueue ? 'animate-spin' : ''}`}
                    />
                    {syncingQueue ? 'Sincronizzazione...' : 'Sincronizza ora'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    for (const item of pendingQueue) {
                      removeOfflinePunch(item.id);
                    }
                    setPendingQueue(
                      getOfflineQueue().filter((q) => q.employeeId === employee.id)
                    );
                    setFeedback({
                      kind: 'success',
                      text: 'Timbratura in attesa rimossa dalla memoria del dispositivo.',
                    });
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-[#9E261E] dark:text-[#FFB4AC] border border-[#D63F34]/40 rounded-xl hover:bg-[#D63F34]/10 shrink-0"
                  title="Annulla o rimuovi le timbrature in attesa salvate nella memoria locale di questo telefono"
                >
                  Rimuovi dalla coda
                </button>
              </div>
            )}
          </div>
        )}

        {/* Feedback Banner */}
        {feedback && (
          <div
            role="status"
            className={`px-4 py-3 rounded-2xl border text-sm flex items-center justify-between gap-3 ${
              feedback.kind === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-950 dark:text-emerald-200'
                : 'bg-[#D63F34]/10 border-[#D63F34]/30 text-[#9E261E] dark:text-[#FFB4AC]'
            }`}
          >
            <div className="flex items-center gap-2.5">
              {feedback.kind === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
              ) : (
                <XCircle className="w-4 h-4 text-[#D63F34] shrink-0" />
              )}
              <span>{feedback.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="text-xs font-semibold underline shrink-0 min-h-[36px] px-2"
            >
              Chiudi
            </button>
          </div>
        )}

        {/* TAB 1: OGGI (HOME) */}
        {activeTab === 'home' && (
          <div className="space-y-4 sm:space-y-6 min-w-0">
            {/* Hero Clock & Action Card */}
            <section className="relative overflow-hidden bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl p-4 sm:p-7 flex flex-col lg:flex-row lg:items-center justify-between gap-4 sm:gap-6">
              {/* Subtle geometric accent block */}
              <div
                className="hidden sm:block absolute top-0 right-0 w-24 h-24 pointer-events-none opacity-90"
                aria-hidden="true"
              >
                <svg viewBox="0 0 96 96" className="w-full h-full" fill="none">
                  <path d="M48 0H96V48C69.49 48 48 26.51 48 0Z" fill="#E6A100" />
                  <path d="M48 48H96V96C69.49 96 48 74.51 48 48Z" fill="#D63F34" />
                  <circle cx="78" cy="78" r="7" fill="#FFFFFF" />
                </svg>
              </div>

              <div className="space-y-2.5 sm:space-y-3 min-w-0 relative z-10 sm:pr-12 lg:pr-0">
                <div className="text-xs text-[#6B635B] dark:text-[#B8B0A6] flex flex-wrap items-center gap-x-2 gap-y-0.5 capitalize">
                  <span>{formatLongDateIT(nowDate)}</span>
                  <span aria-hidden="true">·</span>
                  <span className="break-words">{company.companyName}</span>
                  <span aria-hidden="true">·</span>
                  <span className="break-words">{employee.department}</span>
                </div>

                <div className="flex flex-wrap items-baseline gap-x-3 sm:gap-x-4 gap-y-1">
                  <h1 className="text-xl sm:text-3xl font-bold text-[#2D251F] dark:text-[#F5F3EE] tracking-tight break-words">
                    {getItalianGreeting(nowDate.getHours())}, {employee.firstName}
                  </h1>
                  <LiveClock />
                </div>

                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs sm:text-sm">
                  {isClockedIn && lastLog ? (
                    <>
                      <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-400">
                        <LogIn className="w-4 h-4 shrink-0" />
                        In servizio dalle {formatTimeIT(lastLog.timestampMs)}
                      </span>
                      <span className="text-[#D4CFC7] dark:text-[#4A433C]" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-mono text-[#2D251F] dark:text-[#F5F3EE] tabular-nums">
                        Turno attuale: {formatMinutesAsHHMM(activeShiftMinutes)}
                      </span>
                      <span className="text-[#D4CFC7] dark:text-[#4A433C]" aria-hidden="true">
                        ·
                      </span>
                      <span className="text-[#6B635B] dark:text-[#B8B0A6] inline-flex items-center gap-1 min-w-0">
                        <MapPin className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{lastLog.terminalName}</span>
                      </span>
                    </>
                  ) : (
                    <span className="inline-flex items-start sm:items-center gap-1.5 font-medium text-[#6B635B] dark:text-[#B8B0A6]">
                      <LogOut className="w-4 h-4 text-[#6B635B] dark:text-[#B8B0A6] shrink-0 mt-0.5 sm:mt-0" />
                      <span>
                        Fuori servizio
                        {lastLog
                          ? ` · Ultima timbratura ${formatDateIT(lastLog.date)} alle ${formatTimeIT(lastLog.timestampMs)}`
                          : ' · Nessuna timbratura registrata'}
                      </span>
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 sm:gap-3 shrink-0 relative z-10 lg:pr-16">
                <button
                  type="button"
                  onClick={() => setScannerOpen(true)}
                  className={`min-h-[48px] sm:min-h-[50px] inline-flex items-center justify-center gap-2.5 px-4 sm:px-6 py-3 text-sm font-semibold rounded-xl transition-colors whitespace-nowrap shrink-0 active:scale-[0.99] ${
                    isClockedIn
                      ? 'bg-[#2D251F] dark:bg-[#3A322B] text-white hover:bg-[#1F1915]'
                      : 'bg-[#D63F34] text-white hover:bg-[#BC3329]'
                  }`}
                >
                  <QrCode className="w-5 h-5 shrink-0" />
                  {isClockedIn ? 'Scansiona QR Uscita' : 'Scansiona QR Entrata'}
                </button>
                {leaveRequestsEnabled && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('requests')}
                    className="min-h-[46px] sm:min-h-[50px] inline-flex items-center justify-center gap-2 px-4 py-3 text-sm font-semibold text-[#2D251F] bg-[#E6A100] rounded-xl hover:bg-[#CF8E00] transition-colors whitespace-nowrap shrink-0"
                  >
                    <CalendarPlus className="w-4 h-4 shrink-0" />
                    Richiedi assenza
                  </button>
                )}
              </div>
            </section>

            {company?.dynamicQrReaderEnabled && (
              <section className="bg-gradient-to-br from-indigo-950/90 to-slate-900 border border-indigo-500/30 rounded-2xl p-4 sm:p-6 text-white space-y-4 shadow-lg">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-indigo-500/20 text-indigo-400 flex items-center justify-center shrink-0">
                      <QrCode className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold tracking-tight">
                        QR Dinamico Personale (Anti-Clonazione)
                      </h3>
                      <p className="text-xs text-indigo-200/80">
                        Codice rotativo personale per lettore di sede (si aggiorna automaticamente ogni 30s).
                      </p>
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-indigo-300 bg-indigo-500/20 border border-indigo-500/30 rounded-full shrink-0">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                    Attivo
                  </span>
                </div>

                <div className="bg-white/10 border border-indigo-400/20 rounded-xl p-3.5 sm:p-4 flex flex-col sm:flex-row items-center justify-between gap-4">
                  <div className="space-y-1 text-center sm:text-left min-w-0 max-w-full">
                    <div className="text-xs text-indigo-200">Il tuo token rotativo badge:</div>
                    <div className="text-base sm:text-lg font-mono font-bold tracking-widest text-indigo-300 break-all">
                      {employee.badgeCode}-{Math.floor(Date.now() / 30000).toString(36).toUpperCase()}
                    </div>
                    <div className="text-[11px] text-indigo-200/70">
                      Mostra questo codice o inquadralo sul lettore della sede aziendale.
                    </div>
                  </div>
                  <div className="bg-white p-3 rounded-xl shadow-inner text-slate-900 text-center font-mono text-xs font-bold shrink-0">
                    [QR DINAMICO]
                  </div>
                </div>
              </section>
            )}

            {/* Metric Strip with Bauhaus Progress Rings */}
            <section className="grid grid-cols-1 min-[360px]:grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
              <div className="bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl p-3.5 sm:p-5 flex items-center justify-between gap-2 sm:gap-3 min-w-0 overflow-hidden">
                <div className="space-y-0.5 sm:space-y-1 min-w-0">
                  <div className="text-[11px] sm:text-xs font-medium text-[#6B635B] dark:text-[#B8B0A6] truncate">
                    Ore Lavorate (Mese)
                  </div>
                  <div className="text-lg sm:text-2xl font-bold text-[#2D251F] dark:text-[#F5F3EE] font-mono tabular-nums truncate">
                    {formatHours(summary.workedHours)} h
                  </div>
                  <div className="text-[11px] sm:text-xs text-[#6B635B] dark:text-[#B8B0A6] tabular-nums truncate">
                    Target {formatHours(summary.expectedPeriodHours)} h · Str.{' '}
                    {formatHours(summary.overtimeHours)} h
                  </div>
                  {pendingOvertimeHours > 0 && (
                    <div className="text-[10px] sm:text-[11px] font-medium text-amber-700 dark:text-amber-400 truncate">
                      +{formatHours(pendingOvertimeHours)} h str. in attesa ok
                    </div>
                  )}
                </div>
                <ProgressRing
                  percent={workedProgressPct}
                  strokeColor="#D63F34"
                />
              </div>

              <div className="bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl p-3.5 sm:p-5 flex items-center justify-between gap-2 sm:gap-3 min-w-0 overflow-hidden">
                <div className="space-y-0.5 sm:space-y-1 min-w-0">
                  <div className="text-[11px] sm:text-xs font-medium text-[#6B635B] dark:text-[#B8B0A6] truncate">
                    Saldo Ferie
                  </div>
                  <div className="text-lg sm:text-2xl font-bold text-[#2D251F] dark:text-[#F5F3EE] font-mono tabular-nums truncate">
                    {formatHours(summary.vacationBalanceHours)} h
                  </div>
                  <div className="text-[11px] sm:text-xs text-[#6B635B] dark:text-[#B8B0A6] tabular-nums truncate">
                    {summary.vacationBalanceDays.toFixed(1).replace('.', ',')} gg
                    disponibili
                  </div>
                </div>
                <ProgressRing
                  percent={vacationProgressPct}
                  strokeColor="#E6A100"
                />
              </div>

              <div className="bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl p-3.5 sm:p-5 flex items-center justify-between gap-2 sm:gap-3 min-w-0 overflow-hidden">
                <div className="space-y-0.5 sm:space-y-1 min-w-0">
                  <div className="text-[11px] sm:text-xs font-medium text-[#6B635B] dark:text-[#B8B0A6] truncate">
                    Permessi / ROL
                  </div>
                  <div className="text-lg sm:text-2xl font-bold text-[#2D251F] dark:text-[#F5F3EE] font-mono tabular-nums truncate">
                    {formatHours(summary.permitBalanceHours)} h
                  </div>
                  <div className="text-[11px] sm:text-xs text-[#6B635B] dark:text-[#B8B0A6] tabular-nums truncate">
                    Goduti {formatHours(summary.permitTakenHours)} h
                  </div>
                </div>
                <ProgressRing
                  percent={permitProgressPct}
                  strokeColor="#2D251F"
                />
              </div>

              <div className="bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl p-3.5 sm:p-5 flex items-center justify-between gap-2 sm:gap-3 min-w-0 overflow-hidden">
                <div className="space-y-0.5 sm:space-y-1 min-w-0">
                  <div className="text-[11px] sm:text-xs font-medium text-[#6B635B] dark:text-[#B8B0A6] truncate">
                    Assenze Mese
                  </div>
                  <div className="text-lg sm:text-2xl font-bold text-[#2D251F] dark:text-[#F5F3EE] font-mono tabular-nums truncate">
                    {formatHours(summary.sickHours + summary.injuryHours)} h
                  </div>
                  <div className="text-[11px] sm:text-xs text-[#6B635B] dark:text-[#B8B0A6] tabular-nums truncate">
                    Mal. {formatHours(summary.sickHours)} h · Inf.{' '}
                    {formatHours(summary.injuryHours)} h
                  </div>
                </div>
                <CalendarDays className="w-5 h-5 sm:w-6 sm:h-6 text-[#D4CFC7] dark:text-[#4A433C] shrink-0" />
              </div>
            </section>

            {/* Two-Column Activity & Weekly Planner */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6 items-start min-w-0">
              {/* Interactive Current Week Strip + Selected Day Feed */}
              <section
                className={`${
                  leaveRequestsEnabled ? 'lg:col-span-7' : 'lg:col-span-12'
                } bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl overflow-hidden min-w-0`}
              >
                <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-[#EFEFED] dark:border-[#332D27] flex items-center justify-between gap-2 sm:gap-4">
                  <h2 className="text-sm font-bold text-[#2D251F] dark:text-[#F5F3EE] truncate">
                    La Mia Settimana
                  </h2>
                  <button
                    type="button"
                    onClick={() => setActiveTab('history')}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#D63F34] hover:text-[#BC3329] whitespace-nowrap shrink-0"
                  >
                    Tutte le timbrature
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Horizontal 7-Day Selector */}
                <div className="px-2 sm:px-4 py-3 sm:py-4 border-b border-[#EFEFED] dark:border-[#332D27] grid grid-cols-7 gap-1 sm:gap-2">
                  {weekDays.map((d) => {
                    const isSelected = d.iso === selectedDayIso;
                    return (
                      <button
                        key={d.iso}
                        type="button"
                        onClick={() => setSelectedDayIso(d.iso)}
                        className={`min-w-0 min-h-[58px] sm:min-h-[62px] flex flex-col items-center justify-center rounded-xl py-1.5 sm:py-2 px-0.5 sm:px-1 transition-colors ${
                          isSelected
                            ? 'bg-[#2D251F] dark:bg-[#D63F34] text-white'
                            : d.isToday
                              ? 'bg-[#E6A100]/20 text-[#2D251F] dark:text-[#F5F3EE] hover:bg-[#E6A100]/30'
                              : 'text-[#2D251F] dark:text-[#F5F3EE] hover:bg-[#F7F7F5] dark:hover:bg-[#26221E]'
                        }`}
                      >
                        <span
                          className={`text-[10px] sm:text-[11px] font-medium truncate max-w-full ${
                            isSelected ? 'text-[#E5E5E4]' : 'text-[#6B635B] dark:text-[#B8B0A6]'
                          }`}
                        >
                          {d.shortDay}
                        </span>
                        <span className="text-xs sm:text-sm font-bold font-mono tabular-nums mt-0.5">
                          {d.dayNum}
                        </span>
                        <span
                          className={`font-mono tabular-nums mt-0.5 truncate max-w-full ${
                            d.dayMinutes === 0 && d.restMarker
                              ? `text-xs sm:text-[13px] font-extrabold tracking-normal leading-none ${
                                  isSelected
                                    ? 'text-white'
                                    : 'text-white bg-[#2D251F] dark:bg-transparent px-1.5 py-0.5 rounded dark:p-0'
                                }`
                              : `text-[9px] sm:text-[10px] tracking-tighter ${
                                  isSelected
                                    ? 'text-[#E6A100]'
                                    : d.dayMinutes > 0
                                      ? 'text-emerald-700 font-semibold'
                                      : d.hasLeave
                                        ? 'text-[#D63F34] font-semibold'
                                        : 'text-transparent'
                                }`
                          }`}
                        >
                          {d.dayMinutes > 0
                            ? formatMinutesAsHHMM(d.dayMinutes)
                            : d.restMarker
                              ? d.restMarker
                              : d.hasLeave
                                ? 'Ass.'
                                : '·'}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Selected Day Sessions & Leaves */}
                <div className="divide-y divide-[#EFEFED] dark:divide-[#332D27]">
                  {selectedDayCompanyClosure && (
                    <div className="px-4 sm:px-5 py-3 flex items-center justify-between gap-3 bg-emerald-50/70 dark:bg-emerald-950/20">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`inline-flex items-center justify-center min-w-[28px] px-2.5 py-0.5 text-sm font-extrabold font-mono text-white rounded-md shrink-0 ${
                            selectedDayCompanyClosure === 'full'
                              ? 'bg-emerald-600'
                              : 'bg-amber-600'
                          }`}
                        >
                          {selectedDayCompanyClosure === 'full' ? 'R' : 'R ½'}
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-emerald-950 dark:text-emerald-200 truncate">
                            {selectedDayCompanyClosure === 'full'
                              ? 'Giorno di chiusura'
                              : 'Mezza giornata di chiusura'}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {selectedDaySessions.length === 0 &&
                  selectedDayLeaves.length === 0 &&
                  !selectedDayCompanyClosure ? (
                    <div className="px-4 sm:px-5 py-8 text-center space-y-2">
                      <p className="text-sm font-medium text-[#2D251F] dark:text-[#F5F3EE]">
                        Nessuna attività registrata il {formatDateIT(selectedDayIso)}
                      </p>
                      <p className="text-xs text-[#6B635B] dark:text-[#B8B0A6]">
                        Seleziona un altro giorno oppure scansiona un QR per timbrare.
                      </p>
                    </div>
                  ) : (
                    <>
                      {selectedDaySessions.length > 1 && selectedDayOvertimeMinutes > 0 && (
                        <div className="px-4 sm:px-5 py-2.5 flex items-center justify-between gap-3 bg-amber-50/70 dark:bg-amber-950/20 text-xs">
                          <span className="font-medium text-[#2D251F] dark:text-[#F5F3EE]">
                            Totale giornata ({selectedDaySessions.filter((s) => !s.isOpen).length} turni)
                          </span>
                          <div className="flex items-center gap-2 font-mono tabular-nums">
                            <span className="font-semibold text-[#2D251F] dark:text-[#F5F3EE]">
                              {formatMinutesAsHHMM(selectedDayClosedMinutes)}
                            </span>
                            <span className="font-semibold text-[#D63F34]">
                              +{formatMinutesAsHHMM(selectedDayOvertimeMinutes)} str.
                            </span>
                          </div>
                        </div>
                      )}
                      {selectedDaySessions.map((sess) => (
                        <div
                          key={sess.id}
                          className="px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 sm:gap-4 min-w-0"
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-semibold text-[#2D251F] dark:text-[#F5F3EE] font-mono tabular-nums">
                                {formatTimeIT(sess.inTimeMs)} →{' '}
                                {sess.outTimeMs ? (
                                  formatTimeIT(sess.outTimeMs)
                                ) : (
                                  <span className="text-emerald-700 dark:text-emerald-400">In corso</span>
                                )}
                              </span>
                              {sess.isOfflinePending ? (
                                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-[#E6A100]/20 text-[#5C4100] dark:text-[#F8D477]">
                                  In attesa di sincronizzazione
                                </span>
                              ) : (
                                <span
                                  className={`text-[11px] font-semibold px-2 py-0.5 rounded-md ${
                                    sess.validationStatus === 'approved'
                                      ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                                      : sess.validationStatus === 'anomalous'
                                        ? 'bg-[#D63F34]/15 text-[#9E261E] dark:text-[#FFB4AC]'
                                        : 'bg-[#F7F7F5] dark:bg-[#26221E] text-[#6B635B] dark:text-[#B8B0A6]'
                                  }`}
                                >
                                  {validationStatusLabel(sess.validationStatus)}
                                </span>
                              )}
                              {sess.note?.toLowerCase().includes('chiusura dimenticata') && (
                                <span className="text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-300 border border-amber-300 dark:border-amber-700/60">
                                  Chiusura dimenticata
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-[#6B635B] dark:text-[#B8B0A6] truncate">
                              {sess.inTerminal} ·{' '}
                              {sess.geoLabel || 'Posizione non richiesta'}
                            </div>
                            {sess.anomalyReasons.length > 0 && (
                              <div className="text-[11px] text-[#9E261E] dark:text-[#FFB4AC] flex items-center gap-1">
                                <ShieldAlert className="w-3 h-3 shrink-0" />
                                <span className="truncate">
                                  {sess.anomalyReasons.join(' · ')}
                                </span>
                              </div>
                            )}
                          </div>
                          <div className="text-right shrink-0">
                            <div className="text-sm font-semibold font-mono text-[#2D251F] dark:text-[#F5F3EE] tabular-nums">
                              {formatMinutesAsHHMM(sess.workedMinutes)}
                            </div>
                            {sess.overtimeMinutes > 0 && (
                              <div className="text-xs font-mono text-[#D63F34] tabular-nums">
                                +{formatMinutesAsHHMM(sess.overtimeMinutes)} str.
                              </div>
                            )}
                            {company.latePenaltyEnabled &&
                              (sess.latePenaltyMinutes ?? 0) > 0 && (
                                <div className="text-[11px] font-mono text-[#B57B00] dark:text-[#E6A100] tabular-nums">
                                  -{sess.latePenaltyMinutes}m ritardo
                                </div>
                              )}
                          </div>
                        </div>
                      ))}

                      {selectedDayAutoRolHours > 0 && (
                        <div className="px-4 sm:px-5 py-3 flex items-center justify-between gap-4 bg-[#F7F7F5] dark:bg-[#26221E]">
                          <div className="min-w-0 space-y-0.5">
                            <div className="text-sm font-semibold text-[#2D251F] dark:text-[#F5F3EE]">
                              Permesso / ROL ·{' '}
                              <span className="font-mono tabular-nums">
                                {formatHours(selectedDayAutoRolHours)} h
                              </span>
                            </div>
                          </div>
                          <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
                            Automatico
                          </span>
                        </div>
                      )}

                      {selectedDayLeaves.map((lv) => (
                          <div
                            key={lv.id}
                            className="px-5 py-3.5 flex items-center justify-between gap-4 bg-[#F7F7F5] dark:bg-[#26221E]"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="text-sm font-semibold text-[#2D251F] dark:text-[#F5F3EE]">
                                {lv.type === 'riposo' ? (
                                  <>
                                    {leaveTypeLabel(lv.type)}{' '}
                                    <span className="inline-flex items-center px-1.5 py-0.5 text-[10px] font-bold font-mono rounded bg-emerald-600 text-white ml-1">
                                      R
                                    </span>{' '}
                                    <span className="text-xs font-normal text-[#6B635B] dark:text-[#B8B0A6]">
                                      · Non retribuito
                                    </span>
                                  </>
                                ) : (
                                  <>
                                    {leaveTypeLabel(lv.type)} ·{' '}
                                    <span className="font-mono tabular-nums">
                                      {lv.hours} h
                                    </span>
                                  </>
                                )}
                              </div>
                              <div className="text-xs text-[#6B635B] dark:text-[#B8B0A6] font-mono tabular-nums">
                                {formatDateIT(lv.startDate)} → {formatDateIT(lv.endDate)}
                              </div>
                            </div>
                            <span
                              className={`text-xs font-semibold shrink-0 ${
                                lv.status === 'approved'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : lv.status === 'rejected'
                                    ? 'text-[#D63F34]'
                                    : 'text-[#B57B00] dark:text-[#E6A100]'
                              }`}
                            >
                              {lv.status === 'approved'
                                ? 'Approvato'
                                : lv.status === 'rejected'
                                  ? 'Rifiutato'
                                  : 'In attesa'}
                            </span>
                          </div>
                        ))}
                    </>
                  )}
                </div>
              </section>

              {/* Recent Leave Requests Summary Card */}
              {leaveRequestsEnabled && (
                <section className="lg:col-span-5 bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl overflow-hidden">
                  <div className="px-5 py-4 border-b border-[#EFEFED] dark:border-[#332D27] flex items-center justify-between gap-4">
                    <h2 className="text-sm font-bold text-[#2D251F] dark:text-[#F5F3EE]">
                      Ultime Richieste
                    </h2>
                    {leaveRequestsEnabled && (
                      <button
                        type="button"
                        onClick={() => setActiveTab('requests')}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#D63F34] hover:text-[#BC3329] whitespace-nowrap shrink-0"
                      >
                        Nuova richiesta
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {myLeaves.length === 0 ? (
                    <div className="px-5 py-8 text-center space-y-3">
                      <p className="text-sm font-medium text-[#2D251F] dark:text-[#F5F3EE]">
                        Nessuna richiesta inviata
                      </p>
                      <p className="text-xs text-[#6B635B] dark:text-[#B8B0A6]">
                        Ferie, permessi ROL e certificati di malattia appariranno qui.
                      </p>
                      {leaveRequestsEnabled && (
                        <button
                          type="button"
                          onClick={() => setActiveTab('requests')}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#2D251F] dark:bg-[#D63F34] rounded-xl hover:opacity-90"
                        >
                          <CalendarPlus className="w-3.5 h-3.5" />
                          Invia richiesta
                        </button>
                      )}
                    </div>
                  ) : (
                  <ul className="divide-y divide-[#EFEFED] dark:divide-[#332D27]">
                    {myLeaves.slice(0, 4).map((req) => (
                      <li
                        key={req.id}
                        className="px-5 py-3.5 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="text-sm font-semibold text-[#2D251F] dark:text-[#F5F3EE] truncate">
                            {req.type === 'riposo' ? (
                              <>
                                {leaveTypeLabel(req.type)} (R · Non retribuito)
                              </>
                            ) : (
                              <>
                                {leaveTypeLabel(req.type)} ·{' '}
                                <span className="font-mono tabular-nums">
                                  {req.hours} h
                                </span>
                              </>
                            )}
                          </div>
                          <div className="text-xs text-[#6B635B] dark:text-[#B8B0A6] font-mono tabular-nums">
                            {formatDateIT(req.startDate)} → {formatDateIT(req.endDate)}
                          </div>
                        </div>
                        <span
                          className={`text-xs font-semibold shrink-0 ${
                            req.status === 'approved'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : req.status === 'rejected'
                                ? 'text-[#D63F34]'
                                : 'text-[#B57B00] dark:text-[#E6A100]'
                          }`}
                        >
                          {req.status === 'approved'
                            ? 'Approvato'
                            : req.status === 'rejected'
                              ? 'Rifiutato'
                              : 'In attesa'}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: TIMBRATURE (Clone di Storico Timbrature Entrata / Uscita Aziendale) */}
        {activeTab === 'history' && (() => {
          const filteredLogsList = myLogs
            .filter(
              (log) =>
                (!logsFilterStart || log.date >= logsFilterStart) &&
                (!logsFilterEnd || log.date <= logsFilterEnd)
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
            setLogsPage(1);
          };

          const hasPendingLogsFilterChanges =
            logsDraftStart !== logsFilterStart ||
            logsDraftEnd !== logsFilterEnd;

          return (
          <section className="bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl overflow-hidden min-w-0">
            <div className="px-4 sm:px-5 py-4 border-b border-[#EFEFED] dark:border-[#332D27] space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h1 className="text-base font-bold text-[#2D251F] dark:text-[#F5F3EE]">
                    Storico Timbrature Entrata / Uscita
                  </h1>
                  <span className="text-xs text-[#6B635B] dark:text-[#B8B0A6] tabular-nums">
                    {filteredLogsList.length} / {myLogs.length} eventi attivi
                  </span>
                </div>

                <div className="flex items-center gap-2 w-full sm:w-auto">
                  {employeePrintEnabled && (
                    <button
                      type="button"
                      onClick={() => {
                        const mb = getMonthBounds();
                        setDlStart(mb.start);
                        setDlEnd(mb.end);
                        setDownloadModalOpen(true);
                      }}
                      className="flex-1 sm:flex-none min-h-[42px] sm:min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE] bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] hover:bg-[#ECECE9] dark:hover:bg-[#332D27] rounded-xl whitespace-nowrap shrink-0"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Scarica
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setScannerOpen(true)}
                    className="flex-1 sm:flex-none min-h-[42px] sm:min-h-[40px] inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#D63F34] rounded-xl hover:bg-[#BC3329] whitespace-nowrap shrink-0"
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    Timbra ora
                  </button>
                </div>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  applyLogsFilter();
                }}
                className="flex flex-wrap items-end gap-3 bg-[#F7F7F5] dark:bg-[#26221E]/70 border border-[#E4E2DD] dark:border-[#332D27] rounded-xl p-3.5 sm:p-4"
              >
                <div className="w-full sm:w-[175px] shrink-0">
                  <label className="block text-xs font-medium text-[#2D251F] dark:text-[#B8B0A6] mb-1.5">
                    Periodo Dal
                  </label>
                  <input
                    type="date"
                    value={logsDraftStart}
                    onClick={openNativeDatePicker}
                    onChange={(e) => setLogsDraftStart(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-[#E4E2DD] dark:border-[#332D27] bg-white dark:bg-[#1D1A17] text-[#2D251F] dark:text-[#F5F3EE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#D63F34]/20 focus:border-[#D63F34]"
                  />
                </div>
                <div className="w-full sm:w-[175px] shrink-0">
                  <label className="block text-xs font-medium text-[#2D251F] dark:text-[#B8B0A6] mb-1.5">
                    Periodo Al
                  </label>
                  <input
                    type="date"
                    value={logsDraftEnd}
                    onClick={openNativeDatePicker}
                    onChange={(e) => setLogsDraftEnd(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-[#E4E2DD] dark:border-[#332D27] bg-white dark:bg-[#1D1A17] text-[#2D251F] dark:text-[#F5F3EE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#D63F34]/20 focus:border-[#D63F34]"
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
                    className="min-h-[38px] px-3 py-2 text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE] bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-lg hover:bg-[#ECECE9] dark:hover:bg-[#332D27] cursor-pointer whitespace-nowrap"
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
                    className="min-h-[38px] px-3 py-2 text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE] bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-lg hover:bg-[#ECECE9] dark:hover:bg-[#332D27] cursor-pointer whitespace-nowrap"
                  >
                    Mese scorso
                  </button>
                  {(logsFilterStart || logsFilterEnd || logsDraftStart || logsDraftEnd) && (
                    <button
                      type="button"
                      onClick={() => {
                        setLogsDraftStart('');
                        setLogsDraftEnd('');
                        setLogsFilterStart('');
                        setLogsFilterEnd('');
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

            {(() => {
              const closuresSummary = formatCompanyClosuresSummary(company);
              if (!closuresSummary) return null;
              const isMultiple = closuresSummary.includes(',');
              return (
                <div className="px-4 sm:px-5 py-2.5 bg-emerald-50/70 dark:bg-emerald-950/20 border-b border-emerald-200 dark:border-emerald-800/40 text-xs text-emerald-900 dark:text-emerald-200">
                  <strong>{closuresSummary}</strong> {isMultiple ? 'giorni di chiusura' : 'giorno di chiusura'}
                </div>
              );
            })()}

            {filteredLogsList.length === 0 ? (
              <div className="p-8 sm:p-10 text-center space-y-3">
                <p className="text-sm font-semibold text-[#2D251F] dark:text-[#F5F3EE]">
                  {myLogs.length === 0
                    ? 'Nessuna timbratura attiva presente nel registro.'
                    : 'Nessuna timbratura trovata nel periodo selezionato.'}
                </p>
                <p className="text-xs text-[#6B635B] dark:text-[#B8B0A6]">
                  Usa il pulsante “Timbra ora” per registrare la tua entrata o uscita.
                </p>
              </div>
            ) : (
              <>
                <ul className="md:hidden divide-y divide-[#EFEFED] dark:divide-[#332D27]">
                  {paginatedLogsList.map((log) => {
                    const sessMeta = sessionByLogId.get(log.id);
                    const status = log.validationStatus || sessMeta?.status || 'valid';
                    const reasons =
                      log.anomalyReason || sessMeta?.reasons.join(' · ') || '';
                    const forgotten = isForgottenCloseNote(log.note);
                    const isManual = log.source === 'admin_manual';
                    const isOfflinePending = offlineLogIds.has(log.id);
                    const adminModified = isAdminModifiedLog(log);

                    return (
                      <li
                        key={log.id}
                        className={`px-4 py-3.5 space-y-1.5 min-w-0 ${
                          forgotten ? 'bg-amber-50/50 dark:bg-amber-950/15' : ''
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums">
                            <span className="font-semibold text-[#2D251F] dark:text-[#F5F3EE]">
                              {formatDateIT(log.date)}
                            </span>
                            <span className="font-bold text-[#2D251F] dark:text-[#F5F3EE]">
                              {formatTimeIT(log.timestampMs)}
                            </span>
                            <span
                              className={`font-sans font-bold ${
                                log.type === 'IN'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-[#2D251F] dark:text-[#F5F3EE]'
                              }`}
                            >
                              {log.type === 'IN' ? 'ENTRATA' : 'USCITA'}
                            </span>
                          </div>
                          <span
                            className={`text-xs font-medium whitespace-nowrap ${
                              log.geoStatus === 'verified' ||
                              (log.geoStatus === 'not_required' &&
                                typeof log.distanceMeters === 'number' &&
                                log.distanceMeters > 0)
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : log.geoStatus === 'unavailable'
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-[#6B635B] dark:text-[#B8B0A6]'
                            }`}
                          >
                            {formatGeoStatusLabel(log.geoStatus, log.distanceMeters)}
                          </span>
                        </div>

                        <div className="text-xs text-[#6B635B] dark:text-[#B8B0A6] flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="font-medium text-[#2D251F] dark:text-[#F5F3EE]">
                            {log.employeeName}
                          </span>
                          <span>·</span>
                          <span>{log.terminalName}</span>
                          <span>·</span>
                          <span>
                            {log.source === 'admin_manual'
                              ? 'Manuale Admin'
                              : log.source === 'qr_camera'
                                ? 'Camera QR'
                                : log.source === 'qr_file'
                                  ? 'Immagine QR'
                                  : 'Codice Terminale'}
                          </span>
                          {log.offlineSynced && (
                            <span className="text-amber-700 dark:text-amber-400 font-medium">
                              Sync offline
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {isOfflinePending ? (
                            <span className="inline-block font-semibold px-2 py-0.5 rounded-md text-[11px] bg-[#E6A100]/20 text-[#5C4100] dark:text-[#F8D477]">
                              In attesa di sincronizzazione
                            </span>
                          ) : (
                            <span
                              className={`inline-block font-semibold px-2 py-0.5 rounded-md text-[11px] whitespace-nowrap ${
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
                          )}
                          {adminModified && (
                            <span className="inline-block font-semibold px-2 py-0.5 rounded-md text-[11px] whitespace-nowrap bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-300 border border-amber-300/80 dark:border-amber-700/60">
                              Modificato da Admin
                            </span>
                          )}
                        </div>

                        {(log.note || reasons) && (
                          <div className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6] break-words">
                            {formatAdminDisplayNote(log.note, companyAdminName) || reasons}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>

                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#E4E2DD] dark:border-[#332D27] text-xs font-medium text-[#6B635B] dark:text-[#B8B0A6] bg-[#F7F7F5] dark:bg-[#26221E]">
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
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFEFED] dark:divide-[#332D27] text-sm">
                      {paginatedLogsList.map((log) => {
                        const sessMeta = sessionByLogId.get(log.id);
                        const status = log.validationStatus || sessMeta?.status || 'valid';
                        const reasons =
                          log.anomalyReason || sessMeta?.reasons.join(' · ') || '';
                        const forgotten = isForgottenCloseNote(log.note);
                        const isManual = log.source === 'admin_manual';
                        const isOfflinePending = offlineLogIds.has(log.id);
                        const adminModified = isAdminModifiedLog(log);

                        return (
                          <tr
                            key={log.id}
                            className={
                              forgotten
                                ? 'bg-amber-50/50 dark:bg-amber-950/15 hover:bg-amber-50 dark:hover:bg-amber-950/25'
                                : 'hover:bg-[#F7F7F5] dark:hover:bg-[#26221E]/60'
                            }
                          >
                            <td className="py-2.5 px-4 font-mono text-xs text-[#6B635B] dark:text-[#B8B0A6] tabular-nums whitespace-nowrap">
                              {formatDateIT(log.date)}
                            </td>
                            <td className="py-2.5 px-4 font-mono text-xs text-[#2D251F] dark:text-[#F5F3EE] tabular-nums">
                              {formatTimeIT(log.timestampMs)}
                            </td>
                            <td className="py-2.5 px-4 text-xs whitespace-nowrap">
                              <span className="font-medium text-[#2D251F] dark:text-[#F5F3EE]">
                                {log.employeeName}
                              </span>
                            </td>
                            <td className="py-2.5 px-4 text-xs font-semibold">
                              <span
                                className={
                                  log.type === 'IN'
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-[#2D251F] dark:text-[#F5F3EE]'
                                }
                              >
                                {log.type === 'IN' ? 'ENTRATA' : 'USCITA'}
                              </span>
                            </td>
                            <td className="py-2.5 px-4 text-xs text-[#6B635B] dark:text-[#B8B0A6]">
                              {log.terminalName}
                            </td>
                            <td className="py-2.5 px-4 text-xs text-[#6B635B] dark:text-[#B8B0A6] whitespace-nowrap">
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
                                      : 'text-[#6B635B] dark:text-[#B8B0A6]'
                                }
                              >
                                {formatGeoStatusLabel(
                                  log.geoStatus,
                                  log.distanceMeters
                                )}
                              </span>
                            </td>
                            <td className="py-2.5 px-4 text-xs">
                              {isOfflinePending ? (
                                <span className="inline-block font-semibold px-2 py-0.5 rounded-md text-[11px] bg-[#E6A100]/20 text-[#5C4100] dark:text-[#F8D477] whitespace-nowrap">
                                  In attesa di sincronizzazione
                                </span>
                              ) : (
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
                                    <span className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6] truncate max-w-[240px]">
                                      {formatAdminDisplayNote(log.note, companyAdminName) || reasons}
                                    </span>
                                  )}
                                </div>
                              )}
                            </td>
                            {hasAdminModifiedLogs && (
                              <td className="py-2.5 px-4 text-xs">
                                {adminModified ? (
                                  <div className="flex flex-col gap-0.5">
                                    <span className="inline-block font-semibold px-2 py-0.5 rounded-md text-[11px] w-fit whitespace-nowrap bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-300 border border-amber-300/80 dark:border-amber-700/60">
                                      Modificato da Admin
                                    </span>
                                    {log.approvedBy && (
                                      <span className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6] truncate max-w-[180px]">
                                        {formatAdminDisplayActor(log.approvedBy, companyAdminName)}
                                      </span>
                                    )}
                                  </div>
                                ) : (
                                  <span className="text-[#9E958C] dark:text-[#6B635B]">-</span>
                                )}
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            {totalLogPages > 1 && (
              <div className="px-4 sm:px-5 py-3 border-t border-[#EFEFED] dark:border-[#332D27] flex items-center justify-between gap-3 text-xs text-[#6B635B] dark:text-[#B8B0A6]">
                <span className="tabular-nums">
                  Pagina {safeLogsPage} di {totalLogPages}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={safeLogsPage <= 1}
                    onClick={() => setLogsPage(Math.max(1, safeLogsPage - 1))}
                    className="px-3 py-1.5 border border-[#E4E2DD] dark:border-[#332D27] bg-white dark:bg-[#1D1A17] text-[#2D251F] dark:text-[#F5F3EE] rounded-lg hover:bg-[#F7F7F5] dark:hover:bg-[#26221E] disabled:opacity-40 cursor-pointer"
                  >
                    Precedente
                  </button>
                  <button
                    type="button"
                    disabled={safeLogsPage >= totalLogPages}
                    onClick={() => setLogsPage(Math.min(totalLogPages, safeLogsPage + 1))}
                    className="px-3 py-1.5 border border-[#E4E2DD] dark:border-[#332D27] bg-white dark:bg-[#1D1A17] text-[#2D251F] dark:text-[#F5F3EE] rounded-lg hover:bg-[#F7F7F5] dark:hover:bg-[#26221E] disabled:opacity-40 cursor-pointer"
                  >
                    Successiva
                  </button>
                </div>
              </div>
            )}
          </section>
          );
        })()}

        {/* TAB 3: RICHIESTE FERIE / PERMESSI */}
        {activeTab === 'requests' && leaveRequestsEnabled && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6 items-start min-w-0">
            <section className="lg:col-span-5 bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl overflow-hidden min-w-0">
              <div className="px-4 sm:px-5 py-4 border-b border-[#EFEFED] dark:border-[#332D27] flex items-center gap-2">
                <CalendarPlus className="w-4 h-4 text-[#D63F34] shrink-0" />
                <h1 className="text-sm font-bold text-[#2D251F] dark:text-[#F5F3EE]">
                  Nuova Richiesta Giustificativo
                </h1>
              </div>

              <form onSubmit={handleLeaveSubmit} className="p-4 sm:p-5 space-y-4">
                <div className="rounded-xl bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[#6B635B] dark:text-[#B8B0A6]">
                    Il tuo contratto: <strong className="text-[#2D251F] dark:text-[#F5F3EE]">{employee.weeklyHours}h/sett</strong> ·{' '}
                    {employee.workDaysPerWeek} gg/sett
                  </span>
                  <span className="font-mono font-bold text-[#2D251F] dark:text-[#F5F3EE]">
                    {Number(dailyStandardHours.toFixed(2))} h / giorno
                  </span>
                </div>

                <div>
                  <span className="block text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE] mb-2">
                    Tipologia
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {LEAVE_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => handleLeaveTypeChange(opt.value)}
                        className={`min-h-[40px] px-3 py-1.5 text-xs font-semibold rounded-xl border transition-colors whitespace-nowrap ${
                          leaveType === opt.value
                            ? 'bg-[#2D251F] dark:bg-[#D63F34] text-white border-[#2D251F] dark:border-[#D63F34]'
                            : 'bg-white dark:bg-[#26221E] text-[#2D251F] dark:text-[#F5F3EE] border-[#E4E2DD] dark:border-[#332D27] hover:bg-[#F7F7F5] dark:hover:bg-[#332D27]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {isHourlyPermitMode ? (
                  <div className="space-y-4">
                    <div className="min-w-0">
                      <label
                        htmlFor="leave-start"
                        className="block text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE] mb-1"
                      >
                        Giorno del Permesso / ROL
                      </label>
                      <input
                        id="leave-start"
                        type="date"
                        required
                        value={startDate}
                        onChange={(e) => handleDateChange(e.target.value, e.target.value)}
                        className="w-full min-w-0 max-w-full appearance-none min-h-[44px] px-3 py-2 text-base sm:text-sm font-mono bg-white dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-[#E6A100]/30 focus:border-[#E6A100]"
                      />
                    </div>

                    <div className="rounded-xl bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] p-3.5 space-y-2.5">
                      <span className="block text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE]">
                        Calcolo automatico da fascia oraria (opzionale)
                      </span>
                      <div className="grid grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[11px] text-[#6B635B] dark:text-[#B8B0A6] mb-1">
                            Dalle
                          </label>
                          <AutoTimeInput
                            value={permitTimeFrom}
                            onChange={(val) => {
                              setPermitTimeFrom(val);
                              const computed = calcPermitHoursFromRange(val, permitTimeTo);
                              if (computed !== null) {
                                setHours(String(computed));
                              }
                            }}
                            className="w-full min-h-[42px] px-3 py-2 text-sm font-mono bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE]"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#6B635B] dark:text-[#B8B0A6] mb-1">
                            Alle
                          </label>
                          <AutoTimeInput
                            value={permitTimeTo}
                            onChange={(val) => {
                              setPermitTimeTo(val);
                              const computed = calcPermitHoursFromRange(permitTimeFrom, val);
                              if (computed !== null) {
                                setHours(String(computed));
                              }
                            }}
                            className="w-full min-h-[42px] px-3 py-2 text-sm font-mono bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE]"
                          />
                        </div>
                      </div>
                      <p className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">
                        Oppure scegli o digita direttamente le ore di permesso richieste (su tua giornata da {Number(dailyStandardHours.toFixed(2))} h).
                      </p>
                    </div>

                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <label
                          htmlFor="leave-hours"
                          className="text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE]"
                        >
                          Ore Permesso / ROL richieste
                        </label>
                        <span className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">
                          Scatto: {leavePermitStep} h
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5 mb-2">
                        {Array.from(
                          new Set(
                            [1, 2, 3, 4, 6, Number(dailyStandardHours.toFixed(2))]
                              .filter((h) => h <= Math.max(dailyStandardHours, 8) + 0.01)
                              .map((h) => snapPermitHours(h))
                              .filter((h) => h > 0 && h <= 24)
                          )
                        )
                          .sort((a, b) => a - b)
                          .map((preset) => {
                            const isFullDay =
                              Math.abs(preset - snapPermitHours(dailyStandardHours)) < 0.01;
                            const isSelected = Number(hours) === preset;
                            return (
                              <button
                                key={preset}
                                type="button"
                                onClick={() => {
                                  setPermitTimeFrom('');
                                  setPermitTimeTo('');
                                  setHours(String(preset));
                                }}
                                className={`min-h-[36px] px-2.5 py-1 text-xs font-semibold rounded-lg border transition-colors ${
                                  isSelected
                                    ? 'bg-[#2D251F] dark:bg-[#D63F34] text-white border-[#2D251F] dark:border-[#D63F34]'
                                    : 'bg-white dark:bg-[#26221E] text-[#2D251F] dark:text-[#F5F3EE] border-[#E4E2DD] dark:border-[#332D27] hover:bg-[#F7F7F5] dark:hover:bg-[#332D27]'
                                }`}
                              >
                                {preset} h{isFullDay ? ' (Giornata)' : ''}
                              </button>
                            );
                          })}
                      </div>
                      <input
                        id="leave-hours"
                        type="number"
                        step={leavePermitStep}
                        min={leavePermitStep}
                        max="24"
                        required
                        value={hours}
                        onChange={(e) => {
                          setPermitTimeFrom('');
                          setPermitTimeTo('');
                          setHours(e.target.value);
                        }}
                        className="w-full min-h-[44px] px-3 py-2 text-sm font-mono bg-white dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-[#E6A100]/30 focus:border-[#E6A100]"
                      />
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="min-w-0">
                        <label
                          htmlFor="leave-start"
                          className="block text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE] mb-1"
                        >
                          Dal
                        </label>
                        <input
                          id="leave-start"
                          type="date"
                          required
                          value={startDate}
                          onChange={(e) => handleDateChange(e.target.value, endDate)}
                          className="w-full min-w-0 max-w-full appearance-none min-h-[44px] px-3 py-2 text-base sm:text-sm font-mono bg-white dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-[#E6A100]/30 focus:border-[#E6A100]"
                        />
                      </div>
                      <div className="min-w-0">
                        <label
                          htmlFor="leave-end"
                          className="block text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE] mb-1"
                        >
                          Al
                        </label>
                        <input
                          id="leave-end"
                          type="date"
                          required
                          value={endDate}
                          onChange={(e) => handleDateChange(startDate, e.target.value)}
                          className="w-full min-w-0 max-w-full appearance-none min-h-[44px] px-3 py-2 text-base sm:text-sm font-mono bg-white dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-[#E6A100]/30 focus:border-[#E6A100]"
                        />
                      </div>
                    </div>

                    {isRiposoType ? (
                      <div className="rounded-xl bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200 dark:border-emerald-800/40 px-3.5 py-3 text-xs text-emerald-900 dark:text-emerald-200 font-semibold">
                        Riposo per contratti a chiamata o collaboratori
                      </div>
                    ) : (
                      <>
                        {leaveBreakdown.calendarDays > 0 && (
                          <div className="rounded-xl bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] px-3.5 py-3 text-xs text-[#2D251F] dark:text-[#F5F3EE] space-y-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">
                              <span>
                                Periodo:{' '}
                                <strong className="text-[#2D251F] dark:text-[#F5F3EE] font-mono">
                                  {formatDateIT(startDate)} → {formatDateIT(effectiveEndDateForCalc)}
                                </strong>{' '}
                                ({leaveBreakdown.calendarDays} gg)
                              </span>
                              {leaveBreakdown.excludedClosureDaysEquiv > 0 ? (
                                <span className="font-medium text-[#B57B00] dark:text-[#F8D477]">
                                  Chiusure locale escluse ({leaveBreakdown.closureLabels.join(', ')}):{' '}
                                  {formatHours(leaveBreakdown.excludedClosureDaysEquiv)} gg
                                </span>
                              ) : (
                                <span>Nessuna chiusura locale nel periodo</span>
                              )}
                            </div>
                            <div className="font-semibold tabular-nums">
                              {leaveBreakdown.effectiveWorkDays} gg ×{' '}
                              {formatHours(dailyStandardHours)} h/gg ={' '}
                              <span className="text-[#D63F34]">
                                {hours} ore totali
                              </span>
                            </div>
                            <p className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6] leading-relaxed">
                              Il conteggio è calcolato in ore sul periodo indicato escludendo automaticamente solo gli eventuali giorni di chiusura del locale.
                            </p>
                          </div>
                        )}

                        <div>
                          <label
                            htmlFor="leave-hours"
                            className="block text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE] mb-1"
                          >
                            Ore totali richieste {isVacationLocked ? '(calcolo automatico da contratto)' : ''}
                          </label>
                          <input
                            id="leave-hours"
                            type="number"
                            step={leavePermitStep}
                            min={leavePermitStep}
                            max="2000"
                            required
                            readOnly={isVacationLocked}
                            value={hours}
                            onChange={(e) => {
                              if (isVacationLocked) return;
                              setHours(e.target.value);
                            }}
                            className={`w-full min-h-[44px] px-3 py-2 text-sm font-mono border border-[#E4E2DD] dark:border-[#332D27] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#E6A100]/30 focus:border-[#E6A100] ${
                              isVacationLocked
                                ? 'bg-[#F0EFEA] dark:bg-[#161411] text-[#6B635B] dark:text-[#B8B0A6] cursor-not-allowed'
                                : 'bg-white dark:bg-[#26221E] text-[#2D251F] dark:text-[#F5F3EE]'
                            }`}
                          />
                        </div>
                      </>
                    )}
                  </>
                )}

                {(leaveType === 'malattia' || leaveType === 'infortunio') && (
                  <div>
                    <label
                      htmlFor="leave-protocol"
                      className="block text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE] mb-1"
                    >
                      {leaveType === 'malattia'
                        ? 'Codice Protocollo Certificato INPS'
                        : 'Numero Pratica Infortunio INAIL'}
                    </label>
                    <input
                      id="leave-protocol"
                      type="text"
                      maxLength={80}
                      value={protocolCode}
                      onChange={(e) => setProtocolCode(e.target.value)}
                      placeholder="Es. PUC-123456789"
                      className="w-full min-h-[44px] px-3 py-2 text-sm font-mono bg-white dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-[#E6A100]/30 focus:border-[#E6A100]"
                    />
                  </div>
                )}

                <div>
                  <label
                    htmlFor="leave-notes"
                    className="block text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE] mb-1"
                  >
                    Note per l’amministrazione
                  </label>
                  <textarea
                    id="leave-notes"
                    rows={2}
                    maxLength={300}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Dettagli facoltativi..."
                    className="w-full px-3 py-2.5 text-sm bg-white dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-[#E6A100]/30 focus:border-[#E6A100]"
                  />
                </div>

                {leaveFormError && (
                  <div
                    role="alert"
                    className="rounded-xl border border-[#D63F34]/40 bg-[#D63F34]/10 px-3.5 py-2.5 text-xs font-medium text-[#9E261E] dark:text-[#FFB4AC]"
                  >
                    {leaveFormError}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submittingLeave}
                  className="w-full min-h-[48px] px-4 py-3 text-sm font-semibold text-white bg-[#D63F34] rounded-xl hover:bg-[#BC3329] disabled:opacity-50 transition-colors"
                >
                  {submittingLeave ? 'Invio in corso...' : 'Invia Richiesta'}
                </button>
              </form>
            </section>

            <section className="lg:col-span-7 bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl overflow-hidden">
              <div className="px-5 py-4 border-b border-[#EFEFED] dark:border-[#332D27] flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <FileText className="w-4 h-4 text-[#6B635B] dark:text-[#B8B0A6]" />
                  <h2 className="text-sm font-bold text-[#2D251F] dark:text-[#F5F3EE]">
                    Storico Richieste &amp; Giustificativi
                  </h2>
                </div>
                <span className="text-xs text-[#6B635B] dark:text-[#B8B0A6] tabular-nums">
                  {myLeaves.length} totali
                </span>
              </div>

              {myLeaves.length === 0 ? (
                <div className="p-10 text-center space-y-2">
                  <p className="text-sm font-semibold text-[#2D251F] dark:text-[#F5F3EE]">
                    Nessuna richiesta inviata finora
                  </p>
                  <p className="text-xs text-[#6B635B] dark:text-[#B8B0A6]">
                    Compila il modulo per richiedere ferie, permessi ROL o comunicare una malattia.
                  </p>
                </div>
              ) : (
                <ul className="divide-y divide-[#EFEFED] dark:divide-[#332D27]">
                  {myLeaves.map((req) => (
                    <li key={req.id} className="px-5 py-4 space-y-1.5">
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-sm font-semibold text-[#2D251F] dark:text-[#F5F3EE]">
                          {req.type === 'riposo' ? (
                            <>
                              {leaveTypeLabel(req.type)} (R · Non retribuito)
                            </>
                          ) : (
                            <>
                              {leaveTypeLabel(req.type)} ·{' '}
                              <span className="font-mono tabular-nums">
                                {req.hours} h
                              </span>
                            </>
                          )}
                        </span>
                        <span
                          className={`text-xs font-semibold ${
                            req.status === 'approved'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : req.status === 'rejected'
                                ? 'text-[#D63F34]'
                                : 'text-[#B57B00] dark:text-[#E6A100]'
                          }`}
                        >
                          {req.status === 'approved'
                            ? 'Approvato'
                            : req.status === 'rejected'
                              ? 'Rifiutato'
                              : 'In attesa'}
                        </span>
                      </div>
                      <div className="text-xs text-[#6B635B] dark:text-[#B8B0A6] font-mono tabular-nums">
                        {formatDateIT(req.startDate)} → {formatDateIT(req.endDate)}
                        {req.protocolCode ? ` · Prot. ${req.protocolCode}` : ''}
                      </div>
                      {req.notes && (
                        <p className="text-xs text-[#6B635B] dark:text-[#B8B0A6]">{req.notes}</p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}

      </div>

      {/* Mobile Fixed Bottom Tab Bar */}
      <nav
        aria-label="Navigazione app dipendente"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-[#1D1A17]/95 backdrop-blur-md border-t border-[#E4E2DD] dark:border-[#332D27] pb-safe px-safe no-print"
      >
        <div className={`grid ${leaveRequestsEnabled ? 'grid-cols-3' : 'grid-cols-2'} items-center h-14`}>
          <button
            type="button"
            onClick={() => setActiveTab('home')}
            className={`relative min-h-[44px] flex flex-col items-center justify-center transition-colors ${
              activeTab === 'home' ? 'text-[#D63F34]' : 'text-[#6B635B] dark:text-[#B8B0A6]'
            }`}
          >
            {activeTab === 'home' && (
              <span className="absolute top-0 w-8 h-0.5 bg-[#D63F34]" />
            )}
            <Home className="w-5 h-5" />
            <span className="text-[11px] font-semibold tracking-tight mt-0.5">
              Oggi
            </span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`relative min-h-[44px] flex flex-col items-center justify-center transition-colors ${
              activeTab === 'history' ? 'text-[#D63F34]' : 'text-[#6B635B] dark:text-[#B8B0A6]'
            }`}
          >
            {activeTab === 'history' && (
              <span className="absolute top-0 w-8 h-0.5 bg-[#D63F34]" />
            )}
            <Clock className="w-5 h-5" />
            <span className="text-[11px] font-semibold tracking-tight mt-0.5">
              Timbrature
            </span>
          </button>
          {leaveRequestsEnabled && (
            <button
              type="button"
              onClick={() => setActiveTab('requests')}
              className={`relative min-h-[44px] flex flex-col items-center justify-center transition-colors ${
                activeTab === 'requests' ? 'text-[#D63F34]' : 'text-[#6B635B] dark:text-[#B8B0A6]'
              }`}
            >
              {activeTab === 'requests' && (
                <span className="absolute top-0 w-8 h-0.5 bg-[#D63F34]" />
              )}
              <CalendarPlus className="w-5 h-5" />
              <span className="text-[11px] font-semibold tracking-tight mt-0.5">
                Richieste
              </span>
            </button>
          )}
        </div>
      </nav>

      {/* EPHEMERAL DOWNLOAD MODAL (TIMBRATURE / TOTALE ORE — IDENTICAL TO COMPANY FILES) */}
      {employeePrintEnabled && downloadModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#2D251F]/70 backdrop-blur-xs flex items-end sm:items-center justify-center p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="emp-download-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDownloadModalOpen(false);
          }}
        >
          <div className="bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl max-w-md w-full overflow-hidden shadow-2xl">
            <div className="px-5 py-4 border-b border-[#EFEFED] dark:border-[#332D27] flex items-center justify-between gap-3">
              <div>
                <h2
                  id="emp-download-title"
                  className="text-sm font-bold text-[#2D251F] dark:text-[#F5F3EE]"
                >
                  Scarica Report e Timbrature
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setDownloadModalOpen(false)}
                className="p-1.5 text-[#6B635B] hover:text-[#2D251F] dark:hover:text-[#F5F3EE] rounded-lg"
                aria-label="Chiudi"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="grid grid-cols-2 gap-2.5">
                <label
                  className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border cursor-pointer transition-colors select-none ${
                    dlIncludePunches
                      ? 'bg-[#2D251F]/5 dark:bg-[#D63F34]/15 border-[#2D251F] dark:border-[#D63F34]'
                      : 'bg-[#F7F7F5] dark:bg-[#26221E] border-[#E4E2DD] dark:border-[#332D27]'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={dlIncludePunches}
                    onChange={(e) => setDlIncludePunches(e.target.checked)}
                    className="w-4 h-4 accent-[#D63F34] rounded"
                  />
                  <span className="text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE]">
                    Timbrature
                  </span>
                </label>

                <label
                  className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border cursor-pointer transition-colors select-none ${
                    dlIncludeTotals
                      ? 'bg-[#2D251F]/5 dark:bg-[#D63F34]/15 border-[#2D251F] dark:border-[#D63F34]'
                      : 'bg-[#F7F7F5] dark:bg-[#26221E] border-[#E4E2DD] dark:border-[#332D27]'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={dlIncludeTotals}
                    onChange={(e) => setDlIncludeTotals(e.target.checked)}
                    className="w-4 h-4 accent-[#D63F34] rounded"
                  />
                  <span className="text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE]">
                    Totale Ore
                  </span>
                </label>
              </div>

              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const mb = getMonthBounds();
                    setDlStart(mb.start);
                    setDlEnd(mb.end);
                  }}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                    dlStart === monthBounds.start && dlEnd === monthBounds.end
                      ? 'bg-[#2D251F] dark:bg-[#D63F34] text-white border-transparent'
                      : 'bg-[#F7F7F5] dark:bg-[#26221E] text-[#2D251F] dark:text-[#F5F3EE] border-[#E4E2DD] dark:border-[#332D27]'
                  }`}
                >
                  Questo mese
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const prev = getPreviousMonthBounds();
                    setDlStart(prev.start);
                    setDlEnd(prev.end);
                  }}
                  className="px-3 py-1.5 text-xs font-semibold rounded-lg border bg-[#F7F7F5] dark:bg-[#26221E] text-[#2D251F] dark:text-[#F5F3EE] border-[#E4E2DD] dark:border-[#332D27]"
                >
                  Mese scorso
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const base = new Date();
                    const d = base.getDay();
                    const mon = new Date(base.getFullYear(), base.getMonth(), base.getDate() + (d === 0 ? -6 : 1 - d));
                    const sun = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 6);
                    setDlStart(formatIsoDate(mon));
                    setDlEnd(formatIsoDate(sun));
                  }}
                  className="px-3 py-1.5 text-xs font-semibold rounded-lg border bg-[#F7F7F5] dark:bg-[#26221E] text-[#2D251F] dark:text-[#F5F3EE] border-[#E4E2DD] dark:border-[#332D27]"
                >
                  Questa settimana
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE] mb-1">
                    Dal
                  </label>
                  <input
                    type="date"
                    value={dlStart}
                    onClick={openNativeDatePicker}
                    onChange={(e) => {
                      const next = e.target.value;
                      setDlStart(next);
                      if (next && dlEnd < next) setDlEnd(next);
                    }}
                    className="w-full min-h-[42px] px-3 py-2 text-xs sm:text-sm font-mono bg-white dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE] mb-1">
                    Al
                  </label>
                  <input
                    type="date"
                    value={dlEnd}
                    min={dlStart || undefined}
                    onClick={openNativeDatePicker}
                    onChange={(e) => setDlEnd(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 text-xs sm:text-sm font-mono bg-white dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE]"
                  />
                </div>
              </div>

              {(() => {
                const safeEnd = dlEnd >= dlStart ? dlEnd : dlStart;
                const scopedCount = sessions.filter(
                  (s) => s.date >= dlStart && s.date <= safeEnd
                ).length;
                return (
                  <div className="text-xs text-[#6B635B] dark:text-[#B8B0A6] bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl px-3.5 py-2.5 flex items-center justify-between">
                    <span>Periodo: {formatDateIT(dlStart)} → {formatDateIT(safeEnd)}</span>
                    <strong className="font-mono text-[#2D251F] dark:text-[#F5F3EE]">
                      {scopedCount} turni
                    </strong>
                  </div>
                );
              })()}

              {!dlIncludePunches && !dlIncludeTotals && (
                <p className="text-xs font-medium text-[#D63F34] text-center">
                  Seleziona almeno una voce (Timbrature o Totale Ore).
                </p>
              )}

              {(() => {
                const canDownload =
                  Boolean(dlStart && dlEnd) && (dlIncludePunches || dlIncludeTotals);
                const buildPersonalReportArgs = () => {
                  const safeEnd = dlEnd >= dlStart ? dlEnd : dlStart;
                  const personalSummary = computeEmployeeSummary(
                    employee,
                    myLogs,
                    leaves,
                    dlStart,
                    safeEnd,
                    latePenaltyConfig,
                    company
                  );
                  const scopedSessions = sessions.filter(
                    (s) => s.date >= dlStart && s.date <= safeEnd
                  );
                  const scopedLeaves = myLeaves.filter(
                    (l) => l.endDate >= dlStart && l.startDate <= safeEnd
                  );
                  const payrollRows = buildDailyTimesheetRows(
                    [employee],
                    myLogs,
                    myLeaves,
                    dlStart,
                    safeEnd,
                    'all',
                    Date.now(),
                    latePenaltyConfig,
                    company
                  );
                  return {
                    safeEnd,
                    personalSummary,
                    scopedSessions,
                    scopedLeaves,
                    payrollRows,
                  };
                };

                return (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                    <button
                      type="button"
                      disabled={!canDownload}
                      onClick={() => {
                        const safeEnd = dlEnd >= dlStart ? dlEnd : dlStart;
                        if (dlIncludeTotals) {
                          const {
                            personalSummary,
                            scopedSessions,
                            scopedLeaves,
                            payrollRows,
                          } = buildPersonalReportArgs();
                          exportReportExcel(
                            [personalSummary],
                            scopedSessions,
                            scopedLeaves,
                            payrollRows,
                            dlStart,
                            safeEnd,
                            dlIncludePunches
                              ? {
                                  includePunchesSheet: true,
                                  employees: [employee],
                                  allSessions: sessions,
                                  selectedEmployeeId: employee.id,
                                  company,
                                  allLeaves: myLeaves,
                                }
                              : undefined
                          );
                        } else {
                          exportPunchesExcel(
                            [employee],
                            sessions,
                            dlStart,
                            safeEnd,
                            employee.id,
                            company,
                            myLeaves
                          );
                        }
                        setDownloadModalOpen(false);
                      }}
                      className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-xl transition-colors"
                    >
                      <FileSpreadsheet className="w-4 h-4 shrink-0" />
                      Excel (.xlsx)
                    </button>
                    <button
                      type="button"
                      disabled={!canDownload}
                      onClick={() => {
                        const safeEnd = dlEnd >= dlStart ? dlEnd : dlStart;
                        if (dlIncludeTotals) {
                          const {
                            personalSummary,
                            scopedSessions,
                            scopedLeaves,
                            payrollRows,
                          } = buildPersonalReportArgs();
                          exportReportPDF(
                            company,
                            [personalSummary],
                            scopedSessions,
                            scopedLeaves,
                            dlStart,
                            safeEnd,
                            {
                              includeTotals: true,
                              includePunches: dlIncludePunches,
                              payrollRows,
                              ...(dlIncludePunches
                                ? {
                                    punchEmployee: employee,
                                    punchSessions: sessions,
                                    punchLeaves: myLeaves,
                                  }
                                : {}),
                            }
                          );
                        } else {
                          exportEmployeePunchesPDF(
                            company,
                            employee,
                            sessions,
                            dlStart,
                            safeEnd,
                            myLeaves
                          );
                        }
                        setDownloadModalOpen(false);
                      }}
                      className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#2D251F] dark:bg-[#D63F34] hover:opacity-90 disabled:opacity-50 rounded-xl transition-opacity"
                    >
                      <FileText className="w-4 h-4 shrink-0" />
                      PDF
                    </button>
                    <button
                      type="button"
                      disabled={!canDownload}
                      onClick={() => {
                        const safeEnd = dlEnd >= dlStart ? dlEnd : dlStart;
                        if (dlIncludeTotals) {
                          const {
                            personalSummary,
                            scopedSessions,
                            scopedLeaves,
                            payrollRows,
                          } = buildPersonalReportArgs();
                          exportReportCSV(
                            [personalSummary],
                            scopedSessions,
                            payrollRows,
                            dlStart,
                            safeEnd,
                            scopedLeaves,
                            dlIncludePunches
                              ? {
                                  includePunchesForEmployee: {
                                    employee,
                                    allSessions: sessions,
                                    company,
                                    allLeaves: myLeaves,
                                  },
                                }
                              : undefined
                          );
                        } else {
                          exportEmployeePunchesCSV(
                            employee,
                            sessions,
                            dlStart,
                            safeEnd,
                            company,
                            myLeaves
                          );
                        }
                        setDownloadModalOpen(false);
                      }}
                      className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE] bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] hover:bg-[#ECECE9] dark:hover:bg-[#332D27] disabled:opacity-50 rounded-xl transition-colors"
                    >
                      <Download className="w-4 h-4 shrink-0" />
                      CSV
                    </button>
                  </div>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* TOP 3-DOTS MENU MODALS (BADGE, FACE ID, PASSWORD, PRIVACY, CONTRACT) */}
      {activeMenuModal && (
        <div
          className="fixed inset-0 z-50 bg-[#2D251F]/70 backdrop-blur-xs flex items-end sm:items-center justify-center p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) onCloseMenuModal?.();
          }}
        >
          <div className="bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl max-w-md w-full shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-5 py-3.5 border-b border-[#EFEFED] dark:border-[#332D27] flex items-center justify-between gap-3 shrink-0">
              <h2 className="text-sm font-bold text-[#2D251F] dark:text-[#F5F3EE]">
                {activeMenuModal === 'badge' || activeMenuModal === 'contract'
                  ? 'Badge Digitale e Contratto'
                  : activeMenuModal === 'biometric'
                    ? 'Sblocco con Face ID / Impronta'
                    : activeMenuModal === 'password'
                      ? 'Cambia Password Personale'
                      : 'Privacy GDPR, GPS & Cookie'}
              </h2>
              <button
                type="button"
                onClick={() => onCloseMenuModal?.()}
                className="p-1.5 text-[#6B635B] hover:text-[#2D251F] dark:hover:text-[#F5F3EE] rounded-lg"
                aria-label="Chiudi finestra"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 sm:p-5 overflow-y-auto space-y-4">
              {(activeMenuModal === 'badge' || activeMenuModal === 'contract') && (
                <div className="space-y-4">
                  <section className="relative overflow-hidden bg-[#2D251F] text-white rounded-2xl p-5 space-y-5">
                    <div className="flex items-center justify-between gap-4">
                      <div className="flex items-center gap-2.5 text-xs font-medium text-[#E5E5E4] min-w-0">
                        {company.logoDataUrl ? (
                          <img
                            src={company.logoDataUrl}
                            alt={`Logo ${company.companyName}`}
                            className="h-6 w-auto max-w-[72px] object-contain rounded bg-white p-0.5 shrink-0"
                          />
                        ) : (
                          <BrandMark className="w-5 h-5 shrink-0" />
                        )}
                        <span className="truncate">Badge Digitale Aziendale</span>
                      </div>
                      <QrCode className="w-5 h-5 text-[#E6A100] shrink-0" />
                    </div>

                    <div className="flex items-center gap-4">
                      <div className="w-14 h-14 rounded-2xl bg-[#E6A100] text-[#2D251F] flex items-center justify-center text-lg font-bold shrink-0">
                        {initials}
                      </div>
                      <div className="min-w-0">
                        <div className="text-lg font-bold truncate">
                          {employee.firstName} {employee.lastName}
                        </div>
                        <p className="text-xs text-[#E5E5E4] truncate mt-0.5">
                          {employee.email}
                        </p>
                      </div>
                    </div>

                    <div className="border-t border-white/15 pt-4 grid grid-cols-2 gap-4 text-xs">
                      <div className="min-w-0">
                        <div className="text-[#E5E5E4]/75">Matricola</div>
                        <div className="font-mono font-semibold text-sm text-white mt-0.5 tabular-nums truncate">
                          {employee.badgeCode}
                        </div>
                      </div>
                      <div className="min-w-0">
                        <div className="text-[#E5E5E4]/75">Reparto</div>
                        <div className="font-semibold text-sm text-white mt-0.5 truncate">
                          {employee.department}
                        </div>
                      </div>
                      <div className="col-span-2 min-w-0">
                        <div className="text-[#E5E5E4]/75">Azienda</div>
                        <div className="font-semibold text-sm text-white mt-0.5 break-words">
                          {company.companyName}
                        </div>
                      </div>
                    </div>
                  </section>

                  <dl className="divide-y divide-[#EFEFED] dark:divide-[#332D27] text-sm border border-[#EFEFED] dark:border-[#332D27] rounded-xl overflow-hidden">
                    <div className="px-4 py-3 flex items-center justify-between gap-4">
                      <dt className="text-xs text-[#6B635B] dark:text-[#B8B0A6] flex items-center gap-2">
                        <Briefcase className="w-3.5 h-3.5 text-[#6B635B] dark:text-[#B8B0A6]" />
                        Tipologia Contratto
                      </dt>
                      <dd className="font-semibold text-xs sm:text-sm text-[#2D251F] dark:text-[#F5F3EE] text-right">
                        {contractTypeLabel(employee.contractType)}
                      </dd>
                    </div>
                    <div className="px-4 py-3 flex items-center justify-between gap-4">
                      <dt className="text-xs text-[#6B635B] dark:text-[#B8B0A6]">Livello CCNL</dt>
                      <dd className="font-medium text-xs text-[#2D251F] dark:text-[#F5F3EE] text-right">
                        {employee.ccnlLevel}
                      </dd>
                    </div>
                    <div className="px-4 py-3 flex items-center justify-between gap-4">
                      <dt className="text-xs text-[#6B635B] dark:text-[#B8B0A6]">Orario Settimanale</dt>
                      <dd className="font-mono font-medium text-xs sm:text-sm text-[#2D251F] dark:text-[#F5F3EE] tabular-nums text-right">
                        <div>{employee.weeklyHours} h / {employee.workDaysPerWeek} gg</div>
                        <div className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">
                          Media: {formatHours(dailyStandardHours)} h/giorno
                        </div>
                      </dd>
                    </div>
                    <div className="px-4 py-3 flex items-center justify-between gap-4">
                      <dt className="text-xs text-[#6B635B] dark:text-[#B8B0A6]">Saldo Ferie Attuale</dt>
                      <dd className="font-mono font-semibold text-xs sm:text-sm text-emerald-700 dark:text-emerald-400 tabular-nums text-right">
                        {formatHours(summary.vacationBalanceHours)} h{' '}
                        <span className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">
                          ({summary.vacationBalanceDays.toFixed(2).replace('.', ',')} gg)
                        </span>
                      </dd>
                    </div>
                    <div className="px-4 py-3 flex items-center justify-between gap-4">
                      <dt className="text-xs text-[#6B635B] dark:text-[#B8B0A6]">Saldo Permessi / ROL</dt>
                      <dd className="font-mono font-semibold text-xs sm:text-sm text-[#2D251F] dark:text-[#F5F3EE] tabular-nums text-right">
                        {formatHours(summary.permitBalanceHours)} h
                      </dd>
                    </div>
                    <div className="px-4 py-3 flex items-center justify-between gap-4 bg-[#F7F7F5] dark:bg-[#26221E]">
                      <dt className="text-xs text-[#6B635B] dark:text-[#B8B0A6]">Ore Extra / Straordinari</dt>
                      <dd className="font-mono font-semibold text-xs sm:text-sm text-[#B57B00] dark:text-[#E6A100] tabular-nums text-right">
                        <div>{formatHours(summary.overtimeHours)} h</div>
                        {pendingOvertimeHours > 0 && (
                          <div className="text-[11px] font-medium text-amber-700 dark:text-amber-400">
                            +{formatHours(pendingOvertimeHours)} h in attesa ok
                          </div>
                        )}
                      </dd>
                    </div>
                    <div className="px-4 py-3 flex items-center justify-between gap-4">
                      <dt className="text-xs text-[#6B635B] dark:text-[#B8B0A6]">Data Assunzione</dt>
                      <dd className="font-mono font-medium text-xs sm:text-sm text-[#2D251F] dark:text-[#F5F3EE] tabular-nums text-right">
                        {formatDateIT(employee.hireDate)}
                      </dd>
                    </div>
                    {employee.contractEndDate && (
                      <div className="px-4 py-3 flex items-center justify-between gap-4">
                        <dt className="text-xs text-[#6B635B] dark:text-[#B8B0A6]">Scadenza Contratto</dt>
                        <dd className="font-mono font-medium text-xs sm:text-sm text-[#2D251F] dark:text-[#F5F3EE] tabular-nums text-right">
                          {formatDateIT(employee.contractEndDate)}
                        </dd>
                      </div>
                    )}
                  </dl>
                </div>
              )}

              {activeMenuModal === 'biometric' && (
                <div className="space-y-4">
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-xl bg-[#E6A100]/20 text-[#2D251F] dark:text-[#E6A100] flex items-center justify-center shrink-0">
                      <Fingerprint className="w-5 h-5" />
                    </div>
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="text-sm font-bold text-[#2D251F] dark:text-[#F5F3EE]">
                          Accesso Rapido Biometrico
                        </span>
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-lg text-[11px] font-bold ${
                            bioEnrolledForMe
                              ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                              : 'bg-[#ECECE9] dark:bg-[#26221E] text-[#6B635B] dark:text-[#B8B0A6] border border-[#E4E2DD] dark:border-[#332D27]'
                          }`}
                        >
                          {bioEnrolledForMe ? 'Attivo' : 'Disattivato'}
                        </span>
                      </div>
                      <p className="text-xs text-[#6B635B] dark:text-[#B8B0A6] leading-relaxed">
                        {bioEnrolledForMe
                          ? 'Attivo su questo dispositivo: all’apertura dell’app ti verrà chiesto Face ID o l’impronta digitale per sbloccare la sessione.'
                          : 'Proteggi la tua sessione su questo telefono o computer usando Face ID, Touch ID o impronta digitale.'}
                      </p>
                    </div>
                  </div>

                  {bioMessage && (
                    <div
                      className={`text-xs rounded-xl p-3 border ${
                        bioMessage.kind === 'success'
                          ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                          : 'bg-[#D63F34]/10 border-[#D63F34]/30 text-[#9E261E] dark:text-[#FFB4AC]'
                      }`}
                    >
                      {bioMessage.text}
                    </div>
                  )}

                  {bioBlockedInIframe && !bioEnrolledForMe && (
                    <div className="text-xs bg-[#E6A100]/15 border border-[#E6A100]/40 text-[#5C4100] dark:text-[#F8D477] rounded-xl p-3 space-y-2">
                      <p className="leading-relaxed">
                        Stai aprendo l’app dentro un riquadro di anteprima: per motivi di sicurezza del telefono, <strong>Face ID / Impronta</strong> può essere attivato solo aprendo l’app direttamente in <strong>Safari o Chrome</strong>.
                      </p>
                      {typeof window !== 'undefined' && (
                        <a
                          href={window.location.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#2D251F] dark:bg-[#D63F34] rounded-xl hover:opacity-90 transition-opacity"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          Apri nel browser (Safari / Chrome)
                        </a>
                      )}
                    </div>
                  )}

                  {bioSupported === false && !bioBlockedInIframe && (
                    <p className="text-xs text-[#6B635B] dark:text-[#B8B0A6] bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl p-3">
                      Sensore biometrico non rilevato su questo dispositivo/browser: verifica di avere Face ID, Touch ID o impronta configurati su iOS / Android e di usare HTTPS in Safari o Chrome.
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    {bioEnrolledForMe ? (
                      <>
                        {onLockApp && (
                          <button
                            type="button"
                            onClick={() => {
                              onCloseMenuModal?.();
                              onLockApp();
                            }}
                            className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#2D251F] dark:bg-[#3A322B] rounded-xl hover:bg-[#1F1915] transition-colors whitespace-nowrap"
                          >
                            <Lock className="w-3.5 h-3.5" />
                            Blocca ora
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={handleDisableBiometrics}
                          className="min-h-[44px] inline-flex items-center justify-center px-4 py-2 text-xs font-semibold text-[#D63F34] bg-[#D63F34]/10 rounded-xl hover:bg-[#D63F34]/15 transition-colors whitespace-nowrap"
                        >
                          Disattiva
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={bioBusy || (!bioBlockedInIframe && bioSupported === false)}
                        onClick={() => void handleEnableBiometrics()}
                        className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-[#2D251F] bg-[#E6A100] rounded-xl hover:bg-[#CF8E00] disabled:opacity-50 transition-colors"
                      >
                        <Fingerprint className="w-4 h-4" />
                        {bioBusy
                          ? 'Configurazione in corso...'
                          : 'Attiva Face ID / Impronta'}
                      </button>
                    )}
                  </div>
                </div>
              )}

              {activeMenuModal === 'password' && (
                <div className="space-y-4">
                  <p className="text-xs text-[#6B635B] dark:text-[#B8B0A6] leading-relaxed">
                    Imposta una nuova password personale per il tuo accesso con email ({employee.email}).
                  </p>

                  {passwordMsg && (
                    <div
                      className={`text-xs rounded-xl p-3 border font-medium ${
                        passwordMsg.kind === 'success'
                          ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                          : 'bg-[#D63F34]/10 border-[#D63F34]/30 text-[#9E261E] dark:text-[#FFB4AC]'
                      }`}
                    >
                      {passwordMsg.text}
                    </div>
                  )}

                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setPasswordMsg(null);
                      if (!newPasswordRules.isValid) {
                        setPasswordMsg({ kind: 'error', text: PASSWORD_POLICY_ERROR });
                        return;
                      }
                      if (newPasswordInput !== confirmPasswordInput) {
                        setPasswordMsg({
                          kind: 'error',
                          text: 'Le due password non coincidono. Controlla e riprova.',
                        });
                        return;
                      }
                      const currentUser = auth.currentUser;
                      if (!currentUser) {
                        setPasswordMsg({
                          kind: 'error',
                          text: 'Sessione non attiva: effettua di nuovo il login.',
                        });
                        return;
                      }
                      setPasswordBusy(true);
                      try {
                        if (needsReauthForPassword && currentPasswordInput && currentUser.email) {
                          const cred = EmailAuthProvider.credential(
                            currentUser.email,
                            currentPasswordInput
                          );
                          await reauthenticateWithCredential(currentUser, cred);
                        }
                        await updatePassword(currentUser, newPasswordInput);
                        if (employee.mustChangePassword) {
                          await updateDoc(doc(db, 'employees', employee.id), {
                            mustChangePassword: false,
                            updatedAt: serverTimestamp(),
                          }).catch(() => {});
                          onEmployeeUpdated?.({ ...employee, mustChangePassword: false });
                        }
                        setNewPasswordInput('');
                        setConfirmPasswordInput('');
                        setShowConfirmPasswordInput(false);
                        setCurrentPasswordInput('');
                        setNeedsReauthForPassword(false);
                        setPasswordMsg({
                          kind: 'success',
                          text: 'Password aggiornata con successo!',
                        });
                      } catch (err) {
                        const code =
                          typeof err === 'object' && err && 'code' in err
                            ? String((err as { code?: unknown }).code)
                            : '';
                        if (code === 'auth/requires-recent-login') {
                          setNeedsReauthForPassword(true);
                          setPasswordMsg({
                            kind: 'error',
                            text: 'Per sicurezza inserisci qui sotto la tua password attuale e poi premi di nuovo "Aggiorna Password".',
                          });
                        } else if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
                          setPasswordMsg({
                            kind: 'error',
                            text: 'La password attuale inserita non è corretta.',
                          });
                        } else {
                          setPasswordMsg({
                            kind: 'error',
                            text:
                              err instanceof Error
                                ? err.message
                                : 'Impossibile aggiornare la password.',
                          });
                        }
                      } finally {
                        setPasswordBusy(false);
                      }
                    }}
                    className="space-y-3"
                  >
                    {needsReauthForPassword && (
                      <div>
                        <label className="block text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE] mb-1">
                          Password attuale
                        </label>
                        <input
                          type="password"
                          required
                          value={currentPasswordInput}
                          onChange={(e) => setCurrentPasswordInput(e.target.value)}
                          placeholder="Inserisci la password attuale"
                          className="w-full min-h-[42px] px-3 py-2 text-sm bg-white dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE]"
                        />
                      </div>
                    )}

                    <div>
                      <label className="block text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE] mb-1">
                        Nuova Password
                      </label>
                      <div className="relative">
                        <input
                          type={showNewPasswordInput ? 'text' : 'password'}
                          autoComplete="new-password"
                          required
                          value={newPasswordInput}
                          onChange={(e) => setNewPasswordInput(e.target.value)}
                          placeholder="Min. 8 caratteri, 1 Maiuscola, 1 Numero, 1 Speciale"
                          className="w-full min-h-[44px] pl-3 pr-10 py-2 text-sm bg-white dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE]"
                        />
                        <button
                          type="button"
                          onClick={() => setShowNewPasswordInput((p) => !p)}
                          aria-label={showNewPasswordInput ? 'Nascondi password' : 'Mostra password'}
                          className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-[#6B635B] dark:text-[#B8B0A6]"
                        >
                          {showNewPasswordInput ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE] mb-1">
                        Conferma Nuova Password
                      </label>
                      <div className="relative">
                        <input
                          type={showConfirmPasswordInput ? 'text' : 'password'}
                          autoComplete="new-password"
                          required
                          value={confirmPasswordInput}
                          onChange={(e) => setConfirmPasswordInput(e.target.value)}
                          placeholder="Ripeti esattamente la nuova password"
                          className="w-full min-h-[44px] pl-3 pr-10 py-2 text-sm bg-white dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE]"
                        />
                        <button
                          type="button"
                          onClick={() => setShowConfirmPasswordInput((p) => !p)}
                          aria-label={showConfirmPasswordInput ? 'Nascondi password di conferma' : 'Mostra password di conferma'}
                          className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-[#6B635B] dark:text-[#B8B0A6]"
                        >
                          {showConfirmPasswordInput ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                      {confirmPasswordInput.length > 0 && (
                        <p
                          className={`mt-1 text-[11px] font-semibold flex items-center gap-1 ${
                            newPasswordInput === confirmPasswordInput
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-[#D63F34] dark:text-[#FFB4AC]'
                          }`}
                        >
                          {newPasswordInput === confirmPasswordInput ? (
                            <>
                              <Check className="w-3 h-3 shrink-0" />
                              <span>Le password coincidono</span>
                            </>
                          ) : (
                            <span>Le password non coincidono</span>
                          )}
                        </p>
                      )}
                    </div>

                    {newPasswordInput.length > 0 && (
                      <div className="bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl p-2.5 grid grid-cols-2 gap-1.5 text-[11px]">
                        <div className={`flex items-center gap-1.5 ${newPasswordRules.minLength ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : 'text-[#6B635B] dark:text-[#B8B0A6]'}`}>
                          {newPasswordRules.minLength ? <Check className="w-3 h-3 shrink-0" /> : <Circle className="w-3 h-3 shrink-0" />}
                          <span>8+ caratteri</span>
                        </div>
                        <div className={`flex items-center gap-1.5 ${newPasswordRules.hasUppercase ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : 'text-[#6B635B] dark:text-[#B8B0A6]'}`}>
                          {newPasswordRules.hasUppercase ? <Check className="w-3 h-3 shrink-0" /> : <Circle className="w-3 h-3 shrink-0" />}
                          <span>1 Maiuscola</span>
                        </div>
                        <div className={`flex items-center gap-1.5 ${newPasswordRules.hasDigit ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : 'text-[#6B635B] dark:text-[#B8B0A6]'}`}>
                          {newPasswordRules.hasDigit ? <Check className="w-3 h-3 shrink-0" /> : <Circle className="w-3 h-3 shrink-0" />}
                          <span>1 Numero</span>
                        </div>
                        <div className={`flex items-center gap-1.5 ${newPasswordRules.hasSpecial ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : 'text-[#6B635B] dark:text-[#B8B0A6]'}`}>
                          {newPasswordRules.hasSpecial ? <Check className="w-3 h-3 shrink-0" /> : <Circle className="w-3 h-3 shrink-0" />}
                          <span>1 Speciale</span>
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="submit"
                        disabled={passwordBusy}
                        className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#2D251F] dark:bg-[#D63F34] rounded-xl hover:opacity-90 disabled:opacity-50"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        {passwordBusy ? 'Salvataggio...' : 'Aggiorna Password'}
                      </button>
                      <button
                        type="button"
                        disabled={passwordBusy}
                        onClick={async () => {
                          setPasswordMsg(null);
                          setPasswordBusy(true);
                          try {
                            const res = await sendPasswordResetWithReturn(employee.email, '/');
                            setPasswordMsg({
                              kind: 'success',
                              text: res.usedContinueUrl
                                ? `Link di reset inviato a ${employee.email}. Dopo aver cambiato password clicca "Continua" per tornare subito all’app.`
                                : `Link di reset inviato a ${employee.email}.`,
                            });
                          } catch (err) {
                            setPasswordMsg({
                              kind: 'error',
                              text:
                                err instanceof Error
                                  ? err.message
                                  : 'Impossibile inviare il link di reset.',
                            });
                          } finally {
                            setPasswordBusy(false);
                          }
                        }}
                        className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE] bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl hover:bg-[#ECECE9]"
                      >
                        <Mail className="w-3.5 h-3.5" />
                        Via Email
                      </button>
                    </div>
                  </form>
                </div>
              )}

              {activeMenuModal === 'privacy' && (
                <div className="space-y-4">
                  <p className="text-xs text-[#6B635B] dark:text-[#B8B0A6] leading-relaxed">
                    {employee.privacyConsentAt
                      ? `Consenso registrato (${formatDateIT(employee.privacyConsentAt.slice(0, 10))}) · Policy v.${employee.privacyPolicyVersion || '2026.1'}.`
                      : 'Consulta in qualsiasi momento le informative ai sensi del Reg. UE 2016/679 e dell’Art. 4 Statuto dei Lavoratori.'}
                  </p>
                  <div className="grid grid-cols-1 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        onCloseMenuModal?.();
                        onOpenLegalModal?.('privacy');
                      }}
                      className="min-h-[44px] px-4 py-2.5 text-xs font-semibold text-left flex items-center justify-between text-[#2D251F] dark:text-[#F5F3EE] bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl hover:bg-[#ECECE9] dark:hover:bg-[#332D27]"
                    >
                      <span>Informativa Privacy GDPR</span>
                      <ChevronRight className="w-4 h-4 opacity-60" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onCloseMenuModal?.();
                        onOpenLegalModal?.('gps');
                      }}
                      className="min-h-[44px] px-4 py-2.5 text-xs font-semibold text-left flex items-center justify-between text-[#2D251F] dark:text-[#F5F3EE] bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl hover:bg-[#ECECE9] dark:hover:bg-[#332D27]"
                    >
                      <span>Informativa GPS &amp; Art. 4 Statuto Lavoratori</span>
                      <ChevronRight className="w-4 h-4 opacity-60" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onCloseMenuModal?.();
                        onOpenLegalModal?.('cookies');
                      }}
                      className="min-h-[44px] px-4 py-2.5 text-xs font-semibold text-left flex items-center justify-between text-[#2D251F] dark:text-[#F5F3EE] bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl hover:bg-[#ECECE9] dark:hover:bg-[#332D27]"
                    >
                      <span>Preferenze Cookie Tecnici</span>
                      <ChevronRight className="w-4 h-4 opacity-60" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <QrScannerModal
        open={scannerOpen}
        nextPunchType={nextPunchType}
        terminals={terminals}
        allTerminals={allTerminals}
        employee={employee}
        totpCheckEnabled={Boolean(company?.totpCheckEnabled)}
        gpsRandomCodeEnabled={Boolean(company?.gpsRandomCodeEnabled ?? true)}
        onClose={() => setScannerOpen(false)}
        onScanSuccess={handleScanSuccess}
      />
    </div>
  );
}
