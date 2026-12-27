import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { tileCache } from "../src/routes/tiles.js";
import { clearBoundaryCache } from "../src/repos/insights.js";
import { FakeProvider, IDS, ORIGIN, context, seed } from "./fixtures.js";

const ctx = context();
const app = ctx.make();

beforeAll(async () => {
  await seed(ctx.db);
  tileCache.clear();
  clearBoundaryCache();
});
afterAll(async () => {
  await ctx.db.end();
});

describe("health and errors", () => {
  it("reports database health", async () => {
    const res = await request(app).get("/api/v1/health");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: "ok", database: "ok" });
  });

  it("returns JSON 404s and hides the framework", async () => {
    const res = await request(app).get("/api/v1/nope");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("not_found");
    expect(res.headers["x-powered-by"]).toBeUndefined();
  });

  it("allows only the configured CORS origin", async () => {
    const ok = await request(app).get("/api/v1/health").set("Origin", "http://localhost:5173");
    expect(ok.headers["access-control-allow-origin"]).toBe("http://localhost:5173");
    const other = await request(app).get("/api/v1/health").set("Origin", "https://evil.example");
    expect(other.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("rejects oversized and malformed bodies", async () => {
    const big = await request(app).post("/api/v1/recommendations").set("Content-Type", "application/json")
      .send(JSON.stringify({ pad: "x".repeat(20_000) }));
    expect(big.status).toBe(413);
    const bad = await request(app).post("/api/v1/recommendations").set("Content-Type", "application/json").send("{oops");
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe("invalid_json");
  });

  it("rate-limits per client", async () => {
    const limited = ctx.make({ rate: 10 });
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) statuses.push((await request(limited).get("/api/v1/meta/states")).status);
    expect(statuses.slice(0, 10).every((s) => s === 200)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
  });
});

describe("meta", () => {
  it("serves taxonomy, sources and analysis run", async () => {
    const res = await request(app).get("/api/v1/meta");
    expect(res.status).toBe(200);
    expect(res.body.services.map((s: { code: string }) => s.code)).toContain("cervical_screening");
    expect(res.body.emergencyNumbers[0].number).toBe("112");
    expect(res.body.sources.map((s: { code: string }) => s.code)).toEqual(["osm", "laqshya", "iphs_2022"]);
    expect(res.body.analysis.runId).toBe(1);
    expect(res.body.analysis.officialCounts).toBe("Health Dynamics of India 2024-25, MoHFW");
    expect(res.body.data.facilityCount).toBe(7);
  });

  it("lists states and districts", async () => {
    expect((await request(app).get("/api/v1/meta/states")).body).toEqual([{ id: 1, name: "Test State", lgdCode: 99 }]);
    expect((await request(app).get("/api/v1/meta/districts?state=1")).body[0].name).toBe("Test District");
  });

  it("serves boundaries as GeoJSON", async () => {
    const res = await request(app).get("/api/v1/boundaries/districts");
    expect(res.status).toBe(200);
    expect(res.body.features[0].properties).toMatchObject({ name: "Test District", state: "Test State" });
    const states = await request(app).get("/api/v1/boundaries/states");
    expect(states.status).toBe(200);
    expect(states.body.features[0].properties).toEqual({ id: 1, name: "Test State" });
    expect(states.body.features[0].geometry.type).toMatch(/Polygon/);
  });
});

describe("facilities", () => {
  it("filters by bbox, service and evidence", async () => {
    const all = await request(app).get("/api/v1/facilities?bbox=77.9,19.9,78.1,20.1");
    expect(all.status).toBe(200);
    expect(all.body.items).toHaveLength(6); // the far hospital is outside the box
    const verified = await request(app).get("/api/v1/facilities?service=maternity&minEvidence=verified");
    expect(verified.body.items.map((f: { id: string }) => f.id).sort()).toEqual([IDS.districtHospital, IDS.farHospital]);
    const dh = verified.body.items.find((f: { id: string }) => f.id === IDS.districtHospital);
    expect(dh.services).toEqual({ maternity: "verified", emergency: "expected" });
  });

  it("does not count a service a source reports as unavailable", async () => {
    const res = await request(app).get("/api/v1/facilities?service=emergency");
    const ids = res.body.items.map((f: { id: string }) => f.id);
    expect(ids).toContain(IDS.districtHospital);
    expect(ids).not.toContain(IDS.clinicNoEmergency);
  });

  it("paginates with a cursor", async () => {
    const first = await request(app).get("/api/v1/facilities?limit=4");
    expect(first.body.items).toHaveLength(4);
    expect(first.body.nextCursor).toBeTruthy();
    const second = await request(app).get(`/api/v1/facilities?limit=4&cursor=${first.body.nextCursor}`);
    expect(second.body.items).toHaveLength(3);
    expect(second.body.nextCursor).toBeNull();
  });

  it("searches by name", async () => {
    const res = await request(app).get("/api/v1/facilities?q=maternity");
    expect(res.body.items[0].id).toBe(IDS.maternityHome);
  });

  it("validates queries", async () => {
    const res = await request(app).get("/api/v1/facilities?bbox=1,2,3&limit=99999");
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("invalid_request");
    expect(res.body.error.details.map((d: { path: string }) => d.path).sort()).toEqual(["bbox", "limit"]);
    expect((await request(app).get("/api/v1/facilities?cursor=1'%20OR%201=1")).status).toBe(400);
  });

  it("returns facility detail with provenance and verification", async () => {
    const res = await request(app).get(`/api/v1/facilities/${IDS.districtHospital}`);
    expect(res.status).toBe(200);
    const maternity = res.body.serviceEvidence.find((s: { service: string }) => s.service === "maternity");
    expect(maternity.level).toBe("verified");
    expect(maternity.claims).toHaveLength(2);
    expect(maternity.claims[0]).toMatchObject({ level: "verified", validUntil: "2030-01-01" });
    expect(res.body.verifications[0]).toMatchObject({ type: "laqshya_labour_room", current: true, validUntil: "2030-01-01" });
    expect(res.body.sources[0]).toMatchObject({ code: "osm", recordId: "n1", licence: "ODbL-1.0" });
  });

  it("404s unknown or malformed ids", async () => {
    expect((await request(app).get("/api/v1/facilities/not-a-uuid")).status).toBe(404);
    expect((await request(app).get("/api/v1/facilities/00000000-0000-4000-8000-00000000ffff")).status).toBe(404);
  });
});

describe("places", () => {
  it("ranks towns above villages", async () => {
    const res = await request(app).get("/api/v1/places?q=testpur");
    expect(res.body.map((p: { name: string }) => p.name)).toEqual(["Testpur", "Testpur Khurd"]);
  });
});

describe("recommendations", () => {
  const body = { lat: ORIGIN.lat, lon: ORIGIN.lon, service: "maternity", mode: "driving" };

  it("returns the evidence/time Pareto frontier with reasons", async () => {
    const res = await request(app).post("/api/v1/recommendations").send(body);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    // Nearest option (expected) and the nearest verified option are both recommended.
    expect(res.body.recommended.map((r: { facility: { id: string } }) => r.facility.id)).toEqual([IDS.phcNear, IDS.districtHospital]);
    const others = res.body.others.map((r: { facility: { id: string } }) => r.facility.id);
    expect(others).toContain(IDS.maternityHome); // dominated: reported but farther than a verified option
    expect(others).toContain(IDS.esic); // restricted eligibility: listed, never recommended
    expect(others).not.toContain(IDS.ayush);
    expect(others).not.toContain(IDS.farHospital); // beyond the search radius
    const dh = res.body.recommended[1];
    expect(dh.travel.method).toBe("road_route");
    expect(dh.reasons.map((r: { type: string }) => r.type)).toEqual(expect.arrayContaining(["service_evidence", "travel", "tradeoff"]));
    const esic = res.body.others.find((r: { facility: { id: string } }) => r.facility.id === IDS.esic);
    expect(esic.reasons.some((r: { type: string }) => r.type === "eligibility")).toBe(true);
    const phc = res.body.recommended[0];
    expect(phc.reasons.some((r: { text: string }) => /approximate/.test(r.text))).toBe(true);
    expect(res.body.routing).toMatchObject({ available: true, message: null });
  });

  it("puts emergency numbers first for emergencies", async () => {
    const res = await request(app).post("/api/v1/recommendations").send({ ...body, service: "emergency" });
    expect(res.body.emergency).toBe(true);
    expect(res.body.notes[0]).toMatch(/112/);
  });

  it("falls back to labelled straight-line estimates when routing fails", async () => {
    const down = ctx.make({ provider: new FakeProvider("fail") });
    const res = await request(down).post("/api/v1/recommendations").send(body);
    expect(res.status).toBe(200);
    expect(res.body.routing.available).toBe(false);
    expect(res.body.routing.message).toMatch(/estimate/i);
    expect(res.body.recommended.every((r: { travel: { method: string } }) => r.travel.method === "straight_line_estimate")).toBe(true);
  });

  it("validates input", async () => {
    const res = await request(app).post("/api/v1/recommendations").send({ ...body, lat: 123 });
    expect(res.status).toBe(400);
  });

  it("never logs the user's location", async () => {
    ctx.logs.length = 0;
    await request(app).post("/api/v1/recommendations").send({ ...body, lat: 20.004321, lon: 77.996543 });
    await request(app).get("/api/v1/places?q=testpur");
    const text = ctx.logs.join("\n");
    expect(text).toContain("/api/v1/recommendations");
    expect(text).not.toContain("20.004321");
    expect(text).not.toContain("77.996543");
    expect(text).not.toContain("testpur");
    expect(text).not.toMatch(/remoteAddress|127\.0\.0\.1|::1/);
  });
});

describe("routes", () => {
  it("returns a road route with geometry", async () => {
    const res = await request(app).post("/api/v1/routes")
      .send({ fromLat: ORIGIN.lat, fromLon: ORIGIN.lon, facilityId: IDS.districtHospital, mode: "driving" });
    expect(res.status).toBe(200);
    expect(res.body.travel.method).toBe("road_route");
    expect(res.body.geometry.type).toBe("LineString");
  });

  it("labels the fallback when routing is unavailable", async () => {
    const down = ctx.make({ provider: new FakeProvider("fail") });
    const res = await request(down).post("/api/v1/routes")
      .send({ fromLat: ORIGIN.lat, fromLon: ORIGIN.lon, facilityId: IDS.districtHospital, mode: "walking" });
    expect(res.body.travel.method).toBe("straight_line_estimate");
    expect(res.body.geometry).toBeNull();
    expect(res.body.message).toMatch(/estimate/i);
  });

  it("compares up to three facilities", async () => {
    const res = await request(app).post("/api/v1/routes/compare")
      .send({ fromLat: ORIGIN.lat, fromLon: ORIGIN.lon, facilityIds: [IDS.districtHospital, IDS.phcNear], mode: "driving" });
    expect(res.body).toHaveLength(2);
    const tooMany = await request(app).post("/api/v1/routes/compare")
      .send({ fromLat: ORIGIN.lat, fromLon: ORIGIN.lon, facilityIds: Object.values(IDS).slice(0, 4) });
    expect(tooMany.status).toBe(400);
  });

  it("404s an unknown facility", async () => {
    const res = await request(app).post("/api/v1/routes")
      .send({ fromLat: ORIGIN.lat, fromLon: ORIGIN.lon, facilityId: "00000000-0000-4000-8000-00000000ffff" });
    expect(res.status).toBe(404);
  });
});

describe("insights", () => {
  it("summarises facilities from the database", async () => {
    const res = await request(app).get("/api/v1/insights/summary?state=1");
    expect(res.status).toBe(200);
    expect(res.body.totals).toMatchObject({ facilities: 7, withVerifiedService: 2, withPhone: 1 });
    const maternity = res.body.serviceEvidence.find((s: { service: string }) => s.service === "maternity");
    expect(maternity).toMatchObject({ verified: 2, reported: 3, expected: 1 });
    const filtered = await request(app).get("/api/v1/insights/summary?category=phc");
    expect(filtered.body.totals.facilities).toBe(1);
  });

  it("returns district, state and national access", async () => {
    const d = await request(app).get("/api/v1/insights/districts?service=maternity&mode=motorised&scope=confirmed");
    expect(d.body[0]).toMatchObject({ district: "Test District", accessClass: "limited", e2sfcaPer10k: 1.2, facilityCount: 3 });
    const s = await request(app).get("/api/v1/insights/states?service=maternity");
    expect(s.body[0]).toMatchObject({ state: "Test State", districts: { limited: 1, good: 0 } });
    expect(s.body[0].shareWithinGood).toBeCloseTo(0.5);
    const n = await request(app).get("/api/v1/insights/national?service=maternity");
    expect(n.body[0]).toMatchObject({ assessable: true, shareWithin60: 0.8, supplyFacilities: 3 });
  });

  it("serves the hexagon grid only for small areas", async () => {
    const ok = await request(app).get("/api/v1/insights/access-grid?bbox=77.9,19.9,78.1,20.1&service=maternity");
    expect(ok.body.features[0].properties).toMatchObject({ accessClass: "good", women: 500 });
    const big = await request(app).get("/api/v1/insights/access-grid?bbox=68,6,98,38");
    expect(big.status).toBe(400);
    expect(big.body.error.code).toBe("bbox_too_large");
  });

  it("serves clusters with explanations and nearest facilities", async () => {
    const res = await request(app).get("/api/v1/insights/clusters?service=maternity&mode=motorised&scope=confirmed");
    const p = res.body.features[0].properties;
    expect(res.body.features[0].geometry.type).toBe("Point"); // footprints come from /tiles/clusters
    expect(p).toMatchObject({ label: "underserved", confidence: "medium", womenAffected: 6000, states: ["Test State"] });
    expect(p.nearestFacilities[0]).toEqual({
      facilityId: IDS.farHospital, name: "Test Far Hospital", category: "district_hospital",
      evidenceLevel: "verified", minutesModelled: 70.2, straightLineKm: 66.1,
    });
  });

  it("reports data coverage honestly when official counts are missing", async () => {
    const res = await request(app).get("/api/v1/insights/coverage");
    expect(res.body[0]).toMatchObject({ category: "phc", mappedCount: 10, officialCount: null, coverageRatio: null });
  });
});

/** The z/x/y of the slippy-map tile containing a point. */
function tileAt(lon: number, lat: number, z: number): string {
  const n = 2 ** z;
  const x = Math.floor(((lon + 180) / 360) * n);
  const latRad = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n);
  return `${z}/${x}/${y}`;
}

describe("vector tiles", () => {
  it("renders facility points and clusters", async () => {
    const detail = await request(app).get(`/api/v1/tiles/facilities/${tileAt(78, 20, 12)}.mvt?service=maternity`).buffer(true);
    expect(detail.status).toBe(200);
    expect(detail.headers["content-type"]).toContain("application/vnd.mapbox-vector-tile");
    expect(Number(detail.headers["content-length"])).toBeGreaterThan(50);
    const coarse = await request(app).get("/api/v1/tiles/facilities/4/11/7.mvt").buffer(true);
    expect(coarse.status).toBe(200);
  });

  it("renders cluster footprints and access hexagons for the current run", async () => {
    const tile = tileAt(78, 20, 7);
    for (const layer of ["clusters", "access"]) {
      const res = await request(app).get(`/api/v1/tiles/${layer}/${tile}.mvt?service=maternity`).buffer(true);
      expect(res.status, layer).toBe(200);
      expect(Number(res.headers["content-length"] ?? res.body.length), layer).toBeGreaterThan(20);
    }
    const empty = await request(app).get(`/api/v1/tiles/access/${tileAt(-40, 60, 7)}.mvt?service=maternity`).buffer(true);
    expect(empty.status).toBe(200);
    expect(Number(empty.headers["content-length"])).toBe(0);
  });

  it("serves hexagons only from the minimum zoom", async () => {
    const res = await request(app).get("/api/v1/tiles/access/3/5/3.mvt");
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("zoom_too_low");
  });

  it("rejects out-of-range tiles", async () => {
    expect((await request(app).get("/api/v1/tiles/facilities/3/9/0.mvt")).status).toBe(400);
    expect((await request(app).get("/api/v1/tiles/facilities/30/0/0.mvt")).status).toBe(400);
  });
});
