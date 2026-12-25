import type { ReactNode } from "react";
import { DEFAULT_APP_LANGUAGE, type AppLanguage } from "@/lib/language/app-languages";
import { ButtonLink, IconButtonLink } from "./button";
import { Icon, type IconName } from "./icon";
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
  // The destination page's own title. Without it the arrow's name holds no destination.
  backName?: string;
  // The language of the back arrow's name. A server page hands the language of its request.
  language?: AppLanguage;
  // One text link at the right end of the title row.
  endLink?: { href: string; label: string; icon: IconName };
};

/** The header of the redesigned pages: an optional back arrow, then the tile, the title and its line. */
export function TileHeader({
  tile,
  title,
  mark,
  subLine,
  backHref,
  backName,
  language = DEFAULT_APP_LANGUAGE,
  endLink,
}: TileHeaderProps) {
  return (
    <header className="tile-header">
      {backHref ? (
        <IconButtonLink
          href={backHref}
          icon="arrow-left"
          variant="plain"
          size="back"
          label={getBackLabel(backName, language)}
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
        {endLink ? (
          <ButtonLink
            href={endLink.href}
            variant="link"
            className="tile-header-end-link"
            leadingIcon={<Icon name={endLink.icon} size="sm" />}
          >
            {endLink.label}
          </ButtonLink>
        ) : null}
      </div>
    </header>
  );
}
