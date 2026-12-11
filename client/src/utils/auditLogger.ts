import { supabase } from '../supabaseClient';
import type { AuditLogEntry, UserRole } from '../../../shared/types';

export async function logAuditEvent(
  action: string,
  severity: AuditLogEntry['severity'],
  resource: string,
  details: string,
  actorRole: UserRole | 'SYSTEM' = 'SYSTEM',
  companyId?: string | null
): Promise<void> {
  try {
    const { data: { user } } = await supabase.auth.getUser();
    const actorId = user ? user.id : null;

    // PII & Secret Filtering (Sanitizzazione base)
    const sanitizedDetails = details
      .replace(/([a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+)/g, '[email-oscurata]')
      .replace(/(bearer\s+[a-zA-Z0-9_\-.~+/]+=*)/gi, '[token-bloccato]');

    await supabase.from('audit_logs').insert({
      timestamp: new Date().toISOString(),
      actor_id: actorId,
      actor_role: actorRole,
      action,
      severity,
      resource,
      details: sanitizedDetails,
      company_id: companyId ?? null,
    });
  } catch (err) {
    console.warn('Errore scrittura audit log:', err);
  }
}
