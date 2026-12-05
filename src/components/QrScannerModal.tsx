import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  ImageUp,
  KeyRound,
  Loader2,
  Lock,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import type { Employee, GeoStatus, PunchSource, PunchType, Terminal } from '../types';
import {
  calculateDistanceMeters,
  DEFAULT_GEOFENCE_METERS,
  requestBrowserPosition,
} from '../utils/geo';
import { getAnchoredNow, syncServerTime, type AnchoredClockSnapshot } from '../utils/offlineQueue';
import { decodeQrFromImageFile, parseQrPayload } from '../utils/qrImageDecoder';
import {
  getCachedEmployeeTotpSeed,
  getCachedTerminals,
  getCountdownVisualState,
  resolveEffectiveTotpSeed,
  TOTP_PERIOD_SECONDS,
  verifyTotpLocal,
} from '../utils/totp';

const GPS_RANDOM_CODE_TTL_SECONDS = 30;
const GPS_RANDOM_MAX_ATTEMPTS = 3;

function generateCryptoRandom6Digits(): string {
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    const buf = new Uint32Array(1);
    window.crypto.getRandomValues(buf);
    return String(100000 + (buf[0] % 900000));
  }
  return String(Math.floor(100000 + Math.random() * 900000));
}

export interface PunchGeoMetadata {
  geoStatus: GeoStatus;
  latitude?: number;
  longitude?: number;
  distanceMeters?: number;
}

export interface VerifiedPunchPayload {
  terminal: Terminal;
  source: PunchSource;
  note: string;
  geo: PunchGeoMetadata;
  totpCode: string;
  totpSeed: string;
  totpStep: number;
  totpRequired: boolean;
  anchoredClock: AnchoredClockSnapshot;
  isMockGps: boolean;
}

interface QrScannerModalProps {
  open: boolean;
  nextPunchType: PunchType;
  terminals: Terminal[];
  employee?: Employee | null;
  totpCheckEnabled?: boolean;
  gpsRandomCodeEnabled?: boolean;
  onClose: () => void;
  onScanSuccess: (payload: VerifiedPunchPayload) => Promise<void>;
}

interface VerifiedGpsSnapshot {
  geo: PunchGeoMetadata;
  accuracy: number;
  verifiedAtMs: number;
}

export function QrScannerModal({
  open,
  nextPunchType,
  terminals,
  employee = null,
  totpCheckEnabled = false,
  gpsRandomCodeEnabled = true,
  onClose,
  onScanSuccess,
}: QrScannerModalProps) {
  const rawId = useId().replace(/:/g, '');
  const readerId = `qr_reader_${rawId}`;
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const gpsCheckSeqRef = useRef(0);

  const [step, setStep] = useState<'scan' | 'totp'>('scan');
  const [selectedTerminal, setSelectedTerminal] = useState<Terminal | null>(null);
  const [detectedSource, setDetectedSource] = useState<PunchSource>('qr_camera');

  const [cameraError, setCameraError] = useState<string>('');
  const [cameraActive, setCameraActive] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [scanningFile, setScanningFile] = useState(false);
  const [validationError, setValidationError] = useState('');
  const [totpExpiredNotice, setTotpExpiredNotice] = useState(false);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  // GPS + QR gated automatic random verification code state
  const [gpsPresenceChecking, setGpsPresenceChecking] = useState(false);
  const [gpsPresenceError, setGpsPresenceError] = useState('');
  const [generatedRandomCode, setGeneratedRandomCode] = useState('');
  const [gpsCodeExpiresAtMs, setGpsCodeExpiresAtMs] = useState(0);
  const [gpsRemainingMs, setGpsRemainingMs] = useState(0);
  const [gpsCountdownSec, setGpsCountdownSec] = useState(0);
  const [gpsCodeAttempt, setGpsCodeAttempt] = useState(1);
  const [gpsCycleNotice, setGpsCycleNotice] = useState('');
  const [attemptResetNotice, setAttemptResetNotice] = useState('');
  const [displayTotpRemainingMs, setDisplayTotpRemainingMs] = useState(
    TOTP_PERIOD_SECONDS * 1000
  );
  const [verifiedGpsSnapshot, setVerifiedGpsSnapshot] = useState<VerifiedGpsSnapshot | null>(
    null
  );

  const requireDisplayTotp = Boolean(totpCheckEnabled);
  const requireGpsRandomCode =
    !requireDisplayTotp &&
    (Boolean(gpsRandomCodeEnabled) || detectedSource === 'qr_code_manual');

  // Merge live terminals with cached offline terminals so QR scanning works offline too,
  // while preferring live Firestore terminals whenever available online.
  const activeTerminals = (() => {
    const live = terminals.filter((t) => t.active);
    if (live.length > 0) return live;
    if (!isOnline || terminals.length === 0) {
      return getCachedTerminals().filter((t) => t.active);
    }
    return live;
  })();

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const resetGpsRandomState = useCallback(() => {
    gpsCheckSeqRef.current += 1;
    setGpsPresenceChecking(false);
    setGpsPresenceError('');
    setGeneratedRandomCode('');
    setGpsCodeExpiresAtMs(0);
    setGpsRemainingMs(0);
    setGpsCountdownSec(0);
    setGpsCodeAttempt(1);
    setGpsCycleNotice('');
    setVerifiedGpsSnapshot(null);
  }, []);

  const verifyPhysicalPresenceAndIssueCode = useCallback(
    async (terminal: Terminal) => {
      const seq = ++gpsCheckSeqRef.current;
      setGpsPresenceChecking(true);
      setGpsPresenceError('');
      setValidationError('');
      setGeneratedRandomCode('');
      setGpsCodeExpiresAtMs(0);
      setGpsCountdownSec(0);
      setVerifiedGpsSnapshot(null);
      setTotpCode('');

      try {
        if (typeof navigator !== 'undefined' && navigator.onLine) {
          await syncServerTime();
        }
        const anchored = getAnchoredNow();
        const currentCoords = await requestBrowserPosition(anchored.anchoredNowMs);

        if (seq !== gpsCheckSeqRef.current) return;

        if (currentCoords.isMockDetected) {
          throw new Error(
            currentCoords.mockReason ||
              'Rilevata posizione GPS simulata (Fake/Mock GPS): codice di presenza non generato.'
          );
        }

        const hasTerminalCoords =
          typeof terminal.latitude === 'number' &&
          typeof terminal.longitude === 'number' &&
          (terminal.latitude !== 0 || terminal.longitude !== 0);

        const dist = hasTerminalCoords
          ? calculateDistanceMeters(
              currentCoords.latitude,
              currentCoords.longitude,
              terminal.latitude!,
              terminal.longitude!
            )
          : undefined;

        if (terminal.geoEnabled) {
          const maxRadius = terminal.radiusMeters ?? DEFAULT_GEOFENCE_METERS;
          const effectiveDist =
            typeof dist === 'number'
              ? dist
              : calculateDistanceMeters(
                  currentCoords.latitude,
                  currentCoords.longitude,
                  terminal.latitude ?? 0,
                  terminal.longitude ?? 0
                );
          if (effectiveDist > maxRadius) {
            throw new Error(
              `Presenza fisica non rilevata nella zona timbratura: ti trovi a ${effectiveDist} m dalla sede "${terminal.name}" (raggio massimo consentito: ${maxRadius} m).`
            );
          }
        }

        // Code is ONLY generated after BOTH valid QR terminal resolution AND real non-mock GPS verification
        const randomCode = generateCryptoRandom6Digits();
        const nowMs = Date.now();
        const ttlMs = GPS_RANDOM_CODE_TTL_SECONDS * 1000;
        setVerifiedGpsSnapshot({
          geo: {
            geoStatus: 'verified',
            latitude: currentCoords.latitude,
            longitude: currentCoords.longitude,
            ...(typeof dist === 'number' ? { distanceMeters: dist } : {}),
          },
          accuracy: currentCoords.accuracy,
          verifiedAtMs: nowMs,
        });
        setGeneratedRandomCode(randomCode);
        setGpsCodeAttempt(1);
        setGpsCycleNotice('');
        setGpsCodeExpiresAtMs(nowMs + ttlMs);
        setGpsRemainingMs(ttlMs);
        setGpsCountdownSec(GPS_RANDOM_CODE_TTL_SECONDS);
      } catch (err) {
        if (seq !== gpsCheckSeqRef.current) return;
        setGeneratedRandomCode('');
        setVerifiedGpsSnapshot(null);
        setGpsCodeExpiresAtMs(0);
        setGpsRemainingMs(0);
        setGpsCountdownSec(0);
        setGpsCodeAttempt(1);
        setGpsCycleNotice('');
        setGpsPresenceError(
          err instanceof Error
            ? err.message
            : 'Impossibile rilevare la presenza fisica via GPS per generare il codice.'
        );
      } finally {
        if (seq === gpsCheckSeqRef.current) {
          setGpsPresenceChecking(false);
        }
      }
    },
    []
  );

  const handleManualNextAttempt = useCallback(() => {
    if (!selectedTerminal || gpsCodeAttempt >= GPS_RANDOM_MAX_ATTEMPTS) return;
    let nextCode = generateCryptoRandom6Digits();
    for (let i = 0; i < 5 && nextCode === generatedRandomCode; i++) {
      nextCode = generateCryptoRandom6Digits();
    }
    const nextAttempt = gpsCodeAttempt + 1;
    const ttlMs = GPS_RANDOM_CODE_TTL_SECONDS * 1000;
    setTotpCode('');
    setValidationError('');
    setGeneratedRandomCode(nextCode);
    setGpsCodeAttempt(nextAttempt);
    setGpsCodeExpiresAtMs(Date.now() + ttlMs);
    setGpsRemainingMs(ttlMs);
    setGpsCountdownSec(GPS_RANDOM_CODE_TTL_SECONDS);
    setGpsCycleNotice(
      `Nuovo codice generato (Tentativo ${nextAttempt} di ${GPS_RANDOM_MAX_ATTEMPTS}).`
    );
  }, [selectedTerminal, gpsCodeAttempt, generatedRandomCode]);

  type TerminalResolution =
    | { terminal: Terminal; error?: undefined }
    | { terminal?: undefined; error: string };

  const resolveTerminalFromPayload = (
    decodedText: string,
    source: PunchSource
  ): TerminalResolution => {
    const parsed = parseQrPayload(decodedText);
    const inactiveTerminals = terminals.filter((t) => !t.active);

    if (parsed.kind === 'presenza_qr') {
      const tid = parsed.terminalId || '';
      const secret = parsed.qrSecret || '';
      const secretLower = secret.toLowerCase();

      const exactActive =
        activeTerminals.find(
          (t) => t.id === tid && t.qrSecret.trim().toLowerCase() === secretLower
        ) ?? null;
      if (exactActive) return { terminal: exactActive };

      const inactiveMatch =
        inactiveTerminals.find(
          (t) =>
            t.id === tid ||
            (secretLower && t.qrSecret.trim().toLowerCase() === secretLower)
        ) ?? null;
      if (inactiveMatch) {
        return {
          error: `Terminale "${inactiveMatch.name}" riconosciuto dal QR, ma risulta attualmente disattivato nel backend.`,
        };
      }

      if (secretLower) {
        const secretMatches = activeTerminals.filter(
          (t) => t.qrSecret.trim().toLowerCase() === secretLower
        );
        if (secretMatches.length === 1) {
          return { terminal: secretMatches[0] };
        }
      }

      return {
        error: `QR Code letto (${secret || tid || 'PresenzeQR'}), ma il terminale è stato eliminato o appartiene a un’altra azienda non abilitata.`,
      };
    }

    const token = (parsed.qrSecret || parsed.raw).trim().toLowerCase();
    if (!token) {
      return { error: 'QR Code vuoto o non valido.' };
    }

    const bySecret =
      activeTerminals.find(
        (t) => t.qrSecret.trim().toLowerCase() === token || t.id.toLowerCase() === token
      ) ?? null;
    if (bySecret) return { terminal: bySecret };

    const inactiveSecret =
      inactiveTerminals.find(
        (t) => t.qrSecret.trim().toLowerCase() === token || t.id.toLowerCase() === token
      ) ?? null;
    if (inactiveSecret) {
      return {
        error: `Terminale "${inactiveSecret.name}" riconosciuto, ma risulta attualmente disattivato nel backend.`,
      };
    }

    return {
      error:
        source === 'qr_code_manual'
          ? `Codice terminale "${parsed.raw}" non trovato tra quelli attivi (es. QR-INGRESSO-01).`
          : 'QR Code letto, ma non corrisponde a nessun terminale attivo di PresenzeQR.',
    };
  };

  const stopCamera = async () => {
    const inst = scannerRef.current;
    if (inst) {
      try {
        if (inst.isScanning) {
          await inst.stop();
        }
        inst.clear();
      } catch {
        // ignore cleanup errors
      }
      scannerRef.current = null;
    }
    setCameraActive(false);
  };

  const startCamera = async () => {
    setCameraError('');
    setValidationError('');
    await stopCamera();

    try {
      const html5Qr = new Html5Qrcode(readerId, {
        formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
        useBarCodeDetectorIfSupported: true,
        verbose: false,
      });
      scannerRef.current = html5Qr;
      await html5Qr.start(
        { facingMode: 'environment' },
        {
          fps: 15,
          qrbox: (viewfinderWidth: number, viewfinderHeight: number) => {
            const minEdge = Math.min(viewfinderWidth, viewfinderHeight);
            const size = Math.max(180, Math.min(320, Math.floor(minEdge * 0.75)));
            return { width: size, height: size };
          },
          disableFlip: false,
        },
        (decodedText) => {
          void handleQrResolved(decodedText, 'qr_camera');
        },
        () => {
          // frame scan miss
        }
      );
      setCameraActive(true);
    } catch (err) {
      setCameraActive(false);
      setCameraError(
        'Fotocamera non disponibile o permesso negato. Puoi caricare un’immagine QR o inserire il codice terminale qui sotto.'
      );
      console.warn('Camera start warning:', err);
    }
  };

  /**
   * Step 1 completion: static QR unlocks Step 2.
   * No punch is allowed from QR alone.
   */
  const handleQrResolved = async (text: string, source: PunchSource) => {
    if (submitting) return;
    setValidationError('');
    setAttemptResetNotice('');
    setTotpExpiredNotice(false);
    resetGpsRandomState();
    const resolved = resolveTerminalFromPayload(text, source);
    if (!resolved.terminal) {
      setValidationError(resolved.error);
      return;
    }

    await stopCamera();
    setSelectedTerminal(resolved.terminal);
    setDetectedSource(source);
    setTotpCode('');
    setStep('totp');
  };

  useEffect(() => {
    if (!open) {
      void stopCamera();
      setStep('scan');
      setSelectedTerminal(null);
      setTotpCode('');
      setManualCode('');
      setNote('');
      setScanningFile(false);
      setValidationError('');
      setCameraError('');
      setTotpExpiredNotice(false);
      setAttemptResetNotice('');
      resetGpsRandomState();
      return;
    }
    if (step === 'scan') {
      const timer = setTimeout(() => {
        void startCamera();
      }, 150);
      return () => {
        clearTimeout(timer);
        void stopCamera();
      };
    }
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, step]);

  // Trigger physical GPS verification & random code generation ONLY when entering Step 2 after QR scan
  useEffect(() => {
    if (!open || step !== 'totp' || !selectedTerminal || !requireGpsRandomCode) {
      return;
    }
    void verifyPhysicalPresenceAndIssueCode(selectedTerminal);
    return () => {
      gpsCheckSeqRef.current += 1;
    };
  }, [
    open,
    step,
    selectedTerminal,
    requireGpsRandomCode,
    verifyPhysicalPresenceAndIssueCode,
  ]);

  // Live smooth 30s countdown + 3-cycle auto-regeneration + immediate Step 1 reset
  useEffect(() => {
    if (
      !open ||
      step !== 'totp' ||
      !requireGpsRandomCode ||
      !generatedRandomCode ||
      gpsCodeExpiresAtMs <= 0
    ) {
      return;
    }

    const tick = () => {
      const remainingMs = Math.max(0, gpsCodeExpiresAtMs - Date.now());
      const remainingSec = Math.ceil(remainingMs / 1000);
      setGpsRemainingMs(remainingMs);
      setGpsCountdownSec(remainingSec);

      if (remainingMs === 0) {
        if (gpsCodeAttempt < GPS_RANDOM_MAX_ATTEMPTS) {
          let nextCode = generateCryptoRandom6Digits();
          for (let i = 0; i < 5 && nextCode === generatedRandomCode; i++) {
            nextCode = generateCryptoRandom6Digits();
          }
          const nextAttempt = gpsCodeAttempt + 1;
          const ttlMs = GPS_RANDOM_CODE_TTL_SECONDS * 1000;
          setTotpCode('');
          setValidationError('');
          setGeneratedRandomCode(nextCode);
          setGpsCodeAttempt(nextAttempt);
          setGpsCodeExpiresAtMs(Date.now() + ttlMs);
          setGpsRemainingMs(ttlMs);
          setGpsCountdownSec(GPS_RANDOM_CODE_TTL_SECONDS);
          setGpsCycleNotice(
            `Tempo scaduto: nuovo codice generato automaticamente (Tentativo ${nextAttempt} di ${GPS_RANDOM_MAX_ATTEMPTS}).`
          );
        } else {
          setSelectedTerminal(null);
          setTotpCode('');
          setValidationError('');
          resetGpsRandomState();
          setAttemptResetNotice(
            'Tempo scaduto per 3 codici consecutivi: ripeti la procedura dall’inizio (scansione QR o codice terminale).'
          );
          setStep('scan');
        }
      }
    };

    tick();
    const interval = setInterval(tick, 100);
    return () => clearInterval(interval);
  }, [
    open,
    step,
    requireGpsRandomCode,
    generatedRandomCode,
    gpsCodeExpiresAtMs,
    gpsCodeAttempt,
    resetGpsRandomState,
  ]);

  // Smooth countdown bar sync for Display Sede TOTP mode
  useEffect(() => {
    if (!open || step !== 'totp' || !requireDisplayTotp) {
      return;
    }
    const periodMs = TOTP_PERIOD_SECONDS * 1000;
    const tick = () => {
      const anchoredNowMs = getAnchoredNow().anchoredNowMs;
      const elapsed = ((anchoredNowMs % periodMs) + periodMs) % periodMs;
      setDisplayTotpRemainingMs(Math.max(0, periodMs - elapsed));
    };
    tick();
    const interval = setInterval(tick, 150);
    return () => clearInterval(interval);
  }, [open, step, requireDisplayTotp]);

  const handleFileUpload = async (e: React.FormEvent<HTMLInputElement>) => {
    const target = e.currentTarget;
    const file = target.files?.[0];
    if (!file || scanningFile) return;
    setScanningFile(true);
    setValidationError('');
    try {
      await stopCamera();
      const decoded = await decodeQrFromImageFile(file, `${readerId}_file`);
      if (!decoded) {
        setValidationError(
          'Nessun QR Code rilevato nella foto. Inquadra il QR da vicino evitando riflessi e mantenendo visibile il bordo bianco attorno al codice.'
        );
        return;
      }
      await handleQrResolved(decoded, 'qr_file');
    } catch {
      setValidationError(
        'Impossibile leggere un QR Code valido dall’immagine selezionata.'
      );
    } finally {
      setScanningFile(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualCode.trim()) return;
    await handleQrResolved(manualCode.trim(), 'qr_code_manual');
  };

  /**
   * Step 2 submission:
   * Mode A (requireDisplayTotp): Verify 6-digit Display Sede TOTP + live GPS + geofence
   * Mode B (requireGpsRandomCode): Require prior QR + physical GPS verification, verify typed random code matches, confirm anchored punch
   * Mode C (both disabled): Verify live GPS + geofence directly
   */
  const handleConfirmTotpAndPunch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTerminal || submitting) return;

    const cleanedCode =
      requireDisplayTotp || requireGpsRandomCode
        ? totpCode.replace(/\D/g, '').slice(0, 6)
        : '';

    if (requireDisplayTotp && cleanedCode.length !== 6) {
      setValidationError('Inserisci tutte le 6 cifre del codice di verifica.');
      setTotpExpiredNotice(false);
      return;
    }

    if (requireGpsRandomCode) {
      if (!generatedRandomCode || !verifiedGpsSnapshot) {
        setValidationError(
          gpsPresenceError ||
            'Il codice random non è stato generato perché la presenza GPS non è stata ancora rilevata.'
        );
        return;
      }
      if (gpsCodeExpiresAtMs > 0 && Date.now() > gpsCodeExpiresAtMs) {
        setGeneratedRandomCode('');
        setVerifiedGpsSnapshot(null);
        setValidationError(
          'Codice random di presenza scaduto. Rileva nuovamente la presenza GPS.'
        );
        return;
      }
      if (cleanedCode.length !== 6) {
        setValidationError(
          'Inserisci tutte le 6 cifre del codice random mostrato sul terminale.'
        );
        return;
      }
      if (cleanedCode !== generatedRandomCode) {
        setValidationError(
          'Codice random errato. Inserisci esattamente le 6 cifre generate dopo il rilevamento GPS.'
        );
        return;
      }
    }

    setSubmitting(true);
    setValidationError('');
    setTotpExpiredNotice(false);

    try {
      if (typeof navigator !== 'undefined' && navigator.onLine) {
        await syncServerTime();
      }
      const anchored = getAnchoredNow();

      let effectiveSeed = '';
      let totpStep = 0;
      if (requireDisplayTotp) {
        const cachedEmpSeed = employee?.id ? getCachedEmployeeTotpSeed(employee.id) : undefined;
        effectiveSeed = resolveEffectiveTotpSeed(
          selectedTerminal,
          employee?.totpSeed ? employee : cachedEmpSeed ? { totpSeed: cachedEmpSeed } : null
        );

        const totpResult = await verifyTotpLocal(
          effectiveSeed,
          cleanedCode,
          anchored.anchoredNowMs
        );

        if (totpResult.status === 'expired') {
          setTotpExpiredNotice(true);
          setValidationError(
            isOnline
              ? `Il codice a 6 cifre è scaduto (validità ${TOTP_PERIOD_SECONDS} secondi). Inserisci il nuovo codice aggiornato sul display aziendale.`
              : 'Il codice a 6 cifre risulta scaduto rispetto all’orologio di riferimento. Inserisci il codice aggiornato oppure riprova appena torni online.'
          );
          setSubmitting(false);
          return;
        }

        if (totpResult.status === 'invalid') {
          setValidationError(
            'Codice di verifica a 6 cifre errato. Controlla il codice sul terminale e riprova.'
          );
          setSubmitting(false);
          return;
        }

        totpStep = totpResult.step;
      }

      let geoMeta: PunchGeoMetadata;
      if (requireGpsRandomCode && verifiedGpsSnapshot) {
        geoMeta = verifiedGpsSnapshot.geo;
      } else {
        geoMeta = {
          geoStatus: selectedTerminal.geoEnabled ? 'unavailable' : 'not_required',
        };

        try {
          const currentCoords = await requestBrowserPosition(anchored.anchoredNowMs);

          if (currentCoords.isMockDetected) {
            setValidationError(
              `Timbratura bloccata per sicurezza: ${
                currentCoords.mockReason ||
                'rilevata posizione GPS simulata (Fake/Mock GPS).'
              }`
            );
            setSubmitting(false);
            return;
          }

          const hasTerminalCoords =
            typeof selectedTerminal.latitude === 'number' &&
            typeof selectedTerminal.longitude === 'number' &&
            (selectedTerminal.latitude !== 0 || selectedTerminal.longitude !== 0);

          if (selectedTerminal.geoEnabled) {
            const targetLat = selectedTerminal.latitude ?? 0;
            const targetLng = selectedTerminal.longitude ?? 0;
            const maxRadius = selectedTerminal.radiusMeters ?? DEFAULT_GEOFENCE_METERS;
            const dist = calculateDistanceMeters(
              currentCoords.latitude,
              currentCoords.longitude,
              targetLat,
              targetLng
            );

            if (dist > maxRadius) {
              setValidationError(
                `Timbratura bloccata: ti trovi a ${dist} m dalla sede "${selectedTerminal.name}" (geofence massimo consentito: ${maxRadius} m).`
              );
              setSubmitting(false);
              return;
            }

            geoMeta = {
              geoStatus: 'verified',
              latitude: currentCoords.latitude,
              longitude: currentCoords.longitude,
              distanceMeters: dist,
            };
          } else {
            const dist = hasTerminalCoords
              ? calculateDistanceMeters(
                  currentCoords.latitude,
                  currentCoords.longitude,
                  selectedTerminal.latitude!,
                  selectedTerminal.longitude!
                )
              : undefined;
            geoMeta = {
              geoStatus: 'not_required',
              latitude: currentCoords.latitude,
              longitude: currentCoords.longitude,
              ...(typeof dist === 'number' ? { distanceMeters: dist } : {}),
            };
          }
        } catch (geoErr) {
          if (selectedTerminal.geoEnabled) {
            setValidationError(
              geoErr instanceof Error
                ? geoErr.message
                : `Il terminale "${selectedTerminal.name}" richiede il GPS attivo nell’istante della timbratura.`
            );
            setSubmitting(false);
            return;
          }
        }
      }

      await onScanSuccess({
        terminal: selectedTerminal,
        source: detectedSource,
        note: note.trim(),
        geo: geoMeta,
        totpCode: requireDisplayTotp ? cleanedCode : '',
        totpSeed: effectiveSeed,
        totpStep,
        totpRequired: requireDisplayTotp,
        anchoredClock: anchored,
        isMockGps: false,
      });

      setManualCode('');
      setTotpCode('');
      setNote('');
      setSelectedTerminal(null);
      resetGpsRandomState();
      setStep('scan');
    } catch (err) {
      setValidationError(
        err instanceof Error ? err.message : 'Errore durante la conferma della timbratura.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) return null;

  const isSubmitDisabled =
    submitting ||
    (requireDisplayTotp && totpCode.length !== 6) ||
    (requireGpsRandomCode &&
      (gpsPresenceChecking ||
        !generatedRandomCode ||
        !verifiedGpsSnapshot ||
        totpCode.length !== 6));

  return (
    <div
      className="fixed inset-0 z-50 bg-[#2D251F]/60 dark:bg-black/75 backdrop-blur-xs flex items-end sm:items-center justify-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="qr-modal-title"
    >
      <div className="bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-t-3xl sm:rounded-2xl max-w-lg w-full overflow-hidden shadow-lg pb-safe">
        <div className="sm:hidden w-10 h-1.5 bg-[#E4E2DD] dark:bg-[#332D27] rounded-full mx-auto mt-3" />
        <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 sm:py-4 gap-2 border-b border-[#E4E2DD] dark:border-[#332D27]">
          <div className="min-w-0">
            <h3 id="qr-modal-title" className="text-sm sm:text-base font-bold text-[#2D251F] dark:text-[#F5F3EE]">
              {nextPunchType === 'IN'
                ? requireDisplayTotp
                  ? 'Timbratura Entrata · QR + Display Sede'
                  : requireGpsRandomCode
                    ? 'Timbratura Entrata · QR + GPS + Codice'
                    : 'Timbratura Entrata · Scansione QR'
                : requireDisplayTotp
                  ? 'Timbratura Uscita · QR + Display Sede'
                  : requireGpsRandomCode
                    ? 'Timbratura Uscita · QR + GPS + Codice'
                    : 'Timbratura Uscita · Scansione QR'}
            </h3>
            <p className="text-xs text-[#6B635B] dark:text-[#B8B0A6] mt-0.5">
              {step === 'scan'
                ? 'Passaggio 1 di 2: inquadra il QR Code o inserisci il codice terminale'
                : requireDisplayTotp
                  ? 'Passaggio 2 di 2: inserisci il codice TOTP a 6 cifre e conferma'
                  : requireGpsRandomCode
                    ? 'Passaggio 2 di 2: rileva GPS e inserisci il codice random generato'
                    : 'Passaggio 2 di 2: verifica sede GPS e conferma la timbratura'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] shrink-0 flex items-center justify-center text-[#6B635B] dark:text-[#B8B0A6] hover:text-[#2D251F] dark:hover:text-[#F5F3EE] rounded-xl hover:bg-[#F7F7F5] dark:hover:bg-[#26221E] transition-colors"
            aria-label="Chiudi scanner"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4 max-h-[82dvh] overflow-y-auto">
          {/* GDPR + Point-in-time GPS & Connectivity Strip */}
          <div className="rounded-xl border border-[#E4E2DD] dark:border-[#332D27] bg-[#F7F7F5] dark:bg-[#26221E] px-3.5 py-2.5 text-xs space-y-1">
            <div className="flex items-center justify-between gap-2 font-semibold text-[#2D251F] dark:text-[#F5F3EE]">
              <span className="inline-flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-[#D63F34] shrink-0" />
                GPS letto solo alla timbratura (GDPR / Statuto Lavoratori)
              </span>
              <span
                className={`inline-flex items-center gap-1 text-[11px] font-semibold shrink-0 ${
                  isOnline ? 'text-emerald-700 dark:text-emerald-400' : 'text-[#B57B00] dark:text-[#E6A100]'
                }`}
              >
                {isOnline ? (
                  <>
                    <Wifi className="w-3.5 h-3.5" /> Online
                  </>
                ) : (
                  <>
                    <WifiOff className="w-3.5 h-3.5" /> Offline
                  </>
                )}
              </span>
            </div>
            <p className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6] leading-relaxed">
              Nessun tracciamento continuo in background: la posizione viene rilevata
              esclusivamente al momento della timbratura con controllo anti-fake GPS e geofence.
            </p>
          </div>

          {step === 'scan' ? (
            <>
              <div className="relative rounded-2xl border border-[#E4E2DD] dark:border-[#332D27] bg-[#2D251F] overflow-hidden min-h-[220px] flex items-center justify-center">
                <div id={readerId} className="w-full" />
                <div id={`${readerId}_file`} className="hidden" />
                {!cameraActive && !cameraError && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-[#E5E5E4] text-xs">
                    <Camera className="w-6 h-6" />
                    <span>Attivazione fotocamera in corso...</span>
                  </div>
                )}
              </div>

              {cameraError && (
                <div className="text-xs text-[#5C4100] dark:text-[#F8D477] bg-[#E6A100]/15 border border-[#E6A100]/40 rounded-xl p-3 flex items-start justify-between gap-3">
                  <span>{cameraError}</span>
                  <button
                    type="button"
                    onClick={() => void startCamera()}
                    className="text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE] underline whitespace-nowrap shrink-0"
                  >
                    Riprova
                  </button>
                </div>
              )}

              {attemptResetNotice && (
                <div
                  role="alert"
                  className="text-xs text-[#5C4100] dark:text-[#F8D477] bg-[#E6A100]/15 border border-[#E6A100]/45 rounded-xl p-3 font-medium flex items-start gap-2"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#D63F34]" />
                  <span>{attemptResetNotice}</span>
                </div>
              )}

              {validationError && (
                <div className="text-xs text-[#9E261E] dark:text-[#FFB4AC] bg-[#D63F34]/10 border border-[#D63F34]/30 rounded-xl p-3 font-medium">
                  {validationError}
                </div>
              )}

              <div className="pt-3 border-t border-[#E4E2DD] dark:border-[#332D27] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[#6B635B] dark:text-[#B8B0A6]">
                    Alternative al lettore camera
                  </span>
                  <label
                    className={`min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE] bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] hover:bg-[#ECECE9] dark:hover:bg-[#332D27] rounded-xl transition-colors whitespace-nowrap shrink-0 ${
                      scanningFile ? 'opacity-60 cursor-wait pointer-events-none' : 'cursor-pointer'
                    }`}
                  >
                    {scanningFile ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Lettura foto QR...
                      </>
                    ) : (
                      <>
                        <ImageUp className="w-3.5 h-3.5" />
                        Carica immagine QR
                      </>
                    )}
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*"
                      disabled={scanningFile}
                      onChange={handleFileUpload}
                      className="hidden"
                    />
                  </label>
                </div>

                <form onSubmit={handleManualSubmit} className="flex items-center gap-2">
                  <div className="relative flex-1 min-w-0">
                    <KeyRound className="w-4 h-4 text-[#6B635B] dark:text-[#B8B0A6] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={manualCode}
                      onChange={(e) => setManualCode(e.target.value)}
                      placeholder="Codice terminale (es. QR-INGRESSO-01)"
                      className="w-full min-h-[44px] pl-9 pr-3 py-2 text-base sm:text-sm font-mono bg-white dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-[#E6A100]/30 focus:border-[#E6A100]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={!manualCode.trim()}
                    className="min-h-[44px] px-4 py-2 text-sm font-semibold text-white bg-[#2D251F] dark:bg-[#D63F34] rounded-xl hover:opacity-90 disabled:opacity-50 transition-opacity whitespace-nowrap shrink-0"
                  >
                    Avanti
                  </button>
                </form>
                <p className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6] leading-relaxed">
                  L’accesso con codice terminale richiede comunque il doppio controllo (codice Display Sede TOTP oppure verifica GPS + codice random).
                </p>
              </div>
            </>
          ) : (
            <form onSubmit={handleConfirmTotpAndPunch} className="space-y-4">
              {selectedTerminal && (
                <div className="rounded-xl border border-[#E4E2DD] dark:border-[#332D27] bg-white dark:bg-[#26221E] p-3.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[#6B635B] dark:text-[#B8B0A6]">
                      Punto di accesso rilevato
                    </div>
                    <div className="text-sm font-bold text-[#2D251F] dark:text-[#F5F3EE] truncate">
                      {selectedTerminal.name}
                    </div>
                    <div className="text-xs text-[#6B635B] dark:text-[#B8B0A6] truncate">
                      {selectedTerminal.location} ·{' '}
                      {selectedTerminal.geoEnabled
                        ? `Geofence ${selectedTerminal.radiusMeters ?? DEFAULT_GEOFENCE_METERS} m`
                        : 'Controllo anti-fake GPS attivo'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedTerminal(null);
                      setTotpCode('');
                      setValidationError('');
                      setTotpExpiredNotice(false);
                      resetGpsRandomState();
                      setStep('scan');
                    }}
                    className="min-h-[40px] inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE] bg-[#F7F7F5] dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-lg hover:bg-[#ECECE9] dark:hover:bg-[#332D27] shrink-0"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Cambia QR
                  </button>
                </div>
              )}

              {requireDisplayTotp ? (
                <div className="rounded-2xl border border-[#E6A100]/50 bg-[#E6A100]/10 p-4 space-y-3">
                  {(() => {
                    const totpRemSec = Math.max(1, Math.ceil(displayTotpRemainingMs / 1000));
                    const totpRatio = Math.max(
                      0,
                      Math.min(1, displayTotpRemainingMs / (TOTP_PERIOD_SECONDS * 1000))
                    );
                    const visual = getCountdownVisualState(totpRemSec);
                    return (
                      <>
                        <div className="flex items-center justify-between gap-2 text-xs font-bold text-[#2D251F] dark:text-[#F5F3EE]">
                          <span className="inline-flex items-center gap-2">
                            <Lock className="w-4 h-4 text-[#D63F34] shrink-0" />
                            <span>Codice Display Sede a 6 cifre ({TOTP_PERIOD_SECONDS}s)</span>
                          </span>
                          <span className={`font-mono tabular-nums ${visual.textColorClass}`}>
                            {visual.label} · {totpRemSec}s
                          </span>
                        </div>
                        <div className="w-full h-2 bg-[#2D251F]/15 dark:bg-white/15 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-colors duration-200 ${visual.barColorClass}`}
                            style={{
                              transform: `scaleX(${totpRatio})`,
                              transformOrigin: 'left',
                            }}
                          />
                        </div>
                      </>
                    );
                  })()}
                  <p className="text-xs text-[#5C4100] dark:text-[#F8D477] leading-relaxed">
                    Il QR fisso da solo non consente la timbratura. Digita manualmente
                    (copia-incolla disabilitato) il codice a 6 cifre mostrato sul display della sede.
                  </p>
                  <input
                    id="totp-code-input"
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    maxLength={6}
                    autoFocus
                    required
                    value={totpCode}
                    onPaste={(e) => {
                      e.preventDefault();
                      setTotpExpiredNotice(false);
                      setValidationError(
                        'Incolla disabilitato per sicurezza: digita manualmente le 6 cifre lette sul Display Sede.'
                      );
                    }}
                    onDrop={(e) => e.preventDefault()}
                    onCopy={(e) => e.preventDefault()}
                    onCut={(e) => e.preventDefault()}
                    onContextMenu={(e) => e.preventDefault()}
                    onChange={(e) => {
                      const inputType =
                        'inputType' in e.nativeEvent
                          ? String((e.nativeEvent as InputEvent).inputType)
                          : '';
                      const digits = e.target.value.replace(/\D/g, '').slice(0, 6);
                      if (
                        inputType === 'insertFromPaste' ||
                        inputType === 'insertFromDrop'
                      ) {
                        setTotpExpiredNotice(false);
                        setValidationError(
                          'Incolla disabilitato per sicurezza: digita manualmente le 6 cifre lette sul Display Sede.'
                        );
                        return;
                      }
                      setTotpCode(digits);
                      if (validationError) setValidationError('');
                    }}
                    placeholder="000000"
                    className="w-full min-h-[54px] px-4 py-2 text-center text-2xl font-bold font-mono tracking-[0.45em] bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-[#D63F34]/30 focus:border-[#D63F34]"
                  />
                </div>
              ) : requireGpsRandomCode ? (
                <div className="space-y-3">
                  {gpsPresenceChecking ? (
                    <div className="rounded-2xl border border-[#E6A100]/45 bg-[#E6A100]/10 p-4 flex items-center gap-3 text-xs text-[#2D251F] dark:text-[#F5F3EE]">
                      <Loader2 className="w-5 h-5 text-[#D63F34] animate-spin shrink-0" />
                      <div>
                        <div className="font-bold">
                          Rilevamento presenza fisica in corso (QR + GPS)...
                        </div>
                        <div className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6] mt-0.5">
                          Il codice random viene generato solo se il GPS conferma la presenza reale in sede.
                        </div>
                      </div>
                    </div>
                  ) : generatedRandomCode && verifiedGpsSnapshot ? (
                    <div className="rounded-2xl border border-emerald-500/40 bg-emerald-50/70 dark:bg-emerald-950/30 p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-900 dark:text-emerald-300">
                          <ShieldCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                          <span>Presenza in loco rilevata (QR + GPS)</span>
                        </div>
                        <span className="text-[11px] font-semibold text-emerald-900 dark:text-emerald-300 tabular-nums">
                          {typeof verifiedGpsSnapshot.geo.distanceMeters === 'number'
                            ? `Distanza ${verifiedGpsSnapshot.geo.distanceMeters} m`
                            : `GPS ±${verifiedGpsSnapshot.accuracy} m`}
                        </span>
                      </div>

                      {(() => {
                        const visual = getCountdownVisualState(gpsCountdownSec);
                        const progressRatio = Math.max(
                          0,
                          Math.min(
                            1,
                            gpsRemainingMs / (GPS_RANDOM_CODE_TTL_SECONDS * 1000)
                          )
                        );
                        return (
                          <div className="rounded-xl bg-[#2D251F] dark:bg-[#141210] text-white p-3.5 text-center space-y-2.5">
                            <div className="flex items-center justify-between gap-2 text-[11px] font-semibold uppercase tracking-wider">
                              <span className="text-[#E6A100]">
                                Tentativo {gpsCodeAttempt} di {GPS_RANDOM_MAX_ATTEMPTS}
                              </span>
                              <span className={`font-mono tabular-nums ${visual.textColorClass}`}>
                                {visual.label} · {gpsCountdownSec}s
                              </span>
                            </div>

                            <div
                              draggable={false}
                              onCopy={(e) => e.preventDefault()}
                              onCut={(e) => e.preventDefault()}
                              onContextMenu={(e) => e.preventDefault()}
                              onDragStart={(e) => e.preventDefault()}
                              className="font-mono text-3xl sm:text-4xl font-bold tracking-[0.35em] tabular-nums text-white select-none cursor-default"
                            >
                              {generatedRandomCode}
                            </div>

                            <div className="space-y-1">
                              <div className="w-full h-2.5 bg-white/15 rounded-full overflow-hidden">
                                <div
                                  className={`h-full rounded-full transition-colors duration-200 ${visual.barColorClass}`}
                                  style={{
                                    transform: `scaleX(${progressRatio})`,
                                    transformOrigin: 'left',
                                  }}
                                />
                              </div>
                            </div>

                            <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/10 text-[11px] text-[#B8B0A6]">
                              <span>Validità {GPS_RANDOM_CODE_TTL_SECONDS}s · QR + GPS reale</span>
                              {selectedTerminal && gpsCodeAttempt < GPS_RANDOM_MAX_ATTEMPTS ? (
                                <button
                                  type="button"
                                  onClick={handleManualNextAttempt}
                                  className="inline-flex items-center gap-1 font-semibold text-[#F8D477] hover:underline whitespace-nowrap"
                                >
                                  <RefreshCw className="w-3 h-3" />
                                  Rigenera ({gpsCodeAttempt + 1}/{GPS_RANDOM_MAX_ATTEMPTS})
                                </button>
                              ) : (
                                <span className="font-semibold text-red-400 whitespace-nowrap">
                                  Ultimo tentativo
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })()}

                      {gpsCycleNotice && (
                        <div className="text-xs font-medium text-[#5C4100] dark:text-[#F8D477] bg-[#E6A100]/15 border border-[#E6A100]/45 rounded-xl px-3 py-2">
                          {gpsCycleNotice}
                        </div>
                      )}

                      <div className="space-y-1.5">
                        <label
                          htmlFor="gps-random-code-input"
                          className="block text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE]"
                        >
                          Inserisci qui il codice random per confermare la presenza in loco:
                        </label>
                        <input
                          id="gps-random-code-input"
                          type="text"
                          inputMode="numeric"
                          autoComplete="off"
                          autoCorrect="off"
                          autoCapitalize="off"
                          spellCheck={false}
                          maxLength={6}
                          autoFocus
                          required
                          value={totpCode}
                          onPaste={(e) => {
                            e.preventDefault();
                            setValidationError(
                              'Incolla disabilitato: digita le 6 cifre del codice random mostrato sopra.'
                            );
                          }}
                          onDrop={(e) => e.preventDefault()}
                          onCopy={(e) => e.preventDefault()}
                          onCut={(e) => e.preventDefault()}
                          onContextMenu={(e) => e.preventDefault()}
                          onChange={(e) => {
                            const inputType =
                              'inputType' in e.nativeEvent
                                ? String((e.nativeEvent as InputEvent).inputType)
                                : '';
                            const digits = e.target.value.replace(/\D/g, '').slice(0, 6);
                            if (
                              inputType === 'insertFromPaste' ||
                              inputType === 'insertFromDrop'
                            ) {
                              setValidationError(
                                'Incolla disabilitato: digita le 6 cifre del codice random mostrato sopra.'
                              );
                              return;
                            }
                            setTotpCode(digits);
                            if (validationError) setValidationError('');
                          }}
                          placeholder="000000"
                          className="w-full min-h-[54px] px-4 py-2 text-center text-2xl font-bold font-mono tracking-[0.45em] bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-2xl border border-[#D63F34]/35 bg-[#D63F34]/10 p-4 space-y-3">
                      <div className="flex items-start gap-2.5 text-xs text-[#9E261E] dark:text-[#FFB4AC]">
                        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                        <div className="space-y-1">
                          <div className="font-bold">
                            Codice random non generato: presenza GPS non rilevata
                          </div>
                          <p className="leading-relaxed">
                            {gpsPresenceError ||
                              'Senza posizione GPS reale valida (e dentro il raggio della sede se attivo), l’app non può produrre il codice random di timbratura.'}
                          </p>
                        </div>
                      </div>
                      {selectedTerminal && (
                        <button
                          type="button"
                          onClick={() => void verifyPhysicalPresenceAndIssueCode(selectedTerminal)}
                          className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#2D251F] dark:bg-[#D63F34] rounded-xl hover:opacity-90 transition-opacity"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          Riprova rilevamento GPS e genera codice
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/70 dark:bg-emerald-950/30 px-3.5 py-2.5 text-xs text-emerald-900 dark:text-emerald-200 flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                  <span>
                    Controllo numerico a 6 cifre disattivato dall’azienda · Conferma diretta con scansione QR e verifica GPS.
                  </span>
                </div>
              )}

              {validationError && (
                <div
                  role="alert"
                  className={`text-xs rounded-xl p-3 font-medium flex items-start gap-2 border ${
                    totpExpiredNotice
                      ? 'bg-[#E6A100]/15 border-[#E6A100]/50 text-[#5C4100] dark:text-[#F8D477]'
                      : 'bg-[#D63F34]/10 border-[#D63F34]/30 text-[#9E261E] dark:text-[#FFB4AC]'
                  }`}
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{validationError}</span>
                </div>
              )}

              <div>
                <label
                  htmlFor="punch-note"
                  className="block text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE] mb-1"
                >
                  Nota opzionale (es. trasferta, pausa, cambio turno)
                </label>
                <input
                  id="punch-note"
                  type="text"
                  maxLength={200}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Aggiungi eventuale nota..."
                  className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm bg-white dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl text-[#2D251F] dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-[#E6A100]/30 focus:border-[#E6A100]"
                />
              </div>

              <button
                type="submit"
                disabled={isSubmitDisabled}
                className="w-full min-h-[50px] inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-[#D63F34] rounded-xl hover:bg-[#BC3329] disabled:opacity-50 transition-colors"
              >
                <ShieldCheck className="w-4 h-4" />
                {submitting
                  ? 'Registrazione timbratura in corso...'
                  : nextPunchType === 'IN'
                    ? requireGpsRandomCode
                      ? 'Conferma Codice ed Entrata'
                      : 'Verifica GPS e Conferma Entrata'
                    : requireGpsRandomCode
                      ? 'Conferma Codice ed Uscita'
                      : 'Verifica GPS e Conferma Uscita'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
