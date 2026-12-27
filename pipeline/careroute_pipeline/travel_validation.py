"""Check the modelled travel times against real road routes.

The accessibility analysis uses cost-distance over the Malaria Atlas Project 2020 motorised friction
surface. This step compares those modelled times with OSRM driving routes for a seeded random sample of
(populated cell, facility) pairs:

1. Pick random usable facilities (allopathic, open to the public).
2. Run the same cost-distance from each facility over a window around it, and pick populated cells in
   four travel-time bands (5-30, 30-60, 60-120 and 120-180 modelled minutes).
3. Ask OSRM for the driving route from each cell centre to the facility, at most one request a second
   (the public FOSSGIS server's limit), with an identifying User-Agent.

Outputs ``data/interim/travel_validation.csv`` (one row per pair) and ``travel_validation.json``
(summary). Only cell centres and facility positions are sent; no personal data is involved.
"""

from __future__ import annotations

import json
import logging
import math
import os
import time

import numpy as np
import pandas as pd
import requests
from pyproj import Transformer
from skimage.graph import MCP_Geometric

from .accessibility import analysis_facilities, facility_cells
from .config import INTERIM_DIR
from .grid import Grid, interim, read_raster

log = logging.getLogger(__name__)

DEFAULT_OSRM = "https://routing.openstreetmap.de/routed-car"
DEFAULT_USER_AGENT = "CareRoute/0.1 (open-source healthcare accessibility project)"
BANDS = [(5, 30), (30, 60), (60, 120), (120, 180)]
WINDOW_CELLS = 150          # 150 km either side: enough for 3 hours of modelled motorised travel
MAX_SNAP_M = 2_000          # a cell centre more than 2 km from any road is reported but not compared
MIN_INTERVAL_S = 1.1        # FOSSGIS usage policy: at most one request per second
SEED = 20261226


def _osrm_route(session: requests.Session, base: str, a: tuple[float, float], b: tuple[float, float]) -> dict | None:
    url = f"{base}/route/v1/driving/{a[0]:.5f},{a[1]:.5f};{b[0]:.5f},{b[1]:.5f}"
    r = session.get(url, params={"overview": "false"}, timeout=15)
    if r.status_code != 200:
        log.warning("OSRM returned %s", r.status_code)
        return None
    body = r.json()
    if body.get("code") != "Ok" or not body.get("routes"):
        return None
    route = body["routes"][0]
    return {
        "osrm_minutes": route["duration"] / 60.0,
        "osrm_km": route["distance"] / 1000.0,
        "snap_origin_m": body["waypoints"][0]["distance"],
        "snap_dest_m": body["waypoints"][1]["distance"],
    }


def sample_pairs(n_pairs: int, seed: int = SEED) -> pd.DataFrame:
    """Seeded sample of (cell, facility) pairs with their modelled motorised minutes."""
    grid = Grid.load()
    mask = read_raster(interim("mask_india.tif")) == 1
    friction = read_raster(interim("friction_motorised.tif")).astype("float64")
    walking = read_raster(interim("friction_walking.tif"))
    passable = mask & np.isfinite(friction) & np.isfinite(walking)
    friction[~passable] = np.inf
    populated = passable & (read_raster(interim("pop_women_all.tif")) > 0)

    fac = analysis_facilities()
    frow, fcol, ok = facility_cells(fac, grid, passable)
    usable = np.flatnonzero(ok & fac["analysis_excluded"].isna().to_numpy())
    rng = np.random.default_rng(seed)
    per_facility = len(BANDS)
    order = rng.permutation(usable)
    to_wgs = Transformer.from_crs(grid.crs, 4326, always_xy=True)
    h, w = grid.shape

    rows = []
    for j in order:
        if len(rows) >= n_pairs:
            break
        r, c = int(frow[j]), int(fcol[j])
        r0, r1 = max(0, r - WINDOW_CELLS), min(h, r + WINDOW_CELLS + 1)
        c0, c1 = max(0, c - WINDOW_CELLS), min(w, c + WINDOW_CELLS + 1)
        cost, _ = MCP_Geometric(friction[r0:r1, c0:c1], fully_connected=True).find_costs([(r - r0, c - c0)])
        pop_win = populated[r0:r1, c0:c1]
        for lo, hi in BANDS:
            cand = np.argwhere(pop_win & (cost >= lo) & (cost < hi))
            if len(cand) == 0:
                continue
            rr, cc = cand[rng.integers(len(cand))]
            x, y = grid.cell_centres(np.array([rr + r0]), np.array([cc + c0]))
            lon, lat = to_wgs.transform(x[0], y[0])
            rows.append({
                "facility_id": fac.at[j, "facility_id"], "facility_category": fac.at[j, "category"],
                "state": fac.at[j, "state_name"], "band": f"{lo}-{hi}",
                "cell_lon": round(float(lon), 5), "cell_lat": round(float(lat), 5),
                "facility_lon": float(fac.at[j, "lon"]), "facility_lat": float(fac.at[j, "lat"]),
                "model_minutes": float(cost[rr, cc]),
            })
        if len(rows) >= n_pairs:
            break
    log.info("sampled %d pairs from %d facilities", len(rows), math.ceil(len(rows) / per_facility))
    return pd.DataFrame(rows[:n_pairs])


def summarise(df: pd.DataFrame, threshold: float = 60.0) -> dict:
    """Agreement between modelled and routed minutes, over pairs with a usable route."""
    ok = df[df["compared"]].copy()
    if ok.empty:
        return {"pairs": len(df), "compared": 0}
    ratio = ok["model_minutes"] / ok["osrm_minutes"]
    same_side = (ok["model_minutes"] <= threshold) == (ok["osrm_minutes"] <= threshold)
    by_band = {}
    for band, g in ok.groupby("band", sort=False):
        rb = g["model_minutes"] / g["osrm_minutes"]
        by_band[band] = {"n": int(len(g)), "median_ratio": round(float(rb.median()), 2),
                         "median_model_minutes": round(float(g["model_minutes"].median()), 1),
                         "median_osrm_minutes": round(float(g["osrm_minutes"].median()), 1)}
    return {
        "pairs": int(len(df)),
        "compared": int(len(ok)),
        "excluded_far_from_road": int((df["status"] == "far_from_road").sum()),
        "no_route": int((df["status"] == "no_route").sum()),
        "spearman": round(float(ok["model_minutes"].corr(ok["osrm_minutes"], method="spearman")), 3),
        "pearson": round(float(ok["model_minutes"].corr(ok["osrm_minutes"])), 3),
        "median_ratio_model_to_osrm": round(float(ratio.median()), 2),
        "ratio_p25_p75": [round(float(ratio.quantile(0.25)), 2), round(float(ratio.quantile(0.75)), 2)],
        "share_within_factor_1_5": round(float(((ratio >= 1 / 1.5) & (ratio <= 1.5)).mean()), 3),
        f"agree_on_{int(threshold)}_minute_threshold": round(float(same_side.mean()), 3),
        "by_band": by_band,
        "note": ("OSRM driving times assume free-flowing traffic at legal or typical speeds, so they are a lower "
                 "bound on real journeys; a model-to-OSRM ratio above 1 is expected."),
    }


def validate_travel(n_pairs: int = 200, osrm_url: str | None = None) -> dict:
    base = (osrm_url or os.environ.get("OSRM_CAR_URL") or DEFAULT_OSRM).rstrip("/")
    session = requests.Session()
    session.headers["User-Agent"] = os.environ.get("ROUTING_USER_AGENT", DEFAULT_USER_AGENT)
    df = sample_pairs(n_pairs)
    results = []
    last = 0.0
    for i, row in enumerate(df.itertuples(index=False)):
        wait = MIN_INTERVAL_S - (time.time() - last)
        if wait > 0:
            time.sleep(wait)
        last = time.time()
        try:
            res = _osrm_route(session, base, (row.cell_lon, row.cell_lat), (row.facility_lon, row.facility_lat))
        except requests.RequestException as err:
            log.warning("request %d failed: %s", i, err)
            res = None
        if res is None:
            results.append({"status": "no_route"})
        elif res["snap_origin_m"] > MAX_SNAP_M or res["snap_dest_m"] > MAX_SNAP_M:
            results.append({**res, "status": "far_from_road"})
        else:
            results.append({**res, "status": "ok"})
        if (i + 1) % 25 == 0:
            log.info("%d/%d routes", i + 1, len(df))
    out = pd.concat([df, pd.DataFrame(results)], axis=1)
    out["compared"] = out["status"].eq("ok")
    out.to_csv(INTERIM_DIR / "travel_validation.csv", index=False)
    summary = {"osrm": base, "seed": SEED, **summarise(out)}
    (INTERIM_DIR / "travel_validation.json").write_text(json.dumps(summary, indent=2))
    log.info("travel validation: %s", summary)
    return summary
