import type { GeoStatus } from '../types';

export const DEFAULT_GEOFENCE_METERS = 50;

export interface GeoCoords {
  latitude: number;
  longitude: number;
  accuracy: number;
  timestamp: number;
  isMockDetected: boolean;
  mockReason?: string;
}

const LAST_GEO_READING_KEY = 'presenzaqr_last_geo_reading';

/**
 * Haversine distance in meters between two WGS84 coordinates.
 */
export function calculateDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

interface ExtendedGeolocationPosition extends GeolocationPosition {
  isFromMockProvider?: boolean;
  mock?: boolean;
}

interface ExtendedGeolocationCoordinates extends GeolocationCoordinates {
  isFromMockProvider?: boolean;
  mocked?: boolean;
  mock?: boolean;
  isSimulatedBySoftware?: boolean; // iOS 15+ CLLocationSourceInformation
  isProducedByAccessory?: boolean; // iOS external simulated accessory
}

export function detectMockGps(
  pos: GeolocationPosition,
  anchoredNowMs = Date.now()
): { isMock: boolean; reason?: string } {
  const extPos = pos as ExtendedGeolocationPosition;
  const extCoords = pos.coords as ExtendedGeolocationCoordinates;

  // 1. Native Android / iOS WebView & Capacitor/Cordova mock provider flags
  if (
    extPos.isFromMockProvider === true ||
    extCoords.isFromMockProvider === true ||
    extCoords.mocked === true ||
    extPos.mock === true ||
    extCoords.mock === true
  ) {
    return {
      isMock: true,
      reason: 'Rilevato provider GPS simulato (Android isFromMockProvider / mocked).',
    };
  }

  if (
    extCoords.isSimulatedBySoftware === true ||
    extCoords.isProducedByAccessory === true
  ) {
    return {
      isMock: true,
      reason: 'Rilevata posizione simulata da software o accessorio esterno (iOS Location Simulation).',
    };
  }

  // 2. Invalid or impossible accuracy/coordinate anomalies
  if (
    !Number.isFinite(pos.coords.latitude) ||
    !Number.isFinite(pos.coords.longitude) ||
    !Number.isFinite(pos.coords.accuracy) ||
    pos.coords.accuracy <= 0
  ) {
    return {
      isMock: true,
      reason: 'Coordinate o accuratezza GPS non autentiche (valore nullo o non valido).',
    };
  }

  if (pos.coords.latitude === 0 && pos.coords.longitude === 0) {
    return {
      isMock: true,
      reason: 'Coordinate GPS (0, 0) non valide (spoofing rilevato).',
    };
  }

  // 3. Position timestamp manipulation (> 5 minutes skew from anchored time)
  if (pos.timestamp > 0 && Math.abs(pos.timestamp - anchoredNowMs) > 300_000) {
    return {
      isMock: true,
      reason: 'Timestamp della lettura GPS incoerente con l’orario di riferimento.',
    };
  }

  // 4. Impossible teleportation speed check against recent reading in same session
  try {
    const rawPrev = sessionStorage.getItem(LAST_GEO_READING_KEY);
    if (rawPrev) {
      const prev = JSON.parse(rawPrev) as {
        lat: number;
        lng: number;
        ts: number;
      };
      const elapsedSec = (anchoredNowMs - prev.ts) / 1000;
      if (elapsedSec > 0 && elapsedSec <= 60) {
        const dist = calculateDistanceMeters(
          prev.lat,
          prev.lng,
          pos.coords.latitude,
          pos.coords.longitude
        );
        const speedMps = dist / elapsedSec;
        // > 300 m/s (> 1,080 km/h) in <= 60 seconds indicates GPS spoofing
        if (speedMps > 300 && dist > 5000) {
          return {
            isMock: true,
            reason: `Spostamento GPS impossibile rilevato (${Math.round(dist / 1000)} km in ${Math.round(elapsedSec)}s).`,
          };
        }
      }
    }
    sessionStorage.setItem(
      LAST_GEO_READING_KEY,
      JSON.stringify({
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        ts: anchoredNowMs,
      })
    );
  } catch {
    // ignore sessionStorage failure
  }

  return { isMock: false };
}

/**
 * Captures browser GPS ONLY when explicitly called at punch confirmation time (never in background).
 */
export function requestBrowserPosition(anchoredNowMs = Date.now()): Promise<GeoCoords> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(
        new Error('Geolocalizzazione non supportata da questo browser o dispositivo.')
      );
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const mockCheck = detectMockGps(pos, anchoredNowMs);
        resolve({
          latitude: Number(pos.coords.latitude.toFixed(6)),
          longitude: Number(pos.coords.longitude.toFixed(6)),
          accuracy: Math.round(pos.coords.accuracy),
          timestamp: pos.timestamp || anchoredNowMs,
          isMockDetected: mockCheck.isMock,
          mockReason: mockCheck.reason,
        });
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          reject(
            new Error(
              'Permesso GPS negato. Abilita la geolocalizzazione nelle impostazioni del browser per poter timbrare.'
            )
          );
        } else if (err.code === err.POSITION_UNAVAILABLE) {
          reject(
            new Error(
              'Posizione GPS momentaneamente non disponibile. Verifica che il GPS sia attivo.'
            )
          );
        } else {
          reject(
            new Error(
              'Timeout durante il rilevamento della posizione GPS. Riprova in un punto con segnale migliore.'
            )
          );
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 12000,
        maximumAge: 0,
      }
    );
  });
}

export function formatGeoStatusLabel(
  status?: GeoStatus,
  distanceMeters?: number
): string {
  switch (status) {
    case 'verified':
      return typeof distanceMeters === 'number'
        ? `Verificata (${distanceMeters} m)`
        : 'GPS Verificato';
    case 'admin_override':
      return 'Manuale Admin';
    case 'unavailable':
      return 'GPS non rilevato';
    case 'not_required':
    default:
      return typeof distanceMeters === 'number' && distanceMeters > 0
        ? `Rilevata (${distanceMeters} m)`
        : 'Non richiesta';
  }
}
