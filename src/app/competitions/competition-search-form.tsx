"use client";

import { useRouter } from "next/navigation";
import { useTransition, type FormEvent } from "react";
import { useWords } from "@/components/language/use-words";
import { Button, Icon } from "@/components/ui";
import { COMPETITION_LIST_WORDS } from "@/lib/language/words/competition-list-words";
import {
  CARRIED_FILTERS,
  COMPETITIONS_LISTING,
  competitionsHref,
  SEARCH_TEXT_MAX_LENGTH,
  type CompetitionSearchParams,
  type ListingAddress,
} from "./search-params";

/**
 * The listing's search box.
 *
 * It renders as a plain GET form pointed at its listing, with a hidden input per active
 * filter and per fixed parameter of the listing, so a browser with scripting disabled submits it natively and lands on a server-rendered
 * result. That native path is the fallback, not the primary one: when scripting is available the
 * submit is intercepted and routed through a transition instead, which is what lets the button
 * report that the search is running. A native submit is a full document navigation and gives the
 * page no way to show anything at all while it is in flight.
 *
 * A search always returns to page one — the old page number belongs to the previous result set.
 */
export function CompetitionSearchForm({
  params,
  variant = "listing",
  listing = COMPETITIONS_LISTING,
}: {
  params: CompetitionSearchParams;
  variant?: "listing" | "home";
  listing?: ListingAddress;
}) {
  const router = useRouter();
  const [isSearching, startSearching] = useTransition();
  const words = useWords(COMPETITION_LIST_WORDS);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const submitted = new FormData(event.currentTarget);
    const term = String(submitted.get("q") ?? "").trim();

    startSearching(() => {
      router.push(competitionsHref(params, { q: term || undefined, page: undefined }, listing));
    });
  };

  const isHome = variant === "home";
  const fieldId = isHome ? "home-search" : "competition-search";

  const field = (
    <input
      id={fieldId}
      name="q"
      type="search"
      maxLength={SEARCH_TEXT_MAX_LENGTH}
      placeholder={words.searchPlaceholder}
      // Keyed on the applied term so a navigation resets the box to what the server actually
      // searched for, while typing between submits stays untouched.
      key={params.q ?? ""}
      defaultValue={params.q ?? ""}
      aria-label={words.searchName}
    />
  );

  const fixedParamInputs = Object.entries(listing.fixedParams ?? {}).map(([name, value]) => (
    <input key={`fixed-${name}`} type="hidden" name={name} value={value} />
  ));
  const filterInputs = CARRIED_FILTERS.flatMap((filter) => {
    const value = params[filter];
    const values = Array.isArray(value) ? value : value ? [value] : [];
    return values.map((item) => (
      <input key={`${filter}-${item}`} type="hidden" name={filter} value={item} />
    ));
  });
  const carriedFilterInputs = [...fixedParamInputs, ...filterInputs];

  if (isHome) {
    return (
      <form
        className="glass-focus home-search-entry"
        role="search"
        action={listing.path}
        onSubmit={handleSubmit}
      >
        <span className="home-search-icon" aria-hidden="true">
          <Icon name="search" size="lg" />
        </span>
        <span className="home-search-copy">{field}</span>
        {carriedFilterInputs}
        <Button type="submit" variant="primary" size="lg" loading={isSearching}>
          {words.startSearchButton}
          <Icon name="arrow-right" size="md" />
        </Button>
      </form>
    );
  }

  return (
    <form
      className="glass-focus listing-search"
      role="search"
      action={listing.path}
      onSubmit={handleSubmit}
    >
      <Icon name="search" size="lg" />
      <label className="sr-only" htmlFor={fieldId}>
        {words.searchName}
      </label>
      {field}
      {carriedFilterInputs}
      <Button type="submit" variant="primary" size="lg" loading={isSearching}>
        {words.searchButton}
      </Button>
    </form>
  );
}
