"use client";

import { useState } from "react";
import { MotifTile } from "@/components/brand/motif-tile";
import { Icon } from "@/components/ui";

type InstitutionLogoTileProps = {
  logoUrl: string | null;
  // Makes this the tile of a tile header: the tile square of that header, with the motif tile
  // seeded by this text in place of the trophy when there is no picture.
  headerTileSeed?: string;
};

// The square that holds an institution's logo. The institution is named in the text beside it, so
// the logo carries no alt text. A signed address can expire while a cached page is still served,
// so a logo that fails to load gives way to the trophy, as on the competition card, or to the motif
// tile in a tile header.
export function InstitutionLogoTile({ logoUrl, headerTileSeed }: InstitutionLogoTileProps) {
  const [failedLogoUrl, setFailedLogoUrl] = useState<string | null>(null);
  const showsLogo = logoUrl !== null && failedLogoUrl !== logoUrl;
  if (!showsLogo && headerTileSeed !== undefined) {
    return <MotifTile seedText={headerTileSeed} />;
  }
  return (
    <span
      className="institution-logo-tile"
      data-tile={headerTileSeed === undefined ? undefined : "header"}
      aria-hidden="true"
    >
      {showsLogo ? (
        // The address is a short-lived presigned link, so the optimiser cannot cache it.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={logoUrl}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailedLogoUrl(logoUrl)}
        />
      ) : (
        <Icon name="trophy" size="lg" />
      )}
    </span>
  );
}
