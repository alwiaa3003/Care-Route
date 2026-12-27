import numpy as np

from careroute_pipeline.clustering import label_cluster, weighted_dbscan


def _blob(cx, cy, n, spacing=1000.0):
    g = np.arange(n) * spacing
    xx, yy = np.meshgrid(g + cx, g + cy)
    return xx.ravel(), yy.ravel()


class TestWeightedDbscan:
    def test_population_weight_decides_core_cells(self):
        x1, y1 = _blob(0, 0, 4)            # 16 cells x 500 women = 8,000 women
        x2, y2 = _blob(100_000, 0, 4)      # same shape, 16 cells x 100 women = 1,600 women
        x = np.concatenate([x1, x2])
        y = np.concatenate([y1, y2])
        w = np.concatenate([np.full(16, 500.0), np.full(16, 100.0)])
        labels = weighted_dbscan(x, y, w, eps_m=5000, min_weight=5000.0, cell_m=1000)
        assert (labels[:16] == 0).all()     # dense area forms a cluster
        assert (labels[16:] == -1).all()    # sparse area is noise: too few women to call it an area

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
        # Without official counts, confidence is never high.
        assert label_cluster("including_expected", None, None)[:2] == ("underserved", "medium")
        assert label_cluster("confirmed", 0.1, None)[:2] == ("underserved", "medium")


class TestDisplayOutline:
    def test_closes_single_cell_holes_and_keeps_large_ones(self):
        from shapely.geometry import box
        from shapely.ops import unary_union

        from careroute_pipeline.clustering import display_outline

        # A 10x10 km block of 1 km cells with a one-cell hole and a 3x3 km hole.
        cells = [box(x * 1000, y * 1000, (x + 1) * 1000, (y + 1) * 1000)
                 for x in range(10) for y in range(10)
                 if (x, y) != (2, 2) and not (5 <= x <= 7 and 5 <= y <= 7)]
        out = display_outline(unary_union(cells))
        assert out.geom_type == "MultiPolygon"
        assert len(out.geoms) == 1
        assert len(out.geoms[0].interiors) == 1  # the 9 km² hole stays, the 1 km² one is filled
        assert abs(out.area - (100 - 9) * 1e6) < 0.5e6

    def test_bridges_diagonal_cells_into_one_shape(self):
        from shapely.geometry import box
        from shapely.ops import unary_union

        from careroute_pipeline.clustering import display_outline

        cells = unary_union([box(0, 0, 1000, 1000), box(1000, 1000, 2000, 2000)])
        assert len(display_outline(cells).geoms) == 1
