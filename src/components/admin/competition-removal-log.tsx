"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { Button, Card, DetailList, EmptyState, Skeleton } from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import { LocalDate } from "@/components/ui/local-date";
import { shownAccountName } from "@/lib/accounts/shown-account-name";
import { wordsIn } from "@/lib/language/words";
import { STAFF_INSTITUTION_WORDS } from "@/lib/language/words/staff-institution-words";
import { UI_WORDS } from "@/lib/language/words/ui-words";

// One removal row as the staff route answers it. JSON carries the dates as ISO strings.
export type ParticipantRemovalLogItem = {
  id: string;
  competitionId: string;
  competitionTitle: string;
  institutionSlug: string;
  competitionSlug: string;
  scope: "participant" | "team_member" | "team";
  teamName: string | null;
  participantName: string;
  hostName: string | null;
  newCaptainName: string | null;
  reason: string;
  removedAt: string;
  undoneAt: string | null;
};

type LogState =
  | { status: "loading" }
  | { status: "failed" }
  | {
      status: "ready";
      items: ParticipantRemovalLogItem[];
      hasMore: boolean;
      page: number;
      isLoadingMore: boolean;
    };

type ReadyLogState = Extract<LogState, { status: "ready" }>;

type LogPage = { removals: ParticipantRemovalLogItem[]; hasMore: boolean; page: number };

const LOG_URL = "/api/platform-ops/participant-removals";
function RemovalCard({ item }: { item: ParticipantRemovalLogItem }) {
  const words = useWords(STAFF_INSTITUTION_WORDS).removalLog;
  const language = useLanguage();
  const { facts } = words;
  const hostName =
    item.hostName === null ? words.deletedAccount : shownAccountName(item.hostName, language);
  const factRows = [
    { label: facts.organizer, value: hostName },
    { label: facts.removed, value: words.scopes[item.scope] },
    ...(item.teamName === null ? [] : [{ label: facts.team, value: item.teamName }]),
    ...(item.newCaptainName === null
      ? []
      : [{ label: facts.newCaptain, value: shownAccountName(item.newCaptainName, language) }]),
    { label: facts.reason, value: item.reason },
    { label: facts.at, value: <LocalDate value={item.removedAt} format="longDateTime" /> },
    ...(item.undoneAt === null
      ? []
      : [
          {
            label: facts.undone,
            value: <LocalDate value={item.undoneAt} format="longDateTime" />,
          },
        ]),
  ];

  return (
    <Card as="li" className="content-section stack-md">
      <div className="section-heading">
        <h3>{shownAccountName(item.participantName, language)}</h3>
        {item.undoneAt === null ? null : (
          <span className="status-badge" data-status="closed">
            {words.undonePill}
          </span>
        )}
      </div>
      <DetailList rows={factRows} />
    </Card>
  );
}

const stateOfFirstPage = (loaded: LogPage | null): LogState =>
  loaded === null
    ? { status: "failed" }
    : {
        status: "ready",
        items: loaded.removals,
        hasMore: loaded.hasMore,
        page: loaded.page,
        isLoadingMore: false,
      };

// The list is newest first and paged by number, so a removal made between two page loads pushes the
// last shown row onto the next page. A row already shown keeps its place and is shown once.
const mergeRemovalsById = (
  shown: ParticipantRemovalLogItem[],
  loaded: ParticipantRemovalLogItem[],
): ParticipantRemovalLogItem[] => {
  const shownIds = new Set(shown.map((item) => item.id));
  return [...shown, ...loaded.filter((item) => !shownIds.has(item.id))];
};

// The log of one competition's host removals, newest first, with the host, the reason and the undo
// time. It loads one page at a time and only reads.
export function CompetitionRemovalLog({ competitionId }: { competitionId: string }) {
  const { addToast } = useToast();
  const words = useWords(STAFF_INSTITUTION_WORDS).removalLog;
  const loadingName = useWords(UI_WORDS).loadingNames.removalLog;
  const language = useLanguage();
  // The loader reads the language from here, so a change of language does not load the log again.
  const languageRef = useRef(language);
  useLayoutEffect(() => {
    languageRef.current = language;
  });
  const [log, setLog] = useState<LogState>({ status: "loading" });
  const latestRequestId = useRef(0);

  const startRequest = (): number => {
    latestRequestId.current += 1;
    return latestRequestId.current;
  };

  const fetchPage = useCallback(
    async (page: number): Promise<LogPage | null> => {
      try {
        const response = await fetch(
          `${LOG_URL}?competitionId=${encodeURIComponent(competitionId)}&page=${page}`,
        );
        if (!response.ok) {
          const message = wordsIn(STAFF_INSTITUTION_WORDS, languageRef.current).removalLog
            .loadFailed;
          addToast({ type: "error", message });
          return null;
        }
        return (await response.json()) as LogPage;
      } catch {
        const message = wordsIn(STAFF_INSTITUTION_WORDS, languageRef.current).removalLog
          .connectionFailed;
        addToast({ type: "error", message });
        return null;
      }
    },
    [addToast, competitionId],
  );

  // Every request takes the next id, and only the newest request may change the list: a slower
  // earlier response must not overwrite or extend what a later request replaced.
  const reload = async () => {
    const requestId = startRequest();
    setLog({ status: "loading" });
    const loaded = await fetchPage(1);
    if (requestId !== latestRequestId.current) return;
    setLog(stateOfFirstPage(loaded));
  };

  useEffect(() => {
    latestRequestId.current += 1;
    const requestId = latestRequestId.current;
    void fetchPage(1).then((loaded) => {
      if (requestId === latestRequestId.current) setLog(stateOfFirstPage(loaded));
    });
    return () => {
      latestRequestId.current += 1;
    };
  }, [fetchPage]);

  const loadMore = async () => {
    if (log.status !== "ready" || log.isLoadingMore) return;
    const requestId = startRequest();
    setLog({ ...log, isLoadingMore: true });
    const next = await fetchPage(log.page + 1);
    if (requestId !== latestRequestId.current) return;

    setLog((current: LogState) => {
      if (current.status !== "ready") return current;
      const stillShown: ReadyLogState = { ...current, isLoadingMore: false };
      if (next === null) return stillShown;
      return {
        ...stillShown,
        items: mergeRemovalsById(current.items, next.removals),
        hasMore: next.hasMore,
        page: next.page,
      };
    });
  };

  if (log.status === "loading") {
    return (
      <div
        className="content-section stack-sm"
        role="status"
        aria-busy="true"
        aria-label={loadingName}
      >
        <Skeleton variant="media" />
        <Skeleton variant="media" />
      </div>
    );
  }

  if (log.status === "failed") {
    return (
      <EmptyState
        kind="not-found"
        title={words.failedTitle}
        description={words.failedDescription}
        action={{ label: words.reloadButton, onSelect: () => void reload() }}
      />
    );
  }

  if (log.items.length === 0) {
    return (
      <EmptyState
        kind="queue-clear"
        size="compact"
        title={words.emptyTitle}
        description={words.emptyDescription}
      />
    );
  }

  return (
    <section className="stack-md" aria-label={words.listName}>
      <ul className="stack-md">
        {log.items.map((item) => (
          <RemovalCard key={item.id} item={item} />
        ))}
      </ul>
      {log.hasMore ? (
        <Button
          variant="outline"
          loading={log.isLoadingMore}
          keepFocusWhileLoading
          onClick={() => void loadMore()}
        >
          {words.loadMoreButton}
        </Button>
      ) : null}
    </section>
  );
}
