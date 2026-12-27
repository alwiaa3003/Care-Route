"""The 1 km analysis grid shared by the population and accessibility steps.

The grid uses EPSG:7755 (WGS 84 / India NSF LCC), the national conformal
projection, so that every cell is 1 km x 1 km and travel costs can be
computed with a constant cell size. Scale distortion is within a few percent
across India; this is documented as a limitation.
"""

from __future__ import annotations

import json
import math
from dataclasses import asdict, dataclass
from pathlib import Path

import geopandas as gpd
import numpy as np
import rasterio
from affine import Affine
from rasterio.features import rasterize
from rasterio.warp import Resampling, reproject

from .config import INTERIM_DIR, PROCESSED_DIR

GRID_CRS = "EPSG:7755"
CELL_M = 1000.0
GRID_META = INTERIM_DIR / "grid.json"


@dataclass(frozen=True)
class Grid:
    crs: str
    cell_m: float
    xmin: float
    ymax: float
    width: int
    height: int

    @property
    def transform(self) -> Affine:
        return Affine(self.cell_m, 0, self.xmin, 0, -self.cell_m, self.ymax)

    @property
    def shape(self) -> tuple[int, int]:
        return self.height, self.width

    def profile(self, dtype: str = "float32", nodata: float | None = None) -> dict:
        return {
            "driver": "GTiff", "dtype": dtype, "count": 1, "width": self.width, "height": self.height,
            "crs": self.crs, "transform": self.transform, "nodata": nodata, "compress": "deflate",
            "tiled": True, "blockxsize": 512, "blockysize": 512,
        }

    def cell_centres(self, rows: np.ndarray, cols: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        xs = self.xmin + (cols + 0.5) * self.cell_m
        ys = self.ymax - (rows + 0.5) * self.cell_m
        return xs, ys

    def rowcol(self, xs: np.ndarray, ys: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        cols = np.floor((np.asarray(xs) - self.xmin) / self.cell_m).astype(np.int64)
        rows = np.floor((self.ymax - np.asarray(ys)) / self.cell_m).astype(np.int64)
        return rows, cols

    def save(self, path: Path = GRID_META) -> None:
        path.write_text(json.dumps(asdict(self), indent=2))

    @classmethod
    def load(cls, path: Path = GRID_META) -> "Grid":
        return cls(**json.loads(path.read_text()))


def grid_for(india: gpd.GeoDataFrame, cell_m: float = CELL_M) -> Grid:
    xmin, ymin, xmax, ymax = india.to_crs(GRID_CRS).total_bounds
    xmin = math.floor(xmin / cell_m) * cell_m - cell_m
    ymin = math.floor(ymin / cell_m) * cell_m - cell_m
    xmax = math.ceil(xmax / cell_m) * cell_m + cell_m
    ymax = math.ceil(ymax / cell_m) * cell_m + cell_m
    return Grid(GRID_CRS, cell_m, xmin, ymax, int((xmax - xmin) / cell_m), int((ymax - ymin) / cell_m))


def rasterize_index(grid: Grid, gdf: gpd.GeoDataFrame, values: np.ndarray, fill: int = 0) -> np.ndarray:
    shapes = zip(gdf.to_crs(grid.crs).geometry, values.tolist())
    return rasterize(shapes, out_shape=grid.shape, transform=grid.transform, fill=fill, dtype="int32",
                     all_touched=False)


def warp_to_grid(src_path: Path, grid: Grid, resampling: Resampling, src_nodata: float | None = None) -> np.ndarray:
    with rasterio.open(src_path) as src:
        dst = np.full(grid.shape, np.nan, dtype="float32")
        reproject(
            source=rasterio.band(src, 1), destination=dst, src_transform=src.transform, src_crs=src.crs,
            src_nodata=src_nodata if src_nodata is not None else src.nodata, dst_transform=grid.transform,
            dst_crs=grid.crs, dst_nodata=np.nan, resampling=resampling,
        )
    return dst


def write_raster(path: Path, grid: Grid, arr: np.ndarray, nodata: float | None = None) -> None:
    dtype = str(arr.dtype)
    with rasterio.open(path, "w", **grid.profile(dtype, nodata)) as dst:
        dst.write(arr, 1)


def read_raster(path: Path) -> np.ndarray:
    with rasterio.open(path) as src:
        return src.read(1)


def processed(name: str) -> Path:
    return PROCESSED_DIR / name


def interim(name: str) -> Path:
    return INTERIM_DIR / name
