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
import { listStaffReposts } from "@/server/reposts/repost-staff-service";

const REPOST_COLUMNS: readonly TableColumn[] = [
  { key: "title", header: "Judul", kind: "name" },
  { key: "status", header: "Status", kind: "text" },
  { key: "close", header: "Pendaftaran ditutup", kind: "text" },
  { key: "updated", header: "Terakhir diubah", kind: "text" },
];

export default async function AdminRepostsPage() {
  await requireRolePage("platform_ops", { callbackPath: "/admin/reposts" });

  const reposts = await listStaffReposts();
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
        close: repost.registrationEndAt ? formatWib(repost.registrationEndAt, "longDate") : "",
        updated: formatWib(repost.updatedAt, "shortDateTime"),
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
        action={{ kind: "text", href: "/admin/reposts/baru", label: "Repost baru", icon: "plus" }}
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
