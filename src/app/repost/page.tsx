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
import { requireActiveSessionPage } from "@/server/auth/page-guard";
import {
  listMyManualReposts,
  type ManualRepostListItem,
} from "@/server/reposts/repost-manual-service";
import { TakenDownReasonButton } from "./taken-down-reason-button";

const REPOST_COLUMNS: readonly TableColumn[] = [
  { key: "title", header: "Judul", kind: "name" },
  { key: "status", header: "Status", kind: "text" },
  { key: "reason", header: "Alasan", kind: "control" },
  { key: "close", header: "Pendaftaran ditutup", kind: "text" },
  { key: "updated", header: "Terakhir diubah", kind: "text" },
];

const titleOf = (repost: ManualRepostListItem): string =>
  repost.title === "" ? "Tanpa judul" : repost.title;

// A taken-down repost has no edit page to open, so its title is plain text.
const titleCellOf = (repost: ManualRepostListItem) =>
  repost.takenDownAt === null ? (
    <TableNameLink href={`/repost/${repost.id}`}>{titleOf(repost)}</TableNameLink>
  ) : (
    titleOf(repost)
  );

// Only a taken-down repost with a non-blank stored reason has anything to read.
const reasonCellOf = (repost: ManualRepostListItem) => {
  if (repost.takenDownAt === null) return null;
  if (repost.takenDownReason === null || repost.takenDownReason.trim() === "") return null;
  return <TakenDownReasonButton title={titleOf(repost)} reason={repost.takenDownReason} />;
};

export default async function MyRepostsPage() {
  const session = await requireActiveSessionPage({ callbackPath: "/repost" });

  const reposts = await listMyManualReposts(session.user.id);
  const now = new Date();

  const rows: TableRowData[] = reposts.map((repost) => {
    const status = repostListStatusOf(repost, now);
    return {
      key: repost.id,
      cells: {
        title: titleCellOf(repost),
        status: (
          <span className="status-badge" data-status={status.tone}>
            {status.label}
          </span>
        ),
        reason: reasonCellOf(repost),
        close: repost.registrationEndAt ? (
          <time dateTime={repost.registrationEndAt.toISOString()}>
            {formatWib(repost.registrationEndAt, "shortDate")}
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
        title="Repost saya"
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
          title="Belum ada lomba yang Anda tambahkan"
          description="Mulai dari tombol Repost baru, isi datanya, lalu tayangkan."
        />
      ) : (
        <Table label="Repost saya" columns={REPOST_COLUMNS} rows={rows} stacked />
      )}
    </main>
  );
}
