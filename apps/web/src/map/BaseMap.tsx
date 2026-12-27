import "maplibre-gl/dist/maplibre-gl.css";
import {
  Map as MapLibreMap,
  NavigationControl,
  ScaleControl,
  setWorkerUrl,
  type FitBoundsOptions,
  type LngLatBoundsLike,
} from "maplibre-gl";
import maplibreWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import type { FeatureCollection as GeoJsonFeatureCollection } from "geojson";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "../api/client";
import { BOUNDARY_ATTRIBUTION, INDIA_BOUNDS, loadBasemap } from "./basemapStyle";

// MapLibre 6 locates its worker relative to its own module URL, which bundling breaks; point it at the
// worker file that Vite emits as an asset instead.
setWorkerUrl(maplibreWorkerUrl);

const MapContext = createContext<MapLibreMap | null>(null);

/** The MapLibre map of the nearest BaseMap; only available to children rendered after the map loaded. */
export function useMap(): MapLibreMap {
  const map = useContext(MapContext);
  if (!map) throw new Error("useMap must be used inside a loaded <BaseMap>");
  return map;
}

/** Id of the first label layer, so data layers can be inserted beneath the basemap's labels. */
export function firstSymbolLayerId(map: MapLibreMap): string | undefined {
  return map.getStyle().layers.find((l) => l.type === "symbol")?.id;
}

let stateBoundaries: ReturnType<typeof api.stateBoundaries> | null = null;

function addStateBoundaries(map: MapLibreMap): void {
  stateBoundaries ??= api.stateBoundaries().catch((err: unknown) => {
    stateBoundaries = null;
    throw err;
  });
  void stateBoundaries
    .then((fc) => {
      if (!map.getStyle() || map.getSource("soi-states")) return;
      map.addSource("soi-states", { type: "geojson", data: fc as GeoJsonFeatureCollection, attribution: BOUNDARY_ATTRIBUTION });
      map.addLayer(
        {
          id: "soi-states-line",
          type: "line",
          source: "soi-states",
          paint: {
            "line-color": "#8a8378",
            "line-width": ["interpolate", ["linear"], ["zoom"], 3, 0.6, 8, 1.4],
          },
        },
        firstSymbolLayerId(map),
      );
    })
    .catch(() => {
      // Boundaries are context only; the map is still usable without them.
    });
}

export interface BaseMapProps {
  /** Accessible name for the map region. */
  label: string;
  bounds?: LngLatBoundsLike;
  fitBoundsOptions?: FitBoundsOptions;
  className?: string;
  children?: ReactNode;
  /** Extra overlay UI (legends, status) rendered on top of the map. */
  overlay?: ReactNode;
}

type Status = "loading" | "basemap" | "ready" | "fallback" | "error";

export function BaseMap({ label, bounds = INDIA_BOUNDS, fitBoundsOptions, className, children, overlay }: BaseMapProps) {
  const container = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<MapLibreMap | null>(null);
  const [status, setStatus] = useState<Status>("loading");
  const initialBounds = useRef(bounds);
  const initialFit = useRef(fitBoundsOptions);

  useEffect(() => {
    let cancelled = false;
    let instance: MapLibreMap | null = null;
    void loadBasemap().then(({ style, available }) => {
      if (cancelled || !container.current) return;
      try {
        instance = new MapLibreMap({
          container: container.current,
          style,
          bounds: initialBounds.current,
          fitBoundsOptions: initialFit.current ?? { padding: 24 },
          maxBounds: [
            [50, -5],
            [115, 45],
          ],
          dragRotate: false,
          pitchWithRotate: false,
          touchPitch: false,
          // The basemap's TileJSON supplies its own attribution (OpenFreeMap, OpenMapTiles, OpenStreetMap).
          attributionControl: { compact: true },
        });
      } catch {
        setStatus("error"); // typically: WebGL is not available in this browser
        return;
      }
      instance.touchZoomRotate.disableRotation();
      instance.addControl(new NavigationControl({ showCompass: false }), "top-right");
      instance.addControl(new ScaleControl({ unit: "metric" }), "bottom-right");
      // CareRoute's own layers only need the style, not the basemap tiles (which can take many seconds on a
      // slow connection), so they are added as soon as the style is ready.
      let styleReady = false;
      const onStyleReady = () => {
        if (cancelled || !instance || styleReady) return;
        styleReady = true;
        addStateBoundaries(instance);
        setStatus(available ? "basemap" : "fallback");
        setMap(instance);
      };
      instance.once("style.load", onStyleReady);
      instance.once("load", () => {
        onStyleReady();
        if (!cancelled && available) setStatus("ready");
      });
    });
    return () => {
      cancelled = true;
      instance?.remove();
      setMap(null);
    };
  }, []);

  return (
    <div className={`map ${className ?? ""}`} role="region" aria-label={label}>
      <div ref={container} className="map__canvas" />
      {status === "loading" && (
        <div className="map__status" role="status">
          <span className="spinner" aria-hidden="true" /> Loading map…
        </div>
      )}
      {status === "basemap" && (
        <div className="map__status" role="status">
          <span className="spinner" aria-hidden="true" /> Loading background map…
        </div>
      )}
      {status === "fallback" && (
        <div className="map__status" role="status">
          Background map unavailable; showing CareRoute data only.
        </div>
      )}
      {status === "error" && (
        <div className="state state--error" role="alert">
          The map could not be displayed in this browser (WebGL is required). The lists on this page still work.
        </div>
      )}
      {map && <MapContext.Provider value={map}>{children}</MapContext.Provider>}
      {overlay}
    </div>
  );
}
