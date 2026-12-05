const DEV_SECURITY_IDLE_TIMEOUT_MS = 15 * 60 * 1000;
const DEV_SECURITY_STORAGE_KEY = 'presenzaqr_dev_security_bypass_v1';

export function isDevSecurityBypassEnvironmentAllowed(): boolean {
  if (typeof window === 'undefined') {
    return Boolean(import.meta.env?.DEV);
  }
  const host = (window.location.hostname || '').toLowerCase();
  if (host.startsWith('ais-pre-')) {
    return false;
  }
  return Boolean(
    import.meta.env?.DEV ||
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '[::1]' ||
      host.startsWith('ais-dev-')
  );
}

export interface DevSecurityBypassState {
  disabled: boolean;
  disabledAtMs: number;
  lastActivityMs: number;
}

export interface DevSecurityReadResult {
  state: DevSecurityBypassState;
  autoReactivated: boolean;
}

const DEFAULT_STATE: DevSecurityBypassState = {
  disabled: false,
  disabledAtMs: 0,
  lastActivityMs: 0,
};

export function readDevSecurityBypassState(
  now: number = Date.now()
): DevSecurityReadResult {
  if (typeof window === 'undefined' || !isDevSecurityBypassEnvironmentAllowed()) {
    return { state: DEFAULT_STATE, autoReactivated: false };
  }
  try {
    const raw = window.localStorage.getItem(DEV_SECURITY_STORAGE_KEY);
    if (!raw) {
      return { state: DEFAULT_STATE, autoReactivated: false };
    }
    const parsed = JSON.parse(raw) as Partial<DevSecurityBypassState>;
    if (!parsed.disabled) {
      return { state: DEFAULT_STATE, autoReactivated: false };
    }
    const lastActivityMs = Number(parsed.lastActivityMs) || 0;
    const disabledAtMs = Number(parsed.disabledAtMs) || lastActivityMs;
    if (now - lastActivityMs >= DEV_SECURITY_IDLE_TIMEOUT_MS) {
      window.localStorage.setItem(
        DEV_SECURITY_STORAGE_KEY,
        JSON.stringify(DEFAULT_STATE)
      );
      return { state: DEFAULT_STATE, autoReactivated: true };
    }
    return {
      state: {
        disabled: true,
        disabledAtMs,
        lastActivityMs,
      },
      autoReactivated: false,
    };
  } catch {
    return { state: DEFAULT_STATE, autoReactivated: false };
  }
}

export function writeDevSecurityBypassState(
  disabled: boolean,
  now: number = Date.now()
): DevSecurityBypassState {
  if (!isDevSecurityBypassEnvironmentAllowed()) {
    return DEFAULT_STATE;
  }
  const next: DevSecurityBypassState = disabled
    ? {
        disabled: true,
        disabledAtMs: now,
        lastActivityMs: now,
      }
    : DEFAULT_STATE;

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(
        DEV_SECURITY_STORAGE_KEY,
        JSON.stringify(next)
      );
    } catch {
      // ignore storage errors
    }
  }
  return next;
}

export function touchDevSecurityBypassActivity(
  now: number = Date.now()
): DevSecurityReadResult {
  if (!isDevSecurityBypassEnvironmentAllowed()) {
    return { state: DEFAULT_STATE, autoReactivated: false };
  }
  const current = readDevSecurityBypassState(now);
  if (!current.state.disabled) {
    return current;
  }
  const next: DevSecurityBypassState = {
    disabled: true,
    disabledAtMs: current.state.disabledAtMs,
    lastActivityMs: now,
  };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(
        DEV_SECURITY_STORAGE_KEY,
        JSON.stringify(next)
      );
    } catch {
      // ignore storage errors
    }
  }
  return { state: next, autoReactivated: false };
}

export function getRemainingBypassMs(
  state: DevSecurityBypassState,
  now: number = Date.now()
): number {
  if (!isDevSecurityBypassEnvironmentAllowed() || !state.disabled) return 0;
  return Math.max(
    0,
    DEV_SECURITY_IDLE_TIMEOUT_MS - Math.max(0, now - state.lastActivityMs)
  );
}

export function formatRemainingCountdown(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
