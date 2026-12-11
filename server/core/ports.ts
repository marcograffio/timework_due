import type { AuditLogEntry, GdprConsentRecord, UserProfile } from '../../shared/types.ts';

export const TERMINAL_TOTP_PERIOD_SECONDS = 20;
export const AUTH_2FA_PERIOD_SECONDS = 30;
export const TOTP_DIGITS = 6;
export const MAX_CLOCK_DRIFT_MS = 120_000;

export interface SyncPunchPayload {
  readonly id: string;
  readonly employeeId: string;
  readonly terminalId: string;
  readonly timestampMs: number;
  readonly rawDeviceTimestampMs?: number;
  readonly anchoredServerOffsetMs?: number;
  readonly lastKnownServerTimeMs?: number;
  readonly totpCode: string;
  readonly totpSeed: string;
  readonly totpVerifiedLocally?: boolean;
  readonly totpRequired?: boolean;
  readonly isMockGps?: boolean;
  readonly clockTamperedLocally?: boolean;
}

export interface ValidatedPunchResult {
  readonly id: string;
  readonly accepted: boolean;
  readonly blocked: boolean;
  readonly validationStatus: 'valid' | 'anomalous';
  readonly anomalyReasons: readonly string[];
  readonly clockTampered: boolean;
  readonly totpVerified: boolean;
  readonly serverVerifiedAtMs?: number;
}

export interface ProvisionEmployeeCommand {
  readonly bearerToken: string;
  readonly email: string;
  readonly tempPassword: string;
  readonly displayName: string;
  readonly companyId?: string;
}

export type ProvisionEmployeeOutcome =
  | { readonly status: 'created'; readonly uid: string; readonly verificationEmailSent: boolean }
  | { readonly status: 'already_exists'; readonly uid?: string };

export interface BootstrapSuperadminCommand {
  readonly email: string;
  readonly password: string;
}

export interface LinkEmployeeHistoryOutcome {
  readonly linkedEmployees: number;
  readonly linkedLogs: number;
  readonly linkedLeaves: number;
}

export interface TwoFactorSetupOutcome {
  readonly secret: string;
  readonly otpauthUri: string;
  readonly setupToken: string;
  readonly periodSeconds: number;
}

export interface TwoFactorVerifyOutcome {
  readonly verified: true;
  readonly verifiedAtIso: string;
}

export interface TerminalTotpOutcome {
  readonly code: string;
  readonly step: number;
  readonly remainingSeconds: number;
  readonly periodSeconds: number;
  readonly serverTimeMs: number;
}

export interface TotpVerificationCheck {
  readonly valid: boolean;
  readonly matchedStep: number | null;
  readonly expectedStep: number;
}

export interface ClockPort {
  nowMs(): number;
}

export interface CryptoTotpPort {
  generateBase32Secret(byteLength?: number): string;
  computeTotpAtStep(seed: string, step: number): string;
  verifyTotpWithTolerance(
    seed: string,
    code: string,
    timestampMs: number,
    periodSeconds: number,
    windowRadius?: number
  ): TotpVerificationCheck;
}

export interface TokenSignerPort {
  signPayload(payloadObj: Record<string, unknown>): string;
  verifySignedPayload(token: string): Record<string, unknown> | null;
}

export interface AuditSinkPort {
  writeAuditLog(entry: Omit<AuditLogEntry, 'id'>): Promise<void>;
}

export interface PersistencePort {
  fetchUserProfile(userId: string): Promise<UserProfile | null>;
  saveGdprConsent(consent: GdprConsentRecord): Promise<boolean>;
  verifyBearerUser(bearerToken: string): Promise<{
    readonly uid: string;
    readonly email: string;
    readonly role: UserProfile['role'];
    readonly companyId: string | null;
  } | null>;
  provisionEmployeeAccount(input: ProvisionEmployeeCommand): Promise<ProvisionEmployeeOutcome>;
  bootstrapSuperadminAccount(
    input: BootstrapSuperadminCommand
  ): Promise<{ readonly status: 'created'; readonly uid: string }>;
  linkEmployeeHistory(bearerToken: string): Promise<LinkEmployeeHistoryOutcome>;
}

export interface CoreDependencies {
  readonly clock: ClockPort;
  readonly crypto: CryptoTotpPort;
  readonly tokenSigner: TokenSignerPort;
  readonly auditSink: AuditSinkPort;
  readonly persistence: PersistencePort;
}
