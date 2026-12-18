"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Icon } from "./icon";

// Room kept between an open bubble and the edge of the screen.
const BUBBLE_SCREEN_MARGIN_PX = 16;

// How far a bubble spanning left..right must slide to sit inside the screen's margin.
function slideToFitScreen(left: number, right: number, screenWidth: number) {
  const overflowLeft = BUBBLE_SCREEN_MARGIN_PX - left;
  if (overflowLeft > 0) return overflowLeft;
  const overflowRight = right - (screenWidth - BUBBLE_SCREEN_MARGIN_PX);
  if (overflowRight > 0) return -overflowRight;
  return 0;
}

// A bubble centred on a ⓘ near a phone's edge would run off the screen, so it slides sideways
// by the --info-hint-shift that the stylesheet reads.
function shiftBubbleOntoScreen(bubble: HTMLElement) {
  bubble.style.setProperty("--info-hint-shift", "0px");
  const { left, right } = bubble.getBoundingClientRect();
  const slide = slideToFitScreen(left, right, document.documentElement.clientWidth);
  bubble.style.setProperty("--info-hint-shift", `${slide}px`);
}

/**
 * The ⓘ beside a label or heading, with its help text in a bubble. The bubble opens on hover, on
 * keyboard focus and on a tap, stays open while the pointer is on the ⓘ or on the bubble, and
 * closes with Esc (WCAG 1.4.13). A field's lock reason goes here too, so a lock never shifts the
 * fields around it. A consent sentence stays out of it and in view.
 */
export function InfoHint({
  text,
  label = "Info",
  id,
  tone = "info",
  align = "center",
}: {
  text: string;
  label?: string;
  // The bubble's id, for a field whose aria-describedby points at the reason in it.
  id?: string;
  // "warning" draws an orange ⚠ for a note about something the action replaces or loses.
  tone?: "info" | "warning";
  // "start" opens the bubble from the ⓘ towards the right, for a ⓘ near a panel's left edge.
  align?: "center" | "start";
}) {
  const generatedId = useId();
  const bubbleId = id ?? generatedId;
  const wrapperRef = useRef<HTMLSpanElement>(null);
  const bubbleRef = useRef<HTMLSpanElement>(null);
  const [isOpen, setIsOpen] = useState(false);

  useLayoutEffect(() => {
    if (isOpen && bubbleRef.current) shiftBubbleOntoScreen(bubbleRef.current);
  }, [isOpen]);

  // A tap opens the bubble without a hover to close it, so a tap anywhere else closes it.
  useEffect(() => {
    if (!isOpen) return;
    const closeOnOutsidePress = (event: PointerEvent) => {
      if (wrapperRef.current?.contains(event.target as Node)) return;
      setIsOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsidePress);
    return () => document.removeEventListener("pointerdown", closeOnOutsidePress);
  }, [isOpen]);

  const closeOnEscape = (event: KeyboardEvent<HTMLSpanElement>) => {
    if (event.key !== "Escape" || !isOpen) return;
    event.stopPropagation();
    setIsOpen(false);
  };

  return (
    <span
      ref={wrapperRef}
      className="info-hint"
      data-tone={tone}
      data-align={align === "start" ? "start" : undefined}
      data-open={isOpen ? "true" : undefined}
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") setIsOpen(true);
      }}
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse") setIsOpen(false);
      }}
      onKeyDown={closeOnEscape}
    >
      <button
        type="button"
        className="info-hint-button"
        aria-label={label}
        aria-describedby={bubbleId}
        aria-expanded={isOpen}
        onFocus={() => setIsOpen(true)}
        onBlur={() => setIsOpen(false)}
        onClick={() => setIsOpen(true)}
      >
        <Icon name={tone === "warning" ? "alert-triangle" : "info"} size="sm" />
      </button>
      <span ref={bubbleRef} role="tooltip" id={bubbleId} className="info-hint-bubble">
        {text}
      </span>
    </span>
  );
}
