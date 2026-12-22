"use client";

import { useState } from "react";
import {
  DEFAULT_PAGE_SIZE,
  SegmentedCountFilter,
  TablePaging,
} from "@/components/dashboard/table-parts";
import { InstitutionLogoTile } from "@/components/institution/institution-logo-tile";
import {
  EmptyState,
  IconButtonLink,
  Table,
  type TableColumn,
  type TableRowData,
} from "@/components/ui";
import { LocalDate } from "@/components/ui/local-date";
import {
  countdownLabelOf,
  daysFromToday,
  isNearDeadline,
} from "@/app/candidate-dashboard/dashboard-dates";
import type { DashboardLombaRow } from "./host-dashboard-view";

type StatusFilter = "all" | "published" | "draft";
type SortDirection = "ascending" | "descending";

const STATUS_FILTERS: { id: StatusFilter; label: string }[] = [
  { id: "all", label: "Semua" },
  { id: "published", label: "Terbit" },
  { id: "draft", label: "Draf" },
];

const matchesStatus = (row: DashboardLombaRow, filter: StatusFilter): boolean =>
  filter === "all" || row.status === filter;

// Rows with no date go last in both directions.
const compareByDate =
  (direction: SortDirection) =>
  (first: DashboardLombaRow, second: DashboardLombaRow): number => {
    if (first.nextDate === null && second.nextDate === null) return 0;
    if (first.nextDate === null) return 1;
    if (second.nextDate === null) return -1;
    const difference = Date.parse(first.nextDate) - Date.parse(second.nextDate);
    return direction === "ascending" ? difference : -difference;
  };

// Rows with something waiting come first, then the rest, each group in the chosen date order.
const waitingFirstByDate =
  (direction: SortDirection) =>
  (first: DashboardLombaRow, second: DashboardLombaRow): number => {
    if (first.isNew !== second.isNew) return first.isNew ? -1 : 1;
    return compareByDate(direction)(first, second);
  };

function LombaCell({ row }: { row: DashboardLombaRow }) {
  return (
    <span className="registration-table-competition">
      <InstitutionLogoTile logoUrl={row.logoUrl} />
      <span className="registration-table-name">
        <span className="registration-table-title">{row.title}</span>
        <span className="record-meta">{row.institutionName}</span>
      </span>
    </span>
  );
}

function DateCell({ row, now }: { row: DashboardLombaRow; now: Date }) {
  if (row.nextDate === null) return <span className="record-meta">Tanpa tenggat aktif</span>;
  const days = daysFromToday(new Date(row.nextDate), now);
  return (
    <span className="registration-table-stack">
      <LocalDate value={row.nextDate} format="shortDate" />
      <span className="registration-table-countdown" data-near={isNearDeadline(days) || undefined}>
        {countdownLabelOf(days)}
      </span>
    </span>
  );
}

function ActivityCell({ row }: { row: DashboardLombaRow }) {
  if (row.activity === null) return null;
  return (
    <span className="registration-table-stack">
      <span className="registration-table-activity" data-new={row.isNew || undefined}>
        {row.activity.label}
        {row.isNew ? <span className="registration-table-new">Baru</span> : null}
      </span>
      <span className="record-meta">
        <LocalDate value={row.activity.at} format="dayMonthShortNumeric" />
      </span>
    </span>
  );
}

const tableRowOf = (row: DashboardLombaRow, now: Date): TableRowData => ({
  key: row.id,
  highlighted: row.isNew,
  cells: {
    lomba: <LombaCell row={row} />,
    status: (
      <span className="status-badge" data-status={row.statusTone}>
        {row.statusLabel}
      </span>
    ),
    date: <DateCell row={row} now={now} />,
    participants: <span className="data-text">{row.participantCount.toLocaleString("id-ID")}</span>,
    activity: row.activity === null ? null : <ActivityCell row={row} />,
    manage: (
      <IconButtonLink
        href={row.manageHref}
        icon="chevron-right"
        variant="plain"
        label={`Kelola ${row.title}`}
      />
    ),
  },
});

/** Lomba Anda: every hosted lomba of the organizer's institutions in one table. */
export function LombaTable({ rows, nowIso }: { rows: DashboardLombaRow[]; nowIso: string }) {
  const now = new Date(nowIso);
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [direction, setDirection] = useState<SortDirection>("ascending");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);

  const counts: Record<StatusFilter, number> = {
    all: rows.length,
    published: rows.filter((row) => row.status === "published").length,
    draft: rows.filter((row) => row.status === "draft").length,
  };
  const ordered = rows
    .filter((row) => matchesStatus(row, filter))
    .sort(waitingFirstByDate(direction));
  const totalPages = Math.max(1, Math.ceil(ordered.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const firstIndex = (currentPage - 1) * pageSize;
  const pageRows = ordered.slice(firstIndex, firstIndex + pageSize);

  const changeFilter = (next: StatusFilter) => {
    setFilter(next);
    setPage(1);
  };

  const columns: TableColumn[] = [
    { key: "lomba", header: "Lomba", kind: "name", wide: true },
    { key: "status", header: "Status", kind: "pill" },
    {
      key: "date",
      header: "Tanggal",
      nowrap: true,
      sort: {
        direction,
        onToggle: () =>
          setDirection((current) => (current === "ascending" ? "descending" : "ascending")),
      },
    },
    { key: "participants", header: "Peserta" },
    { key: "activity", header: "Aktivitas terkini" },
    { key: "manage", header: "Buka", kind: "control", hideHeader: true },
  ];

  const footer = (
    <div className="registration-table-footer">
      <div />
      <TablePaging
        label="Halaman lomba"
        firstIndex={firstIndex}
        shownCount={pageRows.length}
        total={ordered.length}
        page={currentPage}
        totalPages={totalPages}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={(size) => {
          setPageSize(size);
          setPage(1);
        }}
      />
      <div />
    </div>
  );

  return (
    <section className="content-section registration-table" aria-labelledby="host-lomba-heading">
      <div className="section-heading registration-table-heading">
        <h2 id="host-lomba-heading">Lomba Anda</h2>
        <SegmentedCountFilter
          label="Status lomba"
          options={STATUS_FILTERS}
          counts={counts}
          selected={filter}
          onChange={changeFilter}
        />
      </div>
      {ordered.length === 0 ? (
        <EmptyState
          kind="nothing-yet"
          size="compact"
          title={rows.length === 0 ? "Belum ada lomba" : "Tidak ada lomba dengan status ini"}
          description="Lomba yang dibuat di institusi Anda akan muncul di sini."
        />
      ) : (
        <Table
          label="Lomba Anda"
          columns={columns}
          rows={pageRows.map((row) => tableRowOf(row, now))}
          stacked
          footer={footer}
        />
      )}
    </section>
  );
}
