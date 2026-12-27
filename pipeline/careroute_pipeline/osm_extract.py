"""Extract candidate health facilities and populated places from the OSM extract.

The India extract has hundreds of millions of nodes, so a full node-location
index would need several GB of RAM. Instead we run a few filtered passes:

1. Tagged nodes, ways and relations (filtered in C++ by key).
2. Member ways of tagged multipolygon relations.
3. Locations of only the nodes referenced by the ways found in passes 1-2.

Extraction is deliberately broad (anything with ``healthcare=*`` or a medical
``amenity``). Which objects count as facilities is decided, and tested, in
``normalize.py``.
"""

from __future__ import annotations

import json
import logging
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import osmium
import pandas as pd
from shapely.geometry import MultiPoint, Polygon

from .config import INTERIM_DIR, RAW_DIR, ensure_dirs

log = logging.getLogger(__name__)

PBF = RAW_DIR / "osm" / "india-latest.osm.pbf"
HEALTH_AMENITIES = {"hospital", "clinic", "doctors", "nursing_home", "health_post"}
PLACE_TYPES = {"city", "town", "village", "suburb", "hamlet"}
# Tags kept from each object (everything else is dropped to keep files small).
KEEP_PREFIXES = (
    "name", "amenity", "healthcare", "health_facility", "emergency", "operator", "addr:", "contact:",
    "phone", "mobile", "email", "website", "opening_hours", "beds", "source", "ref", "official_name",
    "alt_name", "old_name", "short_name", "building", "description", "note", "fixme", "disused", "abandoned",
    "medical_system", "speciality", "population", "place", "is_in", "wikidata",
)


def _keep(tags) -> dict[str, str]:
    out = {}
    for t in tags:
        k = t.k
        if k.startswith(KEEP_PREFIXES):
            out[k] = t.v
    return out


def is_health_candidate(tags: dict[str, str]) -> bool:
    return tags.get("amenity") in HEALTH_AMENITIES or "healthcare" in tags


@dataclass
class _Collected:
    nodes: list[dict] = field(default_factory=list)
    ways: list[dict] = field(default_factory=list)  # tagged ways: id, tags, refs
    relations: list[dict] = field(default_factory=list)  # id, tags, outer way ids
    places: list[dict] = field(default_factory=list)


def _meta(obj) -> dict:
    ts = obj.timestamp
    return {"version": obj.version, "timestamp": ts.isoformat() if ts else None}


def _pass_tagged(pbf: Path) -> _Collected:
    c = _Collected()
    fp = osmium.FileProcessor(str(pbf)).with_filter(osmium.filter.KeyFilter("amenity", "healthcare", "place"))
    for obj in fp:
        tags = {t.k: t.v for t in obj.tags}
        health = is_health_candidate(tags)
        place = obj.is_node() and tags.get("place") in PLACE_TYPES and "name" in tags
        if not (health or place):
            continue
        kept = _keep(obj.tags)
        if obj.is_node():
            loc = obj.location
            if not loc.valid():
                continue
            rec = {"osm_type": "node", "osm_id": obj.id, "lon": loc.lon, "lat": loc.lat, "tags": kept, **_meta(obj)}
            if health:
                c.nodes.append(rec)
            if place:
                c.places.append(rec)
        elif obj.is_way() and health:
            c.ways.append({"id": obj.id, "tags": kept, "refs": [n.ref for n in obj.nodes], **_meta(obj)})
        elif obj.is_relation() and health and tags.get("type") in ("multipolygon", "site", None):
            outer = [m.ref for m in obj.members if m.type == "w" and m.role in ("outer", "")]
            if outer:
                c.relations.append({"id": obj.id, "tags": kept, "outer": outer, **_meta(obj)})
    log.info("pass 1: %d health nodes, %d ways, %d relations, %d places",
             len(c.nodes), len(c.ways), len(c.relations), len(c.places))
    return c


def _pass_member_ways(pbf: Path, way_ids: set[int]) -> dict[int, list[int]]:
    if not way_ids:
        return {}
    refs: dict[int, list[int]] = {}
    fp = osmium.FileProcessor(str(pbf), osmium.osm.WAY).with_filter(osmium.filter.IdFilter(way_ids))
    for w in fp:
        refs[w.id] = [n.ref for n in w.nodes]
    log.info("pass 2: %d/%d relation member ways", len(refs), len(way_ids))
    return refs


def _pass_node_locations(pbf: Path, node_ids: set[int]) -> dict[int, tuple[float, float]]:
    locs: dict[int, tuple[float, float]] = {}
    fp = osmium.FileProcessor(str(pbf), osmium.osm.NODE).with_filter(osmium.filter.IdFilter(node_ids))
    for n in fp:
        if n.location.valid():
            locs[n.id] = (n.location.lon, n.location.lat)
    log.info("pass 3: %d/%d node locations", len(locs), len(node_ids))
    return locs


def representative_point(coords: list[tuple[float, float]], closed: bool) -> tuple[float, float, float | None]:
    """Return (lon, lat, approx_area_m2) for a way or relation outline.

    Uses the polygon centroid when it falls inside the polygon, otherwise a
    point guaranteed to be inside. Open ways fall back to the mean vertex.
    """
    if not coords:
        raise ValueError("no coordinates")
    if closed and len(coords) >= 4:
        poly = Polygon(coords)
        if poly.is_valid and poly.area > 0:
            pt = poly.centroid if poly.contains(poly.centroid) else poly.representative_point()
            lat0 = np.radians(pt.y)
            area_m2 = poly.area * (111_320.0**2) * np.cos(lat0)
            return pt.x, pt.y, float(area_m2)
    mp = MultiPoint(coords)
    pt = mp.centroid
    return pt.x, pt.y, None


def extract(pbf: Path = PBF) -> tuple[Path, Path]:
    ensure_dirs()
    if not pbf.exists():
        raise FileNotFoundError(f"{pbf} not found: run `careroute-pipeline download --only osm` first")
    c = _pass_tagged(pbf)
    member_ways = _pass_member_ways(pbf, {wid for r in c.relations for wid in r["outer"]})
    needed = {ref for w in c.ways for ref in w["refs"]} | {ref for refs in member_ways.values() for ref in refs}
    locs = _pass_node_locations(pbf, needed)

    rows = list(c.nodes)
    for w in c.ways:
        coords = [locs[r] for r in w["refs"] if r in locs]
        if not coords:
            continue
        lon, lat, area = representative_point(coords, closed=w["refs"][0] == w["refs"][-1])
        rows.append({"osm_type": "way", "osm_id": w["id"], "lon": lon, "lat": lat, "area_m2": area,
                     "tags": w["tags"], "version": w["version"], "timestamp": w["timestamp"]})
    for r in c.relations:
        coords = [locs[ref] for wid in r["outer"] for ref in member_ways.get(wid, []) if ref in locs]
        if not coords:
            continue
        hull = MultiPoint(coords).convex_hull
        pt = hull.centroid
        rows.append({"osm_type": "relation", "osm_id": r["id"], "lon": pt.x, "lat": pt.y, "area_m2": None,
                     "tags": r["tags"], "version": r["version"], "timestamp": r["timestamp"]})

    health = pd.DataFrame(rows)
    health["source_record_id"] = health["osm_type"].str[0] + health["osm_id"].astype(str)
    health["tags"] = health["tags"].map(lambda t: json.dumps(t, ensure_ascii=False, sort_keys=True))
    out_health = INTERIM_DIR / "osm_health_candidates.parquet"
    health.to_parquet(out_health, index=False)

    places = pd.DataFrame(c.places)
    places["tags"] = places["tags"].map(lambda t: json.dumps(t, ensure_ascii=False, sort_keys=True))
    out_places = INTERIM_DIR / "osm_places.parquet"
    places.to_parquet(out_places, index=False)
    log.info("wrote %d health candidates -> %s; %d places -> %s", len(health), out_health, len(places), out_places)
    return out_health, out_places
