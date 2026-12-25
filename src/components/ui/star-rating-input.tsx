"use client";

import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import { useLanguage } from "@/components/language/language-context";
import { formatStars, StarGlyphs, starsLabel } from "./star-rating";

const MAX_STARS = 5;
const STAR_STEP = 0.5;

const clampStars = (stars: number): number => Math.min(MAX_STARS, Math.max(STAR_STEP, stars));

// The half star under the pointer: the left half of a star picks x.5, the right half picks the
// whole star, and anything left of the first star still picks the lowest rating.
export const starsAtPointer = (offsetX: number, width: number): number => {
  if (width <= 0) return MAX_STARS;
  const halves = Math.ceil((offsetX / width) * MAX_STARS * 2);
  return clampStars(halves * STAR_STEP);
};

export const starsForKey = (key: string, current: number): number | null => {
  if (key === "ArrowRight" || key === "ArrowUp") return clampStars(current + STAR_STEP);
  if (key === "ArrowLeft" || key === "ArrowDown") return clampStars(current - STAR_STEP);
  if (key === "Home") return STAR_STEP;
  if (key === "End") return MAX_STARS;
  return null;
};

type StarRatingInputProps = {
  id: string;
  value: number;
  onChange: (stars: number) => void;
  labelledBy: string;
};

/** A rating picker in half stars: click or drag across the stars, or use the arrow keys. */
export function StarRatingInput({ id, value, onChange, labelledBy }: StarRatingInputProps) {
  const isDragging = useRef(false);
  const language = useLanguage();

  const pickAt = (event: PointerEvent<HTMLSpanElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    onChange(starsAtPointer(event.clientX - rect.left, rect.width));
  };

  const onPointerDown = (event: PointerEvent<HTMLSpanElement>) => {
    isDragging.current = true;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    pickAt(event);
  };

  const onPointerMove = (event: PointerEvent<HTMLSpanElement>) => {
    if (isDragging.current) pickAt(event);
  };

  const onPointerEnd = () => {
    isDragging.current = false;
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = starsForKey(event.key, value);
    if (next === null) return;
    event.preventDefault();
    onChange(next);
  };

  return (
    <div
      id={id}
      className="ui-star-input"
      role="slider"
      tabIndex={0}
      aria-labelledby={labelledBy}
      aria-valuemin={STAR_STEP}
      aria-valuemax={MAX_STARS}
      aria-valuenow={value}
      aria-valuetext={starsLabel(value, language)}
      onKeyDown={onKeyDown}
    >
      <span
        className="ui-star-input-track"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
      >
        <StarGlyphs stars={value} />
      </span>
      <span className="ui-star-input-value data-text" aria-hidden="true">
        {formatStars(value)}
      </span>
    </div>
  );
}
