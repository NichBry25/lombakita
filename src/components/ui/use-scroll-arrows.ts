"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Arrows for a strip that scrolls sideways: whether each way has more to show, and a shift by
 * three quarters of the strip. When it first draws, the strip opens on the element `startOf` finds.
 */
export function useScrollArrows<T extends HTMLElement>(
  startOf?: (track: T) => Element | null | undefined,
) {
  const trackRef = useRef<T>(null);
  const startOfRef = useRef(startOf);
  const [canGoBack, setCanGoBack] = useState(false);
  const [canGoOn, setCanGoOn] = useState(false);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const readEdges = () => {
      setCanGoBack(track.scrollLeft > 1);
      setCanGoOn(track.scrollLeft + track.clientWidth < track.scrollWidth - 1);
    };
    const start = startOfRef.current?.(track);
    if (start instanceof HTMLElement) track.scrollLeft = start.offsetLeft;
    readEdges();
    track.addEventListener("scroll", readEdges, { passive: true });
    // Without ResizeObserver the arrows follow scrolling only, not a change of width.
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(readEdges);
    observer?.observe(track);
    return () => {
      track.removeEventListener("scroll", readEdges);
      observer?.disconnect();
    };
  }, []);

  const shift = (direction: 1 | -1) => {
    const track = trackRef.current;
    if (!track) return;
    track.scrollBy({ left: direction * track.clientWidth * 0.75, behavior: "smooth" });
  };

  return { trackRef, canGoBack, canGoOn, shift };
}
