import type { AccessClass, EvidenceLevel } from "@careroute/shared";

/*
 * Data colours as literal values for MapLibre and SVG (CSS variables cannot be read by WebGL styles).
 * Keep in sync with styles/tokens.css; both were checked with the dataviz palette validator.
 */
export const EVIDENCE_COLORS: Record<EvidenceLevel, string> = {
  verified: "#02468b",
  reported: "#337bd0",
  expected: "#8ab4ea",
  unknown: "#a39e95",
};

export const ACCESS_COLORS: Record<AccessClass, string> = {
  good: "#ec9c7d",
  limited: "#ca653c",
  poor: "#943b12",
  no_data: "#dcd6cc",
};

/** Sequential burden ramp, light (near zero) to dark (most). */
export const SEQ_RAMP = ["#fbe2d9", "#f0b9a4", "#df8d6d", "#c76239", "#a24112", "#732b09"] as const;

export const CHART_1 = "#2b7a73";
export const CHART_GRID = "#ebe6de";
export const CHART_AXIS = "#c9c1b4";
export const INK = "#1d1b18";
export const INK_2 = "#5f5a53";
export const SURFACE = "#ffffff";
export const BRAND = "#1d5c57";
export const ROUTE_COLOR = "#1d5c57";
export const ORIGIN_COLOR = "#1d1b18";
export const CLUSTER_LINE = { underserved: "#5b1f05", data_gap: "#5f5a53" } as const;
