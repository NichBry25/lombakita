"use client";

import { useSyncExternalStore } from "react";
import { useWords } from "@/components/language/use-words";
import { IconButtonLink } from "@/components/ui";
import { COMPETITION_PAGE_WORDS } from "@/lib/language/words/competition-page-words";
import { readListingAddress } from "../../listing-address";

const PLAIN_LISTING = "/competitions";

// The remembered address only changes on the listing page, never while this page is open, so
// there is nothing to subscribe to.
const subscribeToNothing = () => () => {};
const readBackHref = () => readListingAddress() ?? PLAIN_LISTING;
const readServerBackHref = () => PLAIN_LISTING;

/** The detail page's back arrow: the filtered listing this tab last showed, else the plain one. */
export function BackToListingLink() {
  const href = useSyncExternalStore(subscribeToNothing, readBackHref, readServerBackHref);
  const words = useWords(COMPETITION_PAGE_WORDS);

  return (
    <IconButtonLink
      href={href}
      icon="arrow-left"
      variant="plain"
      size="back"
      label={words.backToListing}
    />
  );
}
