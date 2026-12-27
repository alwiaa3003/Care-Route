"""Build the analysis grid, demand (female population) rasters and friction rasters.

Outputs in data/interim:
  grid.json                       grid definition
  mask_india.tif                  1 inside the Survey of India national outline
  index_state.tif / index_district.tif   row index (+1) into states/districts parquet, 0 = none
  pop_women_all.tif, pop_women_15_49.tif, pop_women_30_64.tif   persons per 1 km cell
  friction_motorised.tif, friction_walking.tif   minutes to cross one 1 km cell (inf = impassable)
"""

from __future__ import annotations

import json
import logging

import geopandas as gpd
import numpy as np
from rasterio.warp import Resampling

from .config import PROCESSED_DIR, RAW_DIR, ensure_dirs, taxonomy
from .grid import Grid, grid_for, interim, rasterize_index, warp_to_grid, write_raster
from .sources import worldpop_female_filename

log = logging.getLogger(__name__)


def build_population() -> dict:
    ensure_dirs()
    india = gpd.read_parquet(PROCESSED_DIR / "india.parquet")
    states = gpd.read_parquet(PROCESSED_DIR / "states.parquet")
    districts = gpd.read_parquet(PROCESSED_DIR / "districts.parquet")

    grid = grid_for(india)
    grid.save()
    log.info("grid %dx%d cells of %.0f m in %s", grid.width, grid.height, grid.cell_m, grid.crs)

    mask = rasterize_index(grid, india, np.array([1])).astype("uint8")
    write_raster(interim("mask_india.tif"), grid, mask, nodata=None)
    write_raster(interim("index_state.tif"), grid,
                 rasterize_index(grid, states, np.arange(1, len(states) + 1)), nodata=None)
    write_raster(interim("index_district.tif"), grid,
                 rasterize_index(grid, districts, np.arange(1, len(districts) + 1)), nodata=None)

    summary: dict = {"grid": {"width": grid.width, "height": grid.height, "crs": grid.crs}, "demand": {}}
    for group in taxonomy()["demandGroups"]:
        total = np.zeros(grid.shape, dtype="float64")
        src_total = 0.0
        for band in group["worldpopBands"]:
            path = RAW_DIR / "worldpop" / worldpop_female_filename(band)
            arr = warp_to_grid(path, grid, Resampling.sum)
            total += np.nan_to_num(arr, nan=0.0)
            src_total += _source_sum(path)
        total[mask == 0] = 0.0
        out = total.astype("float32")
        write_raster(interim(f"pop_{group['code']}.tif"), grid, out)
        summary["demand"][group["code"]] = {
            "source_total": round(src_total), "grid_total_inside_india": round(float(out.sum())),
        }
        log.info("%s: source %.1fM, on grid inside India %.1fM", group["code"], src_total / 1e6, out.sum() / 1e6)

    for mode, fname in (("motorised", "motorized_friction_2020_india.tif"),
                        ("walking", "walking_friction_2020_india.tif")):
        fr = warp_to_grid(RAW_DIR / "map" / fname, grid, Resampling.average, src_nodata=-9999.0)
        minutes_per_cell = fr * grid.cell_m  # source unit is minutes per metre
        minutes_per_cell[(mask == 0) | ~np.isfinite(minutes_per_cell) | (minutes_per_cell <= 0)] = np.inf
        write_raster(interim(f"friction_{mode}.tif"), grid, minutes_per_cell.astype("float32"))
        finite = minutes_per_cell[np.isfinite(minutes_per_cell)]
        summary[f"friction_{mode}_median_min_per_km"] = round(float(np.median(finite)), 2)
        log.info("friction %s: median %.2f min/km", mode, np.median(finite))

    (interim("population_summary.json")).write_text(json.dumps(summary, indent=2))
    return summary


def _source_sum(path) -> float:
    import rasterio

    with rasterio.open(path) as src:
        a = src.read(1, masked=True)
        return float(a.sum())


def load_grid() -> Grid:
    return Grid.load()
