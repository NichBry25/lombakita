"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ElementType,
  type HTMLAttributes,
  type RefObject,
} from "react";

// Absorbs the scroll-snap rest offset from a rail's inline padding.
const EDGE_TOLERANCE_PX = 12;

export type SideScrollEdges = {
  atStart: boolean;
  atEnd: boolean;
  fitsWithoutScrolling: boolean;
  isMeasured: boolean;
};

/** Where a sideways scrolling element rests, kept current on scroll and on window resize. */
export function useSideScrollEdges(ref: RefObject<HTMLElement | null>): SideScrollEdges {
  const [atStart, setAtStart] = useState(true);
  const [atEnd, setAtEnd] = useState(false);
  const [fitsWithoutScrolling, setFitsWithoutScrolling] = useState(false);
  const [isMeasured, setIsMeasured] = useState(false);

  const updateEdges = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    setFitsWithoutScrolling(el.scrollWidth <= el.clientWidth);
    setAtStart(el.scrollLeft <= EDGE_TOLERANCE_PX);
    setAtEnd(el.scrollLeft >= el.scrollWidth - el.clientWidth - EDGE_TOLERANCE_PX);
    setIsMeasured(true);
  }, [ref]);

  useEffect(() => {
    const el = ref.current;
    updateEdges();
    el?.addEventListener("scroll", updateEdges, { passive: true });
    window.addEventListener("resize", updateEdges);
    return () => {
      el?.removeEventListener("scroll", updateEdges);
      window.removeEventListener("resize", updateEdges);
    };
  }, [ref, updateEdges]);

  return { atStart, atEnd, fitsWithoutScrolling, isMeasured };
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
