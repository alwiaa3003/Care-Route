import type { FacilityDetail } from "@careroute/shared";
import { screen, within } from "@testing-library/react";
import { renderPage, stubFetch } from "../test/render";
import { FacilityPage } from "./FacilityPage";

const ID = "22222222-2222-5222-8222-222222222222";

// Test fixture shaped like a real API response; the facility itself is fictional.
const facility: FacilityDetail = {
  id: ID,
  name: "Test Facility Two",
  category: "hospital",
  ownership: "unknown",
  lat: 19.31274,
  lon: 84.79346,
  district: "Testpur",
  state: "Test State",
  services: { maternity: "verified", general_care: "reported" },
  completeness: 0.286,
  systemOfMedicine: "unknown",
  eligibilityNote: null,
  address: "Station Road",
  locality: "Testpur",
  pincode: "760001",
  phone: null,
  email: null,
  website: null,
  openingHours: null,
  coordPrecisionM: 200,
  qualityFlags: ["imported_position_approximate"],
  sourceUpdatedAt: "2020-02-14T16:02:53.000Z",
  loadedAt: "2026-12-26T12:14:04.977Z",
  serviceEvidence: [
    {
      service: "general_care",
      level: "reported",
      reportedUnavailable: false,
      claims: [
        {
          source: "OpenStreetMap (Geofabrik India extract)",
          level: "reported",
          available: true,
          detail: "Facility type (hospital) indicates general outpatient care",
          sourceDate: null,
          validUntil: null,
        },
      ],
    },
    {
      service: "maternity",
      level: "verified",
      reportedUnavailable: false,
      claims: [
        {
          source: "LaQshya certification master data (Labour Room & Maternity OT)",
          level: "verified",
          available: true,
          detail: "LaQshya-certified labour room, valid until 2027-01-29.",
          sourceDate: "2024-01-30",
          validUntil: "2027-01-29",
        },
      ],
    },
  ],
  verifications: [
    {
      type: "laqshya_labour_room",
      status: "certified",
      certifiedOn: "2024-01-30",
      validUntil: "2027-01-29",
      current: true,
      source: "LaQshya certification master data (Labour Room & Maternity OT)",
    },
  ],
  sources: [
    {
      code: "osm",
      name: "OpenStreetMap (Geofabrik India extract)",
      licence: "ODbL-1.0",
      attribution: "© OpenStreetMap contributors",
      url: "https://download.geofabrik.de/asia/india.html",
      recordId: "n7081842683",
      recordUpdatedAt: "2020-02-14T16:02:53.000Z",
    },
  ],
};

const renderFacility = (id = ID) => renderPage(<FacilityPage />, { url: `/facility/${id}`, path: "/facility/:id" });

describe("FacilityPage", () => {
  it("shows each service's evidence with its source and dates", async () => {
    stubFetch({ [`GET /facilities/${ID}`]: () => ({ body: facility }) });
    renderFacility();

    expect(await screen.findByRole("heading", { level: 1, name: "Test Facility Two" })).toBeInTheDocument();
    const table = screen.getAllByRole("table")[0]!;
    const maternity = within(table).getByRole("row", { name: /maternity care/i });
    expect(within(maternity).getByText("Verified")).toBeInTheDocument();
    expect(within(maternity).getByText(/valid until 29 Jan 2027/)).toBeInTheDocument();

    // A service with no information is shown as not verified, not as unavailable.
    const gynae = within(table).getByRole("row", { name: /gynaecology/i });
    expect(within(gynae).getByText("Not verified")).toBeInTheDocument();
    expect(within(gynae).getByText(/does not mean it is unavailable/i)).toBeInTheDocument();
  });

  it("links to the source record and states its licence, edit date and quality caveats", async () => {
    stubFetch({ [`GET /facilities/${ID}`]: () => ({ body: facility }) });
    renderFacility();

    const record = await screen.findByRole("link", { name: "node 7081842683" });
    expect(record).toHaveAttribute("href", "https://www.openstreetmap.org/node/7081842683");
    expect(screen.getByText(/ODbL-1\.0/)).toBeInTheDocument();
    expect(screen.getByText(/last edited 14 Feb 2020/)).toBeInTheDocument();
    expect(screen.getByText(/map position may be approximate/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /edit on openstreetmap/i })).toHaveAttribute(
      "href",
      "https://www.openstreetmap.org/edit?node=7081842683",
    );
  });

  it("does not repeat a place name that is both locality and district", async () => {
    stubFetch({ [`GET /facilities/${ID}`]: () => ({ body: facility }) });
    renderFacility();
    expect(await screen.findByText(/Ownership not stated · Testpur, Test State/)).toBeInTheDocument();
  });

  it("says when a facility is no longer in the data", async () => {
    stubFetch({});
    renderFacility("33333333-3333-5333-8333-333333333333");
    expect(await screen.findByRole("heading", { name: /facility not found/i })).toBeInTheDocument();
  });
});
