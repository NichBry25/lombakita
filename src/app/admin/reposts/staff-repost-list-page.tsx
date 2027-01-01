import Link from "next/link";
import type { ReactElement } from "react";
import {
  EmptyState,
  Feedback,
  PageHeader,
  TabLinks,
  Table,
  TableNameLink,
  type TableColumn,
  type TableRowData,
} from "@/components/ui";
import { TablePaging } from "@/components/dashboard/table-parts";
import { FromInstagramBadge } from "@/components/reposts/instagram-worker-review";
import { repostListStatusOf } from "@/components/reposts/repost-list-status";
import { formatWib } from "@/lib/dates/date-format";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { STAFF_REPOST_LIST_WORDS } from "@/lib/language/words/staff-repost-list-words";
import { parsePageParam } from "@/lib/pagination/page-param";
import { ROWS_KEY, pageCountOf } from "@/lib/pagination/page-size";
import { PAGE_KEY, keptAddressValues, type PagingAddress } from "@/lib/pagination/paging-address";
import { redirectPastLastPage } from "@/lib/pagination/past-last-page";
import { workerMissingFieldsText } from "@/lib/reposts/repost-field-labels";
import {
  readInstagramWorkerBanner,
  type InstagramWorkerBanner,
} from "@/server/instagram-worker/instagram-worker-banner";
import { readRequestLanguage } from "@/server/language/request-language";
import { STALE_RUN_AFTER_HOURS } from "@/server/instagram-worker/instagram-worker-run-store";
import { countPendingClaims } from "@/server/reposts/repost-claim-staff-service";
import { countOpenTakedownRequests } from "@/server/reposts/repost-moderation-service";
import {
  countStaffRepostsAwaitingReview,
  countStaffRepostsIncomplete,
  listStaffRepostPage,
  type StaffRepostListView,
} from "@/server/reposts/repost-staff-list-query";
import { StaffRepostListControls } from "./staff-repost-list-controls";
import {
  STAFF_REPOST_LIST_PATHS,
  STAFF_REPOST_PAGE_SIZE,
  hasStaffRepostListFilters,
  readStaffRepostListFilters,
  staffRepostListHref,
  type StaffRepostListFilters,
} from "./staff-repost-list-filters";

const repostColumnsOf = (
  view: StaffRepostListView,
  language: AppLanguage,
): readonly TableColumn[] => {
  const { columns } = wordsIn(STAFF_REPOST_LIST_WORDS, language);
  const titleColumn: TableColumn = { key: "title", header: columns.title, kind: "name" };
  const missingColumn: TableColumn = { key: "missing", header: columns.missing, kind: "text" };
  const otherColumns: TableColumn[] = [
    { key: "status", header: columns.status, kind: "text" },
    { key: "close", header: columns.close, kind: "text" },
    { key: "updated", header: columns.updated, kind: "text" },
  ];
  if (view === "incomplete") return [titleColumn, missingColumn, ...otherColumns];
  return [titleColumn, ...otherColumns];
};

const bannerTextOf = (banner: InstagramWorkerBanner, language: AppLanguage): string => {
  const words = wordsIn(STAFF_REPOST_LIST_WORDS, language);
  const cause =
    banner.cause === "stale_run"
      ? words.bannerCauses.stale_run(STALE_RUN_AFTER_HOURS)
      : words.bannerCauses[banner.cause];
  const since = formatWib(banner.since, "longDateTime", language);
  return words.banner(since, cause);
};

function QueuePill({ href, label, count }: { href: string; label: string; count: number }) {
  return (
    <Link href={href} className="status-badge" data-status={count > 0 ? "closing" : "closed"}>
      {`${label} (${count})`}
    </Link>
  );
}

const tableLabelOf = (view: StaffRepostListView, language: AppLanguage): string => {
  const { tableNames } = wordsIn(STAFF_REPOST_LIST_WORDS, language);
  if (view === "awaiting_review") return tableNames.awaitingReview;
  if (view === "incomplete") return tableNames.incomplete;
  return tableNames.all;
};

function EmptyRepostList({
  view,
  filters,
  language,
}: {
  view: StaffRepostListView;
  filters: StaffRepostListFilters;
  language: AppLanguage;
}) {
  const words = wordsIn(STAFF_REPOST_LIST_WORDS, language);

  if (hasStaffRepostListFilters(filters)) {
    const { noMatch } = words;
    return (
      <EmptyState
        kind="no-match"
        title={noMatch.title}
        description={view === "all" ? noMatch.wholeListDescription : noMatch.viewDescription}
        action={{
          label: noMatch.clearAction,
          href: staffRepostListHref(view, { ...filters, q: "", status: "", origin: "" }),
        }}
      />
    );
  }
  if (view === "awaiting_review") {
    return (
      <EmptyState
        kind="queue-clear"
        title={words.empty.awaitingReview.title}
        description={words.empty.awaitingReview.description}
      />
    );
  }
  if (view === "incomplete") {
    return (
      <EmptyState
        kind="queue-clear"
        title={words.empty.incomplete.title}
        description={words.empty.incomplete.description}
      />
    );
  }
  return (
    <EmptyState
      kind="nothing-yet"
      title={words.empty.all.title}
      description={words.empty.all.description}
    />
  );
}

/** The staff repost list, whole or only the worker's drafts that wait for review or that its reading left short, under the reader's banner and the three views. */
export const renderStaffRepostListPage = async (
  view: StaffRepostListView,
  staffUserId: string,
  params: Record<string, string | string[] | undefined>,
): Promise<ReactElement> => {
  const isAwaitingReviewView = view === "awaiting_review";
  const isIncompleteView = view === "incomplete";
  const filters = readStaffRepostListFilters(params, view);
  const page = parsePageParam(params[PAGE_KEY]) ?? 1;
  const now = new Date();
  // The two counts of takedown requests and claims check their reader again in the database, so they are given the staff account.
  const [
    result,
    openTakedownRequestCount,
    pendingClaimCount,
    awaitingReviewCount,
    incompleteCount,
    banner,
  ] = await Promise.all([
    listStaffRepostPage({
      view,
      filters: {
        text: filters.q,
        status: filters.status || null,
        origin: filters.origin || null,
      },
      page,
      pageSize: filters.pageSize,
      now,
    }),
    countOpenTakedownRequests(staffUserId),
    countPendingClaims(staffUserId),
    countStaffRepostsAwaitingReview(),
    countStaffRepostsIncomplete(),
    readInstagramWorkerBanner(),
  ]);
  const pagingAddress: PagingAddress = {
    path: STAFF_REPOST_LIST_PATHS[view],
    kept: keptAddressValues(params, [PAGE_KEY, ROWS_KEY]),
    defaultPageSize: STAFF_REPOST_PAGE_SIZE,
  };
  redirectPastLastPage(pagingAddress, { page, total: result.total, pageSize: filters.pageSize });
  const isFiltered = hasStaffRepostListFilters(filters);
  // Without a filter the total is that of the whole view.
  const hasControls = isFiltered || result.total > 0;
  const language = await readRequestLanguage();
  const words = wordsIn(STAFF_REPOST_LIST_WORDS, language);

  const rows: TableRowData[] = result.rows.map((repost) => {
    const status = repostListStatusOf(repost, now, language);
    const nameLink = (
      <TableNameLink href={`/admin/reposts/${repost.id}`}>
        {repost.title === "" ? words.untitled : repost.title}
      </TableNameLink>
    );
    return {
      key: repost.id,
      cells: {
        title:
          repost.repostOrigin === "instagram_worker" ? (
            <span className="cluster">
              {nameLink}
              <FromInstagramBadge language={language} />
            </span>
          ) : (
            nameLink
          ),
        missing: workerMissingFieldsText(repost.workerMissingFields ?? [], language),
        status: (
          <span className="status-badge" data-status={status.tone}>
            {status.label}
          </span>
        ),
        close: repost.registrationEndAt ? (
          <time dateTime={repost.registrationEndAt.toISOString()}>
            {formatWib(repost.registrationEndAt, "shortDate", language)}
          </time>
        ) : (
          ""
        ),
        updated: (
          <time dateTime={repost.updatedAt.toISOString()}>
            {formatWib(repost.updatedAt, "shortDateTime", language)}
          </time>
        ),
      },
    };
  });

  return (
    <main className="page-shell app-page admin-page">
      <PageHeader
        title={words.title}
        description={words.description}
        titleMark={
          <>
            <QueuePill
              href="/admin/host-checks/penurunan/permintaan"
              label={words.takedownRequestsPill}
              count={openTakedownRequestCount}
            />
            <QueuePill
              href="/admin/host-checks/klaim/menunggu"
              label={words.pendingClaimsPill}
              count={pendingClaimCount}
            />
          </>
        }
        action={{
          kind: "text",
          href: "/repost/baru?dari=daftar",
          label: words.newRepost,
          icon: "plus",
          phoneIcon: true,
        }}
      />

      {banner === null ? null : <Feedback tone="error">{bannerTextOf(banner, language)}</Feedback>}

      <TabLinks
        label={words.filterName}
        links={[
          { href: STAFF_REPOST_LIST_PATHS.all, label: words.views.all, isCurrent: view === "all" },
          {
            href: STAFF_REPOST_LIST_PATHS.awaiting_review,
            label: words.withCount(words.views.awaitingReview, awaitingReviewCount),
            isCurrent: isAwaitingReviewView,
          },
          {
            href: STAFF_REPOST_LIST_PATHS.incomplete,
            label: words.withCount(words.views.incomplete, incompleteCount),
            isCurrent: isIncompleteView,
          },
        ]}
      />

      {hasControls ? <StaffRepostListControls view={view} filters={filters} /> : null}

      {result.rows.length > 0 ? (
        <Table
          label={tableLabelOf(view, language)}
          columns={repostColumnsOf(view, language)}
          rows={rows}
          stacked
        />
      ) : (
        <EmptyRepostList view={view} filters={filters} language={language} />
      )}

      <TablePaging
        label={words.pagingName}
        className="card-list-paging"
        firstIndex={(page - 1) * filters.pageSize}
        shownCount={result.rows.length}
        total={result.total}
        page={page}
        totalPages={pageCountOf(result.total, filters.pageSize)}
        pageSize={filters.pageSize}
        address={pagingAddress}
      />
      {isFiltered ? (
        <p className="sr-only" role="status">
          {words.matchCount(result.total)}
        </p>
      ) : null}
    </main>
  );
};
