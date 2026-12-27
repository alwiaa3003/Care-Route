import {
  CATEGORIES,
  EVIDENCE,
  SERVICES,
  type CategoryCode,
  type EvidenceLevel,
  type Ownership,
  type ServiceCode,
} from "@careroute/shared";

export { formatKm, formatMinutes } from "@careroute/shared";

const exact = new Intl.NumberFormat("en-IN");
const compact = new Intl.NumberFormat("en-IN", { notation: "compact", compactDisplay: "long", maximumFractionDigits: 1 });

/** Exact count with Indian digit grouping (1,21,927). */
export function formatCount(n: number | null | undefined): string {
  return n === null || n === undefined || !Number.isFinite(n) ? "–" : exact.format(Math.round(n));
}

/** Rounded population figure ("1.6 million"); used for modelled estimates, which are not exact. */
export function formatPeople(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "–";
  return n < 10_000 ? exact.format(Math.round(n / 10) * 10) : compact.format(n);
}

export function formatShare(share: number | null | undefined, digits = 0): string {
  if (share === null || share === undefined || !Number.isFinite(share)) return "–";
  return `${(share * 100).toFixed(digits)}%`;
}

const dateFmt = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric" });

export function formatDate(value: string | null | undefined): string {
  if (!value) return "unknown";
  // Plain dates (YYYY-MM-DD) are calendar dates, not instants: format them without a timezone shift.
  const d = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00`) : new Date(value);
  return Number.isNaN(d.getTime()) ? value : dateFmt.format(d);
}

export const serviceLabel = (code: ServiceCode): string => SERVICES[code]?.label ?? code;
export const categoryLabel = (code: CategoryCode): string => CATEGORIES[code]?.label ?? code;
export const evidenceLabel = (level: EvidenceLevel): string => EVIDENCE[level]?.label ?? level;

export const OWNERSHIP_LABELS: Record<Ownership, string> = {
  public: "Public (government)",
  private: "Private",
  charitable: "Charitable / non-profit",
  unknown: "Ownership not stated",
};

export const MODE_LABELS = { driving: "By road vehicle", walking: "Walking" } as const;
export const ANALYSIS_MODE_LABELS = { motorised: "Motorised", walking: "Walking" } as const;
export const SCOPE_LABELS = {
  confirmed: "Confirmed services only",
  including_expected: "Including services expected under national norms",
} as const;
export const SCOPE_SHORT = { confirmed: "Confirmed only", including_expected: "Incl. expected" } as const;

/** "Gynaecology" -> "gynaecology", but keeps acronyms. */
export function lowerFirst(s: string): string {
  return /^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s;
}

/** Short forms for chart axes, where a long name would wrap into its neighbours. Full names stay in tooltips and tables. */
const STATE_SHORT: Record<string, string> = {
  "Andaman and Nicobar Islands": "Andaman & Nicobar",
  "Dadra and Nagar Haveli and Daman and Diu": "DNH & Daman & Diu",
};

export function shortStateName(name: string): string {
  return STATE_SHORT[name] ?? name;
}
