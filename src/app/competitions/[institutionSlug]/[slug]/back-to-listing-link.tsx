"use client";

import { useSyncExternalStore } from "react";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { IconButtonLink } from "@/components/ui";
import { addressInLanguage } from "@/lib/language/english-address";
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
  const language = useLanguage();
  const words = useWords(COMPETITION_PAGE_WORDS);

  return (
    <IconButtonLink
      href={addressInLanguage(language, href)}
      icon="arrow-left"
      variant="plain"
      size="back"
      label={words.backToListing}
    />
  );
}
