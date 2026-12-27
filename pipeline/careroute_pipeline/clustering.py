"""Underserved-area detection with population-weighted DBSCAN.

For each service, travel mode and evidence scope:

1. Candidate cells are populated 1 km cells (at least ``minCellWomen`` women of the relevant age
   group) whose modelled travel time to the nearest supply facility exceeds the service's
   "limited" threshold (60 minutes by default, 120 for emergency care and obstetrics).
2. DBSCAN groups candidate cells, weighting each by its women: a core cell needs at least
   ``minWomen`` women within ``epsKm``. Isolated poorly served cells are not reported as areas.
3. Each cluster is labelled, never on facility counts alone:
   * ``data_gap`` (service evidence): in the ``confirmed`` scope, if most of the cluster's women
     are within the threshold of facilities that national norms expect to offer the service, the
     problem is missing service information rather than missing facilities.
   * ``data_gap`` (facility mapping): if the official count shows that fewer than half of the
     relevant public facilities in the cluster's states are mapped.
   * ``underserved`` otherwise. Confidence depends on mapping coverage and on whether the cluster
     persists when norm-expected services are included.

Clusters are computed for motorised travel only. On foot, most rural areas are beyond the thresholds
for every service except general care (for example only about 20% of women aged 15-49 live within
an hour's walk of a facility with confirmed maternity care), so walking "clusters" would trace most
of rural India rather than pick out distinct areas. Walking access is reported in the hexagon and
district results instead.
"""

from __future__ import annotations

import json
import logging
import math
import time

import geopandas as gpd
import numpy as np
import pandas as pd
from pyproj import Transformer
from rasterio.features import shapes
from shapely.geometry import MultiPolygon, Polygon, shape
from shapely.ops import unary_union
from skimage.graph import MCP_Geometric
from sklearn.cluster import DBSCAN

from .accessibility import (
    ACCESS_DIR,
    MODES,
    SCOPES,
    _ranks,
    analysis_facilities,
    best_evidence,
    facility_cells,
    thresholds_for,
)
from .config import PROCESSED_DIR, taxonomy
from .coverage import SERVICE_COVERAGE_CATEGORIES, official_edition, service_coverage, state_coverage
from .grid import Grid, interim, read_raster

log = logging.getLogger(__name__)

MAX_POINTS = 300_000          # above this, candidate cells are pooled into blocks before DBSCAN
CLUSTER_MODES = ("motorised",)
# Labelling thresholds, shared with the web app through the taxonomy (analysis.clusters).
_LABEL_PARAMS = taxonomy()["analysis"]["clusters"]
EVIDENCE_GAP_SHARE = float(_LABEL_PARAMS["evidenceGapShare"])  # share of women reachable if expected services count
MAPPING_GAP_COVERAGE = float(_LABEL_PARAMS["mappingGapCoverage"])
HIGH_COVERAGE = float(_LABEL_PARAMS["highConfidenceCoverage"])


def _haversine_km(lon1, lat1, lon2, lat2):
    lon1, lat1, lon2, lat2 = map(np.radians, (lon1, lat1, lon2, lat2))
    a = np.sin((lat2 - lat1) / 2) ** 2 + np.cos(lat1) * np.cos(lat2) * np.sin((lon2 - lon1) / 2) ** 2
    return 6371.0088 * 2 * np.arcsin(np.sqrt(a))


def weighted_dbscan(x: np.ndarray, y: np.ndarray, w: np.ndarray, eps_m: float, min_weight: float,
                    cell_m: float) -> np.ndarray:
    """DBSCAN labels (-1 = noise). Very large inputs are pooled into blocks of cells first."""
    n = len(x)
    if n == 0:
        return np.empty(0, dtype=int)
    factor = 1
    while n / (factor * factor) > MAX_POINTS and factor < 5:
        factor += 1
    if factor == 1:
        return DBSCAN(eps=eps_m, min_samples=int(math.ceil(min_weight))).fit(np.column_stack([x, y]), sample_weight=w).labels_
    # Pool into factor x factor blocks; labels are propagated back to the member cells.
    bx = np.floor(x / (cell_m * factor)).astype(np.int64)
    by = np.floor(y / (cell_m * factor)).astype(np.int64)
    keys, inv = np.unique(bx * 1_000_000 + by, return_inverse=True)
    bw = np.bincount(inv, weights=w)
    cx = np.bincount(inv, weights=x * w) / np.where(bw > 0, bw, 1)
    cy = np.bincount(inv, weights=y * w) / np.where(bw > 0, bw, 1)
    labels = DBSCAN(eps=eps_m, min_samples=int(math.ceil(min_weight))).fit(np.column_stack([cx, cy]), sample_weight=bw).labels_
    log.info("DBSCAN on %d blocks of %dx%d cells (from %d cells)", len(keys), factor, factor, n)
    return labels[inv]


def label_cluster(scope: str, share_if_expected: float | None, coverage: float | None,
                  coverage_source: str = "Health Dynamics of India, MoHFW") -> tuple[str, str, str, str]:
    """Return (label, confidence, label_reason, confidence_reason). ``coverage_source`` names the official counts."""
    if scope == "confirmed" and share_if_expected is not None and share_if_expected >= EVIDENCE_GAP_SHARE:
        return ("data_gap", "medium",
                f"{share_if_expected:.0%} of these women live within the threshold of facilities that national "
                "norms expect to offer this service, but no source confirms the service there. This is mainly a "
                "gap in service information, not necessarily in care.",
                "Based on national norms for public facilities; actual services may differ.")
    if coverage is not None and coverage < MAPPING_GAP_COVERAGE:
        return ("data_gap", "medium",
                f"Only {coverage:.0%} of the relevant public facilities in this area's state(s) are mapped, "
                "according to official counts. Facilities may exist but be missing from the map.",
                f"Compared with state-level official facility counts ({coverage_source}).")
    persists = scope == "including_expected" or (share_if_expected is not None and share_if_expected < EVIDENCE_GAP_SHARE)
    reason = ("Modelled travel time to the nearest facility offering this service exceeds the threshold for "
              "the women in this area" + (", even when services expected from national norms are included."
                                          if persists and scope == "confirmed" else "."))
    if coverage is None:
        conf = "medium" if persists else "low"
        conf_reason = ("Data coverage could not be assessed: official facility counts were not available "
                       "to this analysis, so missing map data cannot be ruled out.")
    elif coverage >= HIGH_COVERAGE and persists:
        conf, conf_reason = "high", f"{coverage:.0%} of the relevant public facilities in the state(s) are mapped."
    else:
        conf, conf_reason = "medium", f"{coverage:.0%} of the relevant public facilities in the state(s) are mapped."
    return "underserved", conf, reason, conf_reason


def build_clusters() -> dict:
    tax = taxonomy()
    params = tax["analysis"]["clusters"]
    eps_m = float(params["epsKm"]) * 1000.0
    groups = [g["code"] for g in tax["demandGroups"]]
    service_group = {s["code"]: groups.index(s["demandGroup"]) for s in tax["services"]}
    service_label = {s["code"]: s["label"] for s in tax["services"]}
    grid = Grid.load()
    to_wgs = Transformer.from_crs(grid.crs, 4326, always_xy=True)

    rc = np.load(ACCESS_DIR / "cell_rowcol.npy")
    crow, ccol = rc[0].astype(np.int64), rc[1].astype(np.int64)
    pop = np.load(ACCESS_DIR / "pop_compact.npy")
    cell_district = np.load(ACCESS_DIR / "cell_district.npy").astype(np.int64)
    xs, ys = grid.cell_centres(crow, ccol)
    districts = pd.read_parquet(PROCESSED_DIR / "districts.parquet", columns=["name", "state_lgd"])
    district_state = districts["state_lgd"].to_numpy()
    cell_state = np.where(cell_district >= 0, district_state[np.clip(cell_district, 0, None)], -1)

    cov = state_coverage()
    cov.to_parquet(PROCESSED_DIR / "state_data_coverage.parquet", index=False)
    edition = official_edition()
    coverage_source = f"Health Dynamics of India {edition}, MoHFW" if edition else "Health Dynamics of India, MoHFW"

    mask = read_raster(interim("mask_india.tif")) == 1
    friction = {}
    for m in MODES:
        f = read_raster(interim(f"friction_{m}.tif")).astype("float64")
        f[~mask | ~np.isfinite(f)] = np.inf
        friction[m] = f
    passable = np.isfinite(friction["motorised"]) & np.isfinite(friction["walking"])

    fac = analysis_facilities()
    names = pd.read_parquet(PROCESSED_DIR / "facilities.parquet", columns=["facility_id", "name"])
    fac = fac.merge(names, on="facility_id", how="left")
    frow, fcol, fok = facility_cells(fac, grid, passable)
    ev = best_evidence()
    ranks = _ranks()
    rank_level = {v: k for k, v in ranks.items()}

    national = json.loads(interim("accessibility_summary.json").read_text())["national"]
    assessable = {(n["service"], n["mode"], n["scope"]): n.get("assessable", True) for n in national}

    records = []
    skipped = []
    t_start = time.time()
    for service in [s["code"] for s in tax["services"]]:
        g = service_group[service]
        women = pop[g].astype("float64")
        T = float(thresholds_for(service)["limited"])
        svc_cov = service_coverage(cov, service)
        e = ev[(ev["service"] == service) & ~ev["negated"]].set_index("facility_id")["pos_rank"]
        fac_rank = fac["facility_id"].map(e).fillna(0).astype(int).to_numpy()
        usable = fok & fac["analysis_excluded"].isna().to_numpy()
        for mode in CLUSTER_MODES:
            tt_expected = np.load(ACCESS_DIR / f"tt_{service}_{mode}_including_expected.npy")
            pending = []  # (scope, tt, cluster cell indices, geometry, centroid)
            for scope in SCOPES:
                if not assessable.get((service, mode, scope), True):
                    skipped.append({"service": service, "mode": mode, "scope": scope,
                                    "reason": "too few facilities with information to assess access"})
                    log.info("%s/%s/%s: skipped (insufficient supply information)", service, mode, scope)
                    continue
                tt = np.load(ACCESS_DIR / f"tt_{service}_{mode}_{scope}.npy")
                cand = np.flatnonzero((tt > T) & (women >= params["minCellWomen"]))
                t0 = time.time()
                labels = weighted_dbscan(xs[cand], ys[cand], women[cand], eps_m, float(params["minWomen"]),
                                         grid.cell_m)
                n_clusters = int(labels.max()) + 1 if labels.size else 0
                log.info("%s/%s/%s: %d candidate cells (%.1fM women) -> %d clusters (%.1fs)", service, mode, scope,
                         len(cand), women[cand].sum() / 1e6, n_clusters, time.time() - t0)
                if n_clusters == 0:
                    continue
                geoms = _cluster_geometries(grid, crow[cand], ccol[cand], labels, n_clusters)
                order = np.argsort(labels, kind="stable")
                bounds = np.searchsorted(labels[order], np.arange(n_clusters + 1))
                for k in range(n_clusters):
                    idx = cand[order[bounds[k]:bounds[k + 1]]]
                    pending.append((scope, tt, idx, geoms[k], _centroid(idx, women, xs, ys, to_wgs)))
            if not pending:
                continue
            t0 = time.time()
            centre_cells = [(int(crow[c["cell"]]), int(ccol[c["cell"]])) for *_, c in pending]
            nearest = _nearest_by_level(centre_cells, [(c["lon"], c["lat"]) for *_, c in pending], friction[mode],
                                        fac, frow, fcol, usable, fac_rank, ranks, rank_level)
            log.info("%s/%s: nearest facilities for %d clusters (%.1fs)", service, mode, len(pending), time.time() - t0)
            for (scope, tt, idx, geom, centre), near in zip(pending, nearest):
                records.append(_cluster_record(
                    service, mode, scope, idx, geom, centre, near, women, tt, tt_expected, T, cell_state,
                    cell_district, svc_cov, groups[g], service_label[service], params, coverage_source))
    out = gpd.GeoDataFrame(pd.DataFrame(records), geometry="geometry", crs=4326) if records else \
        gpd.GeoDataFrame({"geometry": []}, geometry="geometry", crs=4326)
    out.to_parquet(PROCESSED_DIR / "underserved_clusters.parquet", index=False)
    summary = {
        "clusters": len(out),
        "by_label": out["label"].value_counts().to_dict() if len(out) else {},
        "by_combo": (out.groupby(["service", "mode", "scope", "label"]).size().rename("n").reset_index()
                     .to_dict("records") if len(out) else []),
        "coverage_assessed": bool(cov["official_count"].notna().any()),
        "coverage_source": coverage_source if edition else None,
        "skipped": skipped,
        "parameters": params,
        "seconds": round(time.time() - t_start),
    }
    interim("clusters_summary.json").write_text(json.dumps(summary, indent=2, default=str))
    log.info("clusters: %d (%s)", len(out), summary["by_label"])
    return summary


# Display outline of a cluster: the union of its 1 km cells is a staircase with many one-cell holes, which
# is slow to draw and visually noisy. Closing by OUTLINE_CLOSE_M bridges single-cell gaps, holes under
# OUTLINE_MIN_HOLE_M2 are filled, and the result is simplified. All figures come from the cells, not this.
OUTLINE_CLOSE_M = 600.0
OUTLINE_MIN_HOLE_M2 = 4e6
OUTLINE_SIMPLIFY_M = 400.0


def display_outline(cells) -> MultiPolygon:
    """Smoothed outline (in the input CRS, metres) of a union of grid-cell polygons."""
    closed = cells.buffer(OUTLINE_CLOSE_M, quad_segs=2).buffer(-OUTLINE_CLOSE_M, quad_segs=2)
    polys = []
    for poly in getattr(closed, "geoms", [closed]):
        if poly.is_empty:
            continue
        holes = [r for r in poly.interiors if Polygon(r).area >= OUTLINE_MIN_HOLE_M2]
        polys.append(Polygon(poly.exterior, holes).simplify(OUTLINE_SIMPLIFY_M, preserve_topology=True))
    out = unary_union(polys) if polys else cells
    return out if isinstance(out, MultiPolygon) else MultiPolygon([out])


def _cluster_geometries(grid: Grid, rows, cols, labels, n_clusters) -> list[MultiPolygon]:
    raster = np.zeros(grid.shape, dtype="int32")
    raster[rows, cols] = labels + 1  # noise (-1) becomes 0 = background
    parts: list[list] = [[] for _ in range(n_clusters)]
    for geom, value in shapes(raster, mask=raster > 0, transform=grid.transform, connectivity=8):
        parts[int(value) - 1].append(shape(geom))
    gs = gpd.GeoSeries([display_outline(unary_union(ps)) for ps in parts], crs=grid.crs).to_crs(4326)
    return [g if isinstance(g, MultiPolygon) else MultiPolygon([g]) for g in gs]


def _centroid(idx, women, xs, ys, to_wgs) -> dict:
    w = women[idx]
    total = float(w.sum())
    cx = float((xs[idx] * w).sum() / total)
    cy = float((ys[idx] * w).sum() / total)
    lon, lat = to_wgs.transform(cx, cy)
    # The cluster cell nearest the weighted centroid (the centroid itself may fall outside the cluster).
    cell = int(idx[np.argmin((xs[idx] - cx) ** 2 + (ys[idx] - cy) ** 2)])
    return {"lon": float(lon), "lat": float(lat), "cell": cell}


def _cluster_record(service, mode, scope, idx, geom, centre, nearest, women, tt, tt_expected, T, cell_state,
                    cell_district, svc_cov, group, service_label, params, coverage_source) -> dict:
    w = women[idx]
    total = float(w.sum())
    t = tt[idx]
    finite = np.isfinite(t)
    unreachable = float(w[~finite].sum())
    minutes_mean = float((t[finite] * w[finite]).sum() / w[finite].sum()) if finite.any() and w[finite].sum() > 0 \
        else None
    minutes_max = float(t[finite].max()) if finite.any() else None
    share_if_expected = None
    if scope == "confirmed":
        share_if_expected = float(w[tt_expected[idx] <= T].sum() / total) if total > 0 else 0.0

    states = cell_state[idx]
    st_w = pd.Series(w).groupby(states).sum()
    st_w = st_w[st_w.index >= 0]
    known = {s: svc_cov.get(int(s), float("nan")) for s in st_w.index}
    known_w = sum(st_w[s] for s, v in known.items() if not math.isnan(v))
    coverage = None
    if known_w > 0.5 * st_w.sum():
        coverage = float(sum(st_w[s] * v for s, v in known.items() if not math.isnan(v)) / known_w)
    label, confidence, label_reason, conf_reason = label_cluster(scope, share_if_expected, coverage, coverage_source)

    districts_in = sorted({int(d) for d in cell_district[idx] if d >= 0})
    scope_text = "confirmed services only" if scope == "confirmed" else "including services expected from national norms"
    explanation = {
        "service": service, "mode": mode, "evidence_scope": scope, "demand_group": group,
        "rule": (f"Populated 1 km cells where the modelled {mode} travel time to the nearest facility offering "
                 f"{service_label.lower()} ({scope_text}) exceeds {T:.0f} minutes, grouped by population-weighted "
                 f"DBSCAN (a core cell has at least {params['minWomen']:,} women within {params['epsKm']} km)."),
        "threshold_minutes": T,
        "women": round(total),
        "women_unreachable_over_land": round(unreachable),
        "share_within_threshold_if_expected_included": None if share_if_expected is None
        else round(share_if_expected, 4),
        "data_coverage": {
            "status": "assessed" if coverage is not None else "not_assessed",
            "ratio": None if coverage is None else round(coverage, 3),
            "facility_levels": list(SERVICE_COVERAGE_CATEGORIES[service]),
        },
        "label_reason": label_reason,
        "confidence_reason": conf_reason,
        "caveats": [
            "Travel times are modelled estimates from the Malaria Atlas Project 2020 friction surface.",
            "Population figures are WorldPop 2020 modelled estimates, not census counts.",
            "The outline drawn on the map is smoothed for display; all figures come from the 1 km cells.",
        ],
    }
    return {
        "service": service, "mode": mode, "scope": scope, "label": label, "confidence": confidence,
        "women_affected": total, "cell_count": int(len(idx)), "minutes_mean": minutes_mean,
        "minutes_max": minutes_max, "women_unreachable": unreachable,
        "state_lgds": sorted({int(s) for s in states if s >= 0}), "district_indices": districts_in,
        "centroid_lon": centre["lon"], "centroid_lat": centre["lat"], "explanation": json.dumps(explanation),
        "nearest_facilities": json.dumps(nearest), "geometry": geom,
    }


def _nearest_by_level(cells, lonlats, friction, fac, frow, fcol, usable, fac_rank, ranks, rank_level) -> list[list[dict]]:
    """Nearest supply facility at each evidence level for each cell, by modelled travel time.

    One national cost-distance run per evidence level; the traceback from each cell ends at the
    facility cell it was reached from.
    """
    out: list[list[dict]] = [[] for _ in cells]
    for level in ("verified", "reported", "expected"):
        sel = np.flatnonzero(usable & (fac_rank == ranks[level]))
        if sel.size == 0:
            continue
        cell_fac: dict[tuple[int, int], int] = {}
        for j in sel:
            cell_fac.setdefault((int(frow[j]), int(fcol[j])), int(j))
        mcp = MCP_Geometric(friction, fully_connected=True)
        cost, _ = mcp.find_costs(list(cell_fac))
        for i, (r, c) in enumerate(cells):
            minutes = cost[r, c]
            if not np.isfinite(minutes):
                continue
            start = tuple(int(v) for v in mcp.traceback((r, c))[0])
            j = cell_fac.get(start)
            if j is None:
                continue
            row = fac.iloc[j]
            lon, lat = lonlats[i]
            out[i].append({
                "facility_id": row["facility_id"], "name": row["name"], "category": row["category"],
                "evidence_level": rank_level[int(fac_rank[j])], "minutes_modelled": round(float(minutes), 1),
                "straight_line_km": round(float(_haversine_km(lon, lat, row["lon"], row["lat"])), 1),
            })
        del mcp, cost
    return out
