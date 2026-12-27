"""Build state and district boundaries from Survey of India data.

Outputs (GeoParquet, EPSG:4326):
  processed/states.parquet     36 states / union territories
  processed/districts.parquet  districts with LGD codes where available
  processed/india.parquet      national outline (includes inter-state disputed areas)
"""

from __future__ import annotations

import logging
import re

import geopandas as gpd
import pandas as pd
from shapely import make_valid
from shapely.geometry import MultiPolygon, Polygon

from .config import PROCESSED_DIR, RAW_DIR, ensure_dirs

log = logging.getLogger(__name__)
EQUAL_AREA = "ESRI:102028"  # Asia South Albers Equal Area Conic, for area calculation

_SMALL_WORDS = {"and", "of", "&"}
_NAME_FIXES = {
    "Andaman & Nicobar": "Andaman and Nicobar Islands",
    "Dadra & Nagar Haveli & Daman & Diu": "Dadra and Nagar Haveli and Daman and Diu",
    "Jammu And Kashmir": "Jammu and Kashmir",
    "Delhi": "Delhi",
}


def title_name(raw: str) -> str:
    s = re.sub(r"\s+", " ", raw.strip())
    words = [w.lower() if w.lower() in _SMALL_WORDS and i else w.capitalize() for i, w in enumerate(s.split(" "))]
    out = " ".join(words)
    out = re.sub(r"\(([a-z])", lambda m: "(" + m.group(1).upper(), out)
    return _NAME_FIXES.get(out, out)


def to_multipolygon(geom) -> MultiPolygon | None:
    g = make_valid(geom)
    polys: list[Polygon] = []
    if g.geom_type == "Polygon":
        polys = [g]
    elif g.geom_type == "MultiPolygon":
        polys = list(g.geoms)
    elif g.geom_type == "GeometryCollection":
        for part in g.geoms:
            if part.geom_type == "Polygon":
                polys.append(part)
            elif part.geom_type == "MultiPolygon":
                polys.extend(part.geoms)
    polys = [p for p in polys if not p.is_empty and p.area > 0]
    return MultiPolygon(polys) if polys else None


def _area_km2(gdf: gpd.GeoDataFrame) -> pd.Series:
    return gdf.to_crs(EQUAL_AREA).area / 1e6


def build_boundaries() -> None:
    ensure_dirs()
    states = gpd.read_parquet(RAW_DIR / "boundaries" / "SOI_States.parquet").to_crs(4326)
    districts = gpd.read_parquet(RAW_DIR / "boundaries" / "SOI_Districts.parquet").to_crs(4326)

    states["geometry"] = states.geometry.map(to_multipolygon)
    districts["geometry"] = districts.geometry.map(to_multipolygon)
    states = states[states.geometry.notna()]
    districts = districts[districts.geometry.notna()]

    india = gpd.GeoDataFrame({"name": ["India"]}, geometry=[to_multipolygon(states.union_all())], crs=4326)

    disputed = states["STATE_C"].str.startswith("DISPUTED")
    log.info("excluding %d inter-state disputed areas from the state list (kept in national outline)",
             int(disputed.sum()))
    st = states[~disputed].copy()
    st["name"] = st["STATE_C"].map(title_name)
    st["lgd_code"] = st["State_LGD"].astype("Int64")
    st = st.dissolve(by=["name", "lgd_code"], as_index=False)[["name", "lgd_code", "geometry"]]
    st["geometry"] = st.geometry.map(to_multipolygon)
    st["area_km2"] = _area_km2(st)
    st = st.sort_values("name").reset_index(drop=True)
    st["state_key"] = st["lgd_code"].astype(str)

    d = districts.copy()
    d["name"] = d["District_C"].map(title_name)
    d["state_lgd"] = d["State_LGD"].astype("Int64")
    d["lgd_code"] = pd.to_numeric(d["DISTRICT_L"], errors="coerce").astype("Int64")
    d["remarks"] = d["REMARKS"].fillna("")
    d = d[d["state_lgd"].isin(st["lgd_code"])]
    # Multiple polygons for the same district (same state, name and code) are parts of one district.
    d = d.dissolve(by=["state_lgd", "name"], as_index=False, aggfunc={"lgd_code": "first", "remarks": "first"})
    d["geometry"] = d.geometry.map(to_multipolygon)
    dup_codes = d["lgd_code"].duplicated(keep=False) & d["lgd_code"].notna()
    if dup_codes.any():
        log.warning("%d districts share an LGD code; codes cleared for them: %s", int(dup_codes.sum()),
                    d.loc[dup_codes, ["name", "lgd_code"]].to_dict("records"))
        d.loc[dup_codes, "lgd_code"] = pd.NA
    d["area_km2"] = _area_km2(d)
    d = d.sort_values(["state_lgd", "name"]).reset_index(drop=True)

    st.to_parquet(PROCESSED_DIR / "states.parquet")
    d[["name", "state_lgd", "lgd_code", "remarks", "area_km2", "geometry"]].to_parquet(
        PROCESSED_DIR / "districts.parquet")
    india.to_parquet(PROCESSED_DIR / "india.parquet")
    log.info("wrote %d states, %d districts", len(st), len(d))
