import pytest

from careroute_pipeline import run_all as ra


def test_steps_run_in_dependency_order():
    names = [n for n, _ in ra.STEPS]
    assert names == ["boundaries", "extract-osm", "facilities", "laqshya", "hdi", "population", "accessibility", "clusters",
                     "load"]


def test_run_all_stops_at_first_failure():
    ran = []

    def ok(name):
        return lambda: ran.append(name)

    def boom():
        raise RuntimeError("step failed")

    with pytest.raises(RuntimeError):
        ra.run_all([("a", ok("a")), ("b", boom), ("c", ok("c"))])
    assert ran == ["a"]


def test_run_all_reports_timings():
    timings = ra.run_all([("a", lambda: None), ("b", lambda: None)])
    assert [n for n, _ in timings] == ["a", "b"]
    assert all(t >= 0 for _, t in timings)
