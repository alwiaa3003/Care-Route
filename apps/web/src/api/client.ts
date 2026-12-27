import type {
  ApiErrorBody,
  ClusterFeatureProps,
  CoverageRow,
  DistrictAccessRow,
  DistrictRef,
  EvidenceScope,
  FacilityDetail,
  FacilitySummary,
  InsightsSummary,
  MetaResponse,
  NationalAccessRow,
  Paginated,
  Place,
  RecommendationRequest,
  RecommendationResponse,
  RouteResponse,
  ServiceCode,
  StateAccessRow,
  StateRef,
  TravelMode,
} from "@careroute/shared";
import type { Geometry, Point } from "geojson";

/** Same-origin by default (Vite proxies /api in development); override for a separately hosted API. */
export const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined)?.replace(/\/$/, "") ?? "/api/v1";

/** Absolute URL for MapLibre, which resolves tile URLs outside the page's base. */
export function absoluteApiUrl(path: string): string {
  const base = API_BASE.startsWith("http") ? API_BASE : `${window.location.origin}${API_BASE}`;
  return `${base}${path}`;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

type Query = Record<string, string | number | boolean | string[] | null | undefined>;

export function toQueryString(query: Query = {}): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === "") continue;
    if (Array.isArray(value)) {
      if (value.length) params.set(key, value.join(","));
    } else {
      params.set(key, String(value));
    }
  }
  const s = params.toString();
  return s ? `?${s}` : "";
}

async function request<T>(path: string, init?: RequestInit & { signal?: AbortSignal }): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: { Accept: "application/json", ...(init?.body ? { "Content-Type": "application/json" } : {}) },
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new ApiError(0, "network_error", "Could not reach the CareRoute server. Check your connection and try again.");
  }
  if (!res.ok) {
    let body: ApiErrorBody | null = null;
    try {
      body = (await res.json()) as ApiErrorBody;
    } catch {
      // Non-JSON error page (for example from a proxy).
    }
    const message =
      body?.error?.message ??
      (res.status === 429 ? "Too many requests. Please wait a minute and try again." : `Request failed (${res.status}).`);
    throw new ApiError(res.status, body?.error?.code ?? "http_error", message, body?.error?.details);
  }
  return (await res.json()) as T;
}

const get = <T>(path: string, query?: Query, signal?: AbortSignal) => request<T>(`${path}${toQueryString(query)}`, { signal });
const post = <T>(path: string, body: unknown, signal?: AbortSignal) =>
  request<T>(path, { method: "POST", body: JSON.stringify(body), signal });

export interface FacilityListQuery {
  bbox?: [number, number, number, number];
  category?: string[];
  service?: ServiceCode;
  minEvidence?: "verified" | "reported" | "expected";
  state?: number;
  district?: number;
  q?: string;
  limit?: number;
  cursor?: string;
}

export interface Combo {
  service: ServiceCode;
  mode: TravelMode;
  scope: EvidenceScope;
}

export interface FeatureCollection<P, G = Geometry> {
  type: "FeatureCollection";
  features: { type: "Feature"; id?: number | string; geometry: G; properties: P }[];
}

export const api = {
  meta: (signal?: AbortSignal) => get<MetaResponse>("/meta", undefined, signal),
  states: (signal?: AbortSignal) => get<StateRef[]>("/meta/states", undefined, signal),
  districts: (state: number | undefined, signal?: AbortSignal) =>
    get<DistrictRef[]>("/meta/districts", { state }, signal),
  stateBoundaries: (signal?: AbortSignal) =>
    get<FeatureCollection<{ id: number; name: string }>>("/boundaries/states", undefined, signal),
  districtBoundaries: (signal?: AbortSignal) =>
    get<FeatureCollection<{ id: number; name: string; stateId: number; state: string }>>(
      "/boundaries/districts",
      undefined,
      signal,
    ),
  facilities: (q: FacilityListQuery, signal?: AbortSignal) =>
    get<Paginated<FacilitySummary>>(
      "/facilities",
      { ...q, bbox: q.bbox?.map((v) => v.toFixed(5)).join(",") },
      signal,
    ),
  facility: (id: string, signal?: AbortSignal) => get<FacilityDetail>(`/facilities/${encodeURIComponent(id)}`, undefined, signal),
  places: (q: string, signal?: AbortSignal) => get<Place[]>("/places", { q, limit: 8 }, signal),
  recommendations: (body: RecommendationRequest, signal?: AbortSignal) =>
    post<RecommendationResponse>("/recommendations", body, signal),
  route: (
    body: { fromLat: number; fromLon: number; facilityId: string; mode: "driving" | "walking" },
    signal?: AbortSignal,
  ) => post<RouteResponse>("/routes", body, signal),
  compare: (
    body: { fromLat: number; fromLon: number; facilityIds: string[]; mode: "driving" | "walking" },
    signal?: AbortSignal,
  ) => post<RouteResponse[]>("/routes/compare", body, signal),
  insightsSummary: (q: { state?: number; district?: number }, signal?: AbortSignal) =>
    get<InsightsSummary>("/insights/summary", q, signal),
  national: (q: Partial<Combo>, signal?: AbortSignal) => get<NationalAccessRow[]>("/insights/national", { ...q }, signal),
  stateAccess: (q: Combo, signal?: AbortSignal) => get<StateAccessRow[]>("/insights/states", { ...q }, signal),
  districtAccess: (q: Combo & { state?: number }, signal?: AbortSignal) =>
    get<DistrictAccessRow[]>("/insights/districts", { ...q }, signal),
  clusters: (q: Combo & { state?: number }, signal?: AbortSignal) =>
    get<FeatureCollection<ClusterFeatureProps, Point>>("/insights/clusters", { ...q }, signal),
  coverage: (signal?: AbortSignal) => get<CoverageRow[]>("/insights/coverage", undefined, signal),
};
