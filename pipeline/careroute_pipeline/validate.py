"""Coordinate validation rules for facility records."""

from __future__ import annotations

import math
from collections import Counter

INDIA_LON = (68.0, 98.0)
INDIA_LAT = (6.0, 38.0)


def basic_coordinate_problem(lon: float | None, lat: float | None) -> str | None:
    """Return a reason string if the coordinate is unusable, else None."""
    if lon is None or lat is None:
        return "missing_coordinates"
    if not (math.isfinite(lon) and math.isfinite(lat)):
        return "non_finite_coordinates"
    if abs(lon) < 1e-9 and abs(lat) < 1e-9:
        return "null_island"
    if not (-180 <= lon <= 180 and -90 <= lat <= 90):
        return "out_of_range"
    if not (INDIA_LON[0] <= lon <= INDIA_LON[1] and INDIA_LAT[0] <= lat <= INDIA_LAT[1]):
        if INDIA_LON[0] <= lat <= INDIA_LON[1] and INDIA_LAT[0] <= lon <= INDIA_LAT[1]:
            return "swapped_lat_lon"
        return "outside_india_bbox"
    return None


def decimal_places(value: float, max_places: int = 8) -> int:
    s = f"{value:.{max_places}f}".rstrip("0")
    return len(s.split(".")[1]) if "." in s else 0


def precision_m(lon: float, lat: float, osm_type: str, area_m2: float | None, imported: bool) -> int:
    """Rough positional uncertainty in metres.

    OSM nodes are placed by mappers (about 10 m). Building/area outlines are
    represented by a point inside the outline, so the uncertainty is about
    half the outline's width. Records imported from the 2017 government
    directory are documented as within 150-200 m of the true location.
    """
    places = min(decimal_places(lon), decimal_places(lat))
    from_digits = {0: 100_000, 1: 10_000, 2: 1_000, 3: 100, 4: 10}.get(places, 1)
    base = 10
    if osm_type != "node" and area_m2:
        base = max(base, int(math.sqrt(area_m2) / 2))
    if imported:
        base = max(base, 200)
    return max(base, from_digits)


def shared_coordinate_keys(coords: list[tuple[float, float]], threshold: int = 3, digits: int = 5) -> set[tuple]:
    """Coordinates (rounded) shared by at least ``threshold`` records: likely placeholder positions."""
    counts = Counter((round(lon, digits), round(lat, digits)) for lon, lat in coords)
    return {k for k, n in counts.items() if n >= threshold}
