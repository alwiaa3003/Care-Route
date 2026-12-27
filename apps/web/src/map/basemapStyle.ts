import type { StyleSpecification } from "maplibre-gl";

/**
 * Basemap: OpenFreeMap "Positron" (free, no API key; OpenMapTiles schema, OpenStreetMap data).
 *
 * Its international boundary layers are removed and India's boundaries are drawn from the Survey of
 * India data loaded by the pipeline instead (see BaseMap), so the map shows India's official boundaries.
 */
export const BASEMAP_STYLE_URL = "https://tiles.openfreemap.org/styles/positron";

export const BOUNDARY_ATTRIBUTION = "Boundaries: Survey of India (via DataMeet)";

/** Font stack available from the basemap's glyph server, for our own labels. */
export const LABEL_FONT = ["Noto Sans Bold"];

export const INDIA_BOUNDS: [[number, number], [number, number]] = [
  [68.1, 6.5],
  [97.4, 37.1],
];

export interface BasemapResult {
  style: StyleSpecification;
  /** False when the basemap could not be loaded and a plain background is used instead. */
  available: boolean;
}

/** Drop the basemap's own boundary lines (disputed-area depictions differ from India's official position). */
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
      cached = null; // try again next time a map is opened
      return { style: fallbackStyle(), available: false };
    });
  return cached;
}
