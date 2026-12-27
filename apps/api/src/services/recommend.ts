/**
 * Facility recommendations without a numeric score.
 *
 * 1. Candidates: the nearest facilities (straight line, within SEARCH_RADIUS_KM) at each evidence level
 *    for the requested service, so that a farther verified option is considered next to a nearer
 *    expected one. AYUSH-only facilities are excluded, and services a source reports as unavailable
 *    are excluded (facility_service_best returns 'unknown' for them).
 * 2. Travel: one road-routing table request; a labelled straight-line estimate if routing fails.
 * 3. Recommended = the Pareto frontier over (evidence strength, travel time): an option is shown as
 *    recommended unless another option is at least as well evidenced and at least as close. Facilities
 *    with restricted eligibility are listed but never put on the frontier.
 * 4. Every option carries plain-language reasons: evidence, travel, trade-offs, missing details.
 */
import {
  EMERGENCY_NUMBERS,
  EVIDENCE,
  SERVICES,
  evidenceRank,
  formatKm,
  formatMinutes,
  type EvidenceLevel,
  type Reason,
  type Recommendation,
  type RecommendationRequest,
  type RecommendationResponse,
  type ServiceCode,
} from "@careroute/shared";
import type { Db } from "../db.js";
import { SUMMARY_COLUMNS, toSummary, type SummaryRow } from "../repos/facilities.js";
import type { TravelService } from "../routing/index.js";

export const SEARCH_RADIUS_KM = 150;
const PER_LEVEL: Record<Exclude<EvidenceLevel, "unknown">, number> = { verified: 6, reported: 10, expected: 10 };
const MAX_OTHERS = 10;

interface CandidateRow extends SummaryRow {
  level: Exclude<EvidenceLevel, "unknown">;
  eligibility_note: string | null;
  phone: string | null;
  opening_hours: string | null;
  coord_precision_m: number | null;
  quality_flags: string[];
  claim_detail: string | null;
  claim_source: string | null;
  valid_until: string | null;
}

async function candidates(db: Db, req: RecommendationRequest): Promise<CandidateRow[]> {
  const out: CandidateRow[] = [];
  for (const level of ["verified", "reported", "expected"] as const) {
    const { rows } = await db.query<CandidateRow>(
      `SELECT ${SUMMARY_COLUMNS}, b.evidence_level AS level, f.eligibility_note, f.phone, f.opening_hours,
              f.coord_precision_m, f.quality_flags, c.evidence_detail AS claim_detail, c.source AS claim_source,
              c.valid_until::text AS valid_until
         FROM facilities f
         JOIN facility_service_best b ON b.facility_id = f.id AND b.service_code = $3 AND b.evidence_level = $4
         LEFT JOIN states s ON s.id = f.state_id
         LEFT JOIN districts d ON d.id = f.district_id
         LEFT JOIN LATERAL (
           SELECT fs.evidence_detail, ds.name AS source, fs.valid_until
             FROM facility_services fs JOIN data_sources ds ON ds.id = fs.source_id
            WHERE fs.facility_id = f.id AND fs.service_code = $3 AND fs.available AND fs.evidence_level = $4
            ORDER BY fs.valid_until DESC NULLS LAST LIMIT 1) c ON true
        WHERE f.system_of_medicine <> 'ayush'
          AND ST_DWithin(f.geom::geography, ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography, $5)
        ORDER BY f.geom <-> ST_SetSRID(ST_MakePoint($1, $2), 4326)
        LIMIT $6`,
      [req.lon, req.lat, req.service, level, SEARCH_RADIUS_KM * 1000, PER_LEVEL[level]],
    );
    out.push(...rows);
  }
  return out;
}

function evidenceReason(c: CandidateRow, service: ServiceCode): Reason {
  const label = SERVICES[service].label.toLowerCase();
  if (c.level === "verified") {
    return { type: "service_evidence", text: `Verified for ${label}: ${c.claim_detail ?? "current certification"}` };
  }
  if (c.level === "reported") {
    return {
      type: "service_evidence",
      text: `Reported (not independently verified): ${c.claim_detail ?? `${c.claim_source ?? "a source"} lists ${label}`}.`,
    };
  }
  return {
    type: "service_evidence",
    text: `Expected, not confirmed: ${c.claim_detail ?? "national norms expect this service at facilities of this type"}. Staff or equipment may be missing; call ahead.`,
  };
}

function travelReason(r: Recommendation, mode: "driving" | "walking"): Reason {
  const t = r.travel;
  const how = mode === "driving" ? "by road" : "on foot";
  if (t.method === "road_route") {
    return { type: "travel", text: `About ${formatMinutes(t.durationMin)} ${how} (${formatKm(t.distanceKm)}); ${formatKm(t.straightLineKm)} in a straight line.` };
  }
  return {
    type: "travel",
    text: `Roughly ${formatMinutes(t.durationMin)} ${how}: an estimate from ${formatKm(t.straightLineKm)} straight-line distance, not a road route.`,
  };
}

function missingReasons(c: CandidateRow): Reason[] {
  const out: Reason[] = [];
  if (!c.phone) out.push({ type: "missing_information", text: "No phone number on record: you may not be able to call ahead." });
  if (!c.opening_hours) out.push({ type: "missing_information", text: "Opening hours are not recorded." });
  if ((c.coord_precision_m ?? 0) >= 200 || c.quality_flags.includes("imported_position_approximate")) {
    out.push({ type: "limitation", text: "The mapped location may be approximate (a few hundred metres)." });
  }
  return out;
}

/** Indices of options not dominated in (evidence rank, travel time). Ties in both keep the first. */
export function paretoFrontier(items: { rank: number; minutes: number }[]): number[] {
  const order = items.map((_, i) => i).sort((a, b) => items[a]!.minutes - items[b]!.minutes || items[b]!.rank - items[a]!.rank);
  const keep: number[] = [];
  let bestRank = -Infinity;
  for (const i of order) {
    if (items[i]!.rank > bestRank) {
      keep.push(i);
      bestRank = items[i]!.rank;
    }
  }
  return keep;
}

export async function recommend(
  db: Db,
  travel: TravelService,
  req: RecommendationRequest,
): Promise<RecommendationResponse> {
  const rows = await candidates(db, req);
  const profile = req.mode;
  const outcome = await travel.many({ lat: req.lat, lon: req.lon }, rows.map((r) => ({ lat: r.lat, lon: r.lon })), profile);

  let options = rows.map((c, i): { c: CandidateRow; rec: Recommendation } => ({
    c,
    rec: {
      facility: toSummary(c),
      evidenceLevel: c.level,
      travel: outcome.estimates[i]!,
      recommended: false,
      reasons: [],
    },
  }));
  if (req.maxMinutes) options = options.filter((o) => (o.rec.travel.durationMin ?? Infinity) <= req.maxMinutes!);

  const eligible = options.filter((o) => !o.c.eligibility_note);
  const frontier = new Set(
    paretoFrontier(eligible.map((o) => ({ rank: evidenceRank(o.c.level), minutes: o.rec.travel.durationMin ?? Infinity }))).map(
      (i) => eligible[i]!,
    ),
  );
  const nearest = [...frontier][0];

  for (const o of options) {
    const r = o.rec;
    r.recommended = frontier.has(o);
    r.reasons.push(evidenceReason(o.c, req.service), travelReason(r, profile));
    if (r.recommended && nearest && o !== nearest) {
      const extra = (r.travel.durationMin ?? 0) - (nearest.rec.travel.durationMin ?? 0);
      r.reasons.push({
        type: "tradeoff",
        text: `About ${formatMinutes(Math.max(extra, 0))} farther than ${nearest.rec.facility.name}, but its ${req.service === "general_care" ? "service" : SERVICES[req.service].label.toLowerCase()} information is stronger (${EVIDENCE[o.c.level].label.toLowerCase()} rather than ${EVIDENCE[nearest.c.level].label.toLowerCase()}).`,
      });
    } else if (r.recommended && o === nearest) {
      r.reasons.push({ type: "tradeoff", text: "The closest option with this level of service information." });
    } else if (!r.recommended && !o.c.eligibility_note) {
      r.reasons.push({ type: "tradeoff", text: "Another option is at least as close and at least as well documented." });
    }
    if (o.c.eligibility_note) r.reasons.push({ type: "eligibility", text: o.c.eligibility_note });
    r.reasons.push(...missingReasons(o.c));
  }

  const byTime = (a: Recommendation, b: Recommendation) => (a.travel.durationMin ?? Infinity) - (b.travel.durationMin ?? Infinity);
  const recommended = options.filter((o) => o.rec.recommended).map((o) => o.rec).sort(byTime);
  const others = options.filter((o) => !o.rec.recommended).map((o) => o.rec).sort(byTime).slice(0, MAX_OTHERS);

  const emergency = req.service === "emergency";
  const notes = [
    "CareRoute helps you find facilities. It does not give medical advice and cannot confirm that a service is available today: call ahead where you can.",
    `Options are ranked by how well their ${SERVICES[req.service].label.toLowerCase()} information is documented and by travel time, not by quality of care.`,
  ];
  if (emergency) {
    notes.unshift(
      `In an emergency, call ${EMERGENCY_NUMBERS.map((n) => `${n.number} (${n.label})`).join(", ")} first.`,
    );
  }
  if (rows.length === 0) {
    notes.push(`No facility with any information about this service was found within ${SEARCH_RADIUS_KM} km. This may be a gap in the data rather than an absence of care.`);
  }
  return {
    service: req.service,
    mode: req.mode,
    routing: { provider: outcome.provider, available: outcome.routed, message: outcome.message },
    recommended,
    others,
    notes,
    emergency,
  };
}
