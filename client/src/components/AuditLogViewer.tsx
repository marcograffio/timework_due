import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Info,
  RefreshCw,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { supabase } from '../supabaseClient';
import type {
  AuditActorRole,
  AuditLogEntry,
  AuditSeverity,
  CompanyTenant,
  Employee,
} from '../types';
import { getLocalAuditLogs } from '../utils/audit';
import { formatAdminDisplayActor, resolveCompanyAdminFullName } from '../utils/calculations';

interface AuditLogViewerProps {
  /** If provided, scopes entries to the given company; otherwise shows global platform audit logs (Superadmin). */
  companyId?: string;
  companyAdminName?: string;
  currentUserDisplayName?: string;
  employees?: Employee[];
  companies?: CompanyTenant[];
  title?: string;
  subtitle?: string;
}

interface SupabaseAuditRow {
  readonly id: string;
  readonly timestamp: string;
  readonly actor_id: string | null;
  readonly actor_role: string | null;
  readonly action: string;
  readonly severity: string;
  readonly resource: string;
  readonly details: string;
  readonly company_id: string | null;
}

function normalizeActorRole(raw: string | null | undefined): AuditActorRole {
  const upper = (raw || '').toUpperCase();
  if (upper === 'SUPERADMIN' || upper === 'ADMIN' || upper === 'USER' || upper === 'SYSTEM') {
    return upper;
  }
  return 'USER';
}

function normalizeSeverity(raw: string | null | undefined): AuditSeverity {
  if (raw === 'WARNING' || raw === 'BLOCKED') return raw;
  return 'INFO';
}

export function AuditLogViewer({
  companyId,
  companyAdminName,
  currentUserDisplayName,
  employees,
  companies,
  title = 'Registro Auto-Audit & Sicurezza',
  subtitle = 'Tracciamento immutabile degli eventi critici e delle operazioni amministrative.',
}: AuditLogViewerProps) {
  const [remoteLogs, setRemoteLogs] = useState<AuditLogEntry[]>([]);
  const [localLogs, setLocalLogs] = useState<AuditLogEntry[]>(() => getLocalAuditLogs());
  const [severityFilter, setSeverityFilter] = useState<'ALL' | AuditSeverity>('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [loading, setLoading] = useState(false);
  const [permissionNotice, setPermissionNotice] = useState(false);

  const resolveEntryActorName = (entry: AuditLogEntry): string => {
    const raw = (entry.actorEmailMasked || '').trim();
    if (raw && !raw.includes('@') && raw !== '***' && raw !== 'utente-anonimo') {
      return raw;
    }
    if (entry.actorRole === 'SUPERADMIN') {
      return currentUserDisplayName || 'Superadmin Master';
    }
    if (entry.companyId && companies && companies.length > 0) {
      const comp = companies.find((c) => c.id === entry.companyId);
      if (comp) {
        const compAdmin = resolveCompanyAdminFullName(comp, employees);
        if (compAdmin) return compAdmin;
      }
    }
    if (entry.actorRole === 'ADMIN') {
      return formatAdminDisplayActor(raw, companyAdminName, employees) || companyAdminName || 'Admin Aziendale';
    }
    return formatAdminDisplayActor(raw, companyAdminName, employees) || 'Utente';
  };

  useEffect(() => {
    const syncLocal = () => setLocalLogs(getLocalAuditLogs());
    window.addEventListener('presenzaqr-audit-changed', syncLocal);
    return () => {
      window.removeEventListener('presenzaqr-audit-changed', syncLocal);
    };
  }, []);

  const fetchRemoteLogs = useCallback(async () => {
    setLoading(true);
    try {
      let req = supabase
        .from('audit_logs')
        .select('id, timestamp, actor_id, actor_role, action, severity, resource, details, company_id')
        .order('timestamp', { ascending: false })
        .limit(150);

      if (companyId) {
        req = req.eq('company_id', companyId);
      }

      const { data, error } = await req;
      if (error) {
        setPermissionNotice(true);
        return;
      }

      setPermissionNotice(false);
      const rows = (data ?? []) as SupabaseAuditRow[];
      const mapped: AuditLogEntry[] = rows.map((row) => {
        const parsedMs = row.timestamp ? Date.parse(row.timestamp) : 0;
        return {
          id: String(row.id),
          actorId: row.actor_id ? String(row.actor_id) : 'system',
          actorEmailMasked: 'utente-anonimo',
          actorRole: normalizeActorRole(row.actor_role),
          action: row.action || 'EVENT',
          severity: normalizeSeverity(row.severity),
          resource: row.resource || '-',
          details: row.details || '-',
          companyId: row.company_id ? String(row.company_id) : undefined,
          createdAtMs: Number.isFinite(parsedMs) ? parsedMs : 0,
          createdAt: row.timestamp,
        };
      });
      setRemoteLogs(mapped);
    } catch {
      setPermissionNotice(true);
    } finally {
      setLoading(false);
    }
  }, [companyId]);

  useEffect(() => {
    void fetchRemoteLogs();

    const channelName = companyId ? `audit_logs_company_${companyId}` : 'audit_logs_global';
    const channel = supabase
      .channel(channelName)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'audit_logs',
        },
        () => {
          void fetchRemoteLogs();
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [companyId, fetchRemoteLogs]);

  const mergedLogs = useMemo(() => {
    const map = new Map<string, AuditLogEntry>();
    for (const entry of remoteLogs) {
      map.set(entry.id, entry);
    }
    for (const entry of localLogs) {
      if (companyId && entry.companyId !== companyId) continue;
      // Avoid near-duplicate entries created locally right before Supabase insert completed
      const hasCloseRemote = remoteLogs.some(
        (r) =>
          r.action === entry.action &&
          r.resource === entry.resource &&
          Math.abs(r.createdAtMs - entry.createdAtMs) < 5000
      );
      if (!hasCloseRemote && !map.has(entry.id)) {
        map.set(entry.id, entry);
      }
    }
    return Array.from(map.values()).sort((a, b) => b.createdAtMs - a.createdAtMs);
  }, [remoteLogs, localLogs, companyId]);

  const filteredLogs = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return mergedLogs.filter((entry) => {
      if (severityFilter !== 'ALL' && entry.severity !== severityFilter) {
        return false;
      }
      if (!q) return true;
      const actorDisplay = resolveEntryActorName(entry).toLowerCase();
      return (
        entry.action.toLowerCase().includes(q) ||
        entry.resource.toLowerCase().includes(q) ||
        entry.details.toLowerCase().includes(q) ||
        actorDisplay.includes(q) ||
        entry.actorRole.toLowerCase().includes(q)
      );
    });
  }, [mergedLogs, severityFilter, searchTerm, companyAdminName, currentUserDisplayName, employees, companies]);

  const counts = useMemo(() => {
    let blocked = 0;
    let warning = 0;
    let info = 0;
    for (const e of mergedLogs) {
      if (e.severity === 'BLOCKED') blocked += 1;
      else if (e.severity === 'WARNING') warning += 1;
      else info += 1;
    }
    return { blocked, warning, info, total: mergedLogs.length };
  }, [mergedLogs]);

  return (
    <section className="bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl overflow-hidden shadow-2xs">
      <div className="px-5 py-4 border-b border-[#EFEFED] dark:border-[#332D27] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-[#2D251F]/10 dark:bg-[#E6A100]/15 text-[#2D251F] dark:text-[#E6A100] flex items-center justify-center shrink-0 mt-0.5">
            <ShieldCheck className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-[#2D251F] dark:text-[#F5F3EE]">{title}</h2>
            <p className="text-xs text-[#6B635B] dark:text-[#B8B0A6]">{subtitle}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
          <button
            type="button"
            onClick={() => void fetchRemoteLogs()}
            disabled={loading}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border bg-[#F7F7F5] dark:bg-[#26221E] text-[#2D251F] dark:text-[#F5F3EE] border-[#E4E2DD] dark:border-[#332D27] hover:bg-[#ECECE9] dark:hover:bg-[#332D27] transition-colors disabled:opacity-50"
            title="Aggiorna log da Supabase"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
            <span>Aggiorna</span>
          </button>
          <button
            type="button"
            onClick={() => setSeverityFilter('ALL')}
            className={`px-2.5 py-1 rounded-lg border transition-colors ${
              severityFilter === 'ALL'
                ? 'bg-[#2D251F] dark:bg-[#D63F34] text-white border-transparent'
                : 'bg-[#F7F7F5] dark:bg-[#26221E] text-[#6B635B] dark:text-[#B8B0A6] border-[#E4E2DD] dark:border-[#332D27]'
            }`}
          >
            Tutti ({counts.total})
          </button>
          <button
            type="button"
            onClick={() => setSeverityFilter('BLOCKED')}
            className={`px-2.5 py-1 rounded-lg border transition-colors ${
              severityFilter === 'BLOCKED'
                ? 'bg-red-600 text-white border-transparent'
                : 'bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300 border-red-200 dark:border-red-900/50'
            }`}
          >
            Bloccati ({counts.blocked})
          </button>
          <button
            type="button"
            onClick={() => setSeverityFilter('WARNING')}
            className={`px-2.5 py-1 rounded-lg border transition-colors ${
              severityFilter === 'WARNING'
                ? 'bg-amber-600 text-white border-transparent'
                : 'bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-900/50'
            }`}
          >
            Avvisi ({counts.warning})
          </button>
          <button
            type="button"
            onClick={() => setSeverityFilter('INFO')}
            className={`px-2.5 py-1 rounded-lg border transition-colors ${
              severityFilter === 'INFO'
                ? 'bg-emerald-600 text-white border-transparent'
                : 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-900/50'
            }`}
          >
            Info ({counts.info})
          </button>
        </div>
      </div>

      <div className="px-5 py-3 border-b border-[#EFEFED] dark:border-[#332D27] bg-[#F7F7F5]/60 dark:bg-[#26221E]/40 flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full sm:w-80">
          <Search className="w-3.5 h-3.5 text-[#6B635B] dark:text-[#B8B0A6] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Filtra azione, risorsa, dettagli o ruolo..."
            className="w-full pl-8 pr-3 py-1.5 text-xs border border-[#E4E2DD] dark:border-[#332D27] bg-white dark:bg-[#1D1A17] text-[#2D251F] dark:text-[#F5F3EE] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#E6A100]/40"
          />
        </div>
        {permissionNotice && (
          <span className="text-[11px] text-amber-700 dark:text-amber-300">
            Visualizzazione cache locale attiva: accedi con Supabase Auth o verifica le policy RLS su `audit_logs` per la sincronizzazione cloud.
          </span>
        )}
      </div>

      {filteredLogs.length === 0 ? (
        <div className="p-8 text-center text-xs text-[#6B635B] dark:text-[#B8B0A6]">
          Nessun evento di audit registrato per i filtri selezionati.
        </div>
      ) : (
        <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 bg-[#F7F7F5] dark:bg-[#26221E] z-10">
              <tr className="border-b border-[#E4E2DD] dark:border-[#332D27] text-[11px] font-semibold text-[#6B635B] dark:text-[#B8B0A6]">
                <th className="py-2.5 px-4">Data / Ora</th>
                <th className="py-2.5 px-4">Livello</th>
                <th className="py-2.5 px-4">Attore</th>
                <th className="py-2.5 px-4">Azione &amp; Dettagli</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFEFED] dark:divide-[#332D27] text-xs">
              {filteredLogs.map((entry) => (
                <tr key={entry.id} className="hover:bg-[#F7F7F5]/60 dark:hover:bg-[#26221E]/50 align-top">
                  <td className="py-2.5 px-4 font-mono text-[11px] text-[#6B635B] dark:text-[#B8B0A6] whitespace-nowrap tabular-nums">
                    {new Date(entry.createdAtMs).toLocaleString('it-IT')}
                  </td>
                  <td className="py-2.5 px-4 whitespace-nowrap">
                    {entry.severity === 'BLOCKED' ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300">
                        <Ban className="w-3 h-3" />
                        BLOCKED
                      </span>
                    ) : entry.severity === 'WARNING' ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300">
                        <AlertTriangle className="w-3 h-3" />
                        WARNING
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300">
                        <Info className="w-3 h-3" />
                        INFO
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 px-4 whitespace-nowrap">
                    <span className="inline-block px-1.5 py-0.5 mr-1.5 rounded bg-[#ECECE9] dark:bg-[#26221E] text-[10px] font-bold text-[#2D251F] dark:text-[#E6A100]">
                      {entry.actorRole}
                    </span>
                    <span className="text-[11px] font-medium text-[#2D251F] dark:text-[#F5F3EE]">
                      {resolveEntryActorName(entry)}
                    </span>
                  </td>
                  <td className="py-2.5 px-4 max-w-xl">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="font-mono font-semibold text-[11px] text-[#2D251F] dark:text-[#F5F3EE]">
                        {entry.action}
                      </span>
                      {entry.resource && entry.resource !== '-' && (
                        <span className="font-mono text-[11px] text-[#6B635B] dark:text-[#B8B0A6] truncate max-w-xs">
                          · {entry.resource}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6] mt-0.5 break-words">
                      {entry.details}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
