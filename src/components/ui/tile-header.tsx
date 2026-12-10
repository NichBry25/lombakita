import type { ReactNode } from "react";
import { IconButtonLink } from "./button";
import { getBackLabel } from "./page-header";

type TileHeaderProps = {
  // The square before the title: a topic tile, a motif tile or a logo.
  tile: ReactNode;
  title: string;
  // A status pill after the title.
  mark?: ReactNode;
  // One line under the title, beside the tile.
  subLine?: ReactNode;
  backHref?: string;
  // The destination page's own title. Without it the arrow is named "Kembali".
  backName?: string;
};

/** The header of the redesigned pages: an optional back arrow, then the tile, the title and its line. */
export function TileHeader({ tile, title, mark, subLine, backHref, backName }: TileHeaderProps) {
  return (
    <header className="tile-header">
      {backHref ? (
        <IconButtonLink
          href={backHref}
          icon="arrow-left"
          variant="plain"
          size="back"
          label={getBackLabel(backName)}
        />
      ) : null}
      <div className="tile-header-row">
        {tile}
        <div className="tile-header-text">
          <h1>
            {title}
            {mark ? <span className="tile-header-mark">{mark}</span> : null}
          </h1>
          {subLine ? <p className="tile-header-sub-line">{subLine}</p> : null}
        </div>
      </div>
    </header>
  );
}
