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
import { requireRolePage } from "@/server/auth/page-guard";
import { requireSessionRole } from "@/server/auth/session";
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
  listStaffReposts,
  listStaffRepostsAwaitingReview,
} from "@/server/reposts/repost-staff-service";

const REPOST_COLUMNS: readonly TableColumn[] = [
  { key: "title", header: "Judul", kind: "name" },
  { key: "status", header: "Status", kind: "text" },
  { key: "close", header: "Pendaftaran ditutup", kind: "text" },
  { key: "updated", header: "Terakhir diubah", kind: "text" },
];

const ALL_REPOSTS_PATH = "/admin/reposts";
const AWAITING_REVIEW_PATH = "/admin/reposts/perlu-ditinjau";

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

export type StaffRepostListView = "all" | "awaiting_review";

/** The staff repost list, whole or only the worker's drafts that wait for review, under the reader's banner and the two views. */
export const renderStaffRepostListPage = async (
  view: StaffRepostListView,
): Promise<ReactElement> => {
  const isAwaitingReviewView = view === "awaiting_review";
  await requireRolePage("platform_ops", {
    callbackPath: isAwaitingReviewView ? AWAITING_REVIEW_PATH : ALL_REPOSTS_PATH,
  });
  // The two counts check their reader again in the database, so they are given the staff account.
  const session = await requireSessionRole(["platform_ops"]);

  const [reposts, openTakedownRequestCount, pendingClaimCount, awaitingReviewCount, banner] =
    await Promise.all([
      isAwaitingReviewView ? listStaffRepostsAwaitingReview() : listStaffReposts(),
      countOpenTakedownRequests(session.user.id),
      countPendingClaims(session.user.id),
      countStaffRepostsAwaitingReview(),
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
        backName="Panel Platform Operations"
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
        }}
      />

      {banner === null ? null : <Feedback tone="error">{bannerTextOf(banner)}</Feedback>}

      <TabLinks
        label="Saring repost"
        links={[
          { href: ALL_REPOSTS_PATH, label: "Semua", isCurrent: !isAwaitingReviewView },
          {
            href: AWAITING_REVIEW_PATH,
            label: `Perlu ditinjau (${awaitingReviewCount})`,
            isCurrent: isAwaitingReviewView,
          },
        ]}
      />

      {reposts.length > 0 ? (
        <Table
          label={isAwaitingReviewView ? "Repost perlu ditinjau" : "Repost lomba"}
          columns={REPOST_COLUMNS}
          rows={rows}
          stacked
        />
      ) : isAwaitingReviewView ? (
        <EmptyState
          kind="queue-clear"
          title="Tidak ada draf yang perlu ditinjau"
          description="Draf dari pembaca Instagram muncul di sini sampai Anda menayangkan atau menghapusnya."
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
