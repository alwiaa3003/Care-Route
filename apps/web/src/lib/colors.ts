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

export const CHART_1 = "#2b3a9e";
export const CHART_GRID = "#e3e6f4";
export const CHART_AXIS = "#a3aad2";
export const INK = "#1a1f4b";
export const INK_2 = "#4a4f78";
export const SURFACE = "#ffffff";
export const BRAND = "#2b3a9e";
export const ROUTE_COLOR = "#2b3a9e";
export const ORIGIN_COLOR = "#1a1f4b";
export const CLUSTER_LINE = { underserved: "#5b1f05", data_gap: "#5f5a53" } as const;
