import {
  accessGridQuerySchema,
  facilitiesQuerySchema,
  insightsQuerySchema,
  placesQuerySchema,
  recommendationRequestSchema,
  routeCompareSchema,
  routeQuerySchema,
  serviceCode,
  travelMode,
  evidenceScope,
  type RouteResponse,
} from "@careroute/shared";
import { Router, type RequestHandler, type Response } from "express";
import { z } from "zod";
import type { Db } from "../db.js";
import { HttpError, notFound } from "../errors.js";
import { getFacility, listFacilities } from "../repos/facilities.js";
import {
  accessGrid,
  boundaries,
  clusters,
  coverage,
  districtAccess,
  insightsSummary,
  nationalAccess,
  stateAccess,
} from "../repos/insights.js";
import { getMeta, listDistricts, listStates } from "../repos/meta.js";
import { searchPlaces } from "../repos/places.js";
import { ESTIMATE_MESSAGE, RoutingUnavailableError, straightLineEstimate, type TravelService } from "../routing/index.js";
import { recommend } from "../services/recommend.js";

const uuid = z.string().uuid();
const optionalId = z.coerce.number().int().positive().optional();
const comboSchema = z.object({
  service: serviceCode.default("maternity"),
  mode: travelMode.default("motorised"),
  scope: evidenceScope.default("confirmed"),
  state: optionalId,
});
/** Largest bbox (in square degrees) served as hexagons; larger views use the district layer. */
export const MAX_GRID_BBOX_DEG2 = 36;

const cache = (res: Response, seconds: number) => res.set("Cache-Control", `public, max-age=${seconds}`);
const noStore: RequestHandler = (_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
};
const sendJsonText = (res: Response, text: string) => res.type("application/json").send(text);

async function facilityPoint(db: Db, id: string): Promise<{ id: string; name: string; lat: number; lon: number }> {
  const { rows } = await db.query<{ id: string; name: string; lat: number; lon: number }>(
    "SELECT id, name, ST_Y(geom) AS lat, ST_X(geom) AS lon FROM facilities WHERE id = $1",
    [id],
  );
  if (!rows[0]) throw notFound("Facility");
  return rows[0];
}

export function apiRouter(db: Db, travel: TravelService, routingLimiter: RequestHandler): Router {
  const r = Router();

  r.get("/health", async (_req, res) => {
    let database = "ok";
    try {
      await db.query("SELECT 1");
    } catch {
      database = "unavailable";
    }
    res.set("Cache-Control", "no-store");
    res.status(database === "ok" ? 200 : 503).json({ status: database === "ok" ? "ok" : "degraded", database, routing: travel.providerName });
  });

  // ---- Reference data -----------------------------------------------------------------------------
  r.get("/meta", async (_req, res) => {
    cache(res, 600).json(await getMeta(db));
  });
  r.get("/meta/states", async (_req, res) => {
    cache(res, 3600).json(await listStates(db));
  });
  r.get("/meta/districts", async (req, res) => {
    const { state } = z.object({ state: optionalId }).parse(req.query);
    cache(res, 3600).json(await listDistricts(db, state));
  });
  r.get("/boundaries/states", async (_req, res) => {
    cache(res, 86_400);
    sendJsonText(res, await boundaries(db, "states"));
  });
  r.get("/boundaries/districts", async (req, res) => {
    const { state } = z.object({ state: optionalId }).parse(req.query);
    cache(res, 86_400);
    sendJsonText(res, await boundaries(db, "districts", state));
  });

  // ---- Facilities and places ---------------------------------------------------------------------
  r.get("/facilities", async (req, res) => {
    const q = facilitiesQuerySchema.parse(req.query);
    cache(res, 300).json(await listFacilities(db, q));
  });
  r.get("/facilities/:id", async (req, res) => {
    const id = uuid.safeParse(req.params.id);
    if (!id.success) throw notFound("Facility");
    const f = await getFacility(db, id.data);
    if (!f) throw notFound("Facility");
    cache(res, 300).json(f);
  });
  r.get("/places", async (req, res) => {
    const q = placesQuerySchema.parse(req.query);
    cache(res, 3600).json(await searchPlaces(db, q.q, q.limit));
  });

  // ---- Recommendations and routing (user location only ever in POST bodies) ----------------------
  r.post("/recommendations", routingLimiter, noStore, async (req, res) => {
    const body = recommendationRequestSchema.parse(req.body);
    res.json(await recommend(db, travel, body));
  });

  r.post("/routes", routingLimiter, noStore, async (req, res) => {
    const body = routeQuerySchema.parse(req.body);
    const f = await facilityPoint(db, body.facilityId);
    const origin = { lat: body.fromLat, lon: body.fromLon };
    const estimate = (message: string): RouteResponse => ({
      facilityId: f.id,
      mode: body.mode,
      travel: straightLineEstimate(origin, f, body.mode),
      geometry: null,
      provider: travel.providerName,
      message,
    });
    if (!travel.provider) {
      res.json(estimate(ESTIMATE_MESSAGE));
      return;
    }
    try {
      const route = await travel.provider.route(origin, f, body.mode);
      if (!route) {
        res.json(estimate("No road route was found between these points. The figure shown is a straight-line estimate."));
        return;
      }
      const straight = straightLineEstimate(origin, f, body.mode).straightLineKm;
      res.json({
        facilityId: f.id,
        mode: body.mode,
        travel: {
          method: "road_route",
          distanceKm: Math.round(route.distanceM / 100) / 10,
          durationMin: Math.round(route.durationS / 6) / 10,
          straightLineKm: straight,
        },
        geometry: { type: "LineString", coordinates: route.coordinates },
        provider: travel.providerName,
        message: null,
      } satisfies RouteResponse);
    } catch (err) {
      if (err instanceof RoutingUnavailableError) {
        res.json(estimate(ESTIMATE_MESSAGE));
        return;
      }
      throw err;
    }
  });

  r.post("/routes/compare", routingLimiter, noStore, async (req, res) => {
    const body = routeCompareSchema.parse(req.body);
    const ids = [...new Set(body.facilityIds)];
    const points = await Promise.all(ids.map((id) => facilityPoint(db, id)));
    const outcome = await travel.many({ lat: body.fromLat, lon: body.fromLon }, points, body.mode);
    res.json(
      points.map(
        (p, i): RouteResponse => ({
          facilityId: p.id,
          mode: body.mode,
          travel: outcome.estimates[i]!,
          geometry: null,
          provider: outcome.provider,
          message: outcome.message,
        }),
      ),
    );
  });

  // ---- Insights ----------------------------------------------------------------------------------
  r.get("/insights/summary", async (req, res) => {
    const q = insightsQuerySchema.parse(req.query);
    cache(res, 300).json(await insightsSummary(db, { state: q.state, district: q.district, category: q.category }));
  });
  r.get("/insights/national", async (req, res) => {
    const q = z
      .object({ service: serviceCode.optional(), mode: travelMode.optional(), scope: evidenceScope.optional() })
      .parse(req.query);
    cache(res, 300).json(await nationalAccess(db, q));
  });
  r.get("/insights/states", async (req, res) => {
    const q = comboSchema.parse(req.query);
    cache(res, 300).json(await stateAccess(db, q));
  });
  r.get("/insights/districts", async (req, res) => {
    const q = comboSchema.parse(req.query);
    cache(res, 300).json(await districtAccess(db, q, q.state));
  });
  r.get("/insights/access-grid", async (req, res) => {
    const q = accessGridQuerySchema.parse(req.query);
    const area = (q.bbox.maxLon - q.bbox.minLon) * (q.bbox.maxLat - q.bbox.minLat);
    if (area > MAX_GRID_BBOX_DEG2) {
      throw new HttpError(400, "bbox_too_large", "Zoom in to see the hexagon grid; use the district view for larger areas.");
    }
    cache(res, 300);
    sendJsonText(res, await accessGrid(db, q, q.bbox));
  });
  r.get("/insights/clusters", async (req, res) => {
    const q = comboSchema.parse(req.query);
    cache(res, 300);
    sendJsonText(res, await clusters(db, q, q.state));
  });
  r.get("/insights/coverage", async (_req, res) => {
    cache(res, 600).json(await coverage(db));
  });

  return r;
}
