const EARTH_RADIUS_M = 6_371_008.8;

const toRad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle (straight-line) distance in metres between two WGS84 points. */
export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const p1 = toRad(lat1);
  const p2 = toRad(lat2);
  const dPhi = p2 - p1;
  const dLambda = toRad(lon2 - lon1);
  const h = Math.sin(dPhi / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dLambda / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Circuity factor used ONLY for the clearly labelled fallback estimate when road routing is unavailable.
 * Road distance in India averages roughly 1.3-1.5x straight-line distance; 1.4 is used and documented.
 */
export const FALLBACK_CIRCUITY = 1.4;
/** Average speeds for the fallback estimate (km/h). */
export const FALLBACK_SPEED_KMH = { driving: 30, walking: 4.5 } as const;

export function formatMinutes(min: number | null | undefined): string {
  if (min === null || min === undefined || !Number.isFinite(min)) return "unknown";
  if (min < 1) return "under 1 min";
  // Round the total first, so 119.7 reads "2 h" rather than "1 h 60 min".
  const total = Math.round(min);
  if (total < 60) return `${total} min`;
  const h = Math.floor(total / 60);
  const m = total % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

export function formatKm(km: number | null | undefined): string {
  if (km === null || km === undefined || !Number.isFinite(km)) return "unknown";
  if (km < 1) return `${Math.round(km * 1000)} m`;
  return km < 10 ? `${km.toFixed(1)} km` : `${Math.round(km)} km`;
}
