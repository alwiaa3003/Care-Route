import pandas as pd

from careroute_pipeline.travel_validation import summarise


def _df(model, osrm, status=None, band="5-30"):
    status = status or ["ok"] * len(model)
    df = pd.DataFrame({"model_minutes": model, "osrm_minutes": osrm, "status": status, "band": band})
    df["compared"] = df["status"].eq("ok")
    return df


def test_summary_ignores_pairs_without_a_usable_route():
    s = summarise(_df([10, 20, 40, 90], [8, 15, 30, None], ["ok", "ok", "far_from_road", "no_route"]))
    assert s["pairs"] == 4
    assert s["compared"] == 2
    assert s["excluded_far_from_road"] == 1
    assert s["no_route"] == 1


def test_summary_reports_ratio_and_threshold_agreement():
    s = summarise(_df([30, 50, 70, 100], [20, 40, 50, 80]))
    assert abs(s["median_ratio_model_to_osrm"] - 1.325) <= 0.01  # ratios 1.5, 1.25, 1.4, 1.25
    assert s["share_within_factor_1_5"] == 1.0
    # 70 vs 50 minutes falls on opposite sides of 60; the other three agree.
    assert s["agree_on_60_minute_threshold"] == 0.75
    assert s["spearman"] == 1.0


def test_summary_without_comparable_pairs():
    assert summarise(_df([10], [None], ["no_route"])) == {"pairs": 1, "compared": 0}
