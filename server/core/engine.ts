import type { AuditLogEntry, GdprConsentRecord } from '../../shared/types.ts';
import {
  AUTH_2FA_PERIOD_SECONDS,
  MAX_CLOCK_DRIFT_MS,
  TERMINAL_TOTP_PERIOD_SECONDS,
  type BootstrapSuperadminCommand,
  type CoreDependencies,
  type LinkEmployeeHistoryOutcome,
  type ProvisionEmployeeCommand,
  type ProvisionEmployeeOutcome,
  type SyncPunchPayload,
  type TerminalTotpOutcome,
  type TwoFactorSetupOutcome,
  type TwoFactorVerifyOutcome,
  type ValidatedPunchResult,
} from './ports.ts';

export class CoreDomainError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'CoreDomainError';
    this.statusCode = statusCode;
  }
}

export class PresenzaCoreEngine {
  private readonly deps: CoreDependencies;

  constructor(deps: CoreDependencies) {
    this.deps = deps;
  }

  getAuthoritativeTime(): {
    readonly serverTimeMs: number;
    readonly iso: string;
    readonly totpPeriodSeconds: number;
  } {
    const now = this.deps.clock.nowMs();
    return {
      serverTimeMs: now,
      iso: new Date(now).toISOString(),
      totpPeriodSeconds: TERMINAL_TOTP_PERIOD_SECONDS,
    };
  }

  setupTwoFactor(uidRaw: unknown, emailRaw: unknown): TwoFactorSetupOutcome {
    const uid = typeof uidRaw === 'string' ? uidRaw.trim().slice(0, 128) : '';
    const email =
      typeof emailRaw === 'string' ? emailRaw.trim().toLowerCase().slice(0, 150) : '';

    if (!uid || !email || !email.includes('@')) {
      throw new CoreDomainError(
        'Dati utente non validi per configurare la doppia verifica 2FA.',
        400
      );
    }

    const secret = this.deps.crypto.generateBase32Secret(20);
    const label = encodeURIComponent(`PresenzaQR:${email}`);
    const issuer = encodeURIComponent('PresenzaQR');
    const otpauthUri = `otpauth://totp/${label}?secret=${secret}&issuer=${issuer}&algorithm=SHA1&digits=6&period=${AUTH_2FA_PERIOD_SECONDS}`;
    const setupToken = this.deps.tokenSigner.signPayload({
      uid,
      email,
      secret,
      exp: this.deps.clock.nowMs() + 15 * 60 * 1000,
    });

    return {
      secret,
      otpauthUri,
      setupToken,
      periodSeconds: AUTH_2FA_PERIOD_SECONDS,
    };
  }

  async verifyTwoFactor(
    setupTokenRaw: unknown,
    codeRaw: unknown,
    uidRaw: unknown
  ): Promise<TwoFactorVerifyOutcome> {
    const setupToken = typeof setupTokenRaw === 'string' ? setupTokenRaw.trim() : '';
    const code =
      typeof codeRaw === 'string' ? codeRaw.replace(/\D/g, '').slice(0, 6) : '';
    const uid = typeof uidRaw === 'string' ? uidRaw.trim() : '';

    if (!setupToken || code.length !== 6) {
      throw new CoreDomainError('Inserisci un codice di verifica a 6 cifre valido.', 400);
    }

    const payload = this.deps.tokenSigner.verifySignedPayload(setupToken);
    if (!payload || typeof payload.secret !== 'string' || typeof payload.uid !== 'string') {
      throw new CoreDomainError(
        'Sessione di verifica 2FA scaduta o non valida. Genera un nuovo codice.',
        400
      );
    }

    if (uid && payload.uid !== uid) {
      await this.deps.auditSink.writeAuditLog({
        timestamp: new Date(this.deps.clock.nowMs()).toISOString(),
        actorId: uid || null,
        actorRole: 'USER',
        action: 'TWO_FACTOR_UID_MISMATCH',
        severity: 'BLOCKED',
        resource: 'auth/2fa/verify',
        details: 'Tentativo di verifica token 2FA appartenente a un altro utente.',
      });
      throw new CoreDomainError(
        'Token 2FA non corrispondente all’utente autenticato.',
        403
      );
    }

    const check = this.deps.crypto.verifyTotpWithTolerance(
      payload.secret,
      code,
      this.deps.clock.nowMs(),
      AUTH_2FA_PERIOD_SECONDS,
      1
    );

    if (!check.valid) {
      await this.deps.auditSink.writeAuditLog({
        timestamp: new Date(this.deps.clock.nowMs()).toISOString(),
        actorId: payload.uid,
        actorRole: 'USER',
        action: 'TWO_FACTOR_VERIFY_FAILED',
        severity: 'WARNING',
        resource: 'auth/2fa/verify',
        details: 'Codice 2FA a 6 cifre errato o scaduto.',
      });
      throw new CoreDomainError('Codice 2FA a 6 cifre errato o scaduto. Riprova.', 400);
    }

    const verifiedAtIso = new Date(this.deps.clock.nowMs()).toISOString();
    await this.deps.auditSink.writeAuditLog({
      timestamp: verifiedAtIso,
      actorId: payload.uid,
      actorRole: 'USER',
      action: 'TWO_FACTOR_VERIFIED',
      severity: 'INFO',
      resource: 'auth/2fa/verify',
      details: 'Doppia verifica 2FA completata con successo.',
    });

    return {
      verified: true,
      verifiedAtIso,
    };
  }

  generateTerminalTotp(seedRaw: unknown, timestampMsRaw: unknown): TerminalTotpOutcome {
    if (
      typeof seedRaw !== 'string' ||
      seedRaw.length < 8 ||
      seedRaw.length > 128 ||
      !/^[A-Za-z2-7]+$/.test(seedRaw.trim().toUpperCase())
    ) {
      throw new CoreDomainError('Seed TOTP non valido', 400);
    }

    const nowMs =
      typeof timestampMsRaw === 'number' &&
      Number.isFinite(timestampMsRaw) &&
      timestampMsRaw > 0
        ? timestampMsRaw
        : this.deps.clock.nowMs();

    const step = Math.floor(nowMs / 1000 / TERMINAL_TOTP_PERIOD_SECONDS);
    const elapsedInStep = Math.floor(nowMs / 1000) % TERMINAL_TOTP_PERIOD_SECONDS;
    const remainingSeconds = TERMINAL_TOTP_PERIOD_SECONDS - elapsedInStep;
    const code = this.deps.crypto.computeTotpAtStep(seedRaw.trim().toUpperCase(), step);

    return {
      code,
      step,
      remainingSeconds,
      periodSeconds: TERMINAL_TOTP_PERIOD_SECONDS,
      serverTimeMs: this.deps.clock.nowMs(),
    };
  }

  async validateAttendanceSyncBatch(rawPunches: unknown): Promise<{
    readonly serverTimeMs: number;
    readonly results: readonly ValidatedPunchResult[];
  }> {
    if (!Array.isArray(rawPunches) || rawPunches.length === 0 || rawPunches.length > 100) {
      throw new CoreDomainError('Lista timbrature non valida', 400);
    }

    const serverNowMs = this.deps.clock.nowMs();
    const results: ValidatedPunchResult[] = [];
    let blockedCount = 0;

    for (const rawItem of rawPunches) {
      const item = (rawItem && typeof rawItem === 'object'
        ? rawItem
        : {}) as Partial<SyncPunchPayload>;
      const id = typeof item.id === 'string' ? item.id.slice(0, 128) : '';
      const timestampMs =
        typeof item.timestampMs === 'number' && Number.isFinite(item.timestampMs)
          ? item.timestampMs
          : 0;
      const totpCode = typeof item.totpCode === 'string' ? item.totpCode.trim() : '';
      const totpSeed =
        typeof item.totpSeed === 'string' ? item.totpSeed.trim().toUpperCase() : '';
      const totpRequired = typeof item.totpRequired === 'boolean' ? item.totpRequired : true;

      if (
        !id ||
        timestampMs <= 0 ||
        (totpRequired && (!/^\d{6}$/.test(totpCode) || !/^[A-Z2-7]{8,128}$/.test(totpSeed)))
      ) {
        blockedCount += 1;
        results.push({
          id,
          accepted: false,
          blocked: true,
          validationStatus: 'anomalous',
          anomalyReasons: [
            totpRequired
              ? 'Payload timbratura o codice TOTP incompleto'
              : 'Payload timbratura incompleto',
          ],
          clockTampered: false,
          totpVerified: false,
        });
        continue;
      }

      if (item.isMockGps === true) {
        blockedCount += 1;
        results.push({
          id,
          accepted: false,
          blocked: true,
          validationStatus: 'anomalous',
          anomalyReasons: ['Posizione GPS simulata (Mock/Fake GPS) rilevata e bloccata'],
          clockTampered: false,
          totpVerified: false,
        });
        continue;
      }

      const anomalyReasons: string[] = [];
      let clockTampered = Boolean(item.clockTamperedLocally);

      if (timestampMs > serverNowMs + MAX_CLOCK_DRIFT_MS) {
        clockTampered = true;
        anomalyReasons.push("Orario dispositivo nel futuro rispetto all'ora server");
      }

      if (
        typeof item.lastKnownServerTimeMs === 'number' &&
        Number.isFinite(item.lastKnownServerTimeMs) &&
        item.lastKnownServerTimeMs > 0 &&
        timestampMs < item.lastKnownServerTimeMs - 30_000
      ) {
        clockTampered = true;
        anomalyReasons.push("Orario dispositivo retrodatato rispetto all'ultima ora server nota");
      }

      if (
        typeof item.anchoredServerOffsetMs === 'number' &&
        Number.isFinite(item.anchoredServerOffsetMs) &&
        Math.abs(item.anchoredServerOffsetMs) > MAX_CLOCK_DRIFT_MS
      ) {
        clockTampered = true;
        anomalyReasons.push(
          `Scostamento orologio dispositivo sospetto (${Math.round(item.anchoredServerOffsetMs / 1000)}s rispetto al server)`
        );
      }

      let totpVerified = false;
      if (totpRequired) {
        const totpCheck = this.deps.crypto.verifyTotpWithTolerance(
          totpSeed,
          totpCode,
          timestampMs,
          TERMINAL_TOTP_PERIOD_SECONDS,
          1
        );
        if (!totpCheck.valid && !item.totpVerifiedLocally) {
          blockedCount += 1;
          results.push({
            id,
            accepted: false,
            blocked: true,
            validationStatus: 'anomalous',
            anomalyReasons: ['Codice a 6 cifre non valido per il timestamp originale'],
            clockTampered,
            totpVerified: false,
          });
          continue;
        }
        if (!totpCheck.valid && item.totpVerifiedLocally) {
          anomalyReasons.push('Verifica TOTP locale non coerente con l’ora server ancorata');
        }
        totpVerified = totpCheck.valid;
      }

      const validationStatus = anomalyReasons.length > 0 ? 'anomalous' : 'valid';
      results.push({
        id,
        accepted: true,
        blocked: false,
        validationStatus,
        anomalyReasons,
        clockTampered,
        totpVerified,
        serverVerifiedAtMs: serverNowMs,
      });
    }

    if (blockedCount > 0) {
      await this.deps.auditSink.writeAuditLog({
        timestamp: new Date(serverNowMs).toISOString(),
        actorId: null,
        actorRole: 'SYSTEM',
        action: 'SYNC_PUNCH_BLOCKED',
        severity: 'BLOCKED',
        resource: 'attendance/validate-sync',
        details: `Bloccate ${blockedCount} timbrature anomale durante la validazione server.`,
      });
    }

    return {
      serverTimeMs: serverNowMs,
      results,
    };
  }

  async provisionEmployeeAccount(
    input: ProvisionEmployeeCommand
  ): Promise<ProvisionEmployeeOutcome> {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email)) {
      throw new CoreDomainError('Indirizzo email dipendente non valido.', 400);
    }
    if (input.tempPassword.length < 8 || input.tempPassword.length > 128) {
      throw new CoreDomainError('Password provvisoria non valida (minimo 8 caratteri).', 400);
    }
    return this.deps.persistence.provisionEmployeeAccount(input);
  }

  async bootstrapSuperadminAccount(
    input: BootstrapSuperadminCommand
  ): Promise<{ readonly status: 'created'; readonly uid: string }> {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email)) {
      throw new CoreDomainError('Indirizzo email non valido.', 400);
    }
    if (
      input.password.length < 8 ||
      input.password.length > 128 ||
      !/[A-Z]/.test(input.password) ||
      !/\d/.test(input.password) ||
      !/[^A-Za-z0-9]/.test(input.password)
    ) {
      throw new CoreDomainError(
        'La password deve contenere almeno 8 caratteri, 1 lettera maiuscola, 1 numero e 1 carattere speciale.',
        400
      );
    }
    return this.deps.persistence.bootstrapSuperadminAccount(input);
  }

  async linkEmployeeHistory(bearerToken: string): Promise<LinkEmployeeHistoryOutcome> {
    if (!bearerToken.trim()) {
      throw new CoreDomainError('Autenticazione richiesta.', 401);
    }
    return this.deps.persistence.linkEmployeeHistory(bearerToken);
  }

  async saveAuthenticatedGdprConsent(
    bearerToken: string,
    payload: {
      readonly analyticsCookies: boolean;
      readonly marketingCookies: boolean;
      readonly policyVersion: string;
    }
  ): Promise<{ readonly saved: boolean }> {
    const caller = await this.deps.persistence.verifyBearerUser(bearerToken);
    if (!caller) {
      throw new CoreDomainError('Sessione utente non valida.', 401);
    }

    const nowIso = new Date(this.deps.clock.nowMs()).toISOString();
    const record: GdprConsentRecord = {
      userId: caller.uid,
      necessaryCookies: true,
      analyticsCookies: Boolean(payload.analyticsCookies),
      marketingCookies: Boolean(payload.marketingCookies),
      policyVersion: payload.policyVersion.trim().slice(0, 32) || '2026.1',
      updatedAt: nowIso,
    };

    const saved = await this.deps.persistence.saveGdprConsent(record);
    if (saved) {
      const actorRole: AuditLogEntry['actorRole'] =
        caller.role === 'SUPERADMIN' || caller.role === 'superadmin'
          ? 'SUPERADMIN'
          : caller.role === 'ADMIN' || caller.role === 'admin'
            ? 'ADMIN'
            : 'USER';
      await this.deps.auditSink.writeAuditLog({
        timestamp: nowIso,
        actorId: caller.uid,
        actorRole,
        action: 'GDPR_COOKIE_CONSENT_SYNCED',
        severity: 'INFO',
        resource: 'gdpr_consents',
        details: `Consenso GDPR salvato (analytics=${String(record.analyticsCookies)}, marketing=${String(record.marketingCookies)})`,
        companyId: caller.companyId,
      });
    }

    return { saved };
  }

  async recordAuthenticatedAuditEvent(
    bearerToken: string,
    entry: {
      readonly action: string;
      readonly severity: AuditLogEntry['severity'];
      readonly resource: string;
      readonly details: string;
      readonly companyId?: string | null;
    }
  ): Promise<void> {
    const caller = await this.deps.persistence.verifyBearerUser(bearerToken);
    if (!caller) {
      throw new CoreDomainError('Sessione utente non valida.', 401);
    }
    const actorRole: AuditLogEntry['actorRole'] =
      caller.role === 'SUPERADMIN' || caller.role === 'superadmin'
        ? 'SUPERADMIN'
        : caller.role === 'ADMIN' || caller.role === 'admin'
          ? 'ADMIN'
          : 'USER';

    await this.deps.auditSink.writeAuditLog({
      timestamp: new Date(this.deps.clock.nowMs()).toISOString(),
      actorId: caller.uid,
      actorRole,
      action: entry.action,
      severity: entry.severity,
      resource: entry.resource,
      details: entry.details,
      companyId: entry.companyId ?? caller.companyId ?? null,
    });
  }
}
