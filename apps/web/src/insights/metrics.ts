import {
  thresholdsFor,
  type AccessClass,
  type DistrictAccessRow,
  type ServiceCode,
} from "@careroute/shared";
import { ACCESS_COLORS, SEQ_RAMP } from "../lib/colors";

export type MetricKey = "access" | "minutes" | "beyond";

export const ACCESS_LABELS: Record<AccessClass, string> = {
  good: "Good",
  limited: "Limited",
  poor: "Poor",
  no_data: "Not assessed",
};

/** Share fields available for each threshold (the pipeline stores 30, 60 and 120 minutes). */
export function shareAt(
  row: Pick<DistrictAccessRow, "shareWithin30" | "shareWithin60" | "shareWithin120">,
  minutes: number,
): number | null {
  if (minutes <= 30) return row.shareWithin30;
  if (minutes <= 60) return row.shareWithin60;
  return row.shareWithin120;
}

export const tileShareField = (minutes: number) =>
  minutes <= 30 ? "share_within_30" : minutes <= 60 ? "share_within_60" : "share_within_120";

/** Upper bin edges; the last bin is open-ended. Six bins map onto the six-step burden ramp. */
export const MINUTE_BREAKS = [15, 30, 60, 120, 240] as const;
export const UNREACHABLE_MINUTES = 1e6;
export const BEYOND_BREAKS = [0.05, 0.15, 0.3, 0.5, 0.75] as const;

export function binIndex(value: number, breaks: readonly number[]): number {
  const i = breaks.findIndex((b) => value <= b);
  return i === -1 ? breaks.length : i;
}

export interface LegendItem {
  color: string;
  label: string;
  hatch?: boolean;
}

const MINUTE_LABELS = ["Up to 15 min", "15–30 min", "30–60 min", "1–2 hours", "2–4 hours", "Over 4 hours, or not reachable"];
const BEYOND_LABELS = ["Under 5%", "5–15%", "15–30%", "30–50%", "50–75%", "Over 75%"];

const rampLegend = (labels: string[]): LegendItem[] =>
  SEQ_RAMP.map((color, i): LegendItem => ({ color, label: labels[i]! })).concat([
    { color: ACCESS_COLORS.no_data, label: "Not assessed", hatch: true },
  ]);

export function metricInfo(metric: MetricKey, service: ServiceCode) {
  const t = thresholdsFor(service);
  switch (metric) {
    case "access":
      return {
        title: "Access level",
        description: `Good: at least 80% of women within ${t.good} min. Poor: fewer than half within ${t.limited} min. Otherwise limited.`,
        legend: (["good", "limited", "poor"] as const)
          .map((c): LegendItem => ({ color: ACCESS_COLORS[c], label: ACCESS_LABELS[c] }))
          .concat([{ color: ACCESS_COLORS.no_data, label: "Not assessed (too little data)", hatch: true }]),
      };
    case "minutes":
      return {
        title: "Median travel time",
        description: "Half of the women in each area live further than this from the service (modelled).",
        legend: rampLegend(MINUTE_LABELS),
      };
    case "beyond":
      return {
        title: `Women more than ${t.limited} min away`,
        description: `Share of women who live more than ${t.limited} minutes from the service (modelled).`,
        legend: rampLegend(BEYOND_LABELS),
      };
  }
}

/** Value used to colour a district for the chosen metric, or null when it has none. */
export function districtValue(row: DistrictAccessRow, metric: MetricKey, service: ServiceCode): string | number | null {
  if (row.accessClass === "no_data") return null;
  if (metric === "access") return row.accessClass;
  // No median means most women here cannot reach the service over land at all.
  if (metric === "minutes") return row.minutesMedian ?? UNREACHABLE_MINUTES;
  const share = shareAt(row, thresholdsFor(service).limited);
  return share === null ? null : 1 - share;
}

/** MapLibre colour expression over a numeric input, using the burden ramp. */
export function stepExpression(input: unknown, breaks: readonly number[]): unknown[] {
  const expr: unknown[] = ["step", input, SEQ_RAMP[0]];
  breaks.forEach((b, i) => expr.push(b + 1e-9, SEQ_RAMP[i + 1]));
  return expr;
}
