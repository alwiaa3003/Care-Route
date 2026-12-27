import { thresholdsFor, type DistrictAccessRow } from "@careroute/shared";
import type { Feature, FeatureCollection as GeoJsonFC, Geometry } from "geojson";
import type { GeoJSONSource, MapLayerMouseEvent, Map as MapLibreMap, VectorTileSource } from "maplibre-gl";
import { useEffect, useMemo, useRef, useState } from "react";
import { absoluteApiUrl, toQueryString, type Combo, type FeatureCollection } from "../api/client";
import { ACCESS_COLORS, CLUSTER_LINE, INK } from "../lib/colors";
import { useLatest } from "../lib/useLatest";
import { BaseMap, firstSymbolLayerId, useMap } from "../map/BaseMap";
import { BEYOND_BREAKS, MINUTE_BREAKS, UNREACHABLE_MINUTES, districtValue, metricInfo, stepExpression, tileShareField, type MetricKey } from "./metrics";

/** Hexagons replace the district layer from this zoom (the API serves them from zoom 6). */
export const HEX_MIN_ZOOM = 7;

type DistrictProps = { id: number; name: string; stateId: number; state: string };

export type Selection = { kind: "district"; id: number } | { kind: "cluster"; id: number } | null;

const NODATA = ACCESS_COLORS.no_data;

function addHatchPattern(map: MapLibreMap) {
  if (map.hasImage("hatch")) return;
  const size = 8;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const onLine = (x + y) % size < 2;
      const [r, g, b] = onLine ? [0xb9, 0xb1, 0xa5] : [0xf3, 0xef, 0xe8];
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    }
  }
  map.addImage("hatch", { width: size, height: size, data });
}

function colorExpression(metric: MetricKey, input: "district" | "hex", limited: number): unknown {
  if (metric === "access") {
    const cls = input === "district" ? ["get", "cls"] : ["get", "access_class"];
    return ["match", cls, "good", ACCESS_COLORS.good, "limited", ACCESS_COLORS.limited, "poor", ACCESS_COLORS.poor, NODATA];
  }
  if (metric === "minutes") {
    const v = input === "district" ? ["get", "num"] : ["coalesce", ["get", "minutes_median"], UNREACHABLE_MINUTES];
    return stepExpression(v, MINUTE_BREAKS);
  }
  const v = input === "district" ? ["get", "num"] : ["-", 1, ["coalesce", ["get", tileShareField(limited)], 0]];
  return stepExpression(v, BEYOND_BREAKS);
}

function comboQuery(c: Combo) {
  return toQueryString({ service: c.service, mode: c.mode, scope: c.scope });
}

interface LayersProps {
  combo: Combo;
  metric: MetricKey;
  boundaries: FeatureCollection<DistrictProps>;
  rows: DistrictAccessRow[];
  showClusters: boolean;
  selection: Selection;
  fit: [number, number, number, number] | null;
  onSelect: (s: Selection) => void;
  onHover: (h: { x: number; y: number; districtId: number } | null) => void;
}

function InsightsLayers({ combo, metric, boundaries, rows, showClusters, selection, fit, onSelect, onHover }: LayersProps) {
  const map = useMap();
  const limited = thresholdsFor(combo.service).limited;
  const onSelectRef = useLatest(onSelect);
  const onHoverRef = useLatest(onHover);

  const data = useMemo<GeoJsonFC>(() => {
    const byId = new Map(rows.map((r) => [r.districtId, r]));
    return {
      type: "FeatureCollection",
      features: boundaries.features.map((f): Feature<Geometry> => {
        const row = byId.get(f.properties.id);
        const value = row ? districtValue(row, metric, combo.service) : null;
        return {
          type: "Feature",
          id: f.properties.id,
          geometry: f.geometry,
          properties: {
            ...f.properties,
            cls: row?.accessClass ?? "no_data",
            num: typeof value === "number" ? value : null,
            nodata: !row || value === null,
          },
        };
      }),
    };
  }, [boundaries, rows, metric, combo.service]);

  const initialData = useRef(data);
  const hexUrl = absoluteApiUrl(`/tiles/access/{z}/{x}/{y}.mvt${comboQuery(combo)}`);
  const clusterUrl = absoluteApiUrl(`/tiles/clusters/{z}/{x}/{y}.mvt${comboQuery(combo)}`);
  const initialUrls = useRef({ hexUrl, clusterUrl });

  // Sources and layers (once).
  useEffect(() => {
    addHatchPattern(map);
    const before = firstSymbolLayerId(map);
    map.addSource("districts", { type: "geojson", data: initialData.current, promoteId: "id" });
    map.addSource("access", {
      type: "vector",
      tiles: [initialUrls.current.hexUrl],
      minzoom: 6,
      maxzoom: 10,
      attribution: "CareRoute analysis; WorldPop; Malaria Atlas Project",
    });
    map.addSource("clusters", { type: "vector", tiles: [initialUrls.current.clusterUrl], minzoom: 0, maxzoom: 10 });

    map.addLayer({ id: "district-fill", type: "fill", source: "districts", paint: { "fill-color": NODATA } }, before);
    map.addLayer(
      {
        id: "district-nodata",
        type: "fill",
        source: "districts",
        filter: ["==", ["get", "nodata"], true],
        paint: {
          "fill-pattern": "hatch",
          "fill-opacity": ["interpolate", ["linear"], ["zoom"], HEX_MIN_ZOOM - 0.5, 1, HEX_MIN_ZOOM, 0.15] as never,
        },
      },
      before,
    );
    map.addLayer(
      {
        id: "hex-fill",
        type: "fill",
        source: "access",
        "source-layer": "access",
        minzoom: HEX_MIN_ZOOM,
        paint: { "fill-color": NODATA, "fill-opacity": 0.9 },
      },
      before,
    );
    map.addLayer(
      {
        id: "hex-nodata",
        type: "fill",
        source: "access",
        "source-layer": "access",
        minzoom: HEX_MIN_ZOOM,
        filter: ["==", ["get", "access_class"], "no_data"],
        paint: { "fill-pattern": "hatch" },
      },
      before,
    );
    map.addLayer(
      {
        id: "district-line",
        type: "line",
        source: "districts",
        paint: {
          "line-color": "#ffffff",
          "line-width": ["interpolate", ["linear"], ["zoom"], 4, 0.3, 8, 1.2] as never,
          "line-opacity": 0.9,
        },
      },
      before,
    );
    map.addLayer(
      {
        id: "cluster-fill",
        type: "fill",
        source: "clusters",
        "source-layer": "clusters",
        paint: {
          "fill-color": ["match", ["get", "label"], "underserved", CLUSTER_LINE.underserved, CLUSTER_LINE.data_gap] as never,
          "fill-opacity": ["match", ["get", "label"], "underserved", 0.16, 0.06] as never,
        },
      },
      before,
    );
    map.addLayer(
      {
        id: "cluster-line",
        type: "line",
        source: "clusters",
        "source-layer": "clusters",
        filter: ["==", ["get", "label"], "underserved"],
        paint: { "line-color": CLUSTER_LINE.underserved, "line-width": 1.2 },
      },
      before,
    );
    map.addLayer(
      {
        id: "cluster-line-gap",
        type: "line",
        source: "clusters",
        "source-layer": "clusters",
        filter: ["==", ["get", "label"], "data_gap"],
        paint: { "line-color": CLUSTER_LINE.data_gap, "line-width": 1.2, "line-dasharray": [2, 1.5] },
      },
      before,
    );
    map.addLayer(
      {
        id: "district-hover",
        type: "line",
        source: "districts",
        paint: {
          "line-color": INK,
          "line-width": ["case", ["boolean", ["feature-state", "hover"], false], 1.5, 0] as never,
        },
      },
      before,
    );
    map.addLayer(
      {
        id: "district-selected",
        type: "line",
        source: "districts",
        filter: ["==", ["id"], -1],
        paint: { "line-color": INK, "line-width": 2.5 },
      },
      before,
    );
    map.addLayer(
      {
        id: "cluster-selected",
        type: "line",
        source: "clusters",
        "source-layer": "clusters",
        filter: ["==", ["id"], -1],
        paint: { "line-color": INK, "line-width": 2.5 },
      },
      before,
    );

    let hovered: number | null = null;
    const setHover = (id: number | null) => {
      if (hovered !== null) map.setFeatureState({ source: "districts", id: hovered }, { hover: false });
      hovered = id;
      if (id !== null) map.setFeatureState({ source: "districts", id }, { hover: true });
    };
    const onMove = (e: MapLayerMouseEvent) => {
      const id = e.features?.[0]?.id;
      if (typeof id !== "number") return;
      if (id !== hovered) setHover(id);
      map.getCanvas().style.cursor = "pointer";
      onHoverRef.current({ x: e.point.x, y: e.point.y, districtId: id });
    };
    const onLeave = () => {
      setHover(null);
      map.getCanvas().style.cursor = "";
      onHoverRef.current(null);
    };
    const onClick = (e: MapLayerMouseEvent) => {
      const cluster = map.getLayer("cluster-fill")
        ? map.queryRenderedFeatures(e.point, { layers: ["cluster-fill"] })[0]
        : undefined;
      if (cluster && typeof cluster.id === "number" && map.getLayoutProperty("cluster-fill", "visibility") !== "none") {
        onSelectRef.current({ kind: "cluster", id: cluster.id });
        return;
      }
      const district = map.queryRenderedFeatures(e.point, { layers: ["district-fill"] })[0];
      if (district && typeof district.id === "number") onSelectRef.current({ kind: "district", id: district.id });
    };
    map.on("mousemove", "district-fill", onMove);
    map.on("mouseleave", "district-fill", onLeave);
    map.on("click", onClick);

    return () => {
      map.off("mousemove", "district-fill", onMove);
      map.off("mouseleave", "district-fill", onLeave);
      map.off("click", onClick);
      if (!map.getStyle()) return;
      for (const id of [
        "cluster-selected",
        "district-selected",
        "district-hover",
        "cluster-line-gap",
        "cluster-line",
        "cluster-fill",
        "district-line",
        "hex-nodata",
        "hex-fill",
        "district-nodata",
        "district-fill",
      ]) {
        if (map.getLayer(id)) map.removeLayer(id);
      }
      for (const id of ["clusters", "access", "districts"]) if (map.getSource(id)) map.removeSource(id);
    };
  }, [map, onSelectRef, onHoverRef]);

  useEffect(() => {
    (map.getSource("districts") as GeoJSONSource | undefined)?.setData(data);
  }, [map, data]);

  useEffect(() => {
    (map.getSource("access") as VectorTileSource | undefined)?.setTiles([hexUrl]);
  }, [map, hexUrl]);

  useEffect(() => {
    (map.getSource("clusters") as VectorTileSource | undefined)?.setTiles([clusterUrl]);
  }, [map, clusterUrl]);

  useEffect(() => {
    map.setPaintProperty("district-fill", "fill-color", colorExpression(metric, "district", limited) as never);
    map.setPaintProperty("hex-fill", "fill-color", colorExpression(metric, "hex", limited) as never);
    map.setPaintProperty("district-fill", "fill-opacity", [
      "interpolate",
      ["linear"],
      ["zoom"],
      HEX_MIN_ZOOM - 0.5,
      0.9,
      HEX_MIN_ZOOM,
      0.15,
    ] as never);
  }, [map, metric, limited]);

  useEffect(() => {
    const v = showClusters ? "visible" : "none";
    for (const id of ["cluster-fill", "cluster-line", "cluster-line-gap", "cluster-selected"]) {
      map.setLayoutProperty(id, "visibility", v);
    }
  }, [map, showClusters]);

  useEffect(() => {
    map.setFilter("district-selected", ["==", ["id"], selection?.kind === "district" ? selection.id : -1]);
    map.setFilter("cluster-selected", ["==", ["id"], selection?.kind === "cluster" ? selection.id : -1]);
  }, [map, selection]);

  const fitKey = fit?.join(",");
  useEffect(() => {
    if (!fit) return;
    map.fitBounds(
      [
        [fit[0], fit[1]],
        [fit[2], fit[3]],
      ],
      { padding: 32, maxZoom: 9, duration: 700 },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refit only when the target bounds change
  }, [map, fitKey]);

  return null;
}

export interface InsightsMapProps extends Omit<LayersProps, "onHover"> {
  rowsById: Map<number, DistrictAccessRow>;
  describe: (row: DistrictAccessRow | undefined) => string;
}

export function InsightsMap({ rowsById, describe, ...props }: InsightsMapProps) {
  const [hover, setHover] = useState<{ x: number; y: number; districtId: number } | null>(null);
  const info = metricInfo(props.metric, props.combo.service);
  const hoverRow = hover ? rowsById.get(hover.districtId) : undefined;
  const hoverName =
    hover && props.boundaries.features.find((f) => f.properties.id === hover.districtId)?.properties;

  return (
    <BaseMap
      label="Map of access to the selected service by district"
      overlay={
        <>
          <div className="map-legend">
            <h3>{info.title}</h3>
            <ul>
              {info.legend.map((item) => (
                <li key={item.label}>
                  <span className={`swatch${item.hatch ? " swatch--hatch" : ""}`} style={item.hatch ? undefined : { background: item.color }} />
                  {item.label}
                </li>
              ))}
            </ul>
            {props.showClusters && (
              <ul className="map-legend__clusters">
                <li>
                  <span className="swatch swatch--outline" style={{ color: CLUSTER_LINE.underserved }} />
                  Underserved area
                </li>
                <li>
                  <span className="swatch swatch--outline swatch--dashed" style={{ color: CLUSTER_LINE.data_gap }} />
                  Likely data gap
                </li>
              </ul>
            )}
            <p className="map-legend__note">Zoom in past district level to see ~6 km hexagons.</p>
          </div>
          {hover && hoverName && (
            <div className="map-hover" style={{ left: hover.x + 14, top: hover.y + 14 }} aria-hidden="true">
              <strong>{hoverName.name}</strong>
              <span>{hoverName.state}</span>
              <span>{describe(hoverRow)}</span>
            </div>
          )}
        </>
      }
    >
      <InsightsLayers {...props} onHover={setHover} />
    </BaseMap>
  );
}
