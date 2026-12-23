"use client";

import { Icon, usePictureFallback } from "@/components/ui";

// The square that holds an institution's logo. The institution is named in the text beside it, so
// the logo carries no alt text. A logo that fails to load gives way to the trophy, as on the
// competition card.
export function InstitutionLogoTile({ logoUrl }: { logoUrl: string | null }) {
  const { shownPictureUrl, markPictureFailed } = usePictureFallback(logoUrl);
  return (
    <span className="institution-logo-tile" aria-hidden="true">
      {shownPictureUrl !== null ? (
        // The address is a short-lived presigned link, so the optimiser cannot cache it.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={shownPictureUrl}
          alt=""
          loading="lazy"
          decoding="async"
          onError={markPictureFailed}
        />
      ) : (
        <Icon name="trophy" size="lg" />
      )}
    </span>
  );
}
