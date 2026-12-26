"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  Button,
  ButtonLink,
  CountPill,
  EmptyState,
  FilterDropdown,
  Icon,
  IconButtonLink,
  LinkCard,
  PageHeader,
  PageSection,
  Skeleton,
} from "@/components/ui";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { TablePaging, usePagedRows } from "@/components/dashboard/table-parts";
import { useToast } from "@/components/ui/primitives";
import { getCompetitionStatusLabel } from "@/lib/competitions/status-labels";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { ORGANIZER_COMPETITIONS_WORDS } from "@/lib/language/words/organizer-competitions-words";
import { PUBLISH_WORDS } from "@/lib/language/words/publish-words";

type Competition = {
  id: string;
  slug: string;
  title: string;
  status: "draft" | "published";
  eventEndAt: string | null;
  createdAt: string;
  frozenAt?: string | null;
};

// Replaces what archiving used to do for an organizer: keep finished competitions out of the way
// without taking their public pages down. "Selesai" is derived from the event end date, so a
// competition moves into it on its own.
type CompetitionListFilter = "all" | "draft" | "published" | "finished";

type ListWords = (typeof ORGANIZER_COMPETITIONS_WORDS)["id"]["list"];

const filterOptionsOf = (words: ListWords): { value: CompetitionListFilter; label: string }[] => [
  { value: "all", label: words.allFilter },
  { value: "draft", label: words.draftFilter },
  { value: "published", label: words.publishedFilter },
  { value: "finished", label: words.finishedFilter },
];

const hasFinished = (competition: Competition, now: number): boolean =>
  competition.eventEndAt !== null && new Date(competition.eventEndAt).getTime() < now;

const statusToneOf = (competition: Competition, now: number): string => {
  if (competition.frozenAt) return "awaiting";
  if (hasFinished(competition, now)) return "closed";
  return competition.status === "published" ? "open" : "awaiting";
};

const statusLabelOf = (competition: Competition, now: number, language: AppLanguage): string => {
  if (competition.frozenAt) return wordsIn(PUBLISH_WORDS, language).underReviewListLabel;
  if (hasFinished(competition, now)) {
    return wordsIn(ORGANIZER_COMPETITIONS_WORDS, language).list.finishedStatus;
  }
  return getCompetitionStatusLabel(competition.status, language);
};

const applyCompetitionFilter = (
  competitions: Competition[],
  filter: CompetitionListFilter,
  now: number,
): Competition[] => {
  if (filter === "all") return competitions;
  if (filter === "finished") return competitions.filter((c) => hasFinished(c, now));
  // A finished competition is still published; the status filters name what an organizer is
  // actively working on, so finished ones drop out of "Terbit".
  return competitions.filter((c) => c.status === filter && !hasFinished(c, now));
};

// A title or a slug that holds the searched words, in any letter case.
const matchesCompetitionSearch = (competition: Competition, query: string): boolean => {
  if (query === "") return true;
  const needle = query.toLocaleLowerCase("id-ID");
  return (
    competition.title.toLocaleLowerCase("id-ID").includes(needle) ||
    competition.slug.toLocaleLowerCase("id-ID").includes(needle)
  );
};

const extractErrorMessage = async (response: Response, language: AppLanguage): Promise<string> => {
  const words = wordsIn(ORGANIZER_COMPETITIONS_WORDS, language);
  try {
    const payload = (await response.json()) as { error?: { code?: string } };
    const code = payload.error?.code;
    const refusals: Record<string, string> = words.list.refusals;
    const message = code ? refusals[code] : undefined;
    return message ?? words.requestFailed;
  } catch {
    return words.requestFailed;
  }
};

export const InstitutionCompetitionsShell = ({
  institutionSlug,
  institutionName,
}: {
  institutionSlug: string;
  institutionName: string;
}) => {
  const [items, setItems] = useState<Competition[]>([]);
  const [filter, setFilter] = useState<CompetitionListFilter>("all");
  const [searchText, setSearchText] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  // Captured when the list loads rather than read during render, so rendering stays pure and
  // every row is classified against one consistent instant.
  const [loadedAt, setLoadedAt] = useState(0);
  const { addToast } = useToast();
  const language = useLanguage();
  // The read takes its failure language from this ref, so that a change of the page's language
  // does not read the list again.
  const languageRef = useRef(language);
  useEffect(() => {
    languageRef.current = language;
  }, [language]);
  const words = useWords(ORGANIZER_COMPETITIONS_WORDS).list;

  const visibleItems = useMemo(
    () =>
      applyCompetitionFilter(items, filter, loadedAt).filter((competition) =>
        matchesCompetitionSearch(competition, appliedSearch),
      ),
    [items, filter, loadedAt, appliedSearch],
  );

  const { pageRows, pagingProps, returnToFirstPage } = usePagedRows(visibleItems);

  const applySearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setAppliedSearch(searchText.trim());
    returnToFirstPage();
  };

  const showEverything = () => {
    setFilter("all");
    setSearchText("");
    setAppliedSearch("");
    returnToFirstPage();
  };

  const load = useCallback(async () => {
    setIsLoading(true);
    let response: Response;
    try {
      response = await fetch(
        `/api/v1/institutions/${encodeURIComponent(institutionSlug)}/competitions`,
        { cache: "no-store", credentials: "include" },
      );
    } catch {
      const { notSent } = wordsIn(ORGANIZER_COMPETITIONS_WORDS, languageRef.current);
      addToast({ type: "error", message: notSent });
      setIsLoading(false);
      return;
    }
    if (!response.ok) {
      const message = await extractErrorMessage(response, languageRef.current);
      addToast({ type: "error", message });
      setIsLoading(false);
      return;
    }
    const data = (await response.json()) as { competitions: Competition[] };
    setItems(data.competitions);
    setLoadedAt(Date.now());
    setIsLoading(false);
  }, [institutionSlug, addToast]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(id);
  }, [load]);

  return (
    <main className="page-shell app-page competition-management-page">
      <PageHeader
        title={words.title}
        description={words.description(institutionName)}
        backHref={`/institution/${institutionSlug}`}
        language={language}
        action={{
          kind: "icon",
          control: (
            <IconButtonLink
              href={`/institution/${institutionSlug}/competitions/new`}
              icon="plus"
              label={words.createName}
              variant="fill"
            />
          ),
        }}
      />

      <PageSection
        title={words.heading}
        action={
          <div className="competition-list-controls">
            <FilterDropdown
              label={words.statusFilterName}
              options={filterOptionsOf(words)}
              value={filter}
              onChange={(value) => {
                setFilter(value as CompetitionListFilter);
                returnToFirstPage();
              }}
            />
            <CountPill count={visibleItems.length} />
          </div>
        }
      >
        <form
          className="listing-search competition-list-search"
          role="search"
          onSubmit={applySearch}
        >
          <Icon name="search" />
          <input
            type="search"
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
            placeholder={words.searchPlaceholder}
            aria-label={words.searchName}
          />
          <Button type="submit" variant="primary" size="sm">
            {words.searchButton}
          </Button>
        </form>
        {isLoading ? (
          <div className="stack-sm" aria-label={words.loadingName}>
            <Skeleton variant="media" />
            <Skeleton variant="media" />
          </div>
        ) : visibleItems.length === 0 ? (
          items.length === 0 ? (
            <EmptyState
              kind="nothing-yet"
              size="compact"
              title={words.emptyTitle}
              description={words.emptyDescription}
              action={{
                label: words.firstDraftButton,
                href: `/institution/${institutionSlug}/competitions/new`,
              }}
            />
          ) : (
            <EmptyState
              kind="no-match"
              size="compact"
              centred
              title={words.noMatchTitle}
              description={appliedSearch === "" ? words.tryOtherStatus : words.tryOtherWordOrStatus}
              action={{ label: words.clearFilters, onSelect: showEverything }}
            />
          )
        ) : (
          <>
            <ul className="management-competition-list">
              {pageRows.map((c) => (
                <LinkCard
                  key={c.id}
                  as="li"
                  href={`/institution/${institutionSlug}/competitions/${c.slug}`}
                  title={c.title}
                  trailing={
                    <>
                      <span className="status-badge" data-status={statusToneOf(c, loadedAt)}>
                        {statusLabelOf(c, loadedAt, language)}
                      </span>
                      {c.status === "draft" ? (
                        <ButtonLink
                          href={`/institution/${institutionSlug}/competitions/${c.slug}/edit`}
                          variant="outline"
                          size="sm"
                        >
                          {words.continueLink}
                        </ButtonLink>
                      ) : (
                        <ButtonLink
                          href={`/institution/${institutionSlug}/competitions/${c.slug}/participants`}
                          variant="link"
                          size="sm"
                          leadingIcon={<Icon name="users" size="sm" />}
                        >
                          {words.participantsLink}
                        </ButtonLink>
                      )}
                    </>
                  }
                >
                  <span className="record-meta data-text">/{c.slug}</span>
                </LinkCard>
              ))}
            </ul>
            <TablePaging label={words.pagingName} className="card-list-paging" {...pagingProps} />
          </>
        )}
      </PageSection>
    </main>
  );
};
