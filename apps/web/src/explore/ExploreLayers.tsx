import type { CategoryCode, EvidenceLevel, Ownership, ServiceCode } from "@careroute/shared";
import type { LineString } from "geojson";
import {
  LngLatBounds,
  Marker,
  type GeoJSONSource,
  type MapLayerMouseEvent,
  type VectorTileSource,
} from "maplibre-gl";
import { useEffect, useRef } from "react";
import { absoluteApiUrl, toQueryString } from "../api/client";
import { EVIDENCE_COLORS, ROUTE_COLOR } from "../lib/colors";
import { useLatest } from "../lib/useLatest";
import { LABEL_FONT } from "../map/basemapStyle";
import { firstSymbolLayerId, useMap } from "../map/BaseMap";

/** Facility properties carried in the vector tiles. */
export interface TileFacility {
  id: string;
  name: string;
  category: CategoryCode;
  ownership: Ownership;
  evidence: EvidenceLevel;
  lat: number;
  lon: number;
}

export interface FacilityFilters {
  service: ServiceCode;
  categories: CategoryCode[];
  minEvidence?: "verified" | "reported" | "expected";
}

const SOURCE = "facilities";
const DETAIL_MIN_ZOOM = 9; // matches the API's DETAIL_MIN_ZOOM

function tileUrl(f: FacilityFilters): string {
  const qs = toQueryString({ service: f.service, category: f.categories, minEvidence: f.minEvidence });
  return absoluteApiUrl(`/tiles/facilities/{z}/{x}/{y}.mvt${qs}`);
}

const evidenceColor = [
  "match",
  ["get", "evidence"],
  "verified",
  EVIDENCE_COLORS.verified,
  "reported",
  EVIDENCE_COLORS.reported,
  "expected",
  EVIDENCE_COLORS.expected,
  EVIDENCE_COLORS.unknown,
] as const;

const clusterColor = [
  "match",
  ["get", "best_rank"],
  3,
  EVIDENCE_COLORS.verified,
  2,
  EVIDENCE_COLORS.reported,
  1,
  EVIDENCE_COLORS.expected,
  EVIDENCE_COLORS.unknown,
] as const;

export interface FacilityLayerProps {
  filters: FacilityFilters;
  selectedId: string | null;
  onSelect: (f: TileFacility) => void;
  onView: (view: { bbox: [number, number, number, number]; zoom: number }) => void;
}

export function FacilityLayer({ filters, selectedId, onSelect, onView }: FacilityLayerProps) {
  const map = useMap();
  const onSelectRef = useLatest(onSelect);
  const onViewRef = useLatest(onView);
  const initialUrl = useRef(tileUrl(filters));

  useEffect(() => {
    const before = firstSymbolLayerId(map);
    map.addSource(SOURCE, {
      type: "vector",
      tiles: [initialUrl.current],
      minzoom: 0,
      maxzoom: 14,
      attribution: "Facilities © OpenStreetMap contributors",
    });
    map.addLayer(
      {
        id: "facility-clusters",
        type: "circle",
        source: SOURCE,
        "source-layer": "facility_clusters",
        maxzoom: DETAIL_MIN_ZOOM,
        paint: {
          "circle-color": clusterColor as never,
          "circle-opacity": 0.88,
          "circle-radius": ["step", ["get", "count"], 6, 10, 9, 100, 12, 1000, 15] as never,
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 1.5,
        },
      },
      before,
    );
    map.addLayer({
      id: "facility-cluster-count",
      type: "symbol",
      source: SOURCE,
      "source-layer": "facility_clusters",
      maxzoom: DETAIL_MIN_ZOOM,
      filter: [">=", ["get", "count"], 10],
      layout: {
        "text-field": [
          "case",
          [">=", ["get", "count"], 1000],
          ["concat", ["to-string", ["/", ["round", ["/", ["get", "count"], 100]], 10]], "k"],
          ["to-string", ["get", "count"]],
        ] as never,
        "text-font": LABEL_FONT,
        "text-size": 11,
        "text-allow-overlap": false,
      },
      paint: { "text-color": "#ffffff", "text-halo-color": "rgba(29,27,24,0.55)", "text-halo-width": 1 },
    });
    map.addLayer({
      id: "facility-points",
      type: "circle",
      source: SOURCE,
      "source-layer": "facilities",
      minzoom: DETAIL_MIN_ZOOM,
      paint: {
        "circle-color": evidenceColor as never,
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 9, 3.5, 13, 6, 16, 8] as never,
        "circle-stroke-color": "#ffffff",
        "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 9, 1, 13, 2] as never,
      },
    });
    map.addLayer({
      id: "facility-selected",
      type: "circle",
      source: SOURCE,
      "source-layer": "facilities",
      minzoom: DETAIL_MIN_ZOOM,
      filter: ["==", ["get", "id"], ""],
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 9, 8, 16, 13] as never,
        "circle-color": "rgba(0,0,0,0)",
        "circle-stroke-color": ROUTE_COLOR,
        "circle-stroke-width": 3,
      },
    });

    const clickPoint = (e: MapLayerMouseEvent) => {
      const f = e.features?.[0];
      if (!f || f.geometry.type !== "Point") return;
      const [lon, lat] = f.geometry.coordinates as [number, number];
      const p = f.properties as Omit<TileFacility, "lat" | "lon">;
      onSelectRef.current({ ...p, lat, lon });
    };
    const clickCluster = (e: MapLayerMouseEvent) => {
      map.easeTo({ center: e.lngLat, zoom: Math.min(map.getZoom() + 2, DETAIL_MIN_ZOOM + 0.5) });
    };
    const pointer = () => (map.getCanvas().style.cursor = "pointer");
    const clear = () => (map.getCanvas().style.cursor = "");
    const emitView = () => {
      const b = map.getBounds();
      onViewRef.current({ bbox: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], zoom: map.getZoom() });
    };
    map.on("click", "facility-points", clickPoint);
    map.on("click", "facility-clusters", clickCluster);
    for (const id of ["facility-points", "facility-clusters"]) {
      map.on("mouseenter", id, pointer);
      map.on("mouseleave", id, clear);
    }
    map.on("moveend", emitView);
    emitView();

    return () => {
      map.off("click", "facility-points", clickPoint);
      map.off("click", "facility-clusters", clickCluster);
      for (const id of ["facility-points", "facility-clusters"]) {
        map.off("mouseenter", id, pointer);
        map.off("mouseleave", id, clear);
      }
      map.off("moveend", emitView);
      if (!map.getStyle()) return;
      for (const id of ["facility-selected", "facility-points", "facility-cluster-count", "facility-clusters"]) {
        if (map.getLayer(id)) map.removeLayer(id);
      }
      if (map.getSource(SOURCE)) map.removeSource(SOURCE);
    };
  }, [map, onSelectRef, onViewRef]);

  const url = tileUrl(filters);
  useEffect(() => {
    (map.getSource(SOURCE) as VectorTileSource | undefined)?.setTiles([url]);
  }, [map, url]);

  useEffect(() => {
    if (map.getLayer("facility-selected")) map.setFilter("facility-selected", ["==", ["get", "id"], selectedId ?? ""]);
  }, [map, selectedId]);

  return null;
}

/** The user's starting point. Kept only in memory; never sent anywhere except with a request they make. */
export function OriginMarker({ lat, lon }: { lat: number; lon: number }) {
  const map = useMap();
  useEffect(() => {
    const el = document.createElement("div");
    el.className = "origin-marker";
    el.setAttribute("role", "img");
    el.setAttribute("aria-label", "Your starting point");
    const marker = new Marker({ element: el }).setLngLat([lon, lat]).addTo(map);
    return () => {
      marker.remove();
    };
  }, [map, lat, lon]);
  return null;
}

export interface NumberedPoint {
  id: string;
  label: string;
  name: string;
  lat: number;
  lon: number;
}

export function NumberedMarkers({ points, onClick }: { points: NumberedPoint[]; onClick: (id: string) => void }) {
  const map = useMap();
  const onClickRef = useLatest(onClick);
  useEffect(() => {
    const markers = points.map((p) => {
      const el = document.createElement("button");
      el.type = "button";
      el.className = "rec-marker";
      el.textContent = p.label;
      el.setAttribute("aria-label", `Option ${p.label}: ${p.name}`);
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        onClickRef.current(p.id);
      });
      return new Marker({ element: el }).setLngLat([p.lon, p.lat]).addTo(map);
    });
    return () => markers.forEach((m) => m.remove());
  }, [map, points, onClickRef]);
  return null;
}

/** Fits the view to the given points once whenever the set of points changes. */
export function FitTo({ points, maxZoom = 13 }: { points: { lat: number; lon: number }[]; maxZoom?: number }) {
  const map = useMap();
  const key = points.map((p) => `${p.lat.toFixed(4)},${p.lon.toFixed(4)}`).join(";");
  useEffect(() => {
    if (!points.length) return;
    if (points.length === 1) {
      map.easeTo({ center: [points[0]!.lon, points[0]!.lat], zoom: Math.max(map.getZoom(), 11) });
      return;
    }
    const b = new LngLatBounds();
    points.forEach((p) => b.extend([p.lon, p.lat]));
    map.fitBounds(b, { padding: 64, maxZoom, duration: 600 });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refit only when the set of points changes
  }, [map, key]);
  return null;
}

export function RouteLine({ geometry }: { geometry: LineString | null }) {
  const map = useMap();
  useEffect(() => {
    map.addSource("route", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    const before = map.getLayer("facility-points") ? "facility-points" : firstSymbolLayerId(map);
    map.addLayer(
      {
        id: "route-casing",
        type: "line",
        source: "route",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#ffffff", "line-width": 8 },
      },
      before,
    );
    map.addLayer(
      {
        id: "route-line",
        type: "line",
        source: "route",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": ROUTE_COLOR, "line-width": 4 },
      },
      before,
    );
    return () => {
      if (!map.getStyle()) return;
      for (const id of ["route-line", "route-casing"]) if (map.getLayer(id)) map.removeLayer(id);
      if (map.getSource("route")) map.removeSource("route");
    };
  }, [map]);

  useEffect(() => {
    const src = map.getSource("route") as GeoJSONSource | undefined;
    src?.setData(
      geometry
        ? { type: "Feature", geometry, properties: {} }
        : { type: "FeatureCollection", features: [] },
    );
    if (geometry && geometry.coordinates.length > 1) {
      const b = new LngLatBounds();
      geometry.coordinates.forEach((c) => b.extend(c as [number, number]));
      map.fitBounds(b, { padding: 64, maxZoom: 15, duration: 600 });
    }
  }, [map, geometry]);

  return null;
}
