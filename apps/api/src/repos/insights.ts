import {
  CATEGORIES,
  SERVICES,
  thresholdsFor,
  type AccessClass,
  type CategoryCode,
  type CountItem,
  type CoverageRow,
  type DistrictAccessRow,
  type EvidenceScope,
  type InsightsSummary,
  type NationalAccessRow,
  type ServiceCode,
  type StateAccessRow,
  type TravelMode,
} from "@careroute/shared";
import type { Db } from "../db.js";
import { currentRun } from "./meta.js";

const WOMENS_SERVICES: ServiceCode[] = ["gynaecology", "maternity", "obstetrics", "cervical_screening", "breast_health"];

export interface Combo {
  service: ServiceCode;
  mode: TravelMode;
  scope: EvidenceScope;
}

export async function insightsSummary(
  db: Db,
  filters: { state?: number; district?: number; category?: CategoryCode[] },
): Promise<InsightsSummary> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (filters.state) where.push(`f.state_id = $${params.push(filters.state)}`);
  if (filters.district) where.push(`f.district_id = $${params.push(filters.district)}`);
  if (filters.category?.length) where.push(`f.category_code = ANY($${params.push(filters.category)}::text[])`);
  const fw = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const base = `WITH f AS (SELECT f.id, f.category_code, f.ownership, f.phone, f.completeness FROM facilities f ${fw}),
                     best AS (SELECT b.facility_id, b.service_code, b.evidence_level
                                FROM facility_service_best b JOIN f ON f.id = b.facility_id)`;
  const [totals, byCat, byOwn, byService, run] = await Promise.all([
    db.query<{
      total: number; womens: number; verified: number; phone: number; median_completeness: number | null; with_info: number;
    }>(
      `${base}
       SELECT (SELECT count(*)::int FROM f) AS total,
              (SELECT count(DISTINCT facility_id)::int FROM best
                WHERE service_code = ANY($${params.length + 1}::text[]) AND evidence_level >= 'reported') AS womens,
              (SELECT count(DISTINCT facility_id)::int FROM best WHERE evidence_level = 'verified') AS verified,
              (SELECT count(*)::int FROM f WHERE phone IS NOT NULL) AS phone,
              (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY completeness) FROM f) AS median_completeness,
              (SELECT count(DISTINCT facility_id)::int FROM best
                WHERE evidence_level >= 'reported' AND service_code <> 'general_care') AS with_info`,
      [...params, WOMENS_SERVICES],
    ),
    db.query<{ key: CategoryCode; count: number }>(
      `${base} SELECT category_code AS key, count(*)::int AS count FROM f GROUP BY 1 ORDER BY 2 DESC`,
      params,
    ),
    db.query<{ key: string; count: number }>(
      `${base} SELECT ownership::text AS key, count(*)::int AS count FROM f GROUP BY 1 ORDER BY 2 DESC`,
      params,
    ),
    db.query<{ service: ServiceCode; level: string; count: number }>(
      `${base} SELECT service_code AS service, evidence_level::text AS level, count(*)::int AS count
                 FROM best WHERE evidence_level <> 'unknown' GROUP BY 1, 2`,
      params,
    ),
    currentRun(db),
  ]);
  const t = totals.rows[0]!;
  const ownershipLabels: Record<string, string> = {
    public: "Public", private: "Private", charitable: "Charitable / trust", unknown: "Not recorded",
  };
  const byCategory: CountItem[] = byCat.rows.map((r) => ({ key: r.key, label: CATEGORIES[r.key]?.label ?? r.key, count: r.count }));
  const byOwnership: CountItem[] = byOwn.rows.map((r) => ({ key: r.key, label: ownershipLabels[r.key] ?? r.key, count: r.count }));
  const serviceEvidence = Object.values(SERVICES).map((s) => {
    const rows = byService.rows.filter((r) => r.service === s.code);
    const n = (lvl: string) => rows.find((r) => r.level === lvl)?.count ?? 0;
    return { service: s.code, label: s.label, verified: n("verified"), reported: n("reported"), expected: n("expected") };
  });
  return {
    filters: { state: filters.state ?? null, district: filters.district ?? null, category: filters.category ?? null },
    totals: { facilities: t.total, withAnyWomensService: t.womens, withVerifiedService: t.verified, withPhone: t.phone },
    byCategory,
    byOwnership,
    serviceEvidence,
    dataCoverage: {
      medianCompleteness: t.median_completeness ?? 0,
      shareWithServiceInfo: t.total ? t.with_info / t.total : 0,
      note:
        "Completeness is the share of seven details that are recorded: address, phone, opening hours, " +
        "ownership, PIN code, website or email, and at least one specific service. Service information means " +
        "at least one source reports or verifies a service other than general care.",
    },
    analysis: run ? { runId: run.id, createdAt: run.createdAt, parameters: run.parameters } : null,
  };
}

export async function districtAccess(db: Db, c: Combo, stateId?: number): Promise<DistrictAccessRow[]> {
  const run = await currentRun(db);
  if (!run) return [];
  const params: unknown[] = [run.id, c.service, c.mode, c.scope];
  const { rows } = await db.query<{
    district_id: number; district: string; state: string; women_pop: number; minutes_median: number | null;
    share_within_30: number | null; share_within_60: number | null; share_within_120: number | null;
    e2sfca_mean: number | null; facility_count: number; access_class: AccessClass; explanation: Record<string, unknown>;
  }>(
    `SELECT da.district_id, d.name AS district, s.name AS state, da.women_pop, da.minutes_median,
            da.share_within_30, da.share_within_60, da.share_within_120, da.e2sfca_mean, da.facility_count,
            da.access_class, da.explanation
       FROM district_access da
       JOIN districts d ON d.id = da.district_id
       JOIN states s ON s.id = d.state_id
      WHERE da.run_id = $1 AND da.service_code = $2 AND da.mode = $3 AND da.evidence_scope = $4
            ${stateId ? `AND d.state_id = $${params.push(stateId)}` : ""}
      ORDER BY s.name, d.name`,
    params,
  );
  return rows.map((r) => ({
    districtId: r.district_id,
    district: r.district,
    state: r.state,
    womenPop: Math.round(r.women_pop),
    minutesMedian: r.minutes_median,
    shareWithin30: r.share_within_30,
    shareWithin60: r.share_within_60,
    shareWithin120: r.share_within_120,
    e2sfcaPer10k: r.e2sfca_mean,
    facilityCount: r.facility_count,
    accessClass: r.access_class,
    explanation: r.explanation,
  }));
}

export async function stateAccess(db: Db, c: Combo): Promise<StateAccessRow[]> {
  const run = await currentRun(db);
  if (!run) return [];
  const th = thresholdsFor(c.service);
  const good = `share_within_${th.good}`;
  const limited = `share_within_${th.limited}`;
  const { rows } = await db.query<{
    state_id: number; state: string; women: number; good_share: number | null; limited_share: number | null;
    good: number; limited: number; poor: number; no_data: number;
  }>(
    `SELECT s.id AS state_id, s.name AS state, sum(da.women_pop) AS women,
            sum(da.women_pop * da.${good}) FILTER (WHERE da.${good} IS NOT NULL)
              / NULLIF(sum(da.women_pop) FILTER (WHERE da.${good} IS NOT NULL), 0) AS good_share,
            sum(da.women_pop * da.${limited}) FILTER (WHERE da.${limited} IS NOT NULL)
              / NULLIF(sum(da.women_pop) FILTER (WHERE da.${limited} IS NOT NULL), 0) AS limited_share,
            count(*) FILTER (WHERE da.access_class = 'good')::int AS good,
            count(*) FILTER (WHERE da.access_class = 'limited')::int AS limited,
            count(*) FILTER (WHERE da.access_class = 'poor')::int AS poor,
            count(*) FILTER (WHERE da.access_class = 'no_data')::int AS no_data
       FROM district_access da
       JOIN districts d ON d.id = da.district_id
       JOIN states s ON s.id = d.state_id
      WHERE da.run_id = $1 AND da.service_code = $2 AND da.mode = $3 AND da.evidence_scope = $4
      GROUP BY s.id, s.name
      ORDER BY s.name`,
    [run.id, c.service, c.mode, c.scope],
  );
  return rows.map((r) => ({
    stateId: r.state_id,
    state: r.state,
    womenPop: Math.round(r.women),
    shareWithinGood: r.good_share,
    shareWithinLimited: r.limited_share,
    districts: { good: r.good, limited: r.limited, poor: r.poor, no_data: r.no_data },
  }));
}

interface NationalJson {
  service: ServiceCode; mode: TravelMode; scope: EvidenceScope; demand_group: string; women: number;
  supply_facilities: number; assessable?: boolean; insufficient_reason?: string | null;
  share_within_30: number | null; share_within_60: number | null; share_within_120: number | null;
  minutes_median: number | null;
}

export async function nationalAccess(db: Db, filter: Partial<Combo>): Promise<NationalAccessRow[]> {
  const run = await currentRun(db);
  const rows = ((run?.inputs.national as NationalJson[] | undefined) ?? []).filter(
    (r) =>
      (!filter.service || r.service === filter.service) &&
      (!filter.mode || r.mode === filter.mode) &&
      (!filter.scope || r.scope === filter.scope),
  );
  return rows.map((r) => ({
    service: r.service,
    mode: r.mode,
    scope: r.scope,
    demandGroup: r.demand_group,
    women: r.women,
    supplyFacilities: r.supply_facilities,
    assessable: r.assessable ?? true,
    insufficientReason: r.insufficient_reason ?? null,
    shareWithin30: r.share_within_30,
    shareWithin60: r.share_within_60,
    shareWithin120: r.share_within_120,
    minutesMedian: r.minutes_median,
  }));
}

/** H3 hexagons in a bbox as a GeoJSON FeatureCollection string (built in SQL). */
export async function accessGrid(
  db: Db,
  c: Combo,
  bbox: { minLon: number; minLat: number; maxLon: number; maxLat: number },
): Promise<string> {
  const run = await currentRun(db);
  if (!run) return '{"type":"FeatureCollection","features":[]}';
  const { rows } = await db.query<{ fc: string }>(
    `SELECT json_build_object('type', 'FeatureCollection', 'features', COALESCE(json_agg(json_build_object(
              'type', 'Feature', 'geometry', ST_AsGeoJSON(h.geom, 5)::json,
              'properties', json_build_object(
                'h3', c.h3_index, 'women', round(c.women_pop), 'minutesMedian', c.minutes_median,
                'shareWithin30', c.share_within_30, 'shareWithin60', c.share_within_60,
                'shareWithin120', c.share_within_120, 'e2sfcaPer10k', c.e2sfca, 'accessClass', c.access_class))),
            '[]'::json))::text AS fc
       FROM access_hexes h
       JOIN access_cells c ON c.run_id = h.run_id AND c.h3_index = h.h3_index
      WHERE h.run_id = $1 AND h.geom && ST_MakeEnvelope($2, $3, $4, $5, 4326)
        AND c.service_code = $6 AND c.mode = $7 AND c.evidence_scope = $8`,
    [run.id, bbox.minLon, bbox.minLat, bbox.maxLon, bbox.maxLat, c.service, c.mode, c.scope],
  );
  return rows[0]!.fc;
}

/**
 * Underserved/data-gap clusters with their explanations, as GeoJSON points at each cluster's centroid.
 * The footprints are large (hundreds of thousands of vertices nationally), so the map draws them from
 * the /tiles/clusters vector tiles and joins on the shared id.
 */
export async function clusters(db: Db, c: Combo, stateId?: number): Promise<string> {
  const run = await currentRun(db);
  if (!run) return '{"type":"FeatureCollection","features":[]}';
  const params: unknown[] = [run.id, c.service, c.mode, c.scope];
  const { rows } = await db.query<{ fc: string }>(
    `SELECT json_build_object('type', 'FeatureCollection', 'features', COALESCE(json_agg(json_build_object(
              'type', 'Feature', 'id', u.id, 'geometry', ST_AsGeoJSON(u.centroid, 5)::json,
              'properties', json_build_object(
                'id', u.id, 'label', u.label, 'confidence', u.confidence,
                'womenAffected', round(u.women_affected), 'womenUnreachable', round(u.women_unreachable),
                'cellCount', u.cell_count, 'minutesMean', u.minutes_mean, 'minutesMax', u.minutes_max,
                'states', (SELECT COALESCE(json_agg(s.name ORDER BY s.name), '[]'::json)
                             FROM states s WHERE s.id = ANY(u.state_ids)),
                'districts', (SELECT COALESCE(json_agg(d.name ORDER BY d.name), '[]'::json)
                                FROM districts d WHERE d.id = ANY(u.district_ids)),
                'explanation', u.explanation,
                'nearestFacilities', (SELECT COALESCE(json_agg(json_build_object(
                    'facilityId', e->>'facility_id', 'name', e->>'name', 'category', e->>'category',
                    'evidenceLevel', e->>'evidence_level', 'minutesModelled', (e->>'minutes_modelled')::float,
                    'straightLineKm', (e->>'straight_line_km')::float)), '[]'::json)
                  FROM jsonb_array_elements(u.nearest_facilities) e)))
            ORDER BY u.women_affected DESC), '[]'::json))::text AS fc
       FROM underserved_clusters u
      WHERE u.run_id = $1 AND u.service_code = $2 AND u.mode = $3 AND u.evidence_scope = $4
            ${stateId ? `AND $${params.push(stateId)}::smallint = ANY(u.state_ids)` : ""}`,
    params,
  );
  return rows[0]!.fc;
}

export async function coverage(db: Db): Promise<CoverageRow[]> {
  const run = await currentRun(db);
  if (!run) return [];
  const { rows } = await db.query<{
    state_id: number; state: string; category_code: CategoryCode; mapped_count: number;
    official_count: number | null; coverage_ratio: number | null; official_source: string | null;
  }>(
    `SELECT c.state_id, s.name AS state, c.category_code, c.mapped_count, c.official_count, c.coverage_ratio,
            c.official_source
       FROM state_data_coverage c JOIN states s ON s.id = c.state_id
      WHERE c.run_id = $1 ORDER BY s.name, c.category_code`,
    [run.id],
  );
  return rows.map((r) => ({
    stateId: r.state_id,
    state: r.state,
    category: r.category_code,
    mappedCount: r.mapped_count,
    officialCount: r.official_count,
    coverageRatio: r.coverage_ratio,
    officialSource: r.official_source,
  }));
}

const boundaryCache = new Map<string, string>();

/** Simplified Survey of India boundaries as GeoJSON (cached; boundaries only change on a pipeline load). */
export async function boundaries(db: Db, level: "states" | "districts", stateId?: number): Promise<string> {
  const key = `${level}:${stateId ?? "all"}`;
  const hit = boundaryCache.get(key);
  if (hit) return hit;
  const sql =
    level === "states"
      ? `SELECT json_build_object('type', 'FeatureCollection', 'features', COALESCE(json_agg(json_build_object(
            'type', 'Feature', 'id', s.id,
            'geometry', ST_AsGeoJSON(ST_SimplifyPreserveTopology(s.geom, 0.005), 4)::json,
            'properties', json_build_object('id', s.id, 'name', s.name))), '[]'::json))::text AS fc
           FROM states s`
      : `SELECT json_build_object('type', 'FeatureCollection', 'features', COALESCE(json_agg(json_build_object(
            'type', 'Feature', 'id', d.id,
            'geometry', ST_AsGeoJSON(ST_SimplifyPreserveTopology(d.geom, 0.005), 4)::json,
            'properties', json_build_object('id', d.id, 'name', d.name, 'stateId', d.state_id, 'state', s.name))),
            '[]'::json))::text AS fc
           FROM districts d JOIN states s ON s.id = d.state_id
          ${stateId ? "WHERE d.state_id = $1" : ""}`;
  const { rows } = await db.query<{ fc: string }>(sql, level === "districts" && stateId ? [stateId] : []);
  const fc = rows[0]?.fc ?? '{"type":"FeatureCollection","features":[]}';
  boundaryCache.set(key, fc);
  return fc;
}

export function clearBoundaryCache(): void {
  boundaryCache.clear();
}
