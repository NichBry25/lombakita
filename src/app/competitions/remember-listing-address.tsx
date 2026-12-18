"use client";

import { useEffect } from "react";
import { rememberListingAddress } from "./listing-address";

/** Stores the listing address the page shows, filters included. Renders nothing. */
export function RememberListingAddress({ href }: { href: string }) {
  useEffect(() => {
    rememberListingAddress(href);
  }, [href]);
  return null;
}
