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
import { workerMissingFieldsText } from "@/lib/reposts/repost-field-labels";
import {
  readInstagramWorkerBanner,
  type InstagramWorkerBanner,
  type InstagramWorkerBannerCause,
} from "@/server/instagram-worker/instagram-worker-banner";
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

const TITLE_COLUMN: TableColumn = { key: "title", header: "Judul", kind: "name" };
const MISSING_COLUMN: TableColumn = { key: "missing", header: "Bacaan kurang", kind: "text" };
const OTHER_REPOST_COLUMNS: readonly TableColumn[] = [
  { key: "status", header: "Status", kind: "text" },
  { key: "close", header: "Pendaftaran ditutup", kind: "text" },
  { key: "updated", header: "Terakhir diubah", kind: "text" },
];

const REPOST_COLUMNS: readonly TableColumn[] = [TITLE_COLUMN, ...OTHER_REPOST_COLUMNS];
const INCOMPLETE_REPOST_COLUMNS: readonly TableColumn[] = [
  TITLE_COLUMN,
  MISSING_COLUMN,
  ...OTHER_REPOST_COLUMNS,
];

const ALL_REPOSTS_PATH = "/admin/reposts";
const AWAITING_REVIEW_PATH = "/admin/reposts/perlu-ditinjau";
const INCOMPLETE_PATH = "/admin/reposts/kurang-lengkap";

const BANNER_REASONS: Record<InstagramWorkerBannerCause, string> = {
  token_refused: "token Instagram ditolak",
  key_refused: "kunci Isian AI ditolak",
  empty_runs: "3 putaran tanpa postingan baru",
  config_missing: "pengaturan di Railway belum lengkap",
  stale_run: `tidak ada putaran baru lebih dari ${STALE_RUN_AFTER_HOURS} jam`,
  readings_failed: "Isian AI menolak permintaan baca",
};

const bannerTextOf = (banner: InstagramWorkerBanner): string =>
  `Pembaca Instagram berhenti sejak ${formatWib(banner.since, "longDateTime")} WIB: ${BANNER_REASONS[banner.cause]}. Draf baru tidak masuk sampai ini selesai.`;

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

const tableLabelOf = (view: StaffRepostListView): string => {
  if (view === "awaiting_review") return "Repost perlu ditinjau";
  if (view === "incomplete") return "Repost kurang lengkap";
  return "Repost lomba";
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

  const rows: TableRowData[] = reposts.map((repost) => {
    const status = repostListStatusOf(repost, now);
    const nameLink = (
      <TableNameLink href={`/admin/reposts/${repost.id}`}>
        {repost.title === "" ? "Tanpa judul" : repost.title}
      </TableNameLink>
    );
    return {
      key: repost.id,
      cells: {
        title:
          repost.repostOrigin === "instagram_worker" ? (
            <span className="cluster">
              {nameLink}
              <FromInstagramBadge />
            </span>
          ) : (
            nameLink
          ),
        missing: workerMissingFieldsText(repost.workerMissingFields ?? []),
        status: (
          <span className="status-badge" data-status={status.tone}>
            {status.label}
          </span>
        ),
        close: repost.registrationEndAt ? (
          <time dateTime={repost.registrationEndAt.toISOString()}>
            {formatWib(repost.registrationEndAt, "longDate")}
          </time>
        ) : (
          ""
        ),
        updated: (
          <time dateTime={repost.updatedAt.toISOString()}>
            {formatWib(repost.updatedAt, "shortDateTime")}
          </time>
        ),
      },
    };
  });

  return (
    <main className="page-shell app-page admin-page">
      <PageHeader
        title="Repost lomba"
        description="Lomba dari postingan di platform lain yang Anda tayangkan atas nama Info Lomba."
        backHref="/admin"
        backName="Platform Operations"
        titleMark={
          <>
            <QueuePill
              href="/admin/host-checks/penurunan/permintaan"
              label="Permintaan penurunan"
              count={openTakedownRequestCount}
            />
            <QueuePill
              href="/admin/host-checks/klaim/menunggu"
              label="Klaim menunggu"
              count={pendingClaimCount}
            />
          </>
        }
        action={{
          kind: "text",
          href: "/repost/baru?dari=daftar",
          label: "Repost baru",
          icon: "plus",
          phoneIcon: true,
        }}
      />

      {banner === null ? null : <Feedback tone="error">{bannerTextOf(banner)}</Feedback>}

      <TabLinks
        label="Saring repost"
        links={[
          { href: ALL_REPOSTS_PATH, label: "Semua", isCurrent: view === "all" },
          {
            href: AWAITING_REVIEW_PATH,
            label: `Perlu ditinjau (${awaitingReviewCount})`,
            isCurrent: isAwaitingReviewView,
          },
          {
            href: INCOMPLETE_PATH,
            label: `Kurang lengkap (${incompleteCount})`,
            isCurrent: isIncompleteView,
          },
        ]}
      />

      {reposts.length > 0 ? (
        <Table
          label={tableLabelOf(view)}
          columns={isIncompleteView ? INCOMPLETE_REPOST_COLUMNS : REPOST_COLUMNS}
          rows={rows}
          stacked
        />
      ) : isAwaitingReviewView ? (
        <EmptyState
          kind="queue-clear"
          title="Tidak ada draf yang perlu ditinjau"
          description="Draf dari pembaca Instagram yang bacaannya cukup untuk tayang muncul di sini sampai Anda menayangkan atau menghapusnya."
        />
      ) : isIncompleteView ? (
        <EmptyState
          kind="queue-clear"
          title="Tidak ada draf yang kurang lengkap"
          description="Draf dari pembaca Instagram yang bacaannya belum cukup untuk tayang muncul di sini, dengan bagian yang kurang."
        />
      ) : (
        <EmptyState
          kind="nothing-yet"
          title="Belum ada repost"
          description="Mulai dari tombol Repost baru, isi datanya, lalu tayangkan."
        />
      )}
    </main>
  );
};
