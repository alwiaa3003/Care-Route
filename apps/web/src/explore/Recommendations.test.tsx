import type { Recommendation, RecommendationResponse } from "@careroute/shared";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { RecommendationList } from "./Recommendations";

// Test fixtures only: names are deliberately not real facilities.
function rec(id: string, over: Partial<Recommendation> = {}): Recommendation {
  return {
    facility: {
      id,
      name: `Test Facility ${id}`,
      category: "chc",
      ownership: "public",
      lat: 26.9,
      lon: 75.8,
      district: "Test District",
      state: "Test State",
      services: { maternity: "reported" },
      completeness: 0.5,
    },
    evidenceLevel: "reported",
    travel: { method: "straight_line_estimate", distanceKm: 12.6, durationMin: 25, straightLineKm: 9 },
    recommended: true,
    reasons: [{ type: "travel", text: "The quickest option with any evidence." }],
    ...over,
  };
}

function response(over: Partial<RecommendationResponse> = {}): RecommendationResponse {
  return {
    service: "maternity",
    mode: "driving",
    routing: { provider: "none", available: false, message: "Road routing is not available, so travel times are estimates." },
    recommended: [rec("a"), rec("b", { evidenceLevel: "verified" })],
    others: [rec("c", { recommended: false })],
    notes: [],
    emergency: false,
    ...over,
  };
}

function renderList(r: RecommendationResponse, props: Partial<Parameters<typeof RecommendationList>[0]> = {}) {
  const handlers = { onToggleCompare: vi.fn(), onShowRoute: vi.fn() };
  render(
    <MemoryRouter>
      <RecommendationList response={r} compareIds={[]} routes={{}} {...handlers} {...props} />
    </MemoryRouter>,
  );
  return handlers;
}

describe("RecommendationList", () => {
  it("labels straight-line figures as estimates and says why", () => {
    renderList(response());
    expect(screen.getByRole("status")).toHaveTextContent(/travel times are estimates/i);
    const first = screen.getByRole("heading", { name: "Test Facility a" }).closest("li")!;
    expect(within(first).getByText("Estimate")).toBeInTheDocument();
    expect(within(first).getByText(/about 25 min/)).toBeInTheDocument();
    expect(within(first).getByText(/~13 km estimated · 9.0 km straight line/)).toBeInTheDocument();
  });

  it("shows a road route as a road route with its road distance", () => {
    renderList(
      response({
        routing: { provider: "osrm", available: true, message: null },
        recommended: [rec("a", { travel: { method: "road_route", distanceKm: 14.2, durationMin: 22, straightLineKm: 9 } })],
        others: [],
      }),
    );
    expect(screen.getByText("Road route")).toBeInTheDocument();
    expect(screen.getByText(/14 km by road/)).toBeInTheDocument();
    expect(screen.queryByText("Estimate")).not.toBeInTheDocument();
    expect(screen.getByText(/assume free-flowing traffic/i)).toBeInTheDocument();
  });

  it("puts the emergency call card before any facility for emergency searches", () => {
    renderList(response({ service: "emergency", emergency: true }));
    const callCard = screen.getByRole("heading", { name: /if this is an emergency, call before you travel/i });
    const firstOption = screen.getByRole("heading", { name: "Test Facility a" });
    expect(callCard.compareDocumentPosition(firstOption) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("link", { name: /call 112/i })).toHaveAttribute("href", "tel:112");
  });

  it("does not claim a facility is best and keeps slower options separate", () => {
    renderList(response());
    expect(screen.getByText(/none is ranked/i)).toBeInTheDocument();
    expect(screen.getByText(/other facilities nearby \(1\)/i)).toBeInTheDocument();
  });

  it("says plainly when nothing was found, without implying there is no care", () => {
    renderList(response({ recommended: [], others: [] }));
    expect(screen.getByText(/does not mean none exists/i)).toBeInTheDocument();
  });

  it("limits comparison to three facilities", async () => {
    const user = userEvent.setup();
    const handlers = renderList(response(), { compareIds: ["x", "y", "z"] });
    const boxes = screen.getAllByRole("checkbox", { name: "Compare" });
    boxes.forEach((b) => expect(b).toBeDisabled());
    await user.click(boxes[0]!);
    expect(handlers.onToggleCompare).not.toHaveBeenCalled();
  });
});
