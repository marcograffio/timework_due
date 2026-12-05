import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db } from '../firebase';
import type { AuditActorRole, AuditLogEntry, AuditSeverity } from '../types';

const AUDIT_FALLBACK_STORAGE_KEY = 'presenzaqr_audit_fallback_v1';
const MAX_FALLBACK_ENTRIES = 100;

/**
 * Masks an email address preserving only minimal diagnostic context (GDPR PII minimization).
 * Example: "mario.rossi@azienda.it" -> "ma***@azienda.it"
 */
export function maskEmail(email: string | null | undefined): string {
  if (!email) return 'utente-anonimo';
  const cleaned = email.trim().toLowerCase();
  const atIdx = cleaned.indexOf('@');
  if (atIdx <= 0) return '***';
  const local = cleaned.slice(0, atIdx);
  const domain = cleaned.slice(atIdx + 1);
  const prefix = local.slice(0, Math.min(2, local.length));
  return `${prefix}***@${domain}`.slice(0, 150);
}

/**
 * Masks sensitive Personal Identifiable Information (PII) and redacts any accidental
 * API keys, Bearer tokens, or password patterns before saving to the Audit Log.
 */
export function sanitizeAuditText(raw: string, maxLength = 480): string {
  let out = raw;

  // 1. Vault Guard: redact any API keys, Bearer tokens, or password assignments
  out = out.replace(/AIza[0-9A-Za-z\-_]{20,}/g, '[API_KEY_OSCURATA]');
  out = out.replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [TOKEN_OSCURATO]');
  out = out.replace(/(password|pwd|secret|token)\s*[:=]\s*\S+/gi, '$1=[OSCURATO]');

  // 2. PII Masking: emails
  out = out.replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, (match) =>
    maskEmail(match)
  );

  // 3. PII Masking: Italian Codice Fiscale (16 chars alphanumeric pattern)
  out = out.replace(/\b[A-Z]{6}\d{2}[A-Z]\d{2}[A-Z]\d{3}[A-Z]\b/gi, '[CF_OSCURATO]');

  // 4. PII Masking: IBAN
  out = out.replace(/\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/gi, '[IBAN_OSCURATO]');

  return out.trim().slice(0, maxLength);
}

export interface RecordAuditParams {
  readonly action: string;
  readonly severity: AuditSeverity;
  readonly resource: string;
  readonly details: string;
  readonly actorRole: AuditActorRole;
  readonly companyId?: string;
}

function makeAuditId(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `aud_${Date.now()}_${rand}`;
}

export function getLocalAuditLogs(): AuditLogEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(AUDIT_FALLBACK_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is AuditLogEntry => {
      if (!item || typeof item !== 'object') return false;
      const obj = item as Partial<AuditLogEntry>;
      return (
        typeof obj.id === 'string' &&
        typeof obj.action === 'string' &&
        (obj.severity === 'INFO' || obj.severity === 'WARNING' || obj.severity === 'BLOCKED') &&
        typeof obj.createdAtMs === 'number'
      );
    });
  } catch {
    return [];
  }
}

function saveLocalAuditEntry(entry: AuditLogEntry): void {
  if (typeof window === 'undefined') return;
  try {
    const existing = getLocalAuditLogs();
    const updated = [entry, ...existing.filter((e) => e.id !== entry.id)].slice(
      0,
      MAX_FALLBACK_ENTRIES
    );
    window.localStorage.setItem(AUDIT_FALLBACK_STORAGE_KEY, JSON.stringify(updated));
    window.dispatchEvent(new CustomEvent('presenzaqr-audit-changed'));
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Appends an immutable, PII-sanitized security/admin audit record to Firestore `/auditLogs`
 * (plus local mirror so events remain inspectable even if rules are pending deploy or offline).
 */
export async function recordAuditLog(params: RecordAuditParams): Promise<void> {
  const user = auth.currentUser;
  const createdAtMs = Date.now();
  const auditId = makeAuditId();
  const cleanCompanyId =
    params.companyId && /^[a-zA-Z0-9_-]+$/.test(params.companyId)
      ? params.companyId.slice(0, 128)
      : undefined;

  const entry: AuditLogEntry = {
    id: auditId,
    actorId: user?.uid ? user.uid.slice(0, 128) : 'anonymous',
    actorEmailMasked: maskEmail(user?.email),
    actorRole: params.actorRole,
    action: params.action.trim().slice(0, 80) || 'UNKNOWN_ACTION',
    severity: params.severity,
    resource: params.resource.trim().slice(0, 120) || 'system',
    details: sanitizeAuditText(params.details, 480) || '-',
    ...(cleanCompanyId ? { companyId: cleanCompanyId } : {}),
    createdAtMs,
  };

  saveLocalAuditEntry(entry);

  if (!user || !user.emailVerified) {
    return;
  }

  const firestorePayload: Record<string, unknown> = {
    actorId: entry.actorId,
    actorEmailMasked: entry.actorEmailMasked,
    actorRole: entry.actorRole,
    action: entry.action,
    severity: entry.severity,
    resource: entry.resource,
    details: entry.details,
    createdAtMs: entry.createdAtMs,
    createdAt: serverTimestamp(),
  };

  if (cleanCompanyId) {
    firestorePayload.companyId = cleanCompanyId;
  }

  try {
    await setDoc(doc(db, 'auditLogs', auditId), firestorePayload);
  } catch {
    // Non-blocking audit persistence
  }
}

const AUDIT_RETENTION_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export function purgeExpiredAuditLogs(): void {
  if (typeof window === 'undefined') return;
  try {
    const existing = getLocalAuditLogs();
    const now = Date.now();
    const fresh = existing.filter((e) => now - (e.createdAtMs || 0) <= AUDIT_RETENTION_MS);
    if (fresh.length < existing.length) {
      window.localStorage.setItem(AUDIT_FALLBACK_STORAGE_KEY, JSON.stringify(fresh));
      window.dispatchEvent(new CustomEvent('presenzaqr-audit-changed'));
    }
  } catch {
    // ignore
  }
}

