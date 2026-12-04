import { Moon, Sun } from 'lucide-react';
import type { ThemeMode } from '../utils/theme';

interface ThemeToggleProps {
  theme: ThemeMode;
  onToggle: () => void;
  compact?: boolean;
}

export function ThemeToggle({ theme, onToggle, compact = false }: ThemeToggleProps) {
  const isDark = theme === 'dark';
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={isDark ? 'Passa al tema chiaro' : 'Passa al tema scuro'}
      title={isDark ? 'Passa al tema chiaro' : 'Passa al tema scuro'}
      className="min-h-[38px] sm:min-h-[40px] min-w-[38px] sm:min-w-[40px] inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-semibold rounded-xl border border-[#E4E2DD] dark:border-[#332D27] bg-white dark:bg-[#1D1A17] text-[#2D251F] dark:text-[#F5F3EE] hover:bg-[#F7F7F5] dark:hover:bg-[#26221E] transition-colors whitespace-nowrap shrink-0 cursor-pointer select-none touch-manipulation"
    >
      {isDark ? (
        <>
          <Sun className="w-3.5 h-3.5 text-[#E6A100] pointer-events-none" />
          {!compact && <span className="hidden sm:inline pointer-events-none">Tema Chiaro</span>}
        </>
      ) : (
        <>
          <Moon className="w-3.5 h-3.5 text-[#2D251F] pointer-events-none" />
          {!compact && <span className="hidden sm:inline pointer-events-none">Tema Scuro</span>}
        </>
      )}
    </button>
  );
}
