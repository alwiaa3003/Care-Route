import { useCallback, useState } from "react";

export interface DevicePosition {
  lat: number;
  lon: number;
  accuracyM: number;
}

export type GeoState =
  | { status: "idle" }
  | { status: "locating" }
  | { status: "error"; message: string };

const MESSAGES: Record<number, string> = {
  1: "Location permission was declined. You can search for a place instead.",
  2: "Your location could not be determined. Try again, or search for a place instead.",
  3: "Finding your location took too long. Try again, or search for a place instead.",
};

/**
 * One-shot browser geolocation, only ever called after the user has agreed in the consent step.
 * The position is returned to the caller and kept in memory only (never stored or put in the URL).
 */
export function useGeolocation() {
  const [state, setState] = useState<GeoState>({ status: "idle" });

  const locate = useCallback((): Promise<DevicePosition | null> => {
    if (!("geolocation" in navigator)) {
      setState({ status: "error", message: "This browser cannot share a location. Search for a place instead." });
      return Promise.resolve(null);
    }
    setState({ status: "locating" });
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setState({ status: "idle" });
          resolve({ lat: pos.coords.latitude, lon: pos.coords.longitude, accuracyM: pos.coords.accuracy });
        },
        (err) => {
          setState({ status: "error", message: MESSAGES[err.code] ?? MESSAGES[2]! });
          resolve(null);
        },
        { enableHighAccuracy: false, timeout: 15_000, maximumAge: 60_000 },
      );
    });
  }, []);

  const reset = useCallback(() => setState({ status: "idle" }), []);
  return { state, locate, reset };
}
