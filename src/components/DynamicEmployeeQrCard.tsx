import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { QrCode, ShieldCheck } from 'lucide-react';
import type { Employee, Terminal } from '../types';
import { getAnchoredNow, syncServerTime } from '../utils/offlineQueue';
import {
  generateTotpCode,
  getCountdownVisualState,
  resolveEffectiveTotpSeed,
  TOTP_PERIOD_SECONDS,
} from '../utils/totp';

interface DynamicEmployeeQrCardProps {
  employee: Employee;
  companyId: string;
  terminals: Terminal[];
}

export function buildEmployeeDynamicQrPayload(params: {
  companyId: string;
  employeeId: string;
  step: number;
  code: string;
}): string {
  return `PRESENZA_EMP_DYN:${params.companyId}:${params.employeeId}:${params.step}:${params.code}`;
}

export function DynamicEmployeeQrCard({
  employee,
  companyId,
  terminals,
}: DynamicEmployeeQrCardProps) {
  const activeTerminals = useMemo(
    () => terminals.filter((t) => t.active),
    [terminals]
  );

  const referenceTerminal = activeTerminals[0] ?? terminals[0] ?? null;

  const effectiveSeed = useMemo(() => {
    const fallbackTerminal: Pick<Terminal, 'id' | 'qrSecret' | 'totpSeed'> =
      referenceTerminal ?? {
        id: companyId || 'default',
        qrSecret: employee.badgeCode || employee.id,
        totpSeed: employee.totpSeed,
      };
    return resolveEffectiveTotpSeed(fallbackTerminal, employee);
  }, [referenceTerminal, companyId, employee]);

  const [tokenInfo, setTokenInfo] = useState<{
    code: string;
    step: number;
    remainingMs: number;
  }>({
    code: '------',
    step: 0,
    remainingMs: TOTP_PERIOD_SECONDS * 1000,
  });
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [qrStepRendered, setQrStepRendered] = useState<number>(-1);

  useEffect(() => {
    if (typeof navigator !== 'undefined' && navigator.onLine) {
      void syncServerTime();
    }
  }, []);

  useEffect(() => {
    let active = true;
    const periodMs = TOTP_PERIOD_SECONDS * 1000;

    const tick = async () => {
      try {
        const anchoredNowMs = getAnchoredNow().anchoredNowMs;
        const generated = await generateTotpCode(effectiveSeed, anchoredNowMs);
        if (!active) return;
        const elapsedMs = ((anchoredNowMs % periodMs) + periodMs) % periodMs;
        const remainingMs = Math.max(0, periodMs - elapsedMs);
        setTokenInfo({
          code: generated.code,
          step: generated.step,
          remainingMs,
        });
      } catch {
        // Ignore transient WebCrypto error
      }
    };

    void tick();
    const interval = window.setInterval(() => {
      void tick();
    }, 150);

    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [effectiveSeed]);

  useEffect(() => {
    if (!tokenInfo.step || tokenInfo.code === '------') return;
    if (qrStepRendered === tokenInfo.step && qrDataUrl) return;

    let active = true;
    const payload = buildEmployeeDynamicQrPayload({
      companyId: companyId || 'main',
      employeeId: employee.id,
      step: tokenInfo.step,
      code: tokenInfo.code,
    });

    QRCode.toDataURL(payload, {
      width: 320,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#141210',
        light: '#FFFFFF',
      },
    })
      .then((url) => {
        if (active) {
          setQrDataUrl(url);
          setQrStepRendered(tokenInfo.step);
        }
      })
      .catch(() => {
        // Keep previous QR if generation fails
      });

    return () => {
      active = false;
    };
  }, [companyId, employee.id, tokenInfo.step, tokenInfo.code, qrStepRendered, qrDataUrl]);

  const remainingSec = Math.max(1, Math.ceil(tokenInfo.remainingMs / 1000));
  const progressRatio = Math.max(
    0,
    Math.min(1, tokenInfo.remainingMs / (TOTP_PERIOD_SECONDS * 1000))
  );
  const visual = getCountdownVisualState(remainingSec);

  return (
    <section className="bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl p-4 sm:p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-[#D63F34]/12 text-[#D63F34] flex items-center justify-center shrink-0">
            <QrCode className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-bold text-[#2D251F] dark:text-[#F5F3EE] tracking-tight">
              QR Dinamico Personale (Lettore Sede)
            </h2>
            <p className="text-xs text-[#6B635B] dark:text-[#B8B0A6]">
              Codice crittografico rotativo ogni {TOTP_PERIOD_SECONDS} secondi: anti-screenshot e anti-clonazione.
            </p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
          <ShieldCheck className="w-4 h-4" />
          TOTP attivo
        </span>
      </div>

      <div className="bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-xl p-4 flex flex-col sm:flex-row items-center justify-between gap-5">
        <div className="flex-1 w-full space-y-3 text-center sm:text-left min-w-0">
          <div className="space-y-1">
            <div className="text-xs text-[#6B635B] dark:text-[#B8B0A6]">
              Badge <span className="font-mono font-semibold">{employee.badgeCode}</span> · Codice rotativo
            </div>
            <div className="text-2xl sm:text-3xl font-mono font-bold tracking-[0.22em] text-[#2D251F] dark:text-[#F5F3EE] tabular-nums">
              {tokenInfo.code}
            </div>
          </div>

          <div className="space-y-1.5 max-w-sm mx-auto sm:mx-0">
            <div className="flex items-center justify-between gap-2 text-xs font-semibold">
              <span className="text-[#6B635B] dark:text-[#B8B0A6]">
                Rinnovo automatico
              </span>
              <span className={`font-mono tabular-nums ${visual.textColorClass}`}>
                {visual.label} · {remainingSec}s
              </span>
            </div>
            <div className="w-full h-2 bg-[#E4E2DD] dark:bg-[#332D27] rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full transition-colors duration-200 ${visual.barColorClass}`}
                style={{
                  transform: `scaleX(${progressRatio})`,
                  transformOrigin: 'left',
                }}
              />
            </div>
          </div>

          <p className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6] leading-relaxed">
            Avvicina questo QR Code alla fotocamera del Lettore Sede in azienda per registrare entrata o uscita automatica.
          </p>
        </div>

        <div className="bg-white p-2.5 rounded-2xl border border-[#E4E2DD] shadow-xs shrink-0 flex flex-col items-center">
          {qrDataUrl ? (
            <img
              src={qrDataUrl}
              alt={`QR Dinamico personale ${employee.firstName} ${employee.lastName}`}
              className="w-36 h-36 sm:w-40 sm:h-40 rounded-lg select-none"
              draggable={false}
            />
          ) : (
            <div className="w-36 h-36 sm:w-40 sm:h-40 rounded-lg bg-[#ECECE9] flex items-center justify-center text-xs text-[#6B635B]">
              Generazione QR...
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
