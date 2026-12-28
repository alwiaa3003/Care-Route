import numpy as np

from careroute_pipeline.clustering import label_cluster, weighted_dbscan


def _blob(cx, cy, n, spacing=1000.0):
    g = np.arange(n) * spacing
    xx, yy = np.meshgrid(g + cx, g + cy)
    return xx.ravel(), yy.ravel()


class TestWeightedDbscan:
    def test_population_weight_decides_core_cells(self):
        x1, y1 = _blob(0, 0, 4)
        x2, y2 = _blob(100_000, 0, 4)
        x = np.concatenate([x1, x2])
        y = np.concatenate([y1, y2])
        w = np.concatenate([np.full(16, 500.0), np.full(16, 100.0)])
        labels = weighted_dbscan(x, y, w, eps_m=5000, min_weight=5000.0, cell_m=1000)
        assert (labels[:16] == 0).all()
        assert (labels[16:] == -1).all()

    def test_empty(self):
        assert weighted_dbscan(np.array([]), np.array([]), np.array([]), 5000, 5000, 1000).size == 0


class TestLabels:
    def test_evidence_gap(self):
        label, conf, reason, _ = label_cluster("confirmed", 0.7, None)
        assert label == "data_gap" and "service information" in reason

    def test_mapping_gap(self):
        label, _, reason, _ = label_cluster("including_expected", None, 0.3)
        assert label == "data_gap" and "30%" in reason

    def test_underserved_confidence(self):
        assert label_cluster("including_expected", None, 0.9)[:2] == ("underserved", "high")
        assert label_cluster("including_expected", None, 0.6)[:2] == ("underserved", "medium")
        assert label_cluster("including_expected", None, None)[:2] == ("underserved", "medium")
        assert label_cluster("confirmed", 0.1, None)[:2] == ("underserved", "medium")


class TestDisplayOutline:
    def test_closes_single_cell_holes_and_keeps_large_ones(self):
        from shapely.geometry import box
        from shapely.ops import unary_union

        from careroute_pipeline.clustering import display_outline

        cells = [box(x * 1000, y * 1000, (x + 1) * 1000, (y + 1) * 1000)
                 for x in range(10) for y in range(10)
                 if (x, y) != (2, 2) and not (5 <= x <= 7 and 5 <= y <= 7)]
        out = display_outline(unary_union(cells))
        assert out.geom_type == "MultiPolygon"
        assert len(out.geoms) == 1
        assert len(out.geoms[0].interiors) == 1
        assert abs(out.area - (100 - 9) * 1e6) < 0.5e6

    def test_bridges_diagonal_cells_into_one_shape(self):
        from shapely.geometry import box
        from shapely.ops import unary_union

        from careroute_pipeline.clustering import display_outline

        cells = unary_union([box(0, 0, 1000, 1000), box(1000, 1000, 2000, 2000)])
        assert len(display_outline(cells).geoms) == 1
