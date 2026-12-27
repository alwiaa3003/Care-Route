/**
 * API contract shared by the Express API and the React app.
 * Request schemas are Zod schemas (validated on the server, reused by the client);
 * responses are plain TypeScript types.
 */
import { z } from "zod";
import {
  ACCESS_CLASSES,
  CATEGORY_CODES,
  EVIDENCE_LEVELS,
  EVIDENCE_SCOPES,
  OWNERSHIP_TYPES,
  SERVICE_CODES,
  TRAVEL_MODES,
  type AccessClass,
  type CategoryCode,
  type EmergencyNumber,
  type EvidenceLevel,
  type EvidenceScope,
  type Ownership,
  type ServiceCode,
  type TravelMode,
} from "./taxonomy.js";

// ---------------------------------------------------------------------------
// Shared primitives
// ---------------------------------------------------------------------------

export const latitude = z.coerce.number().min(-90).max(90);
export const longitude = z.coerce.number().min(-180).max(180);
/** Bounding box "minLon,minLat,maxLon,maxLat". */
export const bboxSchema = z
  .string()
  .transform((s, ctx) => {
    const parts = s.split(",").map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
      ctx.addIssue({ code: "custom", message: "bbox must be minLon,minLat,maxLon,maxLat" });
      return z.NEVER;
    }
    const [minLon, minLat, maxLon, maxLat] = parts as [number, number, number, number];
    if (minLon >= maxLon || minLat >= maxLat || minLat < -90 || maxLat > 90 || minLon < -180 || maxLon > 180) {
      ctx.addIssue({ code: "custom", message: "bbox is not a valid extent" });
      return z.NEVER;
    }
    return { minLon, minLat, maxLon, maxLat };
  });

const csvEnum = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .string()
    .transform((s) => s.split(",").map((v) => v.trim()).filter(Boolean))
    .pipe(z.array(z.enum(values)).max(values.length));

export const serviceCode = z.enum(SERVICE_CODES);
export const categoryCode = z.enum(CATEGORY_CODES);
export const evidenceLevel = z.enum(EVIDENCE_LEVELS);
export const travelMode = z.enum(TRAVEL_MODES);
export const evidenceScope = z.enum(EVIDENCE_SCOPES);
export const accessClass = z.enum(ACCESS_CLASSES);
export const ownership = z.enum(OWNERSHIP_TYPES);

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

export const facilitiesQuerySchema = z.object({
  bbox: bboxSchema.optional(),
  category: csvEnum(CATEGORY_CODES).optional(),
  service: serviceCode.optional(),
  minEvidence: z.enum(["verified", "reported", "expected"]).optional(),
  ownership: csvEnum(OWNERSHIP_TYPES).optional(),
  state: z.coerce.number().int().positive().optional(),
  district: z.coerce.number().int().positive().optional(),
  q: z.string().trim().min(2).max(100).optional(),
  limit: z.coerce.number().int().min(1).max(5000).default(500),
  /** Opaque pagination cursor returned as nextCursor. */
  cursor: z.string().uuid().optional(),
});
export type FacilitiesQuery = z.infer<typeof facilitiesQuerySchema>;

export const recommendationRequestSchema = z.object({
  lat: latitude,
  lon: longitude,
  service: serviceCode,
  mode: z.enum(["driving", "walking"]).default("driving"),
  maxMinutes: z.number().int().min(10).max(600).optional(),
});
export type RecommendationRequest = z.infer<typeof recommendationRequestSchema>;

export const routeQuerySchema = z.object({
  fromLat: latitude,
  fromLon: longitude,
  facilityId: z.string().uuid(),
  mode: z.enum(["driving", "walking"]).default("driving"),
});
export type RouteQuery = z.infer<typeof routeQuerySchema>;

export const routeCompareSchema = z.object({
  fromLat: latitude,
  fromLon: longitude,
  facilityIds: z.array(z.string().uuid()).min(1).max(3),
  mode: z.enum(["driving", "walking"]).default("driving"),
});
export type RouteCompareRequest = z.infer<typeof routeCompareSchema>;

export const placesQuerySchema = z.object({
  q: z.string().trim().min(2).max(80),
  limit: z.coerce.number().int().min(1).max(20).default(8),
});

export const insightsQuerySchema = z.object({
  state: z.coerce.number().int().positive().optional(),
  district: z.coerce.number().int().positive().optional(),
  category: csvEnum(CATEGORY_CODES).optional(),
  service: serviceCode.default("maternity"),
  mode: travelMode.default("motorised"),
  scope: evidenceScope.default("confirmed"),
});
export type InsightsQuery = z.infer<typeof insightsQuerySchema>;

export const accessGridQuerySchema = z.object({
  bbox: bboxSchema,
  service: serviceCode.default("maternity"),
  mode: travelMode.default("motorised"),
  scope: evidenceScope.default("confirmed"),
});

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------

export interface ApiErrorBody {
  error: { code: string; message: string; details?: unknown };
}

export interface ServiceEvidence {
  service: ServiceCode;
  level: EvidenceLevel;
  /** False when a source explicitly reports the service as unavailable. */
  reportedUnavailable: boolean;
  claims: {
    source: string;
    level: Exclude<EvidenceLevel, "unknown">;
    available: boolean;
    detail: string;
    sourceDate: string | null;
    validUntil: string | null;
  }[];
}

export interface FacilitySummary {
  id: string;
  name: string;
  category: CategoryCode;
  ownership: Ownership;
  lat: number;
  lon: number;
  district: string | null;
  state: string | null;
  /** Best evidence level per service (only services with some evidence are listed). */
  services: Partial<Record<ServiceCode, EvidenceLevel>>;
  completeness: number;
}

export interface SourceAttribution {
  code: string;
  name: string;
  licence: string;
  attribution: string;
  url: string;
}

export interface FacilityDetail extends FacilitySummary {
  systemOfMedicine: "allopathic" | "ayush" | "unknown";
  eligibilityNote: string | null;
  address: string | null;
  locality: string | null;
  pincode: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  openingHours: string | null;
  coordPrecisionM: number | null;
  qualityFlags: string[];
  sourceUpdatedAt: string | null;
  loadedAt: string;
  serviceEvidence: ServiceEvidence[];
  verifications: {
    type: string;
    status: string;
    certifiedOn: string | null;
    validUntil: string | null;
    current: boolean;
    source: string;
  }[];
  sources: (SourceAttribution & { recordId: string; recordUpdatedAt: string | null })[];
}

export interface Paginated<T> {
  items: T[];
  nextCursor: string | null;
  total?: number;
}

export type TravelMethod = "road_route" | "straight_line_estimate";

export interface TravelEstimate {
  method: TravelMethod;
  distanceKm: number;
  durationMin: number | null;
  /** Straight-line distance, always provided for transparency. */
  straightLineKm: number;
}

export type ReasonType = "service_evidence" | "travel" | "missing_information" | "tradeoff" | "eligibility" | "limitation";

export interface Reason {
  type: ReasonType;
  text: string;
}

export interface Recommendation {
  facility: FacilitySummary;
  evidenceLevel: EvidenceLevel;
  travel: TravelEstimate;
  /** True if the facility is on the evidence/time Pareto frontier. */
  recommended: boolean;
  reasons: Reason[];
}

export interface RecommendationResponse {
  service: ServiceCode;
  mode: "driving" | "walking";
  routing: { provider: string; available: boolean; message: string | null };
  recommended: Recommendation[];
  others: Recommendation[];
  notes: string[];
  emergency: boolean;
}

export interface RouteResponse {
  facilityId: string;
  mode: "driving" | "walking";
  travel: TravelEstimate;
  /** GeoJSON LineString in [lon, lat]; null when routing is unavailable. */
  geometry: { type: "LineString"; coordinates: [number, number][] } | null;
  provider: string;
  message: string | null;
}

export interface Place {
  id: number;
  name: string;
  nameEn: string | null;
  type: string;
  district: string | null;
  state: string | null;
  lat: number;
  lon: number;
}

export interface CountItem {
  key: string;
  label: string;
  count: number;
}

export interface InsightsSummary {
  filters: { state: number | null; district: number | null; category: CategoryCode[] | null };
  totals: { facilities: number; withAnyWomensService: number; withVerifiedService: number; withPhone: number };
  byCategory: CountItem[];
  byOwnership: CountItem[];
  serviceEvidence: { service: ServiceCode; label: string; verified: number; reported: number; expected: number }[];
  dataCoverage: {
    medianCompleteness: number;
    shareWithServiceInfo: number;
    note: string;
  };
  analysis: { runId: number; createdAt: string; parameters: unknown } | null;
}

export interface DistrictAccessRow {
  districtId: number;
  district: string;
  state: string;
  womenPop: number;
  minutesMedian: number | null;
  shareWithin30: number | null;
  shareWithin60: number | null;
  shareWithin120: number | null;
  /** Travel-time-weighted facilities per 10,000 women (E2SFCA); not a capacity measure. */
  e2sfcaPer10k: number | null;
  facilityCount: number;
  accessClass: AccessClass;
  explanation: Record<string, unknown>;
}

export interface NationalAccessRow {
  service: ServiceCode;
  mode: TravelMode;
  scope: EvidenceScope;
  demandGroup: string;
  women: number;
  supplyFacilities: number;
  assessable: boolean;
  insufficientReason: string | null;
  shareWithin30: number | null;
  shareWithin60: number | null;
  shareWithin120: number | null;
  minutesMedian: number | null;
}

export interface StateAccessRow {
  stateId: number;
  state: string;
  womenPop: number;
  shareWithinGood: number | null;
  shareWithinLimited: number | null;
  districts: Record<AccessClass, number>;
}

export interface CoverageRow {
  stateId: number;
  state: string;
  category: CategoryCode;
  mappedCount: number;
  officialCount: number | null;
  coverageRatio: number | null;
  officialSource: string | null;
}

export interface StateRef {
  id: number;
  name: string;
  lgdCode: number | null;
}

export interface DistrictRef {
  id: number;
  name: string;
  stateId: number;
}

export interface MetaResponse {
  services: { code: ServiceCode; label: string; description: string; demandGroup: string }[];
  categories: { code: CategoryCode; label: string; level: string; isPublic: boolean | null; description: string }[];
  evidenceLevels: { code: EvidenceLevel; label: string; description: string }[];
  emergencyNumbers: EmergencyNumber[];
  sources: (SourceAttribution & { publisher: string; retrievedAt: string | null; version: string | null; notes: string })[];
  analysis: {
    runId: number;
    createdAt: string;
    /** Official facility counts the map was checked against, e.g. "Health Dynamics of India 2024-25, MoHFW"; null if not checked. */
    officialCounts: string | null;
  } | null;
  data: { facilitiesLoadedAt: string | null; facilityCount: number };
}

export interface ClusterFeatureProps {
  id: number;
  label: "underserved" | "data_gap";
  confidence: "high" | "medium" | "low";
  womenAffected: number;
  womenUnreachable: number;
  cellCount: number;
  /** Null when no cell in the cluster can reach a facility over land. */
  minutesMean: number | null;
  minutesMax: number | null;
  states: string[];
  districts: string[];
  explanation: Record<string, unknown>;
  nearestFacilities: {
    facilityId: string;
    name: string;
    category: CategoryCode;
    evidenceLevel: EvidenceLevel;
    minutesModelled: number;
    straightLineKm: number;
  }[];
}

export type { EvidenceScope, TravelMode, AccessClass };
