"use client";

import {
  useEffect,
  useRef,
  useState,
  type ElementType,
  type HTMLAttributes,
  type RefObject,
} from "react";

// Absorbs the scroll-snap rest offset from a rail's inline padding.
const SNAP_RAIL_TOLERANCE_PX = 12;

export type SideScrollEdges = {
  atStart: boolean;
  atEnd: boolean;
  fitsWithoutScrolling: boolean;
  isMeasured: boolean;
};

const UNMEASURED_EDGES: SideScrollEdges = {
  atStart: true,
  atEnd: false,
  fitsWithoutScrolling: false,
  isMeasured: false,
};

const readEdgesOf = (el: HTMLElement, tolerancePx: number): SideScrollEdges => ({
  atStart: el.scrollLeft <= tolerancePx,
  atEnd: el.scrollLeft >= el.scrollWidth - el.clientWidth - tolerancePx,
  fitsWithoutScrolling: el.scrollWidth <= el.clientWidth,
  isMeasured: true,
});

const areSameEdges = (a: SideScrollEdges, b: SideScrollEdges): boolean =>
  a.atStart === b.atStart &&
  a.atEnd === b.atEnd &&
  a.fitsWithoutScrolling === b.fitsWithoutScrolling &&
  a.isMeasured === b.isMeasured;

/**
 * Calls onChange when the row or what it holds changes width, and returns the function that stops
 * it. Without ResizeObserver only a window resize is heard.
 */
function watchWidths(row: HTMLElement, onChange: () => void): () => void {
  if (typeof ResizeObserver === "undefined") {
    window.addEventListener("resize", onChange);
    return () => window.removeEventListener("resize", onChange);
  }
  const widthObserver = new ResizeObserver(onChange);
  const observeItems = () =>
    Array.from(row.children).forEach((item) => widthObserver.observe(item));
  widthObserver.observe(row);
  observeItems();
  // A new item changes what the row holds without resizing the items that were there.
  const itemsObserver = new MutationObserver(() => {
    observeItems();
    onChange();
  });
  itemsObserver.observe(row, { childList: true });
  return () => {
    widthObserver.disconnect();
    itemsObserver.disconnect();
  };
}

/**
 * Where a sideways scrolling element rests, kept current on scroll and when the element or what it
 * holds changes width. An edge counts as reached within tolerancePx of it.
 */
export function useSideScrollEdges(
  ref: RefObject<HTMLElement | null>,
  tolerancePx = SNAP_RAIL_TOLERANCE_PX,
): SideScrollEdges {
  const [edges, setEdges] = useState(UNMEASURED_EDGES);

  useEffect(() => {
    const row = ref.current;
    if (!row) return;
    const updateEdges = () => {
      const measured = readEdgesOf(row, tolerancePx);
      setEdges((current) => (areSameEdges(current, measured) ? current : measured));
    };
    updateEdges();
    row.addEventListener("scroll", updateEdges, { passive: true });
    const stopWatchingWidths = watchWidths(row, updateEdges);
    return () => {
      row.removeEventListener("scroll", updateEdges);
      stopWatchingWidths();
    };
  }, [ref, tolerancePx]);

  return edges;
}

type SideScrollRowProps = HTMLAttributes<HTMLElement> & {
  as?: ElementType;
  // For a row whose owner also needs the element, for example to scroll the current item into view.
  rowRef?: RefObject<HTMLElement | null>;
};

/** A row that slides sideways. It marks the sides that have more hidden, for the fade hint. */
export function SideScrollRow({ as = "div", rowRef, children, ...rowProps }: SideScrollRowProps) {
  const ownRef = useRef<HTMLElement>(null);
  const elementRef = rowRef ?? ownRef;
  const { atStart, atEnd, fitsWithoutScrolling, isMeasured } = useSideScrollEdges(elementRef);
  const Tag = as;

  // Until the row is measured the edges are guesses, and a guess must not fade a row that fits.
  const marksEdges = isMeasured && !fitsWithoutScrolling;

  return (
    <Tag
      {...rowProps}
      ref={elementRef}
      data-more-before={marksEdges && !atStart ? "true" : undefined}
      data-more-after={marksEdges && !atEnd ? "true" : undefined}
    >
      {children}
    </Tag>
  );
}
