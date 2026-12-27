import type { Place } from "@careroute/shared";
import type { Db } from "../db.js";
import { normaliseSearch } from "./facilities.js";

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Place-name search (OpenStreetMap places), larger settlements first. */
export async function searchPlaces(db: Db, q: string, limit: number): Promise<Place[]> {
  const term = normaliseSearch(q);
  if (term.length < 2) return [];
  const { rows } = await db.query<{
    id: number; name: string; name_en: string | null; place_type: string; district: string | null;
    state: string | null; lat: number; lon: number;
  }>(
    `SELECT p.id, p.name, p.name_en, p.place_type, d.name AS district, s.name AS state,
            ST_Y(p.geom) AS lat, ST_X(p.geom) AS lon
       FROM places p
       LEFT JOIN districts d ON d.id = p.district_id
       LEFT JOIN states s ON s.id = p.state_id
      WHERE p.search_name ILIKE '%' || $2 || '%'
      ORDER BY (p.search_name ILIKE $2 || '%') DESC,
               CASE p.place_type WHEN 'city' THEN 0 WHEN 'town' THEN 1 WHEN 'suburb' THEN 2
                                 WHEN 'village' THEN 3 ELSE 4 END,
               similarity(p.search_name, $1) DESC,
               p.population DESC NULLS LAST
      LIMIT $3`,
    [term, escapeLike(term), limit],
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    nameEn: r.name_en,
    type: r.place_type,
    district: r.district,
    state: r.state,
    lat: r.lat,
    lon: r.lon,
  }));
}
