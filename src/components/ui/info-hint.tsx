"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Icon } from "./icon";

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
  const [isOpen, setIsOpen] = useState(false);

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
      <span role="tooltip" id={bubbleId} className="info-hint-bubble">
        {text}
      </span>
    </span>
  );
}
