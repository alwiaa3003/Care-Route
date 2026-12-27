import { describe, expect, it } from "vitest";
import { formatKm, formatMinutes, haversineMeters } from "./geo.js";
import {
  CATEGORIES,
  CATEGORY_CODES,
  EMERGENCY_NUMBERS,
  EVIDENCE_LEVELS,
  SERVICE_CODES,
  SERVICES,
  evidenceRank,
  taxonomy,
  thresholdsFor,
} from "./taxonomy.js";

describe("geo helpers", () => {
  it("measures straight-line distance on the sphere", () => {
    // New Delhi to Mumbai is about 1,150 km in a straight line.
    const km = haversineMeters(28.6139, 77.209, 19.076, 72.8777) / 1000;
    expect(km).toBeGreaterThan(1140);
    expect(km).toBeLessThan(1160);
    expect(haversineMeters(20, 80, 20, 80)).toBe(0);
  });

  it("formats durations without impossible minute values", () => {
    expect(formatMinutes(119.7)).toBe("2 h");
    expect(formatMinutes(59.5)).toBe("1 h");
    expect(formatMinutes(61)).toBe("1 h 1 min");
    expect(formatMinutes(Number.NaN)).toBe("unknown");
  });

  it("formats distances", () => {
    expect(formatKm(0.05)).toBe("50 m");
    expect(formatKm(9.96)).toBe("10.0 km");
    expect(formatKm(null)).toBe("unknown");
  });
});

describe("taxonomy", () => {
  it("describes every code the types allow", () => {
    for (const code of SERVICE_CODES) expect(SERVICES[code]?.label).toBeTruthy();
    for (const code of CATEGORY_CODES) expect(CATEGORIES[code]?.label).toBeTruthy();
  });

  it("orders evidence from strongest to weakest", () => {
    const ranks = EVIDENCE_LEVELS.map(evidenceRank);
    expect(ranks).toEqual([...ranks].sort((a, b) => b - a));
    expect(new Set(ranks).size).toBe(ranks.length);
    expect(evidenceRank("unknown")).toBe(0);
  });

  it("links every service to a population group that exists", () => {
    const groups = new Set(taxonomy.demandGroups.map((g) => g.code));
    for (const code of SERVICE_CODES) expect(groups.has(SERVICES[code].demandGroup)).toBe(true);
  });

  it("keeps each benchmark's good threshold below its limited threshold", () => {
    for (const code of SERVICE_CODES) {
      const t = thresholdsFor(code);
      expect(t.good).toBeLessThan(t.limited);
    }
    expect(thresholdsFor("emergency").limited).toBeGreaterThan(thresholdsFor("maternity").limited);
  });

  it("applies national-norm expectations only to known public categories and services", () => {
    const rules = (taxonomy as unknown as { normExpectations: { rules: { category: string; services: string[] }[] } })
      .normExpectations.rules;
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) {
      expect(CATEGORIES[rule.category as keyof typeof CATEGORIES]?.public).toBe(true);
      for (const s of rule.services) expect(SERVICE_CODES).toContain(s);
    }
  });

  it("lists the national emergency number first, each with a short label", () => {
    expect(EMERGENCY_NUMBERS[0]?.number).toBe("112");
    for (const n of EMERGENCY_NUMBERS) {
      expect(n.shortLabel.length).toBeGreaterThan(0);
      expect(n.shortLabel.length).toBeLessThan(n.label.length);
    }
  });

  it("weights E2SFCA bands from 1 downwards within the catchment", () => {
    const { bands, catchmentMinutes } = taxonomy.analysis.e2sfca;
    expect(bands[0]?.weight).toBe(1);
    for (let i = 1; i < bands.length; i++) {
      expect(bands[i]!.weight).toBeLessThan(bands[i - 1]!.weight);
      expect(bands[i]!.upTo).toBeGreaterThan(bands[i - 1]!.upTo);
    }
    expect(bands.at(-1)?.upTo).toBe(catchmentMinutes);
  });
});
