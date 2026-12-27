import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderPage, stubFetch } from "../test/render";
import { PlaceSearch } from "./PlaceSearch";

// Fictional places and facilities for the test.
function stubSearch() {
  return stubFetch({
    "GET /places": () => ({
      body: [
        { id: 1, name: "Testnagar", nameEn: null, type: "town", district: "Test District", state: "Test State", lat: 26.9, lon: 75.8 },
        { id: 2, name: "Testgaon", nameEn: null, type: "village", district: "Test District", state: "Test State", lat: 26.8, lon: 75.7 },
      ],
    }),
    "GET /facilities": () => ({
      body: {
        items: [
          {
            id: "44444444-4444-5444-8444-444444444444",
            name: "Testnagar Test Hospital",
            category: "hospital",
            ownership: "private",
            lat: 26.91,
            lon: 75.81,
            district: "Test District",
            state: "Test State",
            services: {},
            completeness: 0.4,
          },
        ],
        nextCursor: null,
      },
    }),
  });
}

describe("PlaceSearch", () => {
  it("lists places and facilities and picks one with the keyboard", async () => {
    const user = userEvent.setup();
    stubSearch();
    const onSelectPlace = vi.fn();
    const onSelectFacility = vi.fn();
    renderPage(<PlaceSearch onSelectPlace={onSelectPlace} onSelectFacility={onSelectFacility} />);

    const box = screen.getByRole("combobox", { name: /search for a town/i });
    await user.type(box, "Test");
    expect(await screen.findByRole("option", { name: /testgaon/i })).toBeInTheDocument();
    expect(await screen.findByRole("option", { name: /testnagar test hospital/i })).toHaveTextContent(/facility · hospital/i);
    expect(box).toHaveAttribute("aria-expanded", "true");

    await user.keyboard("{ArrowDown}{Enter}");
    expect(onSelectPlace).toHaveBeenCalledWith(expect.objectContaining({ name: "Testgaon" }));
    expect(onSelectFacility).not.toHaveBeenCalled();
    expect(box).toHaveValue("Testgaon");
  });

  it("does not search for a single character", async () => {
    const user = userEvent.setup();
    const { calls } = stubSearch();
    renderPage(<PlaceSearch onSelectPlace={vi.fn()} onSelectFacility={vi.fn()} />);
    await user.type(screen.getByRole("combobox"), "T");
    await new Promise((r) => setTimeout(r, 350));
    expect(calls).toHaveLength(0);
  });

  it("tells the user when search fails", async () => {
    const user = userEvent.setup();
    stubFetch({
      "GET /places": () => ({ status: 503, body: { error: { code: "unavailable", message: "Down" } } }),
      "GET /facilities": () => ({ status: 503, body: { error: { code: "unavailable", message: "Down" } } }),
    });
    renderPage(<PlaceSearch onSelectPlace={vi.fn()} onSelectFacility={vi.fn()} />);
    await user.type(screen.getByRole("combobox"), "Test");
    expect(await screen.findByText(/search is unavailable right now/i)).toBeInTheDocument();
  });
});
