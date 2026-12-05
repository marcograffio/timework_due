import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { db } from '../firebase';
import type { OfflinePunchRecord, ValidationStatus } from '../types';

const TIME_ANCHOR_KEY = 'presenzaqr_time_anchor_v1';
const OFFLINE_QUEUE_KEY = 'presenzaqr_offline_queue_v1';
const MAX_CLOCK_DRIFT_MS = 120_000; // 2 minutes tolerance

interface TimeAnchor {
  lastServerTimeMs: number;
  lastDeviceTimeMs: number;
  offsetMs: number; // serverTimeMs - deviceTimeMs
  syncedAtIso: string;
}

export interface AnchoredClockSnapshot {
  anchoredNowMs: number;
  rawDeviceNowMs: number;
  offsetMs: number;
  lastServerTimeMs: number;
  hasServerAnchor: boolean;
  clockTampered: boolean;
  clockAnomalyReason?: string;
}

export function getStoredTimeAnchor(): TimeAnchor | null {
  try {
    const raw = localStorage.getItem(TIME_ANCHOR_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<TimeAnchor>;
    if (
      typeof parsed.lastServerTimeMs === 'number' &&
      typeof parsed.lastDeviceTimeMs === 'number' &&
      typeof parsed.offsetMs === 'number'
    ) {
      return parsed as TimeAnchor;
    }
    return null;
  } catch {
    return null;
  }
}

const NETWORK_TIMEOUT_MS = 3500;
let inFlightTimeSync: Promise<TimeAnchor | null> | null = null;

async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = NETWORK_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

function isJsonResponse(res: Response): boolean {
  const contentType = res.headers.get('content-type') || '';
  return contentType.toLowerCase().includes('application/json');
}

export async function syncServerTime(): Promise<TimeAnchor | null> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return getStoredTimeAnchor();
  }
  if (inFlightTimeSync) {
    return inFlightTimeSync;
  }
  inFlightTimeSync = (async () => {
    try {
      const t0 = Date.now();
      const res = await fetchWithTimeout('/api/time', { cache: 'no-store' });
      if (!res.ok || !isJsonResponse(res)) return getStoredTimeAnchor();
      const data = (await res.json()) as { serverTimeMs?: number };
      const t1 = Date.now();
      if (typeof data.serverTimeMs !== 'number' || !Number.isFinite(data.serverTimeMs)) {
        return getStoredTimeAnchor();
      }
      const rttHalf = Math.round((t1 - t0) / 2);
      const estimatedServerNow = data.serverTimeMs + rttHalf;
      const offsetMs = estimatedServerNow - t1;
      const anchor: TimeAnchor = {
        lastServerTimeMs: estimatedServerNow,
        lastDeviceTimeMs: t1,
        offsetMs,
        syncedAtIso: new Date(estimatedServerNow).toISOString(),
      };
      localStorage.setItem(TIME_ANCHOR_KEY, JSON.stringify(anchor));
      return anchor;
    } catch {
      return getStoredTimeAnchor();
    } finally {
      inFlightTimeSync = null;
    }
  })();
  return inFlightTimeSync;
}

/**
 * Anchors device clock to last known server time and flags clock tampering.
 */
export function getAnchoredNow(): AnchoredClockSnapshot {
  const rawDeviceNowMs = Date.now();
  const anchor = getStoredTimeAnchor();
  if (!anchor) {
    return {
      anchoredNowMs: rawDeviceNowMs,
      rawDeviceNowMs,
      offsetMs: 0,
      lastServerTimeMs: 0,
      hasServerAnchor: false,
      clockTampered: false,
    };
  }

  const anchoredNowMs = rawDeviceNowMs + anchor.offsetMs;
  let clockTampered = false;
  let clockAnomalyReason: string | undefined;

  // Detect backwards clock manipulation relative to last server sync
  if (rawDeviceNowMs < anchor.lastDeviceTimeMs - 15_000) {
    clockTampered = true;
    clockAnomalyReason =
      'Orologio del dispositivo spostato indietro rispetto all’ultima ora server ancorata.';
  } else if (Math.abs(anchor.offsetMs) > MAX_CLOCK_DRIFT_MS) {
    clockTampered = true;
    clockAnomalyReason = `Scostamento orario dispositivo eccessivo (${Math.round(
      anchor.offsetMs / 1000
    )}s rispetto all’ora server).`;
  }

  return {
    anchoredNowMs,
    rawDeviceNowMs,
    offsetMs: anchor.offsetMs,
    lastServerTimeMs: anchor.lastServerTimeMs,
    hasServerAnchor: true,
    clockTampered,
    clockAnomalyReason,
  };
}

export function getOfflineQueue(): OfflinePunchRecord[] {
  try {
    const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflinePunchRecord[]) : [];
  } catch {
    return [];
  }
}

export function saveOfflineQueue(items: OfflinePunchRecord[]): void {
  try {
    localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(items));
    window.dispatchEvent(new CustomEvent('presenzaqr-queue-changed'));
  } catch {
    // ignore storage errors
  }
}

export function enqueueOfflinePunch(item: OfflinePunchRecord): OfflinePunchRecord[] {
  const current = getOfflineQueue();
  const next = [...current, item];
  saveOfflineQueue(next);
  return next;
}

export function removeOfflinePunch(id: string): OfflinePunchRecord[] {
  const next = getOfflineQueue().filter((item) => item.id !== id);
  saveOfflineQueue(next);
  return next;
}

export interface ServerValidationResult {
  id: string;
  accepted: boolean;
  blocked: boolean;
  validationStatus: ValidationStatus;
  anomalyReasons: string[];
  clockTampered: boolean;
  totpVerified: boolean;
}

export async function validatePunchesWithBackend(
  punches: Array<{
    id: string;
    employeeId: string;
    terminalId: string;
    timestampMs: number;
    rawDeviceTimestampMs: number;
    anchoredServerOffsetMs: number;
    lastKnownServerTimeMs: number;
    totpCode: string;
    totpSeed: string;
    totpVerifiedLocally: boolean;
    totpRequired?: boolean;
    isMockGps: boolean;
    clockTamperedLocally: boolean;
  }>
): Promise<{
  reachable: boolean;
  serverTimeMs?: number;
  results: ServerValidationResult[];
}> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { reachable: false, results: [] };
  }
  try {
    const res = await fetchWithTimeout('/api/attendance/validate-sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ punches }),
    });
    if (!res.ok || !isJsonResponse(res)) {
      return { reachable: false, results: [] };
    }
    const data = (await res.json()) as {
      serverTimeMs?: number;
      results?: ServerValidationResult[];
    };
    if (typeof data.serverTimeMs === 'number') {
      const now = Date.now();
      localStorage.setItem(
        TIME_ANCHOR_KEY,
        JSON.stringify({
          lastServerTimeMs: data.serverTimeMs,
          lastDeviceTimeMs: now,
          offsetMs: data.serverTimeMs - now,
          syncedAtIso: new Date(data.serverTimeMs).toISOString(),
        })
      );
    }
    return {
      reachable: true,
      serverTimeMs: data.serverTimeMs,
      results: Array.isArray(data.results) ? data.results : [],
    };
  } catch {
    return { reachable: false, results: [] };
  }
}

export type OfflineSyncTarget =
  | string
  | {
      uid?: string;
      employeeId?: string;
    };

/**
 * Automatically flushes pending offline punches to backend validation (when available) + Firestore.
 */
export async function syncOfflineQueue(target?: OfflineSyncTarget): Promise<{
  syncedCount: number;
  remainingCount: number;
  failedMessage?: string;
}> {
  const filterUid = typeof target === 'string' ? target : target?.uid;
  const filterEmpId = typeof target === 'string' ? undefined : target?.employeeId;

  const isTargetItem = (item: OfflinePunchRecord) => {
    if (!filterUid && !filterEmpId) return true;
    return Boolean(
      (filterUid && item.uid === filterUid) ||
        (filterEmpId && item.employeeId === filterEmpId)
    );
  };

  const queue = getOfflineQueue();
  const targetItems = queue.filter(isTargetItem);
  if (targetItems.length === 0) {
    return { syncedCount: 0, remainingCount: queue.length };
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      syncedCount: 0,
      remainingCount: queue.length,
      failedMessage: 'Dispositivo offline: sincronizzazione rimandata al ripristino della rete.',
    };
  }

  const backendCheck = await validatePunchesWithBackend(
    targetItems.map((q) => {
      const legacyNeedsTotp = Boolean(
        q.totpCode && q.totpCode.trim().length === 6 && q.totpSeed && q.totpSeed.trim().length >= 8
      );
      return {
        id: q.id,
        employeeId: q.employeeId,
        terminalId: q.terminalId,
        timestampMs: q.timestampMs,
        rawDeviceTimestampMs: q.rawDeviceTimestampMs,
        anchoredServerOffsetMs: q.anchoredServerOffsetMs,
        lastKnownServerTimeMs: q.lastKnownServerTimeMs,
        totpCode: q.totpCode,
        totpSeed: q.totpSeed,
        totpVerifiedLocally: q.totpVerifiedLocally,
        totpRequired:
          typeof q.totpRequired === 'boolean' ? q.totpRequired : legacyNeedsTotp,
        isMockGps: q.isMockGps,
        clockTamperedLocally: q.clockTamperedLocally,
      };
    })
  );

  const resultMap = backendCheck.reachable
    ? new Map(backendCheck.results.map((r) => [r.id, r]))
    : new Map<string, ServerValidationResult>();

  let syncedCount = 0;
  let lastError: string | undefined;
  const remaining: OfflinePunchRecord[] = [];
  const syncNowMs = Date.now();

  for (const item of queue) {
    if (!isTargetItem(item)) {
      remaining.push(item);
      continue;
    }

    const validation = resultMap.get(item.id);
    if (validation?.blocked) {
      const blockedMsg =
        validation.anomalyReasons.join('; ') || 'Timbratura bloccata dal server';
      lastError = blockedMsg;
      remaining.push({
        ...item,
        syncStatus: 'sync_error',
        syncErrorMessage: blockedMsg,
      });
      continue;
    }

    // Fallback sicurezza locale quando l'endpoint /api non è disponibile (es. PWA su URL statico)
    if (!backendCheck.reachable && item.isMockGps) {
      const blockedMsg = 'Rilevato GPS simulato / mock location. Timbratura bloccata.';
      lastError = blockedMsg;
      remaining.push({
        ...item,
        syncStatus: 'sync_error',
        syncErrorMessage: blockedMsg,
      });
      continue;
    }

    const localExtraAnomalies: string[] = [];
    if (!backendCheck.reachable && item.timestampMs > syncNowMs + MAX_CLOCK_DRIFT_MS) {
      localExtraAnomalies.push('Timestamp locale nel futuro rispetto all’ora attuale.');
    }

    const mergedAnomalies = Array.from(
      new Set([
        ...(Array.isArray(item.anomalyReasons) ? item.anomalyReasons : []),
        ...(validation?.anomalyReasons || []),
        ...localExtraAnomalies,
      ])
    );
    const finalStatus: ValidationStatus =
      mergedAnomalies.length > 0 ||
      item.clockTamperedLocally ||
      validation?.validationStatus === 'anomalous'
        ? 'anomalous'
        : 'valid';

    const safeNote = (item.note || '').slice(0, 200);
    const safeOffsetMs = Math.max(
      -86_400_000,
      Math.min(86_400_000, Math.round(item.anchoredServerOffsetMs || 0))
    );

    try {
      const resolvedUid = filterUid || item.uid;
      const basePayload = {
        employeeId: item.employeeId,
        uid: resolvedUid,
        employeeName: item.employeeName,
        badgeCode: item.badgeCode,
        department: item.department,
        type: item.type,
        date: item.date,
        timestampMs: item.timestampMs,
        terminalId: item.terminalId,
        terminalName: item.terminalName,
        ...(item.companyId ? { companyId: item.companyId } : {}),
        source: item.source,
        note: safeNote,
        geoStatus: item.geoStatus,
        ...(typeof item.latitude === 'number' ? { latitude: item.latitude } : {}),
        ...(typeof item.longitude === 'number' ? { longitude: item.longitude } : {}),
        ...(typeof item.distanceMeters === 'number'
          ? { distanceMeters: item.distanceMeters }
          : {}),
        createdAt: serverTimestamp(),
      };
      const extendedPayload = {
        ...basePayload,
        totpVerified: Boolean(validation?.totpVerified ?? item.totpVerifiedLocally),
        offlineSynced: true,
        validationStatus: finalStatus,
        ...(mergedAnomalies.length > 0
          ? { anomalyReason: mergedAnomalies.join(' · ').slice(0, 300) }
          : {}),
        clockOffsetMs: safeOffsetMs,
      };

      try {
        await addDoc(collection(db, 'attendanceLogs'), extendedPayload);
      } catch (primaryErr) {
        const msg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
        if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('insufficient')) {
          const fallbackTag =
            mergedAnomalies.length > 0
              ? `[Offline/Anomalia: ${mergedAnomalies[0]}]`
              : validation?.totpVerified || item.totpVerifiedLocally
                ? '[Offline Sincronizzato · TOTP OK]'
                : '[Offline Sincronizzato · QR + GPS OK]';
          const fallbackNote = [safeNote.trim(), fallbackTag]
            .filter(Boolean)
            .join(' ')
            .slice(0, 200);
          await addDoc(collection(db, 'attendanceLogs'), {
            ...basePayload,
            note: fallbackNote,
          });
        } else {
          throw primaryErr;
        }
      }
      syncedCount++;
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'Errore di rete durante sincronizzazione';
      remaining.push({
        ...item,
        syncStatus: 'sync_error',
        syncErrorMessage: lastError,
      });
    }
  }

  saveOfflineQueue(remaining);
  return {
    syncedCount,
    remainingCount: remaining.length,
    failedMessage: lastError,
  };
}
