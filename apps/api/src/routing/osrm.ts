import type { LatLon, Profile, RouteResult, RoutingProvider, TableResult } from "./types.js";
import { RoutingUnavailableError } from "./types.js";

export interface OsrmOptions {
  name: string;
  baseUrls: Record<Profile, string>;
  userAgent: string;
  timeoutMs: number;
  /**
   * Decimal places kept for the user's origin. The public FOSSGIS server gets 3 (about 100 m), so a
   * precise home location is never sent to a third party; a self-hosted server gets 5.
   */
  originDecimals: number;
  fetchImpl?: typeof fetch;
}

const fmt = (p: LatLon, decimals: number) => `${p.lon.toFixed(decimals)},${p.lat.toFixed(decimals)}`;

interface OsrmTableBody {
  code: string;
  durations?: (number | null)[][];
  distances?: (number | null)[][];
}

interface OsrmRouteBody {
  code: string;
  routes?: { duration: number; distance: number; geometry: { coordinates: [number, number][] } }[];
}

/** OSRM HTTP API client (self-hosted osrm-routed or the FOSSGIS public servers). */
export class OsrmProvider implements RoutingProvider {
  readonly name: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly opts: OsrmOptions) {
    this.name = opts.name;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  private async get<T>(url: string): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        headers: { "User-Agent": this.opts.userAgent, Accept: "application/json" },
        signal: AbortSignal.timeout(this.opts.timeoutMs),
      });
    } catch (err) {
      throw new RoutingUnavailableError(`routing request failed: ${(err as Error).name}`);
    }
    if (res.status === 400) {
      // OSRM answers 400 with code NoRoute / NoSegment for unroutable points: a valid, empty answer.
      return (await res.json()) as T;
    }
    if (!res.ok) throw new RoutingUnavailableError(`routing server returned HTTP ${res.status}`);
    return (await res.json()) as T;
  }

  async table(origin: LatLon, destinations: LatLon[], profile: Profile): Promise<TableResult> {
    if (destinations.length === 0) return { durations: [], distances: [] };
    const coords = [fmt(origin, this.opts.originDecimals), ...destinations.map((d) => fmt(d, 5))].join(";");
    const url = `${this.opts.baseUrls[profile]}/table/v1/driving/${coords}?sources=0&annotations=duration,distance`;
    const body = await this.get<OsrmTableBody>(url);
    if (body.code !== "Ok" || !body.durations?.[0]) {
      if (body.code === "NoSegment" || body.code === "NoRoute") {
        return { durations: destinations.map(() => null), distances: destinations.map(() => null) };
      }
      throw new RoutingUnavailableError(`routing server answered ${body.code}`);
    }
    const durations = body.durations[0].slice(1).map((v) => (v === null ? null : v));
    const distances = (body.distances?.[0] ?? []).slice(1).map((v) => (v === null ? null : v));
    return { durations, distances: destinations.map((_, i) => distances[i] ?? null) };
  }

  async route(origin: LatLon, destination: LatLon, profile: Profile): Promise<RouteResult | null> {
    const coords = `${fmt(origin, this.opts.originDecimals)};${fmt(destination, 5)}`;
    const url = `${this.opts.baseUrls[profile]}/route/v1/driving/${coords}?overview=simplified&geometries=geojson&steps=false`;
    const body = await this.get<OsrmRouteBody>(url);
    if (body.code === "NoRoute" || body.code === "NoSegment") return null;
    const r = body.routes?.[0];
    if (body.code !== "Ok" || !r) throw new RoutingUnavailableError(`routing server answered ${body.code}`);
    return { durationS: r.duration, distanceM: r.distance, coordinates: r.geometry.coordinates };
  }
}
