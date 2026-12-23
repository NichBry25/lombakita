"use client";

import { MotifTile } from "@/components/brand/motif-tile";
import { usePictureFallback } from "./use-picture-fallback";

type HeaderPictureTileProps = {
  pictureUrl: string | null;
  // Seeds the motif tile that stands in when there is no picture or it fails to load.
  motifSeedText: string;
};

/**
 * The tile of a tile header for a page about one thing with its own picture. The thing is named
 * by the title beside the tile, so the picture carries no alt text.
 */
export function HeaderPictureTile({ pictureUrl, motifSeedText }: HeaderPictureTileProps) {
  const { shownPictureUrl, markPictureFailed } = usePictureFallback(pictureUrl);
  if (shownPictureUrl === null) {
    return <MotifTile seedText={motifSeedText} />;
  }
  return (
    <span className="header-picture-tile" aria-hidden="true">
      {/* The address is a short-lived presigned link, so the optimiser cannot cache it. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={shownPictureUrl}
        alt=""
        loading="lazy"
        decoding="async"
        onError={markPictureFailed}
      />
    </span>
  );
}
