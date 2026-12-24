"use client";

import { useEffect, useRef } from "react";
import { useSideScrollEdges } from "./side-scroll";

// scrollLeft and the widths are rounded apart, so at the very end they can differ by under a pixel.
const ARROW_EDGE_TOLERANCE_PX = 1;

/**
 * Arrows for a strip that scrolls sideways: whether each way has more to show, and a shift by
 * three quarters of the strip. When it first draws, the strip opens on the element `startOf` finds.
 */
export function useScrollArrows<T extends HTMLElement>(
  startOf?: (track: T) => Element | null | undefined,
) {
  const trackRef = useRef<T>(null);
  const startOfRef = useRef(startOf);

  // Declared before the edges are read, so the first read sees the opening position.
  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const start = startOfRef.current?.(track);
    if (start instanceof HTMLElement) track.scrollLeft = start.offsetLeft;
  }, []);

  const { atStart, atEnd, isMeasured } = useSideScrollEdges(trackRef, ARROW_EDGE_TOLERANCE_PX);
  const canGoBack = isMeasured && !atStart;
  const canGoOn = isMeasured && !atEnd;

  const shift = (direction: 1 | -1) => {
    const track = trackRef.current;
    if (!track) return;
    track.scrollBy({ left: direction * track.clientWidth * 0.75, behavior: "smooth" });
  };

  return { trackRef, canGoBack, canGoOn, shift };
}
