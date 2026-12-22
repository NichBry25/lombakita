import Link from "next/link";
import {
  EmptyState,
  PageHeader,
  Table,
  TableNameLink,
  type TableColumn,
  type TableRowData,
} from "@/components/ui";
import { repostListStatusOf } from "@/components/reposts/repost-list-status";
import { formatWib } from "@/lib/dates/date-format";
import { requireRolePage } from "@/server/auth/page-guard";
import { requireSessionRole } from "@/server/auth/session";
import { countPendingClaims } from "@/server/reposts/repost-claim-staff-service";
import { countOpenTakedownRequests } from "@/server/reposts/repost-moderation-service";
import { listStaffReposts } from "@/server/reposts/repost-staff-service";

const REPOST_COLUMNS: readonly TableColumn[] = [
  { key: "title", header: "Judul", kind: "name" },
  { key: "status", header: "Status", kind: "text" },
  { key: "close", header: "Pendaftaran ditutup", kind: "text" },
  { key: "updated", header: "Terakhir diubah", kind: "text" },
];

function QueuePill({ href, label, count }: { href: string; label: string; count: number }) {
  return (
    <Link href={href} className="status-badge" data-status={count > 0 ? "closing" : "closed"}>
      {`${label} (${count})`}
    </Link>
  );
}

export default async function AdminRepostsPage() {
  await requireRolePage("platform_ops", { callbackPath: "/admin/reposts" });
  // The two counts check their reader again in the database, so they are given the staff account.
  const session = await requireSessionRole(["platform_ops"]);

  const [reposts, openTakedownRequestCount, pendingClaimCount] = await Promise.all([
    listStaffReposts(),
    countOpenTakedownRequests(session.user.id),
    countPendingClaims(session.user.id),
  ]);
  const now = new Date();

  const rows: TableRowData[] = reposts.map((repost) => {
    const status = repostListStatusOf(repost, now);
    return {
      key: repost.id,
      cells: {
        title: (
          <TableNameLink href={`/admin/reposts/${repost.id}`}>
            {repost.title === "" ? "Tanpa judul" : repost.title}
          </TableNameLink>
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

      {reposts.length === 0 ? (
        <EmptyState
          kind="nothing-yet"
          title="Belum ada repost"
          description="Mulai dari tombol Repost baru, isi datanya, lalu tayangkan."
        />
      ) : (
        <Table label="Repost lomba" columns={REPOST_COLUMNS} rows={rows} stacked />
      )}
    </main>
  );
}
