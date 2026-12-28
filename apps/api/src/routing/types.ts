export type Profile = "driving" | "walking";

export interface LatLon {
  lat: number;
  lon: number;
}

export interface TableResult {
  durations: (number | null)[];
  distances: (number | null)[];
}

export interface RouteResult {
  durationS: number;
  distanceM: number;
  coordinates: [number, number][];
}

export interface RoutingProvider {
  readonly name: string;
  table(origin: LatLon, destinations: LatLon[], profile: Profile): Promise<TableResult>;
  route(origin: LatLon, destination: LatLon, profile: Profile): Promise<RouteResult | null>;
}

export class RoutingUnavailableError extends Error {}
