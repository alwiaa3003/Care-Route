import { CATEGORY_CODES, evidenceScope, serviceCode, travelMode } from "@careroute/shared";
import { Router, type Request } from "express";
import { z } from "zod";
import type { Db } from "../db.js";
import { HttpError } from "../errors.js";

/** Below this zoom, facilities are aggregated into grid clusters instead of individual points. */
export const DETAIL_MIN_ZOOM = 9;
/** Hexagons (~36 km² each) are only served from this zoom (a z5 tile is ~600 KB); coarser views use districts. */
export const ACCESS_MIN_ZOOM = 6;
const MAX_ZOOM = 16;
const WORLD_M = 40_075_016.685_578_5;
const EXTENT = 4096;

const facilityTileQuery = z.object({
  service: serviceCode.optional(),
  minEvidence: z.enum(["verified", "reported", "expected"]).optional(),
  category: z
    .string()
    .transform((s) => s.split(",").map((v) => v.trim()).filter(Boolean))
    .pipe(z.array(z.enum(CATEGORY_CODES)).max(CATEGORY_CODES.length))
    .optional(),
});

const comboTileQuery = z.object({
  service: serviceCode.default("maternity"),
  mode: travelMode.default("motorised"),
  scope: evidenceScope.default("confirmed"),
});

/** Small in-memory LRU for rendered tiles (they contain only public, aggregate data). */
class TileCache {
  private map = new Map<string, Buffer>();
  private bytes = 0;
  constructor(private readonly maxBytes: number) {}
  get(key: string): Buffer | undefined {
    const v = this.map.get(key);
    if (v) {
      this.map.delete(key);
      this.map.set(key, v);
    }
    return v;
  }
  set(key: string, v: Buffer): void {
    this.map.set(key, v);
    this.bytes += v.length;
    while (this.bytes > this.maxBytes) {
      const [k, old] = this.map.entries().next().value as [string, Buffer];
      this.map.delete(k);
      this.bytes -= old.length;
    }
  }
  clear(): void {
    this.map.clear();
    this.bytes = 0;
  }
}

export const tileCache = new TileCache(64 * 1024 * 1024);

interface TileCoord {
  z: number;
  x: number;
  y: number;
}

function parseTile(req: Request, minZoom = 0): TileCoord {
  const z = Number(req.params.z);
  const x = Number(req.params.x);
  const y = Number(req.params.y);
  const n = 2 ** z;
  if (![z, x, y].every(Number.isInteger) || z < 0 || z > MAX_ZOOM || x < 0 || y < 0 || x >= n || y >= n) {
    throw new HttpError(400, "invalid_tile", "Tile coordinates are out of range.");
  }
  if (z < minZoom) {
    throw new HttpError(400, "zoom_too_low", `This layer is only available from zoom ${minZoom}.`);
  }
  return { z, x, y };
}

/** Tile envelope in Web Mercator and in WGS84 (for index-assisted filtering), for SQL params $1..$3. */
const BOUNDS = `(SELECT ST_TileEnvelope($1, $2, $3) AS env, ST_Transform(ST_TileEnvelope($1, $2, $3), 4326) AS env4326) b`;

async function renderTile(db: Db, key: string, sql: string, params: unknown[]): Promise<Buffer> {
  let tile = tileCache.get(key);
  if (!tile) {
    const { rows } = await db.query<{ mvt: Buffer | null }>(sql, params);
    tile = rows[0]?.mvt ?? Buffer.alloc(0);
    tileCache.set(key, tile);
  }
  return tile;
}

function sendTile(res: import("express").Response, tile: Buffer): void {
  res.set("Content-Type", "application/vnd.mapbox-vector-tile");
  res.set("Cache-Control", "public, max-age=3600");
  res.send(tile);
}

/** Vector tile routes; mounted at /api/v1/tiles. */
export function tilesRouter(db: Db): Router {
  const r = Router();

  r.get("/facilities/:z/:x/:y.mvt", async (req, res) => {
    const { z, x, y } = parseTile(req);
    const q = facilityTileQuery.parse(req.query);
    const key = `f/${z}/${x}/${y}?${q.service ?? ""}&${q.minEvidence ?? ""}&${(q.category ?? []).join(",")}`;
    const params: unknown[] = [z, x, y];
    const where: string[] = ["f.geom && b.env4326"];
    let evidenceJoin = "";
    let evidenceExpr = "'unknown'";
    if (q.service) {
      evidenceJoin = `LEFT JOIN facility_service_best be ON be.facility_id = f.id AND be.service_code = $${params.push(q.service)}`;
      evidenceExpr = "COALESCE(be.evidence_level::text, 'unknown')";
      if (q.minEvidence) where.push(`be.evidence_level >= $${params.push(q.minEvidence)}::evidence_level`);
    }
    if (q.category?.length) where.push(`f.category_code = ANY($${params.push(q.category)}::text[])`);
    let sql: string;
    if (z >= DETAIL_MIN_ZOOM) {
      sql = `SELECT ST_AsMVT(t, 'facilities', ${EXTENT}, 'geom') AS mvt FROM (
               SELECT ST_AsMVTGeom(ST_Transform(f.geom, 3857), b.env, ${EXTENT}, 64, true) AS geom,
                      f.id::text AS id, f.name, f.category_code AS category, f.ownership::text AS ownership,
                      ${evidenceExpr} AS evidence
                 FROM facilities f CROSS JOIN ${BOUNDS} ${evidenceJoin}
                WHERE ${where.join(" AND ")}) t`;
    } else {
      // About 28 groups across a tile: dense enough to show the pattern, sparse enough to read.
      const cell = WORLD_M / 2 ** z / 28;
      sql = `SELECT ST_AsMVT(t, 'facility_clusters', ${EXTENT}, 'geom') AS mvt FROM (
               SELECT ST_AsMVTGeom(ST_Centroid(ST_Collect(p.g)), (SELECT ST_TileEnvelope($1, $2, $3)), ${EXTENT}, 64, true) AS geom,
                      count(*)::int AS count, max(p.rank)::int AS best_rank
                 FROM (SELECT ST_Transform(f.geom, 3857) AS g,
                              CASE ${evidenceExpr} WHEN 'verified' THEN 3 WHEN 'reported' THEN 2
                                                   WHEN 'expected' THEN 1 ELSE 0 END AS rank
                         FROM facilities f CROSS JOIN ${BOUNDS} ${evidenceJoin}
                        WHERE ${where.join(" AND ")}) p
                GROUP BY ST_SnapToGrid(p.g, ${cell.toFixed(3)})) t`;
    }
    sendTile(res, await renderTile(db, key, sql, params));
  });

  // Cluster footprints for the current analysis run; properties are joined client-side by id from
  // /insights/clusters, so the tile carries only what styling needs.
  r.get("/clusters/:z/:x/:y.mvt", async (req, res) => {
    const { z, x, y } = parseTile(req);
    const q = comboTileQuery.parse(req.query);
    // One tile unit, in degrees. Simplifying before reprojection is ~200x faster than after it.
    const tolerance = (360 / 2 ** z / EXTENT).toFixed(7);
    const sql = `SELECT ST_AsMVT(t, 'clusters', ${EXTENT}, 'geom', 'id') AS mvt FROM (
                   SELECT * FROM (
                     SELECT ST_AsMVTGeom(ST_Transform(ST_Simplify(u.geom, ${tolerance}), 3857), b.env, ${EXTENT}, 16, true) AS geom,
                            u.id, u.label, u.confidence, round(u.women_affected)::int AS women
                       FROM underserved_clusters u
                       JOIN analysis_runs ar ON ar.id = u.run_id AND ar.is_current
                      CROSS JOIN ${BOUNDS}
                      WHERE u.geom && b.env4326 AND u.service_code = $4 AND u.mode = $5 AND u.evidence_scope = $6) g
                    WHERE g.geom IS NOT NULL) t`;
    const key = `c/${z}/${x}/${y}?${q.service}&${q.mode}&${q.scope}`;
    sendTile(res, await renderTile(db, key, sql, [z, x, y, q.service, q.mode, q.scope]));
  });

  // H3 resolution-6 accessibility hexagons for the current analysis run.
  r.get("/access/:z/:x/:y.mvt", async (req, res) => {
    const { z, x, y } = parseTile(req, ACCESS_MIN_ZOOM);
    const q = comboTileQuery.parse(req.query);
    const sql = `SELECT ST_AsMVT(t, 'access', ${EXTENT}, 'geom') AS mvt FROM (
                   SELECT ST_AsMVTGeom(ST_Transform(h.geom, 3857), b.env, ${EXTENT}, 16, true) AS geom,
                          h.h3_index AS h3, round(c.women_pop)::int AS women,
                          round(c.minutes_median::numeric, 1)::float AS minutes_median,
                          c.share_within_30, c.share_within_60, c.share_within_120,
                          c.e2sfca AS e2sfca_per_10k, c.access_class::text AS access_class
                     FROM access_hexes h
                     JOIN analysis_runs ar ON ar.id = h.run_id AND ar.is_current
                     JOIN access_cells c ON c.run_id = h.run_id AND c.h3_index = h.h3_index
                    CROSS JOIN ${BOUNDS}
                    WHERE h.geom && b.env4326 AND c.service_code = $4 AND c.mode = $5 AND c.evidence_scope = $6) t`;
    const key = `a/${z}/${x}/${y}?${q.service}&${q.mode}&${q.scope}`;
    sendTile(res, await renderTile(db, key, sql, [z, x, y, q.service, q.mode, q.scope]));
  });

  return r;
}
