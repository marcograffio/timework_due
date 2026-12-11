import type { AuditLogEntry } from '../../shared/types.ts';
import type { AuditSinkPort } from '../core/ports.ts';
import { sanitizePiiText } from './pii-filter.ts';
import { scanAndRedactSecrets } from './vault-guard.ts';

export type PersistAuditFn = (entry: Omit<AuditLogEntry, 'id'>) => Promise<void>;

export class AutoAuditLogger implements AuditSinkPort {
  private readonly persistAudit: PersistAuditFn;

  constructor(persistAudit: PersistAuditFn) {
    this.persistAudit = persistAudit;
  }

  async writeAuditLog(entry: Omit<AuditLogEntry, 'id'>): Promise<void> {
    const vaultScan = scanAndRedactSecrets(entry.details, 480);
    const cleanDetails = sanitizePiiText(vaultScan.sanitizedText, 480) || '-';
    const effectiveSeverity =
      vaultScan.secretDetected && entry.severity === 'INFO' ? 'BLOCKED' : entry.severity;

    const sanitizedEntry: Omit<AuditLogEntry, 'id'> = {
      timestamp: entry.timestamp || new Date().toISOString(),
      actorId: entry.actorId,
      actorRole: entry.actorRole,
      action: vaultScan.secretDetected
        ? `VAULT_GUARD_REDACTED:${entry.action.slice(0, 48)}`
        : entry.action.trim().slice(0, 80) || 'UNKNOWN_ACTION',
      severity: effectiveSeverity,
      resource: entry.resource.trim().slice(0, 120) || 'system',
      details: cleanDetails,
      companyId: entry.companyId ?? null,
    };

    try {
      await this.persistAudit(sanitizedEntry);
    } catch {
      // Non-blocking audit persistence
    }
  }
}
