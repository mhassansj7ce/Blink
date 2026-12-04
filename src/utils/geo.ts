import type { GeoReport, OutageLogEntry } from '../types/blink';

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function formatCoords(lat: number, lng: number): string {
  const latDir = lat >= 0 ? 'N' : 'S';
  const lngDir = lng >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(5)}° ${latDir}, ${Math.abs(lng).toFixed(5)}° ${lngDir}`;
}

export function formatDurationClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
}

export function computeNearbySummary(
  reports: GeoReport[],
  lat: number,
  lng: number,
  ownDeviceId: string
): {
  within500mOut: number;
  within500mLit: number;
  within2kmOut: number;
  within2kmLit: number;
  nearbyReports: Array<GeoReport & { distanceKm: number }>;
} {
  const cutoffMs = 12 * 60 * 60 * 1000; // active reports within last 12 hours
  const now = Date.now();
  let within500mOut = 0;
  let within500mLit = 0;
  let within2kmOut = 0;
  let within2kmLit = 0;
  const nearbyReports: Array<GeoReport & { distanceKm: number }> = [];

  for (const r of reports) {
    if (r.deviceId === ownDeviceId) continue;
    if (now - r.updatedAt > cutoffMs) continue;
    const distanceKm = haversineKm(lat, lng, r.lat, r.lng);
    if (distanceKm <= 2) {
      if (r.status === 'out') within2kmOut++;
      else within2kmLit++;
      nearbyReports.push({ ...r, distanceKm });
    }
    if (distanceKm <= 0.5) {
      if (r.status === 'out') within500mOut++;
      else within500mLit++;
    }
  }

  nearbyReports.sort((a, b) => a.distanceKm - b.distanceKm);
  return { within500mOut, within500mLit, within2kmOut, within2kmLit, nearbyReports };
}

export function computeMedianMinutes(logs: OutageLogEntry[]): number | null {
  if (logs.length === 0) return null;
  const durations = logs.map((l) => l.durationMinutes).filter((d) => d > 0).sort((a, b) => a - b);
  if (durations.length === 0) return null;
  const mid = Math.floor(durations.length / 2);
  if (durations.length % 2 === 0) {
    return Math.round((durations[mid - 1] + durations[mid]) / 2);
  }
  return Math.round(durations[mid]);
}
