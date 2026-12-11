"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { IconButton } from "./button";

type PanelPlacement = { top: string; left: string };

/**
 * The filter control beside a table column's header: an icon button that opens a small panel with
 * the column's filter form. The panel is placed with position: fixed from the button's box, so the
 * table's scroll area cannot clip it, and a press outside it or Esc closes it.
 */
export function ColumnFilter({
  label,
  isActive,
  loading = false,
  children,
}: {
  // Names the button and the panel, for example "Saring waktu".
  label: string;
  // A filter is set on this column, so the button is drawn filled.
  isActive: boolean;
  loading?: boolean;
  // The form, given a function that closes the panel.
  children: (close: () => void) => ReactNode;
}) {
  const [placement, setPlacement] = useState<PanelPlacement | null>(null);
  const rootRef = useRef<HTMLSpanElement>(null);
  const panelId = useId();
  const isOpen = placement !== null;

  useEffect(() => {
    if (!isOpen) return;
    const closeOnPressOutside = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setPlacement(null);
      }
    };
    document.addEventListener("pointerdown", closeOnPressOutside);
    return () => document.removeEventListener("pointerdown", closeOnPressOutside);
  }, [isOpen]);

  const open = () => {
    const box = rootRef.current?.getBoundingClientRect();
    if (!box) return;
    // Kept inside the window: a filter near the right edge opens leftwards as far as it must.
    setPlacement({
      top: `calc(${box.bottom}px + var(--space-2))`,
      left: `min(${box.left}px, calc(100vw - 20rem - var(--page-padding-mobile)))`,
    });
  };

  const close = () => setPlacement(null);

  const closeOnEscape = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    close();
  };

  return (
    <span className="column-filter" ref={rootRef}>
      <IconButton
        icon="sliders"
        label={label}
        variant={isActive ? "fill" : "plain"}
        loading={loading}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-controls={isOpen ? panelId : undefined}
        onClick={() => (isOpen ? close() : open())}
      />
      {isOpen ? (
        <div
          id={panelId}
          role="dialog"
          aria-label={label}
          className="column-filter-panel"
          style={placement}
          onKeyDown={closeOnEscape}
        >
          {children(close)}
        </div>
      ) : null}
    </span>
  );
}
