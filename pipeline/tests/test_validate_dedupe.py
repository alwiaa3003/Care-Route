import numpy as np

from careroute_pipeline.dedupe import (
    categories_compatible,
    decide_pair,
    discriminating_conflict,
    find_duplicates,
    haversine_m,
)
from careroute_pipeline.validate import (
    basic_coordinate_problem,
    decimal_places,
    precision_m,
    shared_coordinate_keys,
)


class TestCoordinates:
    def test_valid(self):
        assert basic_coordinate_problem(77.2, 28.6) is None

    def test_missing_and_invalid(self):
        assert basic_coordinate_problem(None, 28.6) == "missing_coordinates"
        assert basic_coordinate_problem(float("nan"), 28.6) == "non_finite_coordinates"
        assert basic_coordinate_problem(0.0, 0.0) == "null_island"
        assert basic_coordinate_problem(200.0, 28.6) == "out_of_range"

    def test_swapped_and_outside(self):
        assert basic_coordinate_problem(28.6, 77.2) == "swapped_lat_lon"
        assert basic_coordinate_problem(-0.12, 51.5) == "outside_india_bbox"

    def test_precision(self):
        assert decimal_places(77.1) == 1
        assert decimal_places(77.123456) == 6
        assert precision_m(77.1234567, 28.1234567, "node", None, False) == 10
        assert precision_m(77.1234567, 28.1234567, "node", None, True) == 200
        assert precision_m(77.12, 28.12, "node", None, False) == 1000
        assert precision_m(77.1234567, 28.1234567, "way", 250_000.0, False) == 250

    def test_shared_coordinates(self):
        coords = [(77.0, 28.0)] * 3 + [(77.1, 28.1)]
        assert shared_coordinate_keys(coords) == {(77.0, 28.0)}


class TestDedupeRules:
    def test_haversine(self):
        d = haversine_m(77.0, 28.0, 77.001, 28.0)
        assert 95 < d < 100

    def test_categories(self):
        assert categories_compatible("hospital", "district_hospital")
        assert categories_compatible("other", "phc")
        assert not categories_compatible("chc", "district_hospital")
        assert not categories_compatible("hospital", "diagnostic_centre")
        assert not categories_compatible("phc", "hospital")

    def test_discriminating_words_block_merge(self):
        assert discriminating_conflict("district hospital", "district women hospital")
        assert discriminating_conflict("primary health centre 1", "primary health centre 2")
        assert discriminating_conflict("city hospital", "city hospital") is None

    def test_district_and_women_hospital_never_merged(self):
        decision, _, reason = decide_pair("district hospital muzaffarnagar", "district women hospital muzaffarnagar",
                                          "district_hospital", "district_hospital", 50.0)
        assert decision == "kept_separate" and "women" in reason

    def test_merge_and_review_thresholds(self):
        assert decide_pair("sunrise hospital", "sunrise hospital", "hospital", "hospital", 40.0)[0] == "merge"
        assert decide_pair("sunrise hospital", "sunrise hospital", "hospital", "hospital", 260.0)[0] == "needs_review"
        assert decide_pair("sunrise hospital", "sunset clinic", "hospital", "hospital", 20.0)[0] == "kept_separate"

    def test_shared_identifier_merges(self):
        assert decide_pair("phc rampur", "primary health centre rampur kheri", "phc", "phc", 150.0, True)[0] == "merge"


class TestFindDuplicates:
    def test_merges_exact_duplicates_and_keeps_distinct(self):
        names = ["sunrise hospital", "sunrise hospital", "district women hospital", "district hospital"]
        cats = ["hospital", "hospital", "district_hospital", "district_hospital"]
        lons = np.array([77.0, 77.0005, 77.0, 77.0003])
        lats = np.array([28.0, 28.0, 28.01, 28.01])
        clusters, decisions = find_duplicates(names, cats, lons, lats, priority=[0, 1, 0, 0])
        sizes = sorted(len(c) for c in clusters)
        assert sizes == [1, 1, 2]
        merged = next(c for c in clusters if len(c) == 2)
        assert merged[0] == 1  # highest priority becomes representative

    def test_no_chaining(self):
        # a~b and b~c are close, but a and c are 360 m apart: c must not be pulled into a's cluster.
        names = ["apex hospital"] * 3
        cats = ["hospital"] * 3
        lons = np.array([77.0, 77.0018, 77.0037])
        lats = np.array([28.0, 28.0, 28.0])
        clusters, _ = find_duplicates(names, cats, lons, lats)
        assert max(len(c) for c in clusters) == 2

    def test_empty_and_single(self):
        assert find_duplicates([], [], np.array([]), np.array([]))[0] == []
        clusters, _ = find_duplicates(["a"], ["clinic"], np.array([77.0]), np.array([28.0]))
        assert clusters == [[0]]
