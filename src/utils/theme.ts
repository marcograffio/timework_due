import { useCallback, useEffect, useState } from 'react';

export type ThemeMode = 'light' | 'dark';

const THEME_STORAGE_KEY = 'presenzaqr_theme_v1';

export function getInitialTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'dark';
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'dark' || saved === 'light') {
      return saved;
    }
  } catch {
    // ignore storage errors
  }
  return 'dark';
}

export function applyThemeToDom(mode: ThemeMode): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (mode === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }
  root.style.colorScheme = mode;
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', mode === 'dark' ? '#1D1A17' : '#FFFFFF');
  }
}

export function detectMacInlineTitlebar(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false;
  }
  const ua = navigator.userAgent || '';
  const platform = navigator.platform || '';
  const isIOS =
    /iPad|iPhone|iPod/.test(ua) ||
    (platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isMacDesktop = /Mac/i.test(platform || ua) && !isIOS;
  if (!isMacDesktop) return false;

  if (typeof document !== 'undefined' && document.fullscreenElement) {
    return false;
  }

  const nav = navigator as Navigator & {
    standalone?: boolean;
    windowControlsOverlay?: { visible?: boolean };
  };
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: window-controls-overlay)').matches ||
    nav.standalone === true;
  if (!isStandalone) return false;

  const isSafariMac =
    /Safari/i.test(ua) &&
    !/Chrome|CriOS|Chromium|Edg|OPR|Comet|Firefox/i.test(ua);
  const wcoVisible = Boolean(nav.windowControlsOverlay?.visible);
  const hasInlineChrome =
    (window.outerHeight > 0 && window.outerHeight - window.innerHeight <= 24) ||
    isSafariMac ||
    wcoVisible;

  return hasInlineChrome;
}

export function useMacInlineTitlebarSync(): void {
  useEffect(() => {
    const sync = () => {
      if (typeof document === 'undefined') return;
      document.documentElement.classList.toggle(
        'mac-inline-titlebar',
        detectMacInlineTitlebar()
      );
    };
    sync();
    window.addEventListener('resize', sync);
    document.addEventListener('fullscreenchange', sync);
    const mq = window.matchMedia('(display-mode: standalone)');
    mq.addEventListener?.('change', sync);
    return () => {
      window.removeEventListener('resize', sync);
      document.removeEventListener('fullscreenchange', sync);
      mq.removeEventListener?.('change', sync);
    };
  }, []);
}

export function useTheme() {
  const [theme, setThemeState] = useState<ThemeMode>(() => {
    const initial = getInitialTheme();
    applyThemeToDom(initial);
    return initial;
  });

  const setTheme = useCallback(
    (next: ThemeMode | ((prev: ThemeMode) => ThemeMode)) => {
      setThemeState((prev) => {
        const resolved = typeof next === 'function' ? next(prev) : next;
        applyThemeToDom(resolved);
        try {
          window.localStorage.setItem(THEME_STORAGE_KEY, resolved);
        } catch {
          // ignore storage errors
        }
        return resolved;
      });
    },
    []
  );

  useEffect(() => {
    applyThemeToDom(theme);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => {
      const domIsDark =
        typeof document !== 'undefined'
          ? document.documentElement.classList.contains('dark')
          : prev === 'dark';
      const next: ThemeMode = domIsDark ? 'light' : 'dark';
      applyThemeToDom(next);
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  return { theme, setTheme, toggleTheme };
}
