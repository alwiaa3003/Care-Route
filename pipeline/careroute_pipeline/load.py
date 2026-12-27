"""Load processed pipeline outputs into PostGIS.

A load is a complete refresh of the pipeline-owned tables, done in one transaction:

* reference tables (data sources, facility categories, services) are upserted by code;
* boundary, facility, place, verification and analysis-result tables are emptied and reloaded,
  so the database always reflects exactly one pipeline output.

Facility IDs are stable (UUIDv5 of the primary OSM record), so links to facilities survive
reloads. If anything fails, the transaction rolls back and the previous data stays in place; the
attempt is still recorded in ``pipeline_runs`` with status ``failed``.
"""

from __future__ import annotations

import io
import json
import logging
import os
from datetime import datetime, timezone
from urllib.parse import urlsplit, urlunsplit

import geopandas as gpd
import numpy as np
import pandas as pd
import psycopg
import shapely

from .config import INTERIM_DIR, PROCESSED_DIR, RAW_DIR, REPO_ROOT, taxonomy
from .sources import SOURCES

log = logging.getLogger(__name__)

CODE_VERSION = "careroute-pipeline 0.1.0"
REFRESH_TABLES = (
    "underserved_clusters", "state_data_coverage", "district_access", "access_cells", "access_hexes",
    "duplicate_candidates", "verification_records", "facility_services", "facility_source_records",
    "facilities", "places", "districts", "states",
)


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def database_url(explicit: str | None = None) -> str:
    """DATABASE_URL from the argument, the environment, or the repository's .env file."""
    if explicit:
        return explicit
    if os.environ.get("DATABASE_URL"):
        return os.environ["DATABASE_URL"]
    env = REPO_ROOT / ".env"
    if env.exists():
        for line in env.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line.startswith("DATABASE_URL="):
                return line.split("=", 1)[1].strip().strip('"').strip("'")
    raise RuntimeError("DATABASE_URL is not set (pass --database-url, set the variable, or add it to .env)")


def _safe_target(url: str) -> str:
    """Host/port/database for logs, never the password."""
    p = urlsplit(url)
    return f"{p.hostname}:{p.port or 5432}{p.path}"


def ewkb(geoms) -> np.ndarray:
    """Hex EWKB with SRID 4326, which PostGIS accepts as text input for typed geometry columns."""
    arr = shapely.set_srid(np.asarray(geoms, dtype=object), 4326)
    return shapely.to_wkb(arr, hex=True, include_srid=True)


def pg_array(values) -> str | None:
    if values is None or (isinstance(values, float) and np.isnan(values)):
        return None
    items = list(values)
    for v in items:
        if isinstance(v, str) and any(ch in v for ch in ',{}"\\ '):
            raise ValueError(f"array element needs quoting: {v!r}")
    return "{" + ",".join(str(v) for v in items) + "}"


def copy_df(cur: psycopg.Cursor, table: str, df: pd.DataFrame, chunk: int = 200_000) -> int:
    """COPY a DataFrame (columns named as the table's) in CSV format; NaN/None become NULL."""
    cols = ", ".join(df.columns)
    with cur.copy(f"COPY {table} ({cols}) FROM STDIN WITH (FORMAT csv, NULL '')") as cp:
        for start in range(0, len(df), chunk):
            buf = io.StringIO()
            df.iloc[start:start + chunk].to_csv(buf, header=False, index=False, na_rep="")
            cp.write(buf.getvalue())
    log.info("loaded %s: %d rows", table, len(df))
    return len(df)


def json_text(s: pd.Series) -> pd.Series:
    """Re-serialise JSON text so NaN/Infinity (valid in Python's json, invalid in PostgreSQL) become null."""
    def clean(v):
        if isinstance(v, float) and not np.isfinite(v):
            return None
        if isinstance(v, dict):
            return {k: clean(x) for k, x in v.items()}
        if isinstance(v, list):
            return [clean(x) for x in v]
        return v

    return s.map(lambda x: None if x is None or (isinstance(x, float) and np.isnan(x))
                 else json.dumps(clean(json.loads(x)), allow_nan=False))


def _clip01(s: pd.Series) -> pd.Series:
    return s.clip(lower=0.0, upper=1.0)


def _manifest() -> dict:
    path = RAW_DIR / "manifest.json"
    if not path.exists():
        return {}
    m = json.loads(path.read_text())
    for entry in m.values():
        if entry.get("final_url"):  # drop expiring signed-URL query strings
            p = urlsplit(entry["final_url"])
            entry["final_url"] = urlunsplit((p.scheme, p.netloc, p.path, "", ""))
    return m


def _summary(name: str) -> dict:
    path = INTERIM_DIR / name
    return json.loads(path.read_text()) if path.exists() else {}


# ---------------------------------------------------------------------------
# Reference data
# ---------------------------------------------------------------------------

def upsert_reference(cur: psycopg.Cursor, manifest: dict) -> dict[str, int]:
    by_source: dict[str, list[dict]] = {}
    for entry in manifest.values():
        by_source.setdefault(entry.get("source_code", ""), []).append(entry)
    for code, src in SOURCES.items():
        entries = by_source.get(code, [])
        retrieved = max((e["retrieved_at"] for e in entries if e.get("retrieved_at")), default=None)
        version = max((e["last_modified"] for e in entries if e.get("last_modified")), default=None)
        cur.execute(
            """INSERT INTO data_sources (code, name, publisher, url, licence, licence_url, attribution, notes,
                                         retrieved_at, source_version)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
               ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, publisher = EXCLUDED.publisher,
                 url = EXCLUDED.url, licence = EXCLUDED.licence, licence_url = EXCLUDED.licence_url,
                 attribution = EXCLUDED.attribution, notes = EXCLUDED.notes,
                 retrieved_at = COALESCE(EXCLUDED.retrieved_at, data_sources.retrieved_at),
                 source_version = COALESCE(EXCLUDED.source_version, data_sources.source_version)""",
            (code, src.name, src.publisher, src.url, src.licence, src.licence_url, src.attribution, src.notes,
             retrieved, version))
    tax = taxonomy()
    for i, c in enumerate(tax["categories"]):
        cur.execute(
            """INSERT INTO facility_categories (code, label, level, is_public, description, sort_order)
               VALUES (%s, %s, %s, %s, %s, %s)
               ON CONFLICT (code) DO UPDATE SET label = EXCLUDED.label, level = EXCLUDED.level,
                 is_public = EXCLUDED.is_public, description = EXCLUDED.description,
                 sort_order = EXCLUDED.sort_order""",
            (c["code"], c["label"], c["level"], c.get("public"), c.get("description", ""), i))
    for i, s in enumerate(tax["services"]):
        cur.execute(
            """INSERT INTO services (code, label, description, demand_group, sort_order)
               VALUES (%s, %s, %s, %s, %s)
               ON CONFLICT (code) DO UPDATE SET label = EXCLUDED.label, description = EXCLUDED.description,
                 demand_group = EXCLUDED.demand_group, sort_order = EXCLUDED.sort_order""",
            (s["code"], s["label"], s.get("description", ""), s["demandGroup"], i))
    cur.execute("SELECT code, id FROM data_sources")
    return dict(cur.fetchall())


# ---------------------------------------------------------------------------
# Tables
# ---------------------------------------------------------------------------

def load_boundaries(cur) -> tuple[dict[int, int], np.ndarray]:
    """Return (state LGD code -> states.id, district parquet row -> districts.id)."""
    states = gpd.read_parquet(PROCESSED_DIR / "states.parquet")
    copy_df(cur, "states", pd.DataFrame({
        "lgd_code": states["lgd_code"].astype("Int64"), "name": states["name"], "area_km2": states["area_km2"],
        "geom": ewkb(states.geometry.values)}))
    cur.execute("SELECT lgd_code, id FROM states")
    state_id = {int(k): int(v) for k, v in cur.fetchall() if k is not None}

    districts = gpd.read_parquet(PROCESSED_DIR / "districts.parquet")
    copy_df(cur, "districts", pd.DataFrame({
        "state_id": districts["state_lgd"].map(state_id).astype("Int64"),
        "lgd_code": districts["lgd_code"].astype("Int64"), "name": districts["name"],
        "area_km2": districts["area_km2"], "geom": ewkb(districts.geometry.values)}))
    cur.execute("SELECT state_id, name, id FROM districts")
    ids = {(int(s), n): int(i) for s, n, i in cur.fetchall()}
    district_id = np.array([ids[(state_id[int(s)], n)] for s, n in zip(districts["state_lgd"], districts["name"])])
    return state_id, district_id


def load_facilities(cur, source_id: dict[str, int], state_id: dict[int, int], district_id: np.ndarray,
                    run_id: int) -> None:
    f = pd.read_parquet(PROCESSED_DIR / "facilities.parquet")
    pts = shapely.points(f["lon"].to_numpy(), f["lat"].to_numpy())
    copy_df(cur, "facilities", pd.DataFrame({
        "id": f["facility_id"], "name": f["name"], "name_normalised": f["name_normalised"],
        "category_code": f["category"], "ownership": f["ownership"], "system_of_medicine": f["system_of_medicine"],
        "eligibility_note": f["eligibility_note"], "address": f["address"], "locality": f["locality"],
        "pincode": f["pincode"], "phone": f["phone"], "email": f["email"], "website": f["website"],
        "opening_hours": f["opening_hours"],
        "state_id": f["state_lgd"].map(state_id).astype("Int64"),
        "district_id": pd.array([None if pd.isna(d) else int(district_id[int(d)]) for d in f["district_index"]],
                                dtype="Int64"),
        "geom": ewkb(pts), "coord_precision_m": f["coord_precision_m"].astype("Int64"),
        "quality_flags": f["quality_flags"].map(lambda v: pg_array(v) if v is not None else "{}"),
        "completeness": f["completeness"], "primary_source_id": source_id["osm"],
        "source_updated_at": f["source_updated_at"], "pipeline_run_id": run_id,
    }))

    r = pd.read_parquet(PROCESSED_DIR / "facility_source_records.parquet")
    copy_df(cur, "facility_source_records", pd.DataFrame({
        "facility_id": r["facility_id"], "source_id": r["source_code"].map(source_id),
        "source_record_id": r["source_record_id"], "raw": json_text(r["raw"]), "source_updated_at": r["source_updated_at"],
        "match_method": r["match_method"], "match_confidence": r["match_confidence"], "pipeline_run_id": run_id,
    }))

    s = pd.read_parquet(PROCESSED_DIR / "facility_services.parquet")
    s = s.rename(columns={"source_code": "source"})
    lq_path = PROCESSED_DIR / "laqshya_claims.parquet"
    if lq_path.exists():
        lq = pd.read_parquet(lq_path).assign(source="laqshya")
        # One row per (facility, service, source): keep the strongest, then the latest certificate.
        rank = {e["code"]: e["rank"] for e in taxonomy()["evidenceLevels"]}
        lq = (lq.assign(_r=lq["level"].map(rank)).sort_values(["_r", "valid_until", "source_date"],
                                                                ascending=False, na_position="last")
              .drop_duplicates(["facility_id", "service", "source"]).drop(columns="_r"))
        s = pd.concat([s, lq], ignore_index=True)
    copy_df(cur, "facility_services", pd.DataFrame({
        "facility_id": s["facility_id"], "service_code": s["service"], "source_id": s["source"].map(source_id),
        "evidence_level": s["level"], "available": s["available"], "evidence_detail": s["detail"],
        "source_date": s["source_date"], "valid_until": s["valid_until"],
    }))

    v = pd.read_parquet(PROCESSED_DIR / "verification_records.parquet")
    copy_df(cur, "verification_records", pd.DataFrame({
        "facility_id": v["facility_id"], "source_id": source_id["laqshya"],
        "verification_type": v["verification_type"], "status": v["status"], "certified_on": v["certified_on"],
        "valid_until": v["valid_until"], "source_facility_name": v["source_facility_name"],
        "source_facility_type": v["source_facility_type"], "source_state": v["source_state"],
        "source_district": v["source_district"], "match_status": v["match_status"],
        "match_score": _clip01(v["match_score"]), "match_notes": v["match_notes"], "raw": json_text(v["raw"]),
    }))

    d = pd.read_parquet(PROCESSED_DIR / "duplicate_candidates.parquet")
    a, b = d[["facility_a", "facility_b"]].min(axis=1), d[["facility_a", "facility_b"]].max(axis=1)
    copy_df(cur, "duplicate_candidates", pd.DataFrame({
        "facility_a": a, "facility_b": b, "name_similarity": d["name_similarity"], "distance_m": d["distance_m"],
        "decision": d["decision"], "reason": d["reason"]}).drop_duplicates(["facility_a", "facility_b"]))


def load_places(cur, state_by_name: dict[str, int], district_id: np.ndarray) -> None:
    p = pd.read_parquet(PROCESSED_DIR / "places.parquet")
    p = p[p["search_name"].fillna("").str.strip() != ""]
    copy_df(cur, "places", pd.DataFrame({
        "osm_id": p["osm_id"], "name": p["name"], "name_en": p["name_en"], "search_name": p["search_name"],
        "place_type": p["place_type"], "population": p["population"].round().astype("Int64"),
        "state_id": p["state_name"].map(state_by_name).astype("Int64"),
        "district_id": pd.array([None if pd.isna(x) else int(district_id[int(x)]) for x in p["district_index"]],
                                dtype="Int64"),
        "geom": ewkb(shapely.points(p["lon"].to_numpy(), p["lat"].to_numpy())),
    }).drop_duplicates("osm_id"))


def load_analysis(cur, state_id: dict[int, int], district_id: np.ndarray) -> int | None:
    acc = _summary("accessibility_summary.json")
    if not (PROCESSED_DIR / "access_cells.parquet").exists():
        log.warning("no accessibility outputs found; analysis tables left empty")
        return None
    clusters_summary = _summary("clusters_summary.json")
    cur.execute("UPDATE analysis_runs SET is_current = false WHERE is_current")
    cur.execute(
        """INSERT INTO analysis_runs (code_version, parameters, inputs, notes, is_current)
           VALUES (%s, %s, %s, %s, true) RETURNING id""",
        (CODE_VERSION, json.dumps(acc.get("parameters", {})),
         json.dumps({**acc.get("inputs", {}), "national": acc.get("national", []),
                     "clusters": {k: clusters_summary.get(k) for k in ("clusters", "by_label", "coverage_assessed",
                                                                       "coverage_source")}}),
         "Accessibility, E2SFCA and underserved clusters computed by the CareRoute pipeline."))
    run_id = cur.fetchone()[0]

    def did(series):
        return pd.array([None if pd.isna(x) else int(district_id[int(x)]) for x in series], dtype="Int64")

    hexes = gpd.read_parquet(PROCESSED_DIR / "access_hexes.parquet")
    copy_df(cur, "access_hexes", pd.DataFrame({
        "run_id": run_id, "h3_index": hexes["h3_index"],
        "state_id": hexes["state_lgd"].map(lambda x: None if pd.isna(x) else state_id.get(int(x))).astype("Int64"),
        "district_id": did(hexes["district_index"]), "geom": ewkb(hexes.geometry.values)}))

    cells = pd.read_parquet(PROCESSED_DIR / "access_cells.parquet")
    copy_df(cur, "access_cells", pd.DataFrame({
        "run_id": run_id, "h3_index": cells["h3_index"], "service_code": cells["service"], "mode": cells["mode"],
        "evidence_scope": cells["scope"], "women_pop": cells["women_pop"].astype("float32"),
        "minutes_median": cells["minutes_median"].round(1),
        "share_within_30": _clip01(cells["share_within_30"]).round(4),
        "share_within_60": _clip01(cells["share_within_60"]).round(4),
        "share_within_120": _clip01(cells["share_within_120"]).round(4),
        "e2sfca": cells["e2sfca"].clip(lower=0).round(4), "access_class": cells["access_class"]}))

    da = pd.read_parquet(PROCESSED_DIR / "district_access.parquet")
    copy_df(cur, "district_access", pd.DataFrame({
        "run_id": run_id, "district_id": did(da["district_index"]), "service_code": da["service"],
        "mode": da["mode"], "evidence_scope": da["scope"], "women_pop": da["women_pop"],
        "minutes_median": da["minutes_median"].round(1),
        "share_within_30": _clip01(da["share_within_30"]).round(4),
        "share_within_60": _clip01(da["share_within_60"]).round(4),
        "share_within_120": _clip01(da["share_within_120"]).round(4),
        "e2sfca_mean": da["e2sfca"].clip(lower=0).round(4), "facility_count": da["facility_count"],
        "access_class": da["access_class"], "explanation": json_text(da["explanation"])}))

    cov_path = PROCESSED_DIR / "state_data_coverage.parquet"
    if cov_path.exists():
        cov = pd.read_parquet(cov_path)
        copy_df(cur, "state_data_coverage", pd.DataFrame({
            "run_id": run_id, "state_id": cov["state_lgd"].map(state_id).astype("Int64"),
            "category_code": cov["category"], "mapped_count": cov["mapped_count"],
            "official_count": cov["official_count"], "official_source": cov["official_source"],
            "coverage_ratio": cov["coverage_ratio"]}).dropna(subset=["state_id"]))

    cl_path = PROCESSED_DIR / "underserved_clusters.parquet"
    if cl_path.exists():
        cl = gpd.read_parquet(cl_path)
        if len(cl):
            copy_df(cur, "underserved_clusters", pd.DataFrame({
                "run_id": run_id, "service_code": cl["service"], "mode": cl["mode"], "evidence_scope": cl["scope"],
                "label": cl["label"], "confidence": cl["confidence"], "women_affected": cl["women_affected"],
                "cell_count": cl["cell_count"], "minutes_mean": cl["minutes_mean"].round(1),
                "minutes_max": cl["minutes_max"].round(1), "women_unreachable": cl["women_unreachable"],
                "state_ids": cl["state_lgds"].map(lambda xs: pg_array([state_id[int(x)] for x in xs
                                                                       if int(x) in state_id])),
                "district_ids": cl["district_indices"].map(lambda xs: pg_array([int(district_id[int(x)])
                                                                                for x in xs])),
                "geom": ewkb(cl.geometry.values),
                "centroid": ewkb(shapely.points(cl["centroid_lon"].to_numpy(), cl["centroid_lat"].to_numpy())),
                "explanation": json_text(cl["explanation"]), "nearest_facilities": json_text(cl["nearest_facilities"])}))
    return run_id


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------

def load_all(database_url_arg: str | None = None) -> dict:
    url = database_url(database_url_arg)
    manifest = _manifest()
    log.info("loading into %s", _safe_target(url))
    with psycopg.connect(url, autocommit=True) as conn:
        run_id = conn.execute(
            "INSERT INTO pipeline_runs (code_version, input_manifest) VALUES (%s, %s) RETURNING id",
            (CODE_VERSION, json.dumps(manifest))).fetchone()[0]
        summary: dict = {}
        try:
            with conn.transaction(), conn.cursor() as cur:
                source_id = upsert_reference(cur, manifest)
                cur.execute(f"TRUNCATE {', '.join(REFRESH_TABLES)} RESTART IDENTITY")
                state_id, district_id = load_boundaries(cur)
                cur.execute("SELECT name, id FROM states")
                state_by_name = dict(cur.fetchall())
                load_facilities(cur, source_id, state_id, district_id, run_id)
                load_places(cur, state_by_name, district_id)
                analysis_run = load_analysis(cur, state_id, district_id)
                for table in ("facilities", "facility_services", "places", "access_cells", "district_access",
                              "underserved_clusters", "verification_records"):
                    cur.execute(f"SELECT count(*) FROM {table}")
                    summary[table] = cur.fetchone()[0]
                summary["analysis_run_id"] = analysis_run
        except Exception:
            conn.execute("UPDATE pipeline_runs SET status = 'failed', finished_at = now() WHERE id = %s", (run_id,))
            raise
        conn.execute(
            "UPDATE pipeline_runs SET status = 'succeeded', finished_at = now(), summary = %s WHERE id = %s",
            (json.dumps({**summary, "facilities_summary": _summary("facilities_summary.json"),
                         "laqshya_summary": _summary("laqshya_summary.json"),
                         "loaded_at": datetime.now(timezone.utc).isoformat(timespec="seconds")}), run_id))
        for table in ("facilities", "facility_services", "places", "access_cells", "access_hexes", "district_access"):
            conn.execute(f"ANALYZE {table}")
    log.info("load complete: %s", summary)
    return summary
