"""Conservative duplicate detection for facility records.

Duplicates arise mainly when the same facility is mapped twice in OSM (for
example a point and a building outline, or a 2019 government import next to
an existing community-mapped point). Wrongly merging two real facilities is
worse than leaving a duplicate, so:

* only pairs within ``MAX_PAIR_DISTANCE_M`` are compared;
* names must agree closely after normalisation, and must not differ in a
  discriminating word (e.g. "women", "eye", "ayurvedic", a number);
* categories must be compatible;
* clusters are grown greedily from the strongest pairs, and a record joins a
  cluster only if it is compatible with *every* member (no chaining).

Borderline pairs are reported as ``needs_review`` and are NOT merged.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np
from rapidfuzz import fuzz
from sklearn.neighbors import BallTree

EARTH_R = 6_371_008.8
MAX_PAIR_DISTANCE_M = 300.0
AUTO_MERGE_SIMILARITY = 92.0
AUTO_MERGE_DISTANCE_M = 200.0
REVIEW_SIMILARITY = 80.0

DISCRIMINATING = {
    "women", "womens", "woman", "mahila", "female", "children", "child", "childrens", "paediatric", "pediatric",
    "maternity", "eye", "dental", "ent", "ortho", "orthopaedic", "cancer", "tb", "chest", "leprosy", "mental",
    "psychiatric", "heart", "kidney", "ayurvedic", "ayurveda", "homeopathic", "homoeopathic", "unani", "siddha",
    "veterinary", "esi", "esic", "railway", "military", "police", "new", "old", "urban", "rural", "upgraded",
    "additional", "trauma", "burn", "block", "wing", "unit", "annexe", "annex", "opd", "male", "men",
    "north", "south", "east", "west", "upper", "lower",
}
HOSPITAL_GROUP = {"hospital", "district_hospital", "sub_district_hospital", "chc", "medical_college", "maternity_home"}
PRIMARY_GROUP = {"phc", "sub_centre", "clinic"}
DIAGNOSTIC_GROUP = {"diagnostic_centre"}


def categories_compatible(a: str, b: str) -> bool:
    if a == b or "other" in (a, b):
        return True
    for group in (HOSPITAL_GROUP, PRIMARY_GROUP, DIAGNOSTIC_GROUP):
        if a in group and b in group:
            # Different explicit public levels are different facilities (a CHC is not a district hospital).
            explicit = {"district_hospital", "sub_district_hospital", "chc", "phc", "sub_centre", "medical_college"}
            if a in explicit and b in explicit:
                return False
            return True
    return False


def discriminating_conflict(name_a: str, name_b: str) -> str | None:
    ta, tb = set(name_a.split()), set(name_b.split())
    diff = ta ^ tb
    hits = sorted(diff & DISCRIMINATING)
    if hits:
        return "differs in: " + ", ".join(hits)
    digits = sorted(t for t in diff if any(ch.isdigit() for ch in t))
    if digits:
        return "differs in number: " + ", ".join(digits)
    return None


def name_similarity(a: str, b: str) -> float:
    """Strict similarity: token-sort ratio, so 'district hospital' vs 'district women hospital' scores < 100."""
    if not a or not b:
        return 0.0
    return float(fuzz.token_sort_ratio(a, b))


@dataclass(frozen=True)
class PairDecision:
    i: int
    j: int
    distance_m: float
    similarity: float
    decision: str  # 'merge' | 'needs_review' | 'kept_separate'
    reason: str


def haversine_m(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dphi = p2 - p1
    dl = math.radians(lon2 - lon1)
    h = math.sin(dphi / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * EARTH_R * math.asin(math.sqrt(h))


def decide_pair(name_a: str, name_b: str, cat_a: str, cat_b: str, distance_m: float,
                shared_identifier: bool = False) -> tuple[str, float, str]:
    sim = name_similarity(name_a, name_b)
    if not categories_compatible(cat_a, cat_b):
        return "kept_separate", sim, f"incompatible categories ({cat_a} / {cat_b})"
    conflict = discriminating_conflict(name_a, name_b)
    if conflict:
        return "kept_separate", sim, conflict
    if shared_identifier and distance_m <= MAX_PAIR_DISTANCE_M:
        return "merge", sim, "shared identifier"
    if sim >= AUTO_MERGE_SIMILARITY and distance_m <= AUTO_MERGE_DISTANCE_M:
        return "merge", sim, f"names {sim:.0f}% similar, {distance_m:.0f} m apart"
    if sim >= REVIEW_SIMILARITY:
        return "needs_review", sim, f"names {sim:.0f}% similar, {distance_m:.0f} m apart"
    return "kept_separate", sim, "names differ"


def candidate_pairs(lons: np.ndarray, lats: np.ndarray, radius_m: float = MAX_PAIR_DISTANCE_M) -> list[tuple[int, int, float]]:
    if len(lons) < 2:
        return []
    coords = np.radians(np.column_stack([lats, lons]))
    tree = BallTree(coords, metric="haversine")
    neighbours, dists = tree.query_radius(coords, r=radius_m / EARTH_R, return_distance=True)
    pairs = []
    for i, (nbrs, ds) in enumerate(zip(neighbours, dists)):
        for j, d in zip(nbrs, ds):
            if j > i:
                pairs.append((i, int(j), float(d * EARTH_R)))
    return pairs


def find_duplicates(names: list[str], categories: list[str], lons: np.ndarray, lats: np.ndarray,
                    identifiers: list[str | None] | None = None,
                    priority: list[float] | None = None) -> tuple[list[list[int]], list[PairDecision]]:
    """Return (clusters, decisions). Each cluster lists record indices; the first is the representative."""
    n = len(names)
    identifiers = identifiers or [None] * n
    priority = priority or [0.0] * n
    decisions: list[PairDecision] = []
    for i, j, d in candidate_pairs(lons, lats):
        shared = identifiers[i] is not None and identifiers[i] == identifiers[j]
        decision, sim, reason = decide_pair(names[i], names[j], categories[i], categories[j], d, shared)
        if decision != "kept_separate" or sim >= REVIEW_SIMILARITY:
            decisions.append(PairDecision(i, j, d, sim, decision, reason))

    cluster_of = list(range(n))
    members: dict[int, list[int]] = {i: [i] for i in range(n)}

    def compatible_with_all(record: int, cluster: list[int]) -> bool:
        for m in cluster:
            dist = haversine_m(lons[record], lats[record], lons[m], lats[m])
            decision, _, _ = decide_pair(names[record], names[m], categories[record], categories[m], dist,
                                         identifiers[record] is not None and identifiers[record] == identifiers[m])
            if decision != "merge":
                return False
        return True

    for pd_ in sorted((p for p in decisions if p.decision == "merge"), key=lambda p: (-p.similarity, p.distance_m)):
        ci, cj = cluster_of[pd_.i], cluster_of[pd_.j]
        if ci == cj:
            continue
        small, big = (ci, cj) if len(members[ci]) <= len(members[cj]) else (cj, ci)
        if all(compatible_with_all(r, members[big]) for r in members[small]):
            for r in members[small]:
                cluster_of[r] = big
            members[big].extend(members.pop(small))

    clusters = []
    for root, ms in members.items():
        ms_sorted = sorted(ms, key=lambda r: -priority[r])
        clusters.append(ms_sorted)
    return clusters, decisions
