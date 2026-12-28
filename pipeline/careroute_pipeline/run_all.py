from __future__ import annotations

import logging
import time
from collections.abc import Callable

log = logging.getLogger(__name__)


def _boundaries() -> None:
    from .boundaries import build_boundaries

    build_boundaries()


def _extract_osm() -> None:
    from .osm_extract import extract

    extract()


def _facilities() -> None:
    from .facilities import build_facilities

    build_facilities()


def _laqshya() -> None:
    from .laqshya import build_laqshya

    build_laqshya()


def _hdi() -> None:
    from .hdi import build_hdi

    build_hdi()


def _population() -> None:
    from .population import build_population

    build_population()


def _accessibility() -> None:
    from .accessibility import build_accessibility

    build_accessibility()


def _clusters() -> None:
    from .clustering import build_clusters

    build_clusters()


def _load() -> None:
    from .load import load_all

    load_all()


STEPS: list[tuple[str, Callable[[], None]]] = [
    ("boundaries", _boundaries),
    ("extract-osm", _extract_osm),
    ("facilities", _facilities),
    ("laqshya", _laqshya),
    ("hdi", _hdi),
    ("population", _population),
    ("accessibility", _accessibility),
    ("clusters", _clusters),
    ("load", _load),
]


def run_all(steps: list[tuple[str, Callable[[], None]]] | None = None) -> list[tuple[str, float]]:
    timings: list[tuple[str, float]] = []
    started = time.time()
    for name, step in steps or STEPS:
        log.info("step %s: starting", name)
        t0 = time.time()
        try:
            step()
        except Exception:
            log.exception("step %s failed; later steps were not run. Fix the problem and re-run from this step "
                          "with: python -m careroute_pipeline %s", name, name)
            raise
        timings.append((name, time.time() - t0))
        log.info("step %s: done in %.0fs", name, timings[-1][1])
    log.info("all steps done in %.0fs", time.time() - started)
    return timings
