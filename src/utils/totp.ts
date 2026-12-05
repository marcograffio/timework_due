import type { Employee, Terminal } from '../types';

export const TOTP_PERIOD_SECONDS = 30;
const TOTP_DIGITS = 6;

export interface CountdownVisualState {
  tone: 'green' | 'orange' | 'red';
  label: string;
  barColorClass: string;
  textColorClass: string;
}

export function getCountdownVisualState(remainingSeconds: number): CountdownVisualState {
  if (remainingSeconds <= 5) {
    return {
      tone: 'red',
      label: 'Ultimo istante',
      barColorClass: 'bg-[#D63F34] dark:bg-red-500',
      textColorClass: 'text-[#D63F34] dark:text-red-400',
    };
  }
  if (remainingSeconds <= 10) {
    return {
      tone: 'orange',
      label: 'In scadenza',
      barColorClass: 'bg-orange-500 dark:bg-orange-400',
      textColorClass: 'text-orange-600 dark:text-orange-400',
    };
  }
  return {
    tone: 'green',
    label: 'Valido',
    barColorClass: 'bg-emerald-600 dark:bg-emerald-500',
    textColorClass: 'text-emerald-700 dark:text-emerald-400',
  };
}

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const SYNCED_TERMINALS_KEY = 'presenzaqr_synced_terminals_v1';
const SYNCED_EMPLOYEE_SEEDS_KEY = 'presenzaqr_synced_emp_seeds_v1';

function isValidBase32Seed(seed?: string): boolean {
  if (!seed) return false;
  const cleaned = seed.trim().toUpperCase();
  return /^[A-Z2-7]{8,128}$/.test(cleaned);
}

export function generateTotpSeed(length = 20): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += BASE32_ALPHABET[bytes[i] % BASE32_ALPHABET.length];
  }
  return out;
}

/**
 * Deterministic Base32 fallback seed for legacy terminals created before totpSeed was stored.
 */
export function resolveTerminalTotpSeed(terminal: Pick<Terminal, 'id' | 'qrSecret' | 'totpSeed'>): string {
  if (terminal.totpSeed && isValidBase32Seed(terminal.totpSeed)) {
    return terminal.totpSeed.trim().toUpperCase();
  }
  const source = `${terminal.id}:${terminal.qrSecret}:PRESENZAQR_TOTP_V1`;
  let hash = 2166136261;
  let out = '';
  for (let i = 0; i < 20; i++) {
    const ch = source.charCodeAt(i % source.length);
    hash ^= ch + i * 31;
    hash = Math.imul(hash, 16777619) >>> 0;
    out += BASE32_ALPHABET[hash % BASE32_ALPHABET.length];
  }
  return out;
}

export function resolveEffectiveTotpSeed(
  terminal: Pick<Terminal, 'id' | 'qrSecret' | 'totpSeed'>,
  employee?: Pick<Employee, 'totpSeed'> | null
): string {
  if (employee?.totpSeed && isValidBase32Seed(employee.totpSeed)) {
    return employee.totpSeed.trim().toUpperCase();
  }
  return resolveTerminalTotpSeed(terminal);
}

function decodeBase32(input: string): Uint8Array {
  const cleaned = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];

  for (let i = 0; i < cleaned.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(bytes);
}

async function computeTotpAtStep(seed: string, step: number): Promise<string> {
  const keyBytes = decodeBase32(seed);
  if (keyBytes.length === 0) {
    throw new Error('Seed TOTP non valido');
  }

  const counterBuf = new ArrayBuffer(8);
  const view = new DataView(counterBuf);
  const high = Math.floor(step / 0x100000000);
  const low = step >>> 0;
  view.setUint32(0, high, false);
  view.setUint32(4, low, false);

  const keyArrayBuffer = keyBytes.buffer.slice(
    keyBytes.byteOffset,
    keyBytes.byteOffset + keyBytes.byteLength
  ) as ArrayBuffer;

  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyArrayBuffer,
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign']
  );

  const sigBuf = await crypto.subtle.sign('HMAC', cryptoKey, counterBuf);
  const hmac = new Uint8Array(sigBuf);
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  const otp = binary % 10 ** TOTP_DIGITS;
  return String(otp).padStart(TOTP_DIGITS, '0');
}

export async function generateTotpCode(
  seed: string,
  timestampMs = Date.now()
): Promise<{
  code: string;
  step: number;
  remainingSeconds: number;
  periodSeconds: number;
}> {
  const totalSec = Math.floor(timestampMs / 1000);
  const step = Math.floor(totalSec / TOTP_PERIOD_SECONDS);
  const elapsedInStep = totalSec % TOTP_PERIOD_SECONDS;
  const remainingSeconds = TOTP_PERIOD_SECONDS - elapsedInStep;
  const code = await computeTotpAtStep(seed, step);
  return {
    code,
    step,
    remainingSeconds,
    periodSeconds: TOTP_PERIOD_SECONDS,
  };
}

export type TotpVerifyResult =
  | { status: 'valid'; step: number }
  | { status: 'expired'; step: number }
  | { status: 'invalid' };

/**
 * Verifies a 6-digit TOTP code locally against the synced seed.
 * Distinguishes between a currently valid code, a recently expired code (last 60s),
 * and an incorrect code.
 */
export async function verifyTotpLocal(
  seed: string,
  inputCode: string,
  timestampMs = Date.now()
): Promise<TotpVerifyResult> {
  const normalized = inputCode.trim();
  if (!/^\d{6}$/.test(normalized)) {
    return { status: 'invalid' };
  }

  const currentStep = Math.floor(timestampMs / 1000 / TOTP_PERIOD_SECONDS);
  const currentExpected = await computeTotpAtStep(seed, currentStep);
  if (currentExpected === normalized) {
    return { status: 'valid', step: currentStep };
  }

  // Check previous 3 windows (up to 180s ago) to detect expired codes explicitly
  for (let delta = 1; delta <= 3; delta++) {
    const prevStep = currentStep - delta;
    if (prevStep < 0) continue;
    const prevExpected = await computeTotpAtStep(seed, prevStep);
    if (prevExpected === normalized) {
      return { status: 'expired', step: prevStep };
    }
  }

  return { status: 'invalid' };
}

/**
 * Verifies a 6-digit TOTP code allowing up to `graceSteps` previous 30s windows
 * for smooth scanning across step transitions in the Kiosk Dynamic QR reader.
 */
export async function verifyTotpWithGrace(
  seed: string,
  inputCode: string,
  timestampMs = Date.now(),
  graceSteps = 1
): Promise<{ valid: boolean; step: number | null }> {
  const normalized = inputCode.trim();
  if (!/^\d{6}$/.test(normalized)) {
    return { valid: false, step: null };
  }
  const currentStep = Math.floor(timestampMs / 1000 / TOTP_PERIOD_SECONDS);
  for (let delta = 0; delta <= graceSteps; delta++) {
    const candidateStep = currentStep - delta;
    if (candidateStep < 0) continue;
    const expected = await computeTotpAtStep(seed, candidateStep);
    if (expected === normalized) {
      return { valid: true, step: candidateStep };
    }
  }
  return { valid: false, step: null };
}

/**
 * Persists active terminals and their TOTP seeds in localStorage for offline verification.
 */
export function cacheSyncedTerminals(terminals: Terminal[]): void {
  try {
    const sanitized = terminals.map((t) => ({
      id: t.id,
      companyId: t.companyId,
      name: t.name,
      location: t.location,
      qrSecret: t.qrSecret,
      totpSeed: resolveTerminalTotpSeed(t),
      active: t.active,
      createdBy: t.createdBy,
      geoEnabled: Boolean(t.geoEnabled),
      latitude: t.latitude,
      longitude: t.longitude,
      radiusMeters: t.radiusMeters ?? 50,
    }));
    localStorage.setItem(SYNCED_TERMINALS_KEY, JSON.stringify(sanitized));
  } catch {
    // ignore storage quota errors
  }
}

export function getCachedTerminals(): Terminal[] {
  try {
    const raw = localStorage.getItem(SYNCED_TERMINALS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Terminal[]) : [];
  } catch {
    return [];
  }
}

export function cacheEmployeeTotpSeed(employeeId: string, totpSeed?: string): void {
  if (!employeeId || !totpSeed || !isValidBase32Seed(totpSeed)) return;
  try {
    const raw = localStorage.getItem(SYNCED_EMPLOYEE_SEEDS_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    map[employeeId] = totpSeed.trim().toUpperCase();
    localStorage.setItem(SYNCED_EMPLOYEE_SEEDS_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}

export function getCachedEmployeeTotpSeed(employeeId: string): string | undefined {
  try {
    const raw = localStorage.getItem(SYNCED_EMPLOYEE_SEEDS_KEY);
    if (!raw) return undefined;
    const map = JSON.parse(raw) as Record<string, string>;
    return map[employeeId];
  } catch {
    return undefined;
  }
}
