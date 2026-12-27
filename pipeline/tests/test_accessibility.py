import numpy as np
import pandas as pd

from careroute_pipeline.accessibility import (
    aggregate,
    band_weights,
    classify,
    supply_sets,
    thresholds_for,
    travel_time,
    weighted_median_by_group,
)
from careroute_pipeline.config import taxonomy


class TestWeightedMedian:
    def test_single_group(self):
        # Half the weight sits at value 10.
        assert weighted_median_by_group(np.zeros(3, int), np.array([5.0, 10.0, 50.0]),
                                        np.array([1.0, 1.0, 0.5]), 1)[0] == 10.0

    def test_groups_and_empty_group(self):
        codes = np.array([1, 0, 1, 0, 1])
        vals = np.array([3.0, 100.0, 1.0, 7.0, 2.0])
        w = np.array([1.0, 0.1, 1.0, 5.0, 1.0])
        out = weighted_median_by_group(codes, vals, w, 3)
        assert out[0] == 7.0 and out[1] == 2.0 and np.isnan(out[2])

    def test_zero_weights_ignored(self):
        out = weighted_median_by_group(np.zeros(2, int), np.array([1.0, 99.0]), np.array([0.0, 1.0]), 1)
        assert out[0] == 99.0


class TestTravelTime:
    def test_straight_corridor_and_barrier(self):
        fr = np.full((3, 6), 2.0)
        fr[:, 3] = np.inf  # impassable column (e.g. outside India)
        tt = travel_time(fr, np.array([1]), np.array([0]))
        assert tt[1, 0] == 0 and tt[1, 1] == 2.0 and tt[1, 2] == 4.0
        assert np.isinf(tt[1, 4])

    def test_no_supply_is_unreachable(self):
        assert np.isinf(travel_time(np.ones((2, 2)), np.array([], int), np.array([], int))).all()


class TestE2sfcaWeights:
    def test_bands(self):
        bands = taxonomy()["analysis"]["e2sfca"]["bands"]
        w = band_weights(np.array([0.0, 15.0, 15.1, 30.0, 59.9, 60.1, np.inf]), bands)
        assert w.tolist() == [1.0, 1.0, np.float32(0.68), np.float32(0.68), np.float32(0.22), 0.0, 0.0]


class TestClassification:
    def test_rule(self):
        good = np.array([0.85, 0.5, 0.2, 0.0])
        limited = np.array([0.95, 0.7, 0.4, 0.0])
        women = np.array([10, 10, 10, 0])
        assert classify(good, limited, women).tolist() == ["good", "limited", "poor", "no_data"]

    def test_emergency_uses_longer_thresholds(self):
        assert thresholds_for("emergency") == {**thresholds_for("emergency"), "good": 60, "limited": 120}
        assert thresholds_for("maternity")["good"] == 30

    def test_aggregate_uses_service_thresholds(self):
        codes = np.array([0, 0, 1])
        mins = np.array([20.0, 50.0, 200.0], dtype="float32")
        pop = np.array([1.0, 1.0, 5.0])
        df = aggregate(codes, 2, mins, pop, np.zeros(3), "emergency")
        assert df.loc[0, "share_within_60"] == 1.0 and df.loc[0, "access_class"] == "good"
        assert df.loc[1, "access_class"] == "poor" and df.loc[1, "share_within_120"] == 0.0
        df = aggregate(codes, 2, mins, pop, np.zeros(3), "maternity")
        assert df.loc[0, "access_class"] == "limited"  # only 50% within 30 minutes


class TestSupply:
    def test_scopes_negation_and_exclusions(self):
        fac = pd.DataFrame({
            "facility_id": ["a", "b", "c", "d", "e"],
            "analysis_excluded": [None, None, None, "restricted_eligibility", None],
        })
        ev = pd.DataFrame([
            {"facility_id": "a", "service": "emergency", "pos_rank": 2, "negated": False},  # reported
            {"facility_id": "b", "service": "emergency", "pos_rank": 1, "negated": False},  # expected
            {"facility_id": "c", "service": "emergency", "pos_rank": 1, "negated": True},   # expected but emergency=no
            {"facility_id": "d", "service": "emergency", "pos_rank": 3, "negated": False},  # restricted eligibility
            {"facility_id": "e", "service": "emergency", "pos_rank": 3, "negated": False},  # verified
        ])
        sets = supply_sets(fac, ev)
        assert sets[("emergency", "confirmed")].tolist() == [0, 4]
        assert sets[("emergency", "including_expected")].tolist() == [0, 1, 4]
        assert sets[("maternity", "confirmed")].tolist() == []
