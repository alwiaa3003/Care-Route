import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderPage, stubFetch } from "../test/render";
import { ExplorePage } from "./ExplorePage";

// The map needs WebGL, which jsdom lacks; these tests are about the panel, so map pieces render nothing.
vi.mock("../map/BaseMap", () => ({ BaseMap: () => <div data-testid="map" /> }));
vi.mock("../explore/ExploreLayers", () => ({
  FacilityLayer: () => null,
  FitTo: () => null,
  NumberedMarkers: () => null,
  OriginMarker: () => null,
  RouteLine: () => null,
}));

const LAT = 26.91243;
const LON = 75.78727;

function stubGeolocation(impl?: (ok: PositionCallback, fail: PositionErrorCallback) => void) {
  const getCurrentPosition = vi.fn(impl);
  Object.defineProperty(navigator, "geolocation", { value: { getCurrentPosition }, configurable: true });
  return getCurrentPosition;
}

const succeed = (ok: PositionCallback) =>
  ok({ coords: { latitude: LAT, longitude: LON, accuracy: 30 } } as GeolocationPosition);

function stubRecommendations() {
  return stubFetch({
    "POST /recommendations": ({ body }) => ({
      body: {
        service: (body as { service: string }).service,
        mode: "driving",
        routing: { provider: "none", available: false, message: "Road routing is not available, so travel times are estimates." },
        recommended: [
          {
            facility: {
              id: "11111111-1111-5111-8111-111111111111",
              name: "Test Facility One",
              category: "chc",
              ownership: "public",
              lat: 26.95,
              lon: 75.8,
              district: "Test District",
              state: "Test State",
              services: { maternity: "reported" },
              completeness: 0.5,
            },
            evidenceLevel: "reported",
            travel: { method: "straight_line_estimate", distanceKm: 6, durationMin: 12, straightLineKm: 4.3 },
            recommended: true,
            reasons: [],
          },
        ],
        others: [],
        notes: [],
        emergency: false,
      },
    }),
  });
}

const renderExplore = () => renderPage(<ExplorePage />, { url: "/explore?service=maternity", path: "/explore" });

describe("Explore: location consent", () => {
  it("asks first and does not touch the browser's location until the user agrees", async () => {
    const user = userEvent.setup();
    const getCurrentPosition = stubGeolocation(succeed);
    const { calls } = stubRecommendations();
    renderExplore();

    await user.click(screen.getByRole("button", { name: /use my current location/i }));
    const dialog = screen.getByRole("dialog", { name: /use your current location/i });
    expect(dialog).toHaveTextContent(/not stored, logged or shared/i);
    expect(getCurrentPosition).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);

    await user.click(screen.getByRole("button", { name: /share my location/i }));
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);

    expect(await screen.findByRole("link", { name: "Test Facility One" })).toBeInTheDocument();
    expect(screen.getByText(/starting from/i)).toHaveTextContent(/your current location/i);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ method: "POST", body: { lat: LAT, lon: LON, service: "maternity" } });
  });

  it("never puts the location in the page URL", async () => {
    const user = userEvent.setup();
    stubGeolocation(succeed);
    stubRecommendations();
    renderExplore();

    await user.click(screen.getByRole("button", { name: /use my current location/i }));
    await user.click(screen.getByRole("button", { name: /share my location/i }));
    await screen.findByRole("link", { name: "Test Facility One" });

    const url = screen.getByTestId("location").textContent ?? "";
    expect(url).toContain("service=maternity");
    expect(url).not.toMatch(/26\.9|75\.7|lat|lon/);
  });

  it("does nothing with location when the user says not now", async () => {
    const user = userEvent.setup();
    const getCurrentPosition = stubGeolocation(succeed);
    const { calls } = stubRecommendations();
    renderExplore();

    await user.click(screen.getByRole("button", { name: /use my current location/i }));
    await user.click(screen.getByRole("button", { name: /not now/i }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(getCurrentPosition).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
  });

  it("explains a declined permission and offers place search instead", async () => {
    const user = userEvent.setup();
    stubGeolocation((_ok, fail) => fail({ code: 1, message: "denied" } as GeolocationPositionError));
    const { calls } = stubRecommendations();
    renderExplore();

    await user.click(screen.getByRole("button", { name: /use my current location/i }));
    await user.click(screen.getByRole("button", { name: /share my location/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/permission was declined.*search for a place/i);
    await waitFor(() => expect(calls).toHaveLength(0));
  });
});
