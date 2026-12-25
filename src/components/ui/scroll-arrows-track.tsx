"use client";

import type { ReactNode } from "react";
import { useWords } from "@/components/language/use-words";
import { UI_WORDS } from "@/lib/language/words/ui-words";
import { IconButton } from "./button";
import { joinClassNames } from "./class-names";
import { useScrollArrows } from "./use-scroll-arrows";

/**
 * A line of dates that scrolls sideways, with an arrow at each end of the line while the dates do
 * not fit. The track opens on the element just before the one `startSelector` names. The frame's
 * class sets `--arrow-track-line`, the height of the line from the top of the track, so the arrows
 * sit on it.
 */
export function ScrollArrowsTrack({
  className,
  trackClassName,
  startSelector,
  children,
}: {
  className?: string;
  trackClassName: string;
  startSelector: string;
  children: ReactNode;
}) {
  const { trackRef, canGoBack, canGoOn, shift } = useScrollArrows<HTMLDivElement>(
    (track) => track.querySelector(startSelector)?.previousElementSibling,
  );
  const showsArrows = canGoBack || canGoOn;
  const words = useWords(UI_WORDS).scrollArrows;

  return (
    <div
      className={joinClassNames("arrow-track", className)}
      data-arrows={showsArrows ? "true" : undefined}
    >
      {showsArrows ? (
        <IconButton
          className="arrow-track-arrow"
          icon="arrow-left"
          variant="outline"
          label={words.backName}
          disabled={!canGoBack}
          onClick={() => shift(-1)}
        />
      ) : null}
      <div className={trackClassName} ref={trackRef}>
        {children}
      </div>
      {showsArrows ? (
        <IconButton
          className="arrow-track-arrow"
          icon="arrow-right"
          variant="outline"
          label={words.forwardName}
          disabled={!canGoOn}
          onClick={() => shift(1)}
        />
      ) : null}
    </div>
  );
}
