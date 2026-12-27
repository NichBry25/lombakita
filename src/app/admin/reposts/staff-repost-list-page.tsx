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
import { FromInstagramBadge } from "@/components/reposts/instagram-worker-review";
import { repostListStatusOf } from "@/components/reposts/repost-list-status";
import { formatWib } from "@/lib/dates/date-format";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { REPOST_LIST_WORDS } from "@/lib/language/words/repost-list-words";
import { STAFF_REPOST_LIST_WORDS } from "@/lib/language/words/staff-repost-list-words";
import { workerMissingFieldsText } from "@/lib/reposts/repost-field-labels";
import {
  readInstagramWorkerBanner,
  type InstagramWorkerBanner,
  type InstagramWorkerBannerCause,
} from "@/server/instagram-worker/instagram-worker-banner";
import { readRequestLanguage } from "@/server/language/request-language";
import { STALE_RUN_AFTER_HOURS } from "@/server/instagram-worker/instagram-worker-run-store";
import { countPendingClaims } from "@/server/reposts/repost-claim-staff-service";
import { countOpenTakedownRequests } from "@/server/reposts/repost-moderation-service";
import {
  countStaffRepostsAwaitingReview,
  countStaffRepostsIncomplete,
  listStaffReposts,
  listStaffRepostsAwaitingReview,
  listStaffRepostsIncomplete,
  type StaffRepostListRow,
} from "@/server/reposts/repost-staff-service";

const ALL_REPOSTS_PATH = "/admin/reposts";
const AWAITING_REVIEW_PATH = "/admin/reposts/perlu-ditinjau";
const INCOMPLETE_PATH = "/admin/reposts/kurang-lengkap";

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

export type StaffRepostListView = "all" | "awaiting_review" | "incomplete";

const listRepostsOfView = (view: StaffRepostListView): Promise<StaffRepostListRow[]> => {
  if (view === "awaiting_review") return listStaffRepostsAwaitingReview();
  if (view === "incomplete") return listStaffRepostsIncomplete();
  return listStaffReposts();
};

const tableLabelOf = (view: StaffRepostListView, language: AppLanguage): string => {
  const { tableNames } = wordsIn(STAFF_REPOST_LIST_WORDS, language);
  if (view === "awaiting_review") return tableNames.awaitingReview;
  if (view === "incomplete") return tableNames.incomplete;
  return tableNames.all;
};

/** The staff repost list, whole or only the worker's drafts that wait for review or that its reading left short, under the reader's banner and the three views. */
export const renderStaffRepostListPage = async (
  view: StaffRepostListView,
  staffUserId: string,
): Promise<ReactElement> => {
  const isAwaitingReviewView = view === "awaiting_review";
  const isIncompleteView = view === "incomplete";
  // The two counts of takedown requests and claims check their reader again in the database, so they are given the staff account.
  const [
    reposts,
    openTakedownRequestCount,
    pendingClaimCount,
    awaitingReviewCount,
    incompleteCount,
    banner,
  ] = await Promise.all([
    listRepostsOfView(view),
    countOpenTakedownRequests(staffUserId),
    countPendingClaims(staffUserId),
    countStaffRepostsAwaitingReview(),
    countStaffRepostsIncomplete(),
    readInstagramWorkerBanner(),
  ]);
  const now = new Date();
  const language = await readRequestLanguage();
  const words = wordsIn(STAFF_REPOST_LIST_WORDS, language);

  const rows: TableRowData[] = reposts.map((repost) => {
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
          { href: ALL_REPOSTS_PATH, label: words.views.all, isCurrent: view === "all" },
          {
            href: AWAITING_REVIEW_PATH,
            label: words.withCount(words.views.awaitingReview, awaitingReviewCount),
            isCurrent: isAwaitingReviewView,
          },
          {
            href: INCOMPLETE_PATH,
            label: words.withCount(words.views.incomplete, incompleteCount),
            isCurrent: isIncompleteView,
          },
        ]}
      />

      {reposts.length > 0 ? (
        <Table
          label={tableLabelOf(view, language)}
          columns={repostColumnsOf(view, language)}
          rows={rows}
          stacked
        />
      ) : isAwaitingReviewView ? (
        <EmptyState
          kind="queue-clear"
          title={words.empty.awaitingReview.title}
          description={words.empty.awaitingReview.description}
        />
      ) : isIncompleteView ? (
        <EmptyState
          kind="queue-clear"
          title={words.empty.incomplete.title}
          description={words.empty.incomplete.description}
        />
      ) : (
        <EmptyState
          kind="nothing-yet"
          title={words.empty.all.title}
          description={words.empty.all.description}
        />
      )}
    </main>
  );
};
