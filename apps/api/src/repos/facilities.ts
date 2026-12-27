import type {
  CategoryCode,
  EvidenceLevel,
  FacilitiesQuery,
  FacilityDetail,
  FacilitySummary,
  Ownership,
  Paginated,
  ServiceCode,
  ServiceEvidence,
} from "@careroute/shared";
import type { Db } from "../db.js";

/** Columns for a FacilitySummary; expects aliases f (facilities), s (states), d (districts). */
export const SUMMARY_COLUMNS = `
  f.id, f.name, f.category_code, f.ownership, ST_Y(f.geom) AS lat, ST_X(f.geom) AS lon,
  d.name AS district, s.name AS state, f.completeness,
  COALESCE((SELECT jsonb_object_agg(b.service_code, b.evidence_level)
              FROM facility_service_best b
             WHERE b.facility_id = f.id AND b.evidence_level <> 'unknown'), '{}'::jsonb) AS services`;

export interface SummaryRow {
  id: string;
  name: string;
  category_code: CategoryCode;
  ownership: Ownership;
  lat: number;
  lon: number;
  district: string | null;
  state: string | null;
  completeness: number;
  services: Partial<Record<ServiceCode, EvidenceLevel>>;
}

export const toSummary = (r: SummaryRow): FacilitySummary => ({
  id: r.id,
  name: r.name,
  category: r.category_code,
  ownership: r.ownership,
  lat: r.lat,
  lon: r.lon,
  district: r.district,
  state: r.state,
  services: r.services,
  completeness: r.completeness,
});

/** Lower-case and collapse whitespace, matching the pipeline's name_normalised closely enough for search. */
export const normaliseSearch = (q: string): string =>
  q
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    // The range spans the Indic script blocks (Devanagari to Sinhala), combining vowel signs included on purpose.
    // eslint-disable-next-line no-misleading-character-class
    .replace(/[^a-z0-9\u0900-\u0DFF ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

export async function listFacilities(db: Db, q: FacilitiesQuery): Promise<Paginated<FacilitySummary>> {
  const where: string[] = [];
  const params: unknown[] = [];
  const p = (v: unknown) => {
    params.push(v);
    return `$${params.length}`;
  };
  if (q.bbox) {
    where.push(`f.geom && ST_MakeEnvelope(${p(q.bbox.minLon)}, ${p(q.bbox.minLat)}, ${p(q.bbox.maxLon)}, ${p(q.bbox.maxLat)}, 4326)`);
  }
  if (q.category?.length) where.push(`f.category_code = ANY(${p(q.category)}::text[])`);
  if (q.ownership?.length) where.push(`f.ownership = ANY(${p(q.ownership)}::ownership_type[])`);
  if (q.state) where.push(`f.state_id = ${p(q.state)}`);
  if (q.district) where.push(`f.district_id = ${p(q.district)}`);
  if (q.service) {
    const min = q.minEvidence ?? "expected";
    where.push(`EXISTS (SELECT 1 FROM facility_service_best b WHERE b.facility_id = f.id
                AND b.service_code = ${p(q.service)} AND b.evidence_level >= ${p(min)}::evidence_level)`);
  }
  let order = "f.id";
  let search: string | null = null;
  if (q.q) {
    search = normaliseSearch(q.q);
    if (search.length >= 2) {
      const term = p(search);
      where.push(`f.name_normalised ILIKE '%' || ${p(escapeLike(search))} || '%'`);
      order = `similarity(f.name_normalised, ${term}) DESC, f.id`;
    } else {
      search = null;
    }
  }
  if (q.cursor && !search) where.push(`f.id > ${p(q.cursor)}::uuid`);
  const sql = `
    SELECT ${SUMMARY_COLUMNS}
      FROM facilities f
      LEFT JOIN states s ON s.id = f.state_id
      LEFT JOIN districts d ON d.id = f.district_id
     ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
     ORDER BY ${order}
     LIMIT ${p(q.limit + 1)}`;
  const { rows } = await db.query<SummaryRow>(sql, params);
  const more = rows.length > q.limit;
  const items = rows.slice(0, q.limit).map(toSummary);
  return { items, nextCursor: more && !search ? (items.at(-1)?.id ?? null) : null };
}

interface DetailRow extends SummaryRow {
  system_of_medicine: FacilityDetail["systemOfMedicine"];
  eligibility_note: string | null;
  address: string | null;
  locality: string | null;
  pincode: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  opening_hours: string | null;
  coord_precision_m: number | null;
  quality_flags: string[];
  source_updated_at: Date | null;
  loaded_at: Date;
}

const iso = (d: Date | string | null): string | null =>
  d === null ? null : d instanceof Date ? d.toISOString() : d;
const isoDate = (d: Date | string | null): string | null =>
  d === null ? null : d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10);

export async function getFacility(db: Db, id: string): Promise<FacilityDetail | null> {
  const { rows } = await db.query<DetailRow>(
    `SELECT ${SUMMARY_COLUMNS}, f.system_of_medicine, f.eligibility_note, f.address, f.locality, f.pincode,
            f.phone, f.email, f.website, f.opening_hours, f.coord_precision_m, f.quality_flags,
            f.source_updated_at, f.loaded_at
       FROM facilities f
       LEFT JOIN states s ON s.id = f.state_id
       LEFT JOIN districts d ON d.id = f.district_id
      WHERE f.id = $1`,
    [id],
  );
  const r = rows[0];
  if (!r) return null;

  const [claims, best, verifications, sources] = await Promise.all([
    db.query<{
      service_code: ServiceCode; source: string; evidence_level: Exclude<EvidenceLevel, "unknown">;
      available: boolean; evidence_detail: string; source_date: Date | null; valid_until: Date | null;
    }>(
      `SELECT fs.service_code, ds.name AS source, fs.evidence_level, fs.available, fs.evidence_detail,
              fs.source_date, fs.valid_until
         FROM facility_services fs JOIN data_sources ds ON ds.id = fs.source_id
        WHERE fs.facility_id = $1
        ORDER BY fs.service_code, fs.evidence_level DESC`,
      [id],
    ),
    db.query<{ service_code: ServiceCode; evidence_level: EvidenceLevel; reported_unavailable: boolean }>(
      `SELECT service_code, evidence_level, reported_unavailable FROM facility_service_best WHERE facility_id = $1`,
      [id],
    ),
    db.query<{ verification_type: string; status: string; certified_on: Date | null; valid_until: Date | null; source: string }>(
      `SELECT v.verification_type, v.status, v.certified_on, v.valid_until, ds.name AS source
         FROM verification_records v JOIN data_sources ds ON ds.id = v.source_id
        WHERE v.facility_id = $1 AND v.match_status = 'matched'
        ORDER BY v.valid_until DESC NULLS LAST`,
      [id],
    ),
    db.query<{
      code: string; name: string; licence: string; attribution: string; url: string;
      source_record_id: string; source_updated_at: Date | null;
    }>(
      `SELECT ds.code, ds.name, ds.licence, ds.attribution, ds.url, r.source_record_id, r.source_updated_at
         FROM facility_source_records r JOIN data_sources ds ON ds.id = r.source_id
        WHERE r.facility_id = $1
        ORDER BY r.match_method = 'primary' DESC, r.source_record_id`,
      [id],
    ),
  ]);

  const today = new Date().toISOString().slice(0, 10);
  const serviceEvidence: ServiceEvidence[] = best.rows.map((b) => ({
    service: b.service_code,
    level: b.evidence_level ?? "unknown",
    reportedUnavailable: b.reported_unavailable,
    claims: claims.rows
      .filter((c) => c.service_code === b.service_code)
      .map((c) => ({
        source: c.source,
        level: c.evidence_level,
        available: c.available,
        detail: c.evidence_detail,
        sourceDate: isoDate(c.source_date),
        validUntil: isoDate(c.valid_until),
      })),
  }));

  return {
    ...toSummary(r),
    systemOfMedicine: r.system_of_medicine,
    eligibilityNote: r.eligibility_note,
    address: r.address,
    locality: r.locality,
    pincode: r.pincode,
    phone: r.phone,
    email: r.email,
    website: r.website,
    openingHours: r.opening_hours,
    coordPrecisionM: r.coord_precision_m,
    qualityFlags: r.quality_flags,
    sourceUpdatedAt: iso(r.source_updated_at),
    loadedAt: iso(r.loaded_at) ?? "",
    serviceEvidence,
    verifications: verifications.rows.map((v) => {
      const validUntil = isoDate(v.valid_until);
      return {
        type: v.verification_type,
        status: v.status,
        certifiedOn: isoDate(v.certified_on),
        validUntil,
        current: validUntil !== null && validUntil >= today,
        source: v.source,
      };
    }),
    sources: sources.rows.map((s) => ({
      code: s.code,
      name: s.name,
      licence: s.licence,
      attribution: s.attribution,
      url: s.url,
      recordId: s.source_record_id,
      recordUpdatedAt: iso(s.source_updated_at),
    })),
  };
}
