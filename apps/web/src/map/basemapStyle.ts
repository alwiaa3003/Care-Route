import type { StyleSpecification } from "maplibre-gl";

export const BASEMAP_STYLE_URL = "https://tiles.openfreemap.org/styles/positron";

export const BOUNDARY_ATTRIBUTION = "Boundaries: Survey of India (via DataMeet)";

export const LABEL_FONT = ["Noto Sans Bold"];

export const INDIA_BOUNDS: [[number, number], [number, number]] = [
  [68.1, 6.5],
  [97.4, 37.1],
];

export interface BasemapResult {
  style: StyleSpecification;
  available: boolean;
}

export function prepareStyle(style: StyleSpecification): StyleSpecification {
  return {
    ...style,
    layers: style.layers.filter((layer) => !("source-layer" in layer && layer["source-layer"] === "boundary")),
  };
}

export function fallbackStyle(): StyleSpecification {
  return {
    version: 8,
    glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
    sources: {},
    layers: [{ id: "background", type: "background", paint: { "background-color": "#eef0ec" } }],
  };
}

let cached: Promise<BasemapResult> | null = null;

export function loadBasemap(fetchImpl: typeof fetch = fetch): Promise<BasemapResult> {
  cached ??= fetchImpl(BASEMAP_STYLE_URL)
    .then(async (res) => {
      if (!res.ok) throw new Error(`basemap style ${res.status}`);
      return { style: prepareStyle((await res.json()) as StyleSpecification), available: true };
    })
    .catch(() => {
      cached = null;
      return { style: fallbackStyle(), available: false };
    });
  return cached;
}
