from __future__ import annotations

import logging
import re

import numpy as np
import pandas as pd

from .config import PROCESSED_DIR
from .hdi import CATEGORY_SOURCES, HDI_STATE_COUNTS

log = logging.getLogger(__name__)

HDI_COUNTS = HDI_STATE_COUNTS
OFFICIAL_CATEGORIES = tuple(CATEGORY_SOURCES)

SERVICE_COVERAGE_CATEGORIES = {
    "general_care": ("sub_centre", "phc"),
    "diagnostics": ("phc", "chc"),
    "cervical_screening": ("sub_centre", "phc"),
    "breast_health": ("sub_centre", "phc"),
    "maternity": ("phc", "chc"),
    "emergency": ("chc", "sub_district_hospital", "district_hospital"),
    "obstetrics": ("chc", "sub_district_hospital", "district_hospital"),
    "gynaecology": ("chc", "sub_district_hospital", "district_hospital"),
}


def _key(name: str) -> str:
    name = re.sub(r"^\s*the\s+", "", name.lower())
    return re.sub(r"[^a-z]", "", name.replace("&", "and"))


def official_counts() -> pd.DataFrame | None:
    if not HDI_COUNTS.exists():
        return None
    df = pd.read_csv(HDI_COUNTS)
    missing = {"state", "category", "official_count"} - set(df.columns)
    if missing:
        raise ValueError(f"{HDI_COUNTS} is missing columns {sorted(missing)}")
    bad = set(df["category"]) - set(OFFICIAL_CATEGORIES)
    if bad:
        raise ValueError(f"{HDI_COUNTS} has unknown categories {sorted(bad)}")
    return df


def official_source(edition: object, as_on: object, table_ref: object) -> str:
    text = "Health Dynamics of India" + (f" {edition}" if pd.notna(edition) and edition else "") + ", MoHFW"
    if pd.notna(as_on) and as_on:
        text += f", as on {as_on}"
    if pd.notna(table_ref) and table_ref:
        text += f" ({table_ref})"
    return text


def official_edition() -> str | None:
    off = official_counts()
    if off is None or "edition" not in off or off["edition"].dropna().empty:
        return None
    editions = sorted(set(off["edition"].dropna().astype(str)))
    return ", ".join(editions)


def state_coverage() -> pd.DataFrame:
    fac = pd.read_parquet(PROCESSED_DIR / "facilities.parquet", columns=["category", "state_name", "state_lgd"])
    states = pd.read_parquet(PROCESSED_DIR / "states.parquet", columns=["name", "lgd_code"])
    grid = pd.MultiIndex.from_product([states["name"], OFFICIAL_CATEGORIES], names=["state_name", "category"])
    mapped = (fac[fac["category"].isin(OFFICIAL_CATEGORIES)].groupby(["state_name", "category"]).size()
              .reindex(grid, fill_value=0).rename("mapped_count").reset_index())
    mapped["state_lgd"] = mapped["state_name"].map(dict(zip(states["name"], states["lgd_code"])))
    off = official_counts()
    if off is None:
        log.warning("official facility counts not found at %s: data coverage will be reported as unknown",
                    HDI_COUNTS)
        mapped["official_count"] = pd.NA
        mapped["official_source"] = None
    else:
        off = off.assign(state_key=off["state"].map(_key))
        mapped["state_key"] = mapped["state_name"].map(_key)
        unmatched = set(off["state_key"]) - set(mapped["state_key"])
        if unmatched:
            log.warning("official counts for unrecognised states ignored: %s", sorted(unmatched))
        for col in ("table_ref", "edition", "as_on"):
            if col not in off:
                off[col] = None
        mapped = mapped.merge(off[["state_key", "category", "official_count", "table_ref", "edition", "as_on"]],
                              on=["state_key", "category"], how="left").drop(columns="state_key")
        mapped["official_source"] = [
            official_source(edition, as_on, ref) if pd.notna(count) else None
            for count, edition, as_on, ref in zip(mapped["official_count"], mapped["edition"], mapped["as_on"],
                                                  mapped["table_ref"], strict=True)]
        mapped = mapped.drop(columns=["table_ref", "edition", "as_on"])
    oc = pd.to_numeric(mapped["official_count"], errors="coerce")
    mapped["official_count"] = oc.astype("Int64")
    mapped["coverage_ratio"] = np.where(oc > 0, mapped["mapped_count"] / oc, np.nan)
    return mapped


def service_coverage(cov: pd.DataFrame, service: str) -> dict[int, float]:
    cats = SERVICE_COVERAGE_CATEGORIES[service]
    sub = cov[cov["category"].isin(cats)]
    out = {}
    for lgd, g in sub.groupby("state_lgd"):
        official = pd.to_numeric(g["official_count"], errors="coerce")
        if official.isna().any() or official.sum() <= 0:
            out[int(lgd)] = float("nan")
        else:
            out[int(lgd)] = float(min(g["mapped_count"].sum() / official.sum(), 1.0))
    return out
