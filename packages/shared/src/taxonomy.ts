import taxonomyJson from "./taxonomy.json" with { type: "json" };

export const EVIDENCE_LEVELS = ["verified", "reported", "expected", "unknown"] as const;
export type EvidenceLevel = (typeof EVIDENCE_LEVELS)[number];

export const SERVICE_CODES = [
  "general_care",
  "gynaecology",
  "maternity",
  "obstetrics",
  "diagnostics",
  "cervical_screening",
  "breast_health",
  "emergency",
] as const;
export type ServiceCode = (typeof SERVICE_CODES)[number];

export const CATEGORY_CODES = [
  "sub_centre",
  "phc",
  "chc",
  "sub_district_hospital",
  "district_hospital",
  "medical_college",
  "hospital",
  "maternity_home",
  "clinic",
  "diagnostic_centre",
  "other",
] as const;
export type CategoryCode = (typeof CATEGORY_CODES)[number];

export const TRAVEL_MODES = ["motorised", "walking"] as const;
export type TravelMode = (typeof TRAVEL_MODES)[number];

export const EVIDENCE_SCOPES = ["confirmed", "including_expected"] as const;
export type EvidenceScope = (typeof EVIDENCE_SCOPES)[number];

export const ACCESS_CLASSES = ["good", "limited", "poor", "no_data"] as const;
export type AccessClass = (typeof ACCESS_CLASSES)[number];

export const OWNERSHIP_TYPES = ["public", "private", "charitable", "unknown"] as const;
export type Ownership = (typeof OWNERSHIP_TYPES)[number];

export interface EvidenceLevelInfo {
  code: EvidenceLevel;
  rank: number;
  label: string;
  description: string;
}
export interface CategoryInfo {
  code: CategoryCode;
  label: string;
  level: "primary" | "secondary" | "tertiary" | "diagnostic" | "other";
  public: boolean | null;
  description: string;
}
export interface ServiceInfo {
  code: ServiceCode;
  label: string;
  demandGroup: string;
  description: string;
}
export interface Thresholds {
  good: number;
  limited: number;
  basis: string;
}
export interface EmergencyNumber {
  number: string;
  /** One or two words, for narrow screens. */
  shortLabel: string;
  label: string;
  scope: string;
}

interface Taxonomy {
  evidenceLevels: EvidenceLevelInfo[];
  categories: CategoryInfo[];
  services: ServiceInfo[];
  demandGroups: { code: string; label: string; worldpopBands: number[]; note?: string }[];
  analysis: {
    thresholds: Record<"default" | "emergency" | "obstetrics", Thresholds>;
    districtClass: { goodShareWithinGood: number; poorShareWithinLimitedBelow: number; basis: string };
    e2sfca: { catchmentMinutes: number; bands: { upTo: number; weight: number }[]; basis: string };
    clusters: {
      epsKm: number;
      minWomen: number;
      minCellWomen: number;
      /** "Data gap" (confirmed scope) when at least this share of women is within reach of norm-expected services. */
      evidenceGapShare: number;
      /** "Data gap" when fewer than this share of the relevant public facilities are mapped (official counts). */
      mappingGapCoverage: number;
      /** "High" confidence needs at least this share of the relevant public facilities mapped. */
      highConfidenceCoverage: number;
      basis: string;
    };
    h3Resolution: number;
  };
  emergencyNumbers: EmergencyNumber[];
}

export const taxonomy = taxonomyJson as unknown as Taxonomy;

const byCode = <T extends { code: string }>(items: T[]) =>
  Object.fromEntries(items.map((i) => [i.code, i])) as Record<string, T>;

export const CATEGORIES = byCode(taxonomy.categories) as Record<CategoryCode, CategoryInfo>;
export const SERVICES = byCode(taxonomy.services) as Record<ServiceCode, ServiceInfo>;
export const EVIDENCE = byCode(taxonomy.evidenceLevels) as Record<EvidenceLevel, EvidenceLevelInfo>;
export const EMERGENCY_NUMBERS = taxonomy.emergencyNumbers;

export function evidenceRank(level: EvidenceLevel): number {
  return EVIDENCE[level].rank;
}

export function thresholdsFor(service: ServiceCode): Thresholds {
  if (service === "emergency") return taxonomy.analysis.thresholds.emergency;
  if (service === "obstetrics") return taxonomy.analysis.thresholds.obstetrics;
  return taxonomy.analysis.thresholds.default;
}
