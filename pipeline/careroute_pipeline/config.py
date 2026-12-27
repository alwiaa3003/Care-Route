"""Paths, constants and the taxonomy shared with the TypeScript packages."""

from __future__ import annotations

import json
import os
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = Path(os.environ.get("CAREROUTE_DATA_DIR", REPO_ROOT / "data"))
RAW_DIR = DATA_DIR / "raw"
INTERIM_DIR = DATA_DIR / "interim"
PROCESSED_DIR = DATA_DIR / "processed"
TAXONOMY_PATH = REPO_ROOT / "packages" / "shared" / "src" / "taxonomy.json"

USER_AGENT = "CareRoute-data-pipeline/0.1 (open-source research project)"

# Bounding box used for raster subsetting (covers mainland India, islands and
# the full Survey of India national boundary). lon_min, lat_min, lon_max, lat_max
INDIA_BBOX = (68.0, 6.0, 98.0, 38.0)

# Coordinates with fewer decimal places than this are flagged as low precision.
MIN_COORD_DECIMALS = 3


@dataclass(frozen=True)
class Category:
    code: str
    label: str
    level: str
    public: bool | None


@dataclass(frozen=True)
class Service:
    code: str
    label: str
    demand_group: str


@lru_cache(maxsize=1)
def taxonomy() -> dict:
    """The shared taxonomy (cached; treat the returned dict as read-only)."""
    with TAXONOMY_PATH.open(encoding="utf-8") as fh:
        return json.load(fh)


def categories() -> dict[str, Category]:
    return {
        c["code"]: Category(c["code"], c["label"], c["level"], c.get("public"))
        for c in taxonomy()["categories"]
    }


def services() -> dict[str, Service]:
    return {s["code"]: Service(s["code"], s["label"], s["demandGroup"]) for s in taxonomy()["services"]}


def evidence_rank(level: str) -> int:
    for e in taxonomy()["evidenceLevels"]:
        if e["code"] == level:
            return int(e["rank"])
    raise KeyError(level)


def ensure_dirs() -> None:
    for d in (RAW_DIR, INTERIM_DIR, PROCESSED_DIR):
        d.mkdir(parents=True, exist_ok=True)
