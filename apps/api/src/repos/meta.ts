import {
  CATEGORIES,
  EMERGENCY_NUMBERS,
  EVIDENCE,
  SERVICES,
  type DistrictRef,
  type MetaResponse,
  type StateRef,
} from "@careroute/shared";
import type { Db } from "../db.js";

export interface AnalysisRun {
  id: number;
  createdAt: string;
  parameters: unknown;
  inputs: Record<string, unknown>;
}

export async function currentRun(db: Db): Promise<AnalysisRun | null> {
  const { rows } = await db.query<{ id: number; created_at: Date; parameters: unknown; inputs: Record<string, unknown> }>(
    "SELECT id, created_at, parameters, inputs FROM analysis_runs WHERE is_current LIMIT 1",
  );
  const r = rows[0];
  return r ? { id: r.id, createdAt: r.created_at.toISOString(), parameters: r.parameters, inputs: r.inputs } : null;
}

/** The official counts the clusters' data coverage was assessed against, as recorded by the pipeline run. */
function officialCounts(run: AnalysisRun): string | null {
  const clusters = run.inputs.clusters;
  if (typeof clusters !== "object" || clusters === null) return null;
  const source = (clusters as Record<string, unknown>).coverage_source;
  return typeof source === "string" && source.length > 0 ? source : null;
}

export async function getMeta(db: Db): Promise<MetaResponse> {
  const [sources, run, data] = await Promise.all([
    db.query<{
      code: string; name: string; publisher: string; url: string; licence: string; attribution: string;
      notes: string; retrieved_at: Date | null; source_version: string | null;
    }>("SELECT code, name, publisher, url, licence, attribution, notes, retrieved_at, source_version FROM data_sources ORDER BY id"),
    currentRun(db),
    db.query<{ n: number; loaded_at: Date | null }>("SELECT count(*)::int AS n, max(loaded_at) AS loaded_at FROM facilities"),
  ]);
  return {
    services: Object.values(SERVICES).map((s) => ({
      code: s.code, label: s.label, description: s.description, demandGroup: s.demandGroup,
    })),
    categories: Object.values(CATEGORIES).map((c) => ({
      code: c.code, label: c.label, level: c.level, isPublic: c.public, description: c.description,
    })),
    evidenceLevels: Object.values(EVIDENCE).map((e) => ({ code: e.code, label: e.label, description: e.description })),
    emergencyNumbers: EMERGENCY_NUMBERS,
    sources: sources.rows.map((s) => ({
      code: s.code,
      name: s.name,
      publisher: s.publisher,
      url: s.url,
      licence: s.licence,
      attribution: s.attribution,
      notes: s.notes,
      retrievedAt: s.retrieved_at ? s.retrieved_at.toISOString() : null,
      version: s.source_version,
    })),
    analysis: run ? { runId: run.id, createdAt: run.createdAt, officialCounts: officialCounts(run) } : null,
    data: {
      facilitiesLoadedAt: data.rows[0]?.loaded_at ? data.rows[0].loaded_at.toISOString() : null,
      facilityCount: data.rows[0]?.n ?? 0,
    },
  };
}

export async function listStates(db: Db): Promise<StateRef[]> {
  const { rows } = await db.query<{ id: number; name: string; lgd_code: number | null }>(
    "SELECT id, name, lgd_code FROM states ORDER BY name",
  );
  return rows.map((r) => ({ id: r.id, name: r.name, lgdCode: r.lgd_code }));
}

export async function listDistricts(db: Db, stateId?: number): Promise<DistrictRef[]> {
  const { rows } = await db.query<{ id: number; name: string; state_id: number }>(
    `SELECT id, name, state_id FROM districts ${stateId ? "WHERE state_id = $1" : ""} ORDER BY name`,
    stateId ? [stateId] : [],
  );
  return rows.map((r) => ({ id: r.id, name: r.name, stateId: r.state_id }));
}
