"use client";

import { useState } from "react";
import { Icon } from "@/components/ui";

// The square that holds an institution's logo. The institution is named in the text beside it, so
// the logo carries no alt text. A signed address can expire while a cached page is still served,
// so a logo that fails to load gives way to the trophy, as on the competition card.
export function InstitutionLogoTile({ logoUrl }: { logoUrl: string | null }) {
  const [failedLogoUrl, setFailedLogoUrl] = useState<string | null>(null);
  const showsLogo = logoUrl !== null && failedLogoUrl !== logoUrl;
  return (
    <span className="institution-logo-tile" aria-hidden="true">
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
