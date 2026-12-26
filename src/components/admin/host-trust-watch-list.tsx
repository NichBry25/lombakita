"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import {
  TablePaging,
  useServerPagedRows,
  type TablePagingValues,
} from "@/components/dashboard/table-parts";
import { wordsIn } from "@/lib/language/words";
import { STAFF_INSTITUTION_WORDS } from "@/lib/language/words/staff-institution-words";
import { UI_WORDS } from "@/lib/language/words/ui-words";
import { queuePageParamsOf, QUEUE_PAGE_SIZE } from "@/lib/pagination/queue-page";
import {
  EmptyState,
  Skeleton,
  Table,
  TableNameLink,
  type TableColumn,
  type TableRowData,
} from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import { LocalDate } from "@/components/ui/local-date";

// One account on the staff domain watch as the watch route answers it. JSON carries the dates as
// ISO strings.
export type HostTrustWatchItem = {
  userId: string;
  name: string;
  signInEmail: string;
  organizationEmail: string;
  domain: string;
  trustedSince: string;
  watchEndsAt: string;
};

type WatchState =
  | { status: "loading" }
  | { status: "failed" }
  | {
      status: "ready";
      items: HostTrustWatchItem[];
      total: number;
      url: string;
      isReading: boolean;
    };

type WatchPage = { items: HostTrustWatchItem[]; total: number };

const WATCH_URL = "/api/platform-ops/host-trust-watch";
const MODERATION_URL = "/admin/moderation";

type WatchWords = (typeof STAFF_INSTITUTION_WORDS)["id"]["watch"];

const watchColumnsOf = (words: WatchWords): readonly TableColumn[] => {
  const { columns } = words;
  return [
    { key: "name", header: columns.name, kind: "name" },
    { key: "signInEmail", header: columns.signInEmail, kind: "text" },
    { key: "organizationEmail", header: columns.organizationEmail, kind: "text" },
    { key: "domain", header: columns.domain, kind: "text" },
    { key: "trustedSince", header: columns.trustedSince, kind: "date" },
    { key: "watchEndsAt", header: columns.watchEndsAt, kind: "date" },
    { key: "moderation", header: words.moderationLink, kind: "control", hideHeader: true },
  ];
};

// Reads one page of the watch, or answers null when the route refuses or the connection fails.
const fetchWatchList = async (url: string): Promise<WatchPage | null> => {
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    const payload = (await response.json()) as {
      watchList: HostTrustWatchItem[];
      total?: number;
    };
    return { items: payload.watchList, total: payload.total ?? payload.watchList.length };
  } catch {
    return null;
  }
};

const watchStateOf = (loaded: WatchPage | null, url: string): WatchState => {
  if (loaded === null) return { status: "failed" };
  return { status: "ready", ...loaded, url, isReading: false };
};

// The moderation console opens an account from its sign-in email, and staff act on it there.
const moderationHrefOf = (item: HostTrustWatchItem): string =>
  `${MODERATION_URL}?email=${encodeURIComponent(item.signInEmail)}`;

const watchRowOf = (item: HostTrustWatchItem, words: WatchWords): TableRowData => ({
  key: item.userId,
  cells: {
    name: item.name,
    signInEmail: item.signInEmail,
    organizationEmail: item.organizationEmail,
    domain: item.domain,
    trustedSince: <LocalDate value={item.trustedSince} format="shortDateTime" />,
    watchEndsAt: <LocalDate value={item.watchEndsAt} format="shortDate" />,
    moderation: (
      <TableNameLink
        href={moderationHrefOf(item)}
        aria-label={`${words.moderationLink}: ${item.name}`}
      >
        {words.moderationLink}
      </TableNameLink>
    ),
  },
});

function WatchSkeleton() {
  const loadingName = useWords(UI_WORDS).loadingNames.domainWatch;
  return (
    <div className="stack-sm" role="status" aria-busy="true" aria-label={loadingName}>
      <Skeleton />
      <Skeleton />
      <Skeleton />
    </div>
  );
}

// A page with no entries although the total is above 0 lies past the last page. The hook steps
// back from it and a new read follows.
const isEmptyPastLastPage = (state: Extract<WatchState, { status: "ready" }>): boolean =>
  state.items.length === 0 && state.total > 0;

function WatchListBody({
  state,
  pagingPropsFor,
}: {
  state: WatchState;
  pagingPropsFor: (shownCount: number) => TablePagingValues;
}) {
  const words = useWords(STAFF_INSTITUTION_WORDS).watch;
  if (state.status === "loading") return <WatchSkeleton />;
  if (state.status === "ready" && isEmptyPastLastPage(state)) return <WatchSkeleton />;
  if (state.status === "failed") {
    return (
      <EmptyState
        kind="not-found"
        size="compact"
        title={words.failedTitle}
        description={words.failedDescription}
      />
    );
  }
  if (state.items.length === 0) {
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
    <div className="stack-md" aria-busy={state.isReading}>
      <Table
        label={words.heading}
        columns={watchColumnsOf(words)}
        rows={state.items.map((item) => watchRowOf(item, words))}
        stacked
      />
      <TablePaging
        label={words.pagingName}
        className="card-list-paging"
        {...pagingPropsFor(state.items.length)}
      />
    </div>
  );
}

// The staff watch of the 90 days after a trust removal on an organization domain: the accounts
// newly trusted there, read in the browser through the watch route, whose role gate guards the
// data.
export function HostTrustWatchList() {
  const { addToast } = useToast();
  const words = useWords(STAFF_INSTITUTION_WORDS).watch;
  const language = useLanguage();
  // The read takes the language from here, so a change of language does not load the list again.
  const languageRef = useRef(language);
  useLayoutEffect(() => {
    languageRef.current = language;
  });
  const [state, setState] = useState<WatchState>({ status: "loading" });
  const { page, pageSize, pagingPropsFor } = useServerPagedRows(
    QUEUE_PAGE_SIZE,
    state.status === "ready" && !state.isReading ? state.total : null,
  );

  const watchUrl = `${WATCH_URL}?${new URLSearchParams(queuePageParamsOf(page, pageSize))}`;

  // The hook runs before the address of the page is known, so a read of another page is marked
  // here and the hook holds the total and the range from the next render on.
  if (state.status === "ready" && !state.isReading && state.url !== watchUrl) {
    setState({ ...state, isReading: true });
  }

  useEffect(() => {
    let active = true;
    void fetchWatchList(watchUrl).then((loaded) => {
      if (!active) return;
      if (loaded === null) {
        const message = wordsIn(STAFF_INSTITUTION_WORDS, languageRef.current).watch.failedMessage;
        addToast({ type: "error", message });
      }
      setState(watchStateOf(loaded, watchUrl));
    });
    return () => {
      active = false;
    };
  }, [addToast, watchUrl]);

  return (
    <section className="content-section">
      <div className="section-heading">
        <div>
          <h2>{words.heading}</h2>
          <p className="muted-copy">{words.description}</p>
        </div>
      </div>
      <WatchListBody state={state} pagingPropsFor={pagingPropsFor} />
    </section>
  );
}
