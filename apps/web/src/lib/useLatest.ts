import { useLayoutEffect, useRef } from "react";

/**
 * A ref that always holds the latest value, for map event handlers registered once. Updated after render
 * (refs must not be written during render), and before any effect or browser event can read it.
 */
export function useLatest<T>(value: T) {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}
