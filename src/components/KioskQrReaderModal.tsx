import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import {
  Camera,
  CheckCircle2,
  FlipHorizontal2,
  QrCode,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type { Employee, PunchType, Terminal, WorkSession } from '../types';
import { recordAuditLog } from '../utils/audit';
import { formatIsoDate, formatTimeIT } from '../utils/calculations';
import { getAnchoredNow, syncServerTime } from '../utils/offlineQueue';
import {
  resolveEffectiveTotpSeed,
  TOTP_PERIOD_SECONDS,
  verifyTotpWithGrace,
} from '../utils/totp';

interface KioskQrReaderModalProps {
  open: boolean;
  companyId: string;
  companyName: string;
  currentUserEmail: string;
  currentUserUid: string;
  terminals: Terminal[];
  employees: Employee[];
  openSessionByEmployeeId: Map<string, WorkSession>;
  onClose: () => void;
  onPunchRecorded?: (message: string) => void;
}

interface ScanOutcome {
  kind: 'success' | 'error';
  title: string;
  detail: string;
  punchType?: PunchType;
  timestampMs: number;
}

export function KioskQrReaderModal({
  open,
  companyId,
  companyName,
  currentUserEmail,
  currentUserUid,
  terminals,
  employees,
  openSessionByEmployeeId,
  onClose,
  onPunchRecorded,
}: KioskQrReaderModalProps) {
  const rawId = useId().replace(/:/g, '');
  const readerId = `kiosk_qr_reader_${rawId}`;
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const processingRef = useRef(false);
  const lastScannedRef = useRef<{ key: string; atMs: number }>({
    key: '',
    atMs: 0,
  });

  const activeTerminals = useMemo(
    () => terminals.filter((t) => t.active),
    [terminals]
  );

  const [selectedTerminalId, setSelectedTerminalId] = useState<string>('');
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('user');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [outcome, setOutcome] = useState<ScanOutcome | null>(null);

  useEffect(() => {
    if (!open) return;
    if (activeTerminals.length === 0) {
      setSelectedTerminalId('');
      return;
    }
    if (!selectedTerminalId || !activeTerminals.some((t) => t.id === selectedTerminalId)) {
      setSelectedTerminalId(activeTerminals[0].id);
    }
  }, [open, activeTerminals, selectedTerminalId]);

  const selectedTerminal = useMemo(
    () => activeTerminals.find((t) => t.id === selectedTerminalId) ?? activeTerminals[0] ?? null,
    [activeTerminals, selectedTerminalId]
  );

  const openSessionRef = useRef(openSessionByEmployeeId);
  openSessionRef.current = openSessionByEmployeeId;
  const employeesRef = useRef(employees);
  employeesRef.current = employees;
  const selectedTerminalRef = useRef(selectedTerminal);
  selectedTerminalRef.current = selectedTerminal;
  const activeTerminalsRef = useRef(activeTerminals);
  activeTerminalsRef.current = activeTerminals;

  const stopCamera = useCallback(async () => {
    const inst = scannerRef.current;
    if (inst) {
      try {
        if (inst.isScanning) {
          await inst.stop();
        }
        inst.clear();
      } catch {
        // ignore stop errors
      }
      scannerRef.current = null;
    }
    setCameraActive(false);
  }, []);

  const handleDecodedDynamicQr = useCallback(
    async (decodedText: string) => {
      const trimmed = decodedText.trim();
      const nowMs = Date.now();
      if (
        lastScannedRef.current.key === trimmed &&
        nowMs - lastScannedRef.current.atMs < 3500
      ) {
        return;
      }
      if (processingRef.current) return;

      lastScannedRef.current = { key: trimmed, atMs: nowMs };
      processingRef.current = true;

      try {
        const terminal = selectedTerminalRef.current;
        if (!terminal) {
          setOutcome({
            kind: 'error',
            title: 'Nessun terminale attivo selezionato',
            detail: 'Attiva almeno un terminale QR prima di usare il Lettore Sede.',
            timestampMs: nowMs,
          });
          return;
        }

        const parts = trimmed.split(':');
        if (parts.length !== 5 || parts[0].toUpperCase() !== 'PRESENZA_EMP_DYN') {
          setOutcome({
            kind: 'error',
            title: 'QR Code non compatibile',
            detail:
              'Questo lettore accetta solo il QR Dinamico Personale mostrato nell’app del dipendente.',
            timestampMs: nowMs,
          });
          return;
        }

        const [, qrCompanyId, employeeId, , code6] = parts;
        const normalizedCompanyId = companyId || 'main';
        if (qrCompanyId !== normalizedCompanyId) {
          setOutcome({
            kind: 'error',
            title: 'QR di un’altra azienda',
            detail: 'Il badge QR scansionato non appartiene a questa azienda.',
            timestampMs: nowMs,
          });
          return;
        }

        const emp = employeesRef.current.find((e) => e.id === employeeId);
        if (!emp) {
          setOutcome({
            kind: 'error',
            title: 'Dipendente non trovato',
            detail: 'Profilo non presente nell’organico aziendale.',
            timestampMs: nowMs,
          });
          return;
        }

        if (emp.status !== 'active') {
          setOutcome({
            kind: 'error',
            title: 'Account dipendente non attivo',
            detail: `${emp.firstName} ${emp.lastName} risulta attualmente "${emp.status}".`,
            timestampMs: nowMs,
          });
          return;
        }

        if (typeof navigator !== 'undefined' && navigator.onLine) {
          await syncServerTime();
        }
        const anchoredNowMs = getAnchoredNow().anchoredNowMs;

        // Verify employee TOTP against selected terminal (plus fallback to other active terminals if employee has no personal totpSeed)
        let verified = false;
        const primarySeed = resolveEffectiveTotpSeed(terminal, emp);
        const primaryCheck = await verifyTotpWithGrace(
          primarySeed,
          code6,
          anchoredNowMs,
          1
        );
        if (primaryCheck.valid) {
          verified = true;
        } else if (!emp.totpSeed) {
          for (const altTerm of activeTerminalsRef.current) {
            if (altTerm.id === terminal.id) continue;
            const altSeed = resolveEffectiveTotpSeed(altTerm, emp);
            const altCheck = await verifyTotpWithGrace(
              altSeed,
              code6,
              anchoredNowMs,
              1
            );
            if (altCheck.valid) {
              verified = true;
              break;
            }
          }
        }

        if (!verified) {
          setOutcome({
            kind: 'error',
            title: 'Codice QR Dinamico scaduto o non valido',
            detail: `Attendi il rinnovo automatico ogni ${TOTP_PERIOD_SECONDS}s sul telefono di ${emp.firstName} ${emp.lastName} e riprova.`,
            timestampMs: nowMs,
          });
          return;
        }

        const hasOpenShift = openSessionRef.current.has(emp.id);
        const nextType: PunchType = hasOpenShift ? 'OUT' : 'IN';
        const punchTimeMs = anchoredNowMs;
        const punchDate = formatIsoDate(new Date(punchTimeMs));
        const safeCompanyId =
          companyId && companyId !== 'main' && /^[a-zA-Z0-9_-]{1,128}$/.test(companyId)
            ? companyId
            : undefined;

        const payload: Record<string, unknown> = {
          employeeId: emp.id,
          uid: (emp.uid || currentUserUid).slice(0, 128),
          employeeName: `${emp.firstName} ${emp.lastName}`.trim().slice(0, 120) || 'Dipendente',
          badgeCode: (emp.badgeCode || 'BADGE').slice(0, 32),
          department: (emp.department || 'Generale').slice(0, 60),
          type: nextType,
          date: punchDate,
          timestampMs: punchTimeMs,
          terminalId: terminal.id,
          terminalName: (terminal.name || 'Lettore Sede').slice(0, 80),
          source: 'qr_camera',
          note: 'Timbratura da Lettore Sede (QR Dinamico)',
          geoStatus: 'not_required',
          totpVerified: true,
          validationStatus: 'valid',
          approvedBy: currentUserEmail.slice(0, 150),
          createdAt: serverTimestamp(),
        };
        if (safeCompanyId) {
          payload.companyId = safeCompanyId;
        }

        try {
          await addDoc(collection(db, 'attendanceLogs'), payload);
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, 'attendanceLogs');
          return;
        }

        void recordAuditLog({
          actorRole: 'ADMIN',
          action: 'KIOSK_DYNAMIC_PUNCH',
          severity: 'INFO',
          resource: `terminals/${terminal.id}`,
          details: `Timbratura ${nextType} via Lettore Sede per ${emp.firstName} ${emp.lastName} (${emp.badgeCode}) su ${terminal.name}`,
          companyId: safeCompanyId,
        });

        const msg = `${emp.firstName} ${emp.lastName}: ${
          nextType === 'IN' ? 'Entrata' : 'Uscita'
        } registrata alle ${formatTimeIT(punchTimeMs)} (${terminal.name}).`;

        setOutcome({
          kind: 'success',
          title: `${nextType === 'IN' ? 'Entrata' : 'Uscita'} confermata — ${emp.firstName} ${emp.lastName}`,
          detail: `${terminal.name} · ore ${formatTimeIT(punchTimeMs)} · Matricola ${emp.badgeCode}`,
          punchType: nextType,
          timestampMs: punchTimeMs,
        });
        onPunchRecorded?.(msg);
      } finally {
        window.setTimeout(() => {
          processingRef.current = false;
        }, 900);
      }
    },
    [companyId, currentUserEmail, currentUserUid, onPunchRecorded]
  );

  const startCamera = useCallback(async () => {
    setCameraError('');
    await stopCamera();
    if (!selectedTerminal) return;

    try {
      const html5Qr = new Html5Qrcode(readerId, {
        formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
        useBarCodeDetectorIfSupported: true,
        verbose: false,
      });
      scannerRef.current = html5Qr;
      await html5Qr.start(
        { facingMode },
        {
          fps: 12,
          qrbox: (vw: number, vh: number) => {
            const size = Math.max(180, Math.min(300, Math.floor(Math.min(vw, vh) * 0.72)));
            return { width: size, height: size };
          },
          disableFlip: false,
        },
        (decodedText) => {
          void handleDecodedDynamicQr(decodedText);
        },
        () => {
          // frame miss
        }
      );
      setCameraActive(true);
    } catch {
      setCameraActive(false);
      setCameraError(
        'Impossibile avviare la fotocamera del dispositivo. Verifica i permessi camera del browser oppure cambia fotocamera (Frontale/Posteriore).'
      );
    }
  }, [facingMode, handleDecodedDynamicQr, readerId, selectedTerminal, stopCamera]);

  useEffect(() => {
    if (!open) {
      void stopCamera();
      setOutcome(null);
      setCameraError('');
      processingRef.current = false;
      lastScannedRef.current = { key: '', atMs: 0 };
      return;
    }

    const timer = window.setTimeout(() => {
      void startCamera();
    }, 150);

    return () => {
      window.clearTimeout(timer);
      void stopCamera();
    };
  }, [open, startCamera, stopCamera]);

  useEffect(() => {
    if (!outcome) return undefined;
    const t = window.setTimeout(() => setOutcome(null), 6000);
    return () => window.clearTimeout(t);
  }, [outcome]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#2D251F]/70 dark:bg-black/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="kiosk-reader-title"
    >
      <div className="bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl max-w-xl w-full overflow-hidden shadow-2xl flex flex-col max-h-[92vh]">
        <div className="px-5 py-4 border-b border-[#EFEFED] dark:border-[#332D27] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#D63F34]/12 text-[#D63F34] flex items-center justify-center shrink-0">
              <QrCode className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3
                id="kiosk-reader-title"
                className="text-base font-bold text-[#2D251F] dark:text-[#F5F3EE] truncate"
              >
                Lettore Sede · QR Dinamico Dipendenti
              </h3>
              <p className="text-xs text-[#6B635B] dark:text-[#B8B0A6] truncate">
                {companyName} · Avvicina il QR Dinamico dallo smartphone per timbrare Entrata/Uscita
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi Lettore Sede"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[#6B635B] dark:text-[#B8B0A6] hover:bg-[#F7F7F5] dark:hover:bg-[#26221E]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          {activeTerminals.length === 0 ? (
            <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-4 text-xs text-amber-900 dark:text-amber-200">
              Nessun terminale attivo presente. Crea o riattiva almeno un terminale prima di avviare il Lettore Sede.
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex-1 min-w-[200px]">
                  <label className="block text-[11px] font-semibold text-[#6B635B] dark:text-[#B8B0A6] mb-1">
                    Postazione / Terminale Lettore
                  </label>
                  <select
                    value={selectedTerminal?.id || ''}
                    onChange={(e) => setSelectedTerminalId(e.target.value)}
                    className="w-full min-h-[40px] px-3 py-1.5 text-xs font-semibold bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE]"
                  >
                    {activeTerminals.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.location})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="pt-4 sm:pt-5">
                  <button
                    type="button"
                    onClick={() =>
                      setFacingMode((prev) =>
                        prev === 'user' ? 'environment' : 'user'
                      )
                    }
                    className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE] bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl hover:bg-[#ECECE9] dark:hover:bg-[#332D27] whitespace-nowrap"
                  >
                    <FlipHorizontal2 className="w-3.5 h-3.5 text-[#D63F34]" />
                    {facingMode === 'user' ? 'Camera Frontale' : 'Camera Posteriore'}
                  </button>
                </div>
              </div>

              <div className="relative rounded-2xl border border-[#E4E2DD] dark:border-[#332D27] bg-[#141210] overflow-hidden min-h-[260px] flex items-center justify-center">
                <div id={readerId} className="w-full" />
                {!cameraActive && !cameraError && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-[#E5E5E4] text-xs">
                    <Camera className="w-6 h-6" />
                    <span>Attivazione fotocamera Lettore Sede...</span>
                  </div>
                )}
              </div>

              {cameraError && (
                <div className="text-xs text-[#5C4100] dark:text-[#F8D477] bg-[#E6A100]/15 border border-[#E6A100]/40 rounded-xl p-3 flex items-center justify-between gap-3">
                  <span>{cameraError}</span>
                  <button
                    type="button"
                    onClick={() => void startCamera()}
                    className="font-semibold underline shrink-0"
                  >
                    Riprova
                  </button>
                </div>
              )}

              {outcome && (
                <div
                  role="status"
                  className={`rounded-xl border p-3.5 flex items-start gap-3 ${
                    outcome.kind === 'success'
                      ? 'bg-emerald-50 dark:bg-emerald-950/45 border-emerald-200 dark:border-emerald-800 text-emerald-950 dark:text-emerald-200'
                      : 'bg-[#D63F34]/10 border-[#D63F34]/35 text-[#9E261E] dark:text-[#FFB4AC]'
                  }`}
                >
                  {outcome.kind === 'success' ? (
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  ) : (
                    <ShieldAlert className="w-5 h-5 text-[#D63F34] shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0">
                    <div className="text-sm font-bold">{outcome.title}</div>
                    <div className="text-xs opacity-90 mt-0.5">{outcome.detail}</div>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between gap-2 text-[11px] text-[#6B635B] dark:text-[#B8B0A6] pt-1">
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  Verifica crittografica TOTP ({TOTP_PERIOD_SECONDS}s) + alternanza Entrata/Uscita automatica
                </span>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
