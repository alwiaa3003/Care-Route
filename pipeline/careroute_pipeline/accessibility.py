"""Travel-time accessibility for every service, travel mode and evidence scope.

Method (documented in docs/methodology.md):

1. Supply. A facility supplies a service in scope ``confirmed`` when its best evidence is
   ``reported`` or ``verified``, and in scope ``including_expected`` when it is at least
   ``expected`` (national norms for public facilities). A negative report (for example OSM
   ``emergency=no``) removes the facility unless a verified positive exists, mirroring the
   ``facility_service_best`` view. Facilities with restricted eligibility (armed forces, ESIC,
   railway, CGHS, police) and AYUSH-only facilities are kept on the map but left out of the
   analysis supply, because most women cannot use them for these services.
2. Travel time. Cost-distance over the Malaria Atlas Project 2020 friction surface on the 1 km
   analysis grid (EPSG:7755): a multi-source Dijkstra from every supply facility
   (``skimage.graph.MCP_Geometric``, 8-connected). Travel is confined to India's outline.
3. Availability. Enhanced two-step floating catchment area (E2SFCA, Luo & Qi 2009) with a
   60-minute catchment and step weights 1.0 / 0.68 / 0.22. Facility capacity (beds, staff) is not
   known, so every facility counts as one unit of supply: the index is "travel-time-weighted
   facilities per 10,000 women", a measure of competition for facilities, not of capacity.
4. Aggregation. Population-weighted to H3 resolution-6 hexagons and to districts, using the
   female population group relevant to each service (taxonomy ``demandGroup``).
"""

from __future__ import annotations

import json
import logging
import math
import os
import time
import warnings
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime, timezone

import geopandas as gpd
import h3
import numpy as np
import pandas as pd
from pyproj import Transformer
from scipy.ndimage import distance_transform_edt
from shapely.geometry import Polygon
from skimage.graph import MCP_Geometric

from .config import INTERIM_DIR, PROCESSED_DIR, ensure_dirs, taxonomy
from .grid import Grid, interim, read_raster

log = logging.getLogger(__name__)

MODES = ("motorised", "walking")
SCOPES = ("confirmed", "including_expected")
ACCESS_DIR = INTERIM_DIR / "access"
MAX_SNAP_CELLS = 2  # a facility in an impassable cell (coast, border) is moved at most 2 km
SHARE_MINUTES = (30, 60, 120)
# With fewer supply facilities than this nationally, a (service, scope) is not assessed: "poor access" would
# then mostly mean "no information" (e.g. no source confirms cervical screening anywhere).
MIN_SUPPLY_FACILITIES = 100
INSUFFICIENT_REASON = ("Too few facilities have {scope} information for this service ({n} nationally) to assess "
                       "access. Missing information is not the same as missing care.")


def _ranks() -> dict[str, int]:
    return {e["code"]: int(e["rank"]) for e in taxonomy()["evidenceLevels"]}


def thresholds_for(service: str) -> dict:
    t = taxonomy()["analysis"]["thresholds"]
    return t.get(service, t["default"])


def classify(share_good: np.ndarray, share_limited: np.ndarray, women: np.ndarray) -> np.ndarray:
    """District/hex access class from population shares (taxonomy analysis.districtClass)."""
    rule = taxonomy()["analysis"]["districtClass"]
    out = np.where(share_good >= rule["goodShareWithinGood"], "good",
                   np.where(share_limited < rule["poorShareWithinLimitedBelow"], "poor", "limited"))
    return np.where(women > 0, out, "no_data").astype(object)


# ---------------------------------------------------------------------------
# Supply
# ---------------------------------------------------------------------------

def best_evidence() -> pd.DataFrame:
    """One row per (facility, service): strongest positive evidence rank and whether a negative report applies."""
    ranks = _ranks()
    cols = ["facility_id", "service", "level", "available"]
    s = pd.read_parquet(PROCESSED_DIR / "facility_services.parquet", columns=cols)
    lq = PROCESSED_DIR / "laqshya_claims.parquet"
    if lq.exists():
        s = pd.concat([s, pd.read_parquet(lq, columns=cols)], ignore_index=True)
    s["rank"] = s["level"].map(ranks).astype(int)
    pos = s[s["available"]].groupby(["facility_id", "service"])["rank"].max().rename("pos_rank")
    neg = s[~s["available"] & (s["rank"] >= ranks["reported"])].groupby(["facility_id", "service"])["rank"].max()
    ev = pd.concat([pos, neg.rename("neg_rank")], axis=1).reset_index()
    ev["pos_rank"] = ev["pos_rank"].fillna(0).astype(int)
    ev["negated"] = ev["neg_rank"].notna() & (ev["pos_rank"] < ranks["verified"])
    return ev


def analysis_facilities() -> pd.DataFrame:
    f = pd.read_parquet(PROCESSED_DIR / "facilities.parquet", columns=[
        "facility_id", "category", "ownership", "system_of_medicine", "eligibility_note", "lon", "lat",
        "district_index", "state_name"])
    f = f.reset_index(drop=True)
    f["analysis_excluded"] = None
    f.loc[f["eligibility_note"].notna(), "analysis_excluded"] = "restricted_eligibility"
    f.loc[f["system_of_medicine"].eq("ayush") & f["analysis_excluded"].isna(), "analysis_excluded"] = "ayush"
    return f


def supply_sets(fac: pd.DataFrame, ev: pd.DataFrame) -> dict[tuple[str, str], np.ndarray]:
    """Row positions in ``fac`` of the supply facilities for each (service, scope)."""
    ranks = _ranks()
    min_rank = {"confirmed": ranks["reported"], "including_expected": ranks["expected"]}
    pos = pd.Series(np.arange(len(fac)), index=fac["facility_id"])
    usable = fac["analysis_excluded"].isna().to_numpy()
    out = {}
    for service in [s["code"] for s in taxonomy()["services"]]:
        e = ev[(ev["service"] == service) & ~ev["negated"]]
        for scope in SCOPES:
            ids = e.loc[e["pos_rank"] >= min_rank[scope], "facility_id"]
            rows = pos.reindex(ids).dropna().astype(int).to_numpy()
            out[(service, scope)] = np.sort(rows[usable[rows]])
    return out


# ---------------------------------------------------------------------------
# Grid helpers
# ---------------------------------------------------------------------------

def facility_cells(fac: pd.DataFrame, grid: Grid, passable: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Grid row/col of each facility, snapped to a passable cell within MAX_SNAP_CELLS; ok=False otherwise."""
    tr = Transformer.from_crs(4326, grid.crs, always_xy=True)
    x, y = tr.transform(fac["lon"].to_numpy(), fac["lat"].to_numpy())
    r, c = grid.rowcol(x, y)
    h, w = grid.shape
    inside = (r >= 0) & (r < h) & (c >= 0) & (c < w)
    r = np.where(inside, r, 0)
    c = np.where(inside, c, 0)
    dist, (ir, ic) = distance_transform_edt(~passable, return_indices=True)
    d = dist[r, c]
    ok = inside & (d <= MAX_SNAP_CELLS)
    return np.where(ok, ir[r, c], -1), np.where(ok, ic[r, c], -1), ok


def travel_time(friction: np.ndarray, rows: np.ndarray, cols: np.ndarray) -> np.ndarray:
    """Minutes from the nearest start cell to every cell (inf where unreachable)."""
    if len(rows) == 0:
        return np.full(friction.shape, np.inf, dtype="float32")
    starts = np.unique(np.stack([rows, cols], axis=1), axis=0)
    mcp = MCP_Geometric(friction, fully_connected=True)
    cost, _ = mcp.find_costs([tuple(s) for s in starts])
    return cost.astype("float32")


def band_weights(cost: np.ndarray, bands: list[dict]) -> np.ndarray:
    w = np.zeros(cost.shape, dtype="float32")
    lower = -np.inf
    for b in bands:
        w[(cost > lower) & (cost <= b["upTo"])] = b["weight"]
        lower = b["upTo"]
    return w


# ---------------------------------------------------------------------------
# E2SFCA (parallel over facility cells)
# ---------------------------------------------------------------------------

_W: dict = {}


def _init_worker(paths: dict, radius: int, catchment: float, bands: list[dict]) -> None:
    warnings.filterwarnings("ignore", category=FutureWarning)  # max_cumulative_cost deprecation notice
    _W["friction"] = np.load(paths["friction"], mmap_mode="r")
    _W["cidx"] = np.load(paths["cidx"], mmap_mode="r")
    _W["pop"] = np.load(paths["pop"], mmap_mode="r")  # (groups, n_compact)
    _W["radius"], _W["catchment"], _W["bands"] = radius, catchment, bands


def _e2sfca_task(task: tuple[np.ndarray, np.ndarray, np.ndarray]) -> tuple[np.ndarray, np.ndarray]:
    cells, supply, combo_group = task
    fr, cidx, pop = _W["friction"], _W["cidx"], _W["pop"]
    radius, catchment, bands = _W["radius"], _W["catchment"], _W["bands"]
    h, w = fr.shape
    n_groups, n_compact = pop.shape
    accum = np.zeros((supply.shape[1], n_compact), dtype="float32")
    demand = np.zeros((len(cells), n_groups), dtype="float64")
    for i, (r, c) in enumerate(cells):
        r0, r1, c0, c1 = max(r - radius, 0), min(r + radius + 1, h), max(c - radius, 0), min(c + radius + 1, w)
        win = np.ascontiguousarray(fr[r0:r1, c0:c1])
        cost, _ = MCP_Geometric(win, fully_connected=True).find_costs([(r - r0, c - c0)],
                                                                      max_cumulative_cost=catchment)
        wts = band_weights(cost, bands)
        ci = np.asarray(cidx[r0:r1, c0:c1])
        sel = (wts > 0) & (ci >= 0)
        ci, ws = ci[sel], wts[sel]
        if ci.size == 0:
            continue
        demand[i] = pop[:, ci] @ ws
        for k in np.flatnonzero(supply[i]):
            d = demand[i, combo_group[k]]
            if d > 0:
                accum[k, ci] += np.float32(supply[i, k] / d) * ws
    return accum, demand


def e2sfca(mode: str, cells: np.ndarray, supply: np.ndarray, combo_group: np.ndarray, paths: dict,
           min_friction: float, workers: int) -> np.ndarray:
    """Return (n_combos, n_compact) E2SFCA values in facilities per 10,000 women."""
    cfg = taxonomy()["analysis"]["e2sfca"]
    catchment = float(cfg["catchmentMinutes"])
    radius = min(int(math.ceil(catchment / min_friction)) + 1, 150)
    n_compact = np.load(paths["pop"], mmap_mode="r").shape[1]
    rng = np.random.default_rng(0)
    order = rng.permutation(len(cells))  # shuffle so busy (urban) cells are spread across workers
    n_tasks = max(workers * 2, 1)
    tasks = [(cells[idx], supply[idx], combo_group) for idx in np.array_split(order, n_tasks)]
    total = np.zeros((supply.shape[1], n_compact), dtype="float32")
    t0 = time.time()
    log.info("E2SFCA %s: %d facility cells, %d combos, window radius %d cells, %d workers",
             mode, len(cells), supply.shape[1], radius, workers)
    with ProcessPoolExecutor(max_workers=workers, initializer=_init_worker,
                             initargs=(paths, radius, catchment, cfg["bands"])) as ex:
        for n, (acc, _) in enumerate(ex.map(_e2sfca_task, tasks), start=1):
            total += acc
            log.info("E2SFCA %s: %d/%d tasks (%.0fs)", mode, n, n_tasks, time.time() - t0)
    return total * 10_000.0


# ---------------------------------------------------------------------------
# Aggregation
# ---------------------------------------------------------------------------

def weighted_median_by_group(codes: np.ndarray, values: np.ndarray, weights: np.ndarray, n: int) -> np.ndarray:
    """Population-weighted median of ``values`` within each group code 0..n-1 (nan for empty groups)."""
    out = np.full(n, np.nan)
    keep = weights > 0
    codes, values, weights = codes[keep], values[keep], weights[keep]
    if codes.size == 0:
        return out
    order = np.lexsort((values, codes))
    c, v, w = codes[order], values[order], weights[order]
    cw = np.cumsum(w)
    counts = np.bincount(c, minlength=n)
    starts = np.concatenate([[0], np.cumsum(counts)[:-1]])
    has = counts > 0
    before = np.zeros(n)
    before[has] = cw[starts[has]] - w[starts[has]]
    local = cw - before[c]
    totals = np.bincount(c, weights=w, minlength=n)
    hit = np.flatnonzero(local >= 0.5 * totals[c])
    first_codes, first_pos = np.unique(c[hit], return_index=True)
    out[first_codes] = v[hit[first_pos]]
    return out


def aggregate(codes: np.ndarray, n: int, minutes: np.ndarray, pop: np.ndarray, avail: np.ndarray,
              service: str) -> pd.DataFrame:
    women = np.bincount(codes, weights=pop, minlength=n)
    safe = np.where(women > 0, women, 1.0)
    cols = {"women_pop": women}
    for m in SHARE_MINUTES:
        cols[f"share_within_{m}"] = np.bincount(codes, weights=pop * (minutes <= m), minlength=n) / safe
    cols["e2sfca"] = np.bincount(codes, weights=pop * avail, minlength=n) / safe
    med = weighted_median_by_group(codes, minutes.astype("float64"), pop, n)
    cols["minutes_median"] = np.where(np.isfinite(med), med, np.nan)
    df = pd.DataFrame(cols)
    th = thresholds_for(service)
    df["access_class"] = classify(df[f"share_within_{th['good']}"].to_numpy(),
                                  df[f"share_within_{th['limited']}"].to_numpy(), women)
    for m in SHARE_MINUTES:
        df.loc[df["women_pop"] <= 0, f"share_within_{m}"] = np.nan
    df.loc[df["women_pop"] <= 0, "e2sfca"] = np.nan
    return df


def _hex_polygon(cell: str) -> Polygon:
    return Polygon([(lng, lat) for lat, lng in h3.cell_to_boundary(cell)])


# ---------------------------------------------------------------------------
# Main step
# ---------------------------------------------------------------------------

def build_accessibility(workers: int | None = None) -> dict:
    ensure_dirs()
    ACCESS_DIR.mkdir(parents=True, exist_ok=True)
    tax = taxonomy()
    grid = Grid.load()
    res = int(tax["analysis"]["h3Resolution"])
    groups = [g["code"] for g in tax["demandGroups"]]
    service_group = {s["code"]: groups.index(s["demandGroup"]) for s in tax["services"]}
    services = [s["code"] for s in tax["services"]]
    workers = workers or max(1, min(6, (os.cpu_count() or 2) - 2))

    mask = read_raster(interim("mask_india.tif")) == 1
    friction = {m: read_raster(interim(f"friction_{m}.tif")).astype("float64") for m in MODES}
    passable = mask & np.isfinite(friction["motorised"]) & np.isfinite(friction["walking"])
    for m in MODES:
        friction[m][~passable] = np.inf
    pops = {g: read_raster(interim(f"pop_{g}.tif")).astype("float64") for g in groups}

    # Compact index over populated, passable cells inside India.
    populated = passable & (pops["women_all"] > 0)
    crow, ccol = np.nonzero(populated)
    n_compact = crow.size
    cidx = np.full(grid.shape, -1, dtype="int32")
    cidx[crow, ccol] = np.arange(n_compact, dtype="int32")
    pop_c = np.stack([pops[g][crow, ccol] for g in groups]).astype("float32")
    district_raster = read_raster(interim("index_district.tif"))
    cell_district = district_raster[crow, ccol].astype("int64") - 1  # -1 = outside every district
    unpopulated_pop = {g: float(pops[g][mask & ~populated].sum()) for g in groups}
    log.info("%d populated cells; population outside them: %s", n_compact, unpopulated_pop)

    np.save(ACCESS_DIR / "cidx.npy", cidx)
    np.save(ACCESS_DIR / "pop_compact.npy", pop_c)
    np.save(ACCESS_DIR / "cell_rowcol.npy", np.stack([crow, ccol]).astype("int32"))
    np.save(ACCESS_DIR / "cell_district.npy", cell_district.astype("int32"))

    # Supply.
    fac = analysis_facilities()
    ev = best_evidence()
    sets = supply_sets(fac, ev)
    frow, fcol, fok = facility_cells(fac, grid, passable)
    log.info("facilities usable in analysis: %d of %d (%d excluded by eligibility/system, %d not on a passable cell)",
             int((fok & fac["analysis_excluded"].isna()).sum()), len(fac),
             int(fac["analysis_excluded"].notna().sum()), int((~fok).sum()))
    sets = {k: v[fok[v]] for k, v in sets.items()}

    # H3 hexagons of populated cells.
    tr = Transformer.from_crs(grid.crs, 4326, always_xy=True)
    xs, ys = grid.cell_centres(crow, ccol)
    lon, lat = tr.transform(xs, ys)
    hex_ids = np.array([h3.latlng_to_cell(la, lo, res) for la, lo in zip(lat, lon)], dtype=object)
    hex_codes, hex_index = pd.factorize(hex_ids)
    n_hex = len(hex_index)
    np.save(ACCESS_DIR / "cell_hex.npy", hex_codes.astype("int32"))
    log.info("%d H3 resolution-%d hexagons", n_hex, res)

    districts = gpd.read_parquet(PROCESSED_DIR / "districts.parquet")
    n_dist = len(districts)
    in_dist = cell_district >= 0

    # Hexagon -> district by largest share of women.
    hd = pd.DataFrame({"hex": hex_codes, "district": cell_district, "w": pop_c[0]})
    hd = hd[hd["district"] >= 0].groupby(["hex", "district"], as_index=False)["w"].sum()
    hd = hd.sort_values("w", ascending=False).drop_duplicates("hex").set_index("hex")["district"]
    hex_district = pd.Series(hd).reindex(np.arange(n_hex))
    district_state = districts["state_lgd"].to_numpy()
    hexes = gpd.GeoDataFrame({
        "h3_index": hex_index.astype(str),
        "district_index": hex_district.astype("Int64").array,
        "state_lgd": pd.array([None if pd.isna(d) else int(district_state[int(d)]) for d in hex_district],
                              dtype="Int64"),
    }, geometry=[_hex_polygon(h) for h in hex_index], crs=4326)

    # Travel time per (service, mode, scope); identical supply sets share one computation.
    minutes: dict[tuple[str, str, str], np.ndarray] = {}
    cache: dict[tuple[str, bytes], np.ndarray] = {}
    for mode in MODES:
        for service in services:
            for scope in SCOPES:
                rows = sets[(service, scope)]
                key = (mode, rows.tobytes())
                if key not in cache:
                    t0 = time.time()
                    tt = travel_time(friction[mode], frow[rows], fcol[rows])
                    cache[key] = tt[crow, ccol]
                    log.info("travel time %s/%s/%s: %d facilities, %.1fs", service, mode, scope, len(rows),
                             time.time() - t0)
                minutes[(service, mode, scope)] = cache[key]
                np.save(ACCESS_DIR / f"tt_{service}_{mode}_{scope}.npy", cache[key])
    del cache

    # E2SFCA per mode, over the distinct supply sets.
    avail: dict[tuple[str, str, str], np.ndarray] = {}
    paths = {"cidx": str(ACCESS_DIR / "cidx.npy"), "pop": str(ACCESS_DIR / "pop_compact.npy")}
    for mode in MODES:
        np.save(ACCESS_DIR / f"friction_{mode}.npy", friction[mode])
        distinct: dict[bytes, int] = {}
        combo_rows, combo_group, combo_of = [], [], {}
        for service in services:
            for scope in SCOPES:
                rows = sets[(service, scope)]
                k = (rows.tobytes(), service_group[service])
                if k not in distinct:
                    distinct[k] = len(combo_rows)
                    combo_rows.append(rows)
                    combo_group.append(service_group[service])
                combo_of[(service, scope)] = distinct[k]
        all_rows = np.unique(np.concatenate([r for r in combo_rows if len(r)]))
        cell_keys = frow[all_rows].astype("int64") * grid.width + fcol[all_rows]
        ucells, inverse = np.unique(cell_keys, return_inverse=True)
        pos_in_all = pd.Series(np.arange(len(all_rows)), index=all_rows)
        supply = np.zeros((len(ucells), len(combo_rows)), dtype="float32")
        for k, rows in enumerate(combo_rows):
            if len(rows):
                np.add.at(supply[:, k], inverse[pos_in_all.loc[rows].to_numpy()], 1.0)
        cells = np.stack([ucells // grid.width, ucells % grid.width], axis=1)
        finite = friction[mode][np.isfinite(friction[mode])]
        values = e2sfca(mode, cells, supply, np.array(combo_group), {**paths, "friction": str(
            ACCESS_DIR / f"friction_{mode}.npy")}, float(finite.min()), workers)
        for (service, scope), k in combo_of.items():
            avail[(service, mode, scope)] = values[k]
            np.save(ACCESS_DIR / f"e2sfca_{service}_{mode}_{scope}.npy", values[k])
        (ACCESS_DIR / f"friction_{mode}.npy").unlink(missing_ok=True)

    # Aggregate to hexagons and districts.
    hex_rows, dist_rows, national = [], [], []
    fac_district = fac["district_index"].to_numpy()
    for (service, mode, scope), mins in minutes.items():
        g = service_group[service]
        pop = pop_c[g].astype("float64")
        a = avail[(service, mode, scope)].astype("float64")
        rows = sets[(service, scope)]
        assessable = len(rows) >= MIN_SUPPLY_FACILITIES
        hx = aggregate(hex_codes, n_hex, mins, pop, a, service)
        if not assessable:
            _mark_insufficient(hx)
        hx.insert(0, "h3_index", hex_index.astype(str))
        hx["service"], hx["mode"], hx["scope"] = service, mode, scope
        hex_rows.append(hx[hx["women_pop"] > 0])

        dd = aggregate(cell_district[in_dist], n_dist, mins[in_dist], pop[in_dist], a[in_dist], service)
        if not assessable:
            _mark_insufficient(dd)
        fd = fac_district[rows]
        fd = fd[~pd.isna(fd)].astype(int)
        dd["facility_count"] = np.bincount(fd, minlength=n_dist)[:n_dist]
        dd.insert(0, "district_index", np.arange(n_dist))
        dd["service"], dd["mode"], dd["scope"] = service, mode, scope
        th = thresholds_for(service)
        insufficient = None if assessable else INSUFFICIENT_REASON.format(
            scope="confirmed" if scope == "confirmed" else "confirmed or expected", n=len(rows))
        dd["explanation"] = [json.dumps(_district_explanation(r, service, mode, scope, th, groups[g], insufficient))
                             for r in dd.itertuples(index=False)]
        dist_rows.append(dd)

        women = pop.sum()
        national.append({
            "service": service, "mode": mode, "scope": scope, "demand_group": groups[g],
            "women": round(women), "supply_facilities": int(len(rows)), "assessable": assessable,
            "insufficient_reason": insufficient,
            **{f"share_within_{m}": (round(float((pop * (mins <= m)).sum() / women), 4) if assessable else None)
               for m in SHARE_MINUTES},
            "minutes_median": _finite_or_none(weighted_median_by_group(np.zeros(len(mins), dtype="int64"),
                                                                       mins.astype("float64"), pop, 1)[0])
            if assessable else None,
        })

    hex_df = pd.concat(hex_rows, ignore_index=True)
    dist_df = pd.concat(dist_rows, ignore_index=True)
    hexes = hexes[hexes["h3_index"].isin(hex_df["h3_index"].unique())]
    hexes.to_parquet(PROCESSED_DIR / "access_hexes.parquet", index=False)
    hex_df.to_parquet(PROCESSED_DIR / "access_cells.parquet", index=False)
    dist_df.to_parquet(PROCESSED_DIR / "district_access.parquet", index=False)

    excluded = fac["analysis_excluded"].value_counts().to_dict()
    summary = {
        "computed_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "parameters": {
            "grid": {"crs": grid.crs, "cell_m": grid.cell_m, "width": grid.width, "height": grid.height},
            "thresholds": tax["analysis"]["thresholds"], "districtClass": tax["analysis"]["districtClass"],
            "e2sfca": tax["analysis"]["e2sfca"], "h3Resolution": res, "max_snap_cells": MAX_SNAP_CELLS,
            "supply_rules": {
                "confirmed": "best evidence reported or verified; negative reports win unless verified",
                "including_expected": "as confirmed, plus services expected from national norms",
                "excluded_from_supply": ["restricted eligibility (armed forces, ESIC, railway, CGHS, police)",
                                         "AYUSH-only facilities"],
            },
        },
        "inputs": {"facilities": len(fac), "excluded_from_supply": excluded,
                   "facilities_not_on_passable_cell": int((~fok).sum()), "populated_cells": int(n_compact),
                   "population_outside_populated_cells": unpopulated_pop},
        "hexagons": int(len(hexes)), "hex_rows": int(len(hex_df)), "district_rows": int(len(dist_df)),
        "national": national,
    }
    interim("accessibility_summary.json").write_text(json.dumps(summary, indent=2))
    log.info("accessibility: %d hexagons, %d hex rows, %d district rows", len(hexes), len(hex_df), len(dist_df))
    return summary


def _mark_insufficient(df: pd.DataFrame) -> None:
    for col in ["minutes_median", "e2sfca", *[f"share_within_{m}" for m in SHARE_MINUTES]]:
        df[col] = np.nan
    df["access_class"] = "no_data"


def _finite_or_none(x: float) -> float | None:
    return round(float(x), 1) if np.isfinite(x) else None


def _district_explanation(r, service: str, mode: str, scope: str, th: dict, group: str,
                          insufficient: str | None = None) -> dict:
    rule = taxonomy()["analysis"]["districtClass"]
    good_share = getattr(r, f"share_within_{th['good']}")
    limited_share = getattr(r, f"share_within_{th['limited']}")
    return {
        "demand_group": group,
        "women": None if not r.women_pop else round(float(r.women_pop)),
        "mode": mode,
        "evidence_scope": scope,
        "thresholds_minutes": {"good": th["good"], "limited": th["limited"]},
        "share_within_good": None if pd.isna(good_share) else round(float(good_share), 4),
        "share_within_limited": None if pd.isna(limited_share) else round(float(limited_share), 4),
        "rule": (f"good if at least {rule['goodShareWithinGood']:.0%} of women are within {th['good']} minutes; "
                 f"poor if fewer than {rule['poorShareWithinLimitedBelow']:.0%} are within {th['limited']} "
                 "minutes; otherwise limited"),
        "facilities_in_district": int(r.facility_count),
        "insufficient_data": insufficient,
        "notes": [
            "Travel times are modelled from the Malaria Atlas Project 2020 friction surface (nominal year 2019) "
            "and are estimates, not measured journeys.",
            "Facilities in neighbouring districts count: people may travel across district lines.",
        ],
    }
