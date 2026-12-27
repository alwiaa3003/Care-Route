import type { ClusterFeatureProps, CoverageRow } from "@careroute/shared";
import { render, screen, within } from "@testing-library/react";
import { ClusterTable, CoveragePanel, nearestInScope, officialSourceSummary } from "./Tables";

type Option = ClusterFeatureProps["nearestFacilities"][number];

const option = (id: string, evidenceLevel: Option["evidenceLevel"], minutesModelled: number): Option => ({
  facilityId: id,
  name: `Test Facility ${id}`,
  category: "chc",
  evidenceLevel,
  minutesModelled,
  straightLineKm: minutesModelled / 3,
});

// Mirrors a real case: the nearest verified facility is far, a reported one is close, an expected one closer.
const options = [option("v", "verified", 634), option("r", "reported", 66.6), option("e", "expected", 34.1)];

describe("nearestInScope", () => {
  it("counts verified and reported options for confirmed-only figures", () => {
    expect(nearestInScope(options, "confirmed")?.facilityId).toBe("r");
  });

  it("adds expected options when the figures include them", () => {
    expect(nearestInScope(options, "including_expected")?.facilityId).toBe("e");
  });

  it("returns nothing when no option counts", () => {
    expect(nearestInScope([option("e", "expected", 10)], "confirmed")).toBeUndefined();
  });
});

function cluster(id: number, over: Partial<ClusterFeatureProps> = {}): ClusterFeatureProps {
  return {
    id,
    label: "data_gap",
    confidence: "medium",
    womenAffected: 1_000_000 - id,
    womenUnreachable: 0,
    cellCount: 400,
    minutesMean: 176.6,
    minutesMax: 418,
    states: ["Test State"],
    districts: ["Alpha", "Beta", "Gamma"],
    explanation: {},
    nearestFacilities: options,
    ...over,
  };
}

describe("ClusterTable", () => {
  it("shows the quickest option in scope, so it agrees with the area's average time", () => {
    render(<ClusterTable clusters={[cluster(1)]} scope="confirmed" onSelect={vi.fn()} />);
    const row = screen.getByRole("row", { name: /alpha, beta \+1/i });
    expect(within(row).getByText("Test Facility r")).toBeInTheDocument();
    expect(within(row).getByText("Reported by source")).toBeInTheDocument();
    expect(within(row).queryByText("Test Facility v")).not.toBeInTheDocument();
    expect(within(row).getByText(/likely data gap/i)).toBeInTheDocument();
  });

  it("explains areas with no facility reachable over land instead of showing a time", () => {
    render(<ClusterTable clusters={[cluster(2, { minutesMean: null, nearestFacilities: [] })]} scope="confirmed" onSelect={vi.fn()} />);
    expect(screen.getByText("none over land")).toBeInTheDocument();
    expect(screen.getByText(/travel model covers roads and land only/i)).toBeInTheDocument();
    expect(screen.getByText("None reachable")).toBeInTheDocument();
  });

  it("lists the areas with the most women first", () => {
    render(<ClusterTable clusters={[cluster(3, { womenAffected: 10 }), cluster(4, { districts: ["Delta"], womenAffected: 500_000 })]} scope="confirmed" onSelect={vi.fn()} />);
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows[0]).toHaveTextContent("Delta");
  });
});

const SOURCE = "Health Dynamics of India 2024-25, MoHFW, as on 2025-03-31";
const covRow = (stateId: number, category: CoverageRow["category"], mapped: number, official: number | null): CoverageRow => ({
  stateId,
  state: `State ${stateId}`,
  category,
  mappedCount: mapped,
  officialCount: official,
  coverageRatio: official ? mapped / official : null,
  officialSource: official === null ? null : `${SOURCE} (Table 1, p. 137: rural ${official} + urban 0)`,
});
const CATS = ["sub_centre", "phc", "chc", "sub_district_hospital", "district_hospital"] as const;

describe("CoveragePanel", () => {
  it("names the official source and edition without the per-row table detail", () => {
    const summary = officialSourceSummary([covRow(1, "phc", 5, 10)]);
    expect(summary).toMatch(/^Health Dynamics of India 2024–25, MoHFW, as on 31 Mar 2025$/);
    expect(officialSourceSummary([covRow(1, "phc", 5, null)])).toBeNull();
  });

  it("sums states for the national view and explains coverage over 100%", () => {
    const rows = CATS.flatMap((c) => [covRow(1, c, 30, 100), covRow(2, c, c === "district_hospital" ? 90 : 20, 50)]);
    render(<CoveragePanel rows={rows} />);
    const phc = screen.getByRole("row", { name: /^Primary Health Centre/ });
    expect(within(phc).getAllByRole("cell").map((c) => c.textContent)).toEqual(["50", "150", "33%"]);
    expect(screen.queryByText(/Over 100%/)).toBeNull();
    expect(screen.getByText(/reported as functioning in Health Dynamics of India 2024–25/)).toBeInTheDocument();
  });

  it("shows over 100% for a state where more are mapped than officially counted", () => {
    const rows = CATS.flatMap((c) => [covRow(1, c, 30, 100), covRow(2, c, c === "district_hospital" ? 90 : 20, 50)]);
    render(<CoveragePanel rows={rows} stateId={2} />);
    const dh = screen.getByRole("row", { name: /^District hospital/ });
    expect(within(dh).getAllByRole("cell").at(-1)?.textContent).toBe("over 100%");
    expect(screen.getByText(/Over 100% usually means/)).toBeInTheDocument();
  });

  it("says coverage is not assessed when official counts are missing", () => {
    render(<CoveragePanel rows={CATS.map((c) => covRow(1, c, 10, null))} />);
    expect(screen.getByText("Not yet assessed.")).toBeInTheDocument();
    expect(screen.getAllByText("not loaded")).toHaveLength(CATS.length);
  });
});
