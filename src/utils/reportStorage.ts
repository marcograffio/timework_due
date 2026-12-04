import type { SavedReport } from '../types';

const SAVED_REPORTS_CACHE_KEY = 'presenzaqr_saved_reports_cache_v1';

export function readCachedSavedReports(): SavedReport[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(SAVED_REPORTS_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SavedReport[]) : [];
  } catch {
    return [];
  }
}

export function writeCachedSavedReports(reports: SavedReport[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SAVED_REPORTS_CACHE_KEY, JSON.stringify(reports));
  } catch {
    // ignore storage errors
  }
}
