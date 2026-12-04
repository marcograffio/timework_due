import { useState } from 'react';
import { RefreshCw } from 'lucide-react';

interface RefreshButtonProps {
  compact?: boolean;
}

export function RefreshButton({ compact: _compact = false }: RefreshButtonProps) {
  const [refreshing, setRefreshing] = useState(false);

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations().catch(() => []);
        if (regs.length > 0) {
          await Promise.race([
            Promise.all(regs.map((r) => r.update().catch(() => {}))),
            new Promise((resolve) => window.setTimeout(resolve, 500)),
          ]);
        }
      }
    } catch {
      // ignore SW update check errors before reloading
    }
    window.location.reload();
  };

  return (
    <button
      type="button"
      onClick={() => void handleRefresh()}
      disabled={refreshing}
      aria-label="Aggiorna app e dati"
      title="Aggiorna pagina e sincronizza versione più recente"
      className="min-h-[38px] sm:min-h-[40px] inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-semibold rounded-xl border border-[#E4E2DD] dark:border-[#332D27] bg-white dark:bg-[#26221E] text-[#2D251F] dark:text-[#F5F3EE] hover:bg-[#F7F7F5] dark:hover:bg-[#332D27] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer select-none touch-manipulation"
    >
      <RefreshCw
        className={`w-3.5 h-3.5 text-[#2D251F] dark:text-[#E6A100] pointer-events-none ${
          refreshing ? 'animate-spin' : ''
        }`}
      />
      <span className="hidden sm:inline pointer-events-none">Aggiorna</span>
    </button>
  );
}
