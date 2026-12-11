import { useState, useEffect } from 'react';
import { supabase } from '../supabaseClient';
import type { AuditLogEntry } from '../../../shared/types';
import { ShieldAlert, Info, AlertTriangle, RefreshCw } from 'lucide-react';

export function SuperadminAuditViewer() {
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = useState(false);

  const fetchLogs = async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('audit_logs')
        .select('*')
        .order('timestamp', { ascending: false })
        .limit(50);

      if (!error && data) {
        setLogs(
          data.map((row) => ({
            id: String(row.id),
            timestamp: String(row.timestamp),
            actorId: row.actor_id ? String(row.actor_id) : null,
            actorRole: row.actor_role as AuditLogEntry['actorRole'],
            action: String(row.action),
            severity: row.severity as AuditLogEntry['severity'],
            resource: String(row.resource),
            details: String(row.details),
            companyId: row.company_id ? String(row.company_id) : undefined,
          }))
        );
      }
    } catch {
      // Ignorato se tabelle non ancora popolate
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchLogs();
  }, []);

  return (
    <div className="bg-[#1D1A17] border border-[#332D27] rounded-2xl p-6 text-[#F5F3EE] space-y-4 shadow-xl">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-base font-bold flex items-center gap-2">
            <ShieldAlert className="w-5 h-5 text-[#D63F34]" />
            Registro Auto-Audit &amp; Sicurezza (Superadmin)
          </h3>
          <p className="text-xs text-[#B8B0A6] mt-0.5">
            Monitoraggio immutabile delle azioni critiche, accessi e tentativi bloccati con mascheramento PII.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void fetchLogs()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#26221E] hover:bg-[#332D27] border border-[#332D27] rounded-xl text-[#F5F3EE] transition-colors disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Aggiorna</span>
        </button>
      </div>

      <div className="divide-y divide-[#332D27] rounded-xl border border-[#332D27] bg-[#26221E]/50 overflow-hidden max-h-[400px] overflow-y-auto font-mono text-xs">
        {logs.length === 0 ? (
          <div className="p-6 text-center text-[#B8B0A6]">
            Nessun evento di audit registrato al momento.
          </div>
        ) : (
          logs.map((log) => (
            <div key={log.id} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-[#26221E] transition-colors">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold ${
                      log.severity === 'BLOCKED'
                        ? 'bg-red-950/60 text-red-400 border border-red-800'
                        : log.severity === 'WARNING'
                        ? 'bg-amber-950/60 text-amber-400 border border-amber-800'
                        : 'bg-blue-950/60 text-blue-400 border border-blue-800'
                    }`}
                  >
                    {log.severity === 'BLOCKED' ? (
                      <AlertTriangle className="w-3 h-3" />
                    ) : log.severity === 'WARNING' ? (
                      <AlertTriangle className="w-3 h-3" />
                    ) : (
                      <Info className="w-3 h-3" />
                    )}
                    {log.severity}
                  </span>
                  <span className="font-bold text-[#F5F3EE]">{log.action}</span>
                  <span className="text-[#B8B0A6] text-[11px]">({log.resource})</span>
                </div>
                <div className="text-[11px] text-[#B8B0A6]">{log.details}</div>
              </div>
              <div className="text-right text-[10px] text-[#B8B0A6] shrink-0">
                <div>Ruolo: <strong className="text-[#F5F3EE]">{log.actorRole}</strong></div>
                <div className="tabular-nums">{new Date(log.timestamp).toLocaleString('it-IT')}</div>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
