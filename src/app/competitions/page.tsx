import type { Metadata } from "next";
import { TablePaging } from "@/components/dashboard/table-parts";
import { EmptyState, IconButtonLink } from "@/components/ui";
import { CompetitionCard } from "@/components/competitions/competition-card";
import { INDEXABLE_ROBOTS } from "@/config/indexable-routes";
import { addressInLanguage } from "@/lib/language/english-address";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_LIST_WORDS } from "@/lib/language/words/competition-list-words";
import { PAGE_TITLE_WORDS } from "@/lib/language/words/page-title-words";
import { searchAlternatesOf } from "@/lib/language/search-addresses";
import { pageSizeOf, ROWS_KEY } from "@/lib/pagination/page-size";
import { redirectPastLastPage } from "@/lib/pagination/past-last-page";
import { keptAddressValues, PAGE_KEY, type PagingAddress } from "@/lib/pagination/paging-address";
import {
  listPublicCompetitions,
  PUBLIC_LISTING_PAGE_SIZE,
} from "@/server/competitions/competition-public-service";
import { readRequestLanguage } from "@/server/language/request-language";
import { CompetitionFilterBar } from "./competition-filter-bar";
import { CompetitionSearchForm } from "./competition-search-form";
import { RememberListingAddress } from "./remember-listing-address";
import {
  clearedListingHref,
  COMPETITIONS_LISTING,
  competitionsHref,
  listingFiltersOf,
  readCompetitionSearchParams,
  type ListingAddress,
  type RawCompetitionSearchParams,
} from "./search-params";

export async function generateMetadata(): Promise<Metadata> {
  const language = await readRequestLanguage();
  const { title, description } = wordsIn(PAGE_TITLE_WORDS, language).competitionList;
  // Canonical without the query string: every filter and page of the listing is the same listing,
  // and each filtered URL would otherwise compete with it as a separate near-duplicate page.
  const alternates = searchAlternatesOf(COMPETITIONS_LISTING.path, language);

  return {
    title,
    description,
    robots: INDEXABLE_ROBOTS,
    alternates,
    openGraph: { title, description, url: alternates.canonical, type: "website" },
  };
}

/**
 * The public competition listing, rendered on the server.
 *
 * It reads its filters from the query string and calls the listing service directly, so the
 * competitions are in the HTML the server sends. The previous version fetched them from
 * `/api/v1/competitions` inside an effect after hydration, which meant a reader without
 * JavaScript, and any crawler that does not run it, got six skeleton cards and nothing else,
 * permanently. The API route stays where it is for other callers.
 *
 * The search box is a plain GET form and the pagination is plain links, so both work in that same
 * no-JavaScript case. The filter dropdowns are custom listboxes and do need JavaScript to open,
 * but the filtered URLs they produce are answered by the server like any other.
 *
 * THIS SEGMENT DELIBERATELY HAS NO `loading.tsx`. A route-level Suspense boundary makes Next flush
 * the skeleton into the shell and stream the listing into a hidden element that only a script can
 * reveal, which puts a reader without JavaScript back in front of a permanent placeholder. Every
 * navigation this page starts therefore carries its own pending signal, on the control that
 * started it: the search button spins through its transition, the filter row spins through
 * its own, and each pagination link spins from `useLinkStatus`.
 */
export default async function PublicCompetitionsPage({
  searchParams,
}: {
  searchParams: Promise<RawCompetitionSearchParams>;
}) {
  const rawParams = await searchParams;
  const params = readCompetitionSearchParams(rawParams);
  const pageSize = pageSizeOf(rawParams[ROWS_KEY], PUBLIC_LISTING_PAGE_SIZE);

  const result = await listPublicCompetitions({ ...listingFiltersOf(params), limit: pageSize });

  const { data: competitions, meta } = result;

  const language = await readRequestLanguage();
  const words = wordsIn(COMPETITION_LIST_WORDS, language);
  const listing: ListingAddress = {
    path: addressInLanguage(language, COMPETITIONS_LISTING.path),
  };

  const pagingAddress: PagingAddress = {
    path: listing.path,
    kept: keptAddressValues(rawParams, [PAGE_KEY, ROWS_KEY]),
    defaultPageSize: PUBLIC_LISTING_PAGE_SIZE,
  };
  redirectPastLastPage(pagingAddress, { page: meta.page, total: meta.total, pageSize });

  return (
    <main>
      <section className="brand-band listing-hero">
        <div className="content-shell stack-md">
          <h1 className="display-title">{words.heading}</h1>
          <div className="listing-hero-inner">
            <CompetitionSearchForm params={params} listing={listing} />
            <IconButtonLink
              href={addressInLanguage(language, "/tambah-lomba")}
              icon="plus"
              label={words.addCompetitionButton}
              variant="fill"
              size="lg"
            />
          </div>
        </div>
      </section>

      <div className="page-shell discovery-page">
        <section className="stack-lg" aria-labelledby="competition-results-title">
          {/* No language prefix: the back arrow of a competition adds it when it is drawn. */}
          <RememberListingAddress href={competitionsHref(params, {})} />
          <CompetitionFilterBar
            params={params}
            listing={listing}
            resultCount={
              <h2 id="competition-results-title" className="filter-result-title">
                <span role="status">{words.resultCount(meta.total)}</span>
              </h2>
            }
          />

          {competitions.length === 0 ? (
            <EmptyState
              kind="no-match"
              title={words.noMatchTitle}
              description={words.noMatchDescription}
              action={{
                label: words.clearFiltersAction,
                href: clearedListingHref(params, listing),
              }}
            />
          ) : (
            <div className="competition-grid competition-grid--four">
              {competitions.map((competition) => (
                <CompetitionCard key={competition.id} competition={competition} />
              ))}
            </div>
          )}

          <TablePaging
            label={words.pagingName}
            className="card-list-paging"
            firstIndex={(meta.page - 1) * meta.limit}
            shownCount={competitions.length}
            total={meta.total}
            page={meta.page}
            totalPages={meta.totalPages}
            pageSize={meta.limit}
            address={pagingAddress}
          />
        </section>
      </div>
    </main>
  );
}
