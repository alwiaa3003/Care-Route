"""Build the canonical facility table from extracted OSM candidates.

Steps: inclusion rules -> normalisation -> coordinate validation and
state/district assignment -> duplicate detection and survivorship -> service
evidence (source-reported + norm-based 'expected') -> stable IDs -> outputs.

Outputs (data/processed):
  facilities.parquet, facility_services.parquet, facility_source_records.parquet,
  duplicate_candidates.parquet, excluded_records.parquet, places.parquet
and data/interim/facilities_summary.json (counts used in the data-quality report).
"""

from __future__ import annotations

import json
import logging
import uuid
from collections import Counter

import geopandas as gpd
import numpy as np
import pandas as pd
from rapidfuzz import fuzz

from .config import INTERIM_DIR, PROCESSED_DIR, ensure_dirs, taxonomy
from .dedupe import find_duplicates
from .normalize import FacilityRecord, apply_state_level_name, inclusion, normalise_name, to_facility
from .validate import basic_coordinate_problem, precision_m, shared_coordinate_keys

log = logging.getLogger(__name__)
NAMESPACE = uuid.UUID("6f1c2b8e-3d0a-4b8e-9a5e-1c2d3e4f5a6b")  # CareRoute facility id namespace


def facility_uuid(source_code: str, source_record_id: str) -> str:
    """Stable id derived from the representative source record, so URLs survive pipeline reruns."""
    return str(uuid.uuid5(NAMESPACE, f"{source_code}:{source_record_id}"))


def _priority(f: FacilityRecord) -> float:
    # Prefer community-mapped positions over the 2019 import (documented +/-200 m), outlines over points,
    # and more complete records.
    return f.completeness() + (0.5 if not f.imported_government_record else 0) + (0.2 if f.osm_type != "node" else 0)


def _merge(records: list[FacilityRecord]) -> tuple[FacilityRecord, list[str]]:
    """Survivorship: the first record is the representative; missing fields are filled from the others."""
    rep = records[0]
    flags: list[str] = []
    for other in records[1:]:
        for attr in ("address", "locality", "pincode", "email", "website", "opening_hours", "eligibility_note"):
            if not getattr(rep, attr) and getattr(other, attr):
                setattr(rep, attr, getattr(other, attr))
        for p in other.phones:
            if p not in rep.phones:
                rep.phones.append(p)
        if rep.ownership == "unknown" and other.ownership != "unknown":
            rep.ownership = other.ownership
        if rep.system_of_medicine == "unknown":
            rep.system_of_medicine = other.system_of_medicine
        if rep.category in ("other", "hospital", "clinic") and other.category not in ("other", "hospital", "clinic"):
            rep.category = other.category
        existing = {(c.service, c.available) for c in rep.claims}
        rep.claims.extend(c for c in other.claims if (c.service, c.available) not in existing)
    if len(records) > 1:
        flags.append("merged_duplicate_records")
    # A positive and a negative claim for the same service from different records: keep both; the
    # database view resolves them (negative wins unless verified).
    return rep, flags


def _expected_claims(category: str, ownership: str) -> list[dict]:
    out = []
    for rule in taxonomy()["normExpectations"]["rules"]:
        if rule["category"] == category and ownership == "public":
            for s in rule["services"]:
                out.append({"service": s, "level": "expected", "available": True, "detail": rule["detail"],
                            "source_code": rule["sourceCode"]})
    return out


def build_facilities() -> dict:
    ensure_dirs()
    raw = pd.read_parquet(INTERIM_DIR / "osm_health_candidates.parquet")
    states = gpd.read_parquet(PROCESSED_DIR / "states.parquet")
    districts = gpd.read_parquet(PROCESSED_DIR / "districts.parquet")
    india = gpd.read_parquet(PROCESSED_DIR / "india.parquet")
    summary: dict = {"osm_candidates": len(raw)}

    # 1. Inclusion and normalisation ------------------------------------------------
    excluded: list[dict] = []
    records: list[FacilityRecord] = []
    for row in raw.itertuples(index=False):
        tags = json.loads(row.tags)
        ok, reason = inclusion(tags)
        problem = basic_coordinate_problem(row.lon, row.lat)
        if not ok or problem:
            excluded.append({"source_record_id": row.source_record_id, "reason": reason if not ok else problem,
                             "name": tags.get("name")})
            continue
        area = getattr(row, "area_m2", None)
        area = None if area is None or (isinstance(area, float) and np.isnan(area)) else float(area)
        records.append(to_facility(row.source_record_id, float(row.lon), float(row.lat), tags,
                                   osm_type=row.osm_type, area_m2=area, timestamp=row.timestamp))
    log.info("included %d of %d candidates", len(records), len(raw))

    # 2. Spatial validation and assignment -------------------------------------------
    pts = gpd.GeoDataFrame({"i": range(len(records))},
                           geometry=gpd.points_from_xy([r.lon for r in records], [r.lat for r in records]), crs=4326)
    inside = gpd.sjoin(pts, india[["geometry"]], how="left", predicate="within")
    inside = inside[~inside.index.duplicated()]
    outside_idx = set(inside.index[inside["index_right"].isna()])
    st = gpd.sjoin(pts, states[["name", "lgd_code", "geometry"]], how="left", predicate="within")
    st = st[~st.index.duplicated()]
    di = districts.reset_index().rename(columns={"index": "district_index", "name": "district_name"})
    dj = gpd.sjoin(pts, di[["district_index", "district_name", "lgd_code", "geometry"]], how="left",
                   predicate="within")
    dj = dj[~dj.index.duplicated()]

    shared = shared_coordinate_keys([(r.lon, r.lat) for r in records])
    relabelled: Counter[str] = Counter()  # facilities given their level from the state's own naming
    kept: list[int] = []
    flags: dict[int, list[str]] = {}
    for i, r in enumerate(records):
        if i in outside_idx:
            excluded.append({"source_record_id": r.source_record_id, "reason": "outside_india_boundary",
                             "name": r.name})
            continue
        f: list[str] = []
        if pd.isna(st.loc[i, "name"]):
            f.append("interstate_disputed_area")
        elif rule := apply_state_level_name(r, st.loc[i, "name"]):
            f.append("level_from_state_name")
            relabelled[rule.state] += 1
        if (round(r.lon, 5), round(r.lat, 5)) in shared:
            f.append("shared_coordinates")
        if r.imported_government_record:
            f.append("imported_position_approximate")
        addr_d = r.tags.get("addr:district")
        if addr_d and isinstance(dj.loc[i, "district_name"], str):
            if fuzz.token_set_ratio(normalise_name(addr_d), normalise_name(dj.loc[i, "district_name"])) < 80:
                f.append("address_district_mismatch")
        if not r.phones and not r.address:
            f.append("no_contact_or_address")
        flags[i] = f
        kept.append(i)
    log.info("%d facilities inside India; %d outside the national boundary", len(kept), len(outside_idx))
    summary["level_from_state_name"] = dict(relabelled)
    log.info("levels from state-specific names: %s", dict(relabelled))

    # 3. Duplicates -------------------------------------------------------------------
    recs = [records[i] for i in kept]
    clusters, decisions = find_duplicates(
        [r.name_normalised for r in recs], [r.category for r in recs],
        np.array([r.lon for r in recs]), np.array([r.lat for r in recs]),
        identifiers=[r.tags.get("ref:nin") or None for r in recs],
        priority=[_priority(r) for r in recs],
    )
    summary["duplicate_pairs"] = Counter(d.decision for d in decisions)
    log.info("dedupe: %d records -> %d facilities; decisions %s", len(recs), len(clusters), summary["duplicate_pairs"])

    fac_rows, svc_rows, src_rows = [], [], []
    rep_of_record: dict[int, str] = {}
    for cluster in clusters:
        members = [recs[k] for k in cluster]
        member_flags = sorted({fl for k in cluster for fl in flags[kept[k]]})
        rep, merge_flags = _merge(members)
        fid = facility_uuid("osm", rep.source_record_id)
        for k in cluster:
            rep_of_record[k] = fid
        ki = kept[cluster[0]]
        all_flags = sorted(set(member_flags + merge_flags))
        if any(not m.imported_government_record for m in members):
            all_flags = [fl for fl in all_flags if fl != "imported_position_approximate"]
        timestamps = [m.timestamp for m in members if m.timestamp]
        fac_rows.append({
            "facility_id": fid, "name": rep.name, "name_normalised": rep.name_normalised, "category": rep.category,
            "ownership": rep.ownership, "system_of_medicine": rep.system_of_medicine,
            "eligibility_note": rep.eligibility_note, "address": rep.address, "locality": rep.locality,
            "pincode": rep.pincode, "phone": "; ".join(rep.phones) or None, "email": rep.email,
            "website": rep.website, "opening_hours": rep.opening_hours,
            "state_name": st.loc[ki, "name"] if isinstance(st.loc[ki, "name"], str) else None,
            "state_lgd": None if pd.isna(st.loc[ki, "lgd_code"]) else int(st.loc[ki, "lgd_code"]),
            "district_name": dj.loc[ki, "district_name"] if isinstance(dj.loc[ki, "district_name"], str) else None,
            "district_index": None if pd.isna(dj.loc[ki, "district_index"]) else int(dj.loc[ki, "district_index"]),
            "lon": rep.lon, "lat": rep.lat,
            "coord_precision_m": precision_m(rep.lon, rep.lat, rep.osm_type, rep.area_m2,
                                             rep.imported_government_record),
            "quality_flags": all_flags, "completeness": rep.completeness(),
            "source_updated_at": max(timestamps) if timestamps else None, "record_count": len(members),
        })
        for c in rep.claims:
            svc_rows.append({"facility_id": fid, "service": c.service, "source_code": "osm", "level": c.level,
                             "available": c.available, "detail": c.detail, "source_date": None, "valid_until": None})
        for e in _expected_claims(rep.category, rep.ownership):
            svc_rows.append({"facility_id": fid, **e, "source_date": "2022-01-01", "valid_until": None})
        for k, m in zip(cluster, members):
            src_rows.append({
                "facility_id": fid, "source_code": "osm", "source_record_id": m.source_record_id,
                "raw": json.dumps(m.tags, ensure_ascii=False, sort_keys=True), "source_updated_at": m.timestamp,
                "match_method": "primary" if k == cluster[0] else "name_distance",
                "match_confidence": 1.0 if k == cluster[0] else None,
            })

    dup_rows = []
    for d in decisions:
        a, b = rep_of_record[d.i], rep_of_record[d.j]
        if a != b and d.decision in ("needs_review", "kept_separate"):
            lo, hi = sorted((a, b))
            dup_rows.append({"facility_a": lo, "facility_b": hi, "name_similarity": d.similarity,
                             "distance_m": d.distance_m, "decision": d.decision, "reason": d.reason})
    for row in src_rows:
        if row["match_method"] == "name_distance":
            row["match_confidence"] = 0.9

    facilities = pd.DataFrame(fac_rows)
    services = pd.DataFrame(svc_rows)
    # Normalise 'source_code' for expected claims, which carry their own source.
    services["source_code"] = services["source_code"].fillna("osm")
    # One row per (facility, service, source), matching the database key. If merged records from the same
    # source disagree, the explicit "not available" statement is kept.
    services = (services.sort_values("available", kind="stable")
                .drop_duplicates(["facility_id", "service", "source_code"], keep="first"))
    dups = pd.DataFrame(dup_rows).drop_duplicates(["facility_a", "facility_b"]) if dup_rows else pd.DataFrame(
        columns=["facility_a", "facility_b", "name_similarity", "distance_m", "decision", "reason"])
    facilities.to_parquet(PROCESSED_DIR / "facilities.parquet", index=False)
    services.to_parquet(PROCESSED_DIR / "facility_services.parquet", index=False)
    pd.DataFrame(src_rows).to_parquet(PROCESSED_DIR / "facility_source_records.parquet", index=False)
    dups.to_parquet(PROCESSED_DIR / "duplicate_candidates.parquet", index=False)
    pd.DataFrame(excluded).to_parquet(PROCESSED_DIR / "excluded_records.parquet", index=False)

    build_places(states, districts)

    summary.update({
        "included_records": len(records),
        "facilities": len(facilities),
        "excluded_by_reason": Counter(e["reason"] for e in excluded),
        "by_category": facilities["category"].value_counts().to_dict(),
        "by_ownership": facilities["ownership"].value_counts().to_dict(),
        "flags": Counter(fl for fls in facilities["quality_flags"] for fl in fls),
        "with_phone": int(facilities["phone"].notna().sum()),
        "with_address": int(facilities["address"].notna().sum()),
        "with_opening_hours": int(facilities["opening_hours"].notna().sum()),
        "service_claims": services.groupby(["service", "level", "available"]).size().rename("n").reset_index()
        .to_dict("records"),
    })
    (INTERIM_DIR / "facilities_summary.json").write_text(json.dumps(summary, indent=2, default=int))
    log.info("facilities: %d; categories %s", len(facilities), summary["by_category"])
    return summary


def build_places(states: gpd.GeoDataFrame, districts: gpd.GeoDataFrame) -> int:
    raw = pd.read_parquet(INTERIM_DIR / "osm_places.parquet")
    rows = []
    for r in raw.itertuples(index=False):
        tags = json.loads(r.tags)
        name = (tags.get("name") or "").strip()
        if not name:
            continue
        name_en = (tags.get("name:en") or "").strip() or None
        search_name = normalise_name(f"{name_en or ''} {name}")
        if not search_name:
            continue  # names with no letters or digits ("---") cannot be searched for
        pop = tags.get("population", "").replace(",", "").strip()
        rows.append({"osm_id": f"n{r.osm_id}", "name": name, "name_en": name_en,
                     "search_name": search_name, "place_type": tags.get("place"),
                     "population": int(pop) if pop.isdigit() else None, "lon": r.lon, "lat": r.lat})
    places = gpd.GeoDataFrame(rows, geometry=gpd.points_from_xy([p["lon"] for p in rows], [p["lat"] for p in rows]),
                              crs=4326)
    di = districts.reset_index().rename(columns={"index": "district_index", "name": "district_name"})
    places = gpd.sjoin(places, di[["district_index", "district_name", "geometry"]], how="inner", predicate="within")
    places = places.drop(columns="index_right")
    places = gpd.sjoin(places, states[["name", "geometry"]].rename(columns={"name": "state_name"}), how="left",
                       predicate="within")
    places = places[~places.index.duplicated()].drop(columns=["index_right", "geometry"])
    pd.DataFrame(places).to_parquet(PROCESSED_DIR / "places.parquet", index=False)
    log.info("places: %d inside Indian districts", len(places))
    return len(places)
