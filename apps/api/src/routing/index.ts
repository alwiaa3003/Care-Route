import { FALLBACK_CIRCUITY, FALLBACK_SPEED_KMH, haversineMeters, type TravelEstimate } from "@careroute/shared";
import type { Config } from "../config.js";
import { GuardedProvider } from "./guard.js";
import { OsrmProvider } from "./osrm.js";
import type { LatLon, Profile, RoutingProvider } from "./types.js";
import { RoutingUnavailableError } from "./types.js";

export * from "./types.js";

export interface TravelOutcome {
  estimates: TravelEstimate[];
  routed: boolean;
  provider: string;
  message: string | null;
}

export const ESTIMATE_MESSAGE =
  `Road routing is unavailable right now. Times shown are rough estimates from straight-line distance ` +
  `(x${FALLBACK_CIRCUITY} for road detours, at ${FALLBACK_SPEED_KMH.driving} km/h driving or ` +
  `${FALLBACK_SPEED_KMH.walking} km/h walking) and may be far from real travel times.`;

const round1 = (n: number) => Math.round(n * 10) / 10;

export function straightLineEstimate(origin: LatLon, dest: LatLon, profile: Profile): TravelEstimate {
  const km = haversineMeters(origin.lat, origin.lon, dest.lat, dest.lon) / 1000;
  const roadKm = km * FALLBACK_CIRCUITY;
  return {
    method: "straight_line_estimate",
    distanceKm: round1(roadKm),
    durationMin: round1((roadKm / FALLBACK_SPEED_KMH[profile]) * 60),
    straightLineKm: round1(km),
  };
}

/** Road travel to many destinations, falling back to labelled straight-line estimates. */
export class TravelService {
  constructor(readonly provider: RoutingProvider | null) {}

  get providerName(): string {
    return this.provider?.name ?? "none";
  }

  async many(origin: LatLon, dests: LatLon[], profile: Profile): Promise<TravelOutcome> {
    const fallback = (message: string): TravelOutcome => ({
      estimates: dests.map((d) => straightLineEstimate(origin, d, profile)),
      routed: false,
      provider: this.providerName,
      message,
    });
    if (!this.provider) return fallback(ESTIMATE_MESSAGE);
    try {
      const t = await this.provider.table(origin, dests, profile);
      const estimates = dests.map((d, i): TravelEstimate => {
        const dur = t.durations[i];
        const dist = t.distances[i];
        const straight = round1(haversineMeters(origin.lat, origin.lon, d.lat, d.lon) / 1000);
        if (dur === null || dur === undefined || dist === null || dist === undefined) {
          // No road route to this destination: say so with an estimate rather than hiding it.
          return straightLineEstimate(origin, d, profile);
        }
        return { method: "road_route", distanceKm: round1(dist / 1000), durationMin: round1(dur / 60), straightLineKm: straight };
      });
      return { estimates, routed: true, provider: this.providerName, message: null };
    } catch (err) {
      if (err instanceof RoutingUnavailableError) return fallback(ESTIMATE_MESSAGE);
      throw err;
    }
  }
}

export function createRoutingProvider(config: Config): RoutingProvider | null {
  if (config.ROUTING_PROVIDER === "none") return null;
  const isPublic = config.ROUTING_PROVIDER === "fossgis";
  const osrm = new OsrmProvider({
    name: isPublic ? "FOSSGIS OSRM (routing.openstreetmap.de)" : "CareRoute OSRM (self-hosted)",
    baseUrls: { driving: config.OSRM_CAR_URL, walking: config.OSRM_FOOT_URL },
    userAgent: config.ROUTING_USER_AGENT,
    timeoutMs: config.ROUTING_TIMEOUT_MS,
    originDecimals: isPublic ? 3 : 5,
  });
  return new GuardedProvider(osrm, {
    minIntervalMs: isPublic ? 1_000 : 0,
    maxQueue: isPublic ? 5 : 50,
    failureThreshold: 3,
    openMs: 60_000,
  });
}
