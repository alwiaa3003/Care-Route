/**
 * Test fixtures for the API integration tests. Every name is prefixed "Test" so fixture rows can never be
 * mistaken for real data; they exist only in the separate test database (TEST_DATABASE_URL).
 */
import { CATEGORIES, SERVICES } from "@careroute/shared";
import pg from "pg";
import { createApp } from "../src/app.js";
import { createPool, type Db } from "../src/db.js";
import { createLogger } from "../src/logger.js";
import { TravelService, type RoutingProvider } from "../src/routing/index.js";

export const ORIGIN = { lat: 20.005, lon: 77.995 };

export const IDS = {
  districtHospital: "00000000-0000-4000-8000-000000000001",
  phcNear: "00000000-0000-4000-8000-000000000002",
  maternityHome: "00000000-0000-4000-8000-000000000003",
  esic: "00000000-0000-4000-8000-000000000004",
  ayush: "00000000-0000-4000-8000-000000000005",
  clinicNoEmergency: "00000000-0000-4000-8000-000000000006",
  farHospital: "00000000-0000-4000-8000-000000000007",
};

export function testDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("TEST_DATABASE_URL is not set; run `npm run db:migrate:test` after configuring .env");
  const name = new URL(url).pathname.slice(1);
  if (!name.includes("test")) throw new Error(`Refusing to seed "${name}": not a test database`);
  return url;
}

const TABLES = [
  "underserved_clusters", "state_data_coverage", "district_access", "access_cells", "access_hexes", "analysis_runs",
  "duplicate_candidates", "verification_records", "facility_services", "facility_source_records", "facilities",
  "places", "districts", "states", "pipeline_runs", "services", "facility_categories", "data_sources",
];

const square = (lon: number, lat: number, d: number) =>
  `SRID=4326;MULTIPOLYGON(((${lon - d} ${lat - d},${lon + d} ${lat - d},${lon + d} ${lat + d},${lon - d} ${lat + d},${lon - d} ${lat - d})))`;

export async function seed(db: Db): Promise<void> {
  const { rows } = await db.query<{ db: string }>("SELECT current_database() AS db");
  if (!rows[0]?.db.includes("test")) throw new Error("Refusing to seed a database whose name does not contain 'test'");
  await db.query(`TRUNCATE ${TABLES.join(", ")} RESTART IDENTITY CASCADE`);

  await db.query(`INSERT INTO data_sources (code, name, publisher, url, licence, attribution) VALUES
    ('osm', 'OpenStreetMap', 'OpenStreetMap contributors', 'https://www.openstreetmap.org', 'ODbL-1.0', '© OpenStreetMap contributors'),
    ('laqshya', 'LaQshya certification master data', 'NHSRC', 'https://qps.nhsrcindia.org/', 'Public government publication', 'NHSRC'),
    ('iphs_2022', 'Indian Public Health Standards 2022', 'MoHFW', '', 'Public government publication', 'MoHFW')`);
  let i = 0;
  for (const c of Object.values(CATEGORIES)) {
    await db.query("INSERT INTO facility_categories (code, label, level, is_public, description, sort_order) VALUES ($1,$2,$3,$4,$5,$6)",
      [c.code, c.label, c.level, c.public, c.description, i++]);
  }
  for (const s of Object.values(SERVICES)) {
    await db.query("INSERT INTO services (code, label, description, demand_group, sort_order) VALUES ($1,$2,$3,$4,$5)",
      [s.code, s.label, s.description, s.demandGroup, i++]);
  }
  await db.query("INSERT INTO states (lgd_code, name, area_km2, geom) VALUES (99, 'Test State', 1000, $1)", [square(78, 20.5, 2)]);
  await db.query("INSERT INTO districts (state_id, lgd_code, name, area_km2, geom) VALUES (1, 9901, 'Test District', 100, $1)", [square(78, 20.5, 2)]);

  const fac = (id: string, name: string, cat: string, lat: number, lon: number, extra: Record<string, unknown> = {}) =>
    db.query(
      `INSERT INTO facilities (id, name, name_normalised, category_code, ownership, system_of_medicine, eligibility_note,
                               phone, opening_hours, state_id, district_id, geom, coord_precision_m, quality_flags,
                               completeness, primary_source_id)
       VALUES ($1, $2, lower($2), $3, $4, $5, $6, $7, $8, 1, 1, ST_SetSRID(ST_MakePoint($9, $10), 4326), $11, $12, $13, 1)`,
      [id, name, cat, extra.ownership ?? "public", extra.system ?? "unknown", extra.eligibility ?? null,
       extra.phone ?? null, extra.hours ?? null, lon, lat, extra.precision ?? 10, extra.flags ?? [], extra.completeness ?? 0.5],
    );
  await fac(IDS.districtHospital, "Test District Hospital", "district_hospital", 20.0, 78.0, { phone: "+91 11 1111 1111" });
  await fac(IDS.phcNear, "Test PHC Near", "phc", 20.006, 77.997, { precision: 200, flags: ["imported_position_approximate"] });
  await fac(IDS.maternityHome, "Test Maternity Home", "maternity_home", 20.02, 78.02, { ownership: "private" });
  await fac(IDS.esic, "Test ESIC Hospital", "hospital", 20.0055, 77.9955, { eligibility: "ESIC facility: primarily serves insured workers and their families." });
  await fac(IDS.ayush, "Test Ayush Centre", "hospital", 20.005, 77.996, { system: "ayush" });
  await fac(IDS.clinicNoEmergency, "Test Clinic", "clinic", 20.004, 77.995);
  await fac(IDS.farHospital, "Test Far Hospital", "district_hospital", 21.6, 78.0);

  const svc = (id: string, service: string, source: number, level: string, detail: string, extra: { available?: boolean; validUntil?: string } = {}) =>
    db.query(
      `INSERT INTO facility_services (facility_id, service_code, source_id, evidence_level, available, evidence_detail, valid_until)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [id, service, source, level, extra.available ?? true, detail, extra.validUntil ?? null],
    );
  await svc(IDS.districtHospital, "maternity", 2, "verified", "LaQshya-certified labour room, valid until 2030-01-01.", { validUntil: "2030-01-01" });
  await svc(IDS.districtHospital, "maternity", 3, "expected", "Expected at district hospitals (IPHS 2022)");
  await svc(IDS.districtHospital, "emergency", 3, "expected", "Expected at district hospitals (IPHS 2022)");
  await svc(IDS.phcNear, "maternity", 3, "expected", "Expected at PHCs (IPHS 2022)");
  await svc(IDS.maternityHome, "maternity", 1, "reported", "Facility name indicates maternity care");
  await svc(IDS.esic, "maternity", 1, "reported", "Facility name indicates maternity care");
  await svc(IDS.ayush, "maternity", 1, "reported", "Facility name indicates maternity care");
  await svc(IDS.clinicNoEmergency, "emergency", 1, "reported", "OpenStreetMap emergency=no", { available: false });
  await svc(IDS.farHospital, "maternity", 2, "verified", "LaQshya-certified labour room, valid until 2030-01-01.", { validUntil: "2030-01-01" });

  await db.query(`INSERT INTO facility_source_records (facility_id, source_id, source_record_id, raw, match_method)
                  VALUES ($1, 1, 'n1', '{"amenity":"hospital"}', 'primary')`, [IDS.districtHospital]);
  await db.query(`INSERT INTO verification_records (facility_id, source_id, verification_type, status, certified_on, valid_until,
                    source_facility_name, match_status, match_score, raw)
                  VALUES ($1, 2, 'laqshya_labour_room', 'certified', '2027-01-01', '2030-01-01', 'DH Test', 'matched', 0.85, '{}')`,
    [IDS.districtHospital]);

  await db.query(`INSERT INTO places (osm_id, name, name_en, search_name, place_type, population, state_id, district_id, geom) VALUES
    ('n100', 'Testpur Khurd', NULL, 'testpur khurd', 'village', 900, 1, 1, ST_SetSRID(ST_MakePoint(78.01, 20.01), 4326)),
    ('n101', 'Testpur', NULL, 'testpur', 'town', 25000, 1, 1, ST_SetSRID(ST_MakePoint(78.0, 20.0), 4326))`);

  const national = [{
    service: "maternity", mode: "motorised", scope: "confirmed", demand_group: "women_15_49", women: 1000,
    supply_facilities: 3, assessable: true, insufficient_reason: null, share_within_30: 0.5, share_within_60: 0.8,
    share_within_120: 0.95, minutes_median: 30.5,
  }];
  await db.query(`INSERT INTO analysis_runs (code_version, parameters, inputs, is_current) VALUES ('test', '{}', $1, true)`,
    [JSON.stringify({ national, clusters: { coverage_source: "Health Dynamics of India 2024-25, MoHFW" } })]);
  await db.query(`INSERT INTO access_hexes (run_id, h3_index, state_id, district_id, geom) VALUES
    (1, '863c6f2e7ffffff', 1, 1, ST_GeomFromText('POLYGON((77.99 19.99,78.01 19.99,78.01 20.01,77.99 20.01,77.99 19.99))', 4326))`);
  await db.query(`INSERT INTO access_cells (run_id, h3_index, service_code, mode, evidence_scope, women_pop, minutes_median,
                    share_within_30, share_within_60, share_within_120, e2sfca, access_class)
                  VALUES (1, '863c6f2e7ffffff', 'maternity', 'motorised', 'confirmed', 500, 12.5, 0.9, 1, 1, 2.1, 'good')`);
  await db.query(`INSERT INTO district_access (run_id, district_id, service_code, mode, evidence_scope, women_pop, minutes_median,
                    share_within_30, share_within_60, share_within_120, e2sfca_mean, facility_count, access_class, explanation)
                  VALUES (1, 1, 'maternity', 'motorised', 'confirmed', 1000, 30.5, 0.5, 0.8, 0.95, 1.2, 3, 'limited',
                          '{"rule": "test rule"}')`);
  await db.query(`INSERT INTO state_data_coverage (run_id, state_id, category_code, mapped_count, official_count, coverage_ratio)
                  VALUES (1, 1, 'phc', 10, NULL, NULL)`);
  await db.query(
    `INSERT INTO underserved_clusters (run_id, service_code, mode, evidence_scope, label, confidence, women_affected, cell_count,
       minutes_mean, minutes_max, women_unreachable, state_ids, district_ids, geom, centroid, explanation, nearest_facilities)
     VALUES (1, 'maternity', 'motorised', 'confirmed', 'underserved', 'medium', 6000, 12, 75, 95, 0, '{1}', '{1}', $1,
             ST_SetSRID(ST_MakePoint(78.5, 21.0), 4326), '{"label_reason": "test"}', $2)`,
    [square(78.5, 21.0, 0.05), JSON.stringify([{ facility_id: IDS.farHospital, name: "Test Far Hospital", category: "district_hospital",
      evidence_level: "verified", minutes_modelled: 70.2, straight_line_km: 66.1 }])],
  );
}

/** Routing provider for tests: 2 minutes per straight-line km, or always failing. */
export class FakeProvider implements RoutingProvider {
  readonly name = "test router";
  calls = 0;
  constructor(private readonly mode: "ok" | "fail" = "ok") {}
  private minutes(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
    const km = Math.hypot((a.lat - b.lat) * 111, (a.lon - b.lon) * 104);
    return { s: km * 120, m: km * 1300 };
  }
  async table(o: { lat: number; lon: number }, ds: { lat: number; lon: number }[]) {
    this.calls++;
    if (this.mode === "fail") {
      const { RoutingUnavailableError } = await import("../src/routing/types.js");
      throw new RoutingUnavailableError("down");
    }
    return { durations: ds.map((d) => this.minutes(o, d).s), distances: ds.map((d) => this.minutes(o, d).m) };
  }
  async route(o: { lat: number; lon: number }, d: { lat: number; lon: number }) {
    this.calls++;
    if (this.mode === "fail") {
      const { RoutingUnavailableError } = await import("../src/routing/types.js");
      throw new RoutingUnavailableError("down");
    }
    const t = this.minutes(o, d);
    return { durationS: t.s, distanceM: t.m, coordinates: [[o.lon, o.lat], [d.lon, d.lat]] as [number, number][] };
  }
}

export interface TestContext {
  db: Db;
  logs: string[];
  make: (opts?: { provider?: RoutingProvider | null; rate?: number; routingRate?: number }) => ReturnType<typeof createApp>;
}

export function context(): TestContext {
  const db = createPool(testDatabaseUrl());
  const logs: string[] = [];
  const logger = createLogger("info", { write: (s: string) => logs.push(s) });
  return {
    db,
    logs,
    make: (opts = {}) =>
      createApp({
        db,
        travel: new TravelService(opts.provider === undefined ? new FakeProvider() : opts.provider),
        config: {
          CORS_ORIGIN: ["http://localhost:5173"],
          TRUST_PROXY: 0,
          RATE_LIMIT_PER_MIN: opts.rate ?? 10_000,
          ROUTING_RATE_LIMIT_PER_MIN: opts.routingRate ?? 1_000,
        },
        logger,
      }),
  };
}

export { pg };
